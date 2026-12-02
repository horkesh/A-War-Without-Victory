import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

// Ruling §133 (2026-11-30; Fable consult 18 appendix A, B7): readings main gave up to a fix are LISTED,
// not scored. CHECKPOINT_ATTRIBUTED, shaped like IDLE_ATTRIBUTED, adds one to a checkpoint's reading
// for each listed cell the run misses there with the listed controller. The gate prints raw,
// attributed and net, and reports ATTRIBUTED, never green. A listed cell the run matches adds nothing
// and is reported unused (§89). Jitter never enters (§131: Čardak is never listed).
const require = createRequire(import.meta.url);
const ca = require('../tools/lib/checkpoint_attributed.cjs');
const ia = require('../tools/lib/idle_attributed.cjs');

// P2-F3 (§134.3, §89): donji_vakuf_2 and oborci_2 match the reference once the homeland last stand
// is deleted, so their entries are deleted; Jemanlići and Korenići stay listed.
const DV = ['op:donji_vakuf:jemanlici', 'op:donji_vakuf:korenici'];
const BADIC = 'op:bosanska_krupa:veliki_badic';
const ENTRY = Object.freeze({
    cell: 'op:donji_vakuf:oborci_2', mode: 'historical', checkpoints: ['jan1993'], controller: 'RBiH',
    ruling: '§133', pr: 'LEDGER', mechanism: 'main held it only through the stalled Usjek', recorded: '2026-11-30',
});
// Main's sp2 at jan1993: every listed cell is painted RS and the run shows RBiH.
const mainLookup = (cell: string) => ({ sim: 'RBiH', painted: 'RS', cell });

describe('CHECKPOINT_ATTRIBUTED (§133, Fable 18 B7): listed cells main gave up to a fix', () => {
    it('is EMPTY at the freeze candidate (§117 D, §170: B re-derived from the control arms, read raw)', () => {
        expect(Object.isFrozen(ca.CHECKPOINT_ATTRIBUTED)).toBe(true);
        expect(ca.CHECKPOINT_ATTRIBUTED).toEqual([]);
        expect(ca.splitCheckpointAttributed(mainLookup, { mode: 'historical', checkpoint: 'jan1993' }).attributed).toBe(0);
    });

    it('keeps the three §133 cells as retired fixtures, at jan1993 / apr1994 / apr1995, RBiH, both modes, frozen', () => {
        expect(Object.isFrozen(ca.CHECKPOINT_ATTRIBUTED_RETIRED)).toBe(true);
        const keys = ca.CHECKPOINT_ATTRIBUTED_RETIRED.map((x: { cell: string; mode: string }) => `${x.mode}:${x.cell}`);
        const want = ['historical', 'emergent'].flatMap((m) => [...DV, BADIC].map((c) => `${m}:${c}`));
        expect([...keys].sort()).toEqual([...want].sort());
        for (const x of ca.CHECKPOINT_ATTRIBUTED_RETIRED) {
            expect(Object.isFrozen(x)).toBe(true);
            expect(x).toMatchObject({ checkpoints: ['jan1993', 'apr1994', 'apr1995'], controller: 'RBiH', recorded: '2026-11-30' });
            expect(x.ruling).toMatch(/§133/);
        }
        // Čardak is jitter (§131) and never listed.
        expect(keys.some((k: string) => k.includes('cardak'))).toBe(false);
    });

    it('a listed cell that the run misses with the listed controller adds one', () => {
        const s = ca.splitCheckpointAttributed(mainLookup, { mode: 'historical', checkpoint: 'jan1993', entries: [ENTRY] });
        expect(s.attributed).toBe(1);
        expect(s.matched.map((m: { cell: string }) => m.cell)).toEqual(['op:donji_vakuf:oborci_2']);
        expect(s.unused).toEqual([]);
    });

    it('a listed cell that the run matches adds nothing and is flagged unused', () => {
        const s = ca.splitCheckpointAttributed(() => ({ sim: 'RS', painted: 'RS' }), { mode: 'historical', checkpoint: 'jan1993', entries: [ENTRY] });
        expect(s.attributed).toBe(0);
        expect(s.unused).toEqual([ENTRY]);
    });

    it('an unlisted miss adds nothing, and so does a listed miss in another mode, checkpoint or controller', () => {
        const unlisted = ca.splitCheckpointAttributed(
            (cell: string) => (cell === 'op:zavidovici:cardak_2' ? { sim: 'RS', painted: 'RBiH' } : { sim: 'RS', painted: 'RS' }),
            { mode: 'historical', checkpoint: 'jan1993', entries: [ENTRY] },
        );
        expect(unlisted.attributed).toBe(0);
        expect(ca.splitCheckpointAttributed(mainLookup, { mode: 'emergent', checkpoint: 'jan1993', entries: [ENTRY] }).attributed).toBe(0);
        expect(ca.splitCheckpointAttributed(mainLookup, { mode: 'historical', checkpoint: 'oct1995', entries: [ENTRY] }).attributed).toBe(0);
        const other = ca.splitCheckpointAttributed(() => ({ sim: 'HRHB', painted: 'RS' }), { mode: 'historical', checkpoint: 'jan1993', entries: [ENTRY] });
        expect(other.attributed).toBe(0);
        expect(other.otherController).toHaveLength(1);
    });

    it('P2-F3 (pf1) reads jan1993 raw 688, attributed 3, net 691; a net of 687 still fails against 688', () => {
        for (const mode of ['historical', 'emergent']) {
            const s = ca.splitCheckpointAttributed(mainLookup, { mode, checkpoint: 'jan1993', entries: ca.CHECKPOINT_ATTRIBUTED_RETIRED });
            expect(s.attributed).toBe(3);
            expect(ca.evaluateCheckpointNet({ raw: 688, attributed: s.attributed, floor: 688 })).toEqual({ net: 691, ok: true });
        }
        expect(ca.evaluateCheckpointNet({ raw: 682, attributed: 5, floor: 688 })).toEqual({ net: 687, ok: false });
        expect(ca.evaluateCheckpointNet({ raw: 687, attributed: 0, floor: 688 })).toEqual({ net: 687, ok: false });
        expect(ca.evaluateCheckpointNet({ raw: null, attributed: 5, floor: 688 }).ok).toBe(false);
    });

    it('replays control from the flip log exactly as verify_checkpoints does', () => {
        const save = {
            political: {
                initial_political_controllers: { a: 'RS', b: 'RBiH' },
                control_events: [{ turn: 40, settlement_id: 'a', to: 'RBiH' }, { turn: 3, settlement_id: 'b', to: 'RS' }],
            },
        };
        expect(ca.controllersAt(save, 39)).toEqual({ a: 'RS', b: 'RS' });
        expect(ca.controllersAt(save, 40)).toEqual({ a: 'RBiH', b: 'RS' });
    });

    it('rejects malformed entries', () => {
        expect(() => ca.assertCheckpointAttributable([{ ...ENTRY, mode: 'live' }])).toThrow(/mode/);
        expect(() => ca.assertCheckpointAttributable([{ ...ENTRY, checkpoints: [] }])).toThrow(/checkpoints/);
        expect(() => ca.assertCheckpointAttributable([{ ...ENTRY, checkpoints: ['jun1992'] }])).toThrow(/checkpoints/);
        expect(() => ca.assertCheckpointAttributable([{ ...ENTRY, controller: 'JNA' }])).toThrow(/controller/);
        expect(() => ca.assertCheckpointAttributable([{ ...ENTRY, mechanism: '' }])).toThrow(/mechanism/);
        expect(() => ca.assertCheckpointAttributable([ENTRY, ENTRY])).toThrow(/one entry/);
    });

    it('IDLE_ATTRIBUTED keeps Operation Donji Vakuf (vrs_1st_krajina) week 39 only, both modes (§120, §133; P2-F3 narrows it under §89)', () => {
        const dv = ia.IDLE_ATTRIBUTED_RETIRED.filter((x: { op: string }) => x.op === 'Operation Donji Vakuf');
        expect(dv.map((x: { mode: string }) => x.mode)).toEqual(['historical', 'emergent']);
        for (const x of dv) expect(x).toMatchObject({ weeks: [39], corps: 'vrs_1st_krajina' });
        // Weeks 37, 40 and 41 no longer subtract: Krupa 3 + Donji Vakuf 1 attributed.
        const rows = [6, 7, 8].map((week) => ({ week, op: 'Bosanska Krupa Takeover', corps: 'vrs_2nd_krajina' }))
            .concat([37, 39, 40, 41].map((week) => ({ week, op: 'Operation Donji Vakuf', corps: 'vrs_1st_krajina' })));
        for (const mode of ['historical', 'emergent']) {
            const s = ia.splitIdleAttributed(rows, { mode, entries: ia.IDLE_ATTRIBUTED_RETIRED });
            expect(s.attributed).toBe(4);
            expect(ia.evaluateIdleNet({ raw: 43, attributed: s.attributed, max: 40 })).toEqual({ net: 39, ok: true });
        }
    });

    it('the health gate checks each checkpoint on its NET, prints ATTRIBUTED never green, and reports unused cells', () => {
        const src = readFileSync(new URL('../tools/engine_health_gate.cjs', import.meta.url), 'utf8');
        expect(src).toMatch(/require\('\.\/lib\/checkpoint_attributed\.cjs'\)/);
        expect(src).toMatch(/const cpNet = evaluateCheckpointNet\(\{ raw: got, attributed: cpX\.attributed, floor \}\);/);
        expect(src).toMatch(/cpCheck\(`checkpoint_\$\{key\}`/);
        expect(src).toMatch(/cpCheck\('matched_osids'/);
        expect(src).toMatch(/ATTRIBUTED \$\{cpX\.attributed\} — NOT green/);
        expect(src).toMatch(/\[ATTRIBUTED-UNUSED\] cell[^\n]*under §89 the PR deletes it/);
    });
});
