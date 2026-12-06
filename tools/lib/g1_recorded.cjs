'use strict';
/**
 * G1_RECORDED (§6 ruling §148.2, unanimous 5/5 in round 2, lane C s50, 2026-11-30; §149). Ruling text:
 * AWWV-coordination evidence/lanec_s50_20261130/lanec50_g1_ownership_s6_ruling.md. It replaces §140
 * condition 2 only; everything else in §140 stands. Shaped like CHECKPOINT_ATTRIBUTED
 * (tools/lib/checkpoint_attributed.cjs).
 *
 * A PR does not own a G1 row that replays hash-equal on main's code from its w104 and w156 saves, and
 * neither does main: the row is main's engine from a PR-forked state. It is listed here with the PR
 * named as its source, prints AHISTORICAL-RECORDED (PR-FORKED), is never green and never licensed, and
 * binds the FREEZE (D3), not the PR's merge. Fable's flag is part of the record: in emergent mode no
 * arm without the HVO code fires G1, and three of four HVO arms do. The PR is never called neutral on G1.
 *
 * Admission (checked here; a miss returns the row to a per-row panel sitting): both from_w [104, 156]
 * hash-equal on main's code at one shared at_w (rows-equal refused; the PR inert after w104); Lopare,
 * Šekovići and Kalesija only; the 2nd Corps only, the operation read by who fights in it (a General
 * Staff brigade on loan in a 2nd Corps operation counts as that operation); without a same-kind fire on
 * main's control pair the PR is the named owner of record; at most 3 cells per mode per PR. The shape
 * refusals (probe loop, retry after objective_failures_exhausted, repeated or re-queued operation,
 * retake, more than one battle at the cell before the capture) are the panel's reading, not this file's.
 * The hashes, turn, operation and brigades are RECORDED, NOT MATCHED: matching is on cell and mode,
 * plus the operation's corps.
 *
 * §155.2 per-row sitting (lane C s52, 2026-12-01; the same five seats): §149 replaced §140 condition 2
 * only, so §140's LAUNCH-TURN and STALL tests bind every admission (the kept-refusals list restates,
 * it does not repeal). Checked here:
 * - `launch_turn` is the operation's own launch turn (its planning start), not the capture turn. A
 *   launch before t160 throws unless the entry names `per_row_ruling`: only a sitting admits such a
 *   row, as a named exception that sets no precedent.
 * - `stall_weeks` is the longest run of consecutive execution weeks with no attack on the objective,
 *   read from the operation's AAR weekly_log in turn order; CEASEFIRE WEEKS COUNT. 24 or more throws.
 *
 * Lifecycle: exact-main deletion when main's own pair stops firing an entry; re-recorded when a merge
 * changes the source PR's w104 save; any PR editing the 2nd Corps chain's code re-opens the entries;
 * entries sunset at the calibration pass. Entries arrive with the PR that needs them (the first:
 * HVO-1993 hv5, #943).
 *
 * Entry shape: { cell, mode, corps, source_pr, fork, crossover: { from_w: [104, 156], at_w,
 *   saves_sha256: { w104, w156 }, replay_hash, equality: 'hash', pr_inert_after: 104 },
 *   main_control_same_kind, owner_of_record, launch_turn, stall_weeks, per_row_ruling?, recorded, ruling }.
 */

const { LATE_SCAN_START } = require('./farz_objective_gate.cjs');

const G1_RECORDED_MODES = Object.freeze(['historical', 'emergent']);
const G1_RECORDED_CORPS = 'arbih_2nd_corps';
const G1_RECORDED_SCOPE_MUNICIPALITIES = Object.freeze(['kalesija', 'lopare', 'sekovici']);
const G1_RECORDED_CAP_PER_PR_MODE = 3;
// §140 condition 4 as §155.2 reads it for §149 admissions.
const G1_RECORDED_LAUNCH_FLOOR = 160;
const G1_RECORDED_STALL_REFUSED_AT = 24;
const HASH16 = /^[0-9a-f]{16}$/;
const HASH64 = /^[0-9a-f]{64}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const PR_REF = /^#\d+$/;
const munOf = (osid) => String(osid).split(':')[1];

function crossoverProblem(c) {
  if (!c || typeof c !== 'object') return 'no crossover record';
  if (!Array.isArray(c.from_w) || c.from_w.length !== 2 || c.from_w[0] !== 104 || c.from_w[1] !== 156) {
    return 'crossover.from_w must be exactly [104, 156]';
  }
  if (!Number.isInteger(c.at_w) || c.at_w <= 156) return 'crossover.at_w must be one shared week after w156';
  const s = c.saves_sha256;
  if (!s || typeof s !== 'object' || !HASH64.test(String(s.w104)) || !HASH64.test(String(s.w156))) {
    return 'crossover.saves_sha256 must carry w104 and w156 as 64 hex digits';
  }
  if (!HASH16.test(String(c.replay_hash))) return 'crossover.replay_hash must be 16 hex digits';
  if (c.equality === 'rows') return "crossover.equality: rows-equal refused (§148.2); only 'hash'";
  if (c.equality !== 'hash') return "crossover.equality must be 'hash'";
  if (c.pr_inert_after !== 104) return 'crossover.pr_inert_after must be 104';
  return null;
}

/** Throws on a malformed entry, a duplicate cell+mode or a PR over its cap; returns the list. */
function assertG1Recordable(list) {
  if (!Array.isArray(list)) throw new Error('G1_RECORDED must be an array');
  const seen = new Set();
  const perPrMode = new Map();
  for (const x of list) {
    const label = `G1_RECORDED entry ${x && x.cell} ${x && x.mode}`;
    if (!x || typeof x !== 'object') throw new Error(`${label}: not an object`);
    if (typeof x.cell !== 'string' || x.cell === '') throw new Error(`${label}: missing cell`);
    if (!G1_RECORDED_MODES.includes(x.mode)) throw new Error(`${label}: mode must be historical or emergent`);
    if (!G1_RECORDED_SCOPE_MUNICIPALITIES.includes(munOf(x.cell))) {
      throw new Error(`${label}: municipality ${munOf(x.cell)} is outside the §148.2 scope (${G1_RECORDED_SCOPE_MUNICIPALITIES.join(', ')}); it returns to the panel`);
    }
    if (x.corps !== G1_RECORDED_CORPS) throw new Error(`${label}: corps must be ${G1_RECORDED_CORPS}; another corps returns to the panel`);
    if (typeof x.source_pr !== 'string' || !PR_REF.test(x.source_pr)) throw new Error(`${label}: source_pr must look like #NNN`);
    if (typeof x.fork !== 'string' || x.fork === '') throw new Error(`${label}: missing fork (the PR's traced fork)`);
    const why = crossoverProblem(x.crossover);
    if (why) throw new Error(`${label}: ${why}`);
    if (typeof x.main_control_same_kind !== 'boolean') throw new Error(`${label}: main_control_same_kind must be a boolean`);
    if (x.owner_of_record !== null && x.owner_of_record !== x.source_pr) {
      throw new Error(`${label}: owner_of_record must be null or the source PR ${x.source_pr}`);
    }
    if (!x.main_control_same_kind && x.owner_of_record !== x.source_pr) {
      throw new Error(`${label}: main's control pair fires no same-kind row, so owner_of_record must be the source PR ${x.source_pr}`);
    }
    if (!Number.isInteger(x.launch_turn) || x.launch_turn < 0) throw new Error(`${label}: launch_turn must be the operation's launch turn (§155.2)`);
    if (!Number.isInteger(x.stall_weeks) || x.stall_weeks < 0) throw new Error(`${label}: stall_weeks must be a non-negative integer (§155.2)`);
    if (x.stall_weeks >= G1_RECORDED_STALL_REFUSED_AT) {
      throw new Error(`${label}: a stall of ${x.stall_weeks} weeks (ceasefire weeks count) is ${G1_RECORDED_STALL_REFUSED_AT} or more; it returns to the panel (§140, §155.2)`);
    }
    if (x.launch_turn < G1_RECORDED_LAUNCH_FLOOR && (typeof x.per_row_ruling !== 'string' || x.per_row_ruling === '')) {
      throw new Error(`${label}: launched at t${x.launch_turn}, before t${G1_RECORDED_LAUNCH_FLOOR}; only a per-row sitting admits it (per_row_ruling, §155.2)`);
    }
    if (typeof x.recorded !== 'string' || !ISO_DATE.test(x.recorded)) throw new Error(`${label}: recorded must be an ISO date`);
    if (typeof x.ruling !== 'string' || x.ruling === '') throw new Error(`${label}: missing ruling`);
    const key = `${x.cell}|${x.mode}`;
    if (seen.has(key)) throw new Error(`${label}: one entry per cell and mode`);
    seen.add(key);
    const prKey = `${x.source_pr}|${x.mode}`;
    const n = (perPrMode.get(prKey) || 0) + 1;
    perPrMode.set(prKey, n);
    if (n > G1_RECORDED_CAP_PER_PR_MODE) {
      throw new Error(`${label}: at most ${G1_RECORDED_CAP_PER_PR_MODE} recorded cells per mode per PR (${x.source_pr}); a fourth returns the PR to the panel`);
    }
  }
  return list;
}

// HVO-1993 hv5 (#943; lane C s52, 2026-12-01; admission read in the PR). Emergent t161: the 2nd Corps'
// Operacija Osvit 2 (launched t140, ended objectives_taken t162), led into the capture by the General
// Staff's 120th with four 2nd Corps brigades, takes Jablanica in its second battle at the cell (t142
// costly victory without capture, t161 capture). No probe at the cell, no retry after
// objective_failures_exhausted, no other operation on it, no retake (RS's Redut 2 fails t164-166).
// hv5's W104 and W156 emergent saves continued on main f177d8685's code and on hv5's code all reach
// w188 on hv5's emergent pin. Main's emergent control (cp1) fires no G1 or stopping-line row, so the
// PR is the named owner of record: unlicensed, and it counts against the cap (1 of 3).
// §155.2 per-row sitting (5/5 in round 2): Osvit 2 launched at t140, before t160, so it is admitted as a
// NAMED PER-ROW EXCEPTION that sets no precedent: one operation held in execution through the COHA
// ceasefire (as main's own 2nd Corps holds Temelj 2 / Smjer 2, t141-161), capturing in the week the war
// resumed. Its stall is 18 weeks (t143-t160, no attack, ceasefire weeks counted), under 24. Recorded,
// not licensed: Lopare is RS at Dayton. Any retake, repeat or probe at the cell, or a second pre-t160 or
// ceasefire-spanning row, returns to the panel.
// DELETED (§89, §165; PLANNER-LOCKOUT #944, lane B s57, 2026-12-01): the merge pair pl2's emergent
// run fires no G1 row, so the hv5 Osvit 2 record (op:lopare:jablanica_2, emergent, #943) is unused.
// The record lives on as a test fixture (tests/g1_recorded_contract.test.ts). A later PR that fires
// the row again needs a ruling, which may cite §155.2 if the row and mechanism are the same.
const G1_RECORDED = Object.freeze(assertG1Recordable([]));

/** The single corps behind a capture's operation ids (`<corps>:<name>:t<turn>`), or null. */
function operationCorpsOf(operationIds) {
  if (!Array.isArray(operationIds)) return null;
  const corps = [...new Set(operationIds.filter((id) => typeof id === 'string' && id.includes(':')).map((id) => id.split(':')[0]))];
  return corps.length === 1 ? corps[0] : null;
}

/**
 * Codex #939: the `op_corps` a G1 row carries. No operation id: undefined (the row falls back to the
 * attacker's corps). One corps: that corps. Operations of more than one corps: `mixed:<a>+<b>`, which
 * matches no entry, so a mixed-corps capture never falls back to the attacker's corps and stays red.
 */
function opCorpsField(operationIds) {
  if (!Array.isArray(operationIds)) return undefined;
  const corps = [...new Set(operationIds.filter((id) => typeof id === 'string' && id.includes(':')).map((id) => id.split(':')[0]))].sort();
  if (corps.length === 0) return undefined;
  return corps.length === 1 ? corps[0] : `mixed:${corps.join('+')}`;
}

/**
 * Splits G1 rows ({ osid, turn, attacker, op_corps? }) against this mode's entries. A row matches on
 * cell and mode, and the operation's corps (row.op_corps when present, else the attacker's corps via
 * corpsOf) must be the entry's corps. Each entry takes one capture. A pre-t160 row is not a G1 row.
 * Returns { recorded, unexpected, unused }; a recorded row is never green.
 */
function splitG1Recorded(rows, { mode, corpsOf, entries = G1_RECORDED }) {
  assertG1Recordable(entries);
  const mine = entries.filter((x) => x.mode === mode);
  const used = new Set();
  const recorded = [];
  const unexpected = [];
  for (const r of rows) {
    if (!Number.isInteger(r.turn) || r.turn < LATE_SCAN_START) {
      throw new Error(`G1_RECORDED: unexpected pre-t${LATE_SCAN_START} row t${r.turn} ${r.osid}`);
    }
    const corps = r.op_corps != null ? r.op_corps : (typeof corpsOf === 'function' ? corpsOf(r.attacker) : null);
    const i = mine.findIndex((x, k) => !used.has(k) && x.cell === r.osid && x.corps === corps);
    if (i >= 0) { used.add(i); recorded.push({ ...r, entry: mine[i] }); } else unexpected.push(r);
  }
  const unused = mine.filter((x, k) => !used.has(k));
  return { recorded, unexpected, unused };
}

module.exports = {
  G1_RECORDED, G1_RECORDED_MODES, G1_RECORDED_CORPS, G1_RECORDED_SCOPE_MUNICIPALITIES, G1_RECORDED_CAP_PER_PR_MODE,
  G1_RECORDED_LAUNCH_FLOOR, G1_RECORDED_STALL_REFUSED_AT,
  assertG1Recordable, splitG1Recorded, operationCorpsOf, opCorpsField,
};
