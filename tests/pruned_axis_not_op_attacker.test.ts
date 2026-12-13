/**
 * PRUNED-AXIS-NOT-OP-ATTACKER (calib2 apr1994 part 23, rulings §370, §205.4 opt-in flag).
 *
 * The launch re-view drops an axis whose objectives are gone but keeps its brigades in
 * `participating_brigades`. Off: the roster lookup still hands such a brigade the operation's
 * combat effects (authored execution multiplier, ×1.3 operations multiplier). On: for an
 * operation with axes, a brigade on no axis is not an operation attacker in combat, by the same
 * membership rule as `isOperationParticipant`. Commitment (`findBrigadeOperationAnywhere`) is
 * unchanged either way.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { PRUNED_AXIS_NOT_OP_ATTACKER } from '../src/sim/combat/bot_constants.js';
import { getOperationsMult } from '../src/sim/combat/combat_math.js';
import {
    findBrigadeCombatOperationAnywhere,
    findBrigadeOperationAnywhere,
    getBrigadeExecutionAttackPowerMult,
    withPrunedAxisNotOpAttacker,
} from '../src/sim/combat/corps_operation_helpers.js';
import { isOperationParticipant } from '../src/sim/combat/operation_approach_osids.js';
import type {
    CorpsCommandState,
    CorpsOperation,
    FormationState,
    GameState,
    OperationAxis,
} from '../src/state/game_state.js';

const LIVE = 'rs_live_axis_brigade';
const PRUNED = 'rs_pruned_axis_brigade';
const FLAT = 'rs_flat_op_brigade';

function axis(axisId: string, brigades: string[]): OperationAxis {
    return {
        axis_id: axisId,
        name: axisId,
        assigned_brigades: [...brigades],
        objectives: ['op:test:objective'],
        current_objective_index: 0,
        status: 'executing',
        failure_count: 0,
        consecutive_failures_on_current: 0,
        momentum: 0,
    } as OperationAxis;
}

function op(name: string, participating: string[], axes?: OperationAxis[], phase: CorpsOperation['phase'] = 'execution'): CorpsOperation {
    return {
        name,
        type: 'sector_attack',
        phase,
        started_turn: 69,
        phase_started_turn: 73,
        participating_brigades: [...participating],
        objectives: ['op:test:objective'],
        current_objective_index: 0,
        planning_duration: 4,
        supply_readiness: 1,
        momentum: 0,
        failure_count: 0,
        consecutive_failures_on_current: 0,
        staging_osid: 'op:test:staging',
        execution_attack_power_mult: 3,
        ...(axes ? { axes } : {}),
    } as CorpsOperation;
}

function state(ops: CorpsOperation[]): GameState {
    const cmd = {
        command_span: 5,
        subordinate_count: 10,
        og_slots: 0,
        active_ogs: [],
        active_operations: ops,
        corps_exhaustion: 0,
        stance: 'offensive',
    } as unknown as CorpsCommandState;
    return {
        meta: { turn: 75 },
        military: { corps_command: { vrs_sarajevo_romanija: cmd } },
    } as unknown as GameState;
}

function formation(id: string): FormationState {
    return { id, faction: 'RS', corps_id: 'vrs_sarajevo_romanija' } as unknown as FormationState;
}

// Lukavac-93 shape: two brigades on the roster, the PRUNED brigade's axis dropped at launch.
const multiAxis = () => op('Operation Lukavac 93', [LIVE, PRUNED], [axis('trnovo_corridor', [LIVE])]);

describe('PRUNED_AXIS_NOT_OP_ATTACKER', () => {
    it('ships ON (§372)', () => {
        assert.equal(PRUNED_AXIS_NOT_OP_ATTACKER, true);
    });

    it('default (ON): a pruned-axis brigade carries no execution multiplier, no ×1.3 and no op match', () => {
        const s = state([multiAxis()]);
        assert.equal(getBrigadeExecutionAttackPowerMult(s, PRUNED), 1);
        assert.equal(getOperationsMult(s, formation(PRUNED)), 1.0);
        assert.equal(findBrigadeCombatOperationAnywhere(s, PRUNED), null);
    });

    it('OFF: a pruned-axis brigade keeps the leaked execution multiplier (base behaviour)', () => {
        const s = state([multiAxis()]);
        assert.equal(getBrigadeExecutionAttackPowerMult(s, PRUNED, false), 3);
        assert.equal(withPrunedAxisNotOpAttacker(false, () => getOperationsMult(s, formation(PRUNED))), 1.3);
        assert.ok(findBrigadeCombatOperationAnywhere(s, PRUNED, false));
    });

    it('ON: a pruned-axis brigade carries no execution multiplier, no ×1.3 and no op match', () => {
        const s = state([multiAxis()]);
        assert.equal(getBrigadeExecutionAttackPowerMult(s, PRUNED, true), 1);
        assert.equal(findBrigadeCombatOperationAnywhere(s, PRUNED, true), null);
        assert.equal(withPrunedAxisNotOpAttacker(true, () => getOperationsMult(s, formation(PRUNED))), 1.0);
    });

    it('ON: a brigade on a live axis keeps the multiplier and the op match', () => {
        const s = state([multiAxis()]);
        assert.equal(getBrigadeExecutionAttackPowerMult(s, LIVE, true), 3);
        assert.equal(findBrigadeCombatOperationAnywhere(s, LIVE, true)?.op.name, 'Operation Lukavac 93');
        assert.equal(withPrunedAxisNotOpAttacker(true, () => getOperationsMult(s, formation(LIVE))), 1.3);
    });

    it('ON: an operation without axes is untouched', () => {
        const s = state([op('Flat Op', [FLAT])]);
        assert.equal(getBrigadeExecutionAttackPowerMult(s, FLAT, true), 3);
        assert.equal(findBrigadeCombatOperationAnywhere(s, FLAT, true)?.op.name, 'Flat Op');
    });

    it('ON matches isOperationParticipant for every rostered brigade', () => {
        const ops = [multiAxis(), op('Flat Op', [FLAT])];
        const s = state(ops);
        for (const id of [LIVE, PRUNED, FLAT]) {
            const roster = findBrigadeOperationAnywhere(s, id)!;
            assert.equal(findBrigadeCombatOperationAnywhere(s, id, true) !== null, isOperationParticipant(roster.op, id), id);
        }
    });

    it('commitment is unchanged: the roster lookup still finds the pruned-axis brigade', () => {
        const s = state([multiAxis()]);
        withPrunedAxisNotOpAttacker(true, () => {
            assert.equal(findBrigadeOperationAnywhere(s, PRUNED)?.op.name, 'Operation Lukavac 93');
        });
    });

    it('the debug override is scoped and restored', () => {
        const s = state([multiAxis()]);
        assert.equal(withPrunedAxisNotOpAttacker(false, () => getBrigadeExecutionAttackPowerMult(s, PRUNED)), 3);
        assert.equal(getBrigadeExecutionAttackPowerMult(s, PRUNED), 1);
        assert.throws(() => withPrunedAxisNotOpAttacker(false, () => { throw new Error('x'); }));
        assert.equal(getBrigadeExecutionAttackPowerMult(s, PRUNED), 1);
    });
});
