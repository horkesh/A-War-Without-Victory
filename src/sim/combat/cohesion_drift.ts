/**
 * War-phase ambient cohesion drift by faction/turn (Part 7b) and manpower exhaustion penalty (Part 7c).
 * RS decays over time; RBiH improves; HRHB stable. Exhaustion penalty when pool ratio exceeds threshold.
 * Skipped for formations engaged in combat this turn (use engaged_formation_ids from attack resolution report).
 * Deterministic: formations and pool keys in sorted order.
 */

import type { FactionId, FormationId, FormationState, GameState, MilitiaPoolState } from '../../state/game_state.js';
import type { WarTimeline } from '../../state/war_timeline.js';
import { lookupStepCurve } from '../../state/war_timeline.js';
import { strictCompare } from '../../state/validateGameState.js';
import { getEnclaveCohesionRecovery } from './enclave_resilience.js';
import { getFactionCohesionCeiling, getFactionCohesionFloor } from './faction_progression.js';
import { emitReserveStrainRecord } from './reason_code_debug.js';
// ADR-0005 v3.0 Phase D: Army HQ donor recovery-suppression (zero positive drift only).
// v2.3 (ENABLE_TG_RECOVERY_SUPPRESSION): the same lock for regular (non-Army-HQ) TG donors.
import { ENABLE_TG_ARMY_HQ_OPS, ENABLE_TG_RECOVERY_SUPPRESSION } from './tactical_group_config.js';
import { getEffectiveOpsecSectors } from './opsec_from_ops.js';

/** Faction-specific exhaustion thresholds. RS had JNA logistics infrastructure —
 *  organizational strain sets in later (higher threshold). RBiH and HRHB are ad-hoc
 *  forces that feel exhaustion earlier. */
const EXHAUSTION_COHESION_THRESHOLD: Record<string, number> = {
    RS: 0.92,    // JNA logistics: cohesion strain only at very high commitment
    RBiH: 0.80,  // Ad-hoc militia: strain earlier
    HRHB: 0.85   // Croatian cadre support: moderate resilience
};
const EXHAUSTION_COHESION_PENALTY = -0.5;
const CRITICAL_EXHAUSTION_THRESHOLD = 0.97;
const CRITICAL_EXHAUSTION_PENALTY = -1.5;

/**
 * Compute faction exhaustion ratio: max(0, committed - reserve) / (committed + available). Deterministic.
 * RESERVE-AS-SPENT (rulings §45): `pool.committed` also carries the strategic-reserve overflow
 * (strategic_reserve.ts collection), which is right for the mobilization and population caps. Those
 * men are not spent in the field until the reserve hands them to a brigade, so the strain ratio
 * counts `strategic_reserves[faction]` as available. Reader-only; the thresholds are unchanged.
 */
function getFactionExhaustionRatio(state: GameState, faction: FactionId): number {
    const { committed, available, reserve } = getFactionStrainParts(state, faction);
    const total = committed + available;
    if (total <= 0) return 0;
    return Math.max(0, committed - reserve) / total;
}

function getFactionStrainParts(
    state: GameState,
    faction: FactionId,
): { committed: number; available: number; reserve: number } {
    const pools = state.military.militia_pools;
    if (!pools || typeof pools !== 'object') return { committed: 0, available: 0, reserve: 0 };
    let committed = 0;
    let available = 0;
    const keys = (Object.keys(pools) as string[]).sort(strictCompare);
    for (const key of keys) {
        const p = (pools as Record<string, MilitiaPoolState>)[key];
        if (p?.faction !== faction) continue;
        committed += p.committed ?? 0;
        available += p.available ?? 0;
    }
    const reserve = state.military.strategic_reserves?.[faction] ?? 0;
    return { committed, available, reserve };
}

/**
 * Whether the faction is under its own manpower-exhaustion penalty this turn (ratio at or
 * over its threshold). One owner of the thresholds: the idle-replacement route
 * (strategic_reserve.ts, OZ-ENGINE) is closed while this holds.
 */
export function isUnderManpowerExhaustionPenalty(state: GameState, faction: FactionId): boolean {
    return getFactionExhaustionRatio(state, faction) >= (EXHAUSTION_COHESION_THRESHOLD[faction] ?? 0.80);
}

function isFormationInOpsecSector(state: GameState, formation: FormationState): boolean {
    // OPSEC-STALE-POSITIONAL-IDS (opsec_from_ops.ts): OFF returns `opsec_sectors ?? []` itself.
    const opsecSectors = getEffectiveOpsecSectors(state);
    if (opsecSectors.length === 0 || !formation.location_osid || !state.military.corps_front_sectors) return false;
    const activeOpsec = new Set(opsecSectors);
    for (const sectorId of activeOpsec) {
        const sector = state.military.corps_front_sectors[sectorId];
        if (!sector || sector.faction !== formation.faction) continue;
        for (const subSegment of sector.sub_segments ?? []) {
            if (subSegment.friendly_osids.includes(formation.location_osid)) {
                return true;
            }
        }
    }
    return false;
}

/**
 * Ambient cohesion drift per turn by faction and turn number.
 *
 * Tuned to match historical operational tempo:
 * - VRS: JNA inheritance gives organizational stability through the first year.
 *   Cohesion decays slowly — faster than it recovers from defend posture (+1/turn)
 *   but slow enough that combat units can sustain operations with rest rotations.
 * - RBiH: Starts disorganized but improves steadily (building cohesion over time).
 * - HRHB: Stable small-force dynamics.
 *
 * VRS drift was previously -0.15/turn from week 22, which killed all offensive
 * capability by week 35. Historically VRS maintained offensive operations throughout
 * 1992-93 (corridor, Drina valley, Bihac, Gorazde operations spanning 2+ years).
 */
function getFactionCohesionDrift(faction: string, turn: number, timeline?: WarTimeline): number {
    // Timeline-driven when available
    if (timeline?.cohesion_drift?.[faction]) {
        return lookupStepCurve(timeline.cohesion_drift[faction], turn, 0);
    }
    // Hardcoded fallback
    if (faction === 'RS') {
        // VRS: JNA-inherited organization is resilient.
        // Slow decay starts at week 30 (turn 39), accelerates only in year 2+.
        if (turn <= 39) return 0;             // Weeks 1-30: stable (JNA inheritance)
        if (turn <= 52) return -0.05;         // Weeks 30-52: very slow decay
        if (turn <= 78) return -0.10;         // Year 1.5: moderate decay
        if (turn <= 104) return -0.20;        // Year 2: noticeable decay
        return -0.35;                          // Year 2+: significant but not catastrophic
    }
    if (faction === 'RBiH') {
        // ARBiH: starts weak, improves as TOs organize into brigades
        if (turn <= 12) return 0.4;            // Weeks 1-12: rapid organization
        if (turn <= 26) return 0.3;            // Weeks 12-26: continued improvement
        if (turn <= 52) return 0.15;           // Weeks 26-52: slowing improvement
        if (turn <= 78) return 0.10;
        if (turn <= 104) return 0.05;
        return 0.03;
    }
    if (faction === 'HRHB') {
        if (turn <= 52) return 0.05;
        return 0;
    }
    return 0;
}

export interface CohesionDriftReport {
    formations_updated: number;
    by_faction: Record<string, number>;
    exhaustion_penalties_applied?: Record<string, number>;
}

/**
 * Apply ambient cohesion drift and exhaustion penalty to brigades not engaged in combat this turn.
 * Mutates state.formations. Deterministic.
 */
export function runCohesionDrift(
    state: GameState,
    engagedFormationIds: FormationId[] | Set<string>,
    strandedStillHoldingIds: readonly FormationId[] = []
): CohesionDriftReport {
    const report: CohesionDriftReport = { formations_updated: 0, by_faction: {} };
    const engagedSet = engagedFormationIds instanceof Set
        ? engagedFormationIds
        : new Set(engagedFormationIds);
    const strandedStillHoldingSet = new Set(strandedStillHoldingIds);
    const formations = state.military.formations ?? {};
    const turn = state.meta.turn;
    const factionIds = (state.factions ?? []).map((x) => x.id).filter((x): x is FactionId => typeof x === 'string').sort(strictCompare);
    const exhaustionPenaltyByFaction: Record<string, number> = {};
    for (const fid of factionIds) {
        const ratio = getFactionExhaustionRatio(state, fid);
        const threshold = EXHAUSTION_COHESION_THRESHOLD[fid] ?? 0.80;
        if (ratio >= CRITICAL_EXHAUSTION_THRESHOLD) exhaustionPenaltyByFaction[fid] = CRITICAL_EXHAUSTION_PENALTY;
        else if (ratio >= threshold) exhaustionPenaltyByFaction[fid] = EXHAUSTION_COHESION_PENALTY;
        emitReserveStrainRecord(() => {
            const parts = getFactionStrainParts(state, fid);
            const total = parts.committed + parts.available;
            return {
                kind: 'strain_ratio',
                turn,
                faction: fid,
                ...parts,
                ratio_committed_only: total <= 0 ? 0 : parts.committed / total,
                ratio,
                threshold,
                penalty: exhaustionPenaltyByFaction[fid] ?? 0,
            };
        });
    }
    if (Object.keys(exhaustionPenaltyByFaction).length > 0) report.exhaustion_penalties_applied = exhaustionPenaltyByFaction;

    const formationIds = (Object.keys(formations) as FormationId[]).sort(strictCompare);
    for (const id of formationIds) {
        if (engagedSet.has(id)) continue;
        const f = formations[id] as FormationState | undefined;
        if (!f || f.status !== 'active') continue;
        if (f.kind !== 'brigade' && f.kind !== 'operational_group') continue;
        const faction = f.faction;
        if (!faction) continue;
        let drift = getFactionCohesionDrift(faction, turn, state.military.war_timeline);
        const exhaustionPenalty = exhaustionPenaltyByFaction[faction];
        if (exhaustionPenalty != null) drift += exhaustionPenalty;
        // B4: Enclave cohesion recovery — besieged formations adapt over time
        const enclaveRecovery = getEnclaveCohesionRecovery(state, f.location_osid);
        drift += enclaveRecovery;
        if (drift > 0 && isFormationInOpsecSector(state, f)) {
            drift *= 0.5;
        }
        // ADR-0005 v3.0 Phase D + v2.3: TG donors recover no cohesion while suppressed.
        // Zero ONLY positive drift (mirror the OPSEC drift>0 pattern above); the unconditional
        // faction-floor clamp below still protects these brigades — we never push below floor.
        // Reachable via EITHER the Army-HQ path (ENABLE_TG_ARMY_HQ_OPS) OR the regular-TG 8-turn
        // lock (ENABLE_TG_RECOVERY_SUPPRESSION). With both flags off, the suppression field is
        // never set, so this branch can never fire (byte-identical flag-off).
        if (
            (ENABLE_TG_ARMY_HQ_OPS || ENABLE_TG_RECOVERY_SUPPRESSION) &&
            drift > 0 &&
            f.tg_recovery_suppressed_until_turn != null &&
            turn < f.tg_recovery_suppressed_until_turn
        ) {
            drift = 0;
        }
        const prev = Math.max(0, Math.min(100, f.cohesion ?? 60));
        // Apply drift
        let next = Math.max(0, Math.min(100, prev + drift));
        // C1: Clamp to faction cohesion floor (ARBiH professionalization) and ceiling (RS decay).
        // Current-pass stranded still-holding recipients are exempt from only the upward floor
        // correction so their ordinary drift is not erased; ceiling, bounds, engagement skip,
        // OPSEC/TG suppression and all non-receipt behavior remain unchanged.
        const floor = getFactionCohesionFloor(faction, turn, state.military.war_timeline);
        const ceiling = getFactionCohesionCeiling(faction, turn, state.military.war_timeline);
        if (next < floor && !strandedStillHoldingSet.has(id)) next = floor;
        if (next > ceiling) next = ceiling;
        if (next === prev) continue;
        (f as { cohesion?: number }).cohesion = next;
        report.formations_updated += 1;
        report.by_faction[faction] = (report.by_faction[faction] ?? 0) + 1;
    }
    return report;
}

export const runPhaseIICohesionDrift = runCohesionDrift;
