'use strict';
/**
 * CHECKPOINT_ATTRIBUTED (ruling §133, 2026-11-30; Fable consult 18 appendix A, B7): readings main
 * gave up to a fix are LISTED, not scored. Shaped like IDLE_ATTRIBUTED (tools/lib/idle_attributed.cjs).
 *
 * §117 B's checkpoint nets were derived on a main that held some cells only through a defect. When a
 * later merge fixed the defect inside the band, main gave those cells up and nothing took them out of
 * the nets, so main walked to the band's edge (Fable 18 Q1). An entry needs B4's proof (arithmetic on
 * logged values, or one counterfactual probe from main's own save) and a ruling, whether or not its
 * PR needed B4 to pass. Jitter never enters: a cell lost to timing or coupling with no defect behind
 * main's reading is a score inside the band and a hold outside it (§131; Čardak is never listed).
 *
 * The gate adds one to a checkpoint's reading for each listed cell the run misses there with the
 * listed controller, prints raw, attributed and net, and reports ATTRIBUTED, never green. A listed
 * cell that the run matches adds nothing and is reported unused; under §89's exact-main rule the PR
 * whose pair no longer fires an entry deletes it. At the freeze candidate B is re-derived from raw
 * readings and this list is emptied; the cells stay on the calibration list (B7.7).
 *
 * Entry shape: { cell, mode, checkpoints, controller, ruling, pr, mechanism, recorded }.
 */

const CHECKPOINT_ATTRIBUTED_MODES = Object.freeze(['historical', 'emergent']);
const CHECKPOINT_KEYS = Object.freeze(['jan1993', 'apr1994', 'apr1995', 'oct1995']);
const CONTROLLERS = Object.freeze(['RBiH', 'RS', 'HRHB']);

/** Throws on a malformed entry; returns the list. */
function assertCheckpointAttributable(list) {
  if (!Array.isArray(list)) throw new Error('CHECKPOINT_ATTRIBUTED must be an array');
  const seen = new Set();
  for (const x of list) {
    const label = `CHECKPOINT_ATTRIBUTED entry ${x && x.cell} ${x && x.mode}`;
    if (!x || typeof x !== 'object') throw new Error(`${label}: not an object`);
    if (typeof x.cell !== 'string' || x.cell === '') throw new Error(`${label}: missing cell`);
    if (!CHECKPOINT_ATTRIBUTED_MODES.includes(x.mode)) throw new Error(`${label}: mode must be historical or emergent`);
    if (!Array.isArray(x.checkpoints) || x.checkpoints.length === 0 || !x.checkpoints.every((k) => CHECKPOINT_KEYS.includes(k))
      || new Set(x.checkpoints).size !== x.checkpoints.length) {
      throw new Error(`${label}: checkpoints must list distinct keys from ${CHECKPOINT_KEYS.join(', ')}`);
    }
    if (!CONTROLLERS.includes(x.controller)) throw new Error(`${label}: controller must be one of ${CONTROLLERS.join(', ')}`);
    for (const k of ['ruling', 'pr', 'mechanism', 'recorded']) {
      if (typeof x[k] !== 'string' || x[k] === '') throw new Error(`${label}: missing ${k}`);
    }
    const key = `${x.cell}|${x.mode}`;
    if (seen.has(key)) throw new Error(`${label}: one entry per cell and mode`);
    seen.add(key);
  }
  return list;
}

// §117 (Fable 17 item 1), §120: main held the 1992 Donji Vakuf cells only while the per-faction
// multi-axis count from the stalled Usjek put every RBiH defender at 0.9 (Oborci 1.60 and Korenići
// 1.55 against the 1.50 threshold; 1.44 and 1.40 without it). DIGIN and MULTI-AXIS A (#927)
// fixed that inside the band, and main gave the cells up. Operation Donji Vakuf's burnt-out weeks are
// the same cause (B5) and sit on IDLE_ATTRIBUTED.
const DV_MECHANISM = 'main took it in 1992 only while the stalled Usjek\'s per-faction multi-axis count put the RBiH defender at 0.9 (Oborci 1.60 / Korenići 1.55 vs 1.50; 1.44 / 1.40 without); DIGIN and MULTI-AXIS A gave it up';
// §126.1 (B5: the same battle as its idle weeks): main's decisive w3 battle at veliki_badic existed
// only at n=5 (x0.7) from four RS operations aimed at other corps; per corps it reads 1.92, no capture.
const BADIC_MECHANISM = 'main took it at w3 only while the per-faction multi-axis count put the 5th Corps defender at n=5 (x0.7, 2.57 decisive); per corps 1.92, no capture (MULTI-AXIS A)';
const LISTED_CHECKPOINTS = Object.freeze(['jan1993', 'apr1994', 'apr1995']);
const entry = (cell, mode, ruling, mechanism) => Object.freeze({
  cell, mode, checkpoints: LISTED_CHECKPOINTS, controller: 'RBiH',
  ruling, pr: 'LEDGER (Fable 18 B7)', mechanism, recorded: '2026-11-30',
});
// P2-F3 (§134.3, §89): with the RBiH-named homeland last stand deleted, Operation Donji Vakuf takes
// Oborci at w32 (costly_victory, 1.44, no longer absorbed) and donji_vakuf_2 follows, so both match the
// reference in both modes and their entries are deleted. Jemanlići and Korenići still fire.
const DV_CELLS = Object.freeze(['op:donji_vakuf:jemanlici', 'op:donji_vakuf:korenici']);
// FREEZE CANDIDATE (§117 D, §170; Fable consult 20 appendix B step 4, lane B s59, 2026-12-02): B is
// re-derived from eight control arms per mode on 2475e148b, which read these cells raw, so the live list
// is EMPTY and the gate reads raw checkpoints against the re-derived floors. The entries are kept as fixtures.
const CHECKPOINT_ATTRIBUTED_RETIRED = Object.freeze(assertCheckpointAttributable(
  CHECKPOINT_ATTRIBUTED_MODES.flatMap((mode) => [
    ...DV_CELLS.map((cell) => entry(cell, mode, '§117 (Fable 17 item 1), §120, §133', DV_MECHANISM)),
    entry('op:bosanska_krupa:veliki_badic', mode, '§126.1, §133', BADIC_MECHANISM),
  ]),
));
const CHECKPOINT_ATTRIBUTED = Object.freeze(assertCheckpointAttributable([]));

/** Controller map at the end of `week`, by replaying the flip log over turn-0 control (as verify_checkpoints.cjs does). */
function controllersAt(save, week) {
  const st = { ...((save.political && save.political.initial_political_controllers) || {}) };
  const events = ((save.political && save.political.control_events) || []).slice().sort((a, b) => a.turn - b.turn);
  for (const e of events) if (e.turn <= week) st[e.settlement_id] = e.to;
  return st;
}

/**
 * Splits this mode's entries for one checkpoint against the run. `lookup(cell)` returns
 * { sim, painted }: the run's controller and the painted reference's at that checkpoint.
 * - a listed miss with the listed controller (sim === controller, sim !== painted) adds one (matched);
 * - a listed cell the run matches (sim === painted) adds nothing and is unused (§89);
 * - a listed miss with another controller adds nothing and is reported (otherController);
 * - a cell the reference does not score adds nothing and is reported (unscored).
 * Unlisted cells are never examined, so an unlisted miss adds nothing.
 */
function splitCheckpointAttributed(lookup, { mode, checkpoint, entries = CHECKPOINT_ATTRIBUTED }) {
  assertCheckpointAttributable(entries);
  const mine = entries.filter((x) => x.mode === mode && x.checkpoints.includes(checkpoint));
  const matched = [], unused = [], otherController = [], unscored = [];
  for (const e of mine) {
    const { sim, painted } = lookup(e.cell);
    if (painted == null) unscored.push(e);
    else if (sim === painted) unused.push(e);
    else if (sim === e.controller) matched.push({ ...e, sim, painted });
    else otherController.push({ ...e, sim, painted });
  }
  return { attributed: matched.length, matched, unused, otherController, unscored };
}

/** The floor check on the net: { net, ok }. A null raw reading never passes. */
function evaluateCheckpointNet({ raw, attributed, floor }) {
  if (raw == null) return { net: null, ok: false };
  const net = raw + attributed;
  return { net, ok: net >= floor };
}

module.exports = {
  CHECKPOINT_ATTRIBUTED, CHECKPOINT_ATTRIBUTED_RETIRED, CHECKPOINT_ATTRIBUTED_MODES, CHECKPOINT_KEYS,
  assertCheckpointAttributable, controllersAt, splitCheckpointAttributed, evaluateCheckpointNet,
};
