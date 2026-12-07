/**
 * coverage_donor_sole_defender_guard.ts — COVERAGE-DONOR-SOLE-DEFENDER-GUARD (calib2 oct1995 part 8,
 * §205.4 opt-in flag, approved to build by ruling §325).
 *
 * The coverage passes in `ensureMinimumSectorCoverage` (brigade_assignment.ts) move donor brigades
 * onto vacant front cells of under-covered task groups. Their donor filters refuse a brigade on a
 * contact cell (defence fix D3, an 8-turn defended-contact window), but nothing stops them from
 * taking the LAST brigade off a quiet front cell that still touches the enemy. Measured defect
 * (§322/§325): rs_kalinovik_brigade, the only brigade on enemy-adjacent golubici_2, was moved three
 * hops in one turn once its contact window lapsed (t179; also t165). This is the SOLE-DEFENDER-STRIP
 * class (§73-§82) on a path that guard never covered.
 *
 * With the flag on, each of the four coverage donor filters also refuses a donor that is the sole
 * same-faction defender of an own front cell. No return or backfill logic.
 *
 * The question is the one `isSoleDefenderOfFrontCell` (sole_defender_gate.ts) answers, asked of the
 * solve's working formations (which earlier moves in the same call have already relocated) and its
 * narrow read state, which carries no alliance state:
 *  - "Front cell" = an endpoint, on the brigade's own side, of a `war_front_edges_osid` row. Those
 *    rows are the war front of the turn: hostile pairs only (an allied RBiH-HRHB pair is excluded),
 *    segment-sharing contacts only (no point-only or distance contacts).
 *  - "Staying defender" = an active line formation of the same faction located on the cell, deployed
 *    (or with no movement state) and holding no movement order, as in `stayingLineFormationsOnCell`.
 *
 * Geometry only: no names, no tags, no new state. The answer is a boolean of unordered counts, so it
 * does not depend on iteration order.
 */

import type { FormationId } from '../../state/game_state.js';
import { isOperationalLineFormationKind } from '../../state/formation_constants.js';
import type {
    SectorTopologyNarrowBrigadeMovementOrder,
    SectorTopologyNarrowBrigadeMovementState,
    SectorTopologyNarrowFrontEdgeRow,
} from './sector_topology_narrow_reads.js';
import type { SectorTopologyWorkingFormation } from './sector_topology_narrow_formation.js';

/**
 * Guard modes (§325 built 'all'; §327 ruled 'all' OFF and asked for 'two_hop'):
 *  - 'off': behaviour unchanged.
 *  - 'all': every coverage donor filter refuses a sole front defender.
 *  - 'two_hop': a sole front defender may still make a coverage move, unless the destination is two or
 *    more hops (pass adjacency) from the cell it held when the turn's solve began. A brigade one hop
 *    away still lends reactive defence to the cell it left (§315 record); two one-hop moves in one
 *    turn count as two hops.
 */
export type CoverageDonorSoleDefenderGuardMode = 'off' | 'all' | 'two_hop';

/**
 * Turn-start locations for 'two_hop'. The coverage pass is reached from several entry points per
 * turn and moves live (or working) formations in place, and no state field records where a brigade
 * stood when the turn's solve began. So the first coverage call of a turn captures every formation's
 * location, keyed by the formations record and the turn; a later turn (or a new record, e.g. after a
 * load) recaptures. Never persisted, never read across turns; a pure function of the state at the
 * first coverage call of the turn, so it is deterministic and resume-safe.
 */
const solveOriginCache = new WeakMap<object, { turn: number; origin: Map<string, string> }>();

export function getSolveOriginLocations(
    formations: Readonly<Record<FormationId, SectorTopologyWorkingFormation>>,
    turn: number | undefined,
): Map<string, string> {
    const capture = (): Map<string, string> => {
        const origin = new Map<string, string>();
        for (const id of Object.keys(formations)) {
            const location = formations[id as FormationId]?.location_osid;
            if (location) origin.set(id, location);
        }
        return origin;
    };
    if (typeof turn !== 'number') return capture();
    const cached = solveOriginCache.get(formations);
    if (cached && cached.turn === turn) return cached.origin;
    const origin = capture();
    solveOriginCache.set(formations, { turn, origin });
    return origin;
}

/** True when `target` is two or more hops from `origin` over `adjacency` (not the cell, not a neighbour). */
export function isTwoOrMoreHops(
    origin: string,
    target: string,
    adjacency: ReadonlyMap<string, readonly string[]>,
): boolean {
    if (origin === target) return false;
    return !(adjacency.get(origin) ?? []).includes(target);
}

/** Own front cells per faction: each war front edge's endpoint on that side. */
export function buildWarFrontCellsByFaction(
    edges: readonly SectorTopologyNarrowFrontEdgeRow[] | undefined,
): Map<string, Set<string>> {
    const result = new Map<string, Set<string>>();
    const add = (faction: string | null, cell: string): void => {
        if (!faction || !cell) return;
        let set = result.get(faction);
        if (!set) {
            set = new Set<string>();
            result.set(faction, set);
        }
        set.add(cell);
    };
    for (const edge of edges ?? []) {
        if (!edge.side_a || !edge.side_b || edge.side_a === edge.side_b) continue;
        add(edge.side_a, edge.a);
        add(edge.side_b, edge.b);
    }
    return result;
}

/**
 * True when `brigadeId` stands deployed on an own front cell and no other same-faction line
 * formation would still stand there if it left.
 */
export function isCoverageDonorSoleFrontDefender(
    brigadeId: FormationId,
    formations: Readonly<Record<FormationId, SectorTopologyWorkingFormation>>,
    frontCellsByFaction: ReadonlyMap<string, ReadonlySet<string>>,
    movementState: Readonly<Record<FormationId, SectorTopologyNarrowBrigadeMovementState>> | undefined,
    movementOrders: Readonly<Record<FormationId, SectorTopologyNarrowBrigadeMovementOrder>> | undefined,
): boolean {
    const formation = formations[brigadeId];
    const faction = formation?.faction;
    const cell = formation?.location_osid;
    if (!faction || !cell) return false;
    const status = movementState?.[brigadeId]?.status;
    if (status !== undefined && status !== 'deployed') return false;
    if (frontCellsByFaction.get(faction)?.has(cell) !== true) return false;
    for (const id of Object.keys(formations) as FormationId[]) {
        if (id === brigadeId) continue;
        const other = formations[id];
        if (!other || other.faction !== faction || other.status !== 'active') continue;
        if (other.location_osid !== cell) continue;
        if (!isOperationalLineFormationKind(other.kind ?? 'brigade')) continue;
        const otherStatus = movementState?.[id]?.status;
        if (otherStatus !== undefined && otherStatus !== 'deployed') continue;
        if (movementOrders?.[id]) continue;
        return false;
    }
    return true;
}
