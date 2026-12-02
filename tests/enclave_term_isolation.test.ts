/**
 * ENCLAVE-TERM-ISOLATION (F1i-3; rulings §167, §169; Fable consult 23).
 * The IVP enclave term reads each counted enclave's unbroken isolation, not its resilience:
 * per-enclave pressure = 1 - (H / (H + isolation_turns))^3 with H = HARDENING_THRESHOLD, so it
 * never falls while the isolation lasts (Engine Invariants §12.2).
 */
import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/state/game_state.js';
import { computeEnclaveResilienceFallbackPressure } from '../src/state/enclave_integrity.js';
import { HARDENING_THRESHOLD } from '../src/state/enclave_resilience_constants.js';

type Entry = { resilience: number; isolation_turns: number; hardening_active: boolean };

function stateWith(map: Record<string, Entry>): GameState {
    return { political: { enclave_resilience: map } } as unknown as GameState;
}

function one(id: string, isolation: number, resilience = 0, hardening = true): number {
    return computeEnclaveResilienceFallbackPressure(
        stateWith({ [id]: { resilience, isolation_turns: isolation, hardening_active: hardening } })
    );
}

describe('ENCLAVE-TERM-ISOLATION: the IVP enclave term follows unbroken isolation', () => {
    it('H is the hardening threshold (8)', () => {
        expect(HARDENING_THRESHOLD).toBe(8);
    });

    it('a non-capital enclave reads 0.875 the week it hardens and 1 - 1/27 at isolation 16', () => {
        expect(one('gorazde', 8)).toBeCloseTo(0.875, 12);
        expect(one('gorazde', 16)).toBeCloseTo(1 - 1 / 27, 12);
    });

    it('rises every step from isolation 8 to 200 and never falls', () => {
        let prev = -1;
        for (let iso = 8; iso <= 200; iso++) {
            const v = computeEnclaveResilienceFallbackPressure(stateWith({
                gorazde: { resilience: 35, isolation_turns: iso, hardening_active: true },
                srebrenica: { resilience: 25, isolation_turns: iso, hardening_active: true },
                bihac_pocket: { resilience: 40, isolation_turns: iso, hardening_active: true },
            }));
            expect(v).toBeGreaterThan(prev);
            expect(v).toBeLessThanOrEqual(1);
            prev = v;
        }
    });

    it('resilience no longer enters the term', () => {
        expect(one('srebrenica', 20, 0)).toBe(one('srebrenica', 20, 45));
    });

    it('counts only hardened, isolated enclaves; an empty map gives 0', () => {
        expect(one('zepa', 20, 0, false)).toBe(0);
        expect(one('zepa', 0, 0, true)).toBe(0);
        expect(computeEnclaveResilienceFallbackPressure(stateWith({}))).toBe(0);
        expect(computeEnclaveResilienceFallbackPressure({ political: {} } as unknown as GameState)).toBe(0);
    });

    it('Sarajevo alone at isolation 8 reads 1 (capital multipliers, per-enclave clamp)', () => {
        expect(one('sarajevo', 8)).toBe(1);
    });

    it('is faction-blind: an HRHB-held and an RBiH-held enclave with the same fields read the same', () => {
        expect(one('lasva_valley', 12, 10)).toBe(one('zepa', 12, 10));
        expect(one('kiseljak', 30, 18)).toBe(one('gorazde', 30, 18));
    });

    it('stays a mean over counted enclaves', () => {
        const v = computeEnclaveResilienceFallbackPressure(stateWith({
            sarajevo: { resilience: 45, isolation_turns: 8, hardening_active: true },
            gorazde: { resilience: 35, isolation_turns: 8, hardening_active: true },
        }));
        expect(v).toBeCloseTo((1 + 0.875) / 2, 12);
    });
});
