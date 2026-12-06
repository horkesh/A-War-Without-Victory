/**
 * calib2 oct1995 (rulings §277): opt-in flag D1, PLANNER-PRICES-TARGETS.
 * A non-bilateral commander plan keeps only candidate cells whose launch estimate is at or above
 * the operation's launch floor; with the flag off the candidate list passes through unchanged and
 * nothing is priced. The commander operation's floor is the standard 0.3 (min_attack_outcome
 * 'stalemate'); a 'repulsed' operation's floor is 0.15.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { PLANNER_PRICES_TARGETS } from '../src/sim/combat/bot_constants.js';
import { buildCommanderOperation } from '../src/sim/combat/corps_operation_helpers.js';
import {
    MIN_LAUNCH_FORCE_RATIO_FLOOR,
    MIN_LAUNCH_FORCE_RATIO_FLOOR_REPULSED,
    launchFloorForOp,
} from '../src/sim/combat/launch_floor.js';
import { keepTargetsAtOrAboveLaunchFloor } from '../src/sim/combat/planner_prices_targets.js';

const prices: Record<string, number> = {
    'op:a:weak_defence': 1.4,
    'op:b:on_the_floor': 0.3,
    'op:c:just_below': 0.2999,
    'op:d:fortress': 0.047,
    'op:e:no_defender': 1.0,
};
const price = (osid: string): number => prices[osid]!;
const candidates = ['op:d:fortress', 'op:a:weak_defence', 'op:c:just_below', 'op:b:on_the_floor', 'op:e:no_defender'];

describe('PLANNER-PRICES-TARGETS (flag D1)', () => {
    it('is off by default (calib2 oct1995 flag D1, opt-in)', () => {
        assert.equal(PLANNER_PRICES_TARGETS, false);
    });

    it('the commander operation launches at the standard floor; repulsed ops at the lower one', () => {
        const op = buildCommanderOperation('corps_x', 100, [], undefined, [], 0);
        assert.equal(launchFloorForOp(op), MIN_LAUNCH_FORCE_RATIO_FLOOR);
        assert.equal(MIN_LAUNCH_FORCE_RATIO_FLOOR, 0.3);
        assert.equal(launchFloorForOp({ min_attack_outcome: 'repulsed' }), MIN_LAUNCH_FORCE_RATIO_FLOOR_REPULSED);
        assert.equal(launchFloorForOp({}), MIN_LAUNCH_FORCE_RATIO_FLOOR);
    });

    it('flag on: keeps cells at or above the floor, in input order', () => {
        const kept = keepTargetsAtOrAboveLaunchFloor(candidates, price, 0.3, true);
        assert.deepEqual([...kept], ['op:a:weak_defence', 'op:b:on_the_floor', 'op:e:no_defender']);
    });

    it('flag on: every cell below the floor leaves an empty list (no plan forms)', () => {
        assert.deepEqual([...keepTargetsAtOrAboveLaunchFloor(['op:d:fortress', 'op:c:just_below'], price, 0.3, true)], []);
    });

    it('flag on: the lower floor of a repulsed operation keeps more cells', () => {
        const kept = keepTargetsAtOrAboveLaunchFloor(candidates, price, MIN_LAUNCH_FORCE_RATIO_FLOOR_REPULSED, true);
        assert.deepEqual([...kept], ['op:a:weak_defence', 'op:c:just_below', 'op:b:on_the_floor', 'op:e:no_defender']);
    });

    it('flag off: the same list comes back and nothing is priced', () => {
        let calls = 0;
        const counting = (osid: string): number => { calls += 1; return price(osid); };
        const out = keepTargetsAtOrAboveLaunchFloor(candidates, counting, 0.3, false);
        assert.equal(out, candidates);
        assert.equal(calls, 0);
    });

    it('flag on: prices each candidate once, in input order (deterministic)', () => {
        const seen: string[] = [];
        keepTargetsAtOrAboveLaunchFloor(candidates, (osid) => { seen.push(osid); return price(osid); }, 0.3, true);
        assert.deepEqual(seen, candidates);
    });
});
