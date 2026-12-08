/**
 * plan.ts — PLAN phase for v0.8 Corps Commander Intelligence.
 *
 * Manages multi-turn commander intentions. A plan represents a sustained
 * operational objective: "Take Jajce in 4 weeks, concentrate 5 brigades at
 * Donji Vakuf." Plans are intentions, not orders — the EMIT phase converts
 * ready plans into actual CorpsOperations.
 *
 * Lifecycle: create → concentrating → ready → executing → (done via EMIT)
 *            create → concentrating → suspended → abandoned (if conditions worsen)
 *
 * Besieged Corps Rule: encircled corps (5th Corps Bihac) can still plan LOCAL
 * ops within 2 hops of zone boundary, but cannot plan distant offensives.
 *
 * Deterministic: strictCompare for all sorting, no Math.random(), no Date.now().
 *
 * ═══════════════════════════════════════════════════════════════
 * OWNERSHIP: Canonical
 * DOMAIN:    Operation planning — multi-turn commander intentions
 * ═══════════════════════════════════════════════════════════════
 *
 * DECIDES:   Whether to create, advance, suspend, or abandon an operational plan
 * WRITES:    Nothing in GameState directly — returns PlanDecision struct to commander_loop
 * READS:     ZoneAssessment, ForceEvaluation, surplus pool, previous plan state
 * MUST NOT:  create CorpsOperations directly — only intends; EMIT phase converts ready plans
 *
 * UPSTREAM:  assess.ts (zone assessment), allocate.ts (surplus pool)
 * DOWNSTREAM: emit.ts (converts ready plan → CorpsOperation)
 *
 * TRUTH INVARIANTS:
 * - Plans are intentions, not orders — no brigade movement or combat initiated here
 * - Besieged corps restricted to local ops within 2 hops of zone boundary
 * - Deterministic: strictCompare for all sorting, no Math.random(), no Date.now()
 * ═══════════════════════════════════════════════════════════════
 */

import type { FactionId, FormationId } from '../../../state/game_state.js';
import { strictCompare } from '../../../state/validateGameState.js';
import { OSID_EXTERIOR_BORDER_BY_OSID } from './osid_exterior_border_data.js';
import { spatialFriendlyDistance, spatialSameComponent } from '../../spatial_context.js';
import { areRbihHrhbAllied } from '../../early_war/alliance_update.js';

import type {
    CommanderBriefing,
    CommanderDecisionTrace,
    CommanderIntentCandidate,
    CommanderIntentType,
    CommanderLesson,
    CommanderPlan,
    CommanderPlanStatus,
    ForceQualityPlanSnapshot,
    ZoneAssessment,
    ZoneId,
    ForceAssessment,
    BrigadeEvaluation,
} from './commander_state.js';

import { BESIEGED_SURPLUS_HOP_LIMIT } from './allocate.js';
import { CRITICAL_MORALE_THRESHOLD, buildTerrainMultByOsid } from '../combat_math.js';
import { estimateSectorDefensePower } from '../operation_preparation.js';
import { MAX_EXHAUSTION_FOR_OPERATION, OPPORTUNITY_FLOOR_DEMOTE } from '../bot_constants.js';
import { estimateForceRatio, getOperationIntelConfidence } from '../operation_preparation.js';
import { derivePrimarySectorForBrigades } from '../corps_operation_helpers.js';
import { isReasonCodeTopicEnabled } from '../reason_code_debug.js';
import type { CorpsOperation, FormationState } from '../../../state/game_state.js';
import { getHeadQueuedPrePlannedBrigadeIds } from '../pre_planned_operations.js';
import { holdFreesCommander } from '../hold_frees_commander.js';
import { RECENT_RECAPTURE_WINDOW_TURNS } from '../contact_cells.js';
import { corpsHoldForbidsNewPlans } from '../stance_matter_holds.js';
import { isCorpsBoundByOct1995Ceasefire } from '../oct1995_ceasefire.js';
import {
    isEliteAuthoredForHistoricalOperation,
    isEliteReservedForHistoricalOperation,
} from '../historical_elite_reservations.js';
import {
    buildCorpsOperationReadinessInputSnapshot,
    computeCorpsOperationReadiness,
} from '../corps_operation_readiness.js';
import {
    isVrsContainPostureEnabled,
    isArbihContainPostureEnabled,
    isSrkStranglePostureEnabled,
} from '../contain_posture_gate.js';

/**
 * Is the contain-posture suppression ACTIVE for this besieging faction? Gates
 * the planner's read of `last_contained_osids_by_faction[faction]` on the
 * faction's OWN flag — so a save serialized with a contain flag ON, then resumed
 * with the flag OFF, does NOT honor the stale serialized set (default-off must be
 * a TRUE no-op for resumed saves, not just fresh runs).
 *
 * RS → Lane V (VRS enclave contain) OR SRK strangle (Sarajevo urban core):
 *   both write into `.RS` — the read gate must honor either flag so that when
 *   only one is ON the suppression still takes effect, and when both are OFF
 *   the stale serialized set is ignored (byte-identity preserved).
 * RBiH → Lane A flag (HVO enclave contain).
 * Any other faction → never contained.
 */
export function isContainSuppressionActiveFor(faction: FactionId): boolean {
    if (faction === 'RS') return isVrsContainPostureEnabled() || isSrkStranglePostureEnabled();
    if (faction === 'RBiH') return isArbihContainPostureEnabled();
    return false;
}

// ═══════════════════════════════════════════════════════════════════════════
// Constants
// ═══════════════════════════════════════════════════════════════════════════

/** Minimum surplus brigades required to create a plan. */
export const MIN_BRIGADES_FOR_PLAN = 3;
const BILATERAL_MIN_BRIGADES_FOR_PLAN = 2;
export const EMERGENT_OPERATION_MAX_BRIGADES = 6;

export function capEmergentOperationBrigades(requiredBrigades: number, bilateralOffensive: boolean): number {
    return bilateralOffensive
        ? requiredBrigades
        : Math.min(EMERGENT_OPERATION_MAX_BRIGADES, requiredBrigades);
}

export function isBilateralOpponentTarget(targetOsid: string, briefing: CommanderBriefing): boolean {
    const opponent = briefing.faction === 'RBiH'
        ? 'HRHB'
        : briefing.faction === 'HRHB'
            ? 'RBiH'
            : null;
    if (opponent === null) return false;
    return briefing.state_ref?.political.political_controllers?.[targetOsid] === opponent;
}

/**
 * Number of turns an OSID from a failed operation stays on cooldown.
 * Prevents re-attacking the same OSID immediately after a catastrophic outcome.
 * Transient and op-scoped — computed in-memory at plan creation, never stored in GameState.
 */
const CATASTROPHIC_OSID_COOLDOWN_TURNS = 4;

/** Fraction of required brigades at staging before plan is 'ready'. */
export const CONCENTRATION_READY_THRESHOLD = 0.8;

/** Turns of suspension before a plan is abandoned. */
export const MAX_SUSPENSION_TURNS = 3;

/** Brigades that can concentrate per turn (movement rate). */
export const PLAN_CONCENTRATION_RATE = 2;

/** Viability score below which a plan is abandoned. */
const VIABILITY_ABANDON_THRESHOLD = 0.2;

/** Score penalty applied when supply belief is critically low (< 0.2). Strong preference, not hard block. */
const CRITICAL_SUPPLY_PENALTY = 0.50;

/** Enemy tanks/artillery at or above this threshold force an extra brigade in planning. */
const HEAVY_ENEMY_TANK_THRESHOLD = 12;
const HEAVY_ENEMY_ARTILLERY_THRESHOLD = 12;
const HIGH_AVG_FATIGUE_PCT_FOR_NEW_PLAN = 65;

/** Max BFS hops from brigade location to objective approach OSID (matches emit.ts). */
const MAX_REACHABILITY_HOPS = 8;

function getEnemyEquipmentBrigadeBump(briefing: CommanderBriefing): number {
    const summary = briefing.enemy_equipment_summary;
    if (summary.infantry_only) return 0;
    if (
        summary.tanks >= HEAVY_ENEMY_TANK_THRESHOLD ||
        summary.artillery >= HEAVY_ENEMY_ARTILLERY_THRESHOLD
    ) {
        return 1;
    }
    return 0;
}

function getFatigueBlockReason(briefing: CommanderBriefing): string | null {
    if (briefing.avg_fatigue_pct >= HIGH_AVG_FATIGUE_PCT_FOR_NEW_PLAN) {
        return `average brigade fatigue ${briefing.avg_fatigue_pct}% too high for a fresh operation`;
    }
    return null;
}

function getCampaignRoleBlockReason(briefing: CommanderBriefing): string | null {
    if (briefing.campaign_role === 'economy' || briefing.campaign_role === 'contain') {
        return `campaign role ${briefing.campaign_role} forbids a fresh offensive plan`;
    }
    return null;
}

function getSyncRoleBlockReason(briefing: CommanderBriefing): string | null {
    if (briefing.campaign_sync_role === 'feint' || briefing.campaign_sync_role === 'fixing') {
        return `synchronized role ${briefing.campaign_sync_role} forbids a fresh offensive plan`;
    }
    return null;
}

function getPriorityTargetSet(briefing: CommanderBriefing): Set<string> {
    const syncTargets =
        briefing.campaign_sync_role === 'main_effort' || briefing.campaign_sync_role === 'supporting'
            ? briefing.campaign_sync_targets
            : [];
    const preferredTargets = syncTargets.length > 0 ? syncTargets : briefing.campaign_offensive_targets;
    return new Set(preferredTargets);
}

// ═══════════════════════════════════════════════════════════════════════════
// buildCatastrophicOsidCooldownSet — transient cooldown for failed objectives
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Builds an in-memory set of OSIDs that are on cooldown due to recent operation
 * failures. Only considers entries from the current operation window
 * (within CATASTROPHIC_OSID_COOLDOWN_TURNS turns).
 *
 * Canon constraint: this is transient and op-scoped — computed fresh each time
 * plan creation runs. It does NOT persist in GameState and does NOT function as
 * a faction-level or cross-operation exclusion list. This is categorically
 * different from the banned `avoided_osids_by_faction`.
 */
function buildCatastrophicOsidCooldownSet(
    briefing: CommanderBriefing,
    currentTurn: number,
): Set<string> {
    const cooldown = new Set<string>();
    const history = briefing.previous_state?.operation_history;
    if (!history) return cooldown;
    for (const entry of history) {
        if (entry.osids_lost.length === 0) continue;
        if ((currentTurn - entry.ended_turn) < CATASTROPHIC_OSID_COOLDOWN_TURNS) {
            for (const osid of entry.osids_lost) {
                cooldown.add(osid);
            }
        }
    }
    return cooldown;
}

// ═══════════════════════════════════════════════════════════════════════════
// PlanDecision — output of managePlan
// ═══════════════════════════════════════════════════════════════════════════

export interface PlanDecision {
    /** Updated or new plan, or null if no active plan. */
    plan: CommanderPlan | null;
    /** What happened to the plan this turn. */
    action: 'created' | 'advanced' | 'suspended' | 'abandoned' | 'launched' | 'none';
    /** Reason for the action. */
    reason: string;
    /** v0.8.1: Candidate intent competition trace. Only present when a new plan decision was made. */
    decision_trace?: CommanderDecisionTrace;
}

// ═══════════════════════════════════════════════════════════════════════════
// selectWinningIntent — v0.8.1 candidate intent competition
// ═══════════════════════════════════════════════════════════════════════════

/** Priority order for tie-breaking intent competition. Lower index wins. */
const INTENT_PRIORITY_ORDER: readonly CommanderIntentType[] = [
    'reinforce_zone',
    'recall_exposed_brigades',
    'stage_operation',
    'launch_opportunity',
    'thin_quiet_sector',
    'request_army_support',
    'hold_line',
];

/**
 * Generate, score, and select a winning intent from candidate competition.
 * Returns the winning CommanderIntentCandidate (or null if all blocked) plus
 * a full CommanderDecisionTrace for audit.
 *
 * All arithmetic is deterministic: no Math.random(), no Date.now().
 * Tie-breaking uses INTENT_PRIORITY_ORDER then strictCompare on zone_id.
 *
 * v0.8.1 Phase 3.
 */
export function selectWinningIntent(
    briefing: CommanderBriefing,
    zones: ZoneAssessment[],
    forces: ForceAssessment,
    surplusPool: BrigadeEvaluation[],
    turn: number,
    lessons?: readonly CommanderLesson[],
): {
    winner: CommanderIntentCandidate | null;
    trace: CommanderDecisionTrace;
} {
    // ─── Factor computations (all return [0, 1]) ──────────────────────────

    const supplyReadiness: number =
        briefing.previous_state?.belief_state?.supply_continuity_confidence ?? 0.5;

    // Threat ratio: fraction of zones under heavy/critical threat.
    // Use previous_state.threat_assessment if available; else proxy from zone posture.
    const prevThreat = briefing.previous_state?.threat_assessment;
    const threatRatio: number = (() => {
        if (prevThreat) {
            const pressure = prevThreat.overall_pressure;
            if (pressure === 'critical') return 1.0;
            if (pressure === 'heavy')    return 0.75;
            if (pressure === 'moderate') return 0.45;
            return 0.2; // 'low'
        }
        // Proxy: fraction of zones in defending/besieged posture
        if (zones.length === 0) return 0.3;
        const threatened = zones.filter(z => z.posture === 'defending' || z.posture === 'besieged').length;
        return Math.min(1.0, threatened / zones.length);
    })();

    const surplusRatio: number = Math.min(
        1.0,
        forces.total_surplus / Math.max(1, forces.total_brigades * 0.3),
    );

    // Corps operational exhaustion (0-1, higher = more capacity for ops)
    const corpsExhaustionCapacity: number = Math.max(
        0.0,
        1.0 - briefing.corps_exhaustion / MAX_EXHAUSTION_FOR_OPERATION,
    );
    // Faction strategic exhaustion drag: nation's accumulated suffering throttles
    // even fresh corps' offensive appetite. At 0: full willingness (1.0).
    // At 600+: floor 0.3 — never fully zero, corps exhaustion handles hard block.
    const factionExhaustionDrag: number = Math.max(
        0.3,
        1.0 - briefing.faction_war_exhaustion / 600,
    );
    const exhaustionPenalty: number = corpsExhaustionCapacity * factionExhaustionDrag;

    const fatigueReadiness: number = Math.max(
        0.0,
        1.0 - briefing.avg_fatigue_pct / HIGH_AVG_FATIGUE_PCT_FOR_NEW_PLAN,
    );

    const maxDeficit = zones.length > 0 ? Math.max(...zones.map(z => z.deficit), 0) : 0;
    const deficitUrgency: number = Math.min(1.0, maxDeficit / 4.0);

    const campaignAlignment: number = (() => {
        // FrontPriority.role values: 'primary' | 'secondary' | 'economy' | 'contain'
        const role = briefing.campaign_role;
        if (role === 'primary')      return 1.0;
        if (role === 'secondary')    return 0.75;
        if (role === null || role === undefined) return 0.5;
        if (role === 'contain')      return 0.25;
        // 'economy' or any other
        return 0.0;
    })();

    // ─── Hard-block flag helpers ──────────────────────────────────────────

    const isOffensiveBlockedByExhaustion =
        briefing.corps_exhaustion > MAX_EXHAUSTION_FOR_OPERATION;
    const isOffensiveBlockedByFatigue =
        briefing.avg_fatigue_pct >= HIGH_AVG_FATIGUE_PCT_FOR_NEW_PLAN;
    const isOffensiveBlockedByCampaignRole =
        briefing.campaign_role === 'economy' || briefing.campaign_role === 'contain';
    const isOffensiveBlockedBySyncRole =
        briefing.campaign_sync_role === 'feint' || briefing.campaign_sync_role === 'fixing';
    const isOffensiveBlockedByStance =
        briefing.corps_stance === 'defensive' || briefing.corps_stance === 'reorganize';
    // Flag A (HOLD-FREES-COMMANDER, §267): an outside-queue hold is not the corps' major operation.
    const isOffensiveBlockedByLiveMajorOp = briefing.active_operations.some(
        op => op.phase !== 'recovery' && op.type !== 'probe' && !holdFreesCommander(op),
    );
    const isCriticalSupply =
        supplyReadiness < 0.2 && briefing.previous_state?.belief_state != null;

    // ─── Candidate generation ─────────────────────────────────────────────

    const isHeavyOrCriticalPressure =
        prevThreat?.overall_pressure === 'heavy' ||
        prevThreat?.overall_pressure === 'critical' ||
        threatRatio >= 0.6;

    type CandidateDef = {
        type: CommanderIntentType;
        target_zone?: string;
        generate: boolean;
    };

    // "Quiet sector" proxy: a zone that is in balanced/projecting posture AND
    // has surplus brigades AND is NOT at the front under heavy pressure.
    // `is_quiet_for_screening` does not exist on ZoneAssessment; use low deficit +
    // non-besieged + non-defending posture + surplus as the discriminator.
    const hasQuietSector = zones.some(
        z =>
            (z.posture === 'balanced' || z.posture === 'projecting') &&
            z.surplus_brigades.length > 0 &&
            z.deficit === 0,
    );

    const hasExposedBrigade = surplusPool.some(
        ev => ev.is_disrupted || ev.morale < CRITICAL_MORALE_THRESHOLD,
    );

    const candidateDefs: CandidateDef[] = [
        // hold_line — always generated
        { type: 'hold_line', generate: true },

        // reinforce_zone — generated when there is a zone deficit or heavy pressure
        {
            type: 'reinforce_zone',
            generate: zones.some(z => z.deficit > 0) || isHeavyOrCriticalPressure,
        },

        // stage_operation — never generated (RF-L3d, 2026-11-15). Authored pre-planned
        // operations are launched only by the pre-planned launcher (inject-queued-operations),
        // with their own authorization, timing and rosters. The commander used to adopt the
        // queued NAME as a target-less plan that emitted nothing; a waiting queue must not make
        // the corps more offensive on its own initiative either. The member stays in
        // CommanderIntentType for saved traces.
        { type: 'stage_operation', generate: false },

        // launch_opportunity — enough surplus AND a projecting/balanced zone
        {
            type: 'launch_opportunity',
            generate:
                surplusPool.length >= MIN_BRIGADES_FOR_PLAN &&
                zones.some(z => z.posture === 'projecting' || z.posture === 'balanced'),
        },

        // thin_quiet_sector — quiet zone with extractable surplus
        { type: 'thin_quiet_sector', generate: hasQuietSector },

        // recall_exposed_brigades — disrupted or critically-low-morale brigades in surplus
        { type: 'recall_exposed_brigades', generate: hasExposedBrigade },

        // request_army_support — heavy/critical pressure AND no surplus to self-fix
        {
            type: 'request_army_support',
            generate: isHeavyOrCriticalPressure && forces.total_surplus === 0,
        },
    ];

    // Cap at 5: keep hold_line + stage_operation + launch_opportunity + reinforce_zone always,
    // then fill remaining slots by priority: recall > thin > request.
    const PRIORITY_ORDER_FOR_CAP: CommanderIntentType[] = [
        'hold_line',
        'stage_operation',
        'launch_opportunity',
        'reinforce_zone',
        'recall_exposed_brigades',
        'thin_quiet_sector',
        'request_army_support',
    ];
    const MAX_CANDIDATES = 5;

    const qualifiedDefs = candidateDefs.filter(d => d.generate);
    let selectedDefs: CandidateDef[];
    if (qualifiedDefs.length <= MAX_CANDIDATES) {
        selectedDefs = qualifiedDefs;
    } else {
        // Sort by priority order, then slice to MAX_CANDIDATES
        selectedDefs = [...qualifiedDefs].sort((a, b) => {
            const ai = PRIORITY_ORDER_FOR_CAP.indexOf(a.type);
            const bi = PRIORITY_ORDER_FOR_CAP.indexOf(b.type);
            return ai - bi;
        }).slice(0, MAX_CANDIDATES);
    }

    // ─── Build scored candidates ──────────────────────────────────────────

    // appliedLessonIds accumulates across candidates via closure (set in lesson delta block).
    const appliedLessonIds = new Set<string>();
    // appliedRelationshipIds accumulates across candidates via closure (set in relationship delta block).
    const appliedRelationshipIds = new Set<string>();

    const allCandidates: CommanderIntentCandidate[] = selectedDefs.map(def => {
        const { type } = def;
        const targetZone = def.target_zone;
        const intentId = `${type}:${turn}:${targetZone ?? 'corps'}`;

        // Compute score and breakdown
        let score: number;
        let score_breakdown: Record<string, number>;

        switch (type) {
            case 'hold_line': {
                const t = 0.4 * threatRatio;
                const s = 0.3 * (1 - surplusRatio);
                const r = 0.3 * (1 - supplyReadiness);
                score = t + s + r;
                score_breakdown = { threat_ratio: t, surplus_inverse: s, supply_inverse: r };
                break;
            }
            case 'reinforce_zone': {
                const d = 0.45 * deficitUrgency;
                const t = 0.30 * threatRatio;
                const s = 0.25 * (1 - surplusRatio);
                score = d + t + s;
                score_breakdown = { deficit_urgency: d, threat_ratio: t, surplus_inverse: s };
                break;
            }
            case 'stage_operation': {
                const r = 0.25 * supplyReadiness;
                const s = 0.25 * surplusRatio;
                const t = 0.20 * (1 - threatRatio);
                const e = 0.15 * exhaustionPenalty;
                const f = 0.10 * fatigueReadiness;
                const c = 0.05 * campaignAlignment;
                score = r + s + t + e + f + c;
                score_breakdown = {
                    supply_readiness: r,
                    surplus_ratio: s,
                    faction_exhaustion_drag: factionExhaustionDrag,
                    threat_inverse: t,
                    exhaustion_penalty: e,
                    fatigue_readiness: f,
                    campaign_alignment: c,
                };
                // Critical supply: strong soft penalty (reclassified from hard block in Phase 5)
                if (isCriticalSupply) {
                    score -= CRITICAL_SUPPLY_PENALTY;
                    score_breakdown = { ...score_breakdown, critical_supply_penalty: -CRITICAL_SUPPLY_PENALTY };
                }
                break;
            }
            case 'launch_opportunity': {
                const s = 0.30 * surplusRatio;
                const r = 0.25 * supplyReadiness;
                const t = 0.20 * (1 - threatRatio);
                const e = 0.15 * exhaustionPenalty;
                const f = 0.10 * fatigueReadiness;
                score = s + r + t + e + f;
                score_breakdown = {
                    surplus_ratio: s,
                    supply_readiness: r,
                    threat_inverse: t,
                    faction_exhaustion_drag: factionExhaustionDrag,
                    exhaustion_penalty: e,
                    fatigue_readiness: f,
                };
                // Critical supply: strong soft penalty (reclassified from hard block in Phase 5)
                if (isCriticalSupply) {
                    score -= CRITICAL_SUPPLY_PENALTY;
                    score_breakdown = { ...score_breakdown, critical_supply_penalty: -CRITICAL_SUPPLY_PENALTY };
                }
                break;
            }
            case 'thin_quiet_sector': {
                const s = 0.35 * (1 - surplusRatio);
                const t = 0.40 * (1 - threatRatio);
                const r = 0.25 * supplyReadiness;
                score = s + t + r;
                score_breakdown = { surplus_inverse: s, threat_inverse: t, supply_readiness: r };
                break;
            }
            case 'recall_exposed_brigades': {
                const disruptedCount = surplusPool.filter(
                    ev => ev.is_disrupted || ev.morale < CRITICAL_MORALE_THRESHOLD,
                ).length;
                const disruptionRatio = disruptedCount / Math.max(1, surplusPool.length);
                const d = 0.55 * disruptionRatio;
                const t = 0.30 * threatRatio;
                const r = 0.15 * (1 - supplyReadiness);
                score = d + t + r;
                score_breakdown = { disruption_ratio: d, threat_ratio: t, supply_inverse: r };
                break;
            }
            case 'request_army_support': {
                const t = 0.50 * threatRatio;
                const d = 0.30 * deficitUrgency;
                const r = 0.20 * (1 - supplyReadiness);
                score = t + d + r;
                score_breakdown = { threat_ratio: t, deficit_urgency: d, supply_inverse: r };
                break;
            }
            default: {
                score = 0;
                score_breakdown = {};
            }
        }

        // ─── Personality modifiers (additive post-score) ──────────────────────────
        const personality = briefing.officer_personality;
        let personalityDelta = 0;
        const isOffensiveIntent = type === 'stage_operation' || type === 'launch_opportunity';
        const isDefensiveIntent = type === 'hold_line' || type === 'reinforce_zone';

        if (isOffensiveIntent) {
            personalityDelta += (personality.aggression - 0.5) * 0.20;
            personalityDelta += (personality.initiative - 0.5) * 0.08;
        }
        if (isDefensiveIntent) {
            personalityDelta += (personality.caution - 0.5) * 0.20;
        }

        if (personalityDelta !== 0) {
            score += personalityDelta;
            score_breakdown = { ...score_breakdown, personality_delta: personalityDelta };
        }

        // ─── Lesson modifiers (additive post-score) ───────────────────────────
        let lessonDelta = 0;
        const sortedLessons = [...(lessons ?? [])].sort((a, b) => strictCompare(a.lesson_id, b.lesson_id));

        for (const lesson of sortedLessons) {
            // Skip expired lessons (defensive; emit.ts should have filtered these)
            if (lesson.expires_turn !== undefined && lesson.expires_turn <= turn) continue;

            const isRelevantToZone = !lesson.zone_id || lesson.zone_id === (targetZone ?? null);
            if (!isRelevantToZone) continue;

            let delta = 0;
            if (lesson.category === 'offensive_failure' && isOffensiveIntent) {
                delta = lesson.weight; // negative weight dampens offensive
            } else if (lesson.category === 'success_pattern' && isOffensiveIntent) {
                delta = lesson.weight; // positive weight boosts offensive
            }
            // Other categories deferred to Phase 5/6

            if (delta !== 0) {
                lessonDelta += delta;
                appliedLessonIds.add(lesson.lesson_id);
            }
        }

        // Cap lesson delta to prevent runaway accumulation
        const LESSON_DELTA_CAP = 0.35;
        lessonDelta = Math.max(-LESSON_DELTA_CAP, Math.min(LESSON_DELTA_CAP, lessonDelta));

        if (lessonDelta !== 0) {
            score += lessonDelta;
            score_breakdown = { ...score_breakdown, lesson_delta: lessonDelta };
        }

        // ─── Relationship modifiers (additive post-score) ───────────────────────
        const relationships = briefing.previous_state?.relationships;
        let relationshipDelta = 0;
        const appliedRelationshipKeys: string[] = [];

        if (relationships) {
            const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

            if (type === 'stage_operation' || type === 'launch_opportunity') {
                // player_trust: player confidence in this commander boosts offensive willingness
                const ptDelta = clamp((relationships.player_trust - 0.5) * 0.12, -0.06, 0.06);
                if (ptDelta !== 0) {
                    relationshipDelta += ptDelta;
                    appliedRelationshipKeys.push(`player_trust:${type}`);
                }
            }

            if (type === 'stage_operation') {
                // patron_alignment × campaignAlignment: obedience to political authority
                // Only fires when campaign has assigned a meaningful role
                const paDelta = clamp((relationships.patron_alignment - 0.5) * campaignAlignment * 0.12, -0.06, 0.06);
                if (paDelta !== 0) {
                    relationshipDelta += paDelta;
                    appliedRelationshipKeys.push(`patron_alignment:stage_operation`);
                }
            }

            if (type === 'request_army_support') {
                // sibling_corps_trust (avg): trust in neighbors affects willingness to request HQ support
                const sibValues = Object.values(relationships.sibling_corps_trust);
                const avgSiblingTrust = sibValues.length > 0
                    ? sibValues.reduce((a, b) => a + b, 0) / sibValues.length
                    : 0.5;
                const stDelta = clamp((avgSiblingTrust - 0.5) * 0.12, -0.06, 0.06);
                if (stDelta !== 0) {
                    relationshipDelta += stDelta;
                    appliedRelationshipKeys.push(`sibling_corps_trust:request_army_support`);
                }
            }

            // Outer cap: ±0.15
            const RELATIONSHIP_DELTA_CAP = 0.15;
            relationshipDelta = Math.max(-RELATIONSHIP_DELTA_CAP, Math.min(RELATIONSHIP_DELTA_CAP, relationshipDelta));
        }

        if (relationshipDelta !== 0) {
            score += relationshipDelta;
            score_breakdown = { ...score_breakdown, relationship_delta: relationshipDelta };
        }

        for (const k of appliedRelationshipKeys) appliedRelationshipIds.add(k);

        // ─── Hard-block rules ─────────────────────────────────────────────
        const blockedBy: string[] = [];
        const isOffensive = type === 'stage_operation' || type === 'launch_opportunity';

        if (isOffensive) {
            if (isOffensiveBlockedByExhaustion)
                blockedBy.push('corps_exhaustion_exceeds_threshold');
            if (isOffensiveBlockedByFatigue)
                blockedBy.push('average_fatigue_too_high');
            if (isOffensiveBlockedByCampaignRole)
                blockedBy.push('campaign_role_forbids_offensive');
            if (isOffensiveBlockedBySyncRole)
                blockedBy.push('sync_role_forbids_offensive');
            if (isOffensiveBlockedByStance)
                blockedBy.push('corps_stance_forbids_offensive');
            if (isOffensiveBlockedByLiveMajorOp)
                blockedBy.push('major_operation_already_active');
        }

        if (type === 'request_army_support' && forces.total_surplus > 0) {
            blockedBy.push('surplus_available_no_hq_request');
        }

        return {
            intent_id: intentId,
            type,
            // ZoneId is a branded string; cast is safe — values come from zone_id fields.
            target_zone: targetZone as ZoneId | undefined,
            score,
            score_breakdown,
            blocked_by: blockedBy,
        } satisfies CommanderIntentCandidate;
    });

    // ─── Winner selection ─────────────────────────────────────────────────

    const eligibleCandidates = allCandidates.filter(c => c.blocked_by.length === 0);

    let winner: CommanderIntentCandidate | null = null;
    if (eligibleCandidates.length > 0) {
        const sorted = [...eligibleCandidates].sort((a, b) => {
            // Primary: score descending
            const scoreDiff = b.score - a.score;
            if (Math.abs(scoreDiff) > 1e-9) return scoreDiff > 0 ? 1 : -1;
            // Tie-break 1: intent type priority (lower index wins)
            const ai = INTENT_PRIORITY_ORDER.indexOf(a.type);
            const bi = INTENT_PRIORITY_ORDER.indexOf(b.type);
            if (ai !== bi) return ai - bi;
            // Tie-break 2: zone_id lexicographic
            return strictCompare(a.target_zone ?? 'corps', b.target_zone ?? 'corps');
        });
        winner = sorted[0] ?? null;
    }

    // ─── Trace ────────────────────────────────────────────────────────────

    const trace: CommanderDecisionTrace = {
        turn,
        winning_intent_id: winner?.intent_id ?? null,
        candidates: allCandidates,
        hard_constraints: [...new Set(allCandidates.flatMap(c => [...c.blocked_by]))].sort(strictCompare),
        lessons_applied: [...appliedLessonIds].sort(strictCompare),
        relationships_applied: [...appliedRelationshipIds].sort(strictCompare),
    };

    return { winner, trace };
}

// ═══════════════════════════════════════════════════════════════════════════
// managePlan — main entry point
// ═══════════════════════════════════════════════════════════════════════════

/**
// ═══════════════════════════════════════════════════════════════════════════
// Phase 4 (Force Quality Foundation) — Force-quality soft gate
// ═══════════════════════════════════════════════════════════════════════════

/** Phase 4: thresholds for force-quality soft gates. Placeholder/explicit values
 *  (not tuned). Tuning is a separate packet (P2 in audit). When raising these
 *  thresholds, refresh manifest baselines deliberately. */
const FORCE_QUALITY_OPERATION_READINESS_GATE = 0.30;
const FORCE_QUALITY_AXIS_COORDINATION_GATE = 0.45;
const FORCE_QUALITY_STAGING_RELIABILITY_GATE = 0.40;
const FORCE_QUALITY_STAGING_EXTENSION = 0.5; // 50% extension to planning duration

/**
 * Apply Phase 4 force-quality soft gates to a freshly-created plan.
 *
 * Pure helper (mutates nothing) — returns a possibly-modified PlanDecision plus
 * the trait snapshot. Implements three soft gates per architecture contract
 * (`docs/plans/2026-05-01-force-quality-operation-architecture-contract.md`):
 *
 * 1. operation_readiness < 0.30 → flag plan as `force_quality_blocked` (proposal
 *    still proceeds; the flag is for diagnostics + downstream decision making).
 * 2. axis_coordination < 0.45 → cap max axes to 1 (recorded for emit consumers).
 * 3. staging_reliability < 0.40 → extend planning duration by 50%.
 *
 * No combat math is touched; only the proposal/staging gate path.
 */
function applyForceQualitySoftGates(
    decision: PlanDecision,
    briefing: CommanderBriefing,
): PlanDecision {
    const plan = decision.plan;
    if (!plan) return decision;
    const state = briefing.state_ref;
    if (!state) return decision; // unit-test fallback: skip gate when state is absent

    const traits = computeCorpsOperationReadiness(state, briefing.corps_id);
    const inputs = buildCorpsOperationReadinessInputSnapshot(state, briefing.corps_id);

    const blocked = traits.operation_readiness < FORCE_QUALITY_OPERATION_READINESS_GATE;
    const lowAxisCoord = traits.axis_coordination < FORCE_QUALITY_AXIS_COORDINATION_GATE;
    const lowStaging = traits.staging_reliability < FORCE_QUALITY_STAGING_RELIABILITY_GATE;

    const gateLabels: string[] = [];
    if (blocked) gateLabels.push('soft_block');
    if (lowAxisCoord) gateLabels.push('axis_cap');
    if (lowStaging) gateLabels.push('staging_extended');
    const appliedGate = (gateLabels.length === 0
        ? 'none'
        : gateLabels.join('+')) as ForceQualityPlanSnapshot['applied_gate'];

    const snapshot: ForceQualityPlanSnapshot = {
        traits,
        inputs,
        applied_gate: appliedGate,
    };

    // Compute updated plan fields. Plans are readonly, so spread + replace.
    const concentrationDuration = plan.target_ready_turn - plan.created_turn;
    const extendedConcentration = lowStaging
        ? Math.max(1, Math.ceil(concentrationDuration * (1 + FORCE_QUALITY_STAGING_EXTENSION)))
        : concentrationDuration;
    const newTargetReadyTurn = lowStaging
        ? plan.created_turn + extendedConcentration
        : plan.target_ready_turn;

    const updatedPlan: CommanderPlan = {
        ...plan,
        target_ready_turn: newTargetReadyTurn,
        force_quality_blocked: blocked || undefined,
        force_quality_traits: snapshot,
        ...(lowAxisCoord ? { force_quality_max_axes: 1 } : {}),
    };

    const reasonSuffix = gateLabels.length > 0
        ? ` (force_quality: ${gateLabels.join(', ')})`
        : '';

    return {
        ...decision,
        plan: updatedPlan,
        reason: decision.reason + reasonSuffix,
    };
}

/**
 * Phase 4 (Force Quality Foundation): augment a CommanderDecisionTrace with the
 * force-quality readiness snapshot. Pure helper — returns a new trace object
 * with the snapshot field set when present; returns the input trace untouched
 * when no snapshot is available.
 */
function augmentTraceWithForceQuality(
    trace: CommanderDecisionTrace | undefined,
    snapshot: ForceQualityPlanSnapshot | undefined,
): CommanderDecisionTrace | undefined {
    if (!trace) return trace;
    if (!snapshot) return trace;
    return { ...trace, force_quality_traits: snapshot };
}

/**
 * Manage the commander's multi-turn plan:
 * 1. If no plan exists, evaluate whether to create one (pre-planned ops first, then opportunity).
 * 2. If plan exists, advance it (check viability, update concentration progress).
 * 3. Plans can be suspended (threat on flank) or abandoned (lost too many brigades).
 */
export function managePlan(
    briefing: CommanderBriefing,
    zones: ZoneAssessment[],
    forces: ForceAssessment,
    surplusPool: BrigadeEvaluation[],
    previousPlan: CommanderPlan | null,
    turn: number,
): PlanDecision {
    // If we have an existing plan, manage its lifecycle
    if (previousPlan) {
        return advanceExistingPlan(briefing, zones, forces, surplusPool, previousPlan, turn);
    }

    // No existing plan — evaluate whether to create one.
    // Defensive / reorganizing corps do not initiate new offensive plans.
    if (briefing.corps_stance === 'defensive' || briefing.corps_stance === 'reorganize') {
        return {
            plan: null,
            action: 'none',
            reason: `corps in ${briefing.corps_stance} stance — no new plans`,
            decision_trace: {
                turn,
                winning_intent_id: null,
                candidates: [],
                hard_constraints: ['corps_stance_forbids_offensive'],
                lessons_applied: [],
                relationships_applied: [],
            },
        };
    }

    if (briefing.corps_exhaustion > MAX_EXHAUSTION_FOR_OPERATION) {
        return {
            plan: null,
            action: 'none',
            reason: `corps exhaustion ${briefing.corps_exhaustion} above operation threshold ${MAX_EXHAUSTION_FOR_OPERATION}`,
            decision_trace: {
                turn,
                winning_intent_id: null,
                candidates: [],
                hard_constraints: ['corps_exhaustion_exceeds_threshold'],
                lessons_applied: [],
                relationships_applied: [],
            },
        };
    }

    const fatigueBlockReason = getFatigueBlockReason(briefing);
    if (fatigueBlockReason) {
        return {
            plan: null,
            action: 'none',
            reason: fatigueBlockReason,
            decision_trace: {
                turn,
                winning_intent_id: null,
                candidates: [],
                hard_constraints: ['average_fatigue_too_high'],
                lessons_applied: [],
                relationships_applied: [],
            },
        };
    }

    const campaignRoleBlockReason = getCampaignRoleBlockReason(briefing);
    if (campaignRoleBlockReason) {
        return {
            plan: null,
            action: 'none',
            reason: campaignRoleBlockReason,
            decision_trace: {
                turn,
                winning_intent_id: null,
                candidates: [],
                hard_constraints: ['campaign_role_forbids_offensive'],
                lessons_applied: [],
                relationships_applied: [],
            },
        };
    }

    const syncRoleBlockReason = getSyncRoleBlockReason(briefing);
    if (syncRoleBlockReason) {
        return {
            plan: null,
            action: 'none',
            reason: syncRoleBlockReason,
            decision_trace: {
                turn,
                winning_intent_id: null,
                candidates: [],
                hard_constraints: ['sync_role_forbids_offensive'],
                lessons_applied: [],
                relationships_applied: [],
            },
        };
    }

    // Guard: if this corps already has a live non-recovery, non-probe op, do not create a new plan.
    // Probes are independent of the plan system (created directly in emit.ts when ops.length === 0)
    // and must not block opportunity plan creation — otherwise corps with only probes running
    // (e.g. arbih_1st_corps) are starved of sector_attack ops indefinitely.
    // Flag A (HOLD-FREES-COMMANDER, §267): an outside-queue hold ties down only its own line, so it
    // is not this corps' major operation; the commander still plans in its other task groups.
    const hasLiveMajorOp = briefing.active_operations.some(
        op => op.phase !== 'recovery' && op.type !== 'probe' && !holdFreesCommander(op)
    );
    if (hasLiveMajorOp) {
        return {
            plan: null,
            action: 'none',
            reason: 'major operation already active for this corps',
            decision_trace: {
                turn,
                winning_intent_id: null,
                candidates: [],
                hard_constraints: ['major_operation_already_active'],
                lessons_applied: [],
                relationships_applied: [],
            },
        };
    }

    // A designated ARBiH bilateral attacker has already received a bounded,
    // front-derived target list from corps diversion. Try to turn that explicit
    // intent into a canonical opportunity plan before generic intent competition;
    // all normal force, reachability, fatigue, exhaustion, and operation-slot
    // gates above and inside tryCreateFromOpportunity still apply.
    // Brigades the due queue head holds for its authored operation are not the commander's to
    // plan with (RF-L3d): the launcher would otherwise lose them to an opportunity operation and
    // can drop below its participant floor. Same rule the probe paths already apply (emit.ts).
    const queueHeadHeld = briefing.state_ref
        ? getHeadQueuedPrePlannedBrigadeIds(briefing.state_ref)
        : new Set<FormationId>();
    const planPool = queueHeadHeld.size > 0
        ? surplusPool.filter(ev => !queueHeadHeld.has(ev.brigade_id as FormationId))
        : surplusPool;

    if (briefing.bilateral_offensive && briefing.campaign_offensive_targets.length > 0) {
        const bilateralDecision = tryCreateFromOpportunity(briefing, zones, forces, planPool, turn);
        if (bilateralDecision) {
            const gated = applyForceQualitySoftGates(bilateralDecision, briefing);
            const stagedPlan = gated.plan?.concentration_progress === 1
                ? { ...gated.plan, status: 'ready' as const, target_ready_turn: turn }
                : gated.plan;
            return {
                ...gated,
                plan: stagedPlan,
                reason: `bilateral offensive directive: ${gated.reason}`,
            };
        }
    }

    // v0.8.1 Phase 3: Candidate intent competition.
    // Run the competition to determine what the commander *wants* to do this turn.
    // The existing stance/exhaustion/fatigue/role guards above already enforce the same
    // hard-block conditions, so any `stage_operation` or `launch_opportunity` winner
    // here is already known-eligible for offensive planning.
    const { winner, trace } = selectWinningIntent(briefing, zones, forces, planPool, turn, briefing.previous_state?.lessons);

    // Route based on winning intent type. Pre-planned operations are not adopted here
    // (RF-L3d): their launcher owns them, and the queued entries are names, not definitions.
    const offensiveWinner =
        winner?.type === 'stage_operation' || winner?.type === 'launch_opportunity';

    if (offensiveWinner) {
        // Opportunity (weak/undefended enemy zone adjacent to surplus)
        const opportunityDecision = tryCreateFromOpportunity(briefing, zones, forces, planPool, turn);
        if (opportunityDecision) {
            const gated = applyForceQualitySoftGates(opportunityDecision, briefing);
            const augmentedTrace = augmentTraceWithForceQuality(trace, gated.plan?.force_quality_traits);
            return { ...gated, decision_trace: augmentedTrace };
        }

        // Offensive winner but underlying plan functions returned null (e.g. no reachable targets).
        return { plan: null, action: 'none', reason: 'no viable plan available', decision_trace: trace };
    }

    // Non-offensive intent won (hold_line, reinforce_zone, thin_quiet_sector,
    // recall_exposed_brigades, request_army_support) or all candidates were blocked.
    return {
        plan: null,
        action: 'none',
        reason: winner
            ? `intent competition selected ${winner.type}`
            : 'all candidates blocked',
        decision_trace: trace,
    };
}

// ═══════════════════════════════════════════════════════════════════════════
// advanceExistingPlan — lifecycle management for active plans
// ═══════════════════════════════════════════════════════════════════════════

function advanceExistingPlan(
    briefing: CommanderBriefing,
    zones: ZoneAssessment[],
    forces: ForceAssessment,
    surplusPool: BrigadeEvaluation[],
    plan: CommanderPlan,
    turn: number,
): PlanDecision {
    // Clear already-abandoned plans so new plans can be created next turn.
    // Abandoned plans are stored in state for one turn to allow EMIT to see the reason,
    // but on the NEXT advance they must be cleared rather than re-evaluated. This runs first
    // (package P3, consult 4 step 2): when it ran after the bilateral check, a bilateral plan
    // abandoned by the ceasefire or Washington was re-abandoned every turn and never cleared,
    // locking the corps out of planning for the rest of the war.
    if (plan.status === 'abandoned') {
        return { plan: null, action: 'none', reason: 'clearing abandoned plan' };
    }

    if (plan.bilateral_offensive) {
        const bilateralState = briefing.state_ref?.political.rbih_hrhb_state;
        if (bilateralState?.ceasefire_active || bilateralState?.washington_signed) {
            return {
                plan: { ...plan, status: 'abandoned' },
                action: 'abandoned',
                reason: bilateralState.washington_signed
                    ? 'Washington Agreement ended bilateral offensive authority'
                    : 'bilateral ceasefire ended offensive authority',
            };
        }
    }

    // October 1995 general ceasefire (council fix 3): a plan not yet handed to execution is
    // abandoned, like the bilateral-ceasefire rule above, so no offensive becomes ready or is put
    // to the president for authorization while the ceasefire holds. Inert without the ceasefire.
    if (plan.status !== 'executing' && isCorpsBoundByOct1995Ceasefire(briefing.state_ref, briefing.corps_id)) {
        return {
            plan: { ...plan, status: 'abandoned' },
            action: 'abandoned',
            reason: 'the October 1995 ceasefire ended offensive authority',
        };
    }

    // Check for abandon conditions first
    const abandonReason = checkAbandonConditions(plan, zones, surplusPool, turn);
    if (abandonReason) {
        return {
            plan: { ...plan, status: 'abandoned' },
            action: 'abandoned',
            reason: abandonReason,
        };
    }

    // Check for suspend conditions
    const suspendReason = checkSuspendConditions(plan, zones, surplusPool, briefing);
    if (suspendReason) {
        // If already suspended, check duration using suspended_since_turn
        if (plan.status === 'suspended') {
            const suspendedSince = plan.suspended_since_turn ?? turn;
            const suspendedTurns = turn - suspendedSince;
            if (suspendedTurns >= MAX_SUSPENSION_TURNS) {
                return {
                    plan: { ...plan, status: 'abandoned' },
                    action: 'abandoned',
                    reason: `suspended for ${suspendedTurns} turns: ${suspendReason}`,
                    decision_trace: {
                        turn,
                        winning_intent_id: null,
                        candidates: [],
                        hard_constraints: ['plan_abandoned_suspension_timeout'],
                        lessons_applied: [],
                        relationships_applied: [],
                    },
                };
            }
        }
        // Record the turn suspension started (preserve existing value if already suspended)
        const suspendedSince = plan.status === 'suspended' ? plan.suspended_since_turn : turn;
        return {
            plan: { ...plan, status: 'suspended', suspension_reason: suspendReason, suspended_since_turn: suspendedSince },
            action: 'suspended',
            reason: suspendReason,
            decision_trace: {
                turn,
                winning_intent_id: null,
                candidates: [],
                hard_constraints: [`plan_suspended_${suspendReason.replace(/\s+/g, '_').toLowerCase().slice(0, 40)}`],
                lessons_applied: [],
                relationships_applied: [],
            },
        };
    }

    // Executing plans have been handed to EMIT — they're done from the planner's perspective.
    // Clear the plan so new plans can be created next turn.
    if (plan.status === 'executing') {
        return {
            plan: null,
            action: 'none',
            reason: 'plan handed to execution pipeline',
        };
    }

    // If previously suspended, resume to concentrating
    const effectiveStatus: CommanderPlanStatus = plan.status === 'suspended' ? 'concentrating' : plan.status;

    // Presidential stance hold (posture model option 2): a hold at Defensive or below stops a
    // concentrating plan from becoming ready, since a ready plan launches its operation in this
    // same pass. The plan is suspended (normal timeout applies); a stored ready/executing plan
    // has already launched, so running operations continue. Inert without a hold.
    if (effectiveStatus === 'concentrating' && corpsHoldForbidsNewPlans(briefing.state_ref, briefing.corps_id, turn)) {
        const holdReason = 'presidential hold forbids new offensives';
        const suspendedSince = plan.status === 'suspended' ? (plan.suspended_since_turn ?? turn) : turn;
        if (plan.status === 'suspended' && turn - suspendedSince >= MAX_SUSPENSION_TURNS) {
            return {
                plan: { ...plan, status: 'abandoned' },
                action: 'abandoned',
                reason: `suspended for ${turn - suspendedSince} turns: ${holdReason}`,
                decision_trace: {
                    turn,
                    winning_intent_id: null,
                    candidates: [],
                    hard_constraints: ['plan_abandoned_suspension_timeout'],
                    lessons_applied: [],
                    relationships_applied: [],
                },
            };
        }
        return {
            plan: { ...plan, status: 'suspended', suspension_reason: holdReason, suspended_since_turn: suspendedSince },
            action: 'suspended',
            reason: holdReason,
            decision_trace: {
                turn,
                winning_intent_id: null,
                candidates: [],
                hard_constraints: ['presidential_stance_hold'],
                lessons_applied: [],
                relationships_applied: [],
            },
        };
    }

    // Compute concentration progress — time-based, not location-based.
    // Concentration orders are planning artefacts; no downstream system physically
    // moves brigades to the staging zone, so we measure elapsed turns vs target.
    const concentrationDuration = plan.target_ready_turn - plan.created_turn;
    const concentrationProgress = concentrationDuration <= 0
        ? 1.0
        : Math.min(1.0, (turn - plan.created_turn) / concentrationDuration);

    // Compute viability
    const viability = computeViabilityScore(plan, zones, surplusPool);

    if (viability < VIABILITY_ABANDON_THRESHOLD) {
        return {
            plan: { ...plan, status: 'abandoned', viability_score: viability },
            action: 'abandoned',
            reason: `viability dropped to ${viability.toFixed(2)}`,
            decision_trace: {
                turn,
                winning_intent_id: null,
                candidates: [],
                hard_constraints: ['plan_abandoned_viability'],
                lessons_applied: [],
                relationships_applied: [],
            },
        };
    }

    // Ready check: enough brigades concentrated
    if (effectiveStatus === 'concentrating' && concentrationProgress >= CONCENTRATION_READY_THRESHOLD) {
        const readyPlan: CommanderPlan = {
            ...plan,
            status: 'ready',
            concentration_progress: concentrationProgress,
            viability_score: viability,
            suspended_since_turn: undefined,
        };
        return {
            plan: readyPlan,
            action: 'advanced',
            reason: `concentration complete (${(concentrationProgress * 100).toFixed(0)}%), ready to launch`,
        };
    }

    // Launch check: ready for 1+ turns means execute
    if (effectiveStatus === 'ready' || plan.status === 'ready') {
        const launchPlan: CommanderPlan = {
            ...plan,
            status: 'executing',
            concentration_progress: concentrationProgress,
            viability_score: viability,
            suspended_since_turn: undefined,
        };
        return {
            plan: launchPlan,
            action: 'launched',
            reason: 'plan ready, launching operation',
            decision_trace: {
                turn,
                winning_intent_id: plan.plan_id,
                candidates: [],
                hard_constraints: ['plan_ready_for_launch'],
                lessons_applied: [],
                relationships_applied: [],
            },
        };
    }

    // Still concentrating — time-based advancement only. No movement orders
    // are emitted because no downstream system consumes them; concentration
    // is measured by elapsed turns vs target_ready_turn.
    const advancedPlan: CommanderPlan = {
        ...plan,
        status: effectiveStatus,
        concentration_progress: concentrationProgress,
        viability_score: viability,
    };

    return {
        plan: advancedPlan,
        action: 'advanced',
        reason: `concentrating: ${(concentrationProgress * 100).toFixed(0)}% (turn ${turn} / target ${plan.target_ready_turn})`,
    };
}

// ═══════════════════════════════════════════════════════════════════════════
// tryCreateFromOpportunity — detect weak/undefended adjacent zone
// ═══════════════════════════════════════════════════════════════════════════

function tryCreateFromOpportunity(
    briefing: CommanderBriefing,
    zones: ZoneAssessment[],
    forces: ForceAssessment,
    surplusPool: BrigadeEvaluation[],
    turn: number,
): PlanDecision | null {
    const minimumBrigades = briefing.bilateral_offensive
        ? BILATERAL_MIN_BRIGADES_FOR_PLAN
        : MIN_BRIGADES_FOR_PLAN;
    if (!briefing.bilateral_offensive && surplusPool.length < minimumBrigades) return null;

    // Find projecting or balanced zones (surplus check is already done at corps level above).
    // Issue #13 Option H: besieged zones with surplus brigades AND an enemy front are
    // "breakout-capable" — the pocket's own territory IS the staging area, the enemy
    // IS adjacent. Corridor width is NOT required because breakout ops attack INTO the
    // encirclement rather than retreating through a friendly corridor. Historical analogs:
    // HVO Vitez pocket 1993-94, ARBiH 5th Corps Bihać (Op Grmeč, Sana), ARBiH 1st Corps
    // Sarajevo (Op Jug 92, Trnovo). Downstream gates (supply, feasibility, MIN_BRIGADES)
    // still reject hopeless breakouts.
    const eligibleZones = zones
        .filter(z =>
            (z.posture === 'projecting' || z.posture === 'balanced')
            || (z.posture === 'besieged'
                && z.surplus_brigades.length > 0
                && z.front_edge_count > 0)
        )
        .sort((a, b) => {
            // Prefer projecting > balanced > besieged-breakout
            const posturePriority = (p: string) => p === 'projecting' ? 0 : p === 'balanced' ? 1 : 2;
            const posDiff = posturePriority(a.posture) - posturePriority(b.posture);
            if (posDiff !== 0) return posDiff;
            const diff = b.surplus_brigades.length - a.surplus_brigades.length;
            if (diff !== 0) return diff;
            return strictCompare(a.zone_id, b.zone_id);
        });

    if (eligibleZones.length === 0) return null;

    // Check besieged corps rule
    if (isBesiegedCorps(zones)) {
        // Besieged corps can only do local ops
        // Still allow opportunity within hop limit
        const bestZone = eligibleZones[0]!;
        const planningPool = briefing.bilateral_offensive
            ? (forces.by_zone[bestZone.zone_id] ?? []).filter(ev => !ev.is_on_loan)
            : surplusPool;
        return createOpportunityPlan(briefing, bestZone, planningPool, forces.tier_counts.main_effort, turn, true);
    }

    const bestZone = eligibleZones[0]!;
    // A bilateral corps attacks from an already continuous front; its assault
    // group therefore comes from combat-ready brigades assigned to that front,
    // not only from the allocation layer's residual "surplus" label. Ordinary
    // opportunity operations retain the stricter surplus-only contract.
    const planningPool = briefing.bilateral_offensive
        ? (forces.by_zone[bestZone.zone_id] ?? []).filter(ev => !ev.is_on_loan)
        : surplusPool;
    return createOpportunityPlan(briefing, bestZone, planningPool, forces.tier_counts.main_effort, turn, false);
}

export function createOpportunityPlan(
    briefing: CommanderBriefing,
    stagingZone: ZoneAssessment,
    surplusPool: BrigadeEvaluation[],
    mainEffortCap: number,
    turn: number,
    isLocal: boolean,
): PlanDecision | null {
    const minimumBrigades = briefing.bilateral_offensive
        ? BILATERAL_MIN_BRIGADES_FOR_PLAN
        : MIN_BRIGADES_FOR_PLAN;
    // ── Reachability-aware selection (Fix A) ───────────────────────────
    // Pre-filter surplus to brigades that can actually reach at least one
    // enemy objective approach OSID within MAX_REACHABILITY_HOPS.
    // Without this, the planner picks the best-fitness brigades (often deep-rear
    // main_effort), then rejects the plan when they fail the reachability check.
    // That pattern starves corps with rear-positioned elite assets of all plans.
    const reachableSurplus = filterSurplusByReachability(
        briefing, surplusPool, stagingZone.enemy_adjacent_osids,
    );

    // Use the reachable pool if it can form a plan; otherwise the plan truly cannot form.
    if (reachableSurplus.length < minimumBrigades) {
        return null;
    }

    // Recompute main_effort cap among reachable brigades only.
    // If main_effort units are unreachable (deep rear), the plan scales to
    // what's available rather than sizing for absent assets.
    const reachableMainEffort = reachableSurplus.filter(ev => ev.tier === 'main_effort').length;
    const isFallback = reachableMainEffort === 0 && mainEffortCap > 0;

    // Cap by main_effort tier count (n1298) — corps deploys at most as many brigades as
    // it has reachable main_effort-capable brigades. When no main_effort are reachable,
    // allow a bounded fallback at MIN_BRIGADES_FOR_PLAN scale only.
    const effectiveMainEffortCap = reachableMainEffort > 0 ? reachableMainEffort : 0;
    const naturalRequired = briefing.bilateral_offensive
        ? reachableSurplus.length
        : Math.min(reachableSurplus.length, stagingZone.surplus_brigades.length);
    const mainEffortLimit = effectiveMainEffortCap > 0 ? effectiveMainEffortCap : minimumBrigades;
    const uncappedRequiredBrigades = Math.max(
        minimumBrigades,
        Math.min(mainEffortLimit, naturalRequired),
    );
    // Corps-created opportunities are bounded local operations. Larger force
    // concentrations belong to authored or Army-HQ operations, which carry
    // explicit objectives and reserve authority. The bilateral HVO-war path
    // remains uncapped because it represents an assigned theatre offensive.
    const baseRequiredBrigades = capEmergentOperationBrigades(
        uncappedRequiredBrigades,
        briefing.bilateral_offensive === true,
    );
    // ARBiH historically accepted unfavorable heavy-equipment ratios when attacking
    // HVO. The designated bilateral attacker still needs the normal reachable force
    // floor, but does not wait for a tank/artillery matching increment it cannot meet.
    const equipmentBump = briefing.bilateral_offensive ? 0 : getEnemyEquipmentBrigadeBump(briefing);
    const requiredBrigades = baseRequiredBrigades + equipmentBump;
    if (requiredBrigades > naturalRequired) {
        return null;
    }

    const assignedBrigades = selectBrigadesForPlan(reachableSurplus, requiredBrigades, turn);

    // Verify objectives are reachable from the selected (already-filtered) brigades.
    const reachableEnemyOsids = filterReachableObjectives(
        briefing,
        assignedBrigades,
        stagingZone.enemy_adjacent_osids,
    );

    const scopedReachableEnemyOsids = briefing.bilateral_offensive
        ? reachableEnemyOsids.filter(osid =>
            briefing.campaign_offensive_targets.includes(osid)
            && isBilateralOpponentTarget(osid, briefing),
        )
        : reachableEnemyOsids;

    // If no enemy objectives survive the reachability filter, this plan cannot be created.
    if (scopedReachableEnemyOsids.length === 0) {
        return null;
    }

    // Apply catastrophic-outcome cooldown: suppress OSIDs where recent ops failed.
    // Fall back to the full reachable set if every candidate is on cooldown (avoids
    // indefinite planning freeze when the corps has only one axis of advance).
    const cooldownSet = buildCatastrophicOsidCooldownSet(briefing, briefing.turn);
    const cooledCandidates = scopedReachableEnemyOsids.filter(osid => !cooldownSet.has(osid));
    const effectiveOsids = cooledCandidates.length > 0 ? cooledCandidates : scopedReachableEnemyOsids;

    // contain Lane V (§6 VRS strangle-not-capture, DEFAULT-OFF): withhold the
    // bot's OWN organic assault target-generation against CONTAINED enclave OSIDs
    // (BFS-isolated enemy enclave cores past resilience_start_turn, pre-1995-
    // pivot). The contained set is computed once per turn from the same BFS
    // report (war_phases.ts supply step) and read here from state; it is empty
    // when the flag is OFF (field absent) → byte-identical no-op. Unlike the
    // cooldown filter, containment has NO fallback: a contained OSID stays
    // suppressed — if every candidate is contained the plan simply does not form
    // and the corps SCREENS the ring instead of assaulting (exactly the contain
    // posture). This is safe-by-construction: it only ever REMOVES an attack the
    // bot would have generated. It is NOT an OSID blacklist override and NOT
    // `avoided_osids_by_faction` (banned) — it filters target generation. The
    // 1995-pivot release empties the eastern-enclave set before the historical
    // fall window, so event-owned *_falls_1995 receipts can still flip Srebrenica
    // and Zepa control and the genocide rupture can still record. Krivaja-95 and
    // Stupcanica-95 are chronology/AAR context rows and do not deliver the fall.
    // DEFAULT-OFF PURITY: only honor the contained set when THIS faction's contain
    // flag is enabled. A save written with a contain flag ON serializes
    // `last_contained_osids_by_faction`; if the flag is then OFF on resume, the
    // supply phase no longer updates/clears it, but without this gate the planner
    // would still read the stale set and suppress objectives — so default-off
    // would NOT be a true no-op for resumed saves. Gating the read makes a
    // flag-off resume byte-identical to never-flagged.
    const containedSet = new Set(
        isContainSuppressionActiveFor(briefing.faction)
            ? (briefing.state_ref?.political?.last_contained_osids_by_faction?.[briefing.faction] ?? [])
            : [],
    );
    const containFiltered = containedSet.size > 0
        ? effectiveOsids.filter(osid => !containedSet.has(osid))
        : effectiveOsids;
    if (containFiltered.length === 0) {
        // Every reachable objective is contained → no organic offensive forms.
        return null;
    }

    // PLANNER-LOCKOUT (Fable consult 20 appendix A; rulings §158.1). The corps' failed-objective
    // lockout (sector_offensive.ts recordFailedObjectives) is honoured by the builder (emit.ts,
    // RF-AI2 filter), so a plan on a locked cell concentrated for weeks and then built nothing
    // (`no_objectives`). The planner applies the builder's own test, on the briefing turn, before
    // the targets are ranked. Like containment and unlike the catastrophic cooldown above, it has
    // NO fallback: if every candidate is locked, no plan forms this turn. With no lockout in force
    // the list is unchanged. The writer, threshold, lockout lengths and builder are untouched.
    const lockoutFiltered = containFiltered.filter(osid =>
        (briefing.failed_offensive_objectives?.[osid]?.cooldown_until_turn ?? 0) <= briefing.turn);
    if (lockoutFiltered.length === 0) return null;

    // Wrap as a ZoneAssessment-like object with filtered enemy OSIDs for selectOpportunityTargets.
    const filteredZone: ZoneAssessment = { ...stagingZone, enemy_adjacent_osids: lockoutFiltered };

    const brigadesAlreadyAtStaging = countBrigadesInZone(assignedBrigades, surplusPool, stagingZone.zone_id);
    const brigadesToMove = Math.max(0, requiredBrigades - brigadesAlreadyAtStaging);
    const concentrationTurns = Math.ceil(brigadesToMove / PLAN_CONCENTRATION_RATE);
    const selectedTargets = selectOpportunityTargets(filteredZone, requiredBrigades, briefing, assignedBrigades);
    if (selectedTargets.length === 0) return null;

    const plan: CommanderPlan = {
        plan_id: `plan_${briefing.corps_id}_t${turn}_opportunity`,
        objective_description: isLocal
            ? `local opportunity from ${stagingZone.zone_id}`
            : `offensive opportunity from ${stagingZone.zone_id}`,
        target_osids: selectedTargets,
        required_brigades: requiredBrigades,
        assigned_brigades: assignedBrigades,
        staging_zone: stagingZone.zone_id,
        status: 'concentrating',
        created_turn: turn,
        target_ready_turn: turn + concentrationTurns,
        concentration_progress: requiredBrigades > 0
            ? Math.min(1.0, brigadesAlreadyAtStaging / requiredBrigades)
            : 0,
        viability_score: isFallback ? 0.55 : 0.8,  // Fallback plans (no reachable main_effort) start weaker
        source: 'opportunity',
        bilateral_offensive: briefing.bilateral_offensive || undefined,
    };

    return {
        plan,
        action: 'created',
        reason: isLocal
            ? `local opportunity: ${requiredBrigades} brigades at ${stagingZone.zone_id}`
            : `offensive opportunity: ${requiredBrigades} brigades at ${stagingZone.zone_id}`,
    };
}

// ═══════════════════════════════════════════════════════════════════════════
// Helper: select opportunity targets from zone's enemy adjacency
// ═══════════════════════════════════════════════════════════════════════════

export type OpportunityTargetPurpose =
    | 'campaign_objective'
    | 'recent_recapture'
    | 'reduce_isolated_position'
    | 'cut_enemy_salient'
    | 'relieve_must_hold';

const MAX_ISOLATED_POSITION_OSIDS = 6;
const DEFENDER_PATRON_BORDER_STATES: Readonly<Record<FactionId, readonly string[]>> = {
    HRHB: ['HRV'],
    RS: ['SRB', 'MNE'],
    RBiH: [],
};

/**
 * Share of a bounded position's external ring the attacking corps must hold itself
 * before a co-belligerent-held minority segment counts as sealed. The retired rear-pocket abandonment rule used the same 2/3 share:
 * an ally's map
 * colour does not invest a position — the attacker's own line does.
 */
const ISOLATED_POSITION_RING_DOMINANCE_SHARE = 2 / 3;

export function isBoundedIsolatedEnemyPosition(
    targetOsid: string,
    briefing: CommanderBriefing,
): boolean {
    const controllers = briefing.state_ref?.political.political_controllers;
    const adjacency = briefing.spatial.sharedBoundaryAdjacency ?? briefing.spatial.adjacency;
    const targetController = controllers?.[targetOsid];
    if (!controllers || !adjacency || !targetController || targetController === briefing.faction) return false;

    const cluster = new Set<string>([targetOsid]);
    const queue = [targetOsid];
    for (let head = 0; head < queue.length; head++) {
        const current = queue[head];
        if (!current) break;
        for (const neighbor of [...(adjacency.get(current) ?? [])].sort(strictCompare)) {
            if (cluster.has(neighbor) || controllers[neighbor] !== targetController) continue;
            cluster.add(neighbor);
            if (cluster.size > MAX_ISOLATED_POSITION_OSIDS) return false;
            queue.push(neighbor);
        }
    }

    // A cluster touching its defender's patron state has an exterior relief route,
    // even if its in-country ring is entirely controlled by the attacker.
    const patronStates = targetController === 'HRHB' || targetController === 'RS' || targetController === 'RBiH'
        ? DEFENDER_PATRON_BORDER_STATES[targetController]
        : [];
    for (const member of [...cluster].sort(strictCompare)) {
        if ((OSID_EXTERIOR_BORDER_BY_OSID[member] ?? []).some((state) => patronStates.includes(state))) {
            return false;
        }
    }

    // A position is isolated when nothing on its ring can relieve it. The BFS above
    // has already absorbed every same-controller neighbour, so the ring holds no
    // ground belonging to the defender's own side by construction.
    //
    // The ring need not be entirely ours. Ground held by a current co-belligerent is
    // closed to the defender exactly as ours is, so a minority allied segment does not
    // make a cut-off position relievable — it only means the envelope is shared. That
    // is the ordinary 1992 shape in central Bosnia, where ARBiH reduced VRS islands
    // that stood partly against HVO-held ground while the alliance held.
    //
    // Two limits keep this from becoming a licence. Our corps must still be the one
    // investing the position, so we must hold the dominant share of the ring; an ally's
    // map colour is not our siege line. And co-belligerency is read from the live
    // alliance value, not from the combat gate: a temporary ceasefire or a mobilization
    // window is a hostile or arming third party, and the position is then a contested
    // front, not a pocket. The alliance is the relationship itself; no calendar cutoff
    // is involved, and it lapses only when the alliance value actually falls.
    const ring = new Map<string, string | null | undefined>();
    for (const member of [...cluster].sort(strictCompare)) {
        for (const neighbor of [...(adjacency.get(member) ?? [])].sort(strictCompare)) {
            if (cluster.has(neighbor)) continue;
            ring.set(neighbor, controllers[neighbor]);
        }
    }
    if (ring.size === 0) return false;

    let heldByFaction = 0;
    for (const ringOsid of [...ring.keys()].sort(strictCompare)) {
        const ringController = ring.get(ringOsid);
        if (ringController === briefing.faction) {
            heldByFaction++;
            continue;
        }
        if (!briefing.state_ref) return false;
        const isCobelligerent = (
            (ringController === 'RBiH' && briefing.faction === 'HRHB')
            || (ringController === 'HRHB' && briefing.faction === 'RBiH')
        );
        if (!isCobelligerent || !areRbihHrhbAllied(briefing.state_ref)) return false;
    }
    return heldByFaction / ring.size >= ISOLATED_POSITION_RING_DOMINANCE_SHARE;
}

/**
 * Return the state-derived reason that can justify an occupying corps
 * operation. Exposure and force ratio are feasibility facts, not purposes.
 */
export function deriveOpportunityTargetPurpose(
    targetOsid: string,
    stagingZone: ZoneAssessment,
    briefing: CommanderBriefing,
): OpportunityTargetPurpose | null {
    if (getPriorityTargetSet(briefing).has(targetOsid)) {
        return 'campaign_objective';
    }

    const recentLossFloor = Math.max(0, briefing.turn - RECENT_RECAPTURE_WINDOW_TURNS);
    const wasRecentlyLost = (briefing.state_ref?.political.control_events ?? []).some((event) =>
        event.settlement_id === targetOsid
        && event.turn >= recentLossFloor
        && event.turn <= briefing.turn
        && event.from === briefing.faction
        && event.to !== briefing.faction,
    );
    if (wasRecentlyLost) return 'recent_recapture';

    if (isBoundedIsolatedEnemyPosition(targetOsid, briefing)) {
        return 'reduce_isolated_position';
    }

    const isEnemySalientNeck = (briefing.front_geometry?.enemy_salients ?? []).some((salient) =>
        salient.neck_osids.includes(targetOsid),
    );
    if (isEnemySalientNeck) return 'cut_enemy_salient';

    const zoneOsids = new Set(stagingZone.osids);
    const threatensMustHold = (briefing.must_hold_osids ?? []).some((holdOsid) =>
        zoneOsids.has(holdOsid)
        && (briefing.spatial.sharedBoundaryAdjacency?.get(targetOsid) ?? []).includes(holdOsid),
    );
    if (threatensMustHold) return 'relieve_must_hold';

    return null;
}

const PURPOSE_PRIORITY: Readonly<Record<OpportunityTargetPurpose, number>> = {
    recent_recapture: 4,
    campaign_objective: 3,
    reduce_isolated_position: 2,
    cut_enemy_salient: 2,
    relieve_must_hold: 1,
};

/**
 * Select purpose-qualified targets. Physical exposure ranks candidates only
 * after the commander has a reason to occupy them.
 */
export function selectOpportunityTargets(
    stagingZone: ZoneAssessment,
    requiredBrigades: number,
    briefing: CommanderBriefing,
    planBrigades?: readonly FormationId[],
    floorDemote: boolean = OPPORTUNITY_FLOOR_DEMOTE,
): string[] {
    const enemyOsids = stagingZone.enemy_adjacent_osids;
    if (enemyOsids.length === 0) return [];
    const maxObjectives = Math.max(1, Math.min(6, Math.floor(requiredBrigades * 0.5)));
    // Rank by number of staging-zone OSIDs adjacent to each enemy OSID.
    // More approach vectors = more exposed target = higher priority.
    // Guard: adjacency may be absent in unit tests — fall back to lex sort.
    const zoneOsidSet = new Set(stagingZone.osids);
    const adjacency = briefing.spatial?.adjacency;
    const approachCount = (osid: string): number => {
        if (!adjacency) return 0;
        const neighbors = adjacency.get(osid) ?? [];
        return (neighbors as readonly string[]).filter(n => zoneOsidSet.has(n)).length;
    };

    // Isolation guard: skip OSIDs where capture would leave attacker with zero friendly
    // neighbors post-capture. Such a garrison has no supply line and can never be relieved.
    // Example: cukle_2 surrounded by RBiH/HRHB from turn 0 — any RS probe is futile.
    // Guard: adjacency may be absent in unit tests — fall back to allowing all (adjacency
    // is already checked above; reuse the same reference).
    const sbAdjacency = briefing.spatial?.sharedBoundaryAdjacency;
    const factionFriendlyOsids = briefing.spatial?.friendlyOsidsByFaction?.get(briefing.faction);
    const isIsolatedCapture = (osid: string): boolean => {
        if (!sbAdjacency || !factionFriendlyOsids) return false; // no data → allow
        const neighbors = sbAdjacency.get(osid) ?? [];
        if ((neighbors as readonly string[]).length === 0) return false; // no neighbors → allow
        return !(neighbors as readonly string[]).some(n => factionFriendlyOsids.has(n));
    };

    // BILATERAL-OBJECTIVE-RANK (Fable consult 19 appendix A; rulings §148.1). On the Croat-Bosniak
    // front every enemy cell is a campaign objective, so the campaign and purpose keys cannot choose
    // and the approach count picked the cell (hv4 t42: Gornja Rovna and the 303rd, while nine cells
    // had no defender). A bilateral plan therefore orders its candidates by the engine's own defence
    // estimate at the cell, weakest first; approach count and name only break ties. One rule for
    // both sides. It PRICES NOTHING: the launch floor, the attack threshold and §75's unpriced fire
    // term are untouched; it only chooses where the plan looks first.
    // - The estimate is the battle's defence (`estimateSectorDefensePower`), on the TURN's terrain
    //   (the briefing's reverse map + terrain scalars; neutral terrain when a fixture has neither).
    // - A null estimate (no contributing defender) reads 0, so an undefended cell leads. A thin
    //   roster can make a cell read weak; the battle still prices it in full.
    // - Computed once per candidate per call, and never when the flag is false, so a non-bilateral
    //   plan is byte-identical.
    //   A briefing without a state (or a partial unit-fixture state with no `military`) has no
    //   estimate, so today's order holds.
    const bilateralDefence = briefing.bilateral_offensive === true && briefing.state_ref?.military
        ? estimateBilateralObjectiveDefence(enemyOsids, requiredBrigades, briefing)
        : null;
    const defenceDiff = (a: string, b: string): number =>
        bilateralDefence ? (bilateralDefence.get(a) ?? 0) - (bilateralDefence.get(b) ?? 0) : 0; // ascending

    // OPPORTUNITY-FLOOR-DEMOTE (§205.4 flag, ruling §391.4, route (b) S1): with `refused` given, a
    // cell this plan's own launch floor would refuse now sorts last, ahead of every existing key.
    // Every key after it keeps its order, and nothing is dropped. With `refused` null the extra key
    // reads 0 everywhere, so the order is today's.
    const rankWith = (refused: ReadonlySet<string> | null): string[] => {
    const refusedDiff = (a: string, b: string): number =>
        refused ? Number(refused.has(a)) - Number(refused.has(b)) : 0; // refused last
    const tacticallyRanked = [...enemyOsids]
        // Bilateral objectives already passed the stricter friendly-approach BFS
        // filter above. Do not let the secondary shared-boundary representation
        // erase that verified HVO objective and leave an empty plan that later
        // falls back onto an unrelated VRS target.
        .filter(osid => briefing.bilateral_offensive || !isIsolatedCapture(osid))
        // No refusal key here: this order only feeds the purpose veto below, which keeps reading
        // today's primary proposal, so the flag never vetoes (drops) a plan today's order forms.
        .sort((a, b) => {
            const campaignTargetSet = getPriorityTargetSet(briefing);
            const campaignDiff = Number(campaignTargetSet.has(b)) - Number(campaignTargetSet.has(a));
            if (campaignDiff !== 0) return campaignDiff;
            const defDiff = defenceDiff(a, b);
            if (defDiff !== 0) return defDiff;
            const diff = approachCount(b) - approachCount(a); // descending
            return diff !== 0 ? diff : strictCompare(a, b);
        });

    // Purpose is a command veto, not a front-wide target-search service. If the
    // commander's primary tactical proposal has no operational reason, end this
    // planning cycle instead of silently redirecting the same assembled force
    // to a distant target that merely happens to satisfy another predicate.
    const primaryProposal = tacticallyRanked[0];
    if (!primaryProposal || deriveOpportunityTargetPurpose(primaryProposal, stagingZone, briefing) === null) {
        return [];
    }

    return tacticallyRanked
        .filter(osid => deriveOpportunityTargetPurpose(osid, stagingZone, briefing) !== null)
        .sort((a, b) => {
            const refDiff = refusedDiff(a, b);
            if (refDiff !== 0) return refDiff;
            const purposeA = deriveOpportunityTargetPurpose(a, stagingZone, briefing)!;
            const purposeB = deriveOpportunityTargetPurpose(b, stagingZone, briefing)!;
            const purposeDiff = PURPOSE_PRIORITY[purposeB] - PURPOSE_PRIORITY[purposeA];
            if (purposeDiff !== 0) return purposeDiff;
            const defDiff = defenceDiff(a, b);
            if (defDiff !== 0) return defDiff;
            const diff = approachCount(b) - approachCount(a); // descending
            return diff !== 0 ? diff : strictCompare(a, b);
        })
        .slice(0, maxObjectives);
    };

    const logKey = isReasonCodeTopicEnabled('opportunity_floor_key');
    const floorRead = (floorDemote || logKey) && planBrigades && planBrigades.length > 0 && briefing.state_ref?.military
        ? estimateOpportunityFloorRefusals(enemyOsids, planBrigades, briefing)
        : null;
    const refusedSet = floorRead
        ? new Set([...floorRead].filter(([, r]) => r.refused).map(([osid]) => osid))
        : null;
    const chosen = rankWith(floorDemote ? refusedSet : null);
    if (logKey && floorRead) {
        const off = floorDemote ? rankWith(null) : chosen;
        const on = floorDemote ? chosen : rankWith(refusedSet);
        console.log(`[opportunity_floor_key] ${JSON.stringify({
            turn: briefing.turn,
            corps: briefing.corps_id,
            zone: stagingZone.zone_id,
            brigades: [...planBrigades!],
            ratios: Object.fromEntries([...floorRead].sort(([a], [b]) => strictCompare(a, b))
                .map(([osid, r]) => [osid, Math.round(r.ratio * 1000) / 1000])),
            off,
            on,
            off_top_refused: off.length > 0 && refusedSet!.has(off[0]!),
            changed: off.join('|') !== on.join('|'),
        })}`);
    }
    return chosen;
}

/** The launch floor a commander-built opportunity op meets (MIN_LAUNCH_FORCE_RATIO_FLOOR,
 *  sector_offensive.ts; commander ops never set min_attack_outcome 'repulsed'). */
export const OPPORTUNITY_LAUNCH_FLOOR = 0.3;

/**
 * OPPORTUNITY-FLOOR-DEMOTE: would this plan's own launch floor refuse each candidate cell now?
 * The launch reads `op.force_ratio_estimate` from `estimateForceRatio` (preparation), against
 * MIN_LAUNCH_FORCE_RATIO_FLOOR. Here the same function is read at plan time on a provisional op:
 * the plan's assigned brigades as participants, the candidate as the only objective, the sector
 * the brigades derive (as the op builder does), the sector's intel confidence, the turn's supply
 * and terrain. Read-only. Differences from the launch read: the brigades are where they stand
 * today (not after concentration), and the op may later field fewer of them.
 */
export function estimateOpportunityFloorRefusals(
    candidates: readonly string[],
    planBrigades: readonly FormationId[],
    briefing: CommanderBriefing,
): Map<string, { ratio: number; refused: boolean }> {
    const state = briefing.state_ref!;
    const ordered = [...new Set(candidates)].sort(strictCompare);
    let terrain: Record<string, number> = {};
    if (briefing.reverse_map && briefing.terrain_data) {
        const candidateReverseMap = new Map<string, string[]>();
        for (const osid of ordered) {
            const sids = briefing.reverse_map.get(osid as never);
            if (sids) candidateReverseMap.set(osid, sids);
        }
        terrain = buildTerrainMultByOsid(candidateReverseMap as never, briefing.terrain_data);
    }
    const formations = state.military.formations as Readonly<Record<string, FormationState | undefined>>;
    const sectorId = derivePrimarySectorForBrigades(briefing.sectors, briefing.corps_id, planBrigades, formations);
    const adjacency = (briefing.spatial?.adjacency ?? new Map()) as unknown as Map<string, string[]>;
    const out = new Map<string, { ratio: number; refused: boolean }>();
    for (const osid of ordered) {
        const op = {
            name: 'plan_time_floor_read',
            type: 'sector_attack',
            corps_id: briefing.corps_id,
            sector_id: sectorId,
            participating_brigades: [...planBrigades],
            objectives: [osid],
        } as unknown as CorpsOperation;
        const confidence = getOperationIntelConfidence(state, op);
        const ratio = estimateForceRatio(
            state, op, 0, confidence, briefing.supply_by_osid ?? null, terrain, adjacency, briefing.corps_id as FormationId,
        );
        out.set(osid, { ratio, refused: ratio < OPPORTUNITY_LAUNCH_FLOOR });
    }
    return out;
}

/**
 * BILATERAL-OBJECTIVE-RANK: the defence a bilateral plan would meet at each candidate cell, from
 * `estimateSectorDefensePower` on the turn's terrain (no artillery suppression, no ethnic bonus,
 * the plan's brigade count as the attacker count). A cell with no estimate is absent (reads 0).
 */
function estimateBilateralObjectiveDefence(
    candidates: readonly string[],
    requiredBrigades: number,
    briefing: CommanderBriefing,
): Map<string, number> {
    const state = briefing.state_ref!;
    const ordered = [...new Set(candidates)].sort(strictCompare);
    let terrain: Record<string, number> = {};
    if (briefing.reverse_map && briefing.terrain_data) {
        const candidateReverseMap = new Map<string, string[]>();
        for (const osid of ordered) {
            const sids = briefing.reverse_map.get(osid as never);
            if (sids) candidateReverseMap.set(osid, sids);
        }
        terrain = buildTerrainMultByOsid(candidateReverseMap as never, briefing.terrain_data);
    }
    const adjacency: ReadonlyMap<string, readonly string[]> = briefing.spatial?.adjacency ?? new Map<string, readonly string[]>();
    const out = new Map<string, number>();
    for (const osid of ordered) {
        const est = estimateSectorDefensePower(
            state, osid, briefing.faction, requiredBrigades, adjacency, terrain, 0,
            briefing.supply_by_osid, () => 0,
        );
        if (est) out.set(osid, est.power);
    }
    return out;
}

// ═══════════════════════════════════════════════════════════════════════════
// Helper: filter surplus brigades to those that can reach enemy objectives
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Returns the subset of surplusPool whose brigade location can BFS-reach at
 * least one friendly approach OSID adjacent to any candidateOsid (enemy target)
 * within MAX_REACHABILITY_HOPS through friendly territory.
 *
 * This pre-filters the surplus pool BEFORE brigade selection so the planner
 * picks from reachable units rather than selecting the best-fitness deep-rear
 * brigades and then rejecting the entire plan on reachability.
 */
function filterSurplusByReachability(
    briefing: CommanderBriefing,
    surplusPool: readonly BrigadeEvaluation[],
    candidateOsids: readonly string[],
): BrigadeEvaluation[] {
    if (candidateOsids.length === 0) return [];

    const adjacency = briefing.spatial.adjacency;
    const fofMap = briefing.spatial.friendlyOsidsByFaction;
    if (!adjacency || !fofMap) return [...surplusPool]; // unit test fallback
    const factionFriendlyOsids = fofMap.get(briefing.faction);
    if (!factionFriendlyOsids) return [...surplusPool];

    // Build all friendly approach OSIDs across all candidate enemy objectives.
    // A brigade is reachable if it can BFS to ANY of these approach OSIDs.
    const allApproachOsids = new Set<string>();
    for (const candidateOsid of candidateOsids) {
        const neighbors = adjacency.get(candidateOsid) ?? [];
        for (const n of neighbors as readonly string[]) {
            if (factionFriendlyOsids.has(n)) allApproachOsids.add(n);
        }
    }
    if (allApproachOsids.size === 0) return [];

    // Build location map from briefing brigades.
    const brigadeLocationMap = new Map<string, string>();
    for (const b of briefing.brigades) {
        if (b.location_osid) brigadeLocationMap.set(b.id, b.location_osid);
    }

    const sortedApproaches = [...allApproachOsids].sort(strictCompare);

    const reachable: BrigadeEvaluation[] = [];
    for (const ev of surplusPool) {
        const locationOsid = brigadeLocationMap.get(ev.brigade_id);
        if (!locationOsid) continue;

        // Component gate: brigade must be in the same connected component as at least one approach.
        let inComponent = false;
        for (const approachOsid of sortedApproaches) {
            if (spatialSameComponent(briefing.spatial, briefing.faction, locationOsid, approachOsid)) {
                inComponent = true;
                break;
            }
        }
        if (!inComponent) continue;

        // BFS hop check: can this brigade reach any approach OSID within the hop limit?
        let canReach = false;
        for (const approachOsid of sortedApproaches) {
            const dist = spatialFriendlyDistance(
                briefing.spatial, briefing.faction,
                locationOsid, approachOsid, MAX_REACHABILITY_HOPS,
            );
            if (dist >= 0) { canReach = true; break; }
        }
        if (canReach) reachable.push(ev);
    }
    return reachable;
}

// ═══════════════════════════════════════════════════════════════════════════
// Helper: filter enemy objectives to those reachable from assigned brigades
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Returns the subset of candidateOsids reachable by at least one assigned brigade
 * via BFS through friendly territory within MAX_REACHABILITY_HOPS.
 *
 * Mirrors the reachability check in emit.ts (lines ~559-599). Objectives are
 * enemy-held, so BFS checks the friendly OSIDs adjacent to each objective rather
 * than the objective itself. A brigade is considered able to reach an objective
 * if it can reach any one of the objective's friendly-side approach OSIDs.
 */
function filterReachableObjectives(
    briefing: CommanderBriefing,
    assignedBrigades: readonly FormationId[],
    candidateOsids: readonly string[],
): string[] {
    if (candidateOsids.length === 0) return [];

    // Guard: if spatial data is incomplete (e.g. in unit tests), pass through unfiltered.
    const adjacency = briefing.spatial.adjacency;
    const fofMap = briefing.spatial.friendlyOsidsByFaction;
    if (!adjacency || !fofMap) return [...candidateOsids];
    const factionFriendlyOsids = fofMap.get(briefing.faction);
    if (!factionFriendlyOsids) return [...candidateOsids];

    // Build location map from briefing brigades (FormationState has location_osid).
    const brigadeLocationMap = new Map<string, string>();
    for (const b of briefing.brigades) {
        if (b.location_osid) brigadeLocationMap.set(b.id, b.location_osid);
    }

    // Collect assigned brigade locations (those that have a known OSID position).
    const assignedLocations: string[] = [];
    for (const id of assignedBrigades) {
        const loc = brigadeLocationMap.get(id);
        if (loc) assignedLocations.push(loc);
    }
    if (assignedLocations.length === 0) return [];

    const reachable: string[] = [];
    for (const candidateOsid of candidateOsids) {
        // Objectives are enemy-held; BFS through friendly territory to an approach
        // OSID (a friendly OSID neighboring the objective) instead of the objective itself.
        const neighbors = adjacency.get(candidateOsid) ?? [];
        const approachOsids = (neighbors as readonly string[]).filter(n => factionFriendlyOsids.has(n));
        if (approachOsids.length === 0) continue; // isolation guard: no friendly neighbors → capture would be isolated garrison

        // Component-sameness gate: reject objectives whose approach OSIDs are in a different
        // connected component from ALL assigned brigades. This prevents enclave corps
        // (e.g. arbih_1st_corps in Sarajevo) from planning objectives reachable only via
        // disconnected RBiH territory (Foča/Kalinovik), without restricting which approach
        // OSIDs are visible. spatialFriendlyDistance alone does not enforce this — it does
        // plain BFS through the faction-wide friendly set and would find a "path" through
        // Tuzla/Goražde that doesn't exist on the ground.
        const approachesInSameComponent = approachOsids.filter(approachOsid =>
            assignedLocations.some(loc =>
                spatialSameComponent(briefing.spatial, briefing.faction, loc, approachOsid)
            )
        );
        if (approachesInSameComponent.length === 0) continue; // objective unreachable from this enclave

        // Check if any assigned brigade can reach any same-component approach OSID within hop limit.
        let objectiveReachable = false;
        outer: for (const approachOsid of approachesInSameComponent.slice().sort(strictCompare)) {
            for (const locationOsid of assignedLocations) {
                const dist = spatialFriendlyDistance(
                    briefing.spatial,
                    briefing.faction,
                    locationOsid,
                    approachOsid,
                    MAX_REACHABILITY_HOPS,
                );
                if (dist >= 0) {
                    objectiveReachable = true;
                    break outer;
                }
            }
        }
        if (objectiveReachable) reachable.push(candidateOsid);
    }
    return reachable;
}

// ═══════════════════════════════════════════════════════════════════════════
// Helper: check abandon conditions
// ═══════════════════════════════════════════════════════════════════════════

function checkAbandonConditions(
    plan: CommanderPlan,
    zones: ZoneAssessment[],
    surplusPool: BrigadeEvaluation[],
    turn: number,
): string | null {
    // Already abandoned
    if (plan.status === 'abandoned') return null;

    // Staging zone became besieged
    const stagingZone = zones.find(z => z.zone_id === plan.staging_zone);
    if (stagingZone && stagingZone.posture === 'besieged') {
        return 'staging zone is now besieged';
    }

    // Required brigades no longer achievable — an assigned brigade remains
    // available when a later allocation pass garrison-locks it in the same zone.
    // Raw surplus membership fluctuates with front-edge budgets and must not
    // make an otherwise active concentrating/ready plan evaporate.
    const abandonAssignedIds = new Set(plan.assigned_brigades);
    const knownBrigadeIds = new Set<string>();
    for (const ev of surplusPool) knownBrigadeIds.add(ev.brigade_id);
    for (const zone of zones) {
        for (const brigadeId of zone.assigned_brigades) knownBrigadeIds.add(brigadeId);
    }
    const abandonAvailable = [...abandonAssignedIds].filter(id => knownBrigadeIds.has(id)).length;
    if (abandonAvailable < Math.ceil(plan.required_brigades * 0.5)) {
        return `assigned brigades depleted: ${abandonAvailable}/${plan.required_brigades}`;
    }

    // Plan has been active too long without reaching ready (stalled).
    // With time-based concentration this should rarely fire; keep as safety net.
    const turnsSinceCreation = turn - plan.created_turn;
    const expectedDuration = (plan.target_ready_turn - plan.created_turn) * 2;
    if (plan.status === 'concentrating' && turnsSinceCreation > Math.max(expectedDuration, 10)) {
        return `stalled: ${turnsSinceCreation} turns without reaching ready state`;
    }

    return null;
}

// ═══════════════════════════════════════════════════════════════════════════
// Helper: check suspend conditions
// ═══════════════════════════════════════════════════════════════════════════

function checkSuspendConditions(
    plan: CommanderPlan,
    zones: ZoneAssessment[],
    surplusPool: BrigadeEvaluation[],
    briefing: CommanderBriefing,
): string | null {
    // Only concentrating plans can be suspended — 'ready' plans must launch or wait,
    // never retreat to suspended. Suspending a ready plan on objective-capture threat
    // is inverted logic: the enemy taking your objective is reason to attack faster.
    if (plan.status !== 'concentrating' && plan.status !== 'suspended') {
        return null;
    }

    // Only suspend if the staging zone itself is under high/critical threat.
    // Checking any zone caused ARBiH corps with perpetually thin fronts (deficit>2
    // in a non-staging zone) to suspend every plan before it reached 'ready'.
    const previousThreat = briefing.previous_state?.threat_assessment;
    if (previousThreat) {
        const stagingZoneThreat = previousThreat.threatened_zones.find(
            tz => tz.zone_id === plan.staging_zone
        );
        // Suspend only on critical (active territory loss) — high is structural baseline for
        // narrow-corridor corps (e.g. Posavina) and must not permanently veto offensive action.
        if (stagingZoneThreat?.threat_level === 'critical') {
            return `staging zone ${plan.staging_zone} under critical threat`;
        }
    }

    // Assigned brigades depleted below half — plan is no longer viable.
    // A brigade is "alive" if the commander system knows about it: either in the surplus
    // pool or in a zone's assigned_brigades (garrison-locked). briefing.brigades is
    // FormationState[] and may be empty in tests / minimal briefings — don't rely on it.
    const suspendAssignedIds = new Set(plan.assigned_brigades);
    const knownBrigadeIds = new Set<string>();
    for (const ev of surplusPool) knownBrigadeIds.add(ev.brigade_id);
    for (const z of zones) {
        for (const bid of z.assigned_brigades) knownBrigadeIds.add(bid);
    }
    const activeAssigned = plan.assigned_brigades.filter(bid => knownBrigadeIds.has(bid)).length;
    if (activeAssigned < Math.ceil(plan.required_brigades * 0.5)) {
        return `assigned brigades depleted: ${activeAssigned}/${plan.required_brigades} in commander system`;
    }

    return null;
}

// ═══════════════════════════════════════════════════════════════════════════
// Helper: count brigades in zone
// ═══════════════════════════════════════════════════════════════════════════

function countBrigadesInZone(
    brigadeIds: readonly FormationId[],
    evaluations: readonly BrigadeEvaluation[],
    zoneId: ZoneId,
): number {
    const idSet = new Set(brigadeIds);
    let count = 0;
    for (const ev of evaluations) {
        if (idSet.has(ev.brigade_id) && ev.current_zone === zoneId) {
            count++;
        }
    }
    return count;
}

// ═══════════════════════════════════════════════════════════════════════════
// Helper: select brigades for a plan (best offensive fitness first)
// ═══════════════════════════════════════════════════════════════════════════

function selectBrigadesForPlan(
    surplusPool: readonly BrigadeEvaluation[],
    count: number,
    turn: number,
    operationName?: string,
): FormationId[] {
    const sorted = [...surplusPool]
        .filter(ev => ev.is_combat_effective && !ev.is_disrupted && ev.morale > CRITICAL_MORALE_THRESHOLD)
        .filter((ev) => !isEliteReservedForHistoricalOperation(ev.brigade_id, turn)
            || (operationName != null
                && isEliteAuthoredForHistoricalOperation(ev.brigade_id, operationName)))
        .sort((a, b) => {
            const fitDiff = b.fitness_offense - a.fitness_offense;
            if (fitDiff !== 0) return fitDiff;
            return strictCompare(a.brigade_id, b.brigade_id);
        });

    const selected: FormationId[] = [];
    for (let i = 0; i < Math.min(count, sorted.length); i++) {
        selected.push(sorted[i]!.brigade_id);
    }
    return selected;
}

// ═══════════════════════════════════════════════════════════════════════════
// Helper: check if corps is besieged (all zones besieged, or main body isolated)
// ═══════════════════════════════════════════════════════════════════════════

function isBesiegedCorps(zones: readonly ZoneAssessment[]): boolean {
    if (zones.length === 0) return false;
    // Case A: all zones besieged
    if (zones.every(z => z.posture === 'besieged')) return true;
    // Case B: main body is physically isolated (corridor_width <= 1) even if a
    // fringe zone is technically non-besieged. A corps whose core is cut off
    // cannot plan distant offensives regardless of fringe zone posture.
    const mainBody = zones.find(z => z.is_main_body);
    return mainBody != null && mainBody.corridor_width <= 1;
}

// ═══════════════════════════════════════════════════════════════════════════
// Helper: compute viability score for an existing plan
// ═══════════════════════════════════════════════════════════════════════════

function computeViabilityScore(
    plan: CommanderPlan,
    zones: readonly ZoneAssessment[],
    surplusPool: readonly BrigadeEvaluation[],
): number {
    let score = 1.0;

    // Exact match first; fall back to OSID-content search if zone was re-anchored
    // (zone gained a lex-smaller OSID this turn, shifting the anchor without losing territory).
    let stagingZone = zones.find(z => z.zone_id === plan.staging_zone);
    if (!stagingZone) {
        const storedAnchorOsid = plan.staging_zone.split(':').slice(2).join(':');
        stagingZone = zones.find(z => (z.osids as readonly string[]).includes(storedAnchorOsid));
    }
    if (!stagingZone) {
        return 0.0; // Staging zone truly lost (anchor OSID captured by enemy)
    }
    if (stagingZone.posture === 'defending') score *= 0.7;
    if (stagingZone.deficit > 0) score *= 0.8;

    const assignedIds = new Set(plan.assigned_brigades);
    const freshSurplusEffective = surplusPool.filter(
        ev => ev.is_combat_effective && !assignedIds.has(ev.brigade_id),
    ).length;
    const effectiveForPlan = freshSurplusEffective + plan.assigned_brigades.length;
    if (effectiveForPlan < plan.required_brigades) {
        score *= effectiveForPlan / plan.required_brigades;
    }

    return Math.max(0, Math.min(1, score));
}
