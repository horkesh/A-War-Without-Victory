/**
 * commander_loop.ts — The main corps commander decision loop.
 *
 * Wires: briefing -> ASSESS -> ALLOCATE -> PLAN -> DECIDE -> EMIT
 * Implements ICorpsCommander for the bot AI.
 *
 * Deterministic: sorted iteration via strictCompare, no Math.random(), no Date.now().
 */

import type { EdgeRecord } from '../../../map/settlements.js';
import type {
    FactionId,
    FormationId,
    GameState,
    SectorStance,
    SettlementId,
} from '../../../state/game_state.js';
import type { OperationalToCanonicalReverseMap } from '../../../data/operational_data.js';
import type { SupplyStateByOsidReport } from '../../../state/supply_state_derivation.js';
import type { OsidEthnicComposition } from '../ethnic_defense.js';
import type { FactionGraphAnalysis } from '../osid_graph_analysis.js';
import type { SpatialContext } from '../../spatial_context.js';
import type { CorpsSubordinatesByCorps } from '../bot_corps_helpers.js';
import type {
    CommanderBriefing,
    CommanderOutput,
    CommanderState,
    ICorpsCommander,
} from './commander_state.js';

import { buildBriefing, type EnemyEquipmentSummaryContext } from './briefing.js';
import { assessSituation } from './assess.js';
import { allocateBrigades } from './allocate.js';
import { managePlan } from './plan.js';
import { makeDecisions } from './decide.js';
import { emitCommanderOutput } from './emit.js';
import { assembleBeliefState } from './belief.js';
import type { CorpsOperation } from '../../../state/game_state.js';
import { botOrdersPerfTime } from '../_perf_profile_bot_orders.js';
import { assignOperationCommander } from '../officer_system.js';
import { selectLivePlayerFaction } from '../../player_override.js';
import { clearCorpsHoldsForPresidentialOperation } from '../stance_matters.js';
import { isCorpsBoundByOct1995Ceasefire, isOffensiveOperationType } from '../oct1995_ceasefire.js';
import { getCrossCorpsAuthoredHeldBrigadeIds } from '../pre_planned_operations.js';
import { getFreedHoldBrigadeIds } from '../hold_frees_commander.js';

/**
 * A3 (flag A, §270): the brigades on this corps' live freed holds join the held set, so they never
 * enter the surplus pool. With the flag off, or no freed hold live, the held set is returned as is.
 */
function withFreedHoldBrigades(
    held: ReadonlySet<FormationId> | undefined,
    activeOperations: readonly CorpsOperation[],
): ReadonlySet<FormationId> | undefined {
    const freed = getFreedHoldBrigadeIds(activeOperations);
    if (freed.size === 0) return held;
    for (const brigadeId of held ?? []) freed.add(brigadeId);
    return freed;
}

function operationsConflict(
    left: Pick<CorpsOperation, 'name' | 'sector_id' | 'objectives' | 'participating_brigades'>,
    right: Pick<CorpsOperation, 'name' | 'sector_id' | 'objectives' | 'participating_brigades'>,
): boolean {
    if (left.name === right.name) return true;
    if (left.sector_id && right.sector_id && left.sector_id === right.sector_id) return true;
    const leftObjectives = new Set(left.objectives ?? []);
    if ((right.objectives ?? []).some((objective) => leftObjectives.has(objective))) return true;
    const leftBrigades = new Set(left.participating_brigades ?? []);
    return (right.participating_brigades ?? []).some((brigadeId) => leftBrigades.has(brigadeId));
}

/**
 * ═══════════════════════════════════════════════════════════════
 * OWNERSHIP: Canonical
 * DOMAIN:    Corps commander decision cycle
 * ═══════════════════════════════════════════════════════════════
 *
 * DECIDES:   Sector stance, brigade allocation, operation planning, directive emission
 * WRITES:    directive (sector_stance, sector_assignment), active_operations
 * READS:     briefing (world state summary), previous commander state
 * MUST NOT:  write location_osid directly; write brigade_movement_orders except for
 *             prepositioning orders (main_effort surplus brigades unreachable from front —
 *             a bounded T1 exception; all other brigade_movement_orders flow through T2)
 *
 * UPSTREAM:  buildBriefing (world state), GameState (military/supply/ops)
 * DOWNSTREAM: allocate.ts → emit.ts → bot_brigade_ai_osid.ts
 *
 * TRUTH INVARIANTS:
 * - Single strategic intent authority: all brigade positioning flows from this loop
 * - Brigades NEVER attack independently; all attacks flow through CorpsOperation
 * - Determinism: sorted iteration via strictCompare, no Math.random(), no Date.now()
 *
 * MOVEMENT TIER: T1 — Strategic Intent Owner (see MOVEMENT_AUTHORITY.md)
 * ═══════════════════════════════════════════════════════════════
 */

// ═══════════════════════════════════════════════════════════════════════════
// BotCorpsCommander — deterministic bot implementation of ICorpsCommander
// ═══════════════════════════════════════════════════════════════════════════

/**
 * BotCorpsCommander — deterministic bot implementation of ICorpsCommander.
 * Each corps gets one instance per turn.
 */
export class BotCorpsCommander implements ICorpsCommander {
    decide(briefing: CommanderBriefing, previousState: CommanderState | null): CommanderOutput {
        // 1. ASSESS — zones, threats, force eval
        const { zones, forces, threats } = botOrdersPerfTime(
            'commander.runCommanderForCorps.decide.assessSituation',
            () => assessSituation(briefing),
        );

        // 2. ALLOCATE — garrison first, surplus for ops. A brigade another corps' operation
        //    or authored plan owns is not this corps' to use (CROSS-CORPS-ROSTER, rulings §240).
        const allocation = botOrdersPerfTime(
            'commander.runCommanderForCorps.decide.allocateBrigades',
            () => allocateBrigades(
                zones,
                forces,
                briefing.officer_personality,
                withFreedHoldBrigades(
                    briefing.state_ref ? getCrossCorpsAuthoredHeldBrigadeIds(briefing.state_ref) : undefined,
                    briefing.active_operations,
                ),
            ),
        );

        // 3. PLAN — multi-turn intentions
        const planDecision = botOrdersPerfTime(
            'commander.runCommanderForCorps.decide.managePlan',
            () => managePlan(
                briefing,
                allocation.zones,
                forces,
                allocation.surplus_pool,
                previousState?.current_plan ?? null,
                briefing.turn,
            ),
        );

        // 3.5 ASSEMBLE BELIEFS — perception layer
        const previousBeliefs = previousState?.belief_state ?? null;
        const beliefState = botOrdersPerfTime(
            'commander.runCommanderForCorps.decide.assembleBeliefState',
            () => assembleBeliefState(
                briefing, allocation.zones, forces, previousBeliefs, briefing.turn,
            ),
        );

        // 4. DECIDE — reactive intel adjustments, now with beliefs
        const decisions = botOrdersPerfTime(
            'commander.runCommanderForCorps.decide.makeDecisions',
            () => makeDecisions(
                briefing,
                allocation.zones,
                threats,
                allocation.surplus_pool,
                planDecision.plan,
                previousState,
                beliefState,
            ),
        );

        // 5. EMIT — produce CorpsDirective + operations
        return botOrdersPerfTime(
            'commander.runCommanderForCorps.decide.emitCommanderOutput',
            () => emitCommanderOutput(
                briefing,
                allocation.zones,
                forces,
                allocation,
                planDecision,
                decisions,
                threats,
                beliefState,
            ),
        );
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// runCommanderForCorps — per-corps PERCEIVE→DECIDE→EXECUTE commander loop
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Run the commander loop for a single corps.
 * Called once per corps (PERCEIVE→DECIDE→EXECUTE) inside generateAllCorpsOrders.
 */
export function runCommanderForCorps(
    state: GameState,
    corpsId: FormationId,
    faction: FactionId,
    spatial: SpatialContext,
    edges: EdgeRecord[],
    reverseMap: OperationalToCanonicalReverseMap | null,
    graphAnalysis: FactionGraphAnalysis | null,
    supplyByOsid: SupplyStateByOsidReport | null,
    ethnicMap: OsidEthnicComposition | null,
    corpsSubordinatesByCorps?: CorpsSubordinatesByCorps,
    enemyEquipmentSummaryContext?: EnemyEquipmentSummaryContext,
    osidPopulationMap?: import('../../../data/operational_data.js').OsidPopulationMap,
    terrainData?: import('../../../map/terrain_scalars.js').TerrainScalarsData | null,
): CommanderOutput {
    return botOrdersPerfTime('commander.runCommanderForCorps.total', () => {
        const briefing = botOrdersPerfTime(
            'commander.runCommanderForCorps.buildBriefing',
            () => buildBriefing(
                state, corpsId, faction, spatial, edges,
                reverseMap, graphAnalysis, supplyByOsid, ethnicMap,
                corpsSubordinatesByCorps,
                enemyEquipmentSummaryContext,
                osidPopulationMap,
                terrainData,
            ),
        );
        const previousState: CommanderState | null =
            state.military.corps_command?.[corpsId]?.commander_state ?? null;
        const commander = new BotCorpsCommander();
        return botOrdersPerfTime(
            'commander.runCommanderForCorps.commanderDecide',
            () => commander.decide(briefing, previousState),
        );
    });
}

// ═══════════════════════════════════════════════════════════════════════════
// applyCommanderOutput — write output back to GameState
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Apply commander output to game state.
 * Writes CorpsDirective, operations, sector stances back to GameState.
 * Writes CorpsDirective, operations, and sector stances back to GameState.
 */
export function applyCommanderOutput(
    state: GameState,
    corpsId: FormationId,
    output: CommanderOutput,
    /** The corps' faction as the caller knows it. Corps that exist only in `corps_command`
     *  (no formation entry) still resolve, so a player corps' staged answer is always read. */
    corpsFactionHint?: FactionId,
): void {
    const corps = state.military.corps_command?.[corpsId];
    if (!corps) return;

    // 1. Set directive
    corps.directive = output.directive;

    // 2. Mark this corps as AI-decided (so old formula bot skips it)
    corps.ai_decided = true;

    // 3. Apply sector stances. This is the only deterministic bot writer of OG stance (SE2,
    // 2026-11-14); the opt-in AI-commander override (ai_commander/corps_commander_ai.ts) also writes it.
    // A player-set OG stance is never overridden. Posture model option 2 gives the president
    // no direct OG stance order, so no live path sets 'player' today: this keeps the rule
    // true if one is added.
    const sectorLookup = state.military.corps_front_sectors;
    if (sectorLookup) {
        for (const stanceUpdate of output.sector_stances) {
            const sector = sectorLookup[stanceUpdate.sector_id];
            if (sector && sector.stance_source !== 'player') {
                sector.sector_stance = stanceUpdate.stance as SectorStance;
                sector.stance_source = 'bot';
            }
        }
    }

    // 4. Player override on a staff op plan (player-override model, owner 2026-11-25; lane C s8
    //    ruling Q1/Q4; Engine Invariants §14.10a-b). The staff plan launches on the turn headless
    //    launches it, at every autonomy level: silence stages nothing and the plan runs as the
    //    bot's. Only an explicit answer the President staged for THIS plan (player_op_response)
    //    overrides it: a refusal abandons the plan before launch; a backing (accept, force-launch)
    //    launches it as their act, tags a force-launch, and clears their own presidential hold on the
    //    corps (§14.10c). An op that launched by silence never clears a hold. An approved plan
    //    whose emission comes out empty is cleared as headless clears it (residue A retired).
    const corpsFaction = corpsFactionHint ?? state.military.formations?.[corpsId]?.faction;
    const livePlayerCorps = corpsFaction != null && corpsFaction === selectLivePlayerFaction(state);
    const updatedPlan = output.updated_state.current_plan;
    const playerOpResp = corps.player_op_response;
    const activatedOperations: Array<typeof corps.active_operations[number]> = [];
    let operationsAdmitted = false;
    // The exact same active operation satisfies a retried write; a conflicting
    // operation with a different identity leaves the approval pending.
    // October 1995 general ceasefire (council fix 3): no offensive is admitted from the commander
    // loop, including the no-plan probe / local-occupation fallback, which reads no stance.
    const ceasefireClosesOffensives = isCorpsBoundByOct1995Ceasefire(state, corpsId);
    const admitCommanderOperations = (): void => {
        operationsAdmitted = true;
        for (const op of output.operations) {
            const candidate = op as typeof corps.active_operations[number];
            if (ceasefireClosesOffensives && isOffensiveOperationType(candidate.type)) continue;
            const existing = corps.active_operations.find(active => operationsConflict(active, candidate));
            if (!existing) {
                corps.active_operations.push(candidate);
                if (!candidate.commander_officer_id) {
                    const hostFaction = state.military.formations?.[corpsId]?.faction;
                    if (hostFaction === 'RS' || hostFaction === 'RBiH' || hostFaction === 'HRHB') {
                        assignOperationCommander(state, candidate, corpsId, hostFaction);
                    }
                }
                activatedOperations.push(candidate);
                if (op.type === 'probe') {
                    corps.consecutive_probes = (corps.consecutive_probes ?? 0) + 1;
                } else if (op.type === 'sector_attack') {
                    corps.consecutive_probes = 0;
                }
            } else if (existing.name === candidate.name) {
                activatedOperations.push(existing);
            }
        }
    };
    if (
        livePlayerCorps
        && updatedPlan
        && updatedPlan.status === 'executing'
        && playerOpResp !== undefined
        && playerOpResp.plan_id === updatedPlan.plan_id
    ) {
        if (playerOpResp.approved === false) {
            // Explicit refusal: abandon the plan, emit no new operations from it this turn.
            corps.commander_state = { ...output.updated_state, current_plan: null };
            corps.status_reason = 'plan abandoned: the President refused the staff op plan';
            corps.player_op_response = undefined;
            return;
        }
        admitCommanderOperations();
        // Mark the emitted operation(s) as force-launched ONLY for a proactive/override
        // force-launch (Direct Intervention), signalled by player_op_response.force_launched. An
        // ordinary backing (accept-proposal) also stages approved === true but is NOT a
        // force-launch and must not be tagged (downstream command-strain/history treats
        // was_force_launched as Direct Intervention).
        if (playerOpResp.force_launched === true) {
            for (const operation of activatedOperations) {
                operation.force_launch = true;
                operation.was_force_launched = true;
            }
        }
        // The President's own backing supersedes their stance hold on this corps (§14.10c, ruling
        // Q5), as their authored op and op directive do. Inert without a hold.
        if (activatedOperations.length > 0) {
            clearCorpsHoldsForPresidentialOperation(state, corpsId, state.meta?.turn ?? 0);
        }
        corps.player_op_response = undefined;
        // Headless/bot runs never stage player_op_response, so they never reach this branch:
        // baseline stays byte-identical. No clock / RNG used.
    }
    if (!operationsAdmitted) admitCommanderOperations();
    // 5. Persist commander state for next turn's continuity.
    corps.commander_state = output.updated_state;

    // 6. Persist commander reinforcement pressure so Army HQ can consume it next turn.
    corps.commander_reinforcement_requests = output.reinforcement_requests.map(request => ({
        zone_id: request.zone_id,
        brigades_needed: request.brigades_needed,
        priority: request.priority,
    }));

    // 7. Apply prepositioning orders — move unreachable main_effort toward front.
    if (output.prepositioning_orders.length > 0) {
        if (!state.military.brigade_movement_orders) {
            state.military.brigade_movement_orders = {};
        }
        for (const order of output.prepositioning_orders) {
            // Commander prepositioning overrides distribution orders for main_effort surplus.
            // Scope is already limited to unreachable main_effort by buildPrepositioningOrders.
            state.military.brigade_movement_orders[order.brigade_id] = {
                destination_sids: [order.destination_osid as SettlementId],
                stance: 'column',
            } as { destination_sids: SettlementId[] };
        }
    }
}
