/**
 * Corps stance selection and army standing orders.
 *
 * Deterministic: sorted iteration via strictCompare, no Math.random().
 */

/**
 * ═══════════════════════════════════════════════════════════════
 * OWNERSHIP: Canonical
 * DOMAIN:    Corps stance computation — attack/defend/hold posture selection
 * ═══════════════════════════════════════════════════════════════
 *
 * DECIDES:   Corps-level stance (attack/defend/hold) and army standing orders per turn
 * WRITES:    CorpsStance output (consumed by directive generation and brigade AI)
 * READS:     GameState (military, operations, sectors), faction doctrine, war timeline
 * MUST NOT:  issue movement orders; assign brigades to sectors; create operations
 *
 * UPSTREAM:  bot_strategy.ts (faction doctrine phases), war_timeline (DoctrinePhase)
 * DOWNSTREAM: bot_corps_directives.ts (stance informs directive), bot_brigade_ai_osid.ts
 *
 * TRUTH INVARIANTS:
 * - Stance is corps-level posture only — brigade-level execution is T2 responsibility
 * - Deterministic: sorted iteration via strictCompare, no Math.random()
 * ═══════════════════════════════════════════════════════════════
 */

import type { EdgeRecord } from '../../map/settlements.js';
import type {
    FactionId,
    FormationState,
    GameState,
    SettlementId
} from '../../state/game_state.js';
import {
    FACTION_STRATEGIES,
    getActiveDoctrinePhase,
    getActiveStandingOrder,
    isCorridorMunicipality,
} from './bot_strategy.js';
import { corpsHasLiveHqOffensiveOverride } from './army_hq_overrides.js';
import {
    COHESION_HEALTHY_THRESHOLD,
    COHESION_REORGANIZE_THRESHOLD,
    PERSONNEL_HEALTHY_THRESHOLD,
    PERSONNEL_REORGANIZE_THRESHOLD,
    RS_EARLY_WAR_END_WEEK,
    THREAT_DEFENSIVE_THRESHOLD,
    THREAT_OFFENSIVE_THRESHOLD,
} from './bot_constants.js';
import { isRbihHrhbAtWar, isRbihHrhbMobilizing } from '../early_war/alliance_update.js';
import { getActivePatronDirective } from './patron_directive_scope.js';
import { capStanceForOct1995Ceasefire, isFactionBoundByOct1995Ceasefire, isOffensiveOperationType } from './oct1995_ceasefire.js';
import type { CampaignPlan } from './army_hq_gathering_types.js';
import { hasLightStrikeGroup } from './commander/force_eval.js';
import {
    averageCohesion,
    averagePersonnelFraction,
    computeSectorThreat,
    getCorpsHomeMun,
    getCorpsSubordinates,
    getFactionCorps,
} from './bot_corps_helpers.js';

import type { CorpsCommandState, CorpsStance } from '../../state/game_state.js';

/** Stance aggressiveness rank for ceiling enforcement (higher = more aggressive). */
const STANCE_RANK: Record<CorpsStance, number> = {
    reorganize: 0, defensive: 1, balanced: 2, offensive: 3,
};

/**
 * Generate corps stance orders for a faction.
 * Writes stance directly to state.corps_command.
 * Deterministic: sorted corps iteration, no randomness.
 */
/**
 * Read-only record of why the formula chose a corps stance (posture model option 2).
 * Filled only when a caller passes a trace map: the stance-matter path for a live
 * president. Never written to GameState; collecting it changes no simulation output.
 */
export interface CorpsStanceTrace {
    stance: CorpsStance;
    /** The last formula layer that changed the stance. */
    driver:
        | 'reorganize_critical' | 'threat_high' | 'opportunity'
        | 'doctrine' | 'campaign_plan' | 'readiness_low' | 'faction_rule'
        | 'patron_ceiling' | 'army_directive' | 'alliance_front' | 'ceasefire'
        | 'no_operation';
    avg_cohesion: number;
    avg_strength: number;
    sector_threat: number;
}

/**
 * P2.4 stance coherence (orchestrator ruling §8 R1, 2026-11-26). An offensive corps stance
 * is carried by an offensive operation (sector attack, feint, probe or general offensive;
 * `isOffensiveOperationType`) in planning or execution. Recovery does not count, nor does a
 * strategic-defence or reorganization operation (seat AMEND, corps and operations seats).
 * Without one the corps is capped at balanced. Balanced never blocks planning
 * (commander/plan.ts blocks only defensive and reorganize), so a corps still plans its
 * next operation and takes the offensive stance once that operation exists.
 */
export function corpsHasPlanningOrExecutionOperation(cmd: Pick<CorpsCommandState, 'active_operations'>): boolean {
    return (cmd.active_operations ?? []).some((op) =>
        (op.phase === 'planning' || op.phase === 'execution') && isOffensiveOperationType(op.type));
}

export function capOffensiveStanceWithoutOperation(
    stance: CorpsStance,
    cmd: Pick<CorpsCommandState, 'active_operations'>,
): CorpsStance {
    return stance === 'offensive' && !corpsHasPlanningOrExecutionOperation(cmd) ? 'balanced' : stance;
}

/**
 * P2.4 final pass, after the commander loop: re-applies the cap to writers that run after
 * the formula (the bilateral-war reassignment). A President's explicit stance order is an
 * override and is left alone; the formula recommendation is capped like the bot stance, so
 * Level 1 never proposes an offensive with no operation behind it.
 */
export function capCorpsStancesWithoutOperation(state: GameState, faction: FactionId): void {
    const corpsCommand = state.military.corps_command;
    if (!corpsCommand) return;
    for (const corps of getFactionCorps(state, faction)) {
        const cmd = corpsCommand[corps.id];
        if (!cmd) continue;
        if (cmd.ai_recommended_stance) {
            cmd.ai_recommended_stance = capOffensiveStanceWithoutOperation(cmd.ai_recommended_stance, cmd);
        }
        if (cmd.player_ordered_stance != null) continue;
        if (cmd.stance) cmd.stance = capOffensiveStanceWithoutOperation(cmd.stance, cmd);
    }
}

export function generateCorpsStanceOrders(
    state: GameState,
    faction: FactionId,
    edges: EdgeRecord[],
    sidToMun: Map<SettlementId, string>,
    trace?: Map<string, CorpsStanceTrace>,
): void {
    const corpsCommand = state.military.corps_command;
    if (!corpsCommand) return;

    const corpsList = getFactionCorps(state, faction);
    const turn = state.meta?.turn ?? 0;
    const strategy = FACTION_STRATEGIES[faction];

    for (const corps of corpsList) {
        const cmd = corpsCommand[corps.id];
        if (!cmd) continue;

        const subordinates = getCorpsSubordinates(state, corps.id);
        if (subordinates.length === 0) continue;

        const avgPers = averagePersonnelFraction(subordinates);
        const avgCoh = averageCohesion(subordinates);
        const sectorThreat = computeSectorThreat(state, subordinates, edges);
        const corpsHomeMun = getCorpsHomeMun(corps);

        let stance: CorpsStance = 'balanced';

        // Decision matrix
        // Reorganize only when BOTH cohesion and personnel are critically low.
        // Personnel is read against each brigade's designed strength (RF-STRENGTH 2026-11-15), so
        // reorganize means a corps at half its own establishment with cohesion collapsed.
        if (avgCoh < COHESION_REORGANIZE_THRESHOLD && avgPers < PERSONNEL_REORGANIZE_THRESHOLD) {
            stance = 'reorganize';
        } else if (sectorThreat > THREAT_DEFENSIVE_THRESHOLD) {
            stance = 'defensive';
        } else if (
            sectorThreat < THREAT_OFFENSIVE_THRESHOLD &&
            avgCoh >= COHESION_HEALTHY_THRESHOLD &&
            avgPers >= PERSONNEL_HEALTHY_THRESHOLD
        ) {
            stance = 'offensive';
        }
        let driver: CorpsStanceTrace['driver'] = stance === 'reorganize'
            ? 'reorganize_critical'
            : stance === 'defensive' ? 'threat_high' : 'opportunity';
        let tracedStance: CorpsStance = stance;
        const noteDriver = (layer: CorpsStanceTrace['driver']): void => {
            if (stance !== tracedStance) { driver = layer; tracedStance = stance; }
        };

        // --- Doctrine phase influence (D3) ---
        const doctrinePhase = getActiveDoctrinePhase(faction, turn, state.military.war_timeline);
        if (doctrinePhase && stance === 'balanced') {
            // Doctrine provides a default bias when the situation is ambiguous
            stance = doctrinePhase.default_corps_stance;
        }
        noteDriver('doctrine');

        // --- Campaign plan integration (gathering plan overrides doctrine default) ---
        const plan: CampaignPlan | null | undefined = state.military.campaign_plans?.[faction];
        if (plan && plan.valid_until_turn >= turn && stance !== 'reorganize') {
            const fp = plan.front_priorities.find(p => p.corps_id === corps.id);
            if (fp) {
                stance = fp.suggested_stance;
                // Enforce corps_stance_ceilings from doctrine_override
                const ceiling = plan.doctrine_override?.corps_stance_ceilings?.[corps.id];
                if (ceiling && STANCE_RANK[stance] > STANCE_RANK[ceiling]) {
                    stance = ceiling;
                }
            }
        }
        noteDriver('campaign_plan');

        // --- N1297: Organizational readiness gate (RF-AI2 light strike group) ---
        // Reads the previous turn's commander force assessment.
        // - A motorized/mechanized main_effort brigade: no cap.
        // - Otherwise, a light strike group (>= 3 fit, combat-effective brigades massed in
        //   one zone, any equipment class; force_eval.hasLightStrikeGroup): cap at
        //   'balanced'. The corps may plan a local main effort but takes no corps-wide
        //   offensive posture. This is how infantry corps attacked (ARBiH 5th Corps,
        //   Tigar 94 and the Oct-Nov 1994 breakout).
        // - Neither: cap at 'defensive'. Brigade AI still repels attacks; no new plans.
        // Before RF-AI2 only the main_effort test existed; it capped the 5th Corps all war
        // and VRS corps whose brigades are classed mountain (measured: 188w main trace).
        // RS corridor override below may upgrade defensive → balanced for existential fronts.
        // The faction-wide offensive biases below (RS early war, RBiH counteroffensive)
        // need a main effort: a light strike group alone keeps the corps at 'balanced'.
        let lightStrikeOnly = false;
        if (stance !== 'reorganize') {
            const prevForce = cmd.commander_state?.force_assessment;
            if (prevForce && prevForce.tier_counts.main_effort === 0) {
                lightStrikeOnly = hasLightStrikeGroup(prevForce);
                const readinessCeiling: CorpsStance = lightStrikeOnly ? 'balanced' : 'defensive';
                if (STANCE_RANK[stance] > STANCE_RANK[readinessCeiling]) {
                    stance = readinessCeiling;
                }
            }
        }
        noteDriver('readiness_low');

        // --- Faction-specific overrides (E1-E3 personality) ---

        if (faction === 'RS') {
            // E1: RS corridor corps: never below balanced (corridor is existential)
            if (isCorridorMunicipality(corpsHomeMun, 'RS') && (stance === 'reorganize' || stance === 'defensive')) {
                stance = 'balanced';
            }
            // E1: RS early-war aggression: prefer offensive in weeks 0–26 (PRIORITY_B handoff)
            if (turn < RS_EARLY_WAR_END_WEEK && stance === 'balanced' && !lightStrikeOnly && avgPers >= 0.6 && avgCoh >= 40) {
                stance = 'offensive';
            }
            // E1: Sarajevo siege corps: maintain pressure but never assault core
            const SARAJEVO_SIEGE_MUNS = new Set(['pale', 'sokolac', 'trnovo']);
            if (corpsHomeMun && SARAJEVO_SIEGE_MUNS.has(corpsHomeMun)) {
                if (stance === 'reorganize') stance = 'balanced'; // Maintain siege pressure
            }
            // LANE-NIGHTSHIFT-SRK-SIEGE-MORALE-AUDIT (2026-05-06): SRK
            // (vrs_sarajevo_romanija) doctrine is positional containment of
            // ARBiH 1st Corps inside the city perimeter, NOT offensive
            // maneuver. ICTY Galić IT-98-29-T canonically establishes the
            // SRK's operational mode as siege bombardment + counterattack
            // against sallies — Galić explicitly did not initiate large
            // offensive operations except by Main Staff direction. The
            // upstream RS early-war aggression bias (lines 160-162) and
            // SARAJEVO_SIEGE_MUNS guard (which keys on hq_mun and misses
            // SRK's actual hq_mun 'novo_sarajevo') were leaving SRK in
            // 'offensive' stance through w0–w26. AI commander personas
            // (Mladić, SRK Galić-persona) flagged this as ahistorical.
            // Canon citation: Engine Invariants v0.9.0 §6.4, Systems Manual
            // v0.9.0 §6.4 (corps command — siege doctrine). Mechanism is
            // faction-symmetric: a corps_id-keyed siege-doctrine constraint
            // could be expanded to any besieger if needed; data lives here.
            // This does NOT alter Sarajevo siege turn boundaries (those live
            // in triggered_operations.ts and are untouched).
            if (corps.id === 'vrs_sarajevo_romanija' && stance === 'offensive') {
                stance = 'balanced';
            }
        } else if (faction === 'RBiH') {
            // E2: RBiH survival mode weeks 0-12: no offensive
            if (turn < 12 && stance === 'offensive') {
                stance = 'balanced';
            }
            // E2: RBiH late-war counteroffensive eligibility (week 40+)
            if (turn >= 40 && stance === 'balanced' && !lightStrikeOnly && avgPers >= 0.6 && avgCoh >= 50) {
                // Check if faction controls enough territory for counteroffensive
                const pc = state.political.political_controllers ?? {};
                const pcKeys = Object.keys(pc);
                const totalSids = pcKeys.length;
                let ownedSids = 0;
                for (const k of pcKeys) { if (pc[k] === 'RBiH') ownedSids++; }
                if (totalSids > 0 && ownedSids / totalSids >= 0.25) {
                    stance = 'offensive';
                }
            }
            // E2: RBiH bilateral war awareness
            const rhsRBiH = state.political.rbih_hrhb_state;
            if (rhsRBiH && !rhsRBiH.washington_signed) {
                if (isRbihHrhbAtWar(state)) { // shared at-war predicate (alliance <= 0; B5 2026-11-16)
                    // Open war with HRHB: ARBiH carries the offensive in central Bosnia.
                    const CENTRAL_BOSNIA_MUNS = new Set(['travnik', 'bugojno', 'vitez', 'novi_travnik', 'busovaca', 'kiseljak', 'zenica']);
                    if (corpsHomeMun && CENTRAL_BOSNIA_MUNS.has(corpsHomeMun)) {
                        if (stance !== 'reorganize') stance = 'offensive';
                    }
                }
            }
        } else if (faction === 'HRHB') {
            // E3: HRHB Herzegovina corps: defensive (never give up heartland)
            const HERZEGOVINA_MUNS = new Set(strategy.corridor_municipalities);
            if (corpsHomeMun && HERZEGOVINA_MUNS.has(corpsHomeMun)) {
                if (stance === 'offensive' || stance === 'balanced') {
                    stance = 'defensive';
                }
            }
            // E3: Lasva Offensive window (weeks 12–26): non-Herzegovina corps at least balanced for more attack activity (NEXT_BOT_PRIORITY Candidate B)
            if (turn >= 12 && turn < 26 && !HERZEGOVINA_MUNS.has(corpsHomeMun ?? '')) {
                if ((stance === 'defensive' || stance === 'reorganize') && avgPers >= 0.4) {
                    stance = 'balanced';
                }
            }
            // E3: Alliance-sensitive — check RBiH-HRHB war state
            const rhs = state.political.rbih_hrhb_state;
            if (rhs && !rhs.washington_signed) {
                const allianceValue = state.political.war_alliance_rbih_hrhb ?? 1.0;
                if (isRbihHrhbAtWar(state)) { // shared at-war predicate (B5 2026-11-16)
                    // Open war: a non-Herzegovina HVO corps holds its central Bosnia enclaves,
                    // UNLESS a full army HQ offensive override names it this turn
                    // (HVO-1993-INITIATIVE D1, rulings §122-§123). A faction's at-war defensive
                    // rule yields to a live HQ offensive override for that corps; the stance then
                    // stays where the layers above put it, under the Zagreb patron ceiling below.
                    // The override never forces offensive and never seeds objectives. The lift
                    // ends from engine state: the override lapses while the corps has an active
                    // operation, during its 6-turn idle wall, and when the war aim's weight falls
                    // below the full-override threshold (emergent decay); the formula's threat,
                    // reorganize and readiness layers still apply (D3). Premise probe (lane C s46,
                    // main 16ae4a94c, t42-64): the stance reaching here was 'balanced' on every
                    // override-live turn, so no floor is applied.
                    if (!HERZEGOVINA_MUNS.has(corpsHomeMun ?? '') && !corpsHasLiveHqOffensiveOverride(state, corps.id, turn)) {
                        if (stance !== 'reorganize') stance = 'defensive';
                    }
                } else if (allianceValue < 0.2) {
                    // Strained: central Bosnia corps at least balanced
                    if (!HERZEGOVINA_MUNS.has(corpsHomeMun ?? '')) {
                        if (stance === 'defensive' || stance === 'reorganize') {
                            if (avgPers >= 0.5) stance = 'balanced';
                        }
                    }
                }
            }
            // E3: HVO Central Bosnia — no offensive ops until RBiH-HRHB war begins.
            // Historically Blaskic's forces held defensive positions vs VRS in 1992;
            // offensive activity only emerged after the Croat-Bosniak war started.
            if (corps.id === 'hvo_central_bosnia') {
                const rbihHrhbWarStarted = state.political.rbih_hrhb_state?.war_started_turn != null;
                if (!rbihHrhbWarStarted) {
                    stance = 'defensive';
                }
            }
        }

        noteDriver('faction_rule');

        // Patron directive ceiling: Zagreb's political orders constrain HVO corps stances.
        // Hybrid scope per 2026-05-17 decision — see patron_directive_scope.ts.
        // Posavina (hvo_northwest_bosnia) is historically exempt via timeline data.
        if (faction === 'HRHB') {
            const activeDirective = getActivePatronDirective(faction, turn, state, corps.id);
            if (activeDirective && STANCE_RANK[stance] > STANCE_RANK[activeDirective.stance_ceiling as CorpsStance]) {
                stance = activeDirective.stance_ceiling as CorpsStance;
            }
        }
        noteDriver('patron_ceiling');

        // Army stance is informational only — corps determine their own stance
        // organically from combat readiness (personnel, cohesion, fatigue).
        // Factions are offensive or defensive because of their material capacity,
        // not because of artificial code constraints.

        // --- AI/Player army-level override (highest priority) ---
        // When an AI commander or player has issued army-level corps stance directives,
        // those override the formula bot's computed stance. This allows the AI commander
        // layer and player UI to actually control strategic direction.
        // Only active when ai_army_decisions[faction] exists (never in cadet/formula-only mode).
        const aiArmyDecision = state.military.ai_army_decisions?.[faction];
        if (aiArmyDecision?.corps_directives?.[corps.id]?.stance) {
            const aiStance = aiArmyDecision.corps_directives[corps.id].stance as CorpsStance;
            if (STANCE_RANK[aiStance] !== undefined) {
                // AI override — but still respect reorganize from critical condition (layer 1)
                if (stance !== 'reorganize') {
                    stance = aiStance;
                }
            }
        }
        noteDriver('army_directive');

        // --- HRHB↔RBiH mobilization override (highest priority except reorganize) ---
        // During the 4-turn mobilization buildup before HRHB-RBiH combat is enabled,
        // both HRHB and RBiH corps that face the other faction adopt defensive posture.
        // This represents deploying to the new front and preparing defenses.
        // RS corps are unaffected.
        if (stance !== 'reorganize' && isRbihHrhbMobilizing(state)) {
            if (faction === 'HRHB' || faction === 'RBiH') {
                const otherFaction: FactionId = faction === 'HRHB' ? 'RBiH' : 'HRHB';
                const sectors = state.military.corps_front_sectors;
                if (sectors) {
                    const facesOther = Object.values(sectors).some(sec =>
                        sec.corps_id === corps.id &&
                        sec.opposing_factions.includes(otherFaction)
                    );
                    if (facesOther) {
                        stance = 'defensive';
                    }
                }
            }
        }
        noteDriver('alliance_front');

        // October 1995 general ceasefire (council fix 3): every bound corps holds at Defensive
        // or below, including AI/army directives above. Inert unless the ceasefire flag is set.
        stance = capStanceForOct1995Ceasefire(state, faction, stance);
        noteDriver('ceasefire');

        // P2.4: no offensive stance without an operation in planning or execution to carry it.
        stance = capOffensiveStanceWithoutOperation(stance, cmd);
        noteDriver('no_operation');

        // Read-only trace for the stance-matter path (posture model option 2). No state write.
        if (trace) {
            trace.set(corps.id, {
                stance,
                driver,
                avg_cohesion: avgCoh,
                avg_strength: avgPers,
                sector_threat: sectorThreat,
            });
        }

        // Always record the formula AI's recommendation for Level 1 proposal generation.
        // Set before the player guard so proposals can surface even when player has an order.
        cmd.ai_recommended_stance = stance;

        // Player stance order guard: if player has issued a standing stance order,
        // the bot formula does not override it. The IPC layer has already applied
        // order interpretation and written the effective stance.
        if (cmd.player_ordered_stance != null) {
            continue;
        }

        cmd.stance = stance;
    }
}

/**
 * Set army stance based on the active standing order for this faction and turn.
 * Standing orders represent historical army-level strategic directives.
 * The army stance flows down through getEffectiveCorpsStance() in corps_command.ts
 * and getCorpsStance() in battle_resolution.ts, overriding corps-level decisions
 * when non-balanced.
 *
 * HRHB special case: the 'Lasva Offensive' standing order (weeks 12-26) only
 * activates general_offensive when actually at war with RBiH (alliance < 0.2).
 * Otherwise falls back to balanced.
 *
 * Deterministic: depends only on faction, turn, and alliance state.
 */
export function setArmyStandingOrder(
    state: GameState,
    faction: FactionId
): void {
    const turn = state.meta?.turn ?? 0;
    const order = getActiveStandingOrder(faction, turn, state.military.war_timeline);
    if (!order) return;

    let stance = order.army_stance;

    // HRHB: Lasva Offensive only applies when at war with RBiH
    if (faction === 'HRHB' && order.name === 'Lasva Offensive') {
        const allianceValue = state.political.war_alliance_rbih_hrhb ?? 1.0;
        if (allianceValue >= 0.2) {
            stance = 'balanced'; // Not at war — no army-wide offensive
        }
    }

    // October 1995 general ceasefire (council fix 3): no army-wide offensive while it binds the faction.
    if (stance === 'general_offensive' && isFactionBoundByOct1995Ceasefire(state, faction)) {
        stance = 'balanced';
    }

    if (!state.military.army_stance) state.military.army_stance = {};
    state.military.army_stance[faction] = stance;
}

// coordinateMultiCorpsOffensive was retired 2026-11-16 (package "1994-95 attack and defence", P0):
// its top-2 "offensive" pre-set ran before generateCorpsStanceOrders, which rewrites every corps
// stance, so it only ever survived for a corps with a player stance order, where it overrode the
// President's accepted stance for the turn. Headless it changed nothing.
