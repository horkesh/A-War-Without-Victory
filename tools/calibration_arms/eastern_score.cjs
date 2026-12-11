#!/usr/bin/env node
// Score one calibration configuration against the same arm's unmodified run, for the eastern row
// EASTERN-1995-BALANCE (Fable consult 24 appendix A; ruling §173.5-6). The logic is lane C s54's spike scorer,
// unchanged; it is wrapped as a function so it can be tested.
//
// Usage: node tools/calibration_arms/eastern_score.cjs <unmodRunDir> <cfgRunDir> <baseWeek> <firedCell> [repoRoot]
//   unmodRunDir / cfgRunDir: run directories holding final_save.json, weekly_report.jsonl and operation_aars.json.
//   baseWeek: only events and battles after this turn count (0 for a w0 pair; the save week for a resume).
//   firedCell: the cell the arm captured, e.g. lopare:lopare_selo_2.
// Every result line starts with PASS, FAIL, INFO, T8 or L3. The process exits 1 if any line is FAIL.
//   T1/T2  no control event in Lopare, Šekovići or Kalesija (L1-L3) after base
//   T3a    no new ARBiH capture in the other six eastern municipalities
//   T3b    no new ARBiH capture of an Oct-1995-RS cell anywhere
//   T4     the west still falls as on the unmodified run
//   T6a/b  ARBiH operations still fight at the fired cell; 2nd Corps launches hold (no silenced corps)
//   T7     pool and personnel invariants on the final save
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const E9 = ['sekovici', 'vlasenica', 'milici', 'zvornik', 'bratunac', 'lopare', 'ugljevik', 'kalesija', 'osmaci'];
const L3 = ['lopare', 'sekovici', 'kalesija'];
const mun = (o) => String(o || '').split(':')[1];
/** A cell id in the `op:<mun>:<cell>` form, from either that form or `<mun>:<cell>`. */
const opCell = (o) => (String(o || '').startsWith('op:') ? String(o) : `op:${o}`);
/** src/state/formation_constants.ts MAX_BRIGADE_PERSONNEL: the cap for a formation without max_personnel. */
const MAX_BRIGADE_PERSONNEL = 3000;
const ld = (d, f) => JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'));

function readRun(d, base) {
    const fin = ld(d, 'final_save.json');
    const ev = (fin.political.control_events || []).slice().sort((a, b) => a.turn - b.turn);
    const init = fin.political.initial_political_controllers;
    const at = (w) => {
        const st = { ...init };
        for (const e of ev) if (e.turn <= w) st[e.settlement_id] = e.to;
        return st;
    };
    const wr = fs.readFileSync(path.join(d, 'weekly_report.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const battles = [];
    for (const r of wr)
        for (const b of r.battles || []) {
            const t = Number(String(b.battle_id).split(':')[0]);
            if (t > base) battles.push({ t, ...b });
        }
    const aars = ld(d, 'operation_aars.json');
    const st = (o) => Number(String(o.operation_id || '').split(':t').pop());
    const c2 = aars.filter((o) => o.corps_id === 'arbih_2nd_corps' && st(o) > base);
    return { fin, ev, at, battles, c2, aars };
}

/** Returns the result lines for one configuration run against the unmodified run. */
function score({ unmodDir, cfgDir, baseWeek, cell, repoRoot }) {
    const BASE = Number(baseWeek);
    const oct = ld(path.join(repoRoot, 'data/source/calibration'), 'painted_control_oct1995.json').by_settlement_id;
    const u = readRun(unmodDir, BASE);
    const c = readRun(cfgDir, BASE);
    const out = [];
    const P = (k, pass, msg) => out.push(`${pass ? 'PASS' : 'FAIL'}  ${k}  ${msg}`);
    const fmt = (e) => `${e.turn} ${e.settlement_id} ${e.from}->${e.to}`;
    // T1 + T2: no control event after BASE in L1-L3 municipalities
    const l3ev = (r) => r.ev.filter((e) => e.turn > BASE && L3.includes(mun(e.settlement_id)));
    P('T1/T2 L1-L3 control events after base', l3ev(c).length === 0, `cfg ${JSON.stringify(l3ev(c).map(fmt))} | unmod ${JSON.stringify(l3ev(u).map(fmt))}`);
    // T3: other six eastern municipalities, new ARBiH captures after base; and any new ARBiH capture of an Oct-RS cell anywhere
    const capKey = (e) => `${e.settlement_id}>${e.to}`;
    const uCaps = new Set(u.ev.filter((e) => e.turn > BASE).map(capKey));
    const newE6 = c.ev.filter((e) => e.turn > BASE && E9.includes(mun(e.settlement_id)) && !L3.includes(mun(e.settlement_id)) && e.to === 'RBiH' && !uCaps.has(capKey(e)));
    P('T3a new ARBiH captures in other six eastern muns', newE6.length === 0, JSON.stringify(newE6.map((e) => `${e.turn} ${e.settlement_id}`)));
    const newOctRS = c.ev.filter((e) => e.turn > BASE && e.to === 'RBiH' && oct[e.settlement_id] === 'RS' && !uCaps.has(capKey(e)));
    P('T3b new ARBiH capture of an Oct-1995-RS cell anywhere', newOctRS.length === 0, JSON.stringify(newOctRS.map((e) => `${e.turn} ${e.settlement_id}`)));
    // T4: the west falls
    const uEnd = u.at(188);
    const cEnd = c.at(188);
    const base = u.at(BASE);
    const west = Object.keys(uEnd).filter((k) => !E9.includes(mun(k)) && base[k] !== uEnd[k] && ['RBiH', 'HRHB'].includes(uEnd[k]) && ['RBiH', 'HRHB'].includes(oct[k]) && uEnd[k] === oct[k]);
    const missed = west.filter((k) => cEnd[k] !== uEnd[k]);
    P('T4 west falls', west.length > 0 && missed.length === 0, `western set ${west.length}; missed ${JSON.stringify(missed)}`);
    // whole-map diff at w188
    const diff = Object.keys(uEnd).filter((k) => uEnd[k] !== cEnd[k]);
    out.push(`INFO  w188 cells differing from unmod: ${diff.length} ${JSON.stringify(diff.map((k) => `${k} ${uEnd[k]}->${cEnd[k]} (oct ${oct[k]})`))}`);
    // T6: ARBiH operation battles at the fired cell; 2nd Corps launches
    // Codex #948 (:79): battles carry `op:<mun>:<cell>`; the documented argument is `<mun>:<cell>`. Match either form.
    const firedCell = opCell(cell);
    const opB = (r) => r.battles.filter((b) => opCell(b.target_osid) === firedCell && b.attacker_faction === 'RBiH' && b.operation_id && !/^probe_/.test(b.operation_name || ''));
    const allB = (r) => r.battles.filter((b) => opCell(b.target_osid) === firedCell);
    P('T6a ARBiH op battles at fired cell >= unmod', opB(c).length >= opB(u).length && opB(c).length > 0, `cfg ${opB(c).length} unmod ${opB(u).length}`);
    P('T6b 2nd Corps launches after base >= unmod-1', c.c2.length >= u.c2.length - 1, `cfg ${c.c2.length} unmod ${u.c2.length}; cfg ops ${JSON.stringify(c.c2.map((o) => `${o.operation_id} ${(o.objectives_targeted || []).join('+')} took ${(o.objectives_captured || []).join('+')}`))}`);
    // T7: pool / personnel invariants on the final save
    const F = c.fin.military.formations;
    const bad = [];
    // Codex #948 (:85): a formation with no max_personnel is capped at the engine's default, MAX_BRIGADE_PERSONNEL.
    for (const f of Object.values(F)) {
        const cap = typeof f.max_personnel === 'number' ? f.max_personnel : MAX_BRIGADE_PERSONNEL;
        if (f.personnel > cap) bad.push(`${f.id} ${f.personnel}>${cap}${typeof f.max_personnel === 'number' ? '' : ' (default cap)'}`);
    }
    for (const [k, p] of Object.entries(c.fin.military.militia_pools)) if (p.available < 0 || p.committed < 0) bad.push(`pool ${k} ${p.available}/${p.committed}`);
    P('T7 pool/personnel invariants', bad.length === 0, JSON.stringify(bad.slice(0, 10)));
    // T8: every battle at the fired cell
    for (const [tag, r] of [['cfg', c], ['unmod', u]])
        for (const b of allB(r)) out.push(`T8 ${tag} ${b.t} ${b.attacker_faction} ${(b.attacker_brigades || [b.attacker_brigade]).join('+')} vs ${b.defender_brigade} ratio ${b.power_ratio} ${b.outcome} ${b.operation_name || ''}`);
    // every battle in the L1-L3 municipalities, cfg
    for (const b of c.battles.filter((x) => L3.includes(mun(x.target_osid))))
        out.push(`L3 cfg ${b.t} ${b.target_osid} ${b.attacker_faction} ${(b.attacker_brigades || [b.attacker_brigade]).join('+')} vs ${b.defender_brigade} ${b.power_ratio} ${b.outcome} ${b.operation_name || ''}`);
    return out;
}

module.exports = { score, E9, L3, opCell, MAX_BRIGADE_PERSONNEL };

if (require.main === module) {
    const [U, C, BASE, CELL, ROOT] = process.argv.slice(2);
    if (!U || !C || BASE === undefined || !CELL) {
        console.error('usage: eastern_score.cjs <unmodRunDir> <cfgRunDir> <baseWeek> <firedCell> [repoRoot]');
        process.exit(2);
    }
    const lines = score({ unmodDir: U, cfgDir: C, baseWeek: BASE, cell: CELL, repoRoot: ROOT || process.cwd() });
    console.log(lines.join('\n'));
    process.exit(lines.some((l) => l.startsWith('FAIL')) ? 1 : 0);
}
