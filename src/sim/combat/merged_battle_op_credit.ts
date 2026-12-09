/**
 * Merged-battle operation credit (§466, §205.4 fault-fix flag). DEFAULT ON since §470
 * (verified ON h e94608b19d4a39f3 / i 64f89ca6bfc3e6c3: no checkpoint cell moved, health PASS).
 *
 * attack_resolution_osid.ts resolves every attacker ordered onto one target as ONE battle,
 * across corps, ops and factions. Its combat-feedback counters (battles_this_turn,
 * total_battles, objective_battles_this_turn) go to the op of the strictCompare-first attacker
 * only. A second op in the same battle gets no credit: a probe in that position never reaches
 * probe_contact and lingers in execution until the 5-turn zero-attack backstop (the §463
 * Tomislavgrad probe, the battle-counter twin of OP-CAS-LEAD).
 *
 * Flag ON: every OTHER distinct contributing op in execution is credited once per battle, the
 * same way the lead op is: +1 battles_this_turn / total_battles on the op, and on the axis that
 * holds that op's own lead attacker in this battle (+1 objective_battles_this_turn when the
 * target is that axis' current objective; without such an axis, the op-level objective check).
 * The lead op's credit is untouched, so a single-op battle is identical in both modes.
 * Territory, capture receipts and casualty crediting stay with the lead op (out of scope).
 *
 * Env `AWWV_MERGED_BATTLE_OP_CREDIT`: DEFAULT ON (§470). '0' / 'false' / 'off' / 'no' turns it
 * off (diagnostics: the pre-§470 lead-only credit); anything else, or unset, leaves it ON. Deterministic: env + override only; ops iterate in strictCompare order.
 */
import { strictCompare } from '../../state/validateGameState.js';
import type { CorpsOperation, FormationId } from '../../state/game_state.js';

let _mergedBattleOpCreditOverride: boolean | null = null;

export function isMergedBattleOpCreditEnabled(): boolean {
    if (_mergedBattleOpCreditOverride !== null) return _mergedBattleOpCreditOverride;
    const raw = process.env.AWWV_MERGED_BATTLE_OP_CREDIT;
    if (raw === undefined) return true;
    const v = raw.trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setMergedBattleOpCreditOverride(value: boolean | null): void {
    _mergedBattleOpCreditOverride = value;
}

export interface MergedBattleOpMatch {
    corps_id: string;
    op: CorpsOperation;
}

/**
 * Credit every non-lead execution op in a merged battle. `attackerIds` must be the battle's
 * attackers; `leadOperationId` is the lead op's id (`corps:name:tN`) when the lead op is in
 * execution (it is credited by the caller), else undefined. Returns the credited op ids,
 * strictCompare-sorted.
 */
export function creditMergedBattleNonLeadOps(
    attackerIds: readonly string[],
    matches: ReadonlyMap<string, MergedBattleOpMatch | null | undefined>,
    leadOperationId: string | undefined,
    targetOsid: string,
): string[] {
    const leadAttackerByOp = new Map<string, { op: CorpsOperation; attackerId: string }>();
    for (const attackerId of [...attackerIds].sort(strictCompare)) {
        const match = matches.get(attackerId);
        if (!match || match.op.phase !== 'execution') continue;
        const opId = `${match.corps_id}:${match.op.name}:t${match.op.started_turn}`;
        if (opId === leadOperationId || leadAttackerByOp.has(opId)) continue;
        leadAttackerByOp.set(opId, { op: match.op, attackerId });
    }
    const credited = [...leadAttackerByOp.keys()].sort(strictCompare);
    for (const opId of credited) {
        const { op, attackerId } = leadAttackerByOp.get(opId)!;
        op.battles_this_turn = (op.battles_this_turn ?? 0) + 1;
        op.total_battles = (op.total_battles ?? 0) + 1;
        const axis = op.axes?.find((a) => a.assigned_brigades.includes(attackerId as FormationId));
        if (axis) {
            axis.battles_this_turn = (axis.battles_this_turn ?? 0) + 1;
            axis.total_battles = (axis.total_battles ?? 0) + 1;
            if (axis.objectives[axis.current_objective_index ?? 0] === targetOsid) {
                axis.objective_battles_this_turn = (axis.objective_battles_this_turn ?? 0) + 1;
            }
        } else if (op.objectives?.[op.current_objective_index ?? 0] === targetOsid) {
            op.objective_battles_this_turn = (op.objective_battles_this_turn ?? 0) + 1;
        }
    }
    return credited;
}
