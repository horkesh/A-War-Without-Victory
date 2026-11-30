'use strict';

function classifyCombatCapture(event, battle) {
  if (!event || event.mechanism !== 'combat') {
    return { kind: 'non_combat_mechanism', gates: false, operation_ids: [] };
  }
  if (!event.battle_id || !battle) {
    return { kind: 'missing_battle_receipt', gates: true };
  }
  if (battle.battle_id !== event.battle_id
    || battle.target_osid !== event.settlement_id
    || battle.attacker_brigade !== event.attacker_brigade
    || battle.attacker_won !== true) {
    return { kind: 'contradictory_battle_receipt', gates: true };
  }
  const operationIds = Array.isArray(battle.contributing_operation_ids)
    ? battle.contributing_operation_ids.filter((id) => typeof id === 'string' && id.length > 0)
    : [];
  if (typeof battle.operation_id === 'string' && battle.operation_id.length > 0) {
    operationIds.push(battle.operation_id);
  }
  if (operationIds.length > 0) {
    return { kind: 'operation_owned', gates: false, operation_ids: [...new Set(operationIds)].sort() };
  }
  return { kind: 'operationless_or_unattributed', gates: true };
}

// Engine Invariants §6.3: "Sole exception: Counter-attacks to retake a just-lost position are
// permitted at brigade level." The engine's retake-only counter-attack (`evaluateRetakeCounterAttack`,
// bot_brigade_eval_attack.ts) may target only a cell its faction lost IN COMBAT within
// COUNTER_ATTACK_RETREAT_WINDOW turns and has not taken back (`collectRecentCombatLosses`,
// recent_combat_losses.ts). Its battle carries no operation id, because the battle record attributes
// execution-phase operations alone. This mirrors that window; a test pins the value
// (bot_constants.ts:121). Tools read it; the engine does not.
const RETAKE_WINDOW_TURNS = 2;

const OPERATIONLESS = { kind: 'operationless_or_unattributed', gates: true };

// The event on the same cell immediately before `index` in the (chronological) control-event log.
function previousOnCell(events, index) {
  const osid = events[index].settlement_id;
  for (let i = index - 1; i >= 0; i--) if (events[i].settlement_id === osid) return i;
  return -1;
}

/**
 * Ruling §138.2 (G2 misreading). An operationless capture is read as a canon retake counter-attack
 * (`retake_counter_attack`, non-gating, printed RETAKE and never green) when the cell's previous
 * control event is a COMBAT loss of that cell by the attacker's faction, at most RETAKE_WINDOW_TURNS
 * turns earlier. Anything else stays `operationless_or_unattributed`.
 *
 * `requireOperationOrigin` (Farz and other guarded cells): the faction must also have held the cell it
 * lost by an operation-owned capture, reached by walking back through its earlier retakes. A cell it
 * held from the start, or took without an operation, gives `retake_without_operation_origin`, which
 * gates. Every non-operationless kind is returned exactly as `classifyCombatCapture` reads it.
 * `events` is the chronological control-event log that contains `event`.
 */
function classifyCaptureWithRetake(event, { events, battleById, requireOperationOrigin = false }) {
  const base = classifyCombatCapture(event, event && battleById.get(event.battle_id));
  if (base.kind !== 'operationless_or_unattributed') return base;
  const index = events.indexOf(event);
  const loss = index >= 0 ? retakenLoss(events, index) : null;
  if (!loss) return OPERATIONLESS;
  const result = { kind: 'retake_counter_attack', gates: false, operation_ids: [], lost_turn: loss.event.turn };
  if (!requireOperationOrigin) return result;
  const origin = operationOrigin(events, loss.index, event.to, battleById);
  if (!origin) return { kind: 'retake_without_operation_origin', gates: true };
  return { ...result, origin_turn: origin.turn, origin_operation_ids: origin.operation_ids };
}

// The combat loss an operationless capture at `index` retakes, or null.
function retakenLoss(events, index) {
  const event = events[index];
  const prev = previousOnCell(events, index);
  if (prev < 0) return null;
  const loss = events[prev];
  if (loss.mechanism !== 'combat' || loss.from !== event.to || loss.to !== event.from) return null;
  const age = (event.turn ?? NaN) - (loss.turn ?? NaN);
  if (!(age >= 0 && age <= RETAKE_WINDOW_TURNS)) return null;
  return { index: prev, event: loss };
}

// How `faction` came to hold the cell it lost at `lossIndex`: an operation-owned capture, reached
// back through any number of canon retakes. Null when there is none.
function operationOrigin(events, lossIndex, faction, battleById) {
  let cursor = lossIndex;
  for (;;) {
    const gainIndex = previousOnCell(events, cursor);
    if (gainIndex < 0) return null;
    const gain = events[gainIndex];
    if (gain.to !== faction) return null;
    const p = classifyCombatCapture(gain, battleById.get(gain.battle_id));
    if (p.kind === 'operation_owned') return { turn: gain.turn, operation_ids: p.operation_ids };
    if (p.kind !== 'operationless_or_unattributed') return null;
    const loss = retakenLoss(events, gainIndex);
    if (!loss) return null;
    cursor = loss.index;
  }
}

module.exports = { classifyCombatCapture, classifyCaptureWithRetake, RETAKE_WINDOW_TURNS };
