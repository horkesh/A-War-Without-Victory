/**
 * ═══════════════════════════════════════════════════════════════
 * OWNERSHIP: Execution-Only
 * DOMAIN:    Column march engine — multi-hop terrain-weighted movement
 * ═══════════════════════════════════════════════════════════════
 *
 * DECIDES:   Nothing — executes Dijkstra path from T2-issued orders only
 * WRITES:    brigade_movement_state (init/update/clear), location_osid (incremental advance)
 * READS:     brigade_movement_orders with stance='column'
 * MUST NOT:  decide destination — only execute the path computed by T2 routing
 *
 * UPSTREAM:  bot_brigade_eval_front.ts / bot_brigade_movement_ai.ts (T2 column march orders)
 * DOWNSTREAM: apply-brigade-movement step (T3 single-hop), brigade deployment state
 *
 * TRUTH INVARIANTS:
 * - Path computation is pure Dijkstra over friendly OSIDs — no strategic inference
 * - Arrival resets entrenchment_turns and marks brigade as deployed
 *
 * MOVEMENT TIER: T3 — Execution (Column March Engine) (see MOVEMENT_AUTHORITY.md)
 * ═══════════════════════════════════════════════════════════════
 */

/**
 * War phase: OSID-native column (undeployed) movement.
 *
 * Terrain-weighted multi-hop movement for brigades redeploying through rear areas.
 * Column brigades cannot fight but move faster than deployed brigades.
 *
 * Flow:
 *   1. Bot AI writes column march order: { destination_sids: [target], stance: 'column' }
 *   2. This step detects 'column' stance, computes Dijkstra path through friendly OSIDs
 *   3. Sets brigade_movement_state: { status: 'in_transit', stance: 'column', turns_remaining, path }
 *   4. Each turn, decrements turns_remaining; brigade skips bot orders while in transit
 *   5. On arrival (turns_remaining ≤ 0) → set location_osid, mark deployed, reset entrenchment
 *
 * Movement rates by composition:
 *   - Heavy (VRS): 2 budget/turn — road-dependent, slower column
 *   - Mixed (HVO): 3 budget/turn — balanced
 *   - Light (ARBiH): 4 budget/turn — faster through any terrain
 *
 * Terrain cost per OSID edge: ~0.6 (flat, good roads) to ~3.5 (steep mountains, no roads, river)
 *
 * Deterministic: sorted iteration, Dijkstra with stable tie-breaking, no randomness.
 * Canon: Brigade Movement & Initial Placement Overhaul plan §Part 2.
 */

import type { TerrainScalarsData } from '../../map/terrain_scalars.js';
import { getTerrainScalarsForSid, type TerrainScalars } from '../../map/terrain_scalars.js';
import type { BrigadeMovementOrder, CorpsOperation, FactionId, FormationId, FormationState, GameState } from '../../state/game_state.js';
import { getPoliticalControllerOSID } from '../../state/settlement_control.js';
import { strictCompare } from '../../state/validateGameState.js';
import type { OperationalToCanonicalReverseMap } from '../../data/operational_data.js';
import type { EdgeRecord } from '../../map/settlements.js';
import { buildOsidAdjacency, type Osid } from './osid_adjacency.js';
import { isMovementNoDistanceEdgesEnabled, movementEdges } from './movement_no_distance_edges.js';
import { ensureBrigadeComposition } from './equipment_effects.js';
import { isFriendlyFaction } from '../early_war/alliance_update.js';
import { whenReasonCodeTopic } from './reason_code_debug.js';
import { isTransitNoRestartEnabled } from './transit_no_restart.js';
import {
    getOperationAuthorizedDestinations,
    isEmptySectorReliefColumnOrder,
    isRoutineScopeEnforcedForOrder,
} from './brigade_routine_scope.js';

// ═══════════════════════════════════════════════════════════════════════════
// Corps boundary helpers
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Build the set of OSIDs that belong to a given corps, from
 * `state.military.corps_front_sectors`. Includes all territory_osids and
 * sub_segment friendly_osids for every sector owned by this corps.
 *
 * Returns undefined (not an empty Set) when the corps has no sectors so
 * callers can safely pass `undefined` to dijkstraFriendlyPath and get
 * faction-wide BFS (graceful degradation for orphan brigades).
 */
export function buildCorpsAllowedOsids(corpsId: string, state: GameState): Set<string> | undefined {
    const allowed = new Set<string>();
    for (const sector of Object.values(state.military.corps_front_sectors ?? {})) {
        if (sector.corps_id !== corpsId) continue;
        for (const osid of sector.territory_osids ?? []) allowed.add(osid);
        for (const seg of sector.sub_segments ?? []) {
            for (const osid of seg.friendly_osids ?? []) allowed.add(osid);
        }
    }
    return allowed.size > 0 ? allowed : undefined;
}

// ═══════════════════════════════════════════════════════════════════════════
// Constants
// ═══════════════════════════════════════════════════════════════════════════

/** Base OSID column movement budget per turn (mixed composition). */
export const OSID_COLUMN_BASE_RATE = 3;

// ═══════════════════════════════════════════════════════════════════════════
// Terrain-weighted edge cost
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Average terrain scalars across all canonical SIDs that map to an OSID.
 * Returns default scalars if OSID has no canonical mappings.
 */
export function averageTerrainForOsid(
    osid: Osid,
    reverseMap: OperationalToCanonicalReverseMap,
    terrainData: TerrainScalarsData
): TerrainScalars {
    const sids = reverseMap.get(osid);
    if (!sids || sids.length === 0) {
        return {
            road_access_index: 0.5,
            river_crossing_penalty: 0,
            elevation_mean_m: 200,
            elevation_stddev_m: 10,
            slope_index: 0.1,
            terrain_friction_index: 0.1
        };
    }
    let road = 0, river = 0, elevation = 0, elevStddev = 0, slope = 0, friction = 0;
    for (const sid of sids) {
        const t = getTerrainScalarsForSid(terrainData, sid);
        road += t.road_access_index;
        river += t.river_crossing_penalty;
        elevation += t.elevation_mean_m;
        elevStddev += t.elevation_stddev_m;
        slope += t.slope_index;
        friction += t.terrain_friction_index;
    }
    const n = sids.length;
    return {
        road_access_index: road / n,
        river_crossing_penalty: river / n,
        elevation_mean_m: elevation / n,
        elevation_stddev_m: elevStddev / n,
        slope_index: slope / n,
        terrain_friction_index: friction / n
    };
}

/**
 * Terrain-weighted OSID edge movement cost for column transit.
 *
 * Factors:
 *   - Road quality (lower cost on good roads)
 *   - Slope/mountains (higher cost)
 *   - Terrain friction (forests, rough ground)
 *   - River crossings
 *   - Uphill penalty
 *
 * Range: ~0.6 (flat, good roads) to ~3.5 (steep mountains, no roads, river crossing).
 */
export function getOsidEdgeMovementCost(
    fromOsid: Osid,
    toOsid: Osid,
    reverseMap: OperationalToCanonicalReverseMap,
    terrainData: TerrainScalarsData
): number {
    const fromScalars = averageTerrainForOsid(fromOsid, reverseMap, terrainData);
    const toScalars = averageTerrainForOsid(toOsid, reverseMap, terrainData);

    // Road bonus: good roads reduce cost
    const roadAvg = (fromScalars.road_access_index + toScalars.road_access_index) / 2;
    const roadFactor = 1.0 - roadAvg * 0.4; // [0.6 – 1.0]; good roads = 0.6x cost

    // Terrain penalty: mountains, forests increase cost
    const slopeFactor = 1.0 + ((fromScalars.slope_index + toScalars.slope_index) / 2) * 0.8;
    const frictionFactor = 1.0 + ((fromScalars.terrain_friction_index + toScalars.terrain_friction_index) / 2) * 0.6;

    // River crossing penalty (use max — one river crossing between the two OSIDs dominates)
    const riverPenalty = Math.max(fromScalars.river_crossing_penalty, toScalars.river_crossing_penalty) * 0.5;

    // Uphill penalty (significant elevation gain)
    const uphillM = Math.max(0, toScalars.elevation_mean_m - fromScalars.elevation_mean_m);
    const uphillFactor = 1.0 + uphillM / 500;

    return roadFactor * slopeFactor * frictionFactor * uphillFactor + riverPenalty;
}

// ═══════════════════════════════════════════════════════════════════════════
// Column movement rate by composition
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Column movement budget per turn, adjusted by composition.
 * Heavy equipment = road-dependent = slower column; light infantry = faster.
 *
 * | heavyShare | Rate | Typical faction |
 * |-----------|------|-----------------|
 * | > 0.05    |  2   | RS              |
 * | < 0.015   |  4   | RBiH            |
 * | else      |  3   | HRHB            |
 */
export function getOsidColumnRate(formation: FormationState): number {
    const comp = ensureBrigadeComposition(formation);
    const total = Math.max(1, comp.infantry + comp.tanks + comp.artillery + (comp.aa_systems ?? 0));
    const heavyShare = (comp.tanks + comp.artillery) / total;

    if (heavyShare > 0.05) return 2;   // Heavy mech: slower column, road-dependent
    if (heavyShare < 0.015) return 4;  // Light infantry: faster column through any terrain
    return OSID_COLUMN_BASE_RATE;       // Mixed: base rate
}

// ═══════════════════════════════════════════════════════════════════════════
// Dijkstra pathfinding through friendly OSIDs
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Dijkstra shortest path from source OSID to destination OSID through friendly territory,
 * using terrain-weighted edge costs.
 *
 * Returns: { path: Osid[], totalCost: number } or null if unreachable.
 * path includes both source and destination.
 *
 * @param allowedOsids - Optional corps-boundary set. When provided, BFS only traverses
 *   nodes that are in this set (in addition to the friendly check). The source and
 *   destination are always included regardless. Pass undefined for the legacy
 *   faction-wide behavior (orphan brigades, fallback cases).
 *
 * Deterministic: priority queue tie-breaks by OSID sort order.
 */
export function dijkstraFriendlyPath(
    fromOsid: Osid,
    toOsid: Osid,
    factionId: FactionId,
    adjacency: Map<Osid, Osid[]>,
    state: GameState,
    reverseMap: OperationalToCanonicalReverseMap,
    terrainData: TerrainScalarsData,
    allowedOsids?: Set<string>,
): { path: Osid[]; totalCost: number } | null {
    if (fromOsid === toOsid) return { path: [fromOsid], totalCost: 0 };

    // Simple priority queue via sorted array (sufficient for 753-node graph)
    const dist = new Map<Osid, number>();
    const parent = new Map<Osid, Osid>();
    const visited = new Set<Osid>();

    dist.set(fromOsid, 0);

    // Queue entries: [cost, osid]
    const queue: Array<[number, Osid]> = [[0, fromOsid]];

    while (queue.length > 0) {
        // Find minimum cost entry (deterministic: tie-break by OSID sort)
        let minIdx = 0;
        for (let i = 1; i < queue.length; i++) {
            const [costA, osidA] = queue[minIdx]!;
            const [costB, osidB] = queue[i]!;
            if (costB < costA || (costB === costA && strictCompare(osidB, osidA) < 0)) {
                minIdx = i;
            }
        }
        const [currentCost, current] = queue.splice(minIdx, 1)[0]!;

        if (visited.has(current)) continue;
        visited.add(current);

        if (current === toOsid) {
            // Reconstruct path
            const path: Osid[] = [];
            let node: Osid | undefined = toOsid;
            while (node !== undefined) {
                path.unshift(node);
                node = parent.get(node);
            }
            return { path, totalCost: currentCost };
        }

        const neighbors = adjacency.get(current) ?? [];
        for (const n of neighbors) {
            if (visited.has(n)) continue;
            // Corps boundary guard: when an allowed set is provided, only traverse
            // nodes within that set (source/destination are exempt).
            if (allowedOsids !== undefined && n !== toOsid && !allowedOsids.has(n)) continue;
            // Traverse through friendly/allied or unoccupied territory (or the destination itself)
            const controller = getPoliticalControllerOSID(state, n, reverseMap);
            if (!isFriendlyFaction(controller, factionId, state) && controller !== null && n !== toOsid) continue;

            const edgeCost = getOsidEdgeMovementCost(current, n, reverseMap, terrainData);
            const newCost = currentCost + edgeCost;
            const oldCost = dist.get(n);

            if (oldCost === undefined || newCost < oldCost) {
                dist.set(n, newCost);
                parent.set(n, current);
                queue.push([newCost, n]);
            }
        }
    }

    return null; // Unreachable
}

// ═══════════════════════════════════════════════════════════════════════════
// OSID column movement step
// ═══════════════════════════════════════════════════════════════════════════

export interface OsidColumnMovementReport {
    /** Brigades that started column transit this turn. */
    column_starts: number;
    /** Brigades that advanced in column this turn (decremented turns_remaining). */
    column_advances: number;
    /** Brigades that arrived at destination this turn. */
    column_arrivals: number;
    /** Brigades whose column order was blocked (no path, not friendly, etc.). */
    column_blocked: number;
    /** Default-off, formation-specific evidence for rejected column orders. */
    column_rejections?: Array<{
        formation_id: string;
        reason:
            | 'missing_formation'
            | 'inactive_formation'
            | 'unsupported_kind'
            | 'posture_dig_in'
            | 'missing_location'
            | 'invalid_destination'
            | 'destination_equals_location'
            | 'routine_destination_out_of_scope'
            | 'no_friendly_path';
        location_osid: string | null;
        destination_osid: string | null;
        formation_corps_id: string | null;
        loaned_to_corps_id: string | null;
        routing_corps_id: string | null;
        routing_scope_osid_count: number | null;
        source_in_routing_scope: boolean | null;
        destination_in_routing_scope: boolean | null;
    }>;
}

// ═══════════════════════════════════════════════════════════════════════════
// Operation-authorized column destinations
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Opportunity responses that authorize the CorpsOperation the approval spawned. `approve`,
 * `redirect` and `under_resource` all spawn an operation; `decline` and `expire` do not.
 */
const APPROVING_OPPORTUNITY_RESPONSES: ReadonlySet<string> = new Set([
    'approve',
    'redirect',
    'under_resource',
]);

/**
 * True when an active operation carries an authorization record already represented in
 * persisted state — the operation was genuinely authored, ordered or approved, rather than
 * emerging from the bot evaluators:
 *
 *  - `is_pre_planned` — a scenario-authored pre-planned operation;
 *  - `authored_by_player` / `requested_by_president` — an owner order;
 *  - `triggered_operations_accepted` — a triggered or Army-HQ historical operation that was
 *    accepted and injected (the same ledger
 *    `war_phases.isPlayerHistoricalOperationAssistOperation` reads). This ledger is name →
 *    accepted launch turn, and the injected operation's `started_turn` is that same turn, so the
 *    entry authorizes only when the recorded launch turn matches `op.started_turn` — a same-name
 *    entry from a different launch turn is a different operation;
 *  - an `operation_opportunity_resolutions` row whose executed name AND response turn match the
 *    operation and whose response is an approval class. Name alone is not identity: the
 *    response turn (`started_turn`) and status pin it, mirroring the codebase's
 *    `{corps_id}:{op_name}:t{started_turn}` operation join convention.
 *
 * An emergent, never-authorized bot `sector_attack` satisfies none of these: it never passed
 * an authorization surface. (`Operation Jajce` is NOT such an operation — it is a queued
 * scenario-authored pre-planned op and satisfies `is_pre_planned === true`.)
 */
function isOperationAuthorized(state: GameState, op: CorpsOperation): boolean {
    if (op.is_pre_planned === true || op.authored_by_player === true || op.requested_by_president === true) return true;
    if (state.military.triggered_operations_accepted?.[op.name] === op.started_turn) return true;
    return (state.military.operation_opportunity_resolutions ?? []).some((resolution) =>
        resolution.executed_op_name === op.name
        && resolution.response_turn === op.started_turn
        && APPROVING_OPPORTUNITY_RESPONSES.has(resolution.response),
    );
}

/**
 * True when a pending column order's destination is authorized by an ACTIVE, AUTHORIZED
 * operation this brigade participates in — its staging OSID, an approach OSID, or a
 * flagged-axis friendly staging neighbor.
 *
 * An operation-authorized order is a higher-priority commitment that a stale defensive posture
 * must not veto. The movement-side counterpart of the `dig_in → defend` release in
 * `army_reserve_system.issueEliteDeploymentOrder`: a rear-role brigade's posture is frozen
 * (`applyPostureOrders` skips brigades failing `isBrigadeAssignedToFront`), so without this the
 * operation's own staging/approach order is deleted as `posture_dig_in` every turn and the
 * brigade never marches (measured Vlašić defect).
 *
 * The destination test uses `getOperationAuthorizedDestinations`. What this gate adds is that
 * the authorizing operation must carry an authorization
 * record (`isOperationAuthorized`), so an emergent bot operation cannot uproot a dug-in
 * brigade just because the destination lies inside its plan footprint. Named so the posture
 * release below applies to EXACTLY the condition this gate exempts, and only after the order
 * passes the remaining gates — an unauthorized, out-of-scope or pathfinding-invalid order must
 * never silently un-dig a brigade.
 */
function isOperationAuthorizedColumnOrder(
    state: GameState,
    formation: FormationState,
    order: BrigadeMovementOrder | undefined,
    adjacency: Map<Osid, Osid[]>,
    reverseMap: OperationalToCanonicalReverseMap,
): boolean {
    const destination = order?.destination_sids?.[0];
    if (!destination) return false;

    const corpsId = formation.corps_id;
    if (!corpsId) return false;
    const cmd = state.military.corps_command?.[corpsId];
    if (!cmd) return false;

    return (cmd.active_operations ?? []).some((op) => {
        if (!isOperationAuthorized(state, op)) return false;
        return getOperationAuthorizedDestinations(state, formation.id, op, adjacency, reverseMap).has(destination);
    });
}

function recordedTransitRouteIsValid(
    state: GameState,
    formation: FormationState,
    path: readonly string[],
    reverseMap: OperationalToCanonicalReverseMap,
    adjacency: Map<Osid, Osid[]>,
): boolean {
    const factionId = formation.faction;
    if (!factionId) return false;

    // Every recorded edge must still exist. A column cannot traverse a broken graph.
    for (let index = 1; index < path.length; index += 1) {
        if (!(adjacency.get(path[index - 1] as Osid) ?? []).includes(path[index] as Osid)) return false;
    }

    // The origin and every intermediate node must still be traversable under the same
    // controller/null + isFriendlyFaction semantics used when the route was accepted.
    // The terminal is deliberately excluded: normal Dijkstra permits a hostile destination,
    // and the existing arrival/fallback policy below remains authoritative for it.
    for (let index = 0; index < path.length - 1; index += 1) {
        const controller = getPoliticalControllerOSID(state, path[index]!, reverseMap);
        if (controller !== null && !isFriendlyFaction(controller, factionId, state)) return false;
    }

    return true;
}

/**
 * Process OSID column movement orders and advance in-transit brigades.
 *
 * Pass 1: Advance existing column transits (decrement turns_remaining, arrive at destination).
 * Pass 2: Process new column march orders (compute path, set in_transit).
 *
 * Pass order matters: advance FIRST, then start new. This way new orders don't get
 * an immediate advance on the same turn they're issued (realistic 1-turn delay).
 *
 * Mutates: state.formations[*].location_osid, state.brigade_movement_state, state.military.brigade_movement_orders.
 * Deterministic: formations processed in sorted ID order.
 */
export function processOsidColumnMovement(
    state: GameState,
    edges: EdgeRecord[],
    reverseMap: OperationalToCanonicalReverseMap,
    terrainData: TerrainScalarsData,
    preComputedAdjacency?: ReadonlyMap<string, readonly string[]>,
): OsidColumnMovementReport {
    const report: OsidColumnMovementReport = {
        column_starts: 0,
        column_advances: 0,
        column_arrivals: 0,
        column_blocked: 0,
        ...whenReasonCodeTopic('movement_reject', () => ({ column_rejections: [] })),
    };
    const formations = state.military.formations ?? {};
    const adjacency = (preComputedAdjacency as Map<Osid, Osid[]>) ?? buildOsidAdjacency(edges);
    const movementOrders = state.military.brigade_movement_orders ?? {};
    if (!state.military.brigade_movement_state) state.military.brigade_movement_state = {};
    const movementState = state.military.brigade_movement_state;
    const recordRejection = (
        formationId: FormationId,
        reason: NonNullable<OsidColumnMovementReport['column_rejections']>[number]['reason'],
        formation: FormationState | undefined,
        locationOsid: string | null,
        destinationOsid: string | null,
    ): void => {
        if (!report.column_rejections) return;
        const corpsId = formation?.corps_id ?? null;
        report.column_rejections.push({
            formation_id: formationId,
            reason,
            location_osid: locationOsid,
            destination_osid: destinationOsid,
            formation_corps_id: corpsId,
            loaned_to_corps_id: formation?.elite_loan_state?.on_loan === true
                ? formation.elite_loan_state.loaned_to_corps ?? null
                : null,
            routing_corps_id: corpsId,
            routing_scope_osid_count: null,
            source_in_routing_scope: null,
            destination_in_routing_scope: null,
        });
    };

    // Pass 1: Advance existing column transits (before processing new orders)
    const transitIds = Object.keys(movementState).sort(strictCompare) as FormationId[];
    for (const formationId of transitIds) {
        const ms = movementState[formationId];
        if (!ms || ms.stance !== 'column' || ms.status !== 'in_transit') continue;

        const f = formations[formationId];
        if (!f || f.status !== 'active') {
            delete movementState[formationId];
            continue;
        }

        // T4 combat consequence can move location_osid after T3 created this transit (retreat,
        // displacement, advance). The path is the only record of the physical march: its first
        // node must still equal the brigade's actual location and its last node must still be
        // the recorded destination. If the origin no longer matches, the column is stale and must
        // not execute the old path from a new location. Cancel only the transit: do not choose a
        // new destination, do not relocate the brigade, and do not touch independent pending
        // orders. Missing/malformed legacy paths are equally unverifiable and are cancelled
        // rather than allowed to teleport on arrival.
        const currentLocation = (f as { location_osid?: string }).location_osid;
        const recordedDestination = ms.destination_sids?.[0];
        const recordedPath = ms.path;
        const validRecordedTransit = typeof currentLocation === 'string'
            && ms.destination_sids?.length === 1
            && Array.isArray(recordedPath)
            && recordedPath.length >= 2
            && recordedPath.every((node) => typeof node === 'string')
            && recordedPath[0] === currentLocation
            && recordedPath[recordedPath.length - 1] === recordedDestination;
        if (!validRecordedTransit) {
            delete movementState[formationId];
            continue;
        }

        // Revalidate the accepted route's current physical legality before any countdown or
        // arrival. This is not a reroute: if the graph edge or any source/intermediate control
        // changed since acceptance, stop the column at its actual location and leave independent
        // pending orders and other journeys untouched. A hostile terminal remains allowed so the
        // existing predecessor fallback can run only after this full prefix check succeeds.
        if (!recordedTransitRouteIsValid(state, f, recordedPath, reverseMap, adjacency)) {
            delete movementState[formationId];
            continue;
        }

        const remaining = (ms.turns_remaining ?? 1) - 1;

        if (remaining <= 0) {
            // Arrived at destination — only complete move if destination is still friendly
            const dest = ms.destination_sids?.[0];
            const factionId = f.faction;
            const destController = dest ? getPoliticalControllerOSID(state, dest, reverseMap) : null;
            if (dest && (isFriendlyFaction(destController, factionId, state) || destController === null)) {
                (f as { location_osid?: string }).location_osid = dest;
                (f as { entrenchment_turns?: number }).entrenchment_turns = 0;
                report.column_arrivals += 1;
            } else if (dest && ms.path && ms.path.length >= 2) {
                // Destination flipped to enemy: stop at previous step on path (friendly when we left)
                const prevStep = ms.path[ms.path.length - 2];
                (f as { location_osid?: string }).location_osid = prevStep;
                (f as { entrenchment_turns?: number }).entrenchment_turns = 0;
                report.column_arrivals += 1;
            }
            delete movementState[formationId];
        } else {
            movementState[formationId] = { ...ms, turns_remaining: remaining };
            report.column_advances += 1;
        }
    }

    // Pass 2: Process new column march orders
    const orderIds = Object.keys(movementOrders).sort(strictCompare) as FormationId[];
    for (const formationId of orderIds) {
        const order = movementOrders[formationId] as BrigadeMovementOrder | undefined;
        if (!order || order.stance !== 'column') continue;

        const f = formations[formationId];
        if (!f) {
            recordRejection(
                formationId,
                'missing_formation',
                undefined,
                null,
                order.destination_sids?.[0] ?? null,
            );
            delete movementOrders[formationId];
            continue;
        }
        if (f.status !== 'active') {
            recordRejection(
                formationId,
                'inactive_formation',
                f,
                f.location_osid ?? null,
                order.destination_sids?.[0] ?? null,
            );
            delete movementOrders[formationId];
            continue;
        }
        if (f.kind !== 'brigade' && f.kind !== 'og' && f.kind !== 'operational_group' && f.kind !== 'hv_phantom') {
            recordRejection(
                formationId,
                'unsupported_kind',
                f,
                f.location_osid ?? null,
                order.destination_sids?.[0] ?? null,
            );
            delete movementOrders[formationId];
            continue;
        }

        // dig_in lockout: brigades actively fortifying cannot be ordered to move — EXCEPT when the
        // pending destination is authorized by an active, AUTHORIZED operation this brigade
        // participates in (its staging or an approach OSID). Such an order is the operation's own
        // commitment and must not be vetoed by a stale defensive posture; the posture is released
        // further below, and only once the order is actually accepted for transit. An emergent,
        // never-authorized operation leaves a dug-in brigade exactly where it was.
        // Package P2 step 1 (Codex review on #774): an empty-sector relief march toward its
        // ordered sector is the corps commander's explicit commitment, on the same footing.
        const digInAuthorizedForOperation = f.posture === 'dig_in'
            && (isOperationAuthorizedColumnOrder(state, f, order, adjacency, reverseMap)
                || (order.destination_sids?.[0] != null
                    && isEmptySectorReliefColumnOrder(state, f, order.destination_sids[0], adjacency, reverseMap)));
        if (f.posture === 'dig_in' && !digInAuthorizedForOperation) {
            report.column_blocked += 1;
            recordRejection(
                formationId,
                'posture_dig_in',
                f,
                f.location_osid ?? null,
                order.destination_sids?.[0] ?? null,
            );
            delete movementOrders[formationId];
            continue;
        }

        const loc = (f as { location_osid?: string }).location_osid as Osid | undefined;
        if (!loc) {
            recordRejection(
                formationId,
                'missing_location',
                f,
                null,
                order.destination_sids?.[0] ?? null,
            );
            delete movementOrders[formationId];
            continue;
        }

        const destOsid = order.destination_sids?.[0] as Osid | undefined;
        if (!destOsid) {
            recordRejection(formationId, 'invalid_destination', f, loc, null);
            delete movementOrders[formationId];
            continue;
        }
        if (destOsid === loc) {
            recordRejection(formationId, 'destination_equals_location', f, loc, destOsid);
            delete movementOrders[formationId];
            continue;
        }

        // TRANSIT-NO-RESTART (§523; JOINED §526, flag default ON): an order to the destination of the live
        // column transit is consumed; the transit keeps counting down instead of restarting.
        const liveTransit = movementState[formationId];
        if (isTransitNoRestartEnabled()
            && liveTransit?.stance === 'column'
            && liveTransit.status === 'in_transit'
            && liveTransit.destination_sids?.[0] === destOsid) {
            delete movementOrders[formationId];
            continue;
        }

        // ROUTINE SCOPE REVALIDATION (movement authority, owner packet 2026-09-17/18). At the
        // transition from pending order to transit, a ROUTINE discretionary order must still
        // satisfy its formation's current assigned sub-segment scope before any
        // brigade_movement_state is written — so a prohibited routine journey never creates the
        // transit that would falsely make the brigade unavailable to operation admission
        // (`check-triggered-operations` runs later this same turn).
        //
        // `isRoutineScopeEnforcedForOrder` is the shared decision and is the ONLY thing that
        // decides applicability: `owner: 'bot_discretionary'` marks bot output rather than
        // routine output, so it exempts destinations backed by an active operation or by a
        // corps directive that names a sector. Accept/reject only — this never chooses a new
        // destination and never relocates anyone.
        if (isRoutineScopeEnforcedForOrder(state, f, order, adjacency, reverseMap)) {
            report.column_blocked += 1;
            recordRejection(formationId, 'routine_destination_out_of_scope', f, loc, destOsid);
            delete movementOrders[formationId];
            continue;
        }

        const factionId = f.faction;

        // Compute a terrain-weighted path through friendly territory. Corps sectors constrain
        // routine destinations above; they are frontage context, not physical route ownership.
        // MOVEMENT-NO-DISTANCE-EDGES (§549.3, default OFF): ON routes over real borders only.
        const pathAdjacency = isMovementNoDistanceEdgesEnabled() ? buildOsidAdjacency(movementEdges(edges)) : adjacency;
        const result = dijkstraFriendlyPath(loc, destOsid, factionId, pathAdjacency, state, reverseMap, terrainData);
        if (!result || result.path.length <= 1) {
            report.column_blocked += 1;
            recordRejection(formationId, 'no_friendly_path', f, loc, destOsid);
            delete movementOrders[formationId];
            continue;
        }

        // Calculate transit turns from path cost and column rate
        const columnRate = getOsidColumnRate(f);
        const transitTurns = Math.max(1, Math.ceil(result.totalCost / columnRate));

        // Set column transit state
        movementState[formationId] = {
            status: 'in_transit',
            stance: 'column',
            destination_sids: [destOsid],
            path: result.path,
            turns_remaining: transitTurns,
            owner: order.owner,
        };

        // The accepted operation-authorized order supersedes the stale defensive posture. Only
        // reached after the order passed the scope and pathfinding gates above, so a rejected
        // order cannot silently un-dig the brigade (mirrors the `issueEliteDeploymentOrder`
        // release, `army_reserve_system.ts`).
        if (digInAuthorizedForOperation) {
            f.posture = 'defend';
            f.dig_in_progress = 0;
        }

        // Remove consumed order
        delete movementOrders[formationId];
        report.column_starts += 1;
    }

    // Update state — clean up empty movement state
    if (Object.keys(movementState).length === 0) {
        state.military.brigade_movement_state = undefined;
    }

    return report;
}
