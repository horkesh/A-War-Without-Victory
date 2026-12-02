'use strict';
/**
 * IDLE_ATTRIBUTED (ruling §126, 2026-11-30; Fable consult 17 appendix A B4/B5): dated attributions
 * of idle execution op-weeks for the engine-health gate's `idle_execution_ops` ceiling, shaped like
 * EXPECTED_RED (tools/lib/farz_objective_gate.cjs).
 *
 * §117 B4 has one exception: a reading is DEFECT-BOUGHT when main's better reading exists only while
 * the defect the PR fixes is acting. §125.1 applies it to idle weeks op by op: an op-week is
 * attributable when main's non-idle reading exists only because of that defect. Each attribution is
 * shown by arithmetic or a counterfactual probe and ruled by the orchestrator. Burnt-out tails are
 * NOT attributable as a class (§125.1).
 *
 * The gate subtracts ONLY op-weeks that match an entry exactly on the run's own path (operation name,
 * mode and week), prints raw, attributed and net, and reports ATTRIBUTED, never green. An entry with
 * no matching week is reported unused; under §89's exact-main rule the PR whose pair no longer fires
 * it deletes it. Entry shape: { op, mode, weeks, ruling, pr, mechanism, recorded }, with an optional
 * `corps` that must then match too.
 *
 * The list landed EMPTY (§126.2). The PR that a ruling attributes weeks to adds its own entry; §133
 * (Fable 18 B7) adds entries whether or not their PR needed B4 to pass.
 */

const IDLE_ATTRIBUTED_MODES = Object.freeze(['historical', 'emergent']);

/** Throws on a malformed entry; returns the list. */
function assertAttributable(list) {
  if (!Array.isArray(list)) throw new Error('IDLE_ATTRIBUTED must be an array');
  const seen = new Set();
  for (const x of list) {
    const label = `IDLE_ATTRIBUTED entry ${x && x.op} ${x && x.mode}`;
    if (!x || typeof x !== 'object') throw new Error(`${label}: not an object`);
    if (typeof x.op !== 'string' || x.op === '') throw new Error(`${label}: missing op`);
    if (!IDLE_ATTRIBUTED_MODES.includes(x.mode)) throw new Error(`${label}: mode must be historical or emergent`);
    if (!Array.isArray(x.weeks) || x.weeks.length === 0 || !x.weeks.every((w) => Number.isInteger(w) && w >= 1)) {
      throw new Error(`${label}: weeks must list positive integer week indices`);
    }
    if (new Set(x.weeks).size !== x.weeks.length) throw new Error(`${label}: duplicate weeks`);
    for (const k of ['ruling', 'pr', 'mechanism', 'recorded']) {
      if (typeof x[k] !== 'string' || x[k] === '') throw new Error(`${label}: missing ${k}`);
    }
    if (x.corps !== undefined && (typeof x.corps !== 'string' || x.corps === '')) throw new Error(`${label}: corps must be a non-empty string`);
    const key = `${x.op}|${x.mode}|${x.corps || ''}`;
    if (seen.has(key)) throw new Error(`${label}: one entry per op, mode and corps`);
    seen.add(key);
  }
  return list;
}

// MULTI-AXIS-SCOPE A (2026-11-30; ruling §126.1, B4 table AWWV-coordination
// evidence/laneb_s51_20261130/laneb_s51_mxa3_b4_table.md): Bosanska Krupa Takeover's w6-8 is
// DEFECT-BOUGHT in both modes. Main's decisive w3 battle at `veliki_badic` has the 5th Corps defender
// at n=5 (x0.7) from four RS operations aimed at other corps; counted per corps it reads
// 2.57 x 0.7 = 1.80, under the 2.0 decisive bar. The PR's own reading is 1.92, so the op takes one
// objective, then burns out in execution at w6-8. The w3 battle is on the calibration list.
const KRUPA_MECHANISM = 'main takes both objectives at w3 only while the per-faction multi-axis count weakens the 5th Corps defender (n=5, x0.7); per corps the op burns out in execution w6-8';
const krupa = (mode) => Object.freeze({
  op: 'Bosanska Krupa Takeover', mode, weeks: Object.freeze([6, 7, 8]), corps: 'vrs_2nd_krajina',
  ruling: '§126.1', pr: 'MULTI-AXIS-SCOPE A', mechanism: KRUPA_MECHANISM, recorded: '2026-11-30',
});
// LEDGER (2026-11-30; rulings §120 and §133, Fable consult 18 appendix A B7): Operation Donji Vakuf's
// burnt-out weeks 37, 39, 40 and 41, both modes. It is the operation whose changed outcome lost the
// defect-bought 1992 Donji Vakuf cells (CHECKPOINT_ATTRIBUTED, tools/lib/checkpoint_attributed.cjs),
// so under B5 its idle weeks are read with them: one cause, counted once. §124.3's "main's own" was
// true of a PR's excess over main, and it is how they left the net unlisted when DIGIN landed.
const DV_MECHANISM = 'Operation Donji Vakuf burns out in execution once the stalled Usjek\'s per-faction multi-axis count no longer buys its 1992 cells (Fable 17 item 1); one cause with its CHECKPOINT_ATTRIBUTED cells (B5)';
// P2-F3 (§134.3, §89): the operation now takes Oborci at w32, and only week 39 still idles in either
// mode, so the entry narrows to [39].
const donjiVakuf = (mode) => Object.freeze({
  op: 'Operation Donji Vakuf', mode, weeks: Object.freeze([39]), corps: 'vrs_1st_krajina',
  ruling: '§120, §133', pr: 'LEDGER (Fable 18 B7)', mechanism: DV_MECHANISM, recorded: '2026-11-30',
});
// FREEZE CANDIDATE (§117 D, §170; Fable consult 20 appendix B step 4, lane B s59, 2026-12-02): B is
// re-derived from eight control arms per mode on 2475e148b, which read these weeks raw, so the live list
// is EMPTY and the gate reads raw idle against the re-derived ceiling. The entries are kept as fixtures.
const IDLE_ATTRIBUTED_RETIRED = Object.freeze(assertAttributable([
  krupa('historical'), krupa('emergent'), donjiVakuf('historical'), donjiVakuf('emergent'),
]));
const IDLE_ATTRIBUTED = Object.freeze(assertAttributable([]));

/**
 * Idle op-week rows from weekly_report.jsonl lines: every operation_diagnostics row with a truthy
 * `idle_execution_week` (the same rows the engine counts into idle_execution_op_weeks).
 * Returns [{ week, op, corps }] in file order.
 */
function idleRowsFromWeeklyLines(lines) {
  const rows = [];
  for (const line of lines) {
    if (!line) continue;
    const j = JSON.parse(line);
    for (const d of j.operation_diagnostics || []) {
      if (!d.idle_execution_week) continue;
      rows.push({ week: j.week_index, op: d.operation_name, corps: d.corps_id });
    }
  }
  return rows;
}

/**
 * Splits a run's idle rows against this mode's entries. Exact match only: op name, mode, week, and
 * corps when the entry names one. Each row is attributed at most once.
 * Returns { attributed, matched: [{ ...row, entry }], unused: [entries with no matching week],
 * unmatchedWeeks: [{ entry, weeks }] (listed weeks that did not fire, reported, never subtracted) }.
 */
function splitIdleAttributed(rows, { mode, entries = IDLE_ATTRIBUTED }) {
  assertAttributable(entries);
  const mine = entries.filter((x) => x.mode === mode);
  const matched = [];
  const hit = new Map(mine.map((x) => [x, new Set()]));
  for (const r of rows) {
    const e = mine.find((x) => x.op === r.op && x.weeks.includes(r.week) && (!x.corps || x.corps === r.corps)
      && !hit.get(x).has(r.week));
    if (e) { hit.get(e).add(r.week); matched.push({ ...r, entry: e }); }
  }
  const unused = mine.filter((x) => hit.get(x).size === 0);
  const unmatchedWeeks = mine
    .filter((x) => hit.get(x).size > 0 && hit.get(x).size < x.weeks.length)
    .map((x) => ({ entry: x, weeks: x.weeks.filter((w) => !hit.get(x).has(w)) }));
  return { attributed: matched.length, matched, unused, unmatchedWeeks };
}

/** The ceiling check on the net: { net, ok }. A null raw count never passes. */
function evaluateIdleNet({ raw, attributed, max }) {
  if (raw == null) return { net: null, ok: false };
  const net = raw - attributed;
  return { net, ok: net <= max };
}

module.exports = {
  IDLE_ATTRIBUTED, IDLE_ATTRIBUTED_RETIRED, IDLE_ATTRIBUTED_MODES, assertAttributable, idleRowsFromWeeklyLines, splitIdleAttributed, evaluateIdleNet,
};
