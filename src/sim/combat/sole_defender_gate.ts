/**
 * sole_defender_gate.ts — SOLE-DEFENDER-STRIP (rulings §73, §78.3).
 *
 * One geometric question, shared by the operation roster draw and the post-operation return: is
 * a brigade the LAST of its faction standing on an own cell that touches hostile ground?
 * A corps commander does not take the last rifle off such a cell to feed an offensive, and he
 * re-mans the line when the offensive ends.
 *
 * The phased-axis handoff (applyGateHandoff) carries no refusal: under the soft rule a sole defender
 * is admitted whenever its axis would otherwise field nobody, and a handoff destination axis has no
 * other brigade. Refusing it would delay that axis, which consult 9 forbids. The authored handoff
 * brigade is likewise never deferred at the draw (operation_opportunities.ts).
 *
 * The post-operation return (§80, §82) applies only to the sole defenders the draw let go: the
 * spawn records each one's cell in the optional `CorpsOperation.drawn_sole_defender_cells`, and
 * the op end reads it once. No other brigade is moved by this row.
 *
 * Geometry only: no names, no tags; the one GameState field is that op-scoped record. Enemy contact is tactical adjacency
 * (static adjacency plus `war_front_edges_osid`) to a cell whose controller the faction may fight
 * (`isOperationObjectiveHostile`, which respects the RBiH-HRHB alliance). `contact_cells.ts` is
 * deliberately not used: it is engagement history, not adjacency.
 *
 * Determinism: sorted iteration and strictCompare tie-breaks only.
 */

import type { BrigadeMovementOrder, FactionId, FormationId, GameState } from '../../state/game_state.js';
import { createColumnMovementOrder } from './brigade_movement_order_helpers.js';
import { getPoliticalControllerOSID } from '../../state/settlement_control.js';
import { strictCompare } from '../../state/validateGameState.js';
import { isOperationalLineFormationKind } from '../../state/formation_constants.js';
import { isOperationObjectiveHostile } from './operation_objective_hostility.js';
import { getTacticalAdjacentOsids } from './tactical_adjacency.js';
import type { Osid } from './osid_adjacency.js';

const EMPTY_ADJACENCY: Map<Osid, Osid[]> = new Map();

/** An own-controlled cell with at least one tactically adjacent cell the faction may fight. */
export function isEnemyAdjacentOwnCell(
    state: GameState,
    faction: FactionId,
    cell: string,
    adjacency?: Map<Osid, Osid[]> | null,
): boolean {
    if (getPoliticalControllerOSID(state, cell, undefined) !== faction) return false;
    for (const neighbour of getTacticalAdjacentOsids(state, cell as Osid, adjacency ?? EMPTY_ADJACENCY)) {
        const controller = getPoliticalControllerOSID(state, neighbour, undefined);
        if (controller !== null && isOperationObjectiveHostile(state, faction, controller)) return true;
    }
    return false;
}

/**
 * Same-faction active line formations that will still be standing on `cell`: deployed (not in
 * column transit) and holding no movement order that takes them away. `exclude` removes the
 * candidate itself and any brigade already drawn from the cell in the same selection.
 */
export function countStayingDefenders(
    state: GameState,
    faction: FactionId,
    cell: string,
    exclude: ReadonlySet<FormationId>,
): number {
    return stayingLineFormationsOnCell(state, faction, cell, exclude).length;
}

/** The formations `countStayingDefenders` counts, in sorted id order. */
export function stayingLineFormationsOnCell(
    state: GameState,
    faction: FactionId,
    cell: string,
    exclude: ReadonlySet<FormationId>,
): FormationId[] {
    const formations = state.military.formations ?? {};
    const movementState = state.military.brigade_movement_state ?? {};
    const movementOrders = state.military.brigade_movement_orders ?? {};
    const staying: FormationId[] = [];
    for (const id of Object.keys(formations).sort(strictCompare)) {
        const formation = formations[id]!;
        if (formation.faction !== faction || formation.status !== 'active') continue;
        if (!isOperationalLineFormationKind(formation.kind ?? 'brigade')) continue;
        if (formation.location_osid !== cell) continue;
        if (exclude.has(id as FormationId)) continue;
        const status = movementState[id]?.status;
        if (status !== undefined && status !== 'deployed') continue;
        if (movementOrders[id as FormationId]) continue;
        staying.push(id as FormationId);
    }
    return staying;
}

/**
 * ANCHOR-GARRISON (Fable consult 21; rulings §161): true when `brigadeId` is the strongest line
 * formation of its own CORPS still standing on its cell (brigades already drawn in this selection
 * have left): personnel descending, then id. The draw defers such a brigade when the cell is one of
 * the operation's own pocket-survival cells. A brigade not itself standing there is never it.
 */
export function isStrongestStayingCorpsFormation(
    state: GameState,
    brigadeId: FormationId,
    alreadyDrawn: ReadonlySet<FormationId>,
): boolean {
    const formations = state.military.formations ?? {};
    const formation = formations[brigadeId];
    if (!formation?.faction || !formation.location_osid) return false;
    const corps = formation.corps_id ?? null;
    const ranked = stayingLineFormationsOnCell(state, formation.faction, formation.location_osid, alreadyDrawn)
        .filter((id) => (formations[id]?.corps_id ?? null) === corps)
        .sort((a, b) => ((formations[b]?.personnel ?? 0) - (formations[a]?.personnel ?? 0)) || strictCompare(a, b));
    return ranked.includes(brigadeId) && ranked[0] === brigadeId;
}

/**
 * True when `brigadeId` stands on an own enemy-adjacent cell and no other same-faction defender
 * (outside `alreadyDrawn`) would remain there if it left. A brigade with no location, or one in
 * transit, is never a sole defender here.
 */
export function isSoleDefenderOfFrontCell(
    state: GameState,
    brigadeId: FormationId,
    alreadyDrawn: ReadonlySet<FormationId>,
    adjacency?: Map<Osid, Osid[]> | null,
): boolean {
    const formation = state.military.formations?.[brigadeId];
    if (!formation?.faction || !formation.location_osid) return false;
    const status = state.military.brigade_movement_state?.[brigadeId]?.status;
    if (status !== undefined && status !== 'deployed') return false;
    const cell = formation.location_osid;
    if (!isEnemyAdjacentOwnCell(state, formation.faction, cell, adjacency)) return false;
    const exclude = new Set<FormationId>(alreadyDrawn);
    exclude.add(brigadeId);
    return countStayingDefenders(state, formation.faction, cell, exclude) === 0;
}

/**
 * The cell is where the axis wants the brigade anyway: the axis staging cell, or a cell tactically
 * adjacent to one of the axis objectives (the brigade attacks from where it stands, so the draw
 * does not empty it).
 */
export function isAxisStagingOrApproachCell(
    state: GameState,
    cell: string,
    stagingOsid: string | null | undefined,
    objectives: readonly string[],
    adjacency?: Map<Osid, Osid[]> | null,
): boolean {
    if (stagingOsid && cell === stagingOsid) return true;
    if (objectives.length === 0) return false;
    const objectiveSet = new Set(objectives);
    return getTacticalAdjacentOsids(state, cell as Osid, adjacency ?? EMPTY_ADJACENCY)
        .some((neighbour) => objectiveSet.has(neighbour));
}

/**
 * Post-operation return target: the nearest own enemy-adjacent cell of the brigade's corps sector
 * front that no own brigade stands on (and that no earlier return this pass claimed). Breadth-first
 * over own-controlled ground from `from`; ties by hop distance, then strictCompare.
 */
export function findNearestVacantSectorFrontCell(
    state: GameState,
    faction: FactionId,
    corpsId: string,
    from: string,
    adjacency: Map<Osid, Osid[]> | null | undefined,
    claimed: ReadonlySet<string>,
): string | null {
    const candidates = new Set<string>();
    const sectors = state.military.corps_front_sectors ?? {};
    for (const sectorId of Object.keys(sectors).sort(strictCompare)) {
        const sector = sectors[sectorId]!;
        if (sector.corps_id !== corpsId) continue;
        for (const sub of sector.sub_segments ?? []) {
            for (const osid of sub.friendly_osids) candidates.add(osid);
        }
    }
    if (candidates.size === 0) return null;
    const isVacantFrontCell = (cell: string): boolean => candidates.has(cell)
        && cell !== from
        && isVacantEnemyAdjacentOwnCell(state, faction, cell, adjacency, claimed);

    const adj = adjacency ?? EMPTY_ADJACENCY;
    const visited = new Set<string>([from]);
    let frontier: string[] = [from];
    while (frontier.length > 0) {
        const next: string[] = [];
        for (const cell of frontier) {
            for (const neighbour of getTacticalAdjacentOsids(state, cell as Osid, adj)) {
                if (visited.has(neighbour)) continue;
                visited.add(neighbour);
                if (getPoliticalControllerOSID(state, neighbour, undefined) !== faction) continue;
                next.push(neighbour);
            }
        }
        next.sort(strictCompare);
        const hit = next.find(isVacantFrontCell);
        if (hit) return hit;
        frontier = next;
    }
    return null;
}

/**
 * An own enemy-adjacent cell that no own brigade stands on or is ordered to, and that no earlier
 * return this pass claimed. The §82 return target test, for the recorded cell and the fallback.
 */
export function isVacantEnemyAdjacentOwnCell(
    state: GameState,
    faction: FactionId,
    cell: string,
    adjacency: Map<Osid, Osid[]> | null | undefined,
    claimed: ReadonlySet<string>,
): boolean {
    return !claimed.has(cell)
        && isEnemyAdjacentOwnCell(state, faction, cell, adjacency)
        && countStayingDefendersOrArriving(state, faction, cell) === 0;
}

/** Own brigades on the cell (any movement status) plus own brigades ordered to it. */
function countStayingDefendersOrArriving(state: GameState, faction: FactionId, cell: string): number {
    const formations = state.military.formations ?? {};
    const movementOrders = state.military.brigade_movement_orders ?? {};
    let count = 0;
    for (const id of Object.keys(formations).sort(strictCompare)) {
        const formation = formations[id]!;
        if (formation.faction !== faction || formation.status !== 'active') continue;
        if (!isOperationalLineFormationKind(formation.kind ?? 'brigade')) continue;
        const order = movementOrders[id as FormationId];
        const destination = order?.destination_sids?.[order.destination_sids.length - 1];
        if (formation.location_osid === cell || destination === cell) count += 1;
    }
    return count;
}

/**
 * The §82 return order (sector_offensive.ts `issuePostOperationReturnMarches`). One constructor so
 * the return path and its tests build the same order.
 */
export function createSoleDefenderReturnOrder(destination: string): BrigadeMovementOrder {
    return { ...createColumnMovementOrder(destination), owner: 'sole_defender_return' };
}
