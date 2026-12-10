import { afterEach, describe, expect, it } from 'vitest';

import type { EdgeRecord } from '../src/map/settlements.js';
import type { TerrainScalars, TerrainScalarsData } from '../src/map/terrain_scalars.js';
import type { OperationalToCanonicalReverseMap } from '../src/data/operational_data.js';
import type { FactionId, FormationState, GameState } from '../src/state/game_state.js';
import { processOsidColumnMovement } from '../src/sim/combat/osid_column_movement.js';
import {
    isTransitNoRestartEnabled,
    setTransitNoRestartOverride,
} from '../src/sim/combat/transit_no_restart.js';

// TRANSIT-NO-RESTART (§523): an order to the live transit's destination does not restart it.
const CELLS = ['A', 'B', 'C', 'D', 'E'];
const EDGES: EdgeRecord[] = [['A', 'B'], ['B', 'C'], ['C', 'D'], ['D', 'E']]
    .map(([a, b]) => ({ a, b }) as EdgeRecord);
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

function makeState(orderDestination: string | null, turnsRemaining = 6): GameState {
    const brigade = {
        id: 'rs_guards',
        faction: 'RS' as FactionId,
        kind: 'brigade',
        status: 'active',
        location_osid: 'A',
        hq_sid: 'A',
    } as FormationState;
    return {
        meta: { turn: 80, phase: 'war', schema_version: 1, scenario_id: 'test' } as any,
        factions: [{ id: 'RS' as FactionId }, { id: 'RBiH' as FactionId }] as GameState['factions'],
        military: {
            formations: { rs_guards: brigade },
            front_pressure: {},
            militia_pools: {},
            brigade_movement_state: {
                rs_guards: {
                    status: 'in_transit',
                    stance: 'column',
                    destination_sids: ['D'],
                    path: ['A', 'B', 'C', 'D'],
                    turns_remaining: turnsRemaining,
                },
            },
            brigade_movement_orders: orderDestination
                ? { rs_guards: { destination_sids: [orderDestination], stance: 'column', owner: 'bot_discretionary' } }
                : {},
        } as any,
        political: {
            political_controllers: { A: 'RS', B: 'RS', C: 'RS', D: 'RS', E: 'RS' },
        } as any,
    } as GameState;
}

function step(state: GameState) {
    return processOsidColumnMovement(state, EDGES, REVERSE, TERRAIN);
}

describe('TRANSIT-NO-RESTART', () => {
    afterEach(() => setTransitNoRestartOverride(null));

    it('ON: the 1st Guards shape (same order re-issued every turn) counts down to arrival', () => {
        setTransitNoRestartOverride(true);
        const state = makeState(null);
        const seen: number[] = [];
        for (let turn = 0; turn < 10; turn++) {
            const ms = state.military.brigade_movement_state?.rs_guards;
            if (!ms) break;
            state.military.brigade_movement_orders = {
                rs_guards: { destination_sids: ['D'], stance: 'column', owner: 'bot_discretionary' },
            } as any;
            step(state);
            const after = state.military.brigade_movement_state?.rs_guards;
            seen.push(after?.turns_remaining ?? 0);
            expect(state.military.brigade_movement_orders?.rs_guards).toBeUndefined();
        }
        expect(seen).toEqual([5, 4, 3, 2, 1, 0]);
        expect(state.military.formations?.rs_guards?.location_osid).toBe('D');
        expect(state.military.brigade_movement_state?.rs_guards).toBeUndefined();
    });

    it('OFF: the same shape restarts every turn and never arrives (pre-fix)', () => {
        setTransitNoRestartOverride(false);
        const state = makeState(null);
        for (let turn = 0; turn < 10; turn++) {
            state.military.brigade_movement_orders = {
                rs_guards: { destination_sids: ['D'], stance: 'column', owner: 'bot_discretionary' },
            } as any;
            const report = step(state);
            expect(report.column_starts).toBe(1);
        }
        expect(state.military.formations?.rs_guards?.location_osid).toBe('A');
        expect(state.military.brigade_movement_state?.rs_guards?.status).toBe('in_transit');
    });

    it('ON: one turn with the same order keeps the transit (no restart, no new start)', () => {
        setTransitNoRestartOverride(true);
        const state = makeState('D');
        const report = step(state);
        expect(report.column_starts).toBe(0);
        expect(report.column_advances).toBe(1);
        expect(state.military.brigade_movement_state?.rs_guards).toEqual(expect.objectContaining({
            turns_remaining: 5,
            destination_sids: ['D'],
            path: ['A', 'B', 'C', 'D'],
        }));
    });

    it('an order to a different destination still replaces the transit, ON and OFF', () => {
        const results = [false, true].map((on) => {
            setTransitNoRestartOverride(on);
            const state = makeState('C');
            const report = step(state);
            return { report, ms: state.military.brigade_movement_state?.rs_guards };
        });
        expect(results[0]).toEqual(results[1]);
        expect(results[1].report.column_starts).toBe(1);
        expect(results[1].ms?.destination_sids).toEqual(['C']);
        expect(results[1].ms?.path).toEqual(['A', 'B', 'C']);
    });

    it('no live transit: a new order starts a transit, ON and OFF alike', () => {
        const results = [false, true].map((on) => {
            setTransitNoRestartOverride(on);
            const state = makeState('D');
            delete (state.military.brigade_movement_state as any).rs_guards;
            const report = step(state);
            return { report, ms: state.military.brigade_movement_state?.rs_guards };
        });
        expect(results[0]).toEqual(results[1]);
        expect(results[1].report.column_starts).toBe(1);
    });

    it('default (env unset) is ON (§526); explicit off values turn it OFF; any other value is ON', () => {
        setTransitNoRestartOverride(null);
        const prev = process.env.AWWV_TRANSIT_NO_RESTART;
        try {
            delete process.env.AWWV_TRANSIT_NO_RESTART;
            expect(isTransitNoRestartEnabled()).toBe(true);
            for (const off of ['0', 'false', 'off', 'no', ' OFF ']) {
                process.env.AWWV_TRANSIT_NO_RESTART = off;
                expect(isTransitNoRestartEnabled()).toBe(false);
            }
            for (const on of ['1', 'true', 'on', 'yes', '', 'banana']) {
                process.env.AWWV_TRANSIT_NO_RESTART = on;
                expect(isTransitNoRestartEnabled()).toBe(true);
            }
        } finally {
            if (prev === undefined) delete process.env.AWWV_TRANSIT_NO_RESTART;
            else process.env.AWWV_TRANSIT_NO_RESTART = prev;
        }
    });
});
