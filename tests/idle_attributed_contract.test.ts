import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

// Ruling §126 (2026-11-30; Fable 17 appendix A B4/B5, §125.1): the engine-health gate's idle ceiling
// subtracts only IDLE_ATTRIBUTED op-weeks that match exactly on the run's path, prints raw,
// attributed and net, and reports ATTRIBUTED, never green. The list landed EMPTY; the PR a ruling
// attributes weeks to adds its own entry (MULTI-AXIS A: Krupa Takeover, §126.1). An entry with no matching week is unused (§89 deletes it).
const require = createRequire(import.meta.url);
const ia = require('../tools/lib/idle_attributed.cjs');

const KRUPA = Object.freeze({
    op: 'Bosanska Krupa Takeover', mode: 'historical', weeks: [6, 7, 8],
    ruling: '§126', pr: 'MULTI-AXIS-SCOPE A', mechanism: 'main wins w3 only under the per-faction count', recorded: '2026-11-30',
});
const idle = (week: number, op = 'Bosanska Krupa Takeover', corps = 'vrs_2nd_krajina') => ({ week, op, corps });

describe('IDLE_ATTRIBUTED (§126): exact-path attribution of idle op-weeks', () => {
    it('is EMPTY at the freeze candidate (§117 D, §170: B re-derived from the control arms, read raw)', () => {
        expect(Object.isFrozen(ia.IDLE_ATTRIBUTED)).toBe(true);
        expect(ia.IDLE_ATTRIBUTED).toEqual([]);
        expect(ia.splitIdleAttributed([idle(6), idle(7), idle(8)], { mode: 'historical' }).attributed).toBe(0);
    });

    it('keeps MULTI-AXIS A\'s Krupa Takeover rows (§126.1) and the ledger\'s Operation Donji Vakuf rows (§133) as retired fixtures, hist and emer, frozen', () => {
        expect(Object.isFrozen(ia.IDLE_ATTRIBUTED_RETIRED)).toBe(true);
        expect(ia.IDLE_ATTRIBUTED_RETIRED.map((x: { op: string; mode: string }) => `${x.op}:${x.mode}`)).toEqual([
            'Bosanska Krupa Takeover:historical', 'Bosanska Krupa Takeover:emergent',
            'Operation Donji Vakuf:historical', 'Operation Donji Vakuf:emergent',
        ]);
        for (const x of ia.IDLE_ATTRIBUTED_RETIRED.filter((e: { op: string }) => e.op === 'Bosanska Krupa Takeover')) {
            expect(Object.isFrozen(x)).toBe(true);
            expect(x).toMatchObject({
                op: 'Bosanska Krupa Takeover', weeks: [6, 7, 8], corps: 'vrs_2nd_krajina',
                ruling: '§126.1', pr: 'MULTI-AXIS-SCOPE A', recorded: '2026-11-30',
            });
        }
        // The mxa3 path (both modes): raw 43, these three weeks attributed, net 40 at the ceiling.
        for (const mode of ['historical', 'emergent']) {
            const s = ia.splitIdleAttributed([idle(6), idle(7), idle(8)], { mode, entries: ia.IDLE_ATTRIBUTED_RETIRED });
            expect(s.attributed).toBe(3);
            expect(ia.evaluateIdleNet({ raw: 43, attributed: s.attributed, max: 40 })).toEqual({ net: 40, ok: true });
        }
        // Another corps running an op of the same name is never attributed.
        expect(ia.splitIdleAttributed([idle(6, 'Bosanska Krupa Takeover', 'vrs_1st_krajina')], { mode: 'historical', entries: ia.IDLE_ATTRIBUTED_RETIRED }).attributed).toBe(0);
    });

    it('an exact match subtracts: op, mode and week all match', () => {
        const s = ia.splitIdleAttributed([idle(6), idle(7), idle(8), idle(20, 'Operacija Kalem')], { mode: 'historical', entries: [KRUPA] });
        expect(s.attributed).toBe(3);
        expect(s.unused).toEqual([]);
        expect(s.unmatchedWeeks).toEqual([]);
        expect(s.matched.map((m: { week: number }) => m.week)).toEqual([6, 7, 8]);
    });

    it('a non-match subtracts nothing and the entry is flagged unused', () => {
        const otherWeeks = ia.splitIdleAttributed([idle(9), idle(10)], { mode: 'historical', entries: [KRUPA] });
        expect(otherWeeks.attributed).toBe(0);
        expect(otherWeeks.unused).toEqual([KRUPA]);
        const otherOp = ia.splitIdleAttributed([idle(6, 'Operacija Kalem')], { mode: 'historical', entries: [KRUPA] });
        expect(otherOp.attributed).toBe(0);
        const otherMode = ia.splitIdleAttributed([idle(6), idle(7), idle(8)], { mode: 'emergent', entries: [KRUPA] });
        expect(otherMode.attributed).toBe(0);
        expect(otherMode.unused).toEqual([]);
    });

    it('a partial match subtracts only the matching weeks and reports the rest', () => {
        const s = ia.splitIdleAttributed([idle(6), idle(8)], { mode: 'historical', entries: [KRUPA] });
        expect(s.attributed).toBe(2);
        expect(s.unmatchedWeeks.map((u: { weeks: number[] }) => u.weeks)).toEqual([[7]]);
    });

    it('a named corps must match too, and a row is attributed at most once', () => {
        const withCorps = { ...KRUPA, corps: 'vrs_2nd_krajina' };
        expect(ia.splitIdleAttributed([idle(6, 'Bosanska Krupa Takeover', 'vrs_1st_krajina')], { mode: 'historical', entries: [withCorps] }).attributed).toBe(0);
        expect(ia.splitIdleAttributed([idle(6), idle(6)], { mode: 'historical', entries: [KRUPA] }).attributed).toBe(1);
    });

    it('the net still fails at 41 against a ceiling of 40, and passes at 40', () => {
        expect(ia.evaluateIdleNet({ raw: 44, attributed: 3, max: 40 })).toEqual({ net: 41, ok: false });
        expect(ia.evaluateIdleNet({ raw: 43, attributed: 3, max: 40 })).toEqual({ net: 40, ok: true });
        expect(ia.evaluateIdleNet({ raw: null, attributed: 0, max: 40 }).ok).toBe(false);
    });

    it('rejects malformed entries', () => {
        expect(() => ia.assertAttributable([{ ...KRUPA, mode: 'live' }])).toThrow(/mode/);
        expect(() => ia.assertAttributable([{ ...KRUPA, weeks: [] }])).toThrow(/weeks/);
        expect(() => ia.assertAttributable([{ ...KRUPA, weeks: [6, 6] }])).toThrow(/duplicate/);
        expect(() => ia.assertAttributable([{ ...KRUPA, ruling: '' }])).toThrow(/ruling/);
        expect(() => ia.assertAttributable([KRUPA, KRUPA])).toThrow(/one entry/);
    });

    it('reads idle rows exactly as the engine counts them (operation_diagnostics with idle_execution_week)', () => {
        const lines = [
            JSON.stringify({ week_index: 6, operation_diagnostics: [
                { operation_name: 'Bosanska Krupa Takeover', corps_id: 'vrs_2nd_krajina', idle_execution_week: 'stationary' },
                { operation_name: 'Operacija Kalem', corps_id: 'arbih_3rd_corps', idle_execution_week: null },
            ] }),
            JSON.stringify({ week_index: 7, operation_diagnostics: [
                { operation_name: 'Bosanska Krupa Takeover', corps_id: 'vrs_2nd_krajina', idle_execution_week: 'masked_by_march' },
            ] }),
            '',
        ];
        expect(ia.idleRowsFromWeeklyLines(lines)).toEqual([idle(6), idle(7)]);
    });

    it('the health gate checks the NET, prints ATTRIBUTED never green, and reports unused entries', () => {
        const src = readFileSync(new URL('../tools/engine_health_gate.cjs', import.meta.url), 'utf8');
        expect(src).toMatch(/require\('\.\/lib\/idle_attributed\.cjs'\)/);
        expect(src).toMatch(/const idleNet = evaluateIdleNet\(\{ raw: got, attributed: idleX\.attributed, max: band\.idle_execution_ops_max \}\);/);
        expect(src).toMatch(/'idle_execution_ops',\s*\n\s*idleNet\.ok,/);
        expect(src).toMatch(/ATTRIBUTED \$\{idleX\.attributed\} — NOT green/);
        expect(src).toMatch(/\[ATTRIBUTED-UNUSED\][^\n]*under §89 the PR deletes it/);
    });
});
