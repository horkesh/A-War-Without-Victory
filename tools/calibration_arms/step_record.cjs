#!/usr/bin/env node
// The calibration pass's step record (Fable consult 25 appendix B; ruling §176). One file per step.
//
// A step is four runs from w0 on the same tree: the pair (hist, emer) and the two standing arms (k_rate emer,
// k_bfsd hist; standing_arms.cjs). The baseline is the previous step's four. The record holds appendix B's eight
// fields; totals are drift, never credit (Fable 25 §2.4). Hash-neutral: this file never touches src/.
//
//   node tools/calibration_arms/step_record.cjs run --out <stepDir> --emer-scenario <file> [--root <worktree>]
//        [--only hist,emer,k_rate_emer,k_bfsd_hist] [--claim-pin [--hook <spec>]]
//     Runs the four in a THROWAWAY worktree (clean src/ and data/source/ required), one at a time. Each arm is
//     applied, run and reverted with git checkout. Writes <stepDir>/<run>/ and <stepDir>/runs.json.
//     --claim-pin applies claim_pin.cjs for the whole step (a screen tool, §176.6); --hook sets its spec. Without
//     --hook the pin is off and the runs must land on the frozen hashes.
//   node tools/calibration_arms/step_record.cjs record --reg <registration.json> --step <stepDir>
//        --base <baseDir | hist=<dir>,emer=<dir>,k_rate_emer=<dir>,k_bfsd_hist=<dir>> --out <record.md>
//        [--protected <protected_reads.json>] [--root <repo>] [--sidecars <dir>] [--library <dir>[,<dir>...]]
//     --step takes the same two forms as --base. The checkers' outputs (verify, consistency, health) are cached
//     as <run>.<kind>.txt in the step dir, or in --sidecars when --step is a list.
//     --library names the from-w0 library's roots: every *.verify.txt under them is read for SHAPE reds (below).
//     Writes the record and exits 0 on LAND, 2 on REVERT, 3 on a usage or input error.
//
// A registration (written BEFORE the run): { "row", "title", "diff", "w_star", "front", "target": [read...] }.
// A read is one of (every read names its "kind"):
//   manned      { cell, faction, min_weeks, window?: [a,b] }      a brigade of faction stands on cell
//   brigade     { brigade, min_weeks, window?, cell?, sector?, min_personnel? }   one brigade active (on cell / with a sector / at strength)
//   quiet       { muns: [mun...], window?: [a,b] }                 no control event in those municipalities
//   field_in    { field, window: [a,b] }                         a final-state turn field (dotted path) in the window
//   op          { name, start_between?, roster_includes?, roster_excludes?, objectives_captured_min?, launched? }
//   owner_at    { cell, owner, week, tolerance_weeks? }            cell's owner at week (+ tolerance)
//   falls_in    { cell, to, window: [a,b] }                        first capture by `to` inside the window
//   west_set    { max_missed }                                     the baseline's western falls still fall (T4)
//   verify_line { pattern }                                        a regex that must match the verify output
// A read may carry "runs": [...] to apply to some runs only (default: all four).
// A read may carry "class": "HARD" (the default) or "RECORDED" (Fable 26 §2.1; ruling §184.1). A RECORDED read
// prints in the record, marked RECORDED, and is never a licence.
// The HARD set is read on the pair (ruling §188.1): A (strict health included), the B floors, C and the HARD
// protected reads gate hist and emer only. On the k_rate and k_bfsd arms only the row's own target gates; every
// other arm read (strict health, the B floors, the guard ledger) is measured and RECORDED.
// C (new verify red lines vs baseline) is keyed by cell: a red is new only if its op:<mun>:<cell> was not red in
// the baseline (Fable 26 appendix B). A red line with no cell id is keyed by its text. A new SHAPE-tier red is
// RECORDED, never a licence, whether or not it names a cell (Fable 26 §2.1; ruling §191.2): it becomes the target
// of a named later row. The record says whether its cell is already SHAPE red at another week, on any of the four
// base runs or in the library (ruling §188.4). Only a new red outside the SHAPE tier (a GATE-tier line, which A's
// guard RESULT also reads) is still a licence.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');

const RUNS = Object.freeze(['hist', 'emer', 'k_rate_emer', 'k_bfsd_hist']);
const PAIR = Object.freeze(['hist', 'emer']);
const RUN_DEF = Object.freeze({
    hist: { mode: 'hist', arm: null },
    emer: { mode: 'emer', arm: null },
    k_rate_emer: { mode: 'emer', arm: 'k_rate' },
    k_bfsd_hist: { mode: 'hist', arm: 'k_bfsd' },
});
const SCENARIO = Object.freeze({
    hist: 'data/scenarios/apr1992_definitive_188w.json',
    emer: 'data/scenarios/apr1992_definitive_188w_emergent_local.json',
});
// Frozen at aebd6c257 (tag engine-freeze-20261202; §174.2) and the standing arms (§173.5b, #948).
const FROZEN = Object.freeze({ hist: '542ff63d36c62473', emer: '1560fdeddaba4826', k_rate_emer: '9d0720467f97b433', k_bfsd_hist: '4b1cdcd09977ac74' });
// B (re-derived at the calibration exit, §201.5; #947 values held where the rule would loosen): raw checkpoint floors and the non-repeat battle floor (hist / emer).
const B = Object.freeze({ floors: { jan1993: 686, apr1994: 679, apr1995: 674, oct1995: 623 }, battles: { hist: 380, emer: 382 } });
const CHECK_WEEKS = Object.freeze([43, 104, 156, 188]);
const L3 = Object.freeze(['lopare', 'sekovici', 'kalesija']);

// ---------- run-directory reads ----------
/** A run dir is the runner's --out (one child dir) or the leaf itself. */
function leaf(d) {
    if (fs.existsSync(path.join(d, 'run_summary.json'))) return d;
    const kids = fs.readdirSync(d).filter((x) => fs.statSync(path.join(d, x)).isDirectory()).sort();
    if (kids.length !== 1) throw new Error(`${d}: expected one run directory, found ${kids.length}`);
    return path.join(d, kids[0]);
}
const readJson = (d, f) => JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'));
const jsonl = (d, f) => fs.readFileSync(path.join(d, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const mun = (o) => String(o || '').split(':')[1];

function loadRun(dir) {
    const d = leaf(dir);
    const fin = readJson(d, 'final_save.json');
    const s = fin.state || fin;
    const ev = (s.political.control_events || []).slice().sort((a, b) => a.turn - b.turn || String(a.settlement_id).localeCompare(String(b.settlement_id)));
    const init = s.political.initial_political_controllers || {};
    const wr = jsonl(d, 'weekly_report.jsonl');
    const battles = [];
    for (const r of wr) for (const b of r.battles || []) battles.push({ t: Number(String(b.battle_id).split(':')[0]), ...b });
    const bdeByTurn = new Map();
    for (const r of jsonl(d, 'brigade_temporal_log.jsonl')) {
        const t = r.turn ?? (r.week_index ?? 0) + 1;
        if (!bdeByTurn.has(t)) bdeByTurn.set(t, []);
        bdeByTurn.get(t).push(r);
    }
    return { dir: d, hash: readJson(d, 'run_summary.json').final_state_hash, s, ev, init, battles, bdeByTurn, aars: readJson(d, 'operation_aars.json') };
}

/** Owner map at turn w (events with turn <= w), and the event that set each changed cell. */
function ownersAt(run, w) {
    const own = { ...run.init };
    const by = {};
    for (const e of run.ev) {
        if (e.turn > w) break;
        own[e.settlement_id] = e.to;
        by[e.settlement_id] = e;
    }
    return { own, by };
}

// ---------- measures ----------
/** §110: non-repeat battles = all battles less probes on a cell the same corps probes 5+ times (fable-16 loops.cjs). */
function battleCounts(run) {
    const isP = (b) => /^probe_/.test(b.operation_name || '');
    const key = (b) => `${String(b.operation_id || '').split(':')[0]}|${b.target_osid}`;
    const cnt = {};
    for (const b of run.battles) if (isP(b)) cnt[key(b)] = (cnt[key(b)] || 0) + 1;
    let loop = 0;
    let probes = 0;
    for (const b of run.battles)
        if (isP(b)) {
            probes++;
            if (cnt[key(b)] >= 5) loop++;
        }
    return { total: run.battles.length, ops: run.battles.length - probes, repeat_probes: loop, other_probes: probes - loop, distinct_cells: new Set(run.battles.map((b) => b.target_osid)).size, non_repeat: run.battles.length - loop };
}

let ADJ = null;
function adjacency(root) {
    if (ADJ) return ADJ;
    const g = JSON.parse(fs.readFileSync(path.join(root, 'data/derived/operational/operational_contact_graph.json'), 'utf8'));
    ADJ = new Map();
    for (const e of g.edges || []) {
        if (!e || !e.a || !e.b) continue;
        if (!ADJ.has(e.a)) ADJ.set(e.a, new Set());
        if (!ADJ.has(e.b)) ADJ.set(e.b, new Set());
        ADJ.get(e.a).add(e.b);
        ADJ.get(e.b).add(e.a);
    }
    return ADJ;
}

/** EMPTY-FRONT-CELL (Fable 25 appendix A): front cells (an adjacent cell has another owner) with no active brigade of the owner. */
function emptyFrontCells(run, w, root) {
    const adj = adjacency(root);
    const { own } = ownersAt(run, w);
    const manned = new Set();
    for (const r of run.bdeByTurn.get(w) || []) if ((r.status || 'active') === 'active' && r.location_osid) manned.add(`${r.faction}|${r.location_osid}`);
    const out = { RBiH: 0, RS: 0, HRHB: 0, front: 0 };
    for (const [c, ns] of [...adj.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
        const o = own[c];
        if (!o) continue;
        let front = false;
        for (const n of ns) if (own[n] && own[n] !== o) front = true;
        if (!front) continue;
        out.front++;
        if (!manned.has(`${o}|${c}`)) out[o] = (out[o] || 0) + 1;
    }
    return out;
}

/** Fable 25 celldelta: cells whose owner differs between base and step at w, with owners and capture weeks. */
function cellDelta(base, step, w) {
    const a = ownersAt(base, w);
    const b = ownersAt(step, w);
    const ids = [...new Set([...Object.keys(a.own), ...Object.keys(b.own)])].sort();
    const rows = [];
    for (const id of ids) {
        if (a.own[id] === b.own[id]) continue;
        const ea = a.by[id];
        const eb = b.by[id];
        rows.push(`${id} base=${a.own[id]}${ea ? `@t${ea.turn}` : '(start)'} step=${b.own[id]}${eb ? `@t${eb.turn}` : '(start)'}`);
    }
    return rows;
}

/** The first turn where the two runs differ (control events, brigade location/personnel, battles), and its front. */
function firstDivergence(base, step) {
    const maxT = Math.max(...base.bdeByTurn.keys(), ...step.bdeByTurn.keys());
    const evAt = (r, t) => r.ev.filter((e) => e.turn === t).map((e) => `${e.settlement_id}>${e.to}`).sort();
    const bAt = (r, t) => r.battles.filter((b) => b.t === t).map((b) => `${b.target_osid}|${b.attacker_faction}|${b.outcome}|${b.power_ratio}`).sort();
    const bdeAt = (r, t) => new Map((r.bdeByTurn.get(t) || []).map((x) => [x.brigade_id, `${x.location_osid}|${x.personnel}|${x.status}`]));
    for (let t = 1; t <= maxT; t++) {
        const diffs = [];
        const ea = evAt(base, t);
        const eb = evAt(step, t);
        for (const x of eb) if (!ea.includes(x)) diffs.push(`control ${x}`);
        for (const x of ea) if (!eb.includes(x)) diffs.push(`control (base only) ${x}`);
        const ba = bdeAt(base, t);
        const bb = bdeAt(step, t);
        for (const id of [...new Set([...ba.keys(), ...bb.keys()])].sort()) if (ba.get(id) !== bb.get(id)) diffs.push(`brigade ${id}: ${ba.get(id) ?? '-'} -> ${bb.get(id) ?? '-'}`);
        const xa = bAt(base, t);
        const xb = bAt(step, t);
        if (xa.join(';') !== xb.join(';')) diffs.push(`battles ${xa.length} -> ${xb.length}`);
        if (diffs.length) {
            const muns = new Set();
            for (const d of diffs) for (const m of d.matchAll(/op:([a-z_0-9]+):/g)) muns.add(m[1]);
            return { turn: t, front: [...muns].sort(), sample: diffs.slice(0, 6), count: diffs.length };
        }
    }
    return null;
}

// ---------- the reads ----------
function evalRead(read, run, ctx) {
    const k = read.kind;
    if (k === 'manned') {
        const [a, b] = read.window || [1, 188];
        let n = 0;
        for (let t = a; t <= b; t++) if ((run.bdeByTurn.get(t) || []).some((r) => r.location_osid === read.cell && r.faction === read.faction && (r.status || 'active') === 'active')) n++;
        return { pass: n >= read.min_weeks, evidence: `${read.cell} manned by ${read.faction} ${n} of ${b - a + 1} weeks (need ${read.min_weeks})` };
    }
    if (k === 'quiet') {
        // No control event in the named municipalities (the eastern rows' L1-L3 read, §173.6), inside the window.
        const [a, b] = read.window || [1, 188];
        const hits = run.ev.filter((e) => e.turn >= a && e.turn <= b && read.muns.includes(mun(e.settlement_id))).map((e) => `t${e.turn} ${e.settlement_id}>${e.to}`);
        return { pass: hits.length === 0, evidence: `${read.muns.join('/')} control events t${a}-${b}: ${hits.length ? hits.join(', ') : 'none'}` };
    }
    if (k === 'brigade') {
        // One brigade's weekly rows: active, and optionally on `cell` and/or holding a sector.
        const [a, b] = read.window || [1, 188];
        let n = 0;
        for (let t = a; t <= b; t++) {
            const r = (run.bdeByTurn.get(t) || []).find((x) => x.brigade_id === read.brigade);
            if (r && (r.status || 'active') === 'active' && (!read.cell || r.location_osid === read.cell) && (!read.sector || !!r.sector_id) && (read.min_personnel == null || Number(r.personnel) >= read.min_personnel)) n++;
        }
        const what = [read.cell ? `on ${read.cell}` : '', read.sector ? 'with a sector' : '', read.min_personnel != null ? `at ${read.min_personnel}+ men` : ''].filter(Boolean).join(' ') || 'active';
        return { pass: n >= read.min_weeks, evidence: `${read.brigade} ${what} ${n} of ${b - a + 1} weeks (need ${read.min_weeks})` };
    }
    if (k === 'field_in') {
        // A numeric turn field of the final state (dotted path), inside an inclusive window.
        const v = String(read.field).split('.').reduce((o, key) => (o == null ? undefined : o[key]), run.s);
        const ok = typeof v === 'number' && v >= read.window[0] && v <= read.window[1];
        return { pass: ok, evidence: `${read.field} = ${v === undefined ? 'unset' : v} (window ${read.window.join('-')})` };
    }
    if (k === 'op') {
        const re = new RegExp(read.name, 'i');
        const ops = run.aars.filter((o) => re.test(String(o.operation_name))).sort((x, y) => x.started_turn - y.started_turn);
        if (read.launched === false) return { pass: ops.length === 0, evidence: `${ops.length} launch(es) of /${read.name}/` };
        if (!ops.length) return { pass: false, evidence: `/${read.name}/ never launched` };
        const o = ops[0];
        const bde = o.participating_brigades || [];
        const fails = [];
        if (read.start_between && (o.started_turn < read.start_between[0] || o.started_turn > read.start_between[1])) fails.push(`start t${o.started_turn} outside ${read.start_between.join('-')}`);
        for (const x of read.roster_includes || []) if (!bde.includes(x)) fails.push(`roster lacks ${x}`);
        for (const x of read.roster_excludes || []) if (bde.includes(x)) fails.push(`roster has ${x}`);
        const cap = (o.objectives_captured || []).length;
        if (read.objectives_captured_min !== undefined && cap < read.objectives_captured_min) fails.push(`took ${cap} < ${read.objectives_captured_min}`);
        return { pass: fails.length === 0, evidence: `${o.operation_name} t${o.started_turn}-${o.ended_turn} ${bde.length} bde, ${cap}/${(o.objectives_targeted || []).length}, ${o.end_rule || o.outcome}${fails.length ? `; ${fails.join('; ')}` : ''}` };
    }
    if (k === 'owner_at') {
        const w = read.week + (read.tolerance_weeks || 0);
        const { own, by } = ownersAt(run, w);
        const e = by[read.cell];
        return { pass: own[read.cell] === read.owner, evidence: `${read.cell} ${own[read.cell]}${e ? `@t${e.turn}` : '(start)'} at t${w} (need ${read.owner})` };
    }
    if (k === 'falls_in') {
        const e = run.ev.find((x) => x.settlement_id === read.cell && x.to === read.to);
        const ok = !!e && e.turn >= read.window[0] && e.turn <= read.window[1];
        return { pass: ok, evidence: `${read.cell} first to ${read.to} ${e ? `t${e.turn}` : 'never'} (window ${read.window.join('-')})` };
    }
    if (k === 'west_set') {
        // eastern_score.cjs T4, against this run's own baseline.
        const base = ctx.base;
        if (!base) return { pass: false, evidence: 'no baseline run' };
        const oct = ctx.oct;
        const E9 = ['sekovici', 'vlasenica', 'milici', 'zvornik', 'bratunac', 'lopare', 'ugljevik', 'kalesija', 'osmaci'];
        const uEnd = ownersAt(base, 188).own;
        const u0 = base.init;
        const cEnd = ownersAt(run, 188).own;
        const west = Object.keys(uEnd).sort().filter((c) => !E9.includes(mun(c)) && u0[c] !== uEnd[c] && ['RBiH', 'HRHB'].includes(uEnd[c]) && uEnd[c] === oct[c]);
        const missed = west.filter((c) => cEnd[c] !== uEnd[c]);
        return { pass: missed.length <= (read.max_missed ?? 0), evidence: `western set ${west.length}, missed ${missed.length} ${JSON.stringify(missed)}` };
    }
    if (k === 'verify_line') {
        const ok = new RegExp(read.pattern, 'm').test(ctx.verify || '');
        return { pass: ok, evidence: `verify ${ok ? 'matches' : 'lacks'} /${read.pattern}/` };
    }
    return { pass: false, evidence: `unknown read kind ${k}` };
}
const readLabel = (r) => r.label || `${r.kind} ${r.cell || r.brigade || r.field || r.name || r.pattern || ''}`.trim();
const appliesTo = (r, name) => !r.runs || r.runs.includes(name);
const CLASSES = Object.freeze(['HARD', 'RECORDED']);
/** A read's class (Fable 26 §2.1): HARD when missing; anything but HARD or RECORDED is an input error. */
function readClass(r) {
    const c = r.class === undefined ? 'HARD' : r.class;
    if (!CLASSES.includes(c)) throw new Error(`read "${readLabel(r)}": class must be HARD or RECORDED, not ${JSON.stringify(r.class)}`);
    return c;
}

// ---------- the three repo checkers ----------
const CHECKER = Object.freeze({
    verify: (runLeaf) => ['tools/verify_checkpoints.cjs', runLeaf],
    consistency: (runLeaf) => ['tools/validate_run_consistency.cjs', runLeaf],
    health: (runLeaf) => ['tools/engine_health_gate.cjs', runLeaf, '--horizon', '188w', '--strict'],
});
const KEY_RE = /^# sidecar-key ([0-9a-f]{64})\r?\n/;
/**
 * What a checker's verdict depends on, under the repo root (#968 Codex review): the three checker
 * entries (health spawns consistency), every gate library they import, and the scoring inputs they
 * read (painted references, health thresholds, operational geometry, the anchor list in src).
 */
const CHECKER_INPUTS = Object.freeze([
    'tools/verify_checkpoints.cjs',
    'tools/validate_run_consistency.cjs',
    'tools/engine_health_gate.cjs',
    'tools/lib',
    'data/source/calibration',
    'data/calibration',
    'data/derived/operational',
    'src/scenario/historical_anchors.ts',
]);
/** Every file under `p` (a file or a directory), relative to `base`, sorted. */
function filesUnder(base, p) {
    const full = path.join(base, p);
    if (!fs.existsSync(full)) return [];
    if (!fs.statSync(full).isDirectory()) return [p];
    return fs.readdirSync(full).sort().flatMap((x) => filesUnder(base, path.posix.join(p, x)));
}
/** sha256 of a file's bytes. Not memoised: a file rewritten within one process must rehash. */
const fileHash = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
/**
 * Codex #949 (P1), widened on the #968 review: a cached sidecar is bound to everything it scored.
 * The key hashes the checker kind; each file of CHECKER_INPUTS under root (path and bytes); the root's
 * git HEAD when it is a repo (a commit touching anything else the checkers load rescores too); and every
 * top-level artifact of the run (path and bytes). A rerun into the same directory, a changed gate
 * library or threshold, or a new commit gives a new key, so old scores are never reused.
 */
function sidecarKey(kind, root, runLeaf) {
    const h = crypto.createHash('sha256');
    h.update(`kind ${kind}\n`);
    for (const rel of CHECKER_INPUTS.flatMap((p) => filesUnder(root, p))) h.update(`input ${rel} ${fileHash(path.join(root, rel))}\n`);
    const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
    h.update(`head ${head.status === 0 ? head.stdout.trim() : 'not a repo'}\n`);
    for (const f of fs.readdirSync(runLeaf).sort()) {
        const p = path.join(runLeaf, f);
        if (fs.statSync(p).isFile()) h.update(`run ${f} ${fileHash(p)}\n`);
    }
    return h.digest('hex');
}
/** A sidecar's text without its key line. */
const stripKey = (txt) => txt.replace(KEY_RE, '');
function sidecar(stepDir, name, kind, root, runLeaf) {
    const f = path.join(stepDir, `${name}.${kind}.txt`);
    const key = sidecarKey(kind, root, runLeaf);
    if (fs.existsSync(f)) {
        const old = fs.readFileSync(f, 'utf8');
        const m = KEY_RE.exec(old);
        if (m && m[1] === key) return stripKey(old);
        // Unkeyed (pre-#949) or bound to other artifacts: rescore.
    }
    const r = spawnSync(process.execPath, CHECKER[kind](runLeaf), { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const txt = `${r.stdout || ''}${r.stderr || ''}\nexit ${r.status}\n`;
    fs.writeFileSync(f, `# sidecar-key ${key}\n${txt}`, 'utf8');
    return txt;
}
/**
 * Codex #949 (:525): guard events per violation, not per red category. parseVerify gives a G row as
 * 'PASS', 'RED (n)' (n red cells), 'RED' or 'n/a'; an uncounted red or a missing row counts once.
 */
function guardEvents(g) {
    if (g === 'PASS') return 0;
    const m = /^RED \((\d+)\)$/.exec(String(g));
    return m ? Number(m[1]) : 1;
}
const exitOf = (txt) => Number((txt.match(/\nexit (\d+)\s*$/) || [])[1] ?? NaN);

function parseVerify(txt) {
    const sc = {};
    for (const m of txt.matchAll(/^\s+(jan1993|apr1994|apr1995|oct1995)\s+(\d+) \/ \d+/gm)) sc[m[1]] = Number(m[2]);
    const result = (txt.match(/^RESULT: .*$/m) || ['RESULT: (missing)'])[0];
    const g = {};
    for (const id of ['G1', 'G2', 'G3', 'G4']) {
        const block = txt.split(new RegExp(`^  ${id} `, 'm'))[1];
        // The row runs to the next line indented by two (the next row) or not at all (the next section).
        // A red row prints its cells between triple asterisks, or FAIL/RED; a green row ends in ** PASS **.
        const row = block ? block.split(/\r?\n(?: {2}\S|\S)/)[0] : '';
        const reds = (row.match(/^\s+\*\*\*.*\*\*\*\s*$/gm) || []).length;
        g[id] = !block ? 'n/a' : reds ? `RED (${reds})` : /\*\* PASS \*\*/.test(row) ? 'PASS' : /FAIL|RED/.test(row) ? 'RED' : 'n/a';
    }
    const enclave = [...txt.matchAll(/^ {2}(\S[^\n]*?)\s{2,}(?:RBiH|RS|HRHB)[^\n]*\*\* ([A-Z ]+) \*\*/gm)].map((m) => `${m[1].trim()} ${m[2]}`);
    const provenance = /EASTERN CAPTURE PROVENANCE[\s\S]*?\*\* ([A-Z]+) \*\*/.exec(txt);
    const reds = txt.split('\n').filter((l) => /\bRED\b|FAIL|BREACH/.test(l) && !/\bnot\b.*RED|RED-EXPECTED: 0/.test(l)).map((l) => l.trim().replace(/\s+/g, ' '));
    return { scores: sc, result, guard_intact: /guard intact/.test(result), g, enclave, provenance: provenance ? provenance[1] : 'n/a', reds };
}
function parseHealth(txt) {
    const idle = /idle_execution_ops\s+net (\d+) <= \d+ \(raw (\d+)/.exec(txt) || /idle_execution_ops\s+(\d+)/.exec(txt);
    const kw = /kw_ratio\s+([\d.]+)/.exec(txt);
    const fails = txt.split('\n').filter((l) => /^\s*\[FAIL\]/.test(l)).map((l) => l.trim());
    return { exit: exitOf(txt), idle: idle ? (idle[2] ? `net ${idle[1]} raw ${idle[2]}` : idle[1]) : 'n/a', kw: kw ? Number(kw[1]) : NaN, fails };
}
/** The library's strict-health cell (ruling §186.3): PASS/FAIL, the idle count, and the failing checks' names. */
function healthCell(h) {
    const names = h.fails.map((l) => (/^\[FAIL\]\s+(\S+)/.exec(l) || [])[1]).filter(Boolean);
    return `${h.exit === 0 ? 'PASS' : 'FAIL'} idle ${h.idle}${h.exit !== 0 && names.length ? ` (${names.join(', ')})` : ''}`;
}

/** A verify red line's keys: its op:<mun>:<cell> ids, or (none printed) its own text (Fable 26 appendix B). */
const redKeys = (line) => {
    const ids = line.match(/op:[a-z0-9_]+:[a-z0-9_]+/g);
    return ids ? [...new Set(ids)] : [line];
};
/** C keyed by cell: the step's red lines that name a key (cell) not red anywhere in the baseline, and those keys. */
function newCReds(stepReds, baseReds) {
    const was = new Set(baseReds.flatMap(redKeys));
    const lines = [];
    const keys = new Set();
    for (const l of stepReds) {
        const fresh = redKeys(l).filter((k) => !was.has(k));
        if (!fresh.length) continue;
        lines.push(l);
        for (const k of fresh) keys.add(k);
    }
    return { lines, keys: [...keys].sort() };
}

/** The cell keys of a verify output's SHAPE red lines. */
const shapeKeys = (reds) => reds.filter((l) => /SHAPE RED/.test(l)).flatMap((l) => l.match(/op:[a-z0-9_]+:[a-z0-9_]+/g) || []);
const sameRun = (a, b) => a.replace(/\s*exit \d+\s*$/, '') === b.replace(/\s*exit \d+\s*$/, '');
/** The library (ruling §188.4): every *.verify.txt under the roots, in path order. */
function readLibrary(roots) {
    const out = [];
    const walk = (d) => {
        const kids = fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        for (const x of kids) {
            const p = path.join(d, x.name);
            if (x.isDirectory()) {
                if (x.name !== 'node_modules' && x.name !== 'state') walk(p);
            } else if (x.name.endsWith('.verify.txt')) out.push({ file: p, text: stripKey(fs.readFileSync(p, 'utf8')) });
        }
    };
    for (const r of roots) walk(r);
    return out;
}
/**
 * The cells already SHAPE red somewhere other than the step itself: on the four base runs, or in a library file
 * that is not a copy of one of the step's own verify outputs. Maps cell -> where it was red.
 */
function knownShapeCells(baseVerifyTexts, library, stepVerifyTexts) {
    const known = new Map();
    const add = (k, where) => {
        if (!known.has(k)) known.set(k, []);
        known.get(k).push(where);
    };
    for (const [n, t] of Object.entries(baseVerifyTexts)) for (const k of new Set(shapeKeys(parseVerify(t).reds))) add(k, `base ${n}`);
    for (const f of library) {
        if (stepVerifyTexts.some((t) => sameRun(t, f.text))) continue;
        for (const k of new Set(shapeKeys(parseVerify(f.text).reds))) add(k, f.file);
    }
    return known;
}

// ---------- record ----------
function parseBase(spec) {
    if (!spec.includes('=')) return Object.fromEntries(RUNS.map((n) => [n, path.join(spec, n)]));
    return Object.fromEntries(spec.split(',').map((x) => x.split('=')));
}

function buildRecord({ reg, step, sideDir, base, protectedReads, root, library = [] }) {
    const oct = JSON.parse(fs.readFileSync(path.join(root, 'data/source/calibration/painted_control_oct1995.json'), 'utf8')).by_settlement_id;
    const runs = {};
    const bases = {};
    const side = {};
    for (const n of RUNS) {
        runs[n] = loadRun(step[n]);
        bases[n] = base[n] ? loadRun(base[n]) : null;
        const v = sidecar(sideDir, n, 'verify', root, runs[n].dir);
        const c = sidecar(sideDir, n, 'consistency', root, runs[n].dir);
        const h = sidecar(sideDir, n, 'health', root, runs[n].dir);
        side[n] = { verify: parseVerify(v), verifyTxt: v, consistency: exitOf(c), health: parseHealth(h) };
        if (bases[n]) {
            const bd = path.join(sideDir, '_base');
            fs.mkdirSync(bd, { recursive: true });
            side[n].baseVerifyTxt = sidecar(bd, n, 'verify', root, bases[n].dir);
            side[n].baseVerify = parseVerify(side[n].baseVerifyTxt);
        }
    }
    const known = knownShapeCells(
        Object.fromEntries(RUNS.filter((n) => side[n].baseVerifyTxt).map((n) => [n, side[n].baseVerifyTxt])),
        library,
        RUNS.map((n) => side[n].verifyTxt),
    );
    const L = [];
    const licences = [];
    const recorded = [];
    const wStar = Number(reg.w_star);
    for (const r of [...(reg.target || []), ...protectedReads]) readClass(r);
    // 1
    L.push(`# Step record: row ${reg.row} — ${reg.title || ''}`.trimEnd(), '');
    L.push('## 1. Registration', `- tip: ${reg.tip || '(not given)'}`, `- diff: ${reg.diff}`, `- w*: ${wStar}`, `- front: ${reg.front}`);
    for (const r of reg.target || []) L.push(`- target read: ${readLabel(r)} ${JSON.stringify(r)}`);
    if (!(reg.target || []).length) L.push('- target read: none (identity step)');
    // 2
    L.push('', '## 2. Final hashes and the prefix check', '| run | step hash | baseline hash | frozen pin | first divergence | front |', '|---|---|---|---|---|---|');
    const div = {};
    for (const n of RUNS) {
        const b = bases[n];
        div[n] = b ? firstDivergence(b, runs[n]) : undefined;
        const d = div[n];
        L.push(`| ${n} | ${runs[n].hash} | ${b ? b.hash : '-'} | ${FROZEN[n]}${runs[n].hash === FROZEN[n] ? ' (equal)' : ''} | ${d === undefined ? 'no baseline' : d ? `t${d.turn} (${d.count} items)` : 'none'} | ${d ? d.front.join(', ') : '-'} |`);
        if (d && d.turn < wStar) {
            L.push(`  - ${n}: diverges at t${d.turn}, BEFORE w* ${wStar}: ${d.sample.join(' ; ')}`);
            if (PAIR.includes(n)) licences.push(`REVERT: ${n} diverges at t${d.turn}, before w* (Fable 25 §2.6: the first divergence is not the designed effect at w*)`);
        }
    }
    // 3
    L.push('', '## 3. Target read', '| run | read | class | result | evidence |', '|---|---|---|---|---|');
    const targetFail = {};
    for (const n of RUNS)
        for (const r of reg.target || []) {
            if (!appliesTo(r, n)) continue;
            const x = evalRead(r, runs[n], { base: bases[n], oct, verify: side[n].verifyTxt });
            const cls = readClass(r);
            if (!x.pass && cls === 'HARD') targetFail[n] = true;
            if (!x.pass && cls === 'RECORDED') recorded.push(`target read fails on ${n}: ${readLabel(r)} (${x.evidence})`);
            L.push(`| ${n} | ${readLabel(r)} | ${cls} | ${x.pass ? 'PASS' : 'FAIL'} | ${x.evidence} |`);
        }
    // Ruling §188.1: the target is HARD on all four runs (Fable 26 §3: it must hold on all four).
    for (const n of RUNS) if (targetFail[n]) licences.push(`REVERT: the target read fails on ${n} (§2.6; §188.1: the target gates all four)`);
    // 4
    L.push('', '## 4. Strict health and the B floors on every run (HARD on the pair, RECORDED on the arms); A and C on the pair; the arm ledger (RECORDED)');
    for (const n of RUNS) {
        // Rulings §187.1, §188.1: strict health is a merge guard, HARD on the pair; on the arms it is measured and RECORDED.
        const h = side[n].health;
        const hard = PAIR.includes(n);
        const fails = h.fails.length ? ` ${h.fails.join(' | ')}` : '';
        L.push(`- ${n} ${hard ? 'A' : 'RECORDED'} ${h.exit === 0 ? 'PASS' : 'RED '} engine_health_gate --strict: exit ${h.exit}, idle ${h.idle}${fails}`);
        if (h.exit !== 0 && hard) licences.push(`REVERT: strict health fails on ${n}: exit ${h.exit}${fails} (§188.1: a merge guard, HARD on the pair)`);
        if (h.exit !== 0 && !hard) recorded.push(`strict health fails on ${n}: exit ${h.exit}${fails} (§188.1: RECORDED on the arms)`);
    }
    for (const n of RUNS) {
        // Ruling §188.4: the B floors print as their own line on every run; HARD on the pair, RECORDED on the arms.
        const sc = side[n].verify.scores;
        const hard = PAIR.includes(n);
        const under = Object.entries(B.floors).filter(([k, f]) => !(sc[k] >= f));
        const cells = Object.entries(B.floors).map(([k, f]) => `${k} ${sc[k]} ${sc[k] >= f ? '>=' : '<'} ${f}`);
        L.push(`- ${n} B ${hard ? 'HARD' : 'RECORDED'} ${under.length ? 'RED ' : 'PASS'} floors: ${cells.join(', ')}`);
        for (const [k, f] of under) {
            if (hard) licences.push(`REVERT unless each lost cell is defect-bought (§2.6, §5): ${n} ${k} raw ${sc[k]} < B ${f}; read section 6`);
            else recorded.push(`B floor under on ${n}: ${k} raw ${sc[k]} < B ${f} (§188.1: RECORDED on the arms)`);
        }
    }
    for (const n of PAIR) {
        const s = side[n];
        const bc = battleCounts(runs[n]);
        const floor = B.battles[RUN_DEF[n].mode];
        const silent = bases[n] ? [...new Set(bases[n].aars.map((o) => o.corps_id))].filter((c) => c && !runs[n].aars.some((o) => o.corps_id === c)).sort() : [];
        const a = [
            ['validate_run_consistency', s.consistency === 0, `exit ${s.consistency}`],
            ['guard (verify RESULT)', s.verify.guard_intact, s.verify.result],
            ['G1 / G2 / G4', ['G1', 'G2', 'G4'].every((g) => s.verify.g[g] === 'PASS'), ['G1', 'G2', 'G4'].map((g) => `${g} ${s.verify.g[g]}`).join(', ')],
            ['eastern capture provenance', s.verify.provenance === 'CLEAN', s.verify.provenance],
            ['enclave guard', s.verify.enclave.every((e) => / (HOLDS|FALLS ON SCHEDULE)$/.test(e)), s.verify.enclave.filter((e) => !/ (HOLDS|FALLS ON SCHEDULE)$/.test(e)).join('; ') || `${s.verify.enclave.length} lines hold or fall on schedule`],
            [`non-repeat battles >= ${floor}`, bc.non_repeat >= floor, `${bc.non_repeat} (total ${bc.total}, ops ${bc.ops}, repeat probes ${bc.repeat_probes}, other probes ${bc.other_probes}, distinct cells ${bc.distinct_cells})`],
            ['no corps silent', silent.length === 0, silent.length ? `silent vs baseline: ${silent.join(', ')}` : bases[n] ? 'every baseline corps launches' : 'no baseline'],
        ];
        for (const [k, ok, ev] of a) {
            L.push(`- ${n} A ${ok ? 'PASS' : 'RED '} ${k}: ${ev}`);
            if (!ok) licences.push(`REVERT: A red on ${n}: ${k} (§2.6)`);
        }
        // Keyed by cell (Fable 26 appendix B): a red whose cell was already red in the baseline is not new.
        const newC = s.baseVerify ? newCReds(s.verify.reds, s.baseVerify.reds) : { lines: [], keys: [] };
        // Ruling §191.2: a new SHAPE-tier red is RECORDED, never a licence (the target of a named later row).
        // §188.4 (a cell already SHAPE red at another week, on the base or in the library) is its narrower case
        // and keeps its own line. A new red outside the SHAPE tier is still a licence.
        const freshLines = [];
        for (const l of newC.lines) {
            const keys = redKeys(l).filter((k) => newC.keys.includes(k));
            if (!/SHAPE RED/.test(l)) {
                freshLines.push(l);
            } else if (keys.every((k) => known.has(k))) {
                const where = keys.map((k) => `${k} also SHAPE red on ${known.get(k).length} other run(s): ${known.get(k).slice(0, 3).join('; ')}${known.get(k).length > 3 ? '; ...' : ''}`);
                L.push(`- ${n} C RECORDED a SHAPE red already red at another week: ${l} (${where.join(' / ')})`);
                recorded.push(`SHAPE red on ${n} already red at another week: ${keys.join(', ')} (Fable 26 §2.1; §188.4)`);
            } else {
                L.push(`- ${n} C RECORDED a new SHAPE-tier red: ${l} (the target of a named later row)`);
                recorded.push(`new SHAPE-tier red on ${n}: ${keys.join(', ')} (Fable 26 §2.1; §191.2)`);
            }
        }
        const freshKeys = [...new Set(freshLines.flatMap((l) => redKeys(l).filter((k) => newC.keys.includes(k))))].sort();
        L.push(`- ${n} C ${freshLines.length ? 'RED ' : 'PASS'} new GATE-tier red cells vs baseline: ${freshLines.length ? `${freshKeys.join(', ')}: ${freshLines.join(' | ')}` : 'none'}`);
        if (freshLines.length) licences.push(`REVERT: a new GATE-tier red on ${n}: ${freshKeys.join(', ')} (§2.6, §5; a SHAPE-tier red is RECORDED, §191.2)`);
    }
    L.push(`- library: ${library.length} verify file(s) read for SHAPE reds`);
    let armsWorse = 0;
    for (const n of ['k_rate_emer', 'k_bfsd_hist']) {
        const ledger = (r, v) => ({ l3: r.ev.filter((e) => L3.includes(mun(e.settlement_id))).map((e) => `t${e.turn} ${e.settlement_id}>${e.to}`), g1: v.g.G1, g4: v.g.G4, enclave: v.enclave.filter((e) => !/ (HOLDS|FALLS ON SCHEDULE)$/.test(e)) });
        const s = ledger(runs[n], side[n].verify);
        const b = bases[n] ? ledger(bases[n], side[n].baseVerify) : null;
        const evs = (x) => x.l3.length + guardEvents(x.g1) + guardEvents(x.g4) + x.enclave.length;
        const worse = b ? evs(s) > evs(b) : false;
        if (worse) armsWorse++;
        L.push(`- ${n} RECORDED ledger: L1-L3 ${JSON.stringify(s.l3)}; G1 ${s.g1}; G4 ${s.g4}; enclave ${s.enclave.length ? s.enclave.join('; ') : 'clean'}${b ? ` | baseline: L1-L3 ${JSON.stringify(b.l3)}; G1 ${b.g1}; G4 ${b.g4}; enclave ${b.enclave.length ? b.enclave.join('; ') : 'clean'}` : ''}${worse ? ' — MORE guard events than baseline' : ''}`);
    }
    // Ruling §188.1: on the arms only the target gates; the guard ledger is RECORDED.
    if (armsWorse) recorded.push(`${armsWorse} arm(s) gain guard events over their baselines (§188.1: RECORDED on the arms)`);
    // 5
    L.push('', '## 5. Checkpoints, strict health, idle, battles, kill ratio, EMPTY-FRONT-CELL', '| run | jan1993 | apr1994 | apr1995 | oct1995 | strict health | idle | non-repeat | kill ratio | empty front cells t43 / t104 / t156 / t188 (RBiH+RS+HRHB of front) |', '|---|---|---|---|---|---|---|---|---|---|');
    for (const n of RUNS) {
        const sc = side[n].verify.scores;
        const efc = CHECK_WEEKS.map((w) => {
            const e = emptyFrontCells(runs[n], w, root);
            return `${e.RBiH}+${e.RS}+${e.HRHB} of ${e.front}`;
        });
        L.push(`| ${n} | ${sc.jan1993} | ${sc.apr1994} | ${sc.apr1995} | ${sc.oct1995} | ${healthCell(side[n].health)}${PAIR.includes(n) ? '' : ' RECORDED'} | ${side[n].health.idle} | ${battleCounts(runs[n]).non_repeat} | ${side[n].health.kw} | ${efc.join(' / ')} |`);
    }
    // 6
    L.push('', '## 6. Per-cell list against the baseline (totals are drift: recorded, never credit)');
    for (const n of RUNS) {
        if (!bases[n]) {
            L.push(`- ${n}: no baseline`);
            continue;
        }
        for (const w of CHECK_WEEKS) {
            const rows = cellDelta(bases[n], runs[n], w);
            L.push(`- ${n} t${w}: ${rows.length} cell(s)${rows.length ? `: ${rows.join(' ; ')}` : ''}`);
        }
    }
    // 7
    L.push('', '## 7. Protected reads (HARD: a flip on the pair is a licence; RECORDED: printed, never a licence)', '| read | class | source | hist | emer | k_rate_emer | k_bfsd_hist |', '|---|---|---|---|---|---|---|');
    for (const r of protectedReads) {
        const cls = readClass(r);
        const cells = RUNS.map((n) => {
            if (!appliesTo(r, n)) return '-';
            const x = evalRead(r, runs[n], { base: bases[n], oct, verify: side[n].verifyTxt });
            if (!x.pass && cls === 'RECORDED') {
                // Fable 26 §2.1: the target of a named later row; never REVERT, never LAND-ROW-OPEN.
                recorded.push(`protected read fails on ${n}: ${readLabel(r)} (${x.evidence})`);
                return `FAIL (RECORDED) ${x.evidence}`;
            }
            if (!x.pass && PAIR.includes(n)) {
                // A flip is a pass on the baseline that fails on the step.
                const wasOk = bases[n] ? evalRead(r, bases[n], { base: bases[n], oct, verify: '' }).pass || r.kind === 'verify_line' : true;
                if (wasOk) licences.push(`REVERT: protected read flips on ${n}: ${readLabel(r)} (§2.6)`);
            }
            return `${x.pass ? 'PASS' : 'FAIL'} ${x.evidence}`;
        });
        L.push(`| ${readLabel(r)} | ${cls} | ${r.source || '(owed: S0.4)'} | ${cells.join(' | ')} |`);
    }
    // 8
    const verdict = licences.length ? 'REVERT' : 'LAND';
    L.push('', '## 8. Verdict', `**${verdict}**`);
    for (const l of licences) L.push(`- ${l}`);
    if (verdict === 'LAND') L.push('- every licence to revert is clear: the HARD set holds on the pair, and the target holds on all four runs (§188.1)');
    for (const l of recorded) L.push(`- RECORDED, never a licence (Fable 26 §2.1): ${l}`);
    return { text: `${L.join('\n')}\n`, verdict, licences, recorded, hashes: Object.fromEntries(RUNS.map((n) => [n, runs[n].hash])) };
}

// ---------- run ----------
function sh(cmd, args, opts) {
    const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts });
    return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}
function runStep({ root, out, emerScenario, only, hook, claimPin }) {
    const arms = require('./standing_arms.cjs');
    if (hook && !claimPin) throw new Error('--hook needs --claim-pin (the patch that reads it)');
    const dirty = sh('git', ['status', '--short', '--', 'src', 'data/source'], { cwd: root }).out.trim();
    if (dirty) throw new Error(`${root}: src/ or data/source/ is dirty; a step runs on a clean tree:\n${dirty}`);
    fs.mkdirSync(out, { recursive: true });
    const head = sh('git', ['rev-parse', 'HEAD'], { cwd: root }).out.trim();
    const emerDst = path.join(root, SCENARIO.emer);
    const emerCopied = !fs.existsSync(emerDst);
    if (emerCopied) fs.copyFileSync(emerScenario, emerDst);
    const meta = { head, claim_pin: !!claimPin, hook: hook || null, runs: {} };
    const pin = require('./claim_pin.cjs');
    const pinFile = path.join(root, pin.FILE);
    try {
        if (claimPin) fs.writeFileSync(pinFile, pin.applyPin(fs.readFileSync(pinFile, 'utf8')), 'utf8');
        for (const n of only) {
            const def = RUN_DEF[n];
            if (def.arm) {
                const f = path.join(root, arms.ARMS[def.arm].file);
                fs.writeFileSync(f, arms.applyArm(fs.readFileSync(f, 'utf8'), def.arm), 'utf8');
            }
            const dst = path.join(out, n);
            fs.rmSync(dst, { recursive: true, force: true });
            const args = [path.join(root, 'node_modules/tsx/dist/cli.mjs'), 'tools/scenario_runner/run_scenario_with_preflight.ts', '--scenario', SCENARIO[def.mode], '--unique', '--out', dst];
            const env = { ...process.env, AWWV_DEBUG_REASON_CODES: 'corps_plan,commander_creation' };
            if (hook) env.AWWV_CALIB_CLAIM_PIN = hook;
            let r;
            try {
                r = sh(process.execPath, args, { cwd: root, env });
            } finally {
                if (def.arm) sh('git', ['checkout', '-q', '--', arms.ARMS[def.arm].file], { cwd: root });
            }
            fs.writeFileSync(path.join(out, `${n}.log`), r.out, 'utf8');
            const h = (r.out.match(/final_state_hash: ([0-9a-f]+)/) || [])[1] || null;
            meta.runs[n] = { exit: r.code, final_state_hash: h, frozen: FROZEN[n], equal_frozen: h === FROZEN[n] };
            console.log(`${n} exit ${r.code} hash ${h} frozen ${FROZEN[n]} ${h === FROZEN[n] ? 'EQUAL' : 'DIFFERENT'}`);
            fs.writeFileSync(path.join(out, 'runs.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
        }
    } finally {
        if (claimPin) sh('git', ['checkout', '-q', '--', pin.FILE], { cwd: root });
        if (emerCopied) fs.rmSync(emerDst, { force: true });
    }
    const after = sh('git', ['status', '--short', '--', 'src', 'data/source'], { cwd: root }).out.trim();
    if (after) throw new Error(`tree not clean after the step: ${after}`);
    return meta;
}

/**
 * Codex #949 (:633): `run` fails when any simulation fails. A run that exits nonzero or prints no
 * final_state_hash is a failed step (exit 1), so a wrapper never records stale or missing artifacts.
 */
function runExitCode(meta) {
    const failed = Object.entries(meta.runs).filter(([, r]) => r.exit !== 0 || !r.final_state_hash).map(([n, r]) => `${n} (exit ${r.exit}, hash ${r.final_state_hash})`);
    if (failed.length) {
        console.error(`simulation failed: ${failed.join(', ')}`);
        return 1;
    }
    return 0;
}

function arg(argv, k, d) {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : d;
}
function main(argv) {
    const cmd = argv[0];
    const root = path.resolve(arg(argv, '--root', process.cwd()));
    try {
        if (cmd === 'run') {
            const out = arg(argv, '--out');
            const emer = arg(argv, '--emer-scenario');
            if (!out || !emer) throw new Error('run needs --out and --emer-scenario');
            const only = (arg(argv, '--only', RUNS.join(',')) || '').split(',');
            for (const n of only) if (!RUN_DEF[n]) throw new Error(`unknown run ${n}`);
            const meta = runStep({ root, out: path.resolve(out), emerScenario: path.resolve(emer), only, hook: arg(argv, '--hook'), claimPin: argv.includes('--claim-pin') });
            return runExitCode(meta);
        }
        if (cmd === 'record') {
            const reg = JSON.parse(fs.readFileSync(arg(argv, '--reg'), 'utf8'));
            const stepSpec = arg(argv, '--step');
            const step = parseBase(stepSpec);
            const base = parseBase(arg(argv, '--base'));
            const pf = arg(argv, '--protected', path.join(__dirname, 'protected_reads.json'));
            const protectedReads = JSON.parse(fs.readFileSync(pf, 'utf8')).reads;
            const out = path.resolve(arg(argv, '--out'));
            const sideDir = stepSpec.includes('=') ? path.resolve(arg(argv, '--sidecars', `${out.replace(/\.md$/, '')}_sidecars`)) : path.resolve(stepSpec);
            fs.mkdirSync(sideDir, { recursive: true });
            const lib = arg(argv, '--library');
            const library = lib ? readLibrary(lib.split(',').map((d) => path.resolve(d))) : [];
            const rec = buildRecord({ reg, step, sideDir, base, protectedReads, root, library });
            fs.writeFileSync(out, rec.text, 'utf8');
            console.log(`${rec.verdict} ${JSON.stringify(rec.hashes)} -> ${out}`);
            return { LAND: 0, REVERT: 2 }[rec.verdict];
        }
    } catch (e) {
        console.error(e.message);
        return 3;
    }
    console.error('usage: step_record.cjs run --out <dir> --emer-scenario <file> [--root <dir>] [--only ...] [--hook <spec>] | record --reg <f> --step <dir> --base <spec> --out <f> [--protected <f>] [--root <dir>] [--sidecars <dir>] [--library <dir>[,<dir>...]]');
    return 3;
}

module.exports = { RUNS, FROZEN, B, CHECK_WEEKS, CLASSES, sidecar, sidecarKey, stripKey, guardEvents, runExitCode, loadRun, battleCounts, cellDelta, firstDivergence, emptyFrontCells, evalRead, readClass, parseVerify, parseHealth, healthCell, redKeys, newCReds, shapeKeys, readLibrary, knownShapeCells, ownersAt, buildRecord, parseBase };

if (require.main === module) process.exit(main(process.argv.slice(2)));
