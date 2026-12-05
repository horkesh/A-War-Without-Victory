#!/usr/bin/env node
// Checkpoint scorer with attribution (calib2 Apr 1994 prep). Replays control_events over
// initial_political_controllers up to TURN (as tools/verify_checkpoints.cjs does) against a
// FIXED painted file, then tags every mismatch with region, kind and the op that made its last flip.
// Usage: node cells_at.cjs <final_save.json> <painted.json> <turn> [--jan <painted_jan1993.json>] [--tsv]
//  weekly_report.jsonl is read from the save's folder (battle_id -> operation_name, ratio).
// Line 1: "<TURN> ok/total". Then one TSV row per mismatch:
//  osid mun region kind painted sim last_flip mechanism op attacker ratio sim_at_t39 jan_paint
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
const [savePath, paintedPath, turnArg] = a;
const TURN = Number(turnArg);
const ji = a.indexOf('--jan'); const janPath = ji >= 0 ? a[ji + 1] : null;
const save = JSON.parse(fs.readFileSync(savePath, 'utf8'));
const ref = JSON.parse(fs.readFileSync(paintedPath, 'utf8')).by_settlement_id;
const jan = janPath ? JSON.parse(fs.readFileSync(janPath, 'utf8')).by_settlement_id : null;
const ops = {};
const wr = path.join(path.dirname(savePath), 'weekly_report.jsonl');
if (fs.existsSync(wr)) for (const l of fs.readFileSync(wr, 'utf8').split('\n')) {
  if (!l.trim()) continue; const r = JSON.parse(l);
  for (const b of r.battles || []) ops[b.battle_id] = b;
}
const REGION = {
  'Central Bosnia/Lasva': 'vitez busovaca novi_travnik travnik zenica',
  'Mostar/Neretva': 'mostar capljina stolac citluk listica ljubuski neum',
  'Vares/Kakanj/Fojnica/Kiseljak': 'vares kakanj fojnica kiseljak kresevo breza visoko',
  'Bugojno/GVakuf/Prozor': 'bugojno gornji_vakuf prozor donji_vakuf kupres',
  'Konjic/Jablanica': 'konjic jablanica',
  'Zepce/Zavidovici/Maglaj': 'zepce zavidovici maglaj tesanj teslic doboj',
  'Posavina': 'bosanski_brod derventa odzak bosanski_samac modrica orasje gradacac brcko',
  'Bihac': 'bihac cazin velika_kladusa bosanska_krupa bosanski_petrovac',
  'Sarajevo': 'centar_sarajevo novi_grad_sarajevo novo_sarajevo stari_grad_sarajevo ilidza hadzici ilijas vogosca pale trnovo',
  'Drina enclaves': 'srebrenica bratunac gorazde visegrad rogatica cajnice foca rudo zvornik vlasenica hanpijesak sekovici',
};
const regOf = {}; for (const [r, s] of Object.entries(REGION)) for (const m of s.split(' ')) regOf[m] = r;
const ENCLAVE_MUNS = new Set('srebrenica bratunac gorazde zepa'.split(' '));
const ev = (save.political.control_events || []).slice().sort((x, y) => x.turn - y.turn);
const st = { ...save.political.initial_political_controllers };
const last = {}; let at39 = null;
for (const e of ev) {
  if (e.turn > TURN) break;
  if (at39 === null && e.turn > 39) at39 = { ...st };
  st[e.settlement_id] = e.to; last[e.settlement_id] = e;
}
if (at39 === null) at39 = { ...st };
const ids = Object.keys(ref).sort();
let ok = 0; const rows = [];
for (const id of ids) {
  if (st[id] === ref[id]) { ok++; continue; }
  const mun = id.split(':')[1]; const e = last[id];
  const pair = new Set([ref[id], st[id]]);
  let kind;
  if (pair.has('RBiH') && pair.has('HRHB')) kind = 'ARBiH-HVO';
  else if (ENCLAVE_MUNS.has(mun)) kind = 'enclave';
  else kind = 'VRS-front';
  // temporal tag: carry = wrong at t39 against jan paint and sim unchanged since; static = sim unchanged in 40..TURN
  let when;
  const moved = e && e.turn > 39;
  if (!moved && jan && at39[id] !== jan[id]) when = 'carry-1992';
  else if (!moved) when = 'missed-1993';
  else when = 'wrong-1993';
  const b = e && e.battle_id ? ops[e.battle_id] : null;
  rows.push([id, mun, regOf[mun] ?? 'other', kind, when, ref[id], st[id], e ? `t${e.turn}` : 't0',
    e ? e.mechanism : 'init', b ? b.operation_name : (e && e.battle_id ? '?' : '-'),
    e && e.attacker_brigade ? e.attacker_brigade : '-', b ? b.power_ratio : '-', at39[id], jan ? jan[id] : '-'].join('\t'));
}
console.log(`T${TURN} ${ok}/${ids.length}`);
for (const r of rows) console.log(r);
