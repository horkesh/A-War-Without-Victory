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
        expect(sr.B).toEqual({ floors: { jan1993: 685, apr1994: 677, apr1995: 674, oct1995: 623 }, battles: { hist: 378, emer: 371 } });
        expect(sr.CHECK_WEEKS).toEqual([43, 104, 156, 188]);
    });

    it('every protected read has a known kind, a label and a source line', () => {
        const pr = JSON.parse(readFileSync(new URL('tools/calibration_arms/protected_reads.json', ROOT), 'utf8')).reads;
        expect(pr.length).toBeGreaterThan(0);
        for (const r of pr) {
            expect(['manned', 'brigade', 'quiet', 'field_in', 'op', 'owner_at', 'falls_in', 'west_set', 'verify_line']).toContain(r.kind);
            expect(r.label).toBeTruthy();
            expect(r.source).toBeTruthy();
        }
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
    const mk = (name: string, opts: { events: unknown[]; bdeCell: string; opRoster: string[] }) => {
        const d = join(dir, name);
        rmSync(d, { recursive: true, force: true });
        mkdirSync(d);
        const fin = { political: { control_events: opts.events, initial_political_controllers: { [CELL]: 'RS', [OTHER]: 'RBiH' } } };
        writeFileSync(join(d, 'final_save.json'), JSON.stringify(fin));
        writeFileSync(join(d, 'run_summary.json'), JSON.stringify({ final_state_hash: name }));
        writeFileSync(join(d, 'weekly_report.jsonl'), `${JSON.stringify({ battles: [] })}\n`);
        const rows = [];
        for (let t = 1; t <= 20; t++) rows.push(JSON.stringify({ brigade_id: 'rs_3rd_majevica_infantry', faction: 'RS', status: 'active', turn: t, location_osid: t < 13 ? CELL : opts.bdeCell, personnel: 800 }));
        writeFileSync(join(d, 'brigade_temporal_log.jsonl'), `${rows.join('\n')}\n`);
        writeFileSync(join(d, 'operation_aars.json'), JSON.stringify([{ operation_name: 'Operation Majevica', started_turn: 12, ended_turn: 16, participating_brigades: opts.opRoster, objectives_captured: ['a', 'b'], objectives_targeted: ['a', 'b'], corps_id: 'vrs_east_bosnian' }]));
        return d;
    };
    const capture = { turn: 15, settlement_id: CELL, from: 'RS', to: 'RBiH' };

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
