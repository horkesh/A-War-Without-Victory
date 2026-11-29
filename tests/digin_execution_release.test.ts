/**
 * DIGIN-EXECUTION-RELEASE (rulings §103, §105, §111; the Usjek case of OP-COLUMN-NEVER-STARTS).
 *
 * Ruling D step 1 stands a dug-in brigade off the front down to `defend`, but keeps `dig_in` while the
 * brigade is in ANY live operation. At Usjek (an emergent SRK sector_attack, t29-43) the 4th Sarajevo
 * took its objective while dug in and partition moved it to the reserve tier the same turn. From then
 * on its own operation, in execution, issued its column every turn and the column-movement dig_in
 * lockout deleted it every turn: the operation idled nine weeks at its objective.
 *
 * The fix keeps a stale off-front `dig_in` only while the live operation is NOT in execution. The
 * planning hold (an emergent operation still planning must leave its brigade where it is) and the
 * front-line lockout are unchanged.
 */
import { describe, expect, it } from 'vitest';

import { applyPostureCosts } from '../src/sim/combat/brigade_posture.js';
import { processOsidColumnMovement } from '../src/sim/combat/osid_column_movement.js';
import type { FactionId, FormationState, GameState } from '../src/state/game_state.js';
import type { EdgeRecord } from '../src/map/settlements.js';
import type { OperationalToCanonicalReverseMap } from '../src/data/operational_data.js';
import type { TerrainScalarsData } from '../src/map/terrain_scalars.js';

const brigade = (id: string, faction: FactionId, loc: string, extra: Partial<FormationState> = {}): FormationState => ({
    id, faction, name: id, created_turn: 0, status: 'active', assignment: null, kind: 'brigade',
    personnel: 1500, cohesion: 40, tags: [], location_osid: loc, home_osid: loc, hq_sid: 'S1',
    ...extra,
} as FormationState);

const osids = ['A', 'B', 'C', 'D'];
const edges = (): EdgeRecord[] => [
    { a: 'A', b: 'B' }, { a: 'B', b: 'C' }, { a: 'C', b: 'D' },
] as unknown as EdgeRecord[];
const reverseMap = (): OperationalToCanonicalReverseMap => new Map(osids.map((o) => [o, [o]])) as any;
// Flat terrain (as `osid_column_movement.test.ts`), so the march has a finite duration.
const flat = {
    road_access_index: 0.5, river_crossing_penalty: 0, elevation_mean_m: 200,
    elevation_stddev_m: 10, slope_index: 0.1, terrain_friction_index: 0.1,
};
const terrain = (): TerrainScalarsData => ({ by_sid: Object.fromEntries(osids.map((o) => [o, flat])) }) as any;

/**
 * The Usjek shape: `rs_4th` stands dug in at A in the RESERVE tier of its sector (reserve brigades are
 * off the front for posture), a participant of its own emergent sector_attack. Its operation's column
 * order heads for C (`bot_discretionary`, as `generate-bot-brigade-orders` issues it).
 */
const usjek = (phase: 'planning' | 'execution', onLine = false): GameState => ({
    meta: { turn: 33, phase: 'war' },
    factions: [{ id: 'RS' }, { id: 'RBiH' }],
    military: {
        formations: {
            rs_4th: brigade('rs_4th', 'RS', 'A', { corps_id: 'corps_1', posture: 'dig_in', dig_in_progress: 1 } as any),
        },
        corps_command: {
            corps_1: {
                active_operations: [{
                    name: 'Usjek', type: 'sector_attack', phase, participating_brigades: ['rs_4th'],
                }],
            },
        },
        corps_front_sectors: {
            sec: {
                sector_id: 'sec', corps_id: 'corps_1', faction: 'RS',
                sub_segments: [{ sub_segment_id: 'sec:0', friendly_osids: ['C'], enemy_osids: ['D'] }],
                assigned_brigade_ids: onLine ? ['rs_4th'] : [],
                reserve_brigade_ids: onLine ? [] : ['rs_4th'],
                territory_osids: ['A', 'B', 'C'],
            },
        },
        brigade_movement_orders: { rs_4th: { destination_sids: ['C'], stance: 'column', owner: 'bot_discretionary' } },
        brigade_posture_orders: [],
        front_pressure: {}, militia_pools: {},
    },
    political: { political_controllers: { A: 'RS', B: 'RS', C: 'RS', D: 'RBiH' } },
} as unknown as GameState);

/** The turn order that matters here: the posture pass, then column movement. */
const turn = (s: GameState) => {
    applyPostureCosts(s);
    return processOsidColumnMovement(s, edges(), reverseMap(), terrain());
};

describe('DIGIN-EXECUTION-RELEASE: a reserve-tier participant of an operation in execution is released', () => {
    it('the posture pass stands it down from the stale dig_in', () => {
        const s = usjek('execution');
        applyPostureCosts(s);
        expect(s.military.formations.rs_4th!.posture).toBe('defend');
        expect((s.military.formations.rs_4th as any).dig_in_progress).toBe(0);
    });

    it('its operation column starts and arrives (Usjek: Prača to Gornje Pale)', () => {
        const s = usjek('execution');
        const first = turn(s);
        expect(first.column_blocked).toBe(0);
        expect(first.column_starts).toBe(1);
        let arrivals = 0;
        for (let i = 0; i < 20 && s.military.formations.rs_4th!.location_osid !== 'C'; i++) {
            const r = turn(s);
            expect(r.column_blocked).toBe(0);
            arrivals += r.column_arrivals;
        }
        expect(arrivals).toBe(1);
        expect(s.military.formations.rs_4th!.location_osid).toBe('C');
    });
});

describe('DIGIN-EXECUTION-RELEASE: what does not change', () => {
    it('the planning hold: a participant of an emergent operation still planning keeps dig_in, and its column is blocked', () => {
        const s = usjek('planning');
        const r = turn(s);
        expect(s.military.formations.rs_4th!.posture).toBe('dig_in');
        expect(r.column_blocked).toBe(1);
        expect(s.military.formations.rs_4th!.location_osid).toBe('A');
    });

    it('the front-line lockout: a dug-in brigade ON the line keeps dig_in even when its operation is in execution', () => {
        const s = usjek('execution', true);
        applyPostureCosts(s);
        expect(s.military.formations.rs_4th!.posture).toBe('dig_in');
    });
});
