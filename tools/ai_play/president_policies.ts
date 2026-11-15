/**
 * Three test Presidents for the Authority economy (Fable consult 1 appendix C, revised; ratified
 * in L7 #670, proposal §5D). Used by `desktop_calibration_compare.ts --president <kind>`.
 *
 *   hands_off : answers nothing that costs Authority and initiates nothing.
 *   engaged   : every gesture as soon as it is off cooldown and affordable (front visit, address to
 *               the nation, decoration, strategic posture review); a Request-op every 8th week;
 *               Insist on every army clash; backs every corps proposal he is asked.
 *   meddler   : as engaged, with a Request-op every 4th week.
 *
 * Every act goes through the desktop's own contracts and helpers, in the order the desktop runs
 * them (availability, Authority debit, staged order or queued decision, fire bookkeeping), so the
 * measurement reflects what a player at the desk would pay. When he cannot afford everything in a
 * week, gestures go first. Each refusal is recorded with its kind.
 *
 * Request-op target: the President is meant to cross the army's plan so clashes can fire, so he
 * prefers a corps the current campaign plan holds on economy or containment; otherwise the corps
 * with the most enemy contact. The objective is that corps' first buildable enemy settlement on its
 * front (checked with the same `queryDirectiveObjection` the desktop uses before staging).
 */

import { createRequire } from 'node:module';
import type { FactionId, GameState } from '../../src/state/game_state.js';
import { strictCompare } from '../../src/state/validateGameState.js';
import { raiseArmyClash } from '../../src/sim/combat/army_clashes.js';
import { queryDirectiveObjection } from '../../src/desktop/desktop_sim.js';

const requireCjs = createRequire(import.meta.url);
/* eslint-disable @typescript-eslint/no-explicit-any */
const frontVisit = requireCjs('../../src/desktop/front_visit_contract.cjs');
const addressNation = requireCjs('../../src/desktop/address_nation_contract.cjs');
const decorateUnit = requireCjs('../../src/desktop/decorate_unit_contract.cjs');
const postureReview = requireCjs('../../src/desktop/strategic_posture_review_contract.cjs');
const opDirective = requireCjs('../../src/desktop/op_directive_staging.cjs');
const ipcContract = requireCjs('../../src/desktop/autonomy_ipc_contract.cjs');
const clashIpc = requireCjs('../../src/desktop/army_clash_ipc.cjs');

export type PresidentKind = 'hands_off' | 'engaged' | 'meddler';

export interface PresidentTurnLog {
    gestures: string[];
    requests: string[];
    clashes: string[];
    backed: string[];
    /** Acts he wanted but could not take, each `<kind>:<reason>`. */
    refusals: string[];
}

export function emptyPresidentTurnLog(): PresidentTurnLog {
    return { gestures: [], requests: [], clashes: [], backed: [], refusals: [] };
}

function current(state: GameState): number {
    return state.military.command_authority?.current ?? Infinity;
}

function debit(state: GameState, cost: number): boolean {
    return ipcContract.debitCommandAuthority(state, cost).ok;
}

function recordFire(state: GameState, eventId: string): void {
    const military = state.military as Record<string, any>;
    military.event_fire_counts ??= {};
    military.event_fire_counts[eventId] = (military.event_fire_counts[eventId] ?? 0) + 1;
    military.event_last_fired_turn ??= {};
    military.event_last_fired_turn[eventId] = state.meta.turn;
}

/** Front visit, address, decoration: availability, debit, queue the decision, record the fire. */
function queuedGesture(
    state: GameState,
    faction: FactionId,
    kind: string,
    eventId: string | null,
    def: any,
    available: (s: GameState, f: FactionId, d: any) => any,
    build: (s: GameState, f: FactionId, d: any, a: any) => any,
    cost: number,
    log: PresidentTurnLog,
): void {
    if (!eventId || !def) return;
    const availability = available(state, faction, def);
    if (!availability.available) return; // on cooldown, cut off, pending: he does not want it now
    if (current(state) < cost) { log.refusals.push(`${kind}:insufficient_ca`); return; }
    const decision = build(state, faction, def, availability);
    if (!decision) return;
    debit(state, cost);
    (state.military.pending_event_decisions ??= []).push(decision);
    recordFire(state, eventId);
    log.gestures.push(kind);
}

function applyGestures(state: GameState, faction: FactionId, defs: Map<string, any>, log: PresidentTurnLog): void {
    const visitId = frontVisit.frontVisitEventIdForFaction(faction);
    queuedGesture(state, faction, 'front_visit', visitId, defs.get(visitId), frontVisit.computeFrontVisitAvailability,
        frontVisit.buildFrontVisitPendingDecision, ipcContract.FRONT_VISIT_COST, log);
    const addressId = addressNation.addressNationEventIdForFaction(faction);
    queuedGesture(state, faction, 'address_nation', addressId, defs.get(addressId), addressNation.computeAddressNationAvailability,
        addressNation.buildAddressNationPendingDecision, ipcContract.ADDRESS_NATION_COST, log);
    const decorateId = decorateUnit.decorateUnitEventIdForFaction(faction);
    queuedGesture(state, faction, 'decorate_unit', decorateId, defs.get(decorateId), decorateUnit.computeDecorateUnitAvailability,
        decorateUnit.buildDecorateUnitPendingDecision, ipcContract.DECORATE_UNIT_COST, log);

    const reviewId = postureReview.strategicPostureReviewEventIdForFaction(faction);
    const reviewDef = defs.get(reviewId);
    if (reviewId && reviewDef) {
        const availability = postureReview.computeStrategicPostureReviewAvailability(state, faction, reviewDef);
        if (availability.available) {
            const result = postureReview.initiateStrategicPostureReviewOnState(state, faction, reviewDef, ipcContract.STRATEGIC_POSTURE_REVIEW_COST);
            if (result.ok) log.gestures.push('posture_review');
            else log.refusals.push(`posture_review:${result.reason ?? result.error ?? 'refused'}`);
        }
    }
}

/** The corps he orders forward: one the plan holds back if any (crosses the plan), else the busiest front. */
function requestCandidates(state: GameState, faction: FactionId): Array<{ corpsId: string; targets: string[] }> {
    const enemyByCorps = new Map<string, Set<string>>();
    for (const sector of Object.values(state.military.corps_front_sectors ?? {}) as any[]) {
        if (!sector?.corps_id || sector.faction !== faction) continue;
        const set = enemyByCorps.get(sector.corps_id) ?? new Set<string>();
        for (const sub of sector.sub_segments ?? []) for (const osid of sub.enemy_osids ?? []) set.add(osid);
        enemyByCorps.set(sector.corps_id, set);
    }
    const plan = state.military.campaign_plans?.[faction];
    const heldBack = new Set((plan && plan.valid_until_turn >= state.meta.turn ? plan.front_priorities : [])
        .filter((fp) => fp.role === 'economy' || fp.role === 'contain').map((fp) => fp.corps_id));
    return [...enemyByCorps.entries()]
        .filter(([, targets]) => targets.size > 0)
        .sort((a, b) => Number(heldBack.has(b[0])) - Number(heldBack.has(a[0])) || b[1].size - a[1].size || strictCompare(a[0], b[0]))
        .map(([corpsId, targets]) => ({ corpsId, targets: [...targets].sort(strictCompare) }));
}

async function applyRequestOp(state: GameState, faction: FactionId, baseDir: string, log: PresidentTurnLog): Promise<void> {
    if (current(state) < opDirective.REQUEST_OP_COST) { log.refusals.push('request_op:insufficient_ca'); return; }
    for (const candidate of requestCandidates(state, faction).slice(0, 3)) {
        if (state.military.corps_command?.[candidate.corpsId]?.pending_op_directive) continue;
        for (const targetOsid of candidate.targets.slice(0, 5)) {
            const objection = await queryDirectiveObjection(state, { corpsId: candidate.corpsId, targetOsid }, baseDir);
            if (objection && typeof objection.rejectionReason === 'string') continue;
            const forced = objection ? objection.recommendedAction !== 'launch' : false;
            const staged = opDirective.stageOpDirective(state, { corpsId: candidate.corpsId, targetOsid, ...(forced ? { forced_over_objection: true } : {}) }, {});
            if (!staged.ok) { log.refusals.push(`request_op:${staged.error}`); return; }
            log.requests.push(`${candidate.corpsId}->${targetOsid}`);
            const pending = state.military.corps_command?.[candidate.corpsId]?.pending_op_directive as any;
            const raised = raiseArmyClash(state, faction, {
                act: 'request_op', corpsId: candidate.corpsId, orderRef: targetOsid,
                stagedCost: pending?.ca_cost ?? opDirective.REQUEST_OP_COST, corpsObjection: pending?.forced_over_objection === true,
            });
            if (raised.outcome === 'raised') {
                const answer = clashIpc.recordArmyClashAnswer(state, { clashId: raised.clashId, answer: 'insist' });
                if (answer.ok) log.clashes.push(`insist:${raised.clashId}`);
                else log.refusals.push(`insist:${answer.error}`);
            } else if (raised.outcome !== 'none') {
                log.clashes.push(`${raised.outcome}:${raised.receiptId}`);
            }
            return;
        }
    }
    log.refusals.push('request_op:no_buildable_target');
}

/** Back every corps operation he is asked to back, mirroring the desktop accept-proposal handler. */
function backProposals(state: GameState, faction: FactionId, log: PresidentTurnLog): void {
    const reviews = [...(state.meta.pending_proposal_reviews ?? [])]
        .filter((r) => r.faction === faction && typeof r.proposed_action === 'string' && r.proposed_action.startsWith('APPROVE_OP:'))
        .filter((r) => r.accepted == null && r.resolved_turn == null)
        .sort((a, b) => strictCompare(a.id, b.id));
    for (const review of reviews) {
        if (!debit(state, ipcContract.proposalBackingCost(review.proposed_action))) { log.refusals.push('back:insufficient_ca'); continue; }
        review.accepted = true;
        review.resolved_turn = state.meta.turn;
        const [, corpsId, planId] = review.proposed_action.split(':');
        const corps = state.military.corps_command?.[corpsId!] as Record<string, unknown> | undefined;
        if (corps) corps.player_op_response = { plan_id: planId, approved: true, turn: state.meta.turn };
        log.backed.push(review.id);
    }
}

/**
 * One week of the President's own acts, run before the week's decisions are answered (so the
 * gesture decisions he queues are answered the same week, as at the desk). `turnIndex` counts from
 * 0 at the first week played.
 */
export async function applyPresidentPolicy(
    state: GameState,
    faction: FactionId,
    kind: PresidentKind,
    turnIndex: number,
    eventDefs: Map<string, any>,
    baseDir: string,
    log: PresidentTurnLog,
): Promise<void> {
    if (kind === 'hands_off') return;
    applyGestures(state, faction, eventDefs, log);
    const every = kind === 'meddler' ? 4 : 8;
    if (turnIndex % every === every - 1) await applyRequestOp(state, faction, baseDir, log);
    backProposals(state, faction, log);
}
