import { afterEach, describe, expect, it } from 'vitest';

import {
    isMovementMergePreservedWinsEnabled,
    mergeReplacementMovementOrders,
    setMovementMergePreservedWinsOverride,
} from '../src/sim/combat/movement_merge_preserved_wins.js';

// MOVEMENT-MERGE-PRESERVED-WINS (§549.5): the audit 9 t85 receipt shape.
const preserved = {
    hvo_2nd_guard_mechanized: { destination_sids: ['op:zepce:ozimica_2'], stance: 'column' },
    other_untagged: { destination_sids: ['X'] },
};
const generated = {
    hvo_2nd_guard_mechanized: { destination_sids: ['op:listica:lise'], owner: 'bot_discretionary' },
    bot_only: { destination_sids: ['Y'], owner: 'bot_discretionary' },
};

describe('MOVEMENT-MERGE-PRESERVED-WINS', () => {
    afterEach(() => setMovementMergePreservedWinsOverride(null));

    it('is default ON (env unset; audit 12 flip)', () => {
        const prev = process.env.AWWV_MOVEMENT_MERGE_PRESERVED_WINS;
        delete process.env.AWWV_MOVEMENT_MERGE_PRESERVED_WINS;
        try {
            expect(isMovementMergePreservedWinsEnabled()).toBe(true);
            process.env.AWWV_MOVEMENT_MERGE_PRESERVED_WINS = '0';
            expect(isMovementMergePreservedWinsEnabled()).toBe(false);
        } finally {
            if (prev === undefined) delete process.env.AWWV_MOVEMENT_MERGE_PRESERVED_WINS;
            else process.env.AWWV_MOVEMENT_MERGE_PRESERVED_WINS = prev;
        }
    });

    it('OFF: the bot order overwrites the preserved order (pre-fix)', () => {
        setMovementMergePreservedWinsOverride(false);
        const out = mergeReplacementMovementOrders<object>(preserved, generated);
        expect(out.hvo_2nd_guard_mechanized).toBe(generated.hvo_2nd_guard_mechanized);
    });

    it('ON: the preserved order wins; other keys are kept from both sides', () => {
        setMovementMergePreservedWinsOverride(true);
        const out = mergeReplacementMovementOrders<object>(preserved, generated);
        expect(out.hvo_2nd_guard_mechanized).toBe(preserved.hvo_2nd_guard_mechanized);
        expect(Object.keys(out).sort()).toEqual(['bot_only', 'hvo_2nd_guard_mechanized', 'other_untagged']);
    });

    it('no conflict: ON and OFF give equal maps', () => {
        const a = { p: { d: 1 } };
        const b = { q: { d: 2 } };
        setMovementMergePreservedWinsOverride(false);
        const off = mergeReplacementMovementOrders<object>(a, b);
        setMovementMergePreservedWinsOverride(true);
        expect(mergeReplacementMovementOrders<object>(a, b)).toEqual(off);
    });
});
