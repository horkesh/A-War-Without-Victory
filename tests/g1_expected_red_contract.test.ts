import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

// Orchestrator ruling §77 (2026-11-28; §6 panel (b) 4/4) recorded ONE dated, single-cell G1
// EXPECTED-RED, op:sekovici:kastijelj_2 at week 176 in the historical run, owned by the engine row
// DRINA-HOME-DEFENCE. DRINA fix 1 (§79, §83) ends that fall in both modes, so the entry EXPIRED and
// no G1 entry remains. Since §84 every gate shares one EXPECTED_RED list and one shape
// ({ gate, mode, cell, turn, recorded, ruling, row }). The G1 matcher stays and is tested on the
// expired entry as a fixture: it never reads as "G1 green", and any other G1 row still turns G1 red.
const require = createRequire(import.meta.url);
const gate = require('../tools/lib/farz_objective_gate.cjs');

const KASTIJELJ = 'op:sekovici:kastijelj_2';
const CORPS: Record<string, string> = {
    arbih_116th_mountain: 'arbih_2nd_corps', b3: 'arbih_3rd_corps', b2: 'arbih_2nd_corps',
};
const corpsOf = (id: string) => CORPS[id] ?? null;
const row = (osid: string, turn: number, attacker = 'arbih_116th_mountain') => ({ osid, turn, attacker });
const EXPIRED_77 = [{
    gate: 'G1', mode: 'historical', cell: KASTIJELJ, turn: 176,
    recorded: '2026-11-28', ruling: '§77', row: 'DRINA-HOME-DEFENCE',
}];
const split = (rows: Array<ReturnType<typeof row>>, mode: string) => gate.splitG1ExpectedRed(rows, { mode, corpsOf, expected: EXPIRED_77 });

describe('G1 expected-red (§77)', () => {
    it('the §77 entry has expired (DRINA fix 1, §83); the G1 entries are the §6 standing readings: Lopare (§125.3, historical only) and Gojčin (§126.3, both modes), frozen', () => {
        expect(gate.G1_EXPECTED_RED.map((x: { mode: string; cell: string; turn: number }) => `${x.mode}:${x.cell}:t${x.turn}`))
            .toEqual(['historical:op:lopare:jablanica_2:t169', 'historical:op:kalesija:gojcin_2:t163', 'emergent:op:kalesija:gojcin_2:t163']);
        expect(gate.expectedRedFor('G1', 'emergent').map((x: { cell: string }) => x.cell)).toEqual(['op:kalesija:gojcin_2']);
        expect(Object.isFrozen(gate.G1_EXPECTED_RED)).toBe(true);
        for (const g of gate.G1_EXPECTED_RED.filter((x: { cell: string }) => x.cell === 'op:kalesija:gojcin_2')) {
            expect(g).toMatchObject({ corps: 'arbih_2nd_corps', window: [160, 176], ruling: '§125.3, §126.3 (§6 sitting, unanimous)' });
        }
        // RESERVE's pair rsv1 fires Gojčin at t163 by the 116th (2nd Corps) in both modes: red-expected.
        for (const mode of ['historical', 'emergent']) {
            const g = gate.splitG1ExpectedRed([row('op:kalesija:gojcin_2', 163)], { mode, corpsOf });
            expect(g.matched).toHaveLength(1);
            expect(g.unexpected).toEqual([]);
        }
        // Another corps, or a turn outside t160-176, stays an unexpected G1 red.
        expect(gate.splitG1ExpectedRed([row('op:kalesija:gojcin_2', 163, 'b3')], { mode: 'emergent', corpsOf }).unexpected).toHaveLength(1);
        expect(gate.splitG1ExpectedRed([row('op:kalesija:gojcin_2', 177)], { mode: 'emergent', corpsOf }).unexpected).toHaveLength(1);
        const [lopare] = gate.G1_EXPECTED_RED;
        expect(lopare).toMatchObject({ corps: 'arbih_2nd_corps', window: [166, 170], ruling: '§125.3 (§6 sitting, unanimous)' });
        // MULTI-AXIS A's pair mxa3 fires exactly this row: it is red-expected, never green.
        const hist = gate.splitG1ExpectedRed([row('op:lopare:jablanica_2', 169, 'arbih_1st_olovo')], { mode: 'historical' });
        expect(hist.matched).toHaveLength(1);
        expect(hist.unexpected).toEqual([]);
        // The same capture in emergent mode, at another turn, or at another cell stays an unexpected G1 red.
        expect(gate.splitG1ExpectedRed([row('op:lopare:jablanica_2', 169)], { mode: 'emergent' }).unexpected).toHaveLength(1);
        expect(gate.splitG1ExpectedRed([row('op:lopare:jablanica_2', 175)], { mode: 'historical' }).unexpected).toHaveLength(1);
        // (Gojčin is a standing entry itself since §126.3, so another cell is shown by Kastijelj.)
        expect(gate.splitG1ExpectedRed([row(KASTIJELJ, 169)], { mode: 'historical' }).unexpected).toHaveLength(1);
    });

    it('with the list empty, the Kastijelj fall at week 176 is an unexpected G1 red again', () => {
        const s = gate.splitG1ExpectedRed([row(KASTIJELJ, 176)], { mode: 'historical', corpsOf, expected: [] });
        expect(s.matched).toEqual([]);
        expect(s.unexpected.map((r: { osid: string }) => r.osid)).toEqual([KASTIJELJ]);
        expect(s.unused).toEqual([]);
    });

    it('the matcher (on the expired entry as a fixture): Kastijelj w176 by the 2nd Corps in hist is red-expected', () => {
        const s = split([row(KASTIJELJ, 176)], 'historical');
        expect(s.matched.map((r: { osid: string }) => r.osid)).toEqual([KASTIJELJ]);
        expect(s.unexpected).toEqual([]);
        expect(s.unused).toEqual([]);
    });

    it('a second G1 cell still turns G1 red', () => {
        const s = split([row(KASTIJELJ, 176), row('op:sekovici:sekovici_2', 180)], 'historical');
        expect(s.matched).toHaveLength(1);
        expect(s.unexpected.map((r: { osid: string }) => r.osid)).toEqual(['op:sekovici:sekovici_2']);
    });

    it('the same cell in another week, or in the emergent run, stays red; entries of another gate never match G1', () => {
        const otherWeek = split([row(KASTIJELJ, 175)], 'historical');
        const emergent = split([row(KASTIJELJ, 176)], 'emergent');
        const otherGate = gate.splitG1ExpectedRed([row(KASTIJELJ, 176)], {
            mode: 'historical', corpsOf, expected: [{ ...EXPIRED_77[0], gate: 'G3' }],
        });
        for (const s of [otherWeek, emergent, otherGate]) {
            expect(s.matched).toEqual([]);
            expect(s.unexpected).toHaveLength(1);
        }
    });

    it('the entry covers one capture only: a retake of the same cell in the same week is red', () => {
        const s = split([row(KASTIJELJ, 176), row(KASTIJELJ, 176, 'b2')], 'historical');
        expect(s.matched).toHaveLength(1);
        expect(s.unexpected).toHaveLength(1);
    });

    it('§126.2: a standing entry with window [166, 170] and a corps matches inside the window, for that corps only', () => {
        const LOPARE = 'op:lopare:jablanica_2';
        const standing = [{
            gate: 'G1', mode: 'historical', cell: LOPARE, turn: 169, window: [166, 170], corps: 'arbih_2nd_corps',
            recorded: '2026-11-30', ruling: '§125.3', row: 'G1-LOPARE-STANDING',
        }];
        const at = (turn: number, attacker = 'arbih_116th_mountain') => gate.splitG1ExpectedRed([row(LOPARE, turn, attacker)], { mode: 'historical', corpsOf, expected: standing });
        for (const t of [166, 168, 169, 170]) expect(at(t).matched).toHaveLength(1);
        for (const t of [165, 171]) expect(at(t).unexpected).toHaveLength(1);
        expect(at(169, 'b3').unexpected).toHaveLength(1); // the 3rd Corps is not the entry's corps
        expect(gate.splitG1ExpectedRed([row(LOPARE, 169)], { mode: 'emergent', corpsOf, expected: standing }).unexpected).toHaveLength(1);
        expect(gate.splitG1ExpectedRed([row('op:kalesija:gojcin_2', 169)], { mode: 'historical', corpsOf, expected: standing }).unexpected).toHaveLength(1);
        // A malformed window, or a turn outside its own window, is rejected.
        expect(() => gate.splitG1ExpectedRed([], { mode: 'historical', expected: [{ ...standing[0], window: [170, 166] }] })).toThrow(/window/);
        expect(() => gate.splitG1ExpectedRed([], { mode: 'historical', expected: [{ ...standing[0], turn: 175 }] })).toThrow(/outside window/);
    });

    it('an entry that does not fire is reported unused (stale records stay visible)', () => {
        const s = split([], 'historical');
        expect(s.unused.map((x: { cell: string }) => x.cell)).toEqual([KASTIJELJ]);
        expect(split([], 'emergent').unused).toEqual([]);
    });

    it('the verify tool breaks G1 only on unexpected rows and never prints the expected one as a pass', () => {
        const src = readFileSync(new URL('../tools/verify_checkpoints.cjs', import.meta.url), 'utf8');
        expect(src).toMatch(/const g1 = splitG1ExpectedRed\(eastRows, \{ mode: farzMode, corpsOf \}\);/);
        expect(src).toMatch(/if \(g1\.unexpected\.length > 0\) \{\s*farzGateBroken\+\+;/);
        expect(src).toMatch(/RED-EXPECTED t\$\{r\.turn\}[^\n]*NOT green/);
        expect(src).toMatch(/G1 RED-EXPECTED: \$\{g1\.matched\.length\}[^\n]*G1 is NOT green/);
        expect(src).not.toMatch(/eastRows\.length === 0\) console\.log\([^\n]*\n\s*else \{\s*farzGateBroken\+\+;/);
    });
});
