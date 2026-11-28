import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

// Orchestrator ruling §83 (2026-11-28): DRINA fix 1 is released ONCE on the historical run's G3 and
// tripwire reds under a dated EXPECTED-RED owned by the open engine row FARZ-NEVER-LAUNCHES (§81).
// Exact match only, historical only. It prints RED-EXPECTED, never green, and an entry that does not
// fire is reported unused. EXPIRY: the PR that resolves §81 deletes it.
const require = createRequire(import.meta.url);
const gate = require('../tools/lib/farz_objective_gate.cjs');

const DONJA = 'op:maglaj:donja_bocinja_2';
const GORNJA = 'op:maglaj:gornja_bocinja';
const VOZUCA = 'op:zavidovici:vozuca_2';
const SPRECA = 'op:lukavac:brijesnica_donja_2';
const fail = (osid: string, reason = 'neither_attacked_nor_taken') => ({ name: osid, osid, ok: false, reason });
const pass = (osid: string) => ({ name: osid, osid, ok: true, reason: 'attacked', attack_turn: 180 });
const HELD_LEG = '2 Farz cells RBiH at w188 (bound 3)';
const the83 = (over: Record<string, unknown> = {}) => gate.splitFarzExpectedRed({
    mode: 'historical',
    livenessRows: [pass(VOZUCA), fail(DONJA), fail(GORNJA)],
    trips: [HELD_LEG],
    heldOsids: [VOZUCA, SPRECA],
    ...over,
});

describe('G3 + tripwire expected-red (§83)', () => {
    it('holds exactly one dated entry, citing §83 and FARZ-NEVER-LAUNCHES, historical only', () => {
        expect(gate.FARZ_EXPECTED_RED).toEqual([{
            mode: 'historical',
            g3_failed_osids: [DONJA, GORNJA],
            g3_reason: 'neither_attacked_nor_taken',
            held_at_188_osids: [SPRECA, VOZUCA],
            recorded: '2026-11-28', ruling: '§83', row: 'FARZ-NEVER-LAUNCHES',
        }]);
        expect(Object.isFrozen(gate.FARZ_EXPECTED_RED)).toBe(true);
        expect(Object.isFrozen(gate.FARZ_EXPECTED_RED[0])).toBe(true);
    });

    it('the exact historical case is red-expected on both G3 and the tripwire', () => {
        const s = the83();
        expect(s.g3.expected).toBe(true);
        expect(s.trip.expected).toBe(true);
        expect(s.g3.entry.ruling).toBe('§83');
        expect(s.unused).toEqual([]);
    });

    it('the emergent run never matches', () => {
        const s = the83({ mode: 'emergent' });
        expect(s.g3.expected).toBe(false);
        expect(s.trip.expected).toBe(false);
        expect(s.unused).toEqual([]);
    });

    it('a different G3 cell set or reason stays red', () => {
        expect(the83({ livenessRows: [fail(DONJA), pass(GORNJA)] }).g3.expected).toBe(false);
        expect(the83({ livenessRows: [fail(VOZUCA), fail(DONJA), fail(GORNJA)] }).g3.expected).toBe(false);
        expect(the83({ livenessRows: [fail(DONJA, 'farz_not_started_in_window'), fail(GORNJA)] }).g3.expected).toBe(false);
    });

    it('a second tripped leg, or a different held set, stays tripped', () => {
        expect(the83({ trips: [HELD_LEG, '2 Farz cells fell early (bound 1)'] }).trip.expected).toBe(false);
        expect(the83({ trips: ['2 Farz cells fell early (bound 1)'], heldOsids: [VOZUCA, SPRECA, DONJA] }).trip.expected).toBe(false);
        expect(the83({ heldOsids: [VOZUCA, DONJA] }).trip.expected).toBe(false);
        expect(the83({ heldOsids: [VOZUCA] , trips: ['1 Farz cells RBiH at w188 (bound 3)'] }).trip.expected).toBe(false);
    });

    it('an entry that does not fire is reported unused', () => {
        const s = the83({ livenessRows: [pass(DONJA), pass(GORNJA)], trips: [], heldOsids: [VOZUCA, SPRECA, DONJA, GORNJA] });
        expect(s.g3.expected).toBe(false);
        expect(s.trip.expected).toBe(false);
        expect(s.unused.map((x: { ruling: string }) => x.ruling)).toEqual(['§83']);
    });

    it('the verify tool releases G3 and the tripwire only on the exact match and never prints them as a pass', () => {
        const src = readFileSync(new URL('../tools/verify_checkpoints.cjs', import.meta.url), 'utf8');
        expect(src).toMatch(/const farzX = splitFarzExpectedRed\(\{ mode: farzMode, livenessRows: liveness\.rows, trips, heldOsids \}\);/);
        expect(src).toMatch(/if \(!liveness\.ok && !farzX\.g3\.expected\) farzGateBroken\+\+;/);
        expect(src).toMatch(/const tripped = trips\.length > 0 && !farzX\.trip\.expected && FARZ_GUARD_ENFORCED;/);
        expect(src).toMatch(/RED-EXPECTED \$\{r\.reason\}[^\n]*NOT green/);
        expect(src).toMatch(/RED-EXPECTED: \$\{trips\[0\]\}[^\n]*NOT within bounds/);
        expect(src).toMatch(/RED-EXPECTED, owned by an engine row \(§83, FARZ-NEVER-LAUNCHES\); NOT green/);
    });
});
