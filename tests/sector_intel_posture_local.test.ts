/**
 * D1-5 / SE11 (rulings §134.2c, §142.2): the observed "offensive prep" posture is local
 * to the observing OG, like SE4's offensive signs. Before this, any attack, feint or probe
 * the enemy corps ran anywhere marked EVERY sector of that corps `offensive_prep` (rs2:
 * 24 such labels at w104). Behaviour-neutral: no sim code reads `posture_observed`; it
 * moves the hash only through the stored label (shared pair under §142.4).
 */
import { describe, expect, it } from 'vitest';
import { computePosture } from '../src/sim/combat/sector_intel.js';

const friendly: any = {
    sector_id: 's0', corps_id: 'arbih_1', faction: 'RBiH',
    territory_osids: ['T1'],
    sub_segments: [{ friendly_osids: ['A', 'B'], enemy_osids: ['X', 'Y'] }],
};
const enemy: any = { sector_id: 'e0', corps_id: 'vrs_1', faction: 'RS', density: 1.0, sub_segments: [] };

function stateWith(ops: unknown[]): any {
    return { military: { formations: {}, corps_command: { vrs_1: { active_operations: ops } } } };
}

function op(extra: Record<string, unknown>): any {
    return { name: 'op', type: 'sector_attack', phase: 'planning', started_turn: 1, phase_started_turn: 1, participating_brigades: [], ...extra };
}

describe('D1-5: observed offensive prep is local to the OG', () => {
    it('an enemy attack aimed elsewhere on the corps front reads defensive, not offensive_prep', () => {
        expect(computePosture(friendly, enemy, stateWith([op({ objectives: ['FAR'] })]), 1.0)).toBe('defensive');
    });

    it('an enemy attack aimed at the OG ground reads offensive_prep', () => {
        expect(computePosture(friendly, enemy, stateWith([op({ objectives: ['A'] })]), 1.0)).toBe('offensive_prep');
    });

    it('a dense enemy sector with no op opposite reads entrenched; low confidence reads unknown', () => {
        expect(computePosture(friendly, { ...enemy, density: 1.6 }, stateWith([op({ objectives: ['FAR'] })]), 1.0)).toBe('entrenched');
        expect(computePosture(friendly, enemy, stateWith([op({ objectives: ['A'] })]), 0)).toBe('unknown');
    });
});
