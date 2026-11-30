/**
 * PRESTAGE-HOLD-FRONT-DIST (rulings §142.1, §143): a dated prestage hold binds FRONT
 * DISTRIBUTION, in #924's class (where DLNR was made to skip the same set).
 *
 * The measured defect: Zvezda 94's Višegrad-bridgehead roster (rs_1st_bratunac,
 * rs_1st_podrinje, rs_visegrad_brigade) stacks on its staging cell. Phase A unstacked one
 * brigade off the stack (resetting its entrenchment), the must-hold pin then ordered it to an
 * undefended Zvornik, and the next prestage pulled it back: a ~14-week ping-pong, t92-106, in
 * both modes. Distribution already skipped the corps's queued HEAD roster, but Zvezda 94 is
 * third in the Drina queue, so the hold (`getDatedPrestageHeldBrigadeIds`) did not bind it.
 *
 * Uses the real authored Zvezda 94 definition. Faction-agnostic in the engine; deterministic.
 */
import { describe, it, expect } from 'vitest';
import { distributeBrigadesToFront } from '../src/sim/combat/brigade_front_distribution.js';
import { _ALL_PRE_PLANNED, getDatedPrestageHeldBrigadeIds } from '../src/sim/combat/pre_planned_operations.js';
import { makeAdjacency } from './_helpers/adjacency.js';

const OP_NAME = 'Operation Zvezda 94';
const ZVEZDA = _ALL_PRE_PLANNED.find((def) => def.name === OP_NAME);
if (!ZVEZDA) throw new Error('missing Zvezda 94 pre-planned definition');
const CUTOFF_AXIS = ZVEZDA.axes.find((axis) => axis.axis_id === 'ustipraca_cutoff');
if (!CUTOFF_AXIS?.staging_osid) throw new Error('missing Zvezda 94 ustipraca_cutoff staging');

const CORPS = 'vrs_drina';
const STAGING = CUTOFF_AXIS.staging_osid; // op:rogatica:stara_gora
const SPREAD = 'op:rogatica:pljesevica';
const PATH = ['op:test:r1', 'op:test:r2', 'op:test:r3', 'op:test:r4'];
const MUST_HOLD = 'op:zvornik:zvornik';
const ROSTER = ['rs_1st_bratunac', 'rs_1st_podrinje', 'rs_visegrad_brigade'];
const FREE = 'rs_zz_free_drina_brigade';
const PRESTAGE_TURN = ZVEZDA.prestage_from!;
const OBJECTIVES = ZVEZDA.axes.flatMap((axis) => axis.objectives);
const REAR = 'op:test:rear';
const CELLS = [REAR, STAGING, SPREAD, ...PATH, MUST_HOLD];

// REAR - STAGING - SPREAD - r1 - r2 - r3 - r4 - MUST_HOLD (Zvornik is 6 hops from staging,
// 5 from SPREAD, 7 from REAR).
const ADJ = makeAdjacency([
    [REAR, STAGING],
    [STAGING, SPREAD],
    [SPREAD, PATH[0]!],
    [PATH[0]!, PATH[1]!],
    [PATH[1]!, PATH[2]!],
    [PATH[2]!, PATH[3]!],
    [PATH[3]!, MUST_HOLD],
]);

function brigade(location: string, overrides: Record<string, unknown> = {}): any {
    return {
        kind: 'brigade',
        status: 'active',
        faction: 'RS',
        corps_id: CORPS,
        location_osid: location,
        personnel: 1500,
        entrenchment_turns: 0,
        disrupted_turns: 0,
        ...overrides,
    };
}

function makeState(options: { turn?: number; formations?: Record<string, any> } = {}): any {
    const formations = options.formations
        ?? Object.fromEntries(ROSTER.map((id) => [id, brigade(STAGING)]));
    const controllers: Record<string, string> = {};
    for (const osid of CELLS) controllers[osid] = 'RS';
    for (const osid of OBJECTIVES) controllers[osid] = 'RBiH';
    return {
        meta: { turn: options.turn ?? PRESTAGE_TURN + 13, headless_scenario_auto_control: true },
        factions: [{ id: 'RBiH' }, { id: 'RS' }],
        // Operation Pracha River (prestage 56) stages part of the same roster on the same cell;
        // by Zvezda 94's window it has run, so it holds nothing.
        operation_history: [{ corps_id: CORPS, operation_name: 'Operation Pracha River' }],
        military: {
            formations,
            brigade_movement_orders: {},
            brigade_movement_state: {},
            // Zvezda 94 is NOT the queued head (it is third on main), so the queued-head
            // reservation does not cover its roster; only the prestage hold does.
            corps_command: { [CORPS]: { active_operations: [], queued_operations: [] } },
            must_hold_osids_by_corps: { [CORPS]: [MUST_HOLD] },
            corps_front_sectors: {
                'sector:vrs_drina:0': {
                    corps_id: CORPS,
                    faction: 'RS',
                    sector_id: 'sector:vrs_drina:0',
                    territory_osids: CELLS,
                    assigned_brigade_ids: [],
                    reserve_brigade_ids: [],
                    sub_segments: [],
                },
            },
        },
        political: { political_controllers: controllers },
    };
}

function sectorsFor(state: any): any[] {
    return [{
        corps_id: CORPS,
        faction: 'RS',
        sector_id: 'sector:vrs_drina:0',
        territory_osids: CELLS,
        sub_segments: [{
            sub_segment_id: 'sector:vrs_drina:0:0',
            friendly_osids: [STAGING, SPREAD],
            // Only brigades standing on the sub-segment's cells are its primaries; a corps
            // reserve elsewhere on the path is not.
            primary_brigade_ids: Object.keys(state.military.formations)
                .filter((id) => [STAGING, SPREAD].includes(state.military.formations[id].location_osid))
                .sort(),
        }],
    }];
}

function distribute(state: any): void {
    distributeBrigadesToFront(state, sectorsFor(state), ADJ);
}

describe('PRESTAGE-HOLD-FRONT-DIST (§143): a dated prestage hold binds front distribution', () => {
    it('precondition: the stacked roster is held by the Zvezda 94 prestage, and is not the queued head', () => {
        const state = makeState();
        const held = getDatedPrestageHeldBrigadeIds(state);
        for (const id of ROSTER) expect(held.has(id)).toBe(true);
    });

    it('a held roster stack is neither unstacked by Phase A nor pinned to an undefended must-hold', () => {
        const state = makeState();
        distribute(state);
        for (const id of ROSTER) {
            expect(state.military.formations[id].location_osid).toBe(STAGING);
            expect(state.military.brigade_movement_orders[id]).toBeUndefined();
        }
    });

    it('no ping-pong: over 14 distribution turns (both callsites) the held roster never leaves staging', () => {
        const state = makeState();
        for (let week = 0; week < 14; week++) {
            state.meta.turn = PRESTAGE_TURN + 13 + week;
            distribute(state); // distribute-brigades-to-front
            distribute(state); // final-distribute-brigades-to-front
            for (const id of ROSTER) {
                expect(state.military.formations[id].location_osid).toBe(STAGING);
                expect(state.military.brigade_movement_orders[id]).toBeUndefined();
            }
            for (const id of ROSTER) state.military.formations[id].entrenchment_turns += 1;
        }
    });

    it('Zvornik is still garrisoned: the pin takes the next eligible same-corps brigade that is not held', () => {
        // The free reserve stands BEHIND staging (7 hops), farther than a roster brigade
        // unstacked to SPREAD (5 hops), so on main the pin took the roster brigade.
        const formations: Record<string, any> = Object.fromEntries(ROSTER.map((id) => [id, brigade(STAGING)]));
        formations[FREE] = brigade(REAR, { personnel: 800 });
        const state = makeState({ formations });
        distribute(state);
        for (const id of ROSTER) expect(state.military.brigade_movement_orders[id]).toBeUndefined();
        expect(state.military.brigade_movement_orders[FREE]?.destination_sids).toEqual([MUST_HOLD]);
    });

    it('a held brigade does not make an unheld stack-mate surplus (it is leaving, not a stayer)', () => {
        const formations: Record<string, any> = {
            rs_1st_bratunac: brigade(STAGING, { entrenchment_turns: 4 }),
            rs_visegrad_brigade: brigade(STAGING, { entrenchment_turns: 4 }),
            [FREE]: brigade(STAGING, { entrenchment_turns: 2 }),
        };
        const state = makeState({ formations });
        state.military.must_hold_osids_by_corps = {};
        distribute(state);
        expect(state.military.formations[FREE].location_osid).toBe(STAGING);
        expect(state.military.formations.rs_1st_bratunac.location_osid).toBe(STAGING);
        expect(state.military.formations.rs_visegrad_brigade.location_osid).toBe(STAGING);
    });

    it('gate closed (before prestage_from): the same stack still unstacks and the pin still fires', () => {
        const state = makeState({ turn: PRESTAGE_TURN - 1 });
        expect(getDatedPrestageHeldBrigadeIds(state).size).toBe(0);
        distribute(state);
        const moved = ROSTER.filter((id) => state.military.formations[id].location_osid !== STAGING);
        const pinned = ROSTER.filter((id) => state.military.brigade_movement_orders[id]?.destination_sids?.[0] === MUST_HOLD);
        expect(moved.length).toBeGreaterThan(0);
        expect(pinned.length).toBe(1);
    });

    it('released when the operation goes moot (all objectives owned): distribution may move the roster again', () => {
        const state = makeState();
        for (const osid of OBJECTIVES) state.political.political_controllers[osid] = 'RS';
        expect(getDatedPrestageHeldBrigadeIds(state).size).toBe(0);
        distribute(state);
        const pinned = ROSTER.filter((id) => state.military.brigade_movement_orders[id]?.destination_sids?.[0] === MUST_HOLD);
        expect(pinned.length).toBe(1);
    });
});
