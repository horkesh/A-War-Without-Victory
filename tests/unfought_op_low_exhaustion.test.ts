/**
 * UNFOUGHT-OP-LOW-EXHAUSTION (calib2 apr1994 part 27, rulings §377, §205.4 opt-in flag).
 *
 * An operation that ends with no logged attack (summed over its axes) books the probe tier of
 * completion exhaustion, 5, instead of a fought operation's 15. Off: every operation books as
 * before. The 0 exemptions (preparation-linked probes, ceasefire), probes and feints, Flag C and
 * the failed-objective booking are unchanged either way. OFF cases pass the flag explicitly; the
 * booking tests follow the shipped value.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { UNFOUGHT_OP_LOW_EXHAUSTION } from '../src/sim/combat/bot_constants.js';
import { advanceSectorOffensives } from '../src/sim/combat/sector_offensive.js';
import { operationCompletionBaseExhaustion } from '../src/sim/combat/unfought_op_low_exhaustion.js';
import type { CorpsOperation, GameState, OperationAxis } from '../src/state/game_state.js';
import { CURRENT_SCHEMA_VERSION } from '../src/state/game_state.js';

type OpShape = Pick<CorpsOperation, 'type' | 'preparation_probe_link' | 'recovery_reason'>;
const op = (type: CorpsOperation['type'], recovery_reason: CorpsOperation['recovery_reason'], link?: boolean): OpShape =>
    ({ type, recovery_reason, ...(link ? { preparation_probe_link: { parent_operation_name: 'P' } as any } : {}) });

describe('UNFOUGHT-OP-LOW-EXHAUSTION: base completion cost', () => {
    it('is off in this candidate (§205.4: default OFF until the orchestrator\'s go)', () => {
        assert.equal(UNFOUGHT_OP_LOW_EXHAUSTION, false);
    });

    it('flag on: an operation that never attacked books 5; a fought one books 15', () => {
        for (const reason of ['defender_power_too_high', 'manual_termination', 'no_logged_attempt', 'completed'] as const) {
            assert.equal(operationCompletionBaseExhaustion(op('sector_attack', reason), false, true), 5, reason);
            assert.equal(operationCompletionBaseExhaustion(op('sector_attack', reason), true, true), 15, reason);
        }
        assert.equal(operationCompletionBaseExhaustion(op('general_offensive', 'max_failures'), false, true), 5);
        assert.equal(operationCompletionBaseExhaustion(op('general_offensive', 'max_failures'), true, true), 15);
    });

    it('flag off: every operation books 15 whether or not it attacked', () => {
        assert.equal(operationCompletionBaseExhaustion(op('sector_attack', 'defender_power_too_high'), false, false), 15);
        assert.equal(operationCompletionBaseExhaustion(op('sector_attack', 'manual_termination'), true, false), 15);
    });

    it('either way: exemptions stay 0 and probes/feints stay 5', () => {
        for (const enabled of [false, true]) {
            for (const fought of [false, true]) {
                assert.equal(operationCompletionBaseExhaustion(op('sector_attack', 'ceasefire'), fought, enabled), 0);
                assert.equal(operationCompletionBaseExhaustion(op('probe', 'probe_complete', true), fought, enabled), 0);
                assert.equal(operationCompletionBaseExhaustion(op('probe', 'probe_complete'), fought, enabled), 5);
                assert.equal(operationCompletionBaseExhaustion(op('feint', 'completed'), fought, enabled), 5);
            }
        }
    });

    it('the default follows the flag', () => {
        assert.equal(
            operationCompletionBaseExhaustion(op('sector_attack', 'defender_power_too_high'), false),
            UNFOUGHT_OP_LOW_EXHAUSTION ? 5 : 15,
        );
    });
});

function axis(axisId: string, attacks: number): OperationAxis {
    return {
        axis_id: axisId,
        name: axisId,
        assigned_brigades: ['b1'],
        objectives: ['op:target:objective'],
        current_objective_index: 0,
        status: 'stalled',
        failure_count: 0,
        consecutive_failures_on_current: 0,
        momentum: 0,
        attack_attempt_count: attacks,
    } as OperationAxis;
}

/** One corps with one sector_attack in its last recovery turn (1-turn recovery reason). */
function stateWith(attacks: number, axes?: OperationAxis[], exhaustion = 20): GameState {
    return {
        schema_version: CURRENT_SCHEMA_VERSION,
        meta: { turn: 12, phase: 'war', seed: 'unfought-op-low-exhaustion' } as any,
        military: {
            formations: {
                rs_corps: {
                    id: 'rs_corps', faction: 'RS', name: 'Corps', created_turn: 1, status: 'active',
                    assignment: null, kind: 'corps', personnel: 50, cohesion: 80, hq_sid: 'S1', tags: [],
                },
                b1: {
                    id: 'b1', faction: 'RS', corps_id: 'rs_corps', name: 'b1', created_turn: 1, status: 'active',
                    assignment: null, kind: 'brigade', personnel: 1000, cohesion: 70, hq_sid: 'S1',
                    location_osid: 'op:front:approach', posture: 'hold', tags: [],
                },
            },
            corps_command: {
                rs_corps: {
                    command_span: 5, subordinate_count: 1, og_slots: 1, active_ogs: [],
                    corps_exhaustion: exhaustion, stance: 'offensive',
                    active_operations: [{
                        name: 'Refused Attack',
                        type: 'sector_attack',
                        phase: 'recovery',
                        started_turn: 8,
                        phase_started_turn: 11,
                        participating_brigades: ['b1'],
                        objectives: ['op:target:objective'],
                        current_objective_index: 0,
                        attack_attempt_count: attacks,
                        objective_capture_count: 0,
                        failure_count: 0,
                        consecutive_failures_on_current: 0,
                        recovery_reason: 'defender_power_too_high',
                        ...(axes ? { axes } : {}),
                    }],
                },
            },
        } as any,
        political: {
            political_controllers: { 'op:target:objective': 'RBiH', 'op:front:approach': 'RS' },
        } as any,
    } as unknown as GameState;
}

function bookedAfterRecovery(state: GameState): number {
    const before = state.military.corps_command!.rs_corps!.corps_exhaustion ?? 0;
    advanceSectorOffensives(state, null);
    const cmd = state.military.corps_command!.rs_corps!;
    assert.equal(cmd.active_operations?.length ?? 0, 0, 'the operation finishes');
    return (cmd.corps_exhaustion ?? 0) - before;
}

describe('UNFOUGHT-OP-LOW-EXHAUSTION: the completion booking (shipped value)', () => {
    // The same pass also applies idle decay, so each case is read against a fought operation's
    // change from the same starting exhaustion: an unfought one books 10 less when the flag is on.
    const saving = UNFOUGHT_OP_LOW_EXHAUSTION ? 10 : 0;
    const fought = () => bookedAfterRecovery(stateWith(2));

    it('a fought operation books the full cost (15 less the same-pass decay)', () => {
        const delta = fought();
        assert.ok(delta >= 13 && delta <= 15, `fought delta ${delta}`);
    });

    it('a refused operation with no attack books the unfought cost', () => {
        assert.equal(bookedAfterRecovery(stateWith(0)), fought() - saving);
    });

    it('a multi-axis operation reads its axes: attacks on any axis make it fought', () => {
        assert.equal(bookedAfterRecovery(stateWith(0, [axis('a', 0), axis('b', 3)])), fought());
        assert.equal(bookedAfterRecovery(stateWith(0, [axis('a', 0), axis('b', 0)])), fought() - saving);
    });
});
