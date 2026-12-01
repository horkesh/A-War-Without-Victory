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
    it('§89/§165: no G1 entry remains (PLANNER-LOCKOUT\'s merge pair pl2 fires no G1 row), and the empty list is frozen', () => {
        expect(gate.G1_EXPECTED_RED).toEqual([]);
        expect(gate.expectedRedFor('G1', 'historical')).toEqual([]);
        expect(gate.expectedRedFor('G1', 'emergent')).toEqual([]);
        expect(Object.isFrozen(gate.G1_EXPECTED_RED)).toBe(true);
        // With the live list, the formerly standing Lopare row is an unexpected G1 red again.
        expect(gate.splitG1ExpectedRed([row('op:lopare:jablanica_2', 169)], { mode: 'historical' }).unexpected).toHaveLength(1);
    });

    it('the matcher on the deleted §125.3 Lopare standing reading as a fixture (historical only, t166-170, 2nd Corps)', () => {
        // DELETED from EXPECTED_RED under §89 (§165, PLANNER-LOCKOUT #944); kept here as the record.
        const LOPARE_STANDING_125 = [{
            gate: 'G1', mode: 'historical', cell: 'op:lopare:jablanica_2', turn: 169,
            operation: 'arbih_2nd_corps:Operacija Magla 2:t166', corps: 'arbih_2nd_corps', window: [166, 170],
            recorded: '2026-11-30', ruling: '§125.3 (§6 sitting, unanimous)', row: 'G1-LOPARE-STANDING (knife-edge on main; freeze D4)',
        }];
        const with125 = (rows: Array<ReturnType<typeof row>>, mode: string) =>
            gate.splitG1ExpectedRed(rows, { mode, expected: LOPARE_STANDING_125 });
        // MULTI-AXIS A's pair mxa3 fired exactly this row: it was red-expected, never green.
        const hist = with125([row('op:lopare:jablanica_2', 169, 'arbih_1st_olovo')], 'historical');
        expect(hist.matched).toHaveLength(1);
        expect(hist.unexpected).toEqual([]);
        // The same capture in emergent mode, at another turn, or at another cell stays an unexpected G1 red.
        expect(with125([row('op:lopare:jablanica_2', 169)], 'emergent').unexpected).toHaveLength(1);
        expect(with125([row('op:lopare:jablanica_2', 175)], 'historical').unexpected).toHaveLength(1);
        expect(with125([row('op:kalesija:gojcin_2', 169)], 'historical').unexpected).toHaveLength(1);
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

    describe('§133.3: the re-keyed (widened) Lopare entry: cell, corps and the PR\'s own cross-over', () => {
        const LOPARE = 'op:lopare:jablanica_2';
        const HASH = 'c471c1dc48ec19eb';
        const wide = {
            gate: 'G1', mode: 'historical', cell: LOPARE, turn: 172, window: [160, 188], corps: 'arbih_2nd_corps',
            operation: 'arbih_2nd_corps:Operacija Kalem 2:t170', mechanism: 'knife-edge on main (fixture)',
            crossover: { from_w: [104, 156], at_w: 176, pr_hash: HASH, main_hash: HASH, replay: 'hash-equal' },
            expires: 'freeze_candidate', recorded: '2026-11-30', ruling: '§133.3 (fixture)', row: 'G1-LOPARE-STANDING',
        };
        const at = (turn: number, attacker = 'arbih_116th_mountain', expected: unknown[] = [wide], mode = 'historical') =>
            gate.splitG1ExpectedRed([row(LOPARE, turn, attacker)], { mode, corpsOf, expected });
        const throwsWith = (patch: Record<string, unknown>, re: RegExp) =>
            expect(() => gate.splitG1ExpectedRed([], { mode: 'historical', expected: [{ ...wide, ...patch }] })).toThrow(re);

        it('matches a 2nd Corps capture at any turn from t160 to t188, whatever the operation is called', () => {
            for (const t of [160, 169, 172, 188]) expect(at(t).matched).toHaveLength(1);
            expect(at(172).matched[0].entry.operation).toBe('arbih_2nd_corps:Operacija Kalem 2:t170'); // recorded, not matched
        });

        it('another corps, the emergent run, another cell or a second capture in one run stays an unexpected red', () => {
            expect(at(172, 'b3').unexpected).toHaveLength(1);
            expect(at(172, 'arbih_116th_mountain', [wide], 'emergent').unexpected).toHaveLength(1);
            expect(gate.splitG1ExpectedRed([row('op:kalesija:gojcin_2', 172)], { mode: 'historical', corpsOf, expected: [wide] }).unexpected).toHaveLength(1);
            const twice = gate.splitG1ExpectedRed([row(LOPARE, 170), row(LOPARE, 176, 'b2')], { mode: 'historical', corpsOf, expected: [wide] });
            expect(twice.matched).toHaveLength(1);
            expect(twice.unexpected).toHaveLength(1);
        });

        it('a widened entry without a valid w156 cross-over, a corps, its bounds or the expiry marker throws', () => {
            throwsWith({ crossover: undefined }, /cross-over record/);
            throwsWith({ crossover: { ...wide.crossover, from_w: [104] } }, /w156/);
            throwsWith({ crossover: { ...wide.crossover, main_hash: '0123456789abcdef' } }, /does not replay/);
            throwsWith({ crossover: { ...wide.crossover, replay: 'rows-equal' } }, /replay_note/);
            throwsWith({ window: [159, 188] }, /inside \[160, 188\]/);
            throwsWith({ window: [160, 189] }, /inside \[160, 188\]/);
            throwsWith({ corps: undefined }, /corps/);
            throwsWith({ expires: undefined }, /freeze_candidate/);
            expect(() => gate.assertExpectable([{ ...wide, crossover: undefined }])).toThrow(/cross-over record/);
        });

        it('a rows-equal record with its replay_note (the w104 result named there) is accepted', () => {
            const rows = { ...wide, crossover: { ...wide.crossover, pr_hash: '0123456789abcdef', replay: 'rows-equal',
                replay_note: 'w156: same capture row (cell, turn, attacker, defender, 4 brigades); w104: replays' } };
            expect(at(172, 'arbih_116th_mountain', [rows]).matched).toHaveLength(1);
        });

        it('a narrow (five-week) window needs no cross-over, so main\'s §125.3 entry stays valid until a pair fires it', () => {
            expect(() => gate.assertExpectable([{ ...wide, window: [166, 170], turn: 169, crossover: undefined, expires: undefined }])).not.toThrow();
        });
    });

    it('an entry that does not fire is reported unused (stale records stay visible)', () => {
        const s = split([], 'historical');
        expect(s.unused.map((x: { cell: string }) => x.cell)).toEqual([KASTIJELJ]);
        expect(split([], 'emergent').unused).toEqual([]);
    });

    it('the verify tool breaks G1 only on unexpected rows and never prints the expected one as a pass', () => {
        const src = readFileSync(new URL('../tools/verify_checkpoints.cjs', import.meta.url), 'utf8');
        expect(src).toMatch(/const g1 = splitG1ExpectedRed\(eastRows, \{ mode: farzMode, corpsOf \}\);/);
        // §148.2: the rows left after EXPECTED_RED go through G1_RECORDED; what remains breaks G1.
        expect(src).toMatch(/const g1Rec = splitG1Recorded\(g1\.unexpected\.map\(withOpCorps\), \{ mode: farzMode, corpsOf \}\);/);
        expect(src).toMatch(/if \(g1Rec\.unexpected\.length > 0\) \{\s*farzGateBroken\+\+;/);
        expect(src).toMatch(/RED-EXPECTED t\$\{r\.turn\}[^\n]*NOT green/);
        expect(src).toMatch(/G1 RED-EXPECTED: \$\{g1\.matched\.length\}[^\n]*G1 is NOT green/);
        expect(src).not.toMatch(/eastRows\.length === 0\) console\.log\([^\n]*\n\s*else \{\s*farzGateBroken\+\+;/);
    });
});
