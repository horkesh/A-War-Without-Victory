/**
 * calib2 apr1995 (rulings §266-§267): opt-in flag A, HOLD-FREES-COMMANDER.
 * An `outside_authored_queue` hold uses no operation slot and is not the corps' major operation when
 * the flag is on; with the flag off slot usage is unchanged.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { HOLD_FREES_COMMANDER } from '../src/sim/combat/bot_constants.js';
import { getOperationSlotUsageForOperations } from '../src/sim/combat/corps_operation_helpers.js';
import { getFreedHoldBrigadeIds, getOutsideQueueHoldNames, holdFreesCommander } from '../src/sim/combat/hold_frees_commander.js';
import { _ALL_PRE_PLANNED } from '../src/sim/combat/pre_planned_operations.js';
import type { CorpsOperation } from '../src/state/game_state.js';

function op(name: string, isPrePlanned: boolean, type: CorpsOperation['type'] = 'sector_attack'): CorpsOperation {
    return { name, is_pre_planned: isPrePlanned, type, phase: 'planning', participating_brigades: [] } as unknown as CorpsOperation;
}

describe('HOLD-FREES-COMMANDER (flag A)', () => {
    it('is on in this candidate (calib2 apr1995 flag A)', () => {
        assert.equal(HOLD_FREES_COMMANDER, true);
    });

    it('names exactly the catalog plans flagged outside_authored_queue, each name unique in the catalog', () => {
        const names = getOutsideQueueHoldNames();
        for (const hold of ['Ilidža Line Hold (Model)', 'Kalesija Line Hold (Model)', 'Ozren Line Hold (Model)', 'Ripac Line Hold (Model)']) {
            assert.ok(names.has(hold), hold);
        }
        for (const name of names) {
            assert.equal(_ALL_PRE_PLANNED.filter((def) => def.name === name).length, 1, name);
        }
        assert.equal(names.size, _ALL_PRE_PLANNED.filter((def) => def.outside_authored_queue === true).length);
    });

    it('frees only a pre-planned flagged hold, and only when enabled', () => {
        assert.equal(holdFreesCommander(op('Ozren Line Hold (Model)', true), true), true);
        assert.equal(holdFreesCommander(op('Ozren Line Hold (Model)', true), false), false);
        assert.equal(holdFreesCommander(op('Ozren Line Hold (Model)', false), true), false);
        assert.equal(holdFreesCommander(op('Operacija Bunar', false), true), false);
        assert.equal(holdFreesCommander(op('Brčko Town Attack (Model)', true), true), false);
    });

    it('A3: a live freed hold keeps its brigades out of the pool; recovery, non-holds and flag off give none', () => {
        const hold = { ...op('Ozren Line Hold (Model)', true), participating_brigades: ['rs_2nd_armored', 'rs_1st_banja_luka_light_infantry'] } as CorpsOperation;
        const other = { ...op('Operacija Bunar', false), participating_brigades: ['rs_1st_doboj_light_infantry'] } as CorpsOperation;
        assert.deepEqual([...getFreedHoldBrigadeIds([hold, other], true)].sort(), ['rs_1st_banja_luka_light_infantry', 'rs_2nd_armored']);
        assert.equal(getFreedHoldBrigadeIds([hold, other], false).size, 0);
        assert.equal(getFreedHoldBrigadeIds([{ ...hold, phase: 'recovery' } as CorpsOperation], true).size, 0);
        assert.equal(getFreedHoldBrigadeIds([other], true).size, 0);
        assert.equal(getFreedHoldBrigadeIds([hold]).size, 2); // default = flag (on)
    });

    it('slot usage: flag off counts the hold, flag on does not; other operations always count', () => {
        const live = [op('Ripac Line Hold (Model)', true), op('Operacija Klin', false)];
        assert.equal(getOperationSlotUsageForOperations(live, false), 2);
        assert.equal(getOperationSlotUsageForOperations(live, true), 1);
        assert.equal(getOperationSlotUsageForOperations([op('Operacija Klin', false)], true), 1);
        assert.equal(getOperationSlotUsageForOperations(live), 1); // default = flag (on)
    });
});
