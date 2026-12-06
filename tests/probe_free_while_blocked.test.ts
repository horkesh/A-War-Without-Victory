/**
 * calib2 apr1995 (rulings §268-§269): opt-in flag C, PROBE-FREE-WHILE-BLOCKED.
 * A probe completing while its corps is above MAX_EXHAUSTION_FOR_OPERATION books no exhaustion when
 * the flag is on; with the flag off, and for anything but a probe, the base cost stands.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { MAX_EXHAUSTION_FOR_OPERATION, PROBE_FREE_WHILE_BLOCKED } from '../src/sim/combat/bot_constants.js';
import { probeCompletionExhaustionCost } from '../src/sim/combat/probe_free_while_blocked.js';

const T = MAX_EXHAUSTION_FOR_OPERATION;

describe('PROBE-FREE-WHILE-BLOCKED (flag C)', () => {
    it('is on in this candidate (calib2 apr1995 flag C)', () => {
        assert.equal(PROBE_FREE_WHILE_BLOCKED, true);
    });

    it('flag on: a probe above the threshold is free; at or under it costs the base', () => {
        assert.equal(probeCompletionExhaustionCost('probe', T + 1, 5, true), 0);
        assert.equal(probeCompletionExhaustionCost('probe', 51, 5, true), 0);
        assert.equal(probeCompletionExhaustionCost('probe', T, 5, true), 5);
        assert.equal(probeCompletionExhaustionCost('probe', 0, 5, true), 5);
    });

    it('flag on: feints and operations keep their cost even above the threshold', () => {
        assert.equal(probeCompletionExhaustionCost('feint', T + 10, 5, true), 5);
        assert.equal(probeCompletionExhaustionCost('sector_attack', T + 10, 15, true), 15);
    });

    it('flag off: every cost is the base, and the default follows the flag', () => {
        assert.equal(probeCompletionExhaustionCost('probe', T + 10, 5, false), 5);
        assert.equal(probeCompletionExhaustionCost('probe', T + 10, 5), 0); // default = flag (on)
        assert.equal(probeCompletionExhaustionCost('probe', T + 10, 0, true), 0); // ceasefire/preparation stay 0
    });
});
