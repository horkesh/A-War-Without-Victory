import { afterEach, describe, expect, it } from 'vitest';
import {
    applyCellMilitiaFloor,
    isHollowDefenderMilitiaFloorEnabled,
    setHollowDefenderMilitiaFloorOverride,
} from '../src/sim/combat/hollow_defender_floor.js';
import { computeMilitiaDefensePower } from '../src/sim/combat/combat_math.js';

const ENV = 'AWWV_HOLLOW_DEFENDER_MILITIA_FLOOR';

describe('HOLLOW-DEFENDER-MILITIA-FLOOR flag (P3, §543.3)', () => {
    const saved = process.env[ENV];
    afterEach(() => {
        setHollowDefenderMilitiaFloorOverride(null);
        if (saved === undefined) delete process.env[ENV];
        else process.env[ENV] = saved;
    });

    it('is ON by default (unset env; §547 flip)', () => {
        delete process.env[ENV];
        expect(isHollowDefenderMilitiaFloorEnabled()).toBe(true);
    });

    it('reads 0/false/off/no as OFF and anything else as ON', () => {
        for (const v of ['0', 'false', 'OFF', ' no ']) {
            process.env[ENV] = v;
            expect(isHollowDefenderMilitiaFloorEnabled()).toBe(false);
        }
        for (const v of ['1', 'true', 'on', 'yes', '', 'maybe']) {
            process.env[ENV] = v;
            expect(isHollowDefenderMilitiaFloorEnabled()).toBe(true);
        }
    });

    it('an empty cell always gets the militia floor (both modes)', () => {
        const militia = computeMilitiaDefensePower(5000);
        for (const on of [false, true]) {
            setHollowDefenderMilitiaFloorOverride(on);
            expect(applyCellMilitiaFloor(10, militia, false)).toBe(militia);
            expect(applyCellMilitiaFloor(500, militia, false)).toBe(500);
        }
    });

    it('OFF: a hollow brigade in the cell switches the floor off (legacy)', () => {
        setHollowDefenderMilitiaFloorOverride(false);
        const militia = computeMilitiaDefensePower(20000);
        expect(applyCellMilitiaFloor(12, militia, true)).toBe(12);
    });

    it('ON: a hollow brigade never defends worse than the empty cell', () => {
        setHollowDefenderMilitiaFloorOverride(true);
        const militia = computeMilitiaDefensePower(20000);
        expect(militia).toBe(250);
        expect(applyCellMilitiaFloor(12, militia, true)).toBe(militia);
        expect(applyCellMilitiaFloor(12, militia, true)).toBe(applyCellMilitiaFloor(0, militia, false));
    });

    it('ON: a healthy brigade above the floor is unchanged', () => {
        setHollowDefenderMilitiaFloorOverride(true);
        const militia = computeMilitiaDefensePower(5000);
        expect(applyCellMilitiaFloor(900, militia, true)).toBe(900);
    });
});
