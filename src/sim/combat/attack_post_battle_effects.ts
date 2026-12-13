/**
 * ═══════════════════════════════════════════════════════════════
 * OWNERSHIP: attack_post_battle_effects.ts
 * DOMAIN:    Post-battle effects — experience, officer loss, morale, disruption, snap events
 * ═══════════════════════════════════════════════════════════════
 *
 * Extracted from attack_resolution_osid.ts (tranche 4, 2026-04-13).
 * Pure helpers — no strategic decisions, no state ownership.
 *
 * UPSTREAM:  attack_resolution_osid.ts (sole caller)
 * ═══════════════════════════════════════════════════════════════
 */

import type {
    CorpsFrontSector,
    FormationId,
    FormationState,
} from '../../state/game_state.js';
import type { CombatOutcome } from './combat_math.js';
import {
    COHESION_DEFENDER,
    ENTRENCHMENT_DEGRADATION_PER_BATTLE,
    MAX_RESILIENCE_STREAK,
} from './combat_math.js';
import { OFFICER_CASUALTY_MULT, OFFICER_QUALITY_FLOOR } from './officer_quality_update.js';
import type { AttackResolutionOsidSnapEvent } from './attack_resolution_types.js';
import { getFactionCohesionFloor } from './faction_progression.js';
import type { WarTimeline } from '../../state/war_timeline.js';

// ═══════════════════════════════════════════════════════════════════════════
// Constants
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Experiment 2 cap on the flag-gated floor-aware per-battle cohesion decrement
 * (RS brigade-attrition workstream, 2026-08-05). Combat may not drive a defender
 * BELOW this value via the faction-floor clamp. Set to RS's maximum resting
 * cohesion floor (35, faction_progression.getRSCohesionFloor peak): every RS
 * floor passes through unchanged (RS's declining 35→20 schedule is preserved),
 * while RBiH's 62 resting-recovery floor is prevented from acting as a
 * combat-damage wall. Only consulted when AWWV_COHESION_FLOOR_AT_DECREMENT is on.
 */
export const COMBAT_COHESION_FLOOR_CAP = 35;

// Part 7a: Experience gain from combat (Mobilization & Force Growth)
export const BASE_EXPERIENCE_GAIN = 0.03;
export const VICTORY_EXPERIENCE_BONUS = 0.02;
export const DEFEAT_EXPERIENCE_GAIN = 0.01;
export const FACTION_LEARNING_RATE: Record<string, number> = {
    RBiH: 1.5,
    RS: 0.7,
    HRHB: 1.0
};
export const DEFAULT_LEARNING_RATE = 1.0;
export const COMMANDER_EXP_LOSS = 0.15;

// ═══════════════════════════════════════════════════════════════════════════
// Functions
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Apply experience gain to a formation after combat.
 * Faction learning rates differentiate how quickly formations improve.
 * Diminishing returns: experienced formations gain less.
 */
export function applyExperienceGain(f: FormationState, won: boolean): void {
    const rate = FACTION_LEARNING_RATE[f.faction] ?? DEFAULT_LEARNING_RATE;
    let gain = BASE_EXPERIENCE_GAIN * rate;
    if (won) gain += VICTORY_EXPERIENCE_BONUS * rate;
    else gain = Math.max(gain, DEFEAT_EXPERIENCE_GAIN * rate);
    const exp = Math.max(0, Math.min(1, f.experience ?? 0));
    const effectiveGain = gain * (1.0 - exp * 0.5);
    (f as { experience?: number }).experience = Math.min(1.0, exp + effectiveGain);
}

/**
 * Apply officer quality degradation from casualties.
 * Higher casualty ratio = greater officer loss, modulated by current quality.
 */
export function applyOfficerCasualtyLoss(f: FormationState, cas: number, totalPersonnel: number): void {
    if (f.officer_quality === undefined) return;
    if (totalPersonnel <= 0) return;
    const casualtyRatio = cas / totalPersonnel;
    const officerLoss = casualtyRatio * OFFICER_CASUALTY_MULT * (1.0 - f.officer_quality * 0.3);
    f.officer_quality = Math.max(OFFICER_QUALITY_FLOOR, f.officer_quality - officerLoss);
}

/**
 * E2 (OFFICER_LOSS_OWN_SHARE, rulings §420.2): the casualties and pre-battle strength the
 * primary defender's officer loss is computed from. `personnelAfter` is its personnel after
 * this battle's losses were applied; `ownShare` is its own applied share of the bill (null when
 * no split was computed). Off, or no split: the whole bill (legacy). On: its own share. Pure.
 */
export function primaryDefenderOfficerLossBasis(params: {
    personnelAfter: number;
    finalDefenderCas: number;
    ownShare: number | null;
    ownShareFlag: boolean;
}): { cas: number; preBattlePersonnel: number } {
    const cas = params.ownShareFlag && params.ownShare !== null
        ? Math.max(0, params.ownShare)
        : params.finalDefenderCas;
    return { cas, preBattlePersonnel: params.personnelAfter + cas };
}

/**
 * Map attacker outcome to defender's perspective (inverted).
 */
export function getDefenderOutcomePerspective(outcome: CombatOutcome): string {
    switch (outcome) {
        case 'decisive_victory': return 'catastrophic';
        case 'victory': return 'repulsed';
        case 'costly_victory': return 'stalemate';
        case 'stalemate': return 'costly_victory';
        case 'repulsed': return 'victory';
        case 'catastrophic': return 'decisive_victory';
        default: return outcome;
    }
}

/**
 * Apply disruption effects to a formation based on combat outcome.
 * Costly victory, repulsed, and catastrophic all cause disruption.
 * Repulsed/catastrophic also record the OSID from which the formation was repulsed.
 */
export function applyDisruptionFromOutcome(
    formation: FormationState,
    outcome: CombatOutcome,
    targetOsid: string,
    turn: number,
): void {
    if (outcome === 'costly_victory') (formation as { disrupted_turns?: number }).disrupted_turns = 1;
    if (outcome === 'repulsed' || outcome === 'catastrophic') {
        (formation as { disrupted_turns?: number }).disrupted_turns = 1;
        (formation as { last_repulsed_from?: { osid: string; turn: number } }).last_repulsed_from = {
            osid: targetOsid, turn,
        };
    }
}

export function applyDefenderBattleAftermath(params: {
    defenderFormations: FormationState[];
    outcome: CombatOutcome;
    primaryDefenderId?: FormationId;
    corpsFrontSectors?: Record<string, CorpsFrontSector>;
    /** Current turn — required for the faction cohesion-floor clamp (flag-gated). */
    turn?: number;
    /** War timeline for the faction cohesion-floor step-curve lookup (flag-gated). */
    warTimeline?: WarTimeline;
}): void {
    const defenderOutcome = getDefenderOutcomePerspective(params.outcome);
    const defenderCohesionDelta = COHESION_DEFENDER[params.outcome] ?? 0;
    // Engine-health experiment (RS brigade-attrition workstream, 2026-08-05):
    // the faction cohesion FLOOR (faction_progression.ts — "no formation drifts
    // below this floor") is enforced in runCohesionDrift but BYPASSED here: the
    // per-battle decrement clamps to 0, not to the floor. Because runCohesionDrift
    // skips brigades that fought this turn, a continuously-engaged brigade (RS
    // defends ~3x more than RBiH) never receives the floor at all — and cohesion
    // is the binding dissolution criterion in ~95% of RS destructions. Clamping
    // the decrement to each defender's OWN faction floor is a faction-SYMMETRIC
    // mechanism enforcing the already-documented invariant. RS's late-war floor
    // (20) equals the dissolution gate (20), so the historical late-war collapse
    // is preserved rather than erased.
    //
    // Experiment 2 (panel ITERATE, 2026-08-05): getFactionCohesionFloor returns
    // the RESTING-drift recovery floor, which is 62 for late-war RBiH — absurd as
    // a combat-damage wall (it made RBiH brigades combat-immune, over-advancing
    // into historically-RS ground: -20 matched_osids). Cap the clamp at
    // COMBAT_COHESION_FLOOR_CAP so combat can still erode cohesion below a
    // faction's RESTING baseline. The cap equals RS's maximum resting floor (35),
    // so every RS floor (which only ever DECLINES from 35) passes through
    // unchanged — RS's mid-war protection is preserved — while RBiH's 62
    // recovery-floor stops acting as a combat wall.
    //
    // DEFAULT-ON (owner-signed re-bless 2026-08-05, panel-unanimous SHIP: +2
    // anchors recovered, RS dissolution 61→32, 188w match 633→630). The
    // AWWV_COHESION_FLOOR_AT_DECREMENT flag is retained as an escape hatch:
    // explicit 'false'/'0' restores the pre-fix behavior for regression/comparison.
    const rawFloorFlag = process.env.AWWV_COHESION_FLOOR_AT_DECREMENT;
    const floorAtDecrement = rawFloorFlag !== 'false' && rawFloorFlag !== '0';
    for (const defender of params.defenderFormations) {
        (defender as { recent_battle_outcome?: string }).recent_battle_outcome = defenderOutcome;
        const isNonPrimaryFixedHomeDefender = isSameCorpsStandingOgHomeHolder(
            defender,
            params.primaryDefenderId,
            params.corpsFrontSectors,
        );
        const appliesLineAftermath = !isNonPrimaryFixedHomeDefender;
        if (appliesLineAftermath) {
            let nextCohesion = Math.max(0, Math.min(100, (defender.cohesion ?? 60) + defenderCohesionDelta));
            if (floorAtDecrement && defender.faction && params.turn != null) {
                const floor = getFactionCohesionFloor(defender.faction, params.turn, params.warTimeline);
                const clampFloor = Math.min(floor, COMBAT_COHESION_FLOOR_CAP);
                if (nextCohesion < clampFloor) nextCohesion = clampFloor;
            }
            defender.cohesion = nextCohesion;
            (defender as { defense_streak?: number }).defense_streak =
                (params.outcome === 'stalemate' || params.outcome === 'repulsed' || params.outcome === 'catastrophic')
                    ? Math.min(MAX_RESILIENCE_STREAK, ((defender as { defense_streak?: number }).defense_streak ?? 0) + 1)
                    : 0;
            const prevEntrenchment = (defender as { entrenchment_turns?: number }).entrenchment_turns ?? 0;
            (defender as { entrenchment_turns?: number }).entrenchment_turns =
                Math.max(0, prevEntrenchment - ENTRENCHMENT_DEGRADATION_PER_BATTLE);
        }
    }
}

function isSameCorpsStandingOgHomeHolder(
    defender: FormationState,
    primaryDefenderId: FormationId | undefined,
    sectors: Record<string, CorpsFrontSector> | undefined,
): boolean {
    if (!primaryDefenderId || defender.id === primaryDefenderId) return false;
    if (!defender.id || !defender.corps_id || !defender.faction || !defender.home_osid || !defender.location_osid) return false;
    if (!defender.tags?.includes('placement:fixed_home_osid')) return false;
    const assignment = defender.assignment;
    if (assignment?.kind !== 'sector' || !assignment.sector_id) return false;
    const assignedSector = sectors?.[assignment.sector_id];
    if (!assignedSector) return false;
    if (assignedSector.corps_id !== defender.corps_id || assignedSector.faction !== defender.faction) return false;
    const sectorMembers = [
        ...assignedSector.assigned_brigade_ids,
        ...assignedSector.reserve_brigade_ids,
        ...(assignedSector.rear_brigade_ids ?? []),
    ];
    if (!sectorMembers.includes(defender.id)) return false;
    if (!assignedSector.territory_osids.includes(defender.location_osid)) return false;

    return Object.values(sectors ?? {}).some((sector) =>
        sector.corps_id === defender.corps_id
        && sector.faction === defender.faction
        && sector.territory_osids.includes(defender.home_osid!),
    );
}

/**
 * Apply ammo crisis or pyrrhic victory effects.
 * Returns a snap event if conditions are met, null otherwise.
 * Mutates attacker formations: cohesion -10, posture forced to defend.
 */
export function applyAmmoCrisisPyrrhicEffects(params: {
    isAmmoCrisis: boolean;
    isPyrrhic: boolean;
    firstAttackerId: FormationId;
    targetOsid: string;
    attackerFormations: FormationState[];
}): AttackResolutionOsidSnapEvent | null {
    if (!params.isAmmoCrisis && !params.isPyrrhic) return null;
    const ev: AttackResolutionOsidSnapEvent = params.isAmmoCrisis
        ? {
            snap_type: 'ammo_crisis',
            trigger_phase: 'post_battle',
            attacker_brigade: params.firstAttackerId,
            target_osid: params.targetOsid,
            affected_formation: params.firstAttackerId,
            description: 'Attack force suffered ammunition/sustainment collapse after failed assault.',
            effects: { forced_posture: 'defend', attacker_cohesion_delta: -10 },
        }
        : {
            snap_type: 'pyrrhic_victory',
            trigger_phase: 'post_battle',
            attacker_brigade: params.firstAttackerId,
            target_osid: params.targetOsid,
            affected_formation: params.firstAttackerId,
            description: 'Assault succeeded but losses were severe enough to force a defensive reset.',
            effects: { forced_posture: 'defend', attacker_cohesion_delta: -10 },
        };
    for (const a of params.attackerFormations) {
        a.cohesion = Math.max(0, (a.cohesion ?? 60) - 10);
        a.posture = 'defend';
    }
    return ev;
}

/**
 * Apply post-battle morale effects to attacker and defender formations.
 * Attacker morale changes based on outcome; defender morale drops on flip,
 * gains if held and morale was not absorbed.
 */
export function applyPostBattleMorale(params: {
    attackerFormations: FormationState[];
    defenderFormation: FormationState | null;
    defenderFormations?: FormationState[];
    outcome: CombatOutcome;
    flip: boolean;
    moraleAbsorbed: boolean;
}): void {
    const { attackerFormations, defenderFormation, outcome, flip, moraleAbsorbed } = params;
    for (const a of attackerFormations) {
        if (a.morale === undefined) continue;
        switch (outcome) {
            case 'decisive_victory': a.morale = Math.min(100, a.morale + 3); break;
            case 'victory': a.morale = Math.min(100, a.morale + 1); break;
            case 'costly_victory': break;
            case 'stalemate': a.morale = Math.max(0, a.morale - 2); break;
            case 'repulsed': a.morale = Math.max(0, a.morale - 5); break;
            case 'catastrophic': a.morale = Math.max(0, a.morale - 10); break;
        }
    }
    const defenders = params.defenderFormations && params.defenderFormations.length > 0
        ? params.defenderFormations
        : defenderFormation
            ? [defenderFormation]
            : [];
    for (const defender of defenders) {
        if (defender.morale === undefined) continue;
        if (flip) {
            defender.morale = Math.max(0, defender.morale - 5);
        } else if (!moraleAbsorbed) {
            defender.morale = Math.min(100, defender.morale + 1);
        }
    }
}
