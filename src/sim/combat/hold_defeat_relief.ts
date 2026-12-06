/**
 * HOLD-DEFEAT-RELIEF, Variant B, relief (calib2 oct1995, rulings §274.4(b), §279). Opt-in flag
 * HOLD_DEFEAT_RELIEF (bot_constants.ts, default off); the caller tests the flag, so with it off this
 * module is never entered.
 *
 * For each live outside-queue hold in planning, per axis, a beaten participant (hold_defeat_rule.ts):
 * - if another participant of the axis, not beaten, stands on the axis staging cell and is not
 *   moving, the beaten brigade leaves the operation (participating, assigned, main/support), and
 *   the operation's initial_strength drops by its personnel. Never the last participant;
 * - else, if the axis has no other unbeaten participant, one relief brigade joins the axis: same
 *   corps and faction, an eligible active brigade with at least MIN_ATTACK_PERSONNEL, in no live
 *   operation, not on loan, not disrupted, with no movement order or transit, not held by a dated
 *   prestage, standing on a cell that still holds at least one other eligible brigade of its
 *   faction, not moving or ordered away, after it leaves (Variant B', rulings §281; Variant B's
 *   "not on a contact cell" found no candidate: the 1st Krajina Corps had no rear brigade), and
 *   reachable from the staging cell through friendly cells within MAX_RELIEF_HOPS. Nearest first,
 *   then personnel desc, then id (strictCompare). The bot AI marches a participant to its staging
 *   cell, as for a late admission;
 * - else (a relief is on its way) nothing.
 * No new state: "relief en route" is an axis with another unbeaten participant. One rule for every
 * faction and corps; no names, no turn windows.
 *
 * READS: corps_command, formations, movement orders/state, political control, the pre-combat
 * adjacency. WRITES: only participating_brigades, axes[].assigned_brigades / main_brigade /
 * support_brigades and initial_strength of hold operations. Deterministic: corps, operations, axes
 * and brigades in strictCompare order; BFS over sorted neighbours.
 */
import type { FormationId, FormationState, GameState } from '../../state/game_state.js';
import { strictCompare } from '../../state/validateGameState.js';
import { getPoliticalControllerOSID } from '../../state/settlement_control.js';
import { isEligibleOperationFormation, MIN_ATTACK_PERSONNEL } from '../../state/formation_constants.js';
import { isFriendlyFaction } from '../early_war/alliance_update.js';
import { getFormationCorpsId } from './corps_sector_partition.js';
import {
    findOutsideQueueHoldDef,
    getDatedPrestageHeldBrigadeIds,
    isBeatenOnOutsideQueueHold,
} from './pre_planned_operations.js';

/** Hop cap of the relief search (the front distribution's redistribution distance). */
export const MAX_RELIEF_HOPS = 20;

export interface HoldReliefRecord {
    turn: number;
    corps: string;
    operation: string;
    axis_id: string;
    action: 'relief_attached' | 'beaten_released';
    brigade: FormationId;
    /** relief_attached: the beaten brigade; beaten_released: the brigade now holding. */
    other: FormationId;
    /** relief_attached: where the relief came from; beaten_released: the staging cell. */
    from_osid: string;
    hops?: number;
    /** relief_attached: the brigades of its faction left on the donor cell (strictCompare order). */
    left_on_donor_cell?: FormationId[];
}

function isMoving(state: GameState, brigadeId: FormationId): boolean {
    return state.military.brigade_movement_orders?.[brigadeId] != null
        || state.military.brigade_movement_state?.[brigadeId] != null;
}

function friendlyHops(
    state: GameState,
    faction: string,
    from: string,
    adjacency: ReadonlyMap<string, readonly string[]>,
): Map<string, number> {
    const dist = new Map<string, number>([[from, 0]]);
    let frontier = [from];
    for (let depth = 1; depth <= MAX_RELIEF_HOPS && frontier.length > 0; depth++) {
        const next: string[] = [];
        for (const osid of frontier) {
            for (const n of [...(adjacency.get(osid) ?? [])].sort(strictCompare)) {
                if (dist.has(n)) continue;
                if (!isFriendlyFaction(getPoliticalControllerOSID(state, n), faction, state)) continue;
                dist.set(n, depth);
                next.push(n);
            }
        }
        frontier = next.sort(strictCompare);
    }
    return dist;
}

/**
 * Variant B' (rulings §281): the other eligible brigades of `faction` on `osid` that stay there this
 * turn (no movement order or transit), excluding `leaving`. strictCompare order.
 */
export function brigadesStayingOnCell(
    state: GameState,
    faction: string,
    osid: string,
    leaving: FormationId,
): FormationId[] {
    const formations = state.military.formations ?? {};
    const staying: FormationId[] = [];
    for (const id of Object.keys(formations).sort(strictCompare)) {
        if (id === leaving) continue;
        const f = formations[id]!;
        if (f.faction !== faction || f.location_osid !== osid) continue;
        if (!isEligibleOperationFormation(f)) continue;
        if (isMoving(state, id)) continue;
        staying.push(id);
    }
    return staying;
}

/** Run the relief pass. Returns what it did, in order (for reports and tests). */
export function relieveBeatenHoldBrigades(
    state: GameState,
    adjacency: ReadonlyMap<string, readonly string[]> | undefined,
): HoldReliefRecord[] {
    const records: HoldReliefRecord[] = [];
    const commands = state.military.corps_command ?? {};
    const formations = state.military.formations ?? {};
    const turn = state.meta?.turn ?? 0;

    for (const corpsId of Object.keys(commands).sort(strictCompare)) {
        const operations = [...(commands[corpsId]?.active_operations ?? [])]
            .sort((a, b) => strictCompare(a.name, b.name) || a.started_turn - b.started_turn);
        for (const op of operations) {
            if (op.phase !== 'planning' || !op.is_pre_planned) continue;
            const def = findOutsideQueueHoldDef(corpsId, op.name);
            if (!def) continue;
            for (const axis of [...(op.axes ?? [])].sort((a, b) => strictCompare(a.axis_id, b.axis_id))) {
                const axisDef = def.axes.find((candidate) => candidate.axis_id === axis.axis_id);
                const staging = axisDef?.staging_osid ?? def.staging_osid;
                if (!staging) continue;
                for (const beatenId of [...axis.assigned_brigades].sort(strictCompare)) {
                    const beaten = formations[beatenId];
                    if (!beaten || !isBeatenOnOutsideQueueHold(state, def, beaten)) continue;
                    const unbeatenOthers = axis.assigned_brigades
                        .filter((id) => id !== beatenId)
                        .filter((id) => {
                            const f = formations[id];
                            return f != null && !isBeatenOnOutsideQueueHold(state, def, f);
                        })
                        .sort(strictCompare);
                    const holding = unbeatenOthers.find((id) => (
                        formations[id]?.location_osid === staging && !isMoving(state, id)
                    ));
                    if (holding && op.participating_brigades.length > 1) {
                        releaseFromOperation(op, axis, beatenId, beaten);
                        records.push({
                            turn, corps: corpsId, operation: op.name, axis_id: axis.axis_id,
                            action: 'beaten_released', brigade: beatenId, other: holding, from_osid: staging,
                        });
                        continue;
                    }
                    if (unbeatenOthers.length > 0) continue; // relief on its way
                    if (!adjacency) continue;
                    const relief = pickRelief(state, def, corpsId, beaten, staging, adjacency);
                    if (!relief) continue;
                    const reliefFormation = formations[relief.id]!;
                    const strengthBefore = op.initial_strength
                        ?? op.participating_brigades.reduce((sum, id) => sum + (formations[id]?.personnel ?? 0), 0);
                    op.participating_brigades.push(relief.id);
                    op.participating_brigades.sort(strictCompare);
                    axis.assigned_brigades.push(relief.id);
                    axis.assigned_brigades.sort(strictCompare);
                    axis.support_brigades = axis.assigned_brigades
                        .filter((id) => id !== axis.main_brigade)
                        .sort(strictCompare);
                    op.initial_strength = strengthBefore + (reliefFormation.personnel ?? 0);
                    records.push({
                        turn, corps: corpsId, operation: op.name, axis_id: axis.axis_id,
                        action: 'relief_attached', brigade: relief.id, other: beatenId,
                        from_osid: reliefFormation.location_osid ?? '', hops: relief.hops,
                        left_on_donor_cell: brigadesStayingOnCell(
                            state, reliefFormation.faction, reliefFormation.location_osid ?? '', relief.id,
                        ),
                    });
                }
            }
        }
    }
    return records;
}

function releaseFromOperation(
    op: { participating_brigades: FormationId[]; initial_strength?: number },
    axis: { assigned_brigades: FormationId[]; main_brigade?: FormationId; support_brigades?: FormationId[] },
    brigadeId: FormationId,
    formation: FormationState,
): void {
    op.participating_brigades = op.participating_brigades.filter((id) => id !== brigadeId);
    axis.assigned_brigades = axis.assigned_brigades.filter((id) => id !== brigadeId);
    if (axis.main_brigade === brigadeId) axis.main_brigade = axis.assigned_brigades[0];
    axis.support_brigades = axis.assigned_brigades
        .filter((id) => id !== axis.main_brigade)
        .sort(strictCompare);
    if (op.initial_strength != null) {
        op.initial_strength = Math.max(0, op.initial_strength - (formation.personnel ?? 0));
    }
}

function pickRelief(
    state: GameState,
    def: Parameters<typeof isBeatenOnOutsideQueueHold>[1],
    corpsId: string,
    beaten: FormationState,
    staging: string,
    adjacency: ReadonlyMap<string, readonly string[]>,
): { id: FormationId; hops: number } | null {
    const formations = state.military.formations ?? {};
    const faction = beaten.faction;
    const committed = new Set<FormationId>();
    for (const cmd of Object.values(state.military.corps_command ?? {})) {
        for (const op of cmd?.active_operations ?? []) {
            for (const id of op.participating_brigades ?? []) committed.add(id);
        }
    }
    const prestageHeld = getDatedPrestageHeldBrigadeIds(state);
    const hops = friendlyHops(state, faction, staging, adjacency);
    const candidates: Array<{ id: FormationId; hops: number; personnel: number }> = [];
    for (const id of Object.keys(formations).sort(strictCompare)) {
        const f = formations[id]!;
        if (f.faction !== faction) continue;
        if (getFormationCorpsId(f) !== corpsId) continue;
        if (!isEligibleOperationFormation(f)) continue;
        if ((f.personnel ?? 0) < MIN_ATTACK_PERSONNEL) continue;
        if (committed.has(id) || prestageHeld.has(id)) continue;
        if (f.elite_loan_state?.on_loan) continue;
        if ((f.disrupted_turns ?? 0) > 0) continue;
        if (isMoving(state, id)) continue;
        if (isBeatenOnOutsideQueueHold(state, def, f)) continue;
        const at = f.location_osid;
        if (!at || at === staging) continue;
        const d = hops.get(at);
        if (d == null) continue;
        if (brigadesStayingOnCell(state, faction, at, id).length === 0) continue;
        candidates.push({ id, hops: d, personnel: f.personnel ?? 0 });
    }
    candidates.sort((a, b) => a.hops - b.hops || b.personnel - a.personnel || strictCompare(a.id, b.id));
    return candidates[0] ? { id: candidates[0].id, hops: candidates[0].hops } : null;
}
