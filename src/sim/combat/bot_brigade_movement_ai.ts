/**
 * Bot brigade AI — movement logic (BFS, column march, interior movement).
 *
 * Extracted from bot_brigade_ai_osid.ts (behavior-preserving refactor).
 * Deterministic: sorted iteration, no randomness, no timestamps.
 */

/**
 * ═══════════════════════════════════════════════════════════════
 * OWNERSHIP: Canonical
 * DOMAIN:    Offensive movement logic — BFS pathfinding and column march targeting
 * ═══════════════════════════════════════════════════════════════
 *
 * DECIDES:   Column march targets for operation participants; BFS paths toward objectives
 * WRITES:    column march targets (consumed by osid_column_movement.ts for execution)
 * READS:     operation objectives, attack orders, sector front state
 * MUST NOT:  override T1 operation objectives — only compute paths toward them
 *
 * UPSTREAM:  commander_loop.ts operation plan → bot_brigade_ai_osid.ts (orchestrator)
 * DOWNSTREAM: osid_column_movement.ts (executes multi-hop column march)
 *
 * TRUTH INVARIANTS:
 * - BFS operates only within friendly OSID space (no hostile-territory pathfinding)
 * - Does not modify GameState directly — returns computed targets to orchestrator
 *
 * MOVEMENT TIER: T2 — Tactical Routing (Offensive Movement) (see MOVEMENT_AUTHORITY.md)
 * ═══════════════════════════════════════════════════════════════
 */

import type {
    BrigadePosture,
    FactionId,
    FormationId,
    FormationState,
    GameState,
} from '../../state/game_state.js';
import { getPoliticalControllerOSID } from '../../state/settlement_control.js';
import { strictCompare } from '../../state/validateGameState.js';
import type { OperationalToCanonicalReverseMap } from '../../data/operational_data.js';
import type { Osid } from './osid_adjacency.js';
import type { FactionGraphAnalysis } from './osid_graph_analysis.js';
import { isMovementDestinationRisky, countFactionBrigadesAtOsid } from './bot_brigade_context.js';
import { filterToRoutineScope, resolveRoutineMovementScope } from './brigade_routine_scope.js';
import { isFriendlyFaction } from '../early_war/alliance_update.js';
import { isGapFillHostileOnlyEnabled } from './gap_fill_hostile_only.js';
import { isAlliedFrontRampActive, isAlliedFrontCell, rampCellFacesEnemy, splitHostileAllied } from './allied_front_ramp.js';

/** Subset of OsidBotOrdersResult used by movement functions (avoids circular import). */
interface MovementOrdersAccumulator {
    posture_orders: Array<{ brigade_id: FormationId; posture: BrigadePosture }>;
    movement_orders: Record<FormationId, Osid>;
    column_march_orders: Record<FormationId, Osid>;
}

// ═══════════════════════════════════════════════════════════════════════════
// Constants
// ═══════════════════════════════════════════════════════════════════════════

/** Minimum distance (BFS hops) from front for a brigade to use column march instead of 1-hop.
 * Lowered from 3→2: column march is more efficient than bumbling 1-hop-at-a-time because
 * it goes directly to a specific front OSID rather than just taking the nearest first step.
 * At 2 hops, column transit time ≈ 1 turn (same as 2× 1-hop), but with better targeting. */
export const COLUMN_MARCH_MIN_HOPS = 2;

// ═══════════════════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════════════════

/** Check if OSID contains a string pattern (case-insensitive). */
export function osidContains(osid: Osid, pattern: string): boolean {
    return osid.toLowerCase().includes(pattern.toLowerCase());
}

/** Check if any array of patterns match the OSID. */
export function osidMatchesAny(osid: Osid, patterns: string[]): boolean {
    const lower = osid.toLowerCase();
    return patterns.some(p => lower.includes(p.toLowerCase()));
}

// ═══════════════════════════════════════════════════════════════════════════
// Functions
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Front-line gap filling: find an adjacent friendly OSID that is on the front
 * (has enemy neighbors) but has NO friendly brigade ("undefended" or "critical").
 * Returns the gap OSID to move to, or null.
 *
 * Historical: all factions prioritized covering their line. Even VRS, with
 * smaller manpower, spread brigades thinly to maintain a continuous front.
 * Gaps invited enemy penetration and encirclement.
 *
 * Deterministic: sorted neighbor iteration, returns first qualifying gap.
 */
export function findAdjacentFrontGap(
    state: GameState,
    loc: Osid,
    faction: FactionId,
    adjacency: Map<Osid, Osid[]>,
    reverseMap: OperationalToCanonicalReverseMap,
    graphAnalysis: FactionGraphAnalysis
): Osid | null {
    const neighbors = (adjacency.get(loc) ?? []).slice().sort(strictCompare);
    // ALLIED-FRONT-RAMP (§530): ON, hostile gaps first, then watched ally-only gaps (garrison
    // demand on the allied border = weight x hostile demand); it replaces F3 while ON.
    if (isAlliedFrontRampActive(state)) {
        return findAdjacentFrontGapRamp(state, neighbors, faction, reverseMap, graphAnalysis);
    }
    const hostileOnly = isGapFillHostileOnlyEnabled();
    for (const n of neighbors) {
        const ctrl = getPoliticalControllerOSID(state, n, reverseMap);
        if (ctrl !== faction) continue;
        const analysis = graphAnalysis.osid_analysis.get(n);
        if (!analysis) continue;
        // Must be a front OSID (has enemy neighbors) AND undefended/critical (no or few defenders)
        if (analysis.enemy_neighbors.length > 0 &&
            (analysis.classification === 'undefended' || analysis.classification === 'critical')) {
            // GAP-FILL-HOSTILE-ONLY (§526): a gap must face at least one hostile neighbour by the
            // turn's live alliance state; an ally-only "front" is not a gap.
            if (hostileOnly && !hasHostileNeighbor(state, faction, analysis.enemy_neighbors, reverseMap)) continue;
            // Don't move to a gap if it already has a faction brigade heading there
            const factionHere = countFactionBrigadesAtOsid(state, faction, n);
            if (factionHere === 0 && !isMovementDestinationRisky(n, graphAnalysis, { state, reverseMap })) return n;
        }
    }
    return null;
}

/** ALLIED-FRONT-RAMP gap fill: pass 1 hostile gaps, pass 2 watched ally-only gaps. */
function findAdjacentFrontGapRamp(
    state: GameState,
    sortedNeighbors: readonly Osid[],
    faction: FactionId,
    reverseMap: OperationalToCanonicalReverseMap,
    graphAnalysis: FactionGraphAnalysis,
): Osid | null {
    const live = { state, reverseMap };
    const alliedGaps: Osid[] = [];
    for (const n of sortedNeighbors) {
        const ctrl = getPoliticalControllerOSID(state, n, reverseMap);
        if (ctrl !== faction) continue;
        const analysis = graphAnalysis.osid_analysis.get(n);
        if (!analysis || analysis.enemy_neighbors.length === 0) continue;
        if (analysis.classification !== 'undefended' && analysis.classification !== 'critical') continue;
        if (countFactionBrigadesAtOsid(state, faction, n) !== 0) continue;
        const split = splitHostileAllied(state, faction, analysis.enemy_neighbors, reverseMap);
        if (split.hostile > 0) {
            if (!isMovementDestinationRisky(n, graphAnalysis, live)) return n;
        } else if (split.allied > 0) {
            alliedGaps.push(n);
        }
    }
    for (const n of alliedGaps) {
        if (!isAlliedFrontCell(state, n, graphAnalysis, reverseMap)) continue;
        if (!isMovementDestinationRisky(n, graphAnalysis, live)) return n;
    }
    return null;
}

/** True if any of `neighbors` is held by a faction hostile to `faction` (live alliance state). */
function hasHostileNeighbor(
    state: GameState,
    faction: FactionId,
    neighbors: readonly Osid[],
    reverseMap: OperationalToCanonicalReverseMap
): boolean {
    for (const en of neighbors) {
        const ctrl = getPoliticalControllerOSID(state, en, reverseMap);
        if (ctrl !== null && ctrl !== faction && !isFriendlyFaction(ctrl, faction, state)) return true;
    }
    return false;
}

/** Find the nearest front OSID with a given classification for movement. */
export function findNearestFrontOsid(
    state: GameState,
    faction: FactionId,
    loc: Osid,
    adjacency: Map<Osid, Osid[]>,
    reverseMap: OperationalToCanonicalReverseMap,
    graphAnalysis: FactionGraphAnalysis,
    targetClassifications: string[],
    allowedTargets?: Set<Osid>,
): Osid | null {
    // BFS from current location through friendly territory toward front
    // ALLIED-FRONT-RAMP (§530): ON, a target must face an enemy (hostile, or a watched ally-only
    // border); other ally-only borders are searched through, never chosen.
    const ramp = isAlliedFrontRampActive(state);
    const controllerCache = new Map<Osid, FactionId | null>();
    const visited = new Set<Osid>([loc]);
    const queue: Array<{ osid: Osid; firstStep: Osid | null }> = [{ osid: loc, firstStep: null }];
    let head = 0;

    while (head < queue.length) {
        const { osid, firstStep } = queue[head++]!;
        const neighbors = (adjacency.get(osid) ?? []).slice().sort(strictCompare);

        for (const n of neighbors) {
            if (visited.has(n)) continue;
            visited.add(n);

            let ctrl = controllerCache.get(n);
            if (ctrl === undefined) {
                ctrl = getPoliticalControllerOSID(state, n, reverseMap);
                controllerCache.set(n, ctrl);
            }
            if (ctrl !== faction && ctrl !== null) continue; // Move through friendly or unoccupied

            const step = firstStep ?? n;
            const analysis = graphAnalysis.osid_analysis.get(n);
            if (analysis && targetClassifications.includes(analysis.classification) &&
                (!ramp || rampCellFacesEnemy(state, analysis, graphAnalysis, reverseMap))) {
                if (allowedTargets && !allowedTargets.has(n)) continue;
                if (!isMovementDestinationRisky(n, graphAnalysis, { state, reverseMap })) return step; // safe first step
            }
            queue.push({ osid: n, firstStep: step });
        }
    }
    return null;
}

/** BFS to find the nearest OSID matching a substring pattern through friendly territory.
 * Returns the FIRST STEP toward the target (for movement orders), not the target itself. */
export function findNearestOsidByPattern(
    loc: Osid,
    pattern: string,
    faction: FactionId,
    adjacency: Map<Osid, Osid[]>,
    state: GameState,
    reverseMap: OperationalToCanonicalReverseMap
): Osid | null {
    const lowerPattern = pattern.toLowerCase();
    const visited = new Set<Osid>([loc]);
    const queue: Array<{ osid: Osid; firstStep: Osid }> = [];

    for (const n of (adjacency.get(loc) ?? []).slice().sort(strictCompare)) {
        if (visited.has(n)) continue;
        visited.add(n);
        const ctrl = getPoliticalControllerOSID(state, n, reverseMap);
        if (ctrl !== faction) continue;
        if (n.toLowerCase().includes(lowerPattern)) return n;
        queue.push({ osid: n, firstStep: n });
    }

    let head = 0;
    while (head < queue.length) {
        const { osid, firstStep } = queue[head++]!;
        for (const n of (adjacency.get(osid) ?? []).slice().sort(strictCompare)) {
            if (visited.has(n)) continue;
            visited.add(n);
            const ctrl = getPoliticalControllerOSID(state, n, reverseMap);
            if (ctrl !== faction) continue;
            if (n.toLowerCase().includes(lowerPattern)) return firstStep;
            queue.push({ osid: n, firstStep });
        }
    }
    return null;
}

/**
 * Compute BFS hop distance from a location to the nearest front OSID.
 * Returns the number of hops, or Infinity if no front is reachable.
 */
export function computeHopsToFront(
    loc: Osid,
    faction: FactionId,
    adjacency: Map<Osid, Osid[]>,
    state: GameState,
    reverseMap: OperationalToCanonicalReverseMap,
    graphAnalysis: FactionGraphAnalysis
): number {
    const visited = new Set<Osid>([loc]);
    const queue: Array<{ osid: Osid; depth: number }> = [{ osid: loc, depth: 0 }];
    let head = 0;
    // ALLIED-FRONT-RAMP (§530): ON, a front faces an enemy (hostile, or a watched ally-only border).
    const ramp = isAlliedFrontRampActive(state);

    while (head < queue.length) {
        const { osid, depth } = queue[head++]!;
        const analysis = graphAnalysis.osid_analysis.get(osid);
        // Front = any OSID with enemy neighbors (not 'interior' or 'quiet' deep)
        if (depth > 0 && analysis && analysis.enemy_neighbors.length > 0 &&
            (!ramp || rampCellFacesEnemy(state, analysis, graphAnalysis, reverseMap))) {
            return depth;
        }

        const neighbors = (adjacency.get(osid) ?? []).slice().sort(strictCompare);
        for (const n of neighbors) {
            if (visited.has(n)) continue;
            visited.add(n);
            const ctrl = getPoliticalControllerOSID(state, n, reverseMap);
            if (ctrl !== faction) continue;
            queue.push({ osid: n, depth: depth + 1 });
        }
    }
    return Infinity;
}

/**
 * Find the actual front-line destination OSID for a column march.
 * Unlike findNearestFrontOsid (which returns the FIRST HOP), this returns
 * the actual front OSID itself — the endpoint for multi-turn column transit.
 *
 * Prefers: undefended > critical > threatened (so reinforcements fill gaps).
 * Deterministic: BFS with sorted expansion.
 */
export function findFrontDestinationForColumnMarch(
    state: GameState,
    faction: FactionId,
    loc: Osid,
    adjacency: Map<Osid, Osid[]>,
    reverseMap: OperationalToCanonicalReverseMap,
    graphAnalysis: FactionGraphAnalysis,
    assignedDests?: Map<Osid, number>,
    allowedTargets?: Set<Osid>,
): Osid | null {
    // BFS outward through friendly territory, find closest front OSID
    // Priority: undefended first (needs reinforcement most), then critical, then threatened, then active
    // Distribution: skip destinations already assigned to ≥2 brigades (prevents stacking)
    const visited = new Set<Osid>([loc]);
    const queue: Array<{ osid: Osid; depth: number }> = [{ osid: loc, depth: 0 }];
    let head = 0;

    let bestTarget: Osid | null = null;
    let bestPriority = Infinity; // lower = better
    let bestDepth = Infinity;

    const classificationPriority: Record<string, number> = {
        undefended: 0,
        critical: 1,
        threatened: 2,
        active: 3
    };

    /** Max brigades that can march to the same front OSID. */
    const MAX_COLUMN_MARCH_PER_OSID = 2;
    // ALLIED-FRONT-RAMP (§530): ON, a front faces an enemy (hostile, or a watched ally-only
    // border); other ally-only borders are expanded through like interior.
    const ramp = isAlliedFrontRampActive(state);

    while (head < queue.length) {
        const { osid, depth } = queue[head++]!;

        // Early exit: if we've found a target and gone 2 BFS layers past it, stop
        // (allow some depth to find better-priority targets at similar distance)
        if (bestTarget && depth > bestDepth + 1) break;

        if (depth > 0) {
            const analysis = graphAnalysis.osid_analysis.get(osid);
            if (analysis && analysis.enemy_neighbors.length > 0 &&
                (!ramp || rampCellFacesEnemy(state, analysis, graphAnalysis, reverseMap))) {
                if (allowedTargets && !allowedTargets.has(osid)) continue;
                // Skip salient or cut-off destinations — avoid sending brigades into risky positions
                if (isMovementDestinationRisky(osid, graphAnalysis, { state, reverseMap })) continue;
                // Distribution: skip if too many brigades already assigned here
                const assigned = assignedDests?.get(osid) ?? 0;
                if (assigned >= MAX_COLUMN_MARCH_PER_OSID) {
                    continue; // Don't expand past front, but skip this full OSID
                }

                const prio = classificationPriority[analysis.classification] ?? 10;
                if (prio < bestPriority || (prio === bestPriority && strictCompare(osid, bestTarget!) < 0)) {
                    bestTarget = osid;
                    bestPriority = prio;
                    bestDepth = depth;
                }
                continue; // Don't expand past front
            }
        }

        const neighbors = (adjacency.get(osid) ?? []).slice().sort(strictCompare);
        for (const n of neighbors) {
            if (visited.has(n)) continue;
            visited.add(n);
            const ctrl = getPoliticalControllerOSID(state, n, reverseMap);
            if (ctrl !== faction && ctrl !== null) continue; // traverse friendly or unoccupied
            queue.push({ osid: n, depth: depth + 1 });
        }
    }

    // Update assignment tracker
    if (bestTarget && assignedDests) {
        assignedDests.set(bestTarget, (assignedDests.get(bestTarget) ?? 0) + 1);
    }

    return bestTarget;
}

function getEffectiveCorpsFrontTargets(state: GameState, brigade: FormationState): Set<Osid> {
    const effectiveCorpsId = brigade.elite_loan_state?.on_loan
        ? brigade.elite_loan_state.loaned_to_corps
        : brigade.corps_id;
    const targets = new Set<Osid>();
    if (!effectiveCorpsId) return targets;

    for (const sector of Object.values(state.military.corps_front_sectors ?? {})) {
        if (sector.corps_id !== effectiveCorpsId) continue;
        for (const subSegment of sector.sub_segments ?? []) {
            for (const osid of subSegment.friendly_osids ?? []) {
                targets.add(osid as Osid);
            }
        }
    }

    return targets;
}

/**
 * Shared interior-brigade movement: column march if deep, 1-hop move if close to front.
 * Returns true if an order was issued (caller should `continue`), false if nothing was done.
 *
 * Key fixes (n119):
 * - 1-hop classifications now include 'active' as fallback — brigades no longer get stuck
 *   when all front OSIDs are defended (was the primary cause of 53% RS brigades stuck in interior).
 * - Column march destination distribution via `columnAssignments` — prevents all interior
 *   brigades from converging on the same front OSID.
 */
export function issueInteriorMovement(
    brigade: FormationState,
    loc: Osid,
    faction: FactionId,
    adjacency: Map<Osid, Osid[]>,
    state: GameState,
    reverseMap: OperationalToCanonicalReverseMap,
    graphAnalysis: FactionGraphAnalysis,
    result: MovementOrdersAccumulator,
    oneHopClassifications: string[],
    columnAssignments?: Map<Osid, number>
): boolean {
    const hopsToFront = computeHopsToFront(loc, faction, adjacency, state, reverseMap, graphAnalysis);
    const corpsFrontTargets = getEffectiveCorpsFrontTargets(state, brigade);
    // ROUTINE SCOPE (owner packet 2026-09-17): discretionary front repositioning is limited to
    // the formation's assigned sub-segment front when it has a valid assignment. Unassigned /
    // reserve / stale / non-line formations keep the corps-wide reach. When restricted and the
    // intersection is empty we pass the empty set (never `undefined`) so the caller cannot fall
    // back to a faction-wide hunt.
    const routineScope = resolveRoutineMovementScope(state, brigade);
    const scopedCorpsFrontTargets = filterToRoutineScope(routineScope, corpsFrontTargets);
    const restrictedTargets = routineScope.restricted
        ? scopedCorpsFrontTargets
        : (corpsFrontTargets.size > 0 ? corpsFrontTargets : undefined);

    // Anti-oscillation: if brigade is only 1 hop from front but has been at this location
    // for multiple turns (entrenchment_turns > 0), use column march instead of 1-hop.
    // This prevents ping-pong between two equidistant positions.
    const useColumnMarch = hopsToFront >= COLUMN_MARCH_MIN_HOPS ||
        (hopsToFront === 1 && (brigade.entrenchment_turns ?? 0) >= 1);

    if (useColumnMarch) {
        const frontDest = findFrontDestinationForColumnMarch(
            state,
            faction,
            loc,
            adjacency,
            reverseMap,
            graphAnalysis,
            columnAssignments,
            restrictedTargets,
        );
        if (frontDest) {
            result.column_march_orders[brigade.id] = frontDest;
            result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
            return true;
        }
    }
    // 1-hop movement: try priority classifications first, then fall back to any front OSID ('active')
    let dest = findNearestFrontOsid(
        state,
        faction,
        loc,
        adjacency,
        reverseMap,
        graphAnalysis,
        oneHopClassifications,
        restrictedTargets,
    );
    if (!dest) {
        // Once a brigade has a live corps owner, interior movement must stay inside that
        // corps' current front footprint. Only brigades with no same-corps front packet
        // fall back to faction-wide front hunting.
        dest = findNearestFrontOsid(
            state,
            faction,
            loc,
            adjacency,
            reverseMap,
            graphAnalysis,
            ['undefended', 'critical', 'threatened', 'active', 'quiet'],
            restrictedTargets,
        );
    }
    if (dest) result.movement_orders[brigade.id] = dest;
    result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
    return true;
}

export function findNearestOffensiveTarget(
    state: GameState,
    faction: FactionId,
    startLoc: Osid,
    targetSet: Set<Osid>,
    adjacency: Map<Osid, Osid[]>,
    reverseMap: OperationalToCanonicalReverseMap,
    maxHops: number = 30
): Osid | null {
    const visited = new Set<Osid>([startLoc]);
    const queue: Array<{ osid: Osid; firstStep: Osid }> = [];
    for (const n of (adjacency.get(startLoc) ?? [])) {
        const ctrl = getPoliticalControllerOSID(state, n, reverseMap);
        if (ctrl === faction) {
            visited.add(n);
            queue.push({ osid: n, firstStep: n });
        }
    }
    let targetStep: Osid | null = null;
    let idx = 0;
    while (idx < queue.length && maxHops > 0) {
        const cur = queue[idx++]!;
        const neighbors = adjacency.get(cur.osid) ?? [];
        if (neighbors.some(n => targetSet.has(n))) {
            targetStep = cur.firstStep;
            break;
        }
        maxHops--;
        for (const n of neighbors) {
            if (visited.has(n)) continue;
            const ctrl = getPoliticalControllerOSID(state, n, reverseMap);
            if (ctrl === faction) {
                visited.add(n);
                queue.push({ osid: n, firstStep: cur.firstStep });
            }
        }
    }
    return targetStep;
}
