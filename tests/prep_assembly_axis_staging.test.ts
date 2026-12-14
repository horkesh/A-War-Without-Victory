/**
 * PREP-ASSEMBLY-IGNORES-AXIS-STAGING (P1, flag AWWV_PREP_ASSEMBLY_AXIS_STAGING; built default OFF,
 * default ON since §684; '0' / 'false' / 'off' / 'no' restore OFF; the trace stays opt-in).
 *
 * `countAssembledBrigades` counts a participant on the op staging cell, the lead axis' first
 * objective, or the op's own sector. With the flag ON it also counts a participant standing on
 * the staging cell of its own axis (arrival only). Synthetic two-axis op: axis A staged at the op
 * staging cell (sector A, the op's sector), axis B staged in sector B.
 */

import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'vitest';

import { countAssembledBrigades } from '../src/sim/combat/operation_preparation.js';
import {
    isPrepAssemblyAxisStagingEnabled,
    isPrepAssemblyAxisStagingTraceEnabled,
    parsePrepAssemblyAxisStagingEnv,
    setPrepAssemblyAxisStagingOverride,
} from '../src/sim/combat/prep_assembly_axis_staging.js';
import type { CorpsOperation, FactionId, FormationId, GameState } from '../src/state/game_state.js';

const ENV = 'AWWV_PREP_ASSEMBLY_AXIS_STAGING';
const TRACE_ENV = 'AWWV_PREP_ASSEMBLY_AXIS_STAGING_TRACE';

const CORPS = 'synth_corps' as FormationId;
const FACTION = 'RBiH' as FactionId;
const STG_A = 'op:t:stg_a';
const STG_B = 'op:t:stg_b';
const STG_C = 'op:t:stg_c';
const APP_A = 'op:t:app_a';
const APP_B = 'op:t:app_b';
const FAR = 'op:t:far';
const OBJ_A = 'op:t:obj_a';
const OBJ_B = 'op:t:obj_b';
const OBJ_C = 'op:t:obj_c';

function buildState(
    brigadeLocations: Record<string, string>,
    movement: Record<string, unknown> = {},
): GameState {
    const formations: Record<string, unknown> = {};
    for (const [id, location] of Object.entries(brigadeLocations)) {
        formations[id] = {
            id,
            kind: 'brigade',
            status: 'active',
            location_osid: location,
            personnel: 1500,
            disrupted_turns: 0,
            faction: FACTION,
            corps_id: CORPS,
        };
    }
    return {
        meta: { turn: 100 },
        military: {
            formations,
            brigade_movement_state: movement,
            corps_front_sectors: {
                sector_a: {
                    sector_id: 'sector_a',
                    corps_id: CORPS,
                    faction: FACTION,
                    territory_osids: [STG_A, APP_A],
                    sub_segments: [{ sub_segment_id: 's_a', friendly_osids: [APP_A], enemy_osids: [OBJ_A] }],
                    assigned_brigade_ids: [],
                },
                sector_b: {
                    sector_id: 'sector_b',
                    corps_id: CORPS,
                    faction: FACTION,
                    territory_osids: [STG_B, STG_C, APP_B, FAR],
                    sub_segments: [{ sub_segment_id: 's_b', friendly_osids: [APP_B], enemy_osids: [OBJ_B] }],
                    assigned_brigade_ids: [],
                },
            },
            war_front_edges_osid: [
                { a: APP_A, b: OBJ_A },
                { a: APP_B, b: OBJ_B },
            ],
        },
        political: {
            political_controllers: {
                [STG_A]: 'RBiH',
                [STG_B]: 'RBiH',
                [STG_C]: 'RBiH',
                [APP_A]: 'RBiH',
                [APP_B]: 'RBiH',
                [FAR]: 'RBiH',
                [OBJ_A]: 'RS',
                [OBJ_B]: 'RS',
                [OBJ_C]: 'RS',
            },
        },
        operation_history: [],
    } as unknown as GameState;
}

interface AxisSpec {
    id: string;
    staging: string;
    objective: string;
    brigades: string[];
    excluded?: boolean;
}

function twoAxisOp(axes: AxisSpec[], extraParticipants: string[] = [], prePlanned = false): CorpsOperation {
    const participants = [...axes.flatMap((a) => a.brigades), ...extraParticipants];
    return {
        name: 'Synthetic Two-Axis',
        type: 'sector_attack',
        phase: 'planning',
        participating_brigades: participants,
        staging_osid: STG_A,
        sector_id: 'sector_a',
        objectives: axes.map((a) => a.objective).sort(),
        current_objective_index: 0,
        faction: FACTION,
        corps_id: CORPS,
        ...(prePlanned ? { is_pre_planned: true } : {}),
        axes: axes.map((a) => ({
            axis_id: a.id,
            name: a.id,
            objectives: [a.objective],
            current_objective_index: 0,
            assigned_brigades: a.brigades,
            staging_osid: a.staging,
            ...(a.excluded
                ? { late_phase: { phase: 'holding', handoff: { to_operation: 'next' } } }
                : {}),
        })),
    } as unknown as CorpsOperation;
}

afterEach(() => setPrepAssemblyAxisStagingOverride(null));

describe('P1 env parse', () => {
    it('only 0/false/off/no are OFF; unset, empty and anything else are ON', () => {
        assert.equal(parsePrepAssemblyAxisStagingEnv(undefined), true);
        for (const v of ['0', 'false', 'off', 'no', ' OFF ', 'No']) {
            assert.equal(parsePrepAssemblyAxisStagingEnv(v), false, v);
        }
        for (const v of ['', 'maybe', '1', 'true', 'ON', ' yes ']) {
            assert.equal(parsePrepAssemblyAxisStagingEnv(v), true, v);
        }
    });

    it('defaults ON with the env unset; the override wins over the env and null falls back', () => {
        const saved = process.env[ENV];
        try {
            delete process.env[ENV];
            assert.equal(isPrepAssemblyAxisStagingEnabled(), true);
            process.env[ENV] = 'off';
            assert.equal(isPrepAssemblyAxisStagingEnabled(), false);
            setPrepAssemblyAxisStagingOverride(true);
            assert.equal(isPrepAssemblyAxisStagingEnabled(), true);
            process.env[ENV] = '1';
            setPrepAssemblyAxisStagingOverride(false);
            assert.equal(isPrepAssemblyAxisStagingEnabled(), false);
            setPrepAssemblyAxisStagingOverride(null);
            assert.equal(isPrepAssemblyAxisStagingEnabled(), true);
        } finally {
            if (saved !== undefined) process.env[ENV] = saved;
            else delete process.env[ENV];
        }
    });

    it('the trace stays opt-in: unset, empty or an OFF value is OFF', () => {
        const saved = process.env[TRACE_ENV];
        try {
            delete process.env[TRACE_ENV];
            assert.equal(isPrepAssemblyAxisStagingTraceEnabled(), false);
            for (const v of ['', '0', 'false', 'off', 'no', 'maybe']) {
                process.env[TRACE_ENV] = v;
                assert.equal(isPrepAssemblyAxisStagingTraceEnabled(), false, v);
            }
            for (const v of ['1', 'true', 'ON', ' yes ']) {
                process.env[TRACE_ENV] = v;
                assert.equal(isPrepAssemblyAxisStagingTraceEnabled(), true, v);
            }
        } finally {
            if (saved !== undefined) process.env[TRACE_ENV] = saved;
            else delete process.env[TRACE_ENV];
        }
    });
});

describe('P1 countAssembledBrigades: own axis staging cell', () => {
    const axes: AxisSpec[] = [
        { id: 'ax_a', staging: STG_A, objective: OBJ_A, brigades: ['a1'] },
        { id: 'ax_b', staging: STG_B, objective: OBJ_B, brigades: ['b1', 'b2'] },
    ];

    it('OFF: a brigade on its own axis staging cell outside the op sector is not counted', () => {
        setPrepAssemblyAxisStagingOverride(false);
        const state = buildState({ a1: STG_A, b1: STG_B, b2: STG_B });
        assert.equal(countAssembledBrigades(state, twoAxisOp(axes), CORPS, FACTION), 1);
    });

    it('ON: brigades on their own axis staging cell are counted', () => {
        setPrepAssemblyAxisStagingOverride(true);
        const state = buildState({ a1: STG_A, b1: STG_B, b2: STG_B });
        assert.equal(countAssembledBrigades(state, twoAxisOp(axes), CORPS, FACTION), 3);
    });

    it('ON: the existing legs still count (monotone superset)', () => {
        const state = buildState({ a1: APP_A, b1: STG_A, b2: FAR });
        setPrepAssemblyAxisStagingOverride(false);
        const off = countAssembledBrigades(state, twoAxisOp(axes), CORPS, FACTION);
        setPrepAssemblyAxisStagingOverride(true);
        const on = countAssembledBrigades(state, twoAxisOp(axes), CORPS, FACTION);
        assert.equal(off, 2);
        assert.equal(on, 2);
    });

    it('ON: a brigade in transit to its axis staging cell is not counted (arrival only)', () => {
        setPrepAssemblyAxisStagingOverride(true);
        const state = buildState(
            { a1: STG_A, b1: STG_B, b2: FAR },
            { b2: { destination_osid: STG_B, status: 'moving', path: [FAR, STG_B] } },
        );
        assert.equal(countAssembledBrigades(state, twoAxisOp(axes), CORPS, FACTION), 2);
    });

    it("ON: another axis' staging cell does not count (own axis only)", () => {
        setPrepAssemblyAxisStagingOverride(true);
        const threeAxes: AxisSpec[] = [
            { id: 'ax_a', staging: STG_A, objective: OBJ_A, brigades: ['a1'] },
            { id: 'ax_b', staging: STG_B, objective: OBJ_B, brigades: ['b1'] },
            { id: 'ax_c', staging: STG_C, objective: OBJ_C, brigades: ['c1'] },
        ];
        // b1 stands on axis C's cell, c1 on axis B's cell: neither is its own.
        const state = buildState({ a1: STG_A, b1: STG_C, c1: STG_B });
        assert.equal(countAssembledBrigades(state, twoAxisOp(threeAxes), CORPS, FACTION), 1);
    });

    it('ON: a participant on no axis is not counted on an axis staging cell', () => {
        setPrepAssemblyAxisStagingOverride(true);
        const withExcluded: AxisSpec[] = [
            ...axes,
            { id: 'ax_hold', staging: STG_C, objective: OBJ_C, brigades: [], excluded: true },
        ];
        const state = buildState({ a1: STG_A, b1: FAR, b2: FAR, loose: STG_C });
        assert.equal(countAssembledBrigades(state, twoAxisOp(withExcluded, ['loose']), CORPS, FACTION), 1);
    });

    it('ON: a pre-planned op is unaffected', () => {
        const state = buildState({ a1: STG_A, b1: STG_B, b2: STG_B });
        setPrepAssemblyAxisStagingOverride(false);
        const off = countAssembledBrigades(state, twoAxisOp(axes, [], true), CORPS, FACTION);
        setPrepAssemblyAxisStagingOverride(true);
        const on = countAssembledBrigades(state, twoAxisOp(axes, [], true), CORPS, FACTION);
        assert.equal(on, off);
    });

    it('ON: an op without staging still counts every participant', () => {
        setPrepAssemblyAxisStagingOverride(true);
        const state = buildState({ a1: FAR, b1: FAR, b2: FAR });
        const op = { ...twoAxisOp(axes), staging_osid: undefined } as unknown as CorpsOperation;
        assert.equal(countAssembledBrigades(state, op, CORPS, FACTION), 3);
    });

    it('ON: an inactive brigade on its axis staging cell is not counted', () => {
        setPrepAssemblyAxisStagingOverride(true);
        const state = buildState({ a1: STG_A, b1: STG_B, b2: STG_B });
        (state.military.formations as Record<string, { status: string }>).b2.status = 'dissolved';
        assert.equal(countAssembledBrigades(state, twoAxisOp(axes), CORPS, FACTION), 2);
    });
});
