import { afterEach, describe, expect, it } from 'vitest';

import type { EdgeRecord } from '../src/map/settlements.js';
import type { TerrainScalars, TerrainScalarsData } from '../src/map/terrain_scalars.js';
import type { OperationalToCanonicalReverseMap } from '../src/data/operational_data.js';
import type { FactionId, FormationState, GameState } from '../src/state/game_state.js';
import { processOsidColumnMovement } from '../src/sim/combat/osid_column_movement.js';
import { shortestPathThroughFriendly } from '../src/sim/combat/brigade_movement.js';
import {
    isDistanceOnlyEdge,
    isMovementNoDistanceEdgesEnabled,
    movementEdges,
    setMovementNoDistanceEdgesOverride,
} from '../src/sim/combat/movement_no_distance_edges.js';

// MOVEMENT-NO-DISTANCE-EDGES (§549.3): the Vitezovi t26 shape. Home H - B - C are friendly; the
// pocket K touches only the enemy cell X by a real border, and C reaches K only by a distance
// contact (no shared segment, ~8 km apart: cukle_2–donji_koricani).
const CELLS = ['H', 'B', 'C', 'X', 'K', 'T'];
const shared = (a: string, b: string): EdgeRecord => ({ a, b, min_dist: 0, shared_segments: 3 });
const EDGES: EdgeRecord[] = [
    shared('H', 'B'),
    shared('B', 'C'),
    shared('C', 'X'),
    shared('X', 'K'),
    { a: 'C', b: 'K', min_dist: 0.0787, shared_segments: 0 }, // distance-only
    { a: 'B', b: 'T', min_dist: 0, shared_segments: 0 }, // corner touch: stays
];
const FLAT: TerrainScalars = {
    road_access_index: 0.5,
    river_crossing_penalty: 0,
    elevation_mean_m: 200,
    elevation_stddev_m: 10,
    slope_index: 0.1,
    terrain_friction_index: 0.1,
};
const TERRAIN: TerrainScalarsData = { by_sid: Object.fromEntries(CELLS.map((c) => [c, FLAT])) };
const REVERSE: OperationalToCanonicalReverseMap = new Map(CELLS.map((c) => [c, [c]]));

function makeState(destination: string): GameState {
    const brigade = {
        id: 'hrhb_b',
        faction: 'HRHB' as FactionId,
        kind: 'brigade',
        status: 'active',
        location_osid: 'H',
        hq_sid: 'H',
    } as FormationState;
    return {
        meta: { turn: 26, phase: 'war', schema_version: 1, scenario_id: 'test' } as any,
        factions: [{ id: 'HRHB' as FactionId }, { id: 'RS' as FactionId }] as GameState['factions'],
        military: {
            formations: { hrhb_b: brigade },
            front_pressure: {},
            militia_pools: {},
            brigade_movement_state: {},
            brigade_movement_orders: {
                hrhb_b: { destination_sids: [destination], stance: 'column', owner: 'bot_discretionary' },
            },
        } as any,
        political: {
            political_controllers: { H: 'HRHB', B: 'HRHB', C: 'HRHB', X: 'RS', K: 'HRHB', T: 'HRHB' },
        } as any,
    } as GameState;
}

describe('MOVEMENT-NO-DISTANCE-EDGES', () => {
    afterEach(() => setMovementNoDistanceEdgesOverride(null));

    it('is default ON (env unset; §551 flip)', () => {
        const prev = process.env.AWWV_MOVEMENT_NO_DISTANCE_EDGES;
        delete process.env.AWWV_MOVEMENT_NO_DISTANCE_EDGES;
        try {
            expect(isMovementNoDistanceEdgesEnabled()).toBe(true);
            process.env.AWWV_MOVEMENT_NO_DISTANCE_EDGES = '0';
            expect(isMovementNoDistanceEdgesEnabled()).toBe(false);
            process.env.AWWV_MOVEMENT_NO_DISTANCE_EDGES = 'off';
            expect(isMovementNoDistanceEdgesEnabled()).toBe(false);
            process.env.AWWV_MOVEMENT_NO_DISTANCE_EDGES = '1';
            expect(isMovementNoDistanceEdgesEnabled()).toBe(true);
        } finally {
            if (prev === undefined) delete process.env.AWWV_MOVEMENT_NO_DISTANCE_EDGES;
            else process.env.AWWV_MOVEMENT_NO_DISTANCE_EDGES = prev;
        }
    });

    it('classifies only distance-only edges', () => {
        expect(EDGES.map(isDistanceOnlyEdge)).toEqual([false, false, false, false, true, false]);
        expect(isDistanceOnlyEdge({ a: 'P', b: 'Q', min_dist: 0.03, shared_segments: 2 })).toBe(false);
        expect(isDistanceOnlyEdge({ a: 'P', b: 'Q' })).toBe(false);
        // §551.2: slivers (<= 0.001°) are corner contacts and stay.
        expect(isDistanceOnlyEdge({ a: 'P', b: 'Q', min_dist: 0.00085, shared_segments: 0 })).toBe(false);
        expect(isDistanceOnlyEdge({ a: 'P', b: 'Q', min_dist: 0.0039, shared_segments: 0 })).toBe(true);
        // §553: the §551.2 stopgap pairs are no longer special-cased. The graph now measures them at
        // min_dist 0 (exact segment distance), so they stay as corner contacts; see
        // contact_graph_min_dist_segment_distance.test.ts. A real gap is a gap, whatever the pair.
        expect(
            isDistanceOnlyEdge({ a: 'op:gorazde:ustipraca_2', b: 'op:gorazde:kolovarice', min_dist: 0, shared_segments: 0 }),
        ).toBe(false);
        expect(
            isDistanceOnlyEdge({ a: 'op:travnik:cukle_2', b: 'op:skender_vakuf:donji_koricani', min_dist: 0.0787, shared_segments: 0 }),
        ).toBe(true);
    });

    it('OFF: movementEdges is the same array; ON: a stable copy without the distance edge', () => {
        setMovementNoDistanceEdgesOverride(false);
        expect(movementEdges(EDGES)).toBe(EDGES);
        setMovementNoDistanceEdgesOverride(true);
        const on = movementEdges(EDGES);
        expect(on).toHaveLength(EDGES.length - 1);
        expect(movementEdges(EDGES)).toBe(on);
    });

    it('OFF: the column jumps the gap into the pocket (pre-fix); ON: it is blocked', () => {
        setMovementNoDistanceEdgesOverride(false);
        const off = makeState('K');
        const offReport = processOsidColumnMovement(off, EDGES, REVERSE, TERRAIN);
        expect(offReport.column_starts).toBe(1);
        expect(off.military.brigade_movement_state?.hrhb_b?.path).toEqual(['H', 'B', 'C', 'K']);

        setMovementNoDistanceEdgesOverride(true);
        const on = makeState('K');
        const onReport = processOsidColumnMovement(on, EDGES, REVERSE, TERRAIN);
        expect(onReport.column_starts).toBe(0);
        expect(onReport.column_blocked).toBe(1);
        expect(on.military.brigade_movement_state?.hrhb_b).toBeUndefined();
        expect(on.military.formations?.hrhb_b?.location_osid).toBe('H');
    });

    it('ON: corner touches and shared borders still route', () => {
        setMovementNoDistanceEdgesOverride(true);
        const state = makeState('T');
        const report = processOsidColumnMovement(state, EDGES, REVERSE, TERRAIN);
        expect(report.column_starts).toBe(1);
        expect(state.military.brigade_movement_state?.hrhb_b?.path).toEqual(['H', 'B', 'T']);
    });

    it('shortestPathThroughFriendly: OFF crosses the gap, ON returns null', () => {
        setMovementNoDistanceEdgesOverride(false);
        expect(shortestPathThroughFriendly(makeState('K'), EDGES, 'H', ['K'], 'HRHB' as FactionId)).toEqual(['H', 'B', 'C', 'K']);
        setMovementNoDistanceEdgesOverride(true);
        expect(shortestPathThroughFriendly(makeState('K'), EDGES, 'H', ['K'], 'HRHB' as FactionId)).toBeNull();
        expect(shortestPathThroughFriendly(makeState('T'), EDGES, 'H', ['T'], 'HRHB' as FactionId)).toEqual(['H', 'B', 'T']);
    });
});
