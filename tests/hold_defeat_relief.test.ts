/**
 * calib2 oct1995 (rulings §274.4(b), §279): opt-in flag HOLD-DEFEAT-RELIEF, Variant B (relief).
 * The rule (3 defensive defeats at a hold staging cell within 8 turns, since the hold began) and
 * the relief pass: a beaten lone hold brigade gets a same-corps relief from the nearest friendly
 * rear cell, and leaves the hold once the relief stands on staging. Off by default.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { HOLD_DEFEAT_RELIEF } from '../src/sim/combat/bot_constants.js';
import { isBeatenHoldBrigade } from '../src/sim/combat/hold_defeat_rule.js';
import { relieveBeatenHoldBrigades } from '../src/sim/combat/hold_defeat_relief.js';
import {
    _ALL_PRE_PLANNED,
    admitAuthoredPrePlannedReinforcements,
    findOutsideQueueHoldDef,
    isBeatenOnOutsideQueueHold,
} from '../src/sim/combat/pre_planned_operations.js';
import type { FactionId, FormationState, GameState } from '../src/state/game_state.js';

const S = 'op:lukavac:brijesnica_donja_2'; // Ozren Line Hold, Briješnica axis staging
const R1 = 'test:rear_1';
const R2 = 'test:rear_2';
const C = 'test:contact';
const H = 'test:hostile_1';
const H2 = 'test:hostile_2';
const HOLD = 'Ozren Line Hold (Model)';
const AXIS = 'ozren_brijesnica_hold';
const BEATEN = 'rs_2nd_krajina_infantry';

const defeat = (turn: number, osid = S, outcome = 'decisive_victory', role = 'defender') => ({
    turn, osid, role, outcome, casualties_taken: 50, casualties_inflicted: 10,
    enemy_faction: 'RBiH', territory_flipped: false, was_concentrated: false,
});

const brigade = (id: string, at: string, personnel: number, engagements: unknown[] = []): FormationState => ({
    id, name: id, faction: 'RS', kind: 'brigade', status: 'active', personnel,
    corps_id: 'vrs_1st_krajina', location_osid: at,
    brigade_history: { engagements },
} as unknown as FormationState);

function makeState(beatenTurns: number[]): GameState {
    return {
        meta: { turn: 140, phase: 'war', seed: 'test' },
        factions: [{ id: 'RS' as FactionId }, { id: 'RBiH' as FactionId }, { id: 'HRHB' as FactionId }],
        military: {
            formations: {
                [BEATEN]: brigade(BEATEN, S, 1500, beatenTurns.map((t) => defeat(t))),
                rs_a: brigade('rs_a', R1, 1200),
                rs_a2: brigade('rs_a2', R1, 900), // keeps R1 held when rs_a leaves (§281)
                rs_b: brigade('rs_b', R2, 2500),
                rs_c: brigade('rs_c', C, 3000),
            },
            corps_command: {
                vrs_1st_krajina: {
                    command_span: 5, subordinate_count: 10, og_slots: 0, active_ogs: [],
                    corps_exhaustion: 0, stance: 'balanced',
                    active_operations: [{
                        name: HOLD, phase: 'planning', is_pre_planned: true, started_turn: 107,
                        participating_brigades: [BEATEN], initial_strength: 1500,
                        axes: [{
                            axis_id: AXIS, name: 'Briješnica', assigned_brigades: [BEATEN],
                            main_brigade: BEATEN, support_brigades: [], objectives: ['op:lukavac:poljice_2'],
                            current_objective_index: 0, status: 'executing', failure_count: 0,
                            consecutive_failures_on_current: 0,
                        }],
                    }],
                },
            },
        },
        political: {
            political_controllers: { [S]: 'RS', [R1]: 'RS', [R2]: 'RS', [C]: 'RS', [H]: 'RBiH', [H2]: 'RBiH' },
        },
    } as unknown as GameState;
}

const adjacency = new Map<string, string[]>([
    [S, [R1, H]], [R1, [S, R2]], [R2, [R1, C]], [C, [R2, H2]], [H, [S]], [H2, [C]],
]);

describe('HOLD-DEFEAT-RELIEF (calib2 oct1995, rulings §279)', () => {
    it('is off by default (opt-in)', () => {
        assert.equal(HOLD_DEFEAT_RELIEF, false);
    });

    it('beaten: 3 defensive defeats at a staging cell within 8 turns, since the hold began', () => {
        const cells = new Set([S]);
        const f = (turns: number[], extra: unknown[] = []) => ({
            brigade_history: { engagements: [...turns.map((t) => defeat(t)), ...extra] },
        }) as unknown as FormationState;
        assert.equal(isBeatenHoldBrigade(f([120, 124, 127]), cells, 103, 140), true);
        assert.equal(isBeatenHoldBrigade(f([120, 124, 128]), cells, 103, 140), false, 'span 9 turns');
        assert.equal(isBeatenHoldBrigade(f([120, 124]), cells, 103, 140), false);
        // Latched: still beaten long after the window.
        assert.equal(isBeatenHoldBrigade(f([110, 111, 112]), cells, 103, 180), true);
        // The current turn is not read; nor turns before the hold began.
        assert.equal(isBeatenHoldBrigade(f([138, 139, 140]), cells, 103, 140), false);
        assert.equal(isBeatenHoldBrigade(f([98, 100, 104]), cells, 103, 140), false);
        // Other cells, attacker roles, and lost attacks by the enemy do not count.
        assert.equal(isBeatenHoldBrigade(f([120], [
            defeat(121, 'op:x:y'), defeat(122, S, 'victory', 'attacker'), defeat(123, S, 'repulsed'),
        ]), cells, 103, 140), false);
        assert.equal(isBeatenHoldBrigade(f([120], [defeat(121, S, 'victory'), defeat(122, S, 'costly_victory')]), cells, 103, 140), true);
        // No history: not beaten, and nothing is created.
        const bare = {} as FormationState;
        assert.equal(isBeatenHoldBrigade(bare, cells, 103, 140), false);
        assert.equal('brigade_history' in bare, false);
    });

    it('applies only to outside-queue holds', () => {
        const ozren = findOutsideQueueHoldDef('vrs_1st_krajina', HOLD);
        assert.ok(ozren);
        const beaten = brigade(BEATEN, S, 1500, [defeat(120), defeat(121), defeat(122)]);
        const state = { meta: { turn: 140 } } as unknown as GameState;
        assert.equal(isBeatenOnOutsideQueueHold(state, ozren, beaten), true);
        const ordinary = _ALL_PRE_PLANNED.find((def) => def.outside_authored_queue !== true);
        assert.ok(ordinary);
        assert.equal(isBeatenOnOutsideQueueHold(state, ordinary, beaten), false);
        assert.equal(findOutsideQueueHoldDef('vrs_drina', HOLD), undefined);
    });

    it('a beaten lone hold brigade gets the nearest rear relief, then leaves once the relief holds', () => {
        const state = makeState([120, 122, 125]);
        const op = state.military.corps_command!.vrs_1st_krajina!.active_operations[0]!;

        const first = relieveBeatenHoldBrigades(state, adjacency);
        // rs_a (1 hop, R1 shared with rs_a2) before rs_a2 (weaker); rs_b and rs_c stand alone.
        assert.deepEqual(first.map((r) => [r.action, r.brigade, r.other, r.from_osid, r.hops, r.left_on_donor_cell]), [
            ['relief_attached', 'rs_a', BEATEN, R1, 1, ['rs_a2']],
        ]);
        assert.deepEqual(op.participating_brigades, [BEATEN, 'rs_a']);
        assert.deepEqual(op.axes![0]!.assigned_brigades, [BEATEN, 'rs_a']);
        assert.deepEqual(op.axes![0]!.support_brigades, ['rs_a']);
        assert.equal(op.initial_strength, 2700);

        // Relief en route (not on staging yet): nothing more.
        assert.deepEqual(relieveBeatenHoldBrigades(state, adjacency), []);

        // The relief stands on staging and is not moving: the beaten brigade leaves the hold.
        state.military.formations!.rs_a!.location_osid = S;
        const second = relieveBeatenHoldBrigades(state, adjacency);
        assert.deepEqual(second.map((r) => [r.action, r.brigade, r.other]), [
            ['beaten_released', BEATEN, 'rs_a'],
        ]);
        assert.deepEqual(op.participating_brigades, ['rs_a']);
        assert.deepEqual(op.axes![0]!.assigned_brigades, ['rs_a']);
        assert.equal(op.axes![0]!.main_brigade, 'rs_a');
        assert.deepEqual(op.axes![0]!.support_brigades, []);
        assert.equal(op.initial_strength, 1200);
        assert.deepEqual(relieveBeatenHoldBrigades(state, adjacency), []);
    });

    it('a relieved brigade is not taken back onto its staging cell once its window has emptied (§279 addition)', () => {
        // Defeats t110-112; read at t156, long after the 8-turn window. The brigade has left the
        // hold and stands on the staging cell again; the late-admission step would re-admit it.
        const state = makeState([110, 111, 112]);
        state.meta.turn = 156;
        const op = state.military.corps_command!.vrs_1st_krajina!.active_operations[0]!;
        state.military.formations!.rs_a!.location_osid = S;
        op.participating_brigades = ['rs_a'];
        op.axes![0]!.assigned_brigades = ['rs_a'];
        op.axes![0]!.main_brigade = 'rs_a';
        op.initial_strength = 1200;
        const ozren = findOutsideQueueHoldDef('vrs_1st_krajina', HOLD)!;
        assert.equal(isBeatenOnOutsideQueueHold(state, ozren, state.military.formations![BEATEN]!), true);

        const admitted = admitAuthoredPrePlannedReinforcements(state);
        if (HOLD_DEFEAT_RELIEF) {
            assert.equal(admitted, 0);
            assert.deepEqual(op.participating_brigades, ['rs_a']);
        } else {
            // Flag off: today's behaviour, the authored roster brigade on staging is admitted.
            assert.equal(admitted, 1);
            assert.deepEqual(op.participating_brigades, [BEATEN, 'rs_a']);
        }
        // The relief pass never re-adds it either way.
        if (HOLD_DEFEAT_RELIEF) assert.deepEqual(relieveBeatenHoldBrigades(state, adjacency), []);
    });

    it('Variant B\' (§281): a lone brigade is refused, on a contact cell or not; a doubled cell may give one', () => {
        const state = makeState([120, 122, 125]);
        delete state.military.formations!.rs_a2;
        // rs_a (R1), rs_b (R2) and rs_c (C, a contact cell) each stand alone: no relief.
        assert.deepEqual(relieveBeatenHoldBrigades(state, adjacency), []);

        // A second brigade on the contact cell C: rs_c may leave, rs_c2 holds C.
        state.military.formations!.rs_c2 = brigade('rs_c2', C, 1000);
        const records = relieveBeatenHoldBrigades(state, adjacency);
        assert.deepEqual(records.map((r) => [r.brigade, r.from_osid, r.hops, r.left_on_donor_cell]), [
            ['rs_c', C, 3, ['rs_c2']],
        ]);
    });

    it('Variant B\' (§281): a companion that is moving or ordered away does not count', () => {
        const state = makeState([120, 122, 125]);
        (state.military as { brigade_movement_orders?: Record<string, unknown> }).brigade_movement_orders = {
            rs_a2: { destination_sids: [R2] },
        };
        // rs_a2 is ordered away, so rs_a would leave R1 empty; rs_a2 itself is moving: no relief.
        assert.deepEqual(relieveBeatenHoldBrigades(state, adjacency), []);
    });

    it('an unbeaten hold brigade is left alone; no relief without adjacency', () => {
        const spread = makeState([110, 120, 130]);
        assert.deepEqual(relieveBeatenHoldBrigades(spread, adjacency), []);
        const beaten = makeState([120, 122, 125]);
        assert.deepEqual(relieveBeatenHoldBrigades(beaten, undefined), []);
        assert.deepEqual(
            beaten.military.corps_command!.vrs_1st_krajina!.active_operations[0]!.participating_brigades,
            [BEATEN],
        );
    });
});
