'use strict';

const { classifyCombatCapture, classifyCaptureWithRetake } = require('./capture_provenance.cjs');

const FARZ_HQ_ID = /^ahq:RBiH:\d+:farz_95$/;
// Uragan 95 is the 2nd Corps half of the same joint offensive (Delić judgment §§285,397-399;
// BB1 printed 386), modelled as its own pre-planned 2nd Corps operation with no Farz ownership.
// Owner ruling 2026-09-29 accepts a final capture by either corps; owner ruling 2026-11-07
// counts a 2nd Corps capture owned by the authored Uragan 95 operation, inside the Farz window,
// as a Farz receipt. Identified by its exact corps-qualified AAR id, never by name alone.
const URAGAN_AAR_ID = /^arbih_2nd_corps:Operation Uragan 95:t\d+$/;

/**
 * An AAR is written only when an operation closes, so a Farz still executing or recovering
 * at the run's last turn has none. Its receipt owner is then built from the live operation
 * in the final save, held to the same standard: the id is the AAR's own
 * `corps:name:t<started_turn>` form, so every objective still needs a logged, battle-recorded,
 * operation-owned combat capture inside the window. Only the AAR's self-reported capture
 * list is replaced, by the operation's authored objective list.
 */
function provisionalFarzOwner(liveOperations, finalTurn) {
  const live = (liveOperations || []).filter(({ op }) => FARZ_HQ_ID.test(op?.army_hq_op_id || ''));
  if (live.length !== 1 || !Number.isFinite(finalTurn)) return null;
  const { corps_id: corpsId, op } = live[0];
  return {
    operation_id: `${corpsId}:${op.name}:t${op.started_turn}`,
    army_hq_telemetry: { army_hq_op_id: op.army_hq_op_id },
    started_turn: op.started_turn,
    ended_turn: finalTurn,
    objectives_logged_captured: [...(op.objectives || [])],
    participating_brigades: [...(op.participating_brigades || [])],
    provisional: true,
  };
}

/**
 * AAR ids of the operations the engine itself registered as the Farz Army HQ operation
 * (`state.military.army_hq_operations`, key `ahq:RBiH:<year>:farz_95`). `injectArmyHqOperations`
 * builds the op on the registration turn in the anchor corps, so its AAR id is exactly
 * `<anchor_corps_id>:<name>:t<formed_on_turn>`.
 *
 * Why (orchestrator ruling 2026-11-16): the AAR's `army_hq_telemetry` is built only from the
 * operation's Tactical Group, and whether a TG forms depends on the faction TG cap on the turn the
 * op becomes ready. A Farz that was injected as the Army HQ operation and took its objectives
 * failed P-A whenever the cap was full. The operation's own Army HQ identity answers the
 * provenance question directly; TG telemetry stays optional detail. Exact id match only, so no
 * other operation (another name, corps or start turn) is ever accepted.
 */
function registeredFarzAarIds(armyHqOperations) {
  const ids = new Set();
  for (const [id, rec] of Object.entries(armyHqOperations || {})) {
    if (!FARZ_HQ_ID.test(id) || !rec || rec.faction_id !== 'RBiH') continue;
    if (!rec.anchor_corps_id || !rec.name || !Number.isFinite(rec.formed_on_turn)) continue;
    ids.add(`${rec.anchor_corps_id}:${rec.name}:t${rec.formed_on_turn}`);
  }
  return ids;
}

function checkFarzObjectiveCaptures({ cells, at188, events, battleById, aars, corpsOf, windowStart, liveOperations, finalTurn, armyHqOperations, mode, earlyStart }) {
  const registered = registeredFarzAarIds(armyHqOperations);
  const authored = aars.filter((aar) => FARZ_HQ_ID.test(aar.army_hq_telemetry?.army_hq_op_id || '')
    || registered.has(aar.operation_id));
  const aar = authored.length === 1
    ? authored[0]
    : authored.length === 0 ? provisionalFarzOwner(liveOperations, finalTurn) : null;
  const partners = aars.filter((a) => URAGAN_AAR_ID.test(a.operation_id || '') && a.started_turn >= windowStart);
  const partner = aar && partners.length === 1 ? partners[0] : null;
  const participants = [...(aar?.participating_brigades || []), ...(partner?.participating_brigades || [])];
  const secondCorpsParticipated = participants.some((id) => corpsOf(id) === 'arbih_2nd_corps');

  // A logged, operation-owned combat capture by `owner`, made inside the Farz window.
  // The capturer must belong to one of `corps`, or (`countParticipants`) be one of the
  // owner's own logged participants from any corps: an Army HQ operation can take donor
  // brigades from other commands (RF-3 SD1, orchestrator ruling 2026-11-14: the General
  // Staff's 120th took Spreča inside Farz and the AAR logs it, but the corps-only reading
  // reported it unattributed). A non-participant from another corps still fails.
  const receipt = (owner, corps, osid, countParticipants = false) => (owner && Array.isArray(owner.objectives_logged_captured)
    && owner.objectives_logged_captured.includes(osid)
    && events.find((e) => e.settlement_id === osid && e.to === 'RBiH'
      && e.mechanism === 'combat' && e.turn >= Math.max(windowStart, aar.started_turn)
      && e.turn <= aar.ended_turn
      && (corps.includes(corpsOf(e.attacker_brigade))
        || (countParticipants && Array.isArray(owner.participating_brigades)
          && owner.participating_brigades.includes(e.attacker_brigade)))
      && classifyCombatCapture(e, battleById.get(e.battle_id)).operation_ids?.includes(owner.operation_id))) || null;

  // Seats' ruling (2026-11-17): an RBiH capture of a Farz cell before the September 1995 window
  // (in [earlyStart, windowStart)) is the early fall this guard exists to catch; it fails the cell
  // in both modes, even if RS retook it and RBiH took it again inside the window.
  const early = (osid) => (earlyStart != null && earlyStart < windowStart
    ? events.filter((e) => e.settlement_id === osid && e.to === 'RBiH' && e.mechanism === 'combat'
      && e.turn >= earlyStart && e.turn < windowStart)
    : []);
  // Emergent mode (freeze condition 7): any RBiH operation-owned combat capture inside the window
  // counts, whichever operation owned it. Probes, sweeps and other non-operation captures never do.
  const anyOperationReceipt = (osid) => events.find((e) => e.settlement_id === osid && e.to === 'RBiH'
    && e.mechanism === 'combat' && e.turn >= windowStart
    && (classifyCombatCapture(e, battleById.get(e.battle_id)).operation_ids ?? []).length > 0) || null;

  // Historical mode, third path (orchestrator ruling 2026-11-22 on the lane B two-seat sitting,
  // historian + operations-expert, the stricter set). Uragan 95 / Farz was one joint 2nd + 3rd Corps
  // offensive in September 1995 (BB1 printed pp. 384-388): the 2nd Corps' Spreča push and the 3rd
  // Corps' Ozren and Vozuća attacks ran side by side, and the owner ruling of 2026-09-29 lets either
  // corps make an objective's final capture. A cell may therefore also be taken by ANOTHER 2nd or
  // 3rd Corps operation of that offensive, when all of these hold:
  //   - the capture is an operation-owned combat capture by an operation O of the 2nd or 3rd Corps;
  //   - O started inside the window (t >= windowStart) and targeted this cell;
  //   - the capture came no earlier than the earlier of the authored Farz and Uragan starts, and no
  //     later than the authored Farz's end (Farz is still running);
  //   - the authored Farz itself took at least one cell (checked over the rows below).
  // A summer operation launched before the window, a capture before the joint launch, an incidental
  // capture by an operation aimed elsewhere, the 1st Corps or any other corps, probes and sweeps
  // never count. Early falls and the t188 holder are checked as for every path.
  const opById = new Map();
  for (const a of aars) if (a && a.operation_id) opById.set(a.operation_id, {
    corps_id: a.corps_id, started_turn: a.started_turn, objectives_targeted: a.objectives_targeted || [] });
  for (const { corps_id: corpsId, op } of liveOperations || []) {
    if (!op || !Number.isFinite(op.started_turn)) continue;
    const id = `${corpsId}:${op.name}:t${op.started_turn}`;
    if (!opById.has(id)) opById.set(id, { corps_id: corpsId, started_turn: op.started_turn, objectives_targeted: op.objectives || [] });
  }
  const jointStart = aar && aar.started_turn >= windowStart
    ? Math.min(aar.started_turn, partner ? partner.started_turn : Infinity)
    : null;
  const jointOperationOf = (e, osid) => (classifyCombatCapture(e, battleById.get(e.battle_id)).operation_ids ?? [])
    .find((id) => {
      const op = opById.get(id);
      return !!op && JOINT_CORPS.includes(op.corps_id) && op.started_turn >= windowStart
        && op.objectives_targeted.includes(osid);
    }) ?? null;
  const jointOperationReceipt = (osid) => (jointStart == null ? null : events.find((e) => e.settlement_id === osid
    && e.to === 'RBiH' && e.mechanism === 'combat'
    && e.turn >= Math.max(windowStart, jointStart) && e.turn <= aar.ended_turn
    && jointOperationOf(e, osid) !== null) || null);

  const emergent = mode === 'emergent';
  const found = cells.map(([name, osid]) => {
    const own = !emergent && aar ? receipt(aar, ['arbih_2nd_corps', 'arbih_3rd_corps'], osid, true) : null;
    const viaPartner = !emergent && !own && aar ? receipt(partner, ['arbih_2nd_corps'], osid) : null;
    const viaJoint = !emergent && !own && !viaPartner && aar ? jointOperationReceipt(osid) : null;
    const viaAny = emergent ? anyOperationReceipt(osid) : null;
    return { name, osid, own, viaPartner, viaJoint, viaAny };
  });
  // The third path needs the authored Farz to have taken at least one cell itself.
  const farzTookACell = found.some((f) => !!f.own);
  const rows = found.map(({ name, osid, own, viaPartner, viaJoint: joint, viaAny }) => {
    const earlyCaptures = early(osid);
    const viaJoint = farzTookACell ? joint : null;
    const event = own || viaPartner || viaJoint || viaAny;
    const jointOp = viaJoint ? jointOperationOf(viaJoint, osid) : null;
    return {
      name, osid, turn: event?.turn ?? null,
      via: own ? 'farz' : viaPartner ? 'uragan' : viaJoint ? 'joint' : viaAny ? 'operation' : null,
      ...(jointOp ? { operation_id: jointOp } : {}),
      early_captures: earlyCaptures.map((e) => ({ turn: e.turn,
        operation_ids: classifyCombatCapture(e, battleById.get(e.battle_id)).operation_ids ?? [] })),
      ok: !!event && earlyCaptures.length === 0 && at188[osid] === 'RBiH',
    };
  });
  const authoredOk = emergent || (!!aar && aar.started_turn >= windowStart);
  return { aar, partner, authoredCount: authored.length, provisional: !!aar?.provisional, secondCorpsParticipated, rows,
    mode: emergent ? 'emergent' : 'historical', ok: authoredOk && rows.every((row) => row.ok) };
}

// ─────────────────────────────────────────────────────────────────────────────
// RECEIPT TIERS (Fable consult 10, orchestrator ruling §26, 2026-11-26).
//
// The Farz receipts split into GATES, checked at every merge in both modes, and SHAPE rows, which
// are recorded now and must be green at the end of the calibration pass. A TRIPWIRE, set from the
// 57 distinct 188-week runs on disk, bounds how far the shape may drift before a merge holds.
// The §6 half (the nine eastern municipalities) is NOT loosened: it now covers every ARBiH corps.
//
// The stopping line reads BOTH corps of the joint offensive (the old P-B read the 2nd Corps
// only and missed the 3rd Corps' Jelen 2 at Boljanić and Petrovo). A capture is warranted when the
// October 1995 reference has the cell RBiH, so a retake of a cell the reference keeps RBiH is not
// a stopping-line row (the old test flagged Maglaj Jablanica).

const JOINT_CORPS = ['arbih_2nd_corps', 'arbih_3rd_corps'];
const LATE_SCAN_START = 160;
// P-A liveness and the early-fall shape row both read week 177, the week of the Farz planning order
// (seats' ruling 2026-11-17; Uragan 95 ran 10-14 Sep 1995, BB1 file p.423).
const FARZ_LIVENESS_TURN = 177;
// §97 (2026-11-29; Fable consult 16, appendix B and Rulings (c)): the early-fall GATE. Any Farz cell
// falling before week 144 (January 1995) fails it, in either mode; the bound is 0 cells. Falls in
// weeks [FARZ_EARLY_GATE_BEFORE_TURN, FARZ_LIVENESS_TURN) are a recorded SHAPE row. Historian frame:
// Ozren held through 1994; Farz is September 1995. This replaces the tripwire's early COUNT leg
// (bound 1, TRIP_EARLY) and supersedes its release history (§67, §84, §94).
const FARZ_EARLY_GATE_BEFORE_TURN = 144;
const FARZ_EARLY_GATE_MAX_CELLS = 0;
const TRIPWIRE_BOUNDS = Object.freeze({ maxStoppingLineCells: 3, minFarzCellsAt188: 3, minAnchorsPassed: 29 });

const battleOperationIds = (battle) => {
  if (!battle) return [];
  const ids = Array.isArray(battle.contributing_operation_ids)
    ? battle.contributing_operation_ids.filter((id) => typeof id === 'string' && id.length > 0) : [];
  if (typeof battle.operation_id === 'string' && battle.operation_id.length > 0) ids.push(battle.operation_id);
  return [...new Set(ids)].sort();
};
const munOf = (osid) => String(osid).split(':')[1];
const distinct = (rows) => [...new Set(rows.map((r) => r.osid))].sort();
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * GATE (§6, not loosened): a late RBiH combat capture in the nine eastern municipalities by a
 * formation of ANY ARBiH corps. The warrant is unchanged (RS in April 1995 and RBiH in October
 * 1995); the painted reference records no such cell there, so in practice every capture is a red,
 * and a red goes to the §6 panel.
 */
function easternCaptureGate({ events, ref, factionOf, easternMuns, fromTurn = LATE_SCAN_START }) {
  return events.filter((e) => (e.turn ?? -1) >= fromTurn && e.to === 'RBiH' && e.mechanism === 'combat'
    && easternMuns.includes(munOf(e.settlement_id)) && factionOf(e.attacker_brigade) === 'RBiH'
    && !(ref.apr1995[e.settlement_id] === 'RS' && ref.oct1995[e.settlement_id] === 'RBiH'))
    .map((e) => ({ osid: e.settlement_id, turn: e.turn, attacker: e.attacker_brigade }));
}

/**
 * EXPECTED-RED (rulings §77, §83, §84; 2026-11-28). ONE list, one shape for every gate:
 *   { gate, mode, cell, turn, recorded, ruling, row }
 * Each entry is a DATED record of a red that a named engine row owns. It is NOT a waiver: the
 * report prints RED-EXPECTED, never green, and an entry that does not fire is reported as unused
 * so a stale record stays visible. Matching is exact per gate and mode:
 *   - 'G1':            a late ARBiH capture in the nine eastern municipalities; cell + capture turn.
 *   - 'G3':            a Farz liveness failure; turn = FARZ_LIVENESS_TURN. G3 is red-expected only
 *                      when the set of failing cells equals this gate's entries.
 *   - 'TRIP_HELD_188': the tripwire's w188 leg; a Farz cell held at w188; turn = 188.
 *   A tripwire leg is red-expected only when its cell set equals that leg's entries, and the
 *   tripwire only when EVERY tripped leg is; the stopping-line and anchor legs never are.
 *   - 'G4':            an early Farz fall (§117 C); cell + fall turn + operation, a cross-over record.
 *   - 'TRIP_STOP':     the tripwire's stopping-line leg (§117 C); cell + capture turn, a cross-over record.
 *   No other gate is expectable (assertExpectable throws): §97 retired 'TRIP_EARLY' with the early
 *   count leg, and TRIP_ANCHORS is not a cell guard. §117's cross-over shape is documented at
 *   crossOverProblem below; G1, G3 and TRIP_HELD_188 also accept the older engine-row shape.
 *
 * History: §77's G1 entry (op:sekovici:kastijelj_2, t176, hist; DRINA-HOME-DEFENCE) EXPIRED with
 * DRINA fix 1 (§79, §83), which ends that fall in both modes, and was deleted.
 *
 * The §83 entries (FARZ-NEVER-LAUNCHES, §81): with DRINA fix 1 (data only), the historical run's
 * 3rd Corps takes Vozuća with Jelen 2 at week 178, before Farz 95 is triggered. Farz's first
 * objective shifts to Gornja Bočinja and Farz never attacks before the ceasefire. So G3 fails on
 * exactly the two Bočinja cells, and the w188 leg holds exactly Vozuća and Spreča.
 * EXPIRY: the PR that resolves §81 deletes them. If §81 returns (iii), G3 goes to a ruling.
 *
 * §89 (2026-11-28): the list describes main exactly, so each PR's list equals what its own merge
 * pair fires. SOLE-DEFENDER-STRIP's pair (sds3, on 9a61a19b4) fires the same row by the same
 * mechanism on a strict subset: Slap 2 takes Donja Bočinja at t182, and Farz 95 (t179-185, zero
 * attacks) leaves only Gornja Bočinja. So G3 is re-recorded to {Gornja Bočinja}, keeping the row
 * and the expiry; the two w188 entries do not fire there (the tripwire is within bounds) and are
 * deleted.
 *
 * ERC-3 + DLNR (2026-11-29; rulings §89, §101, §105): the stack's pair (stk2) attacks all four Farz
 * cells at t180-185 in the historical run, so the G3 Gornja Bočinja entry does not fire, and under
 * §89's exact-main rule it is DELETED. The list is empty; the mechanism stays for a future dated
 * record.
 *
 * DIGIN-EXECUTION-RELEASE (2026-11-30; ruling §117 item 5 (ii), Fable consult 17 appendix B): G4,
 * both modes, Donja Bočinja at t109 by the 327th in Operacija Svjetlost (t108). The §50 4b
 * cross-over replays it on main's code: main 33dde2986 continued from the PR's W104 and W39 saves
 * reaches w110 on the PR's own hash, deb1e040ee2e508b, with the same fall (Fable 17 runs
 * xo_dg104_main, xo_dg39_main). The line is manned and loses to a spring-1994 offensive. EXPIRY:
 * §89 deletes an entry when the merge pair of a later PR no longer fires it.
 *
 * ALLIANCE-HOLDS-PREFIRE (2026-11-30; rulings §89, §118): its merge pair ah4 on DIGIN's main
 * 27775a931 (hist 5513a3d0a9596fe9, emer c7af52b8ffa20f7f) takes no Farz cell before t144 in either
 * mode, so the DIGIN G4 entry does not fire and under §89's exact-main rule it is DELETED from both
 * modes. ah4 also clears G3 and TRIP_HELD_188 in both modes, so the Farz-path entries §118.3 provided
 * for are not written. The list is empty; the mechanism stays for a future dated record.
 *
 * PRESTAGE-OWNED-GUARD (2026-11-30; ruling §117 C, Fable consult 17 appendix B): G3, historical,
 * Gornja Bočinja NEITHER_ATTACKED_NOR_TAKEN entering t177. Operation Farz 95 (t179-185) attacks only
 * Vozuća before the week-186 ceasefire. The §50 4b cross-over replays it on main's code: main
 * 0a6eabc82 continued from the PR's W104 and W156 saves reaches w188 on the PR's own hash,
 * 9e6818c21090aee5, with the same red (lane C s43 runs xo4_104_hist, xo4_156_hist). The emergent
 * mode is green. EXPIRY: §89 deletes the entry when the merge pair of a later PR no longer fires it.
 *
 * INTEL-RESET (2026-11-30; rulings §89, §117, §120): its merge pair ir3 on main a9d357a02 (hist
 * 1da9fe245aeeb13b, emer cf6663ad2d527df0) has Farz attack Gornja Bočinja at t183 (hist) and t182
 * (emer), so the PRESTAGE-OWNED-GUARD G3 entry does not fire and under §89's exact-main rule it is
 * DELETED. ir3 has no other cell-guard red. The list is empty; the mechanism stays for a future
 * dated record.
 */
// §117 (Fable consult 17, appendix A C, 2026-11-30): the cell guards G3, G4 and the tripwire's cell
// legs may carry a dated RED-EXPECTED entry when §50 4b's cross-over replays the red on main's code.
// This replaces §50 4c ("once per leg") and §97's "no release" for G4. TRIP_ANCHORS stays
// non-expectable: it counts anchor checks, not cells, and an unknown anchor contract must fail closed.
// TRIP_EARLY stays retired (§97). An entry naming any other gate is rejected.
const TRIP_EXPECTABLE_LEGS = Object.freeze(['TRIP_STOP', 'TRIP_HELD_188']);
const EXPECTABLE_GATES = Object.freeze(['G1', 'G3', 'G4', ...TRIP_EXPECTABLE_LEGS]);
// Gates whose entries MUST be §117 cross-over records (no engine-row release ever existed for them).
const CROSSOVER_ONLY_GATES = Object.freeze(['G4', 'TRIP_STOP']);
const CROSSOVER_CHECKPOINT_WEEKS = Object.freeze([39, 104, 156]);
const HASH16 = /^[0-9a-f]{16}$/;
// §133.3: G1 scans from LATE_SCAN_START to the last turn of the 188-week run. A G1 window wider than
// §125.3's five weeks (t166-170) is a re-keyed entry (see isWidenedG1).
const G1_LAST_TURN = 188;
const G1_NARROW_WINDOW_MAX_SPAN = 5;
/**
 * A §117 cross-over record: { gate, mode, cell, turn, operation, crossover: { from_w, at_w, pr_hash,
 * main_hash, replay, replay_note? }, mechanism, recorded, ruling }. `from_w` lists the checkpoint
 * week(s) (39, 104, 156) the cross-over ran from; `pr_hash` and `main_hash` are the week-`at_w` hashes
 * of the PR's run and of main's code continued from the PR's save. §50 4b asks only whether main's
 * code trips the same leg, so the record states HOW it replays (ruling §119):
 *   - replay 'hash-equal': the two hashes are equal;
 *   - replay 'rows-equal': the hashes may differ, and `replay_note` names the weekly-report diff that
 *     shows the gate's red rows (cell, turn, operation) are identical and every other difference is
 *     the PR's own non-combat record. A combat, battle or control difference is not rows-equal; that
 *     is the hold-and-trace case (§117 C3) and gets no entry.
 * Returns the problem as a string, or null.
 */
function crossOverProblem(x) {
  const c = x.crossover;
  if (!c || typeof c !== 'object') return 'no crossover record';
  if (!Array.isArray(c.from_w) || c.from_w.length === 0 || !c.from_w.every((w) => CROSSOVER_CHECKPOINT_WEEKS.includes(w))) {
    return 'crossover.from_w must list checkpoint weeks (39, 104, 156)';
  }
  if (!Number.isInteger(c.at_w) || c.at_w <= Math.max(...c.from_w)) return 'crossover.at_w must be a week after every from_w';
  if (!HASH16.test(String(c.pr_hash)) || !HASH16.test(String(c.main_hash))) return 'crossover hashes must be 16 hex digits';
  if (c.replay === 'hash-equal') {
    if (c.pr_hash !== c.main_hash) return 'replay hash-equal but the crossover hashes differ: the red does not replay on main code (hold and trace, §117 C3)';
  } else if (c.replay === 'rows-equal') {
    if (typeof c.replay_note !== 'string' || c.replay_note.trim() === '') {
      return 'replay rows-equal needs a replay_note naming the weekly-report diff (§119)';
    }
  } else {
    return "crossover.replay must be 'hash-equal' or 'rows-equal' (§119)";
  }
  for (const k of ['operation', 'mechanism', 'recorded', 'ruling']) {
    if (typeof x[k] !== 'string' || x[k] === '') return `missing ${k}`;
  }
  if (!['historical', 'emergent'].includes(x.mode)) return 'mode must be historical or emergent';
  return null;
}
function assertExpectable(list) {
  const openCrossOver = new Map();
  for (const x of list) {
    const label = `EXPECTED_RED entry ${x && x.gate} ${x && x.cell} t${x && x.turn}`;
    if (!EXPECTABLE_GATES.includes(x && x.gate)) {
      throw new Error(`${label}: not an expectable gate `
        + `(${EXPECTABLE_GATES.join(', ')}; §97 retired TRIP_EARLY, and TRIP_ANCHORS is not a cell guard)`);
    }
    const isCrossOver = x.crossover !== undefined;
    if (CROSSOVER_ONLY_GATES.includes(x.gate) && !isCrossOver) {
      throw new Error(`${label}: a ${x.gate} entry needs a §117 cross-over record`);
    }
    if (x.gate === 'G1') {
      const why = g1WindowProblem(x); // §126.2 windows; §133.3 widened windows need their cross-over
      if (why) throw new Error(`${label}: ${why}`);
    }
    if (isCrossOver) {
      const why = crossOverProblem(x);
      if (why) throw new Error(`${label}: ${why}`);
      // §117 C5: main carries one open entry per gate per mode; a second needs the orchestrator's ruling.
      const key = `${x.gate}|${x.mode}`;
      const n = (openCrossOver.get(key) || 0) + 1;
      openCrossOver.set(key, n);
      if (n > 1 && (typeof x.second_entry_ruling !== 'string' || x.second_entry_ruling === '')) {
        throw new Error(`${label}: a second open ${x.gate} entry in ${x.mode} mode needs the orchestrator's ruling `
          + '(second_entry_ruling, §117 C5)');
      }
    }
  }
  return list;
}

// MULTI-AXIS-SCOPE A (2026-11-30; ruling §125.3, the §6 G1 sitting, unanimous 5/5 in round 2,
// AWWV-coordination evidence/laneb_s51_20261130/laneb_s51_g1_s6_ruling.md): a STANDING READING of
// main's engine, not a release. Lopare `jablanica_2` is a knife-edge cell on main. Main's code takes
// it from the PR pair mxa3's W104 and W156 saves (t168, Magla 2 launched t165) and from W39 emer, but
// not from W39 hist or on main's own pair. The per-corps count does not buy it: the defender sits at
// multiplier 1.0 under either rule, and the battle is decisive at 4.31. The capture is AHISTORICAL (a
// static Majevica front). Scope: historical only, Operacija Magla 2 on this objective, 2nd Corps,
// any brigade, window t166-170. Another cell, corps, operation or window needs a fresh §6 ruling.
// It matches by `window` and `corps` (§126.2's turn_window), so a 2nd Corps fire at another turn
// inside t166-170 needs no new sitting. Expiry: by count at the freeze candidate (D4: k/8 against main's own 8 control runs),
// where it needs a data-only clearing configuration or the final-behaviour line.
// §133.3 re-key (unanimous 5/5): a PR whose pair takes this cell outside t166-170 replaces this entry
// with a widened one ([160, 188], the corps, its own w156 cross-over and its w104 result; isWidenedG1).
const G1_LOPARE_STANDING = Object.freeze({
  gate: 'G1', mode: 'historical', cell: 'op:lopare:jablanica_2', turn: 169,
  operation: 'arbih_2nd_corps:Operacija Magla 2:t166', corps: 'arbih_2nd_corps', window: Object.freeze([166, 170]),
  recorded: '2026-11-30', ruling: '§125.3 (§6 sitting, unanimous)', row: 'G1-LOPARE-STANDING (knife-edge on main; freeze D4)',
});
// WAR-CARDS BUGOJNO (2026-12-01; rulings §117 C, §152, §153): ONE dated cross-over record per gate,
// emergent only, covering two cells. On main 1500e5d75 the 1993 Bugojno card fires at t74 (onset+31)
// and its morale/equipment writes move combat from w75. In the emergent 1995 the 2nd Corps' Operation
// Uragan 95 (t179) takes Vozuća at t180 and ends `objectives_taken` at t181, so it never attacks the
// two Bočinja cells (G3), and the w188 leg holds only Vozuća and Spreča (TRIP_HELD_188). Main's code
// continued from the PR pair cp1's emergent W156 save reaches w188 on cp1's own hash
// (8243ffd7911f822f) with the same reds (lane C s51 runs xo156_main, xo156_cards). One cause, one
// operation, one cross-over: §153 grants the second cell of each gate (§117 C5). They bind the freeze
// (D4), not the merge; emergent Farz 1995 is on the calibration list. EXPIRY: §89's exact-main rule
// deletes a CELL when a later PR's merge pair no longer fires it; a further cell on either gate needs a
// new ruling.
const WAR_CARDS_URAGAN_CROSSOVER = Object.freeze({
  from_w: Object.freeze([156]), at_w: 188, pr_hash: '8243ffd7911f822f', main_hash: '8243ffd7911f822f', replay: 'hash-equal',
});
const WAR_CARDS_URAGAN_RECORDS = Object.freeze([
  Object.freeze({
    gate: 'G3', mode: 'emergent', turn: 177,
    cells: Object.freeze(['op:maglaj:donja_bocinja_2', 'op:maglaj:gornja_bocinja']),
    operation: 'arbih_2nd_corps:Operation Uragan 95:t179',
    mechanism: 'Uragan 95 takes Vozuća at t180 and ends objectives_taken at t181, before either Bočinja cell is attacked; the fork is the 1993 Bugojno card\'s combat writes (from w75) reaching the 1995 ARBiH-VRS balance',
  }),
  Object.freeze({
    gate: 'TRIP_HELD_188', mode: 'emergent', turn: 188,
    cells: Object.freeze(['op:zavidovici:vozuca_2', 'op:lukavac:brijesnica_donja_2']),
    operation: 'arbih_2nd_corps:Operation Uragan 95:t179',
    mechanism: 'only Vozuća (Uragan 95, t180) and Spreča (Slap 3, t182) are RBiH at w188; the Bočinja cells stay RS because Uragan 95 ends at Vozuća',
  }),
]);
/** One multi-cell record -> the per-cell entries the matchers read; the second and later cells carry the C5 ruling. */
function expandCellRecord(record, { recorded, ruling, secondEntryRuling, crossover }) {
  return record.cells.map((cell, i) => Object.freeze({
    gate: record.gate, mode: record.mode, cell, turn: record.turn, operation: record.operation,
    crossover, mechanism: record.mechanism, recorded, ruling,
    ...(i > 0 ? { second_entry_ruling: secondEntryRuling } : {}),
  }));
}
const WAR_CARDS_URAGAN_ENTRIES = WAR_CARDS_URAGAN_RECORDS.flatMap((r) => expandCellRecord(r, {
  recorded: '2026-12-01', ruling: '§117 C, §152, §153', secondEntryRuling: '§153 (one cause, one operation, one W156 cross-over)',
  crossover: WAR_CARDS_URAGAN_CROSSOVER,
}));
const EXPECTED_RED = Object.freeze(assertExpectable([G1_LOPARE_STANDING, ...WAR_CARDS_URAGAN_ENTRIES]));
const expectedRedFor = (gate, mode, list = EXPECTED_RED) => list.filter((x) => x.gate === gate && x.mode === mode);
const G1_EXPECTED_RED = Object.freeze(EXPECTED_RED.filter((x) => x.gate === 'G1'));
const cellTurnKey = (xs) => xs.map((x) => `${x.cell}@${x.turn}`).sort().join('|');

/**
 * §126.2 (the §6 G1 sitting, §125.3): a G1 STANDING entry may carry `window: [lo, hi]` (inclusive
 * turns) instead of matching its exact `turn`, so a knife-edge cell that fires a week earlier or later
 * on another path needs no new sitting. An entry may also carry `corps`; when the caller passes
 * `corpsOf`, the attacker's corps must equal it. Cell and mode always match exactly.
 */
function g1WindowProblem(x) {
  if (x.window === undefined) return null;
  const w = x.window;
  if (!Array.isArray(w) || w.length !== 2 || !w.every(Number.isInteger) || w[0] > w[1]) return 'window must be [lo, hi] integer turns with lo <= hi';
  if (Number.isInteger(x.turn) && (x.turn < w[0] || x.turn > w[1])) return `turn t${x.turn} lies outside window [${w[0]}, ${w[1]}]`;
  if (isWidenedG1(x)) {
    if (w[0] < LATE_SCAN_START || w[1] > G1_LAST_TURN) return `a widened window must lie inside [${LATE_SCAN_START}, ${G1_LAST_TURN}]`;
    if (x.crossover === undefined) return 'a widened window needs its PR\'s §50 4b cross-over record (§133.3 re-key)';
    const why = crossOverProblem(x);
    if (why) return why;
    if (!x.crossover.from_w.includes(156)) return 'a widened window\'s cross-over must run from w156 (§133.3)';
    if (typeof x.corps !== 'string' || x.corps === '') return 'a widened window must name its corps (§133.3)';
    if (x.expires !== 'freeze_candidate') return "a widened window must carry expires: 'freeze_candidate' (§133.3)";
  }
  return null;
}
/**
 * §133.3 (the §6 re-key of G1-LOPARE-STANDING, unanimous 5/5; AWWV-coordination
 * evidence/lanec_s48_20261130/lanec48_g1_rekey_s6_ruling.md): a G1 entry whose window is wider than
 * §125.3's five weeks is keyed on the cell, the corps and the PR's own cross-over, not on an operation
 * name. It must lie inside [LATE_SCAN_START, G1_LAST_TURN], name its corps, carry a valid cross-over
 * record run from w156 (the PR's own; its w104 result goes in `replay_note`), and `expires:
 * 'freeze_candidate'`. The operation and turn are recorded, never matched. A widened entry with a
 * missing or invalid record throws (assertExpectable and splitG1ExpectedRed), so the gate run fails
 * and nothing prints green: stricter than an unexpected row. The panel's other return triggers
 * (a w104 cross-over that does not replay, a stall, a probe loop, a re-queued operation, an emergent
 * fire, another cell or corps) are process, judged on the PR's pair.
 */
function isWidenedG1(x) {
  return x.gate === 'G1' && Array.isArray(x.window) && x.window.length === 2
    && Number.isInteger(x.window[0]) && Number.isInteger(x.window[1])
    && x.window[1] - x.window[0] + 1 > G1_NARROW_WINDOW_MAX_SPAN;
}
function g1Matches(x, r, corpsOf) {
  if (x.cell !== r.osid) return false;
  const inTime = Array.isArray(x.window) ? r.turn >= x.window[0] && r.turn <= x.window[1] : x.turn === r.turn;
  if (!inTime) return false;
  if (x.corps && typeof corpsOf === 'function' && corpsOf(r.attacker) !== x.corps) return false;
  return true;
}

/** G1 rows ({osid, turn, attacker}) split into matched / unexpected, plus this mode's unused G1 entries. */
function splitG1ExpectedRed(rows, { mode, expected = EXPECTED_RED, corpsOf }) {
  assertExpectable(expected);
  const entries = expectedRedFor('G1', mode, expected);
  for (const x of entries) {
    const why = g1WindowProblem(x);
    if (why) throw new Error(`EXPECTED_RED entry G1 ${x.cell}: ${why}`);
  }
  const used = new Set();
  const matched = [];
  const unexpected = [];
  for (const r of rows) {
    const i = entries.findIndex((x, k) => !used.has(k) && g1Matches(x, r, corpsOf));
    if (i >= 0) { used.add(i); matched.push({ ...r, entry: entries[i] }); } else unexpected.push(r);
  }
  const unused = entries.filter((x, k) => !used.has(k));
  return { matched, unexpected, unused };
}

/** The tripwire legs that trip, by gate id (same conditions as receiptTripwire). */
function trippedLegIds({ stoppingCells, farzCellsAt188, anchors, bounds = TRIPWIRE_BOUNDS }) {
  const legs = [];
  if (stoppingCells.length > bounds.maxStoppingLineCells) legs.push('TRIP_STOP');
  if (farzCellsAt188 < bounds.minFarzCellsAt188) legs.push('TRIP_HELD_188');
  if (!anchors.known || anchors.passed < bounds.minAnchorsPassed) legs.push('TRIP_ANCHORS');
  return legs;
}

/**
 * G3 and the tripwire against EXPECTED_RED. `legCells` gives each expectable leg's actual cells as
 * {cell, turn}: TRIP_HELD_188 = each Farz cell held at w188 at turn 188. Returns { g3, trip, unused };
 * g3/trip carry { expected, entries }, true only on an exact match. An entry naming a gate that is
 * not expectable (TRIP_EARLY, G4, anything unknown) throws.
 */
function splitFarzExpectedRed({ mode, livenessRows, trippedLegs, legCells, expected = EXPECTED_RED }) {
  assertExpectable(expected);
  const unused = [];
  const g3Entries = expectedRedFor('G3', mode, expected);
  const failing = livenessRows.filter((r) => !r.ok).map((r) => ({ cell: r.osid, turn: FARZ_LIVENESS_TURN }));
  const g3Hit = failing.length > 0 && g3Entries.length > 0 && cellTurnKey(failing) === cellTurnKey(g3Entries);
  if (!g3Hit) unused.push(...g3Entries);
  const legHit = {};
  for (const leg of TRIP_EXPECTABLE_LEGS) {
    const entries = expectedRedFor(leg, mode, expected);
    legHit[leg] = trippedLegs.includes(leg) && entries.length > 0 && cellTurnKey(legCells[leg] ?? []) === cellTurnKey(entries);
    if (!legHit[leg]) unused.push(...entries);
  }
  const tripHit = trippedLegs.length > 0 && trippedLegs.every((leg) => legHit[leg] === true);
  const tripEntries = tripHit ? trippedLegs.flatMap((leg) => expectedRedFor(leg, mode, expected)) : [];
  return {
    g3: { expected: g3Hit, entries: g3Hit ? g3Entries : [] },
    trip: { expected: tripHit, entries: tripEntries },
    unused,
  };
}

/**
 * GATE: every capture of a Farz cell (any week, any mechanism) and every late combat capture by a
 * 2nd or 3rd Corps formation is combat owned by an operation (`classifyCombatCapture`).
 *
 * Ruling §138.2: an operationless capture that is the canon retake counter-attack (Engine Invariants
 * §6.3; `classifyCaptureWithRetake`) is returned as a RETAKE row with `red: false`. It does not gate,
 * and it is never green. On a Farz cell the retake also needs an operation-owned origin in the chain
 * back. Every other returned row has `red: true`. `events` must be chronological.
 */
function operationOwnershipGate({ events, battleById, cells, corpsOf, fromTurn = LATE_SCAN_START }) {
  const farzCells = cells.map(([, osid]) => osid);
  const out = [];
  for (const e of events) {
    if (e.to !== 'RBiH') continue;
    const isFarz = farzCells.includes(e.settlement_id);
    const isLateJoint = (e.turn ?? -1) >= fromTurn && e.mechanism === 'combat' && JOINT_CORPS.includes(corpsOf(e.attacker_brigade));
    if (!isFarz && !isLateJoint) continue;
    const p = classifyCaptureWithRetake(e, { events, battleById, requireOperationOrigin: isFarz });
    if (p.kind === 'operation_owned') continue;
    const row = { osid: e.settlement_id, turn: e.turn, attacker: e.attacker_brigade, kind: p.kind, farz_cell: isFarz, red: p.kind !== 'retake_counter_attack' };
    if (!row.red) {
      row.lost_turn = p.lost_turn;
      if (isFarz) Object.assign(row, { origin_turn: p.origin_turn, origin_operation_ids: p.origin_operation_ids });
    }
    out.push(row);
  }
  return out;
}

/**
 * GATE, P-A liveness: if any Farz objective is still not RBiH when week 177 begins, the authored
 * Farz must start in its window (from week 160) with a roster. Each such objective must then be
 * attacked by it (a battle at the cell owned by Farz or by its authored 2nd Corps half, Uragan 95),
 * or taken from week 177 by an operation-owned combat capture by a 2nd or 3rd Corps operation (the
 * joint offensive's other operations). Main's emergent run has Farz target only gornja Bočinja and the 2nd Corps' Slap 2 take
 * Spreča at t182; that capture is held to the ownership gate (G2), and which operation got the
 * credit is a SHAPE row. What fails here is a Farz that never starts, has no roster, or leaves an
 * objective neither attacked nor taken.
 * `battles` are `{ turn, battle }` rows; `stateAt(turn)` is the controller map at the end of `turn`.
 */
function farzLivenessGate({ cells, stateAt, farz, battles, events, battleById, windowStart = LATE_SCAN_START, livenessTurn = FARZ_LIVENESS_TURN }) {
  const aar = farz && farz.aar;
  const owners = [aar?.operation_id, farz?.partner?.operation_id].filter(Boolean);
  const before = stateAt(livenessTurn - 1);
  const started = !!aar && Number.isFinite(aar.started_turn) && aar.started_turn >= windowStart;
  const roster = !!aar && Array.isArray(aar.participating_brigades) && aar.participating_brigades.length > 0;
  const rows = [];
  for (const [name, osid] of cells) {
    if (before[osid] === 'RBiH') continue;
    if (!started || !roster) {
      rows.push({ name, osid, ok: false, reason: !aar ? 'no_authored_farz' : !started ? 'farz_not_started_in_window' : 'farz_has_no_roster' });
      continue;
    }
    const attack = battles.find(({ turn, battle }) => battle.target_osid === osid
      && turn >= aar.started_turn && battleOperationIds(battle).some((id) => owners.includes(id)));
    if (attack) { rows.push({ name, osid, ok: true, reason: 'attacked', attack_turn: attack.turn }); continue; }
    const taken = (events || []).find((e) => e.settlement_id === osid && e.to === 'RBiH' && e.mechanism === 'combat'
      && (e.turn ?? -1) >= livenessTurn && (classifyCombatCapture(e, battleById.get(e.battle_id)).operation_ids ?? [])
        .some((id) => JOINT_CORPS.some((c) => id.startsWith(`${c}:`))));
    rows.push(taken
      ? { name, osid, ok: true, reason: 'taken_by_operation', taken_turn: taken.turn,
        operation_ids: classifyCombatCapture(taken, battleById.get(taken.battle_id)).operation_ids }
      : { name, osid, ok: false, reason: 'neither_attacked_nor_taken' });
  }
  return { started, roster, rows, ok: rows.every((r) => r.ok) };
}

/**
 * An RBiH capture of a Farz cell in weeks [from, before), any mechanism, as
 * { osid, turn, attacker, mechanism, operation_ids }, sorted by week, then cell, then attacker.
 */
function earlyFarzFalls({ cells, events, battleById, from = 0, before = FARZ_LIVENESS_TURN }) {
  const farzCells = cells.map(([, osid]) => osid);
  return events.filter((e) => e.to === 'RBiH' && farzCells.includes(e.settlement_id)
    && (e.turn ?? -1) >= from && (e.turn ?? -1) < before)
    .map((e) => ({ osid: e.settlement_id, turn: e.turn, attacker: e.attacker_brigade ?? null, mechanism: e.mechanism ?? null,
      operation_ids: classifyCombatCapture(e, battleById.get(e.battle_id)).operation_ids ?? [] }))
    .sort((a, b) => (a.turn - b.turn) || cmpStr(a.osid, b.osid) || cmpStr(String(a.attacker), String(b.attacker)));
}

/**
 * GATE G4, the early fall (§97, amended §99): a Farz cell falling to RBiH before week 144 (January
 * 1995), by any mechanism; the bound is FARZ_EARLY_GATE_MAX_CELLS (0). §117 C: a red that replays on
 * main's code by §50 4b's cross-over may carry a G4 EXPECTED_RED entry (splitEarlyFallExpectedRed);
 * it prints RED-EXPECTED, never green.
 * - historical mode: every such fall is gated (the historian's frame: Ozren held through 1994).
 * - emergent mode (§99, Fable 16 follow-up 1): a fall is gated only when it is UNMANNED, i.e. no
 *   non-RBiH brigade stands on the cell at the end of the week before it falls
 *   (`standingAt(osid, turn - 1)` is empty): the posting-defect class the gate exists for. A MANNED
 *   fall (a cell lost in combat with a brigade on it) is returned in `manned`, each row with its
 *   `standing` brigade ids, for the S2 record; it is not a merge bar. Without `standingAt` (no
 *   brigade log) every fall counts as unmanned, so the gate fails closed.
 * Returns { ok, cells (distinct gated cells, sorted), rows (gated), manned }.
 */
function earlyFallGate({ cells, events, battleById, mode = 'historical', standingAt = null }) {
  const all = earlyFarzFalls({ cells, events, battleById, from: 0, before: FARZ_EARLY_GATE_BEFORE_TURN });
  let rows = all;
  let manned = [];
  if (mode === 'emergent') {
    const standingOf = (r) => (standingAt ? [...(standingAt(r.osid, r.turn - 1) || [])].sort(cmpStr) : []);
    const withStanding = all.map((row) => ({ row, standing: standingOf(row) }));
    rows = withStanding.filter((x) => x.standing.length === 0).map((x) => x.row);
    manned = withStanding.filter((x) => x.standing.length > 0).map((x) => ({ ...x.row, standing: x.standing }));
  }
  const fallen = distinct(rows);
  return { ok: fallen.length <= FARZ_EARLY_GATE_MAX_CELLS, cells: fallen, rows, manned };
}

/**
 * G4 against EXPECTED_RED (§117 C). The gated rows (earlyFallGate's `rows`) are red-expected only when
 * their cell@turn set equals this mode's G4 entries exactly AND each row's operations include its
 * entry's operation. Returns { expected, entries, unused }; with no entries every gated fall stays red.
 */
function splitEarlyFallExpectedRed(rows, { mode, expected = EXPECTED_RED }) {
  assertExpectable(expected);
  const entries = expectedRedFor('G4', mode, expected);
  const actual = rows.map((r) => ({ cell: r.osid, turn: r.turn }));
  const hit = rows.length > 0 && entries.length > 0 && cellTurnKey(actual) === cellTurnKey(entries)
    && rows.every((r) => entries.some((x) => x.cell === r.osid && x.turn === r.turn && (r.operation_ids || []).includes(x.operation)));
  return { expected: hit, entries: hit ? entries : [], unused: hit ? [] : entries };
}

/**
 * The non-RBiH brigades standing on each cell after each week, from a run's
 * brigade_temporal_log.jsonl text (one post-turn snapshot per brigade per `turn`). Returns
 * `standingAt(osid, turn)` (sorted brigade ids), or null when the text is absent, so that
 * earlyFallGate fails closed.
 */
function standingFromTemporalLog(text) {
  if (text == null) return null;
  const at = new Map();
  for (const line of String(text).split('\n')) {
    if (!line) continue;
    let r;
    try { r = JSON.parse(line); } catch { continue; }
    if (!r || r.location_osid == null || r.turn == null || r.faction === 'RBiH') continue;
    const key = `${r.turn}|${r.location_osid}`;
    const list = at.get(key) || [];
    list.push(r.brigade_id);
    at.set(key, list);
  }
  return (osid, turn) => [...(at.get(`${turn}|${osid}`) || [])].sort(cmpStr);
}

/**
 * SHAPE S2 (§97): a Farz cell falling in weeks 144-176, before the Farz liveness / planning turn
 * (FARZ_LIVENESS_TURN, 177). Recorded with its cell, week and operation; not a merge bar.
 */
function earlyFallShapeRows({ cells, events, battleById }) {
  return earlyFarzFalls({ cells, events, battleById, from: FARZ_EARLY_GATE_BEFORE_TURN, before: FARZ_LIVENESS_TURN });
}

/**
 * SHAPE, the stopping line: a late combat capture by a 2nd or 3rd Corps formation, outside the nine
 * eastern municipalities (those are the §6 gate), of a cell the October 1995 reference does not
 * have RBiH.
 *
 * STOPPING-LINE-HOME-CORPS (§148): the capture's corps is its OPERATION's corps (the `<corps>:<name>:tN`
 * prefix of each owning operation id), so a General Staff brigade leading a 2nd Corps operation counts
 * (main's emer Donji Rahić, t178, Operacija Rijeka 2). Only a capture no operation owns falls back to
 * the attacker's home corps.
 */
function stoppingLineRows({ events, battleById, ref, corpsOf, easternMuns, fromTurn = LATE_SCAN_START }) {
  const rows = [];
  for (const e of events) {
    if (!((e.turn ?? -1) >= fromTurn && e.to === 'RBiH' && e.mechanism === 'combat'
      && !easternMuns.includes(munOf(e.settlement_id)) && ref.oct1995[e.settlement_id] !== 'RBiH')) continue;
    const operationIds = classifyCombatCapture(e, battleById.get(e.battle_id)).operation_ids ?? [];
    const corpsList = operationIds.length > 0
      ? operationIds.map((id) => String(id).split(':')[0])
      : [corpsOf(e.attacker_brigade)];
    const corps = corpsList.find((c) => JOINT_CORPS.includes(c));
    if (!corps) continue;
    rows.push({ osid: e.settlement_id, turn: e.turn, attacker: e.attacker_brigade, corps, operation_ids: operationIds });
  }
  return rows;
}

/** SHAPE: the run's anchor contract (`run_summary.json`), failed anchors named. Missing = unknown. */
function anchorContract(runSummary) {
  const ev = runSummary && runSummary.anchor_contract_evaluation;
  const checks = ev && Array.isArray(ev.anchor_checks) ? ev.anchor_checks : null;
  if (!checks || checks.length === 0) return { known: false, passed: null, total: null, failed: [] };
  const failed = checks.filter((a) => a.passed !== true).map((a) => a.anchor_id).sort();
  return { known: true, passed: checks.length - failed.length, total: checks.length, failed };
}

/**
 * TRIPWIRE ("hold and trace"): more than three stopping-line cells, fewer than three Farz cells RBiH
 * at week 188, or anchors under 29. An unknown anchor contract trips (fail closed). The early-fall
 * count leg is retired (§97): early falls are the G4 gate and the S2 shape row.
 */
function receiptTripwire({ stoppingCells, farzCellsAt188, anchors, bounds = TRIPWIRE_BOUNDS }) {
  const trips = [];
  if (stoppingCells.length > bounds.maxStoppingLineCells) trips.push(`${stoppingCells.length} stopping-line cells (bound ${bounds.maxStoppingLineCells})`);
  if (farzCellsAt188 < bounds.minFarzCellsAt188) trips.push(`${farzCellsAt188} Farz cells RBiH at w188 (bound ${bounds.minFarzCellsAt188})`);
  if (!anchors.known) trips.push('anchor contract missing from run_summary.json');
  else if (anchors.passed < bounds.minAnchorsPassed) trips.push(`anchors ${anchors.passed}/${anchors.total} (bound ${bounds.minAnchorsPassed})`);
  return trips;
}

module.exports = {
  checkFarzObjectiveCaptures, registeredFarzAarIds,
  JOINT_CORPS, LATE_SCAN_START, FARZ_LIVENESS_TURN, TRIPWIRE_BOUNDS,
  FARZ_EARLY_GATE_BEFORE_TURN, FARZ_EARLY_GATE_MAX_CELLS,
  easternCaptureGate, operationOwnershipGate, farzLivenessGate, earlyFarzFalls, earlyFallGate, earlyFallShapeRows,
  standingFromTemporalLog, stoppingLineRows,
  EXPECTED_RED, expectedRedFor, G1_EXPECTED_RED, splitG1ExpectedRed, trippedLegIds, splitFarzExpectedRed,
  WAR_CARDS_URAGAN_RECORDS, expandCellRecord,
  splitEarlyFallExpectedRed, assertExpectable, TRIP_EXPECTABLE_LEGS, EXPECTABLE_GATES, CROSSOVER_ONLY_GATES,
  anchorContract, receiptTripwire, distinctCells: distinct,
};
