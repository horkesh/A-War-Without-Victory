/**
 * RESERVE-CASUALTY-SHARE-BY-WEIGHT (E1, calib2 part 33, rulings §407.4, §205.4 opt-in flag).
 *
 * Defender shares are normalised over the contributors, so a sole off-cell reserve pays the
 * whole bill (W1 bratunac_2: the 285th, 3 hops away at Žepa, paid 944). On: a contributor not
 * on the cell pays at most min(1, 0.6^hops × home bonus) × the bill; brigades on the cell keep
 * their share; the uncovered rest is returned as the militia remainder, which the resolver
 * books through the militia writer, so the battle's defender loss is unchanged. OFF cases pass
 * the flag explicitly.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { RESERVE_CASUALTY_SHARE_BY_WEIGHT } from '../src/sim/combat/bot_constants.js';
import {
    buildDefenderContributions,
    capOffCellDefenderShares,
    computeDefenderCasualtyShares,
    computeDefenderCasualtySplit,
    distributeDefenderCasualties,
    offCellCasualtyCapFraction,
    splitKiaWiaMia,
    type DefenderShareMeta,
} from '../src/sim/combat/attack_casualty_distribution.js';
import { applyMilitiaBattleCasualties } from '../src/sim/combat/militia_casualties.js';
import {
    initializeCasualtyLedger,
    resetCasualtyRealismFractionOverride,
    setCasualtyRealismFractionOverride,
} from '../src/state/casualty_ledger.js';
import { militiaPoolKey } from '../src/state/militia_pool_key.js';
import type { FormationState, GameState } from '../src/state/game_state.js';
import { makeAttackFormation as makeFormation } from './_helpers/combat.js';

beforeEach(() => setCasualtyRealismFractionOverride({ RBiH: 1, RS: 1, HRHB: 1 }));
afterEach(() => resetCasualtyRealismFractionOverride());

const sum = (m: ReadonlyMap<string, number>) => [...m.values()].reduce((s, v) => s + v, 0);

describe('E1: flag and cap fraction', () => {
    it('is on in this measurement candidate (§407.4 go after the OFF proof matched d1aac957456d6b9a)', () => {
        expect(RESERVE_CASUALTY_SHARE_BY_WEIGHT).toBe(true);
    });

    it('cap fraction is 0.6^hops × home bonus, capped at 1, 0 when out of reach', () => {
        expect(offCellCasualtyCapFraction({ hops: 1, isHome: false })).toBeCloseTo(0.6, 10);
        expect(offCellCasualtyCapFraction({ hops: 3, isHome: false })).toBeCloseTo(0.216, 10);
        expect(offCellCasualtyCapFraction({ hops: 1, isHome: true })).toBeCloseTo(0.78, 10);
        expect(offCellCasualtyCapFraction({ hops: 0, isHome: true })).toBe(1);
        expect(offCellCasualtyCapFraction({ hops: 6, isHome: false })).toBe(0);
        expect(offCellCasualtyCapFraction({ hops: Infinity, isHome: true })).toBe(0);
    });
});

describe('E1: defender shares', () => {
    // The 285th case: the only contributor, 3 hops off the cell, with men to lose.
    const reserve285 = makeFormation({ id: 'arbih_285th', faction: 'RBiH', personnel: 2000 });
    const weights285 = new Map([['arbih_285th', 120 * 0.216]]);
    const meta285 = new Map<string, DefenderShareMeta>([['arbih_285th', { hops: 3, isHome: false }]]);
    const args285 = {
        defenderFormation: reserve285,
        sectorDefenseBrigades: [reserve285],
        sectorBrigadeWeights: weights285,
        sectorBrigadeMeta: meta285,
        finalDefenderCas: 944,
    };

    it('OFF: a sole off-cell reserve pays the whole bill (the defect)', () => {
        const split = computeDefenderCasualtySplit({ ...args285, reserveCap: false });
        expect(split.shares.get('arbih_285th')).toBe(944);
        expect(split.militiaRemainder).toBe(0);
    });

    it('ON: it pays round(0.216 × 944) = 204; 740 goes to the militia; the total is unchanged', () => {
        const split = computeDefenderCasualtySplit({ ...args285, reserveCap: true });
        expect(split.shares.get('arbih_285th')).toBe(204);
        expect(split.militiaRemainder).toBe(740);
        expect(sum(split.shares) + split.militiaRemainder).toBe(944);
    });

    it('ON: brigades on the cell keep exactly their share; only the off-cell one is cut', () => {
        const onCell = makeFormation({ id: 'a_on_cell', faction: 'RBiH', personnel: 300 });
        const far = makeFormation({ id: 'b_far', faction: 'RBiH', personnel: 3000 });
        const brigades = [onCell, far];
        // Weak brigade in contact, strong reserve 2 hops away: the reserve's normalised
        // share (0.8) exceeds its cap (0.36).
        const weights = new Map([['a_on_cell', 20], ['b_far', 80]]);
        const meta = new Map<string, DefenderShareMeta>([
            ['a_on_cell', { hops: 0, isHome: false }],
            ['b_far', { hops: 2, isHome: false }],
        ]);
        const base = { defenderFormation: onCell, sectorDefenseBrigades: brigades, sectorBrigadeWeights: weights, sectorBrigadeMeta: meta, finalDefenderCas: 200 };
        const off = computeDefenderCasualtySplit({ ...base, reserveCap: false });
        const on = computeDefenderCasualtySplit({ ...base, reserveCap: true });
        expect(on.shares.get('a_on_cell')).toBe(off.shares.get('a_on_cell'));
        expect(off.shares.get('b_far')).toBe(160);
        expect(on.shares.get('b_far')).toBe(72);
        expect(on.militiaRemainder).toBe(88);
        expect(sum(on.shares) + on.militiaRemainder).toBe(sum(off.shares));
    });

    it('ON: a reserve already under its cap is unchanged and books no remainder', () => {
        const onCell = makeFormation({ id: 'a', faction: 'RBiH', personnel: 3000 });
        const near = makeFormation({ id: 'b', faction: 'RBiH', personnel: 3000 });
        const weights = new Map([['a', 90], ['b', 10]]);
        const meta = new Map<string, DefenderShareMeta>([['a', { hops: 0, isHome: false }], ['b', { hops: 1, isHome: false }]]);
        const base = { defenderFormation: onCell, sectorDefenseBrigades: [onCell, near], sectorBrigadeWeights: weights, sectorBrigadeMeta: meta, finalDefenderCas: 100 };
        const off = computeDefenderCasualtySplit({ ...base, reserveCap: false });
        const on = computeDefenderCasualtySplit({ ...base, reserveCap: true });
        expect([...on.shares]).toEqual([...off.shares]);
        expect(on.militiaRemainder).toBe(0);
    });

    it('ON without metadata or weights: the legacy shares, no remainder', () => {
        const f = makeFormation({ id: 'solo', faction: 'RBiH', personnel: 1000 });
        const noMeta = computeDefenderCasualtySplit({ ...args285, sectorBrigadeMeta: null, reserveCap: true });
        expect(noMeta.shares.get('arbih_285th')).toBe(944);
        expect(noMeta.militiaRemainder).toBe(0);
        const noWeights = computeDefenderCasualtySplit({ defenderFormation: f, sectorDefenseBrigades: null, sectorBrigadeWeights: null, sectorBrigadeMeta: meta285, finalDefenderCas: 50, reserveCap: true });
        expect(noWeights.shares.get('solo')).toBe(50);
        expect(noWeights.militiaRemainder).toBe(0);
    });

    it('computeDefenderCasualtyShares is the shares of the split; the default follows the flag', () => {
        const shares = computeDefenderCasualtyShares(args285);
        expect(shares.get('arbih_285th')).toBe(RESERVE_CASUALTY_SHARE_BY_WEIGHT ? 204 : 944);
    });

    it('capOffCellDefenderShares is order-independent', () => {
        const meta = new Map<string, DefenderShareMeta>([['x', { hops: 1, isHome: false }], ['y', { hops: 2, isHome: true }]]);
        const a = capOffCellDefenderShares(new Map([['x', 90], ['y', 90]]), meta, 100);
        const b = capOffCellDefenderShares(new Map([['y', 90], ['x', 90]]), meta, 100);
        expect(a.shares.get('x')).toBe(b.shares.get('x'));
        expect(a.shares.get('y')).toBe(b.shares.get('y'));
        expect(a.uncovered).toBe(b.uncovered);
        expect(a.shares.get('x')).toBe(60);
        expect(a.shares.get('y')).toBe(47); // round(0.36 × 1.3 × 100) = round(46.8)
        expect(a.uncovered).toBe(30 + 43);
    });

    it('distributeDefenderCasualties removes the capped share from the reserve only', () => {
        const off = makeFormation({ id: 'arbih_285th', faction: 'RBiH', personnel: 2000 });
        const on = makeFormation({ id: 'arbih_285th', faction: 'RBiH', personnel: 2000 });
        const ledger = initializeCasualtyLedger(['RS', 'RBiH', 'HRHB']);
        distributeDefenderCasualties({ ...args285, defenderFormation: off, sectorDefenseBrigades: [off], casualtyLedger: ledger, reserveCap: false });
        distributeDefenderCasualties({ ...args285, defenderFormation: on, sectorDefenseBrigades: [on], casualtyLedger: ledger, reserveCap: true });
        expect(off.personnel).toBe(2000 - 944);
        expect(on.personnel).toBe(2000 - 204);
    });

    it('contribution rows report the capped share under ON', () => {
        const rows = buildDefenderContributions({
            sectorDefenseBrigades: [reserve285],
            sectorBrigadeWeights: weights285,
            sectorBrigadeMeta: meta285,
            finalDefenderCas: 944,
            primaryDefenderId: 'arbih_285th',
            reserveCap: true,
        });
        expect(rows[0].casualties_taken).toBe(204);
    });
});

describe('E1: the militia remainder path removes men and creates none', () => {
    function militiaState(available: number): GameState {
        const key = militiaPoolKey('bratunac', 'RBiH');
        return {
            meta: { turn: 1 },
            military: {
                militia_pools: { [key]: { mun_id: 'bratunac', faction: 'RBiH', available, committed: 0, exhausted: 0, updated_turn: 0 } },
                casualty_ledger: initializeCasualtyLedger(['RS', 'RBiH', 'HRHB']),
            },
        } as unknown as GameState;
    }

    for (const available of [0, 300, 5000]) {
        it(`pool available ${available}: available never rises; returnable wounded ≤ drawn; ledger gets the whole remainder`, () => {
            const state = militiaState(available);
            const key = militiaPoolKey('bratunac', 'RBiH');
            const pool = (state.military.militia_pools as Record<string, any>)[key];
            const result = applyMilitiaBattleCasualties({
                state, faction: 'RBiH', targetOsid: 'op:bratunac:bratunac_2', rawCasualties: splitKiaWiaMia(740),
            });
            expect(result).not.toBeNull();
            expect(result!.appliedTotal).toBe(740);
            expect(pool.available).toBe(Math.max(0, available - 740));
            expect(pool.available).toBeLessThanOrEqual(available);
            expect(pool.wounded_pending ?? 0).toBeLessThanOrEqual(result!.drawnFromAvailable);
            // Net manpower the pool can field again never exceeds what it held.
            expect(pool.available + (pool.wounded_pending ?? 0)).toBeLessThanOrEqual(available);
            expect(pool.exhausted).toBeGreaterThanOrEqual(0);
            const ledger = state.military.casualty_ledger as any;
            const row = ledger.RBiH.per_militia_pool[key];
            expect(row.killed + row.wounded + row.missing_captured).toBe(740);
            expect(ledger.RBiH.killed).toBe(row.killed);
            expect(ledger.RBiH.wounded).toBe(row.wounded);
            expect(ledger.RBiH.missing_captured).toBe(row.missing_captured);
        });
    }
});
