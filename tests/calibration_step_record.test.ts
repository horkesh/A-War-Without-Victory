import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// The calibration pass's step record (Fable consult 25 appendix B; ruling §176). The 188-week runs are not CI
// tests: lane B s60 measured that on the frozen tree the four runs land on the pins below. These tests pin the
// frozen hashes and B, and check the record's reads on small synthetic runs.

const require = createRequire(import.meta.url);
const sr = require('../tools/calibration_arms/step_record.cjs');
const arms = require('../tools/calibration_arms/standing_arms.cjs');
const ROOT = new URL('..', import.meta.url);

describe('step record pins', () => {
    it('pins the four frozen hashes, matching the standing arm pair', () => {
        expect(sr.RUNS).toEqual(['hist', 'emer', 'k_rate_emer', 'k_bfsd_hist']);
        expect(sr.FROZEN).toEqual({ hist: '542ff63d36c62473', emer: '1560fdeddaba4826', k_rate_emer: '9d0720467f97b433', k_bfsd_hist: '4b1cdcd09977ac74' });
        for (const p of arms.STANDING_PAIR) expect(sr.FROZEN[`${p.arm}_${p.mode}`]).toBe(p.final_state_hash);
        expect(sr.B).toEqual({ floors: { jan1993: 686, apr1994: 679, apr1995: 674, oct1995: 623 }, battles: { hist: 380, emer: 382 } });
        expect(sr.CHECK_WEEKS).toEqual([43, 104, 156, 188]);
    });

    it('every protected read has a known kind, a label and a source line', () => {
        const pr = JSON.parse(readFileSync(new URL('tools/calibration_arms/protected_reads.json', ROOT), 'utf8')).reads;
        expect(pr.length).toBeGreaterThan(0);
        for (const r of pr) {
            expect(['manned', 'brigade', 'quiet', 'field_in', 'op', 'owner_at', 'falls_in', 'west_set', 'verify_line']).toContain(r.kind);
            expect(r.label).toBeTruthy();
            expect(r.source).toBeTruthy();
            expect(sr.CLASSES).toContain(sr.readClass(r));
        }
        // Fable 26 appendix B: Kupres by 142, Sanski Most and the T4 count are RECORDED, never a licence.
        const recorded = pr.filter((r: { class?: string }) => r.class === 'RECORDED').map((r: { kind: string; cell?: string }) => r.cell || r.kind);
        expect(recorded).toEqual(expect.arrayContaining(['op:kupres:kupres_2', 'op:sanski_most:sanski_most_2', 'west_set']));
    });

    it('a read is HARD unless it says RECORDED; any other class is an input error', () => {
        expect(sr.readClass({ kind: 'falls_in' })).toBe('HARD');
        expect(sr.readClass({ kind: 'falls_in', class: 'HARD' })).toBe('HARD');
        expect(sr.readClass({ kind: 'falls_in', class: 'RECORDED' })).toBe('RECORDED');
        expect(() => sr.readClass({ kind: 'falls_in', label: 'x', class: 'recorded' })).toThrow(/class must be HARD or RECORDED/);
    });

    it('keys C by cell: a red whose cell was red in the baseline is not new (Fable 26 appendix B)', () => {
        const base = ['t175 op:teslic:vitkovci by arbih_303rd_vitezka_mountain (arbih_3rd_corps) arbih_3rd_corps:Operacija Magla 3:t173 oct95=RS -- SHAPE RED', 'Spreča / north Ozren -- SHAPE RED: no credited capture'];
        const step = [
            't161 op:teslic:vitkovci by arbih_303rd_vitezka_mountain (arbih_3rd_corps) arbih_3rd_corps:Operacija Magla 2:t160 oct95=RS -- SHAPE RED',
            'Spreča / north Ozren -- SHAPE RED: no credited capture',
            'S5 anchor contract: 30/31 failed: op:teslic:vitkovci -- SHAPE RED',
            'S5 anchor contract: 29/31 failed: op:teslic:vitkovci, op:doboj:boljanic_2 -- SHAPE RED',
            'Vozuća (13 Sep 1995) -- SHAPE RED: no credited capture',
        ];
        expect(sr.redKeys(step[3])).toEqual(['op:teslic:vitkovci', 'op:doboj:boljanic_2']);
        expect(sr.redKeys(step[4])).toEqual([step[4]]);
        const c = sr.newCReds(step, base);
        expect(c.lines).toEqual([step[3], step[4]]);
        expect(c.keys).toEqual(['Vozuća (13 Sep 1995) -- SHAPE RED: no credited capture', 'op:doboj:boljanic_2']);
        expect(sr.newCReds(base, base)).toEqual({ lines: [], keys: [] });
    });

    it('prints the library strict-health cell: PASS/FAIL, the idle count and the failing checks', () => {
        const pass = sr.parseHealth('  [PASS] idle_execution_ops 43 <= 46 (stationary 28, masked 15)\n[engine_health_gate] PASS\n\nexit 0\n');
        const fail = sr.parseHealth('  [FAIL] idle_execution_ops 48 <= 46 (stationary 30, masked 18)\n  [FAIL] kw_ratio           4.5 in [3.221, 4.358]\n[engine_health_gate] FAIL\n\nexit 1\n');
        expect(sr.healthCell(pass)).toBe('PASS idle 43');
        expect(sr.healthCell(fail)).toBe('FAIL idle 48 (idle_execution_ops, kw_ratio)');
    });
});

describe('claim-pin hook (a screen tool, §176.6)', () => {
    const pin = require('../tools/calibration_arms/claim_pin.cjs');
    const src = readFileSync(new URL(pin.FILE, ROOT), 'utf8');

    it('targets the frozen corps_front_sectors.ts: no drift, each anchor once', () => {
        expect(pin.FILE).toBe('src/sim/combat/corps_front_sectors.ts');
        expect(pin.FROZEN_TAG).toBe('engine-freeze-20261202');
        expect(pin.problems(src)).toEqual([]);
    });

    it('changes exactly the two anchored lines and appends the env-gated helper', () => {
        const out = pin.applyPin(src);
        const before = src.replace(/\n*$/, '\n').split('\n');
        const after = out.split('\n');
        const changed = before.filter((l: string, i: number) => l !== after[i]);
        expect(changed).toEqual(pin.EDITS.map((e: { from: string }) => e.from));
        expect(out.slice(before.join('\n').length)).toContain(`process.env.${pin.ENV}`);
        expect(out).toContain('function __claimPinWinner(');
    });

    it('refuses a drifted file and a missing anchor', () => {
        expect(() => pin.applyPin(`${src}\n// drift`)).toThrow(/not the file frozen at engine-freeze-20261202/);
        expect(pin.problems('nothing here').length).toBe(3);
    });
});

describe('step record reads on synthetic runs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'step-record-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    const CELL = 'op:lopare:lopare_selo_2';
    const OTHER = 'op:tuzla:x_2';
    const mk = (name: string, opts: { events: unknown[]; bdeCell: string; opRoster: string[]; battles?: number }) => {
        const d = join(dir, name);
        rmSync(d, { recursive: true, force: true });
        mkdirSync(d);
        const fin = { political: { control_events: opts.events, initial_political_controllers: { [CELL]: 'RS', [OTHER]: 'RBiH' } } };
        writeFileSync(join(d, 'final_save.json'), JSON.stringify(fin));
        writeFileSync(join(d, 'run_summary.json'), JSON.stringify({ final_state_hash: name }));
        const battles = Array.from({ length: opts.battles ?? 0 }, (_, i) => ({ battle_id: `${1 + (i % 20)}:b${i}`, operation_name: 'Op', operation_id: 'vrs_east_bosnian:Op', target_osid: `c${i}` }));
        writeFileSync(join(d, 'weekly_report.jsonl'), `${JSON.stringify({ battles })}\n`);
        const rows = [];
        for (let t = 1; t <= 20; t++) rows.push(JSON.stringify({ brigade_id: 'rs_3rd_majevica_infantry', faction: 'RS', status: 'active', turn: t, location_osid: t < 13 ? CELL : opts.bdeCell, personnel: 800 }));
        writeFileSync(join(d, 'brigade_temporal_log.jsonl'), `${rows.join('\n')}\n`);
        writeFileSync(join(d, 'operation_aars.json'), JSON.stringify([{ operation_name: 'Operation Majevica', started_turn: 12, ended_turn: 16, participating_brigades: opts.opRoster, objectives_captured: ['a', 'b'], objectives_targeted: ['a', 'b'], corps_id: 'vrs_east_bosnian' }]));
        return d;
    };
    const capture = { turn: 15, settlement_id: CELL, from: 'RS', to: 'RBiH' };
    // Codex #949: a cached sidecar is reused only under the key of the run it scored.
    const put = (sideDir: string, n: string, kind: string, root: string, runDir: string, text: string) =>
        writeFileSync(join(sideDir, `${n}.${kind}.txt`), `# sidecar-key ${sr.sidecarKey(kind, root, runDir)}\n${text}`);

    it('reads first divergence, the per-cell list and the target reads', () => {
        const base = mk('base', { events: [capture], bdeCell: 'op:lopare:priboj_2', opRoster: ['rs_1st_majevica', 'rs_3rd_majevica_infantry'] });
        const step = mk('step', { events: [], bdeCell: CELL, opRoster: ['rs_1st_majevica'] });
        const B = sr.loadRun(base);
        const S = sr.loadRun(step);
        const d = sr.firstDivergence(B, S);
        expect(d.turn).toBe(13);
        expect(d.front).toEqual(['lopare']);
        expect(sr.firstDivergence(B, B)).toBeNull();
        expect(sr.cellDelta(B, S, 10)).toEqual([]);
        expect(sr.cellDelta(B, S, 20)).toEqual([`${CELL} base=RBiH@t15 step=RS(start)`]);
        const manned = { kind: 'manned', cell: CELL, faction: 'RS', min_weeks: 18, window: [1, 20] };
        expect(sr.evalRead(manned, S, {}).pass).toBe(true);
        expect(sr.evalRead(manned, B, {}).pass).toBe(false);
        const op = { kind: 'op', name: '^Operation Majevica$', roster_excludes: ['rs_3rd_majevica_infantry'], objectives_captured_min: 2 };
        expect(sr.evalRead(op, S, {}).pass).toBe(true);
        expect(sr.evalRead(op, B, {}).evidence).toMatch(/roster has rs_3rd_majevica_infantry/);
        expect(sr.evalRead({ kind: 'falls_in', cell: CELL, to: 'RBiH', window: [10, 20] }, B, {}).pass).toBe(true);
        expect(sr.evalRead({ kind: 'owner_at', cell: CELL, owner: 'RS', week: 20 }, S, {}).pass).toBe(true);
    });

    it('reads one brigade (on a cell, with a sector) and a final-state turn field', () => {
        const S = sr.loadRun(mk('step2', { events: [], bdeCell: CELL, opRoster: [] }));
        S.bdeByTurn.get(5)[0].sector_id = 'sector:vrs_east_bosnian:1';
        S.bdeByTurn.get(6)[0].sector_id = 'sector:vrs_east_bosnian:1';
        const bde = { kind: 'brigade', brigade: 'rs_3rd_majevica_infantry', window: [1, 10] };
        expect(sr.evalRead({ ...bde, min_weeks: 10 }, S, {}).pass).toBe(true);
        expect(sr.evalRead({ ...bde, sector: true, min_weeks: 2 }, S, {}).evidence).toBe('rs_3rd_majevica_infantry with a sector 2 of 10 weeks (need 2)');
        expect(sr.evalRead({ ...bde, sector: true, min_weeks: 3 }, S, {}).pass).toBe(false);
        expect(sr.evalRead({ ...bde, cell: OTHER, min_weeks: 1 }, S, {}).pass).toBe(false);
        expect(sr.evalRead({ kind: 'brigade', brigade: 'nobody', min_weeks: 1 }, S, {}).pass).toBe(false);
        expect(sr.evalRead({ ...bde, min_personnel: 800, min_weeks: 10 }, S, {}).evidence).toBe('rs_3rd_majevica_infantry at 800+ men 10 of 10 weeks (need 10)');
        expect(sr.evalRead({ ...bde, min_personnel: 801, min_weeks: 1 }, S, {}).pass).toBe(false);
        S.ev = [{ turn: 5, settlement_id: 'op:lopare:lopare_selo_2', to: 'RBiH' }];
        expect(sr.evalRead({ kind: 'quiet', muns: ['lopare', 'sekovici'] }, S, {}).evidence).toBe('lopare/sekovici control events t1-188: t5 op:lopare:lopare_selo_2>RBiH');
        expect(sr.evalRead({ kind: 'quiet', muns: ['kalesija'] }, S, {}).pass).toBe(true);
        S.s.political.rbih_hrhb_state = { washington_turn: 91 };
        expect(sr.evalRead({ kind: 'field_in', field: 'political.rbih_hrhb_state.washington_turn', window: [88, 106] }, S, {}).pass).toBe(true);
        expect(sr.evalRead({ kind: 'field_in', field: 'political.rbih_hrhb_state.washington_turn', window: [92, 106] }, S, {}).pass).toBe(false);
        expect(sr.evalRead({ kind: 'field_in', field: 'political.nothing.here', window: [0, 999] }, S, {}).evidence).toMatch(/unset/);
    });

    it('builds a record: RECORDED reads never licence, strict health is HARD on the pair and RECORDED on the arms, C is keyed by cell', () => {
        const base = mk('rec_base', { events: [capture], bdeCell: 'op:lopare:priboj_2', opRoster: ['rs_1st_majevica'] });
        const step = mk('rec_step', { events: [], bdeCell: CELL, opRoster: ['rs_1st_majevica'] });
        const root = join(dir, 'rec_root');
        mkdirSync(join(root, 'data/derived/operational'), { recursive: true });
        mkdirSync(join(root, 'data/source/calibration'), { recursive: true });
        writeFileSync(join(root, 'data/derived/operational/operational_contact_graph.json'), JSON.stringify({ edges: [{ a: CELL, b: OTHER }] }));
        writeFileSync(join(root, 'data/source/calibration/painted_control_oct1995.json'), JSON.stringify({ by_settlement_id: {} }));
        const side = join(dir, 'rec_side');
        mkdirSync(join(side, '_base'), { recursive: true });
        const healthPass = '  [PASS] idle_execution_ops 43 <= 46 (stationary 28, masked 15)\n[engine_health_gate] PASS\n\nexit 0\n';
        const healthFail = '  [FAIL] idle_execution_ops 48 <= 46 (stationary 30, masked 18)\n[engine_health_gate] FAIL\n\nexit 1\n';
        const verifyStep = ['  jan1993   688 / 712', '    t161 op:teslic:vitkovci by arbih_303rd (arbih_3rd_corps)  -- SHAPE RED', '    t170 op:teslic:novi_2 by arbih_303rd (arbih_3rd_corps)  -- SHAPE RED', 'RESULT: guard intact.', ''].join('\n');
        const verifyBase = ['  jan1993   688 / 712', '    t175 op:teslic:vitkovci by arbih_303rd (arbih_3rd_corps)  -- SHAPE RED', 'RESULT: guard intact.', ''].join('\n');
        for (const n of sr.RUNS) {
            put(side, n, 'verify', root, step, `${verifyStep}\nexit 0\n`);
            put(side, n, 'consistency', root, step, 'ok\nexit 0\n');
            put(side, n, 'health', root, step, n === 'k_bfsd_hist' || n === 'emer' ? healthFail : healthPass);
            put(join(side, '_base'), n, 'verify', root, base, `${verifyBase}\nexit 0\n`);
        }
        const fall = { kind: 'falls_in', cell: CELL, to: 'RBiH', window: [10, 20], source: 'test' };
        const protectedReads = [
            { ...fall, label: 'hard fall', class: 'HARD', runs: ['hist'] },
            { ...fall, label: 'recorded fall', class: 'RECORDED', runs: ['hist', 'emer'] },
            { ...fall, label: 'default fall', runs: ['emer'] },
        ];
        const reg = { row: 't', title: 'synthetic', diff: '-', w_star: 1, front: 'lopare', target: [{ ...fall, label: 'recorded target', class: 'RECORDED' }] };
        const all = Object.fromEntries(sr.RUNS.map((n: string) => [n, step]));
        const bases = Object.fromEntries(sr.RUNS.map((n: string) => [n, base]));
        const rec = sr.buildRecord({ reg, step: all, sideDir: side, base: bases, protectedReads, root });

        // 1. RECORDED: printed, marked, never a licence.
        expect(rec.licences.some((l: string) => /recorded/.test(l))).toBe(false);
        expect(rec.openNotes).toBeUndefined();
        expect(rec.recorded.filter((l: string) => /recorded fall/.test(l)).length).toBe(2);
        expect(rec.recorded.filter((l: string) => /recorded target/.test(l)).length).toBe(4);
        expect(rec.text).toMatch(/\| recorded fall \| RECORDED \| test \| FAIL \(RECORDED\) /);
        expect(rec.text).toMatch(/- RECORDED, never a licence \(Fable 26 §2\.1\): protected read fails on hist: recorded fall/);
        // 2. HARD (explicit or by default) still licences a flip on the pair.
        expect(rec.licences).toContain('REVERT: protected read flips on hist: hard fall (§2.6)');
        expect(rec.licences).toContain('REVERT: protected read flips on emer: default fall (§2.6)');
        // 3. C by cell: Vitkovci was red in the baseline at another week, so only novi_2 is new. It is a SHAPE-tier
        // red, so it is RECORDED, never a licence (§191.2).
        expect(rec.licences.some((l: string) => /novi_2/.test(l))).toBe(false);
        expect(rec.recorded).toContain('new SHAPE-tier red on hist: op:teslic:novi_2 (Fable 26 §2.1; §191.2)');
        expect(rec.recorded).toContain('new SHAPE-tier red on emer: op:teslic:novi_2 (Fable 26 §2.1; §191.2)');
        // 4. Strict health (§187.1, §188.1): HARD on the pair, so emer's fail licences; RECORDED on the arms, so k_bfsd's does not.
        expect(rec.licences.filter((l: string) => /strict health/.test(l))).toEqual(['REVERT: strict health fails on emer: exit 1 [FAIL] idle_execution_ops 48 <= 46 (stationary 30, masked 18) (§188.1: a merge guard, HARD on the pair)']);
        expect(rec.recorded.filter((l: string) => /strict health/.test(l))).toEqual(['strict health fails on k_bfsd_hist: exit 1 [FAIL] idle_execution_ops 48 <= 46 (stationary 30, masked 18) (§188.1: RECORDED on the arms)']);
        expect(rec.text).toMatch(/- k_bfsd_hist RECORDED RED  engine_health_gate --strict/);
        // 5. The library column: the arm's cell is marked RECORDED, the pair's is not.
        expect(rec.text).toMatch(/\| k_bfsd_hist \| 688 \| undefined \| undefined \| undefined \| FAIL idle 48 \(idle_execution_ops\) RECORDED \| 48 \|/);
        expect(rec.text).toMatch(/\| emer \| 688 \| undefined \| undefined \| undefined \| FAIL idle 48 \(idle_execution_ops\) \| 48 \|/);
        expect(rec.text).toMatch(/\| hist \| 688 \| undefined \| undefined \| undefined \| PASS idle 43 \| 43 \|/);
        expect(rec.verdict).toBe('REVERT');
        expect(() => sr.buildRecord({ reg, step: all, sideDir: side, base: bases, protectedReads: [{ ...fall, label: 'bad', class: 'SOFT' }], root })).toThrow(/class must be HARD or RECORDED/);
    });

    it('§188.4: a SHAPE red already red elsewhere is RECORDED; the B floors get their own line; on the arms only the target gates', () => {
        const base = mk('g_base', { events: [capture], bdeCell: 'op:lopare:priboj_2', opRoster: ['rs_1st_majevica'], battles: 400 });
        const step = mk('g_step', { events: [], bdeCell: CELL, opRoster: ['rs_1st_majevica'], battles: 400 });
        // The k_bfsd arm gains an L1-L3 event over its baseline (a guard-ledger worsening).
        const back = { turn: 150, settlement_id: CELL, from: 'RBiH', to: 'RS' };
        const armStep = mk('g_arm', { events: [capture, back], bdeCell: CELL, opRoster: ['rs_1st_majevica'], battles: 400 });
        const root = join(dir, 'g_root');
        mkdirSync(join(root, 'data/derived/operational'), { recursive: true });
        mkdirSync(join(root, 'data/source/calibration'), { recursive: true });
        writeFileSync(join(root, 'data/derived/operational/operational_contact_graph.json'), JSON.stringify({ edges: [{ a: CELL, b: OTHER }] }));
        writeFileSync(join(root, 'data/source/calibration/painted_control_oct1995.json'), JSON.stringify({ by_settlement_id: {} }));
        const side = join(dir, 'g_side');
        mkdirSync(join(side, '_base'), { recursive: true });
        const scores = (apr95: number) => ['  jan1993   689 / 712', '  apr1994   685 / 712', `  apr1995   ${apr95} / 712`, '  oct1995   650 / 712'];
        const pass = '  [PASS] idle_execution_ops 43 <= 46 (stationary 28, masked 15)\n[engine_health_gate] PASS\n\nexit 0\n';
        const vit = '    t176 op:teslic:vitkovci by arbih_327th (arbih_3rd_corps)  oct95=RS -- SHAPE RED';
        const nov = '    t170 op:teslic:novi_2 by arbih_303rd (arbih_3rd_corps)  -- SHAPE RED';
        const green = ['  G1 eastern', '    all ** PASS **', '  G2 ownership', '    all ** PASS **', '  G4 western', '    all ** PASS **', 'EASTERN CAPTURE PROVENANCE', '    ** CLEAN **'];
        const stepVerify = (apr95: number, extra: string[]) => [...scores(apr95), ...green, ...extra, 'RESULT: guard intact.', ''].join('\n');
        const own: Record<string, string> = { hist: stepVerify(680, []), emer: stepVerify(683, [vit, nov]), k_rate_emer: stepVerify(682, []), k_bfsd_hist: stepVerify(672, []) };
        const stepOf = (n: string) => (n === 'k_bfsd_hist' ? armStep : step);
        for (const n of sr.RUNS) {
            put(side, n, 'verify', root, stepOf(n), `${own[n]}\nexit 0\n`);
            put(side, n, 'consistency', root, stepOf(n), 'ok\nexit 0\n');
            put(side, n, 'health', root, stepOf(n), pass);
            put(join(side, '_base'), n, 'verify', root, base, `${stepVerify(680, [])}\nexit 0\n`);
        }
        // The library: Vitkovci red at t175 on another run; novi_2 red only on a copy of this step's own emer output.
        const lib = join(dir, 'g_lib');
        mkdirSync(join(lib, 'a'), { recursive: true });
        writeFileSync(join(lib, 'a', 'frozen_hist.verify.txt'), `${stepVerify(677, ['    t175 op:teslic:vitkovci by arbih_303rd (arbih_3rd_corps)  oct95=RS -- SHAPE RED'])}\nexit 0\n`);
        writeFileSync(join(lib, 'a', 'copy_of_step_emer.verify.txt'), `${own.emer}\nexit 0\n`);
        const library = sr.readLibrary([lib]);
        expect(library.map((f: { file: string }) => f.file.split(/[\\/]/).pop())).toEqual(['copy_of_step_emer.verify.txt', 'frozen_hist.verify.txt']);
        expect(sr.shapeKeys([vit, nov, 'Spreča -- SHAPE RED: no credited capture'])).toEqual(['op:teslic:vitkovci', 'op:teslic:novi_2']);

        const tgt = { kind: 'manned', cell: CELL, faction: 'RS', min_weeks: 15, window: [1, 20], label: 'target manned', source: 'test' };
        const reg = { row: 'g', title: 'synthetic §188', diff: '-', w_star: 1, front: 'lopare', target: [tgt] };
        const steps = { hist: step, emer: step, k_rate_emer: step, k_bfsd_hist: armStep };
        const bases = Object.fromEntries(sr.RUNS.map((n: string) => [n, base]));
        const rec = sr.buildRecord({ reg, step: steps, sideDir: side, base: bases, protectedReads: [], root, library });

        // (a) Vitkovci is RECORDED (red at t175 in the library); novi_2 is new: its only other red is the step's own copy.
        // A new SHAPE-tier red is RECORDED too (§191.2), on its own line.
        expect(rec.text).toMatch(/- emer C RECORDED a SHAPE red already red at another week: .*op:teslic:vitkovci also SHAPE red on 1 other run\(s\): .*frozen_hist\.verify\.txt/);
        expect(rec.recorded).toContain('SHAPE red on emer already red at another week: op:teslic:vitkovci (Fable 26 §2.1; §188.4)');
        expect(rec.text).toMatch(/- emer C RECORDED a new SHAPE-tier red: .*op:teslic:novi_2.* \(the target of a named later row\)/);
        expect(rec.recorded).toContain('new SHAPE-tier red on emer: op:teslic:novi_2 (Fable 26 §2.1; §191.2)');
        expect(rec.text).toMatch(/- library: 2 verify file\(s\) read for SHAPE reds/);
        // (b) The B floors print on every run; the arm's apr1995 672 < 674 is RECORDED, never a licence.
        expect(rec.text).toMatch(/- hist B HARD PASS floors: jan1993 689 >= 686, apr1994 685 >= 679, apr1995 680 >= 674, oct1995 650 >= 623/);
        expect(rec.text).toMatch(/- k_bfsd_hist B RECORDED RED  floors: .*apr1995 672 < 674/);
        expect(rec.recorded).toContain('B floor under on k_bfsd_hist: apr1995 raw 672 < B 674 (§188.1: RECORDED on the arms)');
        expect(rec.licences.some((l: string) => /B 674/.test(l))).toBe(false);
        // (c) The arm's guard-ledger worsening is RECORDED; the arm's target still gates.
        expect(rec.recorded).toContain('1 arm(s) gain guard events over their baselines (§188.1: RECORDED on the arms)');
        expect(rec.licences.some((l: string) => /arms gain/.test(l))).toBe(false);
        expect(rec.licences).toEqual([]);
        expect(rec.verdict).toBe('LAND');

        // A cell-less SHAPE-tier red (the Donje Žešće case, §191.1) is RECORDED; a new red outside the SHAPE tier
        // still licences.
        const sprecha = '    Spreča / north Ozren       -- SHAPE RED: no credited capture';
        const gate = '    Vozuća (13 Sep 1995)       not attacked by Farz/Uragan ** FAIL **';
        put(side, 'emer', 'verify', root, step, `${stepVerify(683, [vit, sprecha])}\nexit 0\n`);
        const shapeOnly = sr.buildRecord({ reg, step: steps, sideDir: side, base: bases, protectedReads: [], root, library: sr.readLibrary([lib]) });
        expect(shapeOnly.recorded).toContain('new SHAPE-tier red on emer: Spreča / north Ozren -- SHAPE RED: no credited capture (Fable 26 §2.1; §191.2)');
        expect(shapeOnly.verdict).toBe('LAND');
        put(side, 'emer', 'verify', root, step, `${stepVerify(683, [vit, gate])}\nexit 0\n`);
        const gated = sr.buildRecord({ reg, step: steps, sideDir: side, base: bases, protectedReads: [], root, library: sr.readLibrary([lib]) });
        expect(gated.licences).toEqual(['REVERT: a new GATE-tier red on emer: Vozuća (13 Sep 1995) not attacked by Farz/Uragan ** FAIL ** (§2.6, §5; a SHAPE-tier red is RECORDED, §191.2)']);
        expect(gated.verdict).toBe('REVERT');

        // Without novi_2 the step LANDS; a target that fails on an arm alone REVERTS it.
        put(side, 'emer', 'verify', root, step, `${stepVerify(683, [vit])}\nexit 0\n`);
        const clean = sr.buildRecord({ reg, step: steps, sideDir: side, base: bases, protectedReads: [], root, library: sr.readLibrary([lib]) });
        expect(clean.verdict).toBe('LAND');
        const armTarget = { ...tgt, label: 'arm-only target', min_weeks: 20 };
        const failArm = sr.buildRecord({ reg: { ...reg, target: [armTarget] }, step: { ...steps, k_rate_emer: base }, sideDir: side, base: bases, protectedReads: [], root, library: [] });
        expect(failArm.licences.filter((l: string) => /target read fails/.test(l))).toEqual(['REVERT: the target read fails on k_rate_emer (§2.6; §188.1: the target gates all four)']);
        expect(failArm.verdict).toBe('REVERT');
    });

    it('counts non-repeat battles as §110 does: probes on a cell one corps probes 5+ times are dropped', () => {
        const probe = (i: number, cell: string) => ({ t: i, operation_name: `probe_x_t${i}`, operation_id: `vrs_x:probe_x_t${i}:t${i}`, target_osid: cell });
        const run = { battles: [...[1, 2, 3, 4, 5].map((i) => probe(i, 'c1')), probe(6, 'c2'), { t: 7, operation_name: 'Op', operation_id: 'vrs_x:Op:t7', target_osid: 'c3' }] };
        expect(sr.battleCounts(run)).toEqual({ total: 7, ops: 1, repeat_probes: 5, other_probes: 1, distinct_cells: 3, non_repeat: 2 });
    });

    it('parses verify output: scores, G rows (green and red), guard result', () => {
        const txt = [
            'CHECKPOINT SCORES  (replayed against CURRENT painted references)',
            '  jan1993   688 / 712',
            '  oct1995   641 / 712',
            'OPERATION FARZ / "Uragan 95" RECEIPTS — GATE tier',
            '  G1 eastern municipalities (§6, any ARBiH corps, from t160) — a red goes to the §6 panel',
            '    *** t161 op:lopare:lopare_selo_2 by arbih_225th (arbih_2nd_corps) — §6 panel matter; do not merge ***',
            '  G2 operation ownership',
            '    all operation-owned ** PASS **',
            '',
            'RESULT: guard intact.',
        ].join('\n');
        const v = sr.parseVerify(txt);
        expect(v.scores).toEqual({ jan1993: 688, oct1995: 641 });
        expect(v.g.G1).toBe('RED (1)');
        expect(v.g.G2).toBe('PASS');
        expect(v.g.G4).toBe('n/a');
        expect(v.guard_intact).toBe(true);
    });
});

describe('Codex #949: sidecars bound to their run, guard events per violation, run exit code', () => {
    const dir = mkdtempSync(join(tmpdir(), 'step-record-949-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    it('reuses a sidecar only for the artifacts it scored; a rerun or an unkeyed sidecar is rescored', () => {
        const root = join(dir, 'root');
        mkdirSync(join(root, 'tools'), { recursive: true });
        // A stub checker that prints the hash of the run it read.
        writeFileSync(join(root, 'tools/verify_checkpoints.cjs'),
            "const fs=require('fs');const p=require('path');console.log('scored '+JSON.parse(fs.readFileSync(p.join(process.argv[2],'run_summary.json'),'utf8')).final_state_hash);");
        const run = join(dir, 'run');
        mkdirSync(run);
        writeFileSync(join(run, 'run_summary.json'), JSON.stringify({ final_state_hash: 'aaaa' }));
        writeFileSync(join(run, 'final_save.json'), '{}');
        const side = join(dir, 'side');
        mkdirSync(side);
        const f = join(side, 'hist.verify.txt');

        expect(sr.sidecar(side, 'hist', 'verify', root, run)).toMatch(/^scored aaaa\n[\s\S]*exit 0\n$/);
        expect(readFileSync(f, 'utf8')).toMatch(/^# sidecar-key [0-9a-f]{64}\nscored aaaa/);

        // Same artifacts: the cached body is reused (edit it under its key to prove no rescoring).
        writeFileSync(f, readFileSync(f, 'utf8').replace('scored aaaa', 'cached body'));
        expect(sr.sidecar(side, 'hist', 'verify', root, run)).toMatch(/^cached body/);

        // A rerun into the same directory (new artifacts): rescored, never the old scores.
        writeFileSync(join(run, 'run_summary.json'), JSON.stringify({ final_state_hash: 'bbbb' }));
        expect(sr.sidecar(side, 'hist', 'verify', root, run)).toMatch(/^scored bbbb/);

        // A changed checker: rescored.
        writeFileSync(f, readFileSync(f, 'utf8').replace('scored bbbb', 'cached body'));
        writeFileSync(join(root, 'tools/verify_checkpoints.cjs'), "console.log('scored by v2');");
        expect(sr.sidecar(side, 'hist', 'verify', root, run)).toMatch(/^scored by v2/);

        // A pre-#949 sidecar with no key: rescored.
        writeFileSync(f, 'old unkeyed\nexit 0\n');
        expect(sr.sidecar(side, 'hist', 'verify', root, run)).toMatch(/^scored by v2/);
        expect(sr.stripKey(readFileSync(f, 'utf8'))).toMatch(/^scored by v2/);

        // #968 review: a changed gate library, health threshold or run log the checkers read rescores too.
        const rescoredAfter = (change: () => void) => {
            writeFileSync(f, readFileSync(f, 'utf8').replace(/^(# sidecar-key [0-9a-f]{64}\n)[\s\S]*$/, '$1cached body\nexit 0\n'));
            expect(sr.sidecar(side, 'hist', 'verify', root, run)).toMatch(/^cached body/);
            change();
            return sr.sidecar(side, 'hist', 'verify', root, run);
        };
        mkdirSync(join(root, 'tools/lib'), { recursive: true });
        mkdirSync(join(root, 'data/calibration'), { recursive: true });
        writeFileSync(join(root, 'tools/lib/farz_objective_gate.cjs'), 'module.exports = 1;');
        writeFileSync(join(root, 'data/calibration/engine_health_thresholds.json'), '{"188w":{"matched_osids_min":600}}');
        sr.sidecar(side, 'hist', 'verify', root, run);
        expect(rescoredAfter(() => writeFileSync(join(root, 'tools/lib/farz_objective_gate.cjs'), 'module.exports = 2;'))).toMatch(/^scored by v2/);
        expect(rescoredAfter(() => writeFileSync(join(root, 'data/calibration/engine_health_thresholds.json'), '{"188w":{"matched_osids_min":700}}'))).toMatch(/^scored by v2/);
        expect(rescoredAfter(() => writeFileSync(join(run, 'brigade_temporal_log.jsonl'), '{"turn":1}\n'))).toMatch(/^scored by v2/);
    });

    it('counts guard events per violation: RED (n) is n, an uncounted red or a missing row is 1', () => {
        expect(sr.guardEvents('PASS')).toBe(0);
        expect(sr.guardEvents('RED (3)')).toBe(3);
        expect(sr.guardEvents('RED')).toBe(1);
        expect(sr.guardEvents('n/a')).toBe(1);
    });

    it('run exits nonzero when any simulation fails or prints no hash', () => {
        expect(sr.runExitCode({ runs: { hist: { exit: 0, final_state_hash: 'abc' } } })).toBe(0);
        expect(sr.runExitCode({ runs: { hist: { exit: 0, final_state_hash: 'abc' }, emer: { exit: 1, final_state_hash: null } } })).toBe(1);
        expect(sr.runExitCode({ runs: { hist: { exit: 0, final_state_hash: null } } })).toBe(1);
    });

    it('the arm ledger counts G1 / G4 with guardEvents', () => {
        const src = readFileSync(new URL('../tools/calibration_arms/step_record.cjs', import.meta.url), 'utf8');
        expect(src).toMatch(/const evs = \(x\) => x\.l3\.length \+ guardEvents\(x\.g1\) \+ guardEvents\(x\.g4\) \+ x\.enclave\.length;/);
        expect(src).toMatch(/return runExitCode\(meta\);/);
    });
});
