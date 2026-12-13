/**
 * calib2 oct1995 (ruling §298): opt-in flag E, EXCLUSIVE-AXIS-ROSTERS.
 * One brigade may not be assigned to two axes of one operation spawn. Off: unchanged.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { EXCLUSIVE_AXIS_ROSTERS } from '../src/sim/combat/bot_constants.js';
import {
    isHeldByAnyAxisRow,
    isSelectedOnEarlierAxis,
} from '../src/sim/combat/exclusive_axis_rosters.js';
import type { FormationId } from '../src/state/game_state.js';

const A = 'arbih_501st_slavna_mountain' as FormationId;
const B = 'arbih_504th_cazin_light' as FormationId;

describe('EXCLUSIVE-AXIS-ROSTERS (flag E)', () => {
    it('is a boolean opt-in flag', () => {
        assert.equal(typeof EXCLUSIVE_AXIS_ROSTERS, 'boolean');
    });

    it('skips a brigade an earlier axis already selected only when on', () => {
        const drawn = new Set<FormationId>([A]);
        assert.equal(isSelectedOnEarlierAxis(drawn, A, true), true);
        assert.equal(isSelectedOnEarlierAxis(drawn, B, true), false);
        assert.equal(isSelectedOnEarlierAxis(drawn, A, false), false);
        assert.equal(isSelectedOnEarlierAxis(undefined, A, true), false);
    });

    it('keeps the floor from re-admitting a brigade another axis holds only when on', () => {
        const rows = [{ participants: [B] }, { participants: [] as FormationId[] }];
        assert.equal(isHeldByAnyAxisRow(rows, B, true), true);
        assert.equal(isHeldByAnyAxisRow(rows, A, true), false);
        assert.equal(isHeldByAnyAxisRow(rows, B, false), false);
    });
});
