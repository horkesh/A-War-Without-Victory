/**
 * PROBE-TARGET-OWNED (rulings §44, §46, §102 addendum; operations seat): a preparation probe is
 * aimed at the cell the operation's first battle would be fought at, never at a cell it already
 * holds, an ally holds, or nobody holds. It uses the launch's own test,
 * `firstContestedAxisObjective`, so there is one owner. A foreign cell that cannot be fought
 * (RBiH-HRHB combat blocked: before their war, under a ceasefire, after Washington) parks the
 * axis at launch, so it gives no probe target either. §102's count: Operacija Sjena probed the
 * HRHB-held, combat-blocked `op:busovaca:bare_2` at t99-101 in both modes.
 *
 * Operations without axes (§46 (b)) read their flat objective list with the same test.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { getProbeTargetOsid } from '../src/sim/combat/operation_preparation.js';
import type { CorpsOperation, FactionId, FormationId, GameState, OperationAxis } from '../src/state/game_state.js';

const CORPS = 'synth_corps' as FormationId;
const FACTION = 'RBiH' as FactionId;
const OWN = 'op:pto:own';
const ALLY = 'op:pto:ally';
const BLOCKED = 'op:pto:blocked';
const NOBODY = 'op:pto:nobody';
const RS_A = 'op:pto:rs_a';
const RS_B = 'op:pto:rs_b';

/** `allied` decides whether an HRHB cell is an ally's (friendly) or a blocked foreign cell. */
function buildState(allied: boolean): GameState {
    return {
        meta: { turn: 100 },
        military: { formations: { [CORPS]: { id: CORPS, kind: 'corps', status: 'active', faction: FACTION } } },
        political: {
            political_controllers: {
                [OWN]: 'RBiH',
                [ALLY]: 'HRHB',
                [BLOCKED]: 'HRHB',
                [RS_A]: 'RS',
                [RS_B]: 'RS',
            },
            war_alliance_rbih_hrhb: allied ? 0.8 : 0,
            // After Washington, RBiH-HRHB combat is blocked whatever the alliance value.
            rbih_hrhb_state: { washington_signed: true },
        },
    } as unknown as GameState;
}

function axisOp(objectives: string[]): CorpsOperation {
    const axis = {
        axis_id: 'ax',
        name: 'ax',
        objectives: [...objectives],
        current_objective_index: 0,
        assigned_brigades: ['b1'],
        status: 'executing',
        // Keep the authored sequence, so the reachability cut does not enter these cases.
        preserve_objective_sequence: true,
    } as unknown as OperationAxis;
    return {
        name: 'Synthetic PTO',
        type: 'sector_attack',
        phase: 'planning',
        participating_brigades: ['b1'],
        objectives: [...objectives],
        current_objective_index: 0,
        axes: [axis],
    } as unknown as CorpsOperation;
}

function flatOp(objectives: string[]): CorpsOperation {
    return { name: 'Synthetic flat', type: 'sector_attack', phase: 'planning', objectives, participating_brigades: ['b1'] } as unknown as CorpsOperation;
}

describe('PROBE-TARGET-OWNED: the probe goes to the first battle cell (axis 0, launch view)', () => {
    it('a captured first objective gives the second', () => {
        assert.equal(getProbeTargetOsid(buildState(false), axisOp([OWN, RS_A, RS_B]), CORPS, FACTION), RS_A);
    });

    it('an ally-held objective is skipped, as capture credit counts it as taken (§46 (a))', () => {
        assert.equal(getProbeTargetOsid(buildState(true), axisOp([ALLY, RS_A]), CORPS, FACTION), RS_A);
    });

    it('an uncontrolled objective is skipped (the results pass credits it with no battle)', () => {
        assert.equal(getProbeTargetOsid(buildState(false), axisOp([NOBODY, RS_A]), CORPS, FACTION), RS_A);
    });

    it('a combat-blocked foreign lead gives no target: the axis parks there (the Sjena bare_2 shape)', () => {
        assert.equal(getProbeTargetOsid(buildState(false), axisOp([BLOCKED, RS_A]), CORPS, FACTION), undefined);
    });

    it('every objective captured or friendly gives undefined', () => {
        assert.equal(getProbeTargetOsid(buildState(true), axisOp([OWN, ALLY]), CORPS, FACTION), undefined);
    });
});

describe('PROBE-TARGET-OWNED: an operation without axes reads its objectives with the same test (§46 (b))', () => {
    it('a captured or allied lead is skipped', () => {
        assert.equal(getProbeTargetOsid(buildState(true), flatOp([OWN, ALLY, RS_B]), CORPS, FACTION), RS_B);
    });

    it('every objective held gives undefined', () => {
        assert.equal(getProbeTargetOsid(buildState(false), flatOp([OWN, NOBODY]), CORPS, FACTION), undefined);
    });

    it('a combat-blocked lead gives undefined', () => {
        assert.equal(getProbeTargetOsid(buildState(false), flatOp([BLOCKED, RS_A]), CORPS, FACTION), undefined);
    });
});
