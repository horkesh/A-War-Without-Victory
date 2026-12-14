import {loadSettlementEthnicityData} from '../data/settlement_ethnicity.js';
import {computeOsidEthnicComposition} from '../sim/combat/bot_brigade_supply_ethnic.js';
import {buildSlopeByOsid} from '../sim/combat/attack_retreat_displacement.js';
import {computeSupplyReachabilityOsid} from '../state/supply_reachability_osid.js';
import { OPERATION_OPPORTUNITY_CATALOG } from '../sim/combat/operation_opportunities.js';
/**
 * Desktop (Electron main) sim API: load scenario/state, advance turn.
 * Used by electron-main.cjs via a CJS bundle. No browser/DOM deps; Node fs/path OK.
 */

import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { computeOsidPopulation, loadOperationalCentroids, loadOperationalData, loadOperationalEdges } from '../data/operational_data.js';
import { buildAdjacencyMap } from '../map/adjacency_map.js';
import { loadSettlementGraph } from '../map/settlements.js';
import { loadTerrainScalars } from '../map/terrain_scalars_node.js';
import type { LoadedSettlementGraph } from '../map/settlements_parse.js';
import { loadMunicipalityHqSettlement, loadOobBrigades } from '../scenario/oob_loader.js';
import { canonicalizeStartupState, createStateFromScenario } from '../scenario/scenario_runner.js';
import { loadStartupSnapshotState } from '../scenario/startup_snapshot.js';
import { loadSharedTurnInputs } from '../scenario/turn_inputs.js';
import { BotManager } from '../sim/bot/bot_manager.js';
import { computeFrontEdges } from '../map/front_edges.js';
import { buildSettlementsByMun } from '../sim/early_war/control_strain.js';
import { buildOsidToMunFromReverseMap, buildSidToMunFromSettlements } from '../scenario/oob_early_war_entry.js';
import { shortestPathThroughFriendly } from '../sim/combat/brigade_movement.js';
import { isSrkStranglePostureEnabled } from '../sim/combat/contain_posture_gate.js';
import { buildAdjacencyFromEdges, isSettlementSetContiguous } from '../sim/combat/war_adjacency.js';
import { estimateAttackCost, type AttackEstimate } from '../sim/combat/combat_estimate.js';
import { setForestOsidSet, setUrbanOsidSet } from '../sim/combat/combat_math.js';
import { loadForestOsidSet, loadUrbanOsidSet } from '../sim/combat/combat_terrain_sets_node.js';
import { computeFrontWidthMetrics } from '../sim/combat/front_width_metrics.js';
import { computeSectorCombatRatings } from '../sim/combat/sector_combat_rating.js';
import { refreshActiveOffensivesAgainstCorps } from '../sim/combat/active_offensives_count.js';
import { refreshHomeDistanceCacheOnState } from '../sim/combat/home_distance.js';
import { applyRecruitment, evaluateRecruitmentEligibility, initializeRecruitmentResources, recruitBrigade } from '../sim/recruitment_engine.js';
import { setPlayerRecruitmentHold } from '../sim/recruitment_turn.js';
import { buildRecruitmentContext } from '../sim/recruitment_context.js';
import { assertTurnSuccess, runTurn, type TurnInput } from '../sim/turn_pipeline.js';
import { loadEventDefinitionsFromDir } from '../sim/events/event_loader.js';
import { applyEventEffects } from '../sim/events/apply_effects.js';
import { resolveEventDecision } from '../sim/events/resolve_decision.js';
import {
    preFiresOpeningDecisionAtBirth,
    resolvePlayerEventDecisionWithOpeningPolicy,
} from '../sim/events/opening_policy_transition.js';
import { initializeNegotiationState } from '../sim/negotiation/initialize_negotiation_state.js';
import { settlePendingPeacePlanFromRecord } from '../sim/negotiation/peace_plans.js';
import { deferUnauthorizedHistoricalOperationsForPlayer } from '../sim/combat/historical_operation_authorization.js';
import {
    applyDefinitionDimensionShifts,
    applyDefinitionFlags,
} from '../sim/events/evaluate_events.js';
import { writeOwedRecordsAtTermination } from '../sim/endgame/owed_termination_records.js';
import { resolveDaytonWithRecord, resolveDaytonNegotiation as resolveDaytonNegotiationInEngine } from '../sim/negotiation/dayton_negotiation.js';
import type { DaytonAgreementRecord, DaytonProposal, DaytonResult } from '../state/negotiation_types.js';
import { tableDaytonRound, type TableDaytonRoundResult } from '../sim/negotiation/dayton_rounds.js';
import { evaluateBotResponse as evaluateBotResponseInEngine } from '../sim/negotiation/bot_negotiation.js';
import { parseDaytonProposal } from './dayton_proposal.js';
import type { EventDefinition, EventEffect, PendingEventDecision } from '../sim/events/event_types.js';
import {
    queryMovementPath as computeMovementPathQuery,
    queryMovementRange as computeMovementRangeQuery,
    type MovementPathQuery,
    type MovementRangeQuery,
} from '../sim/combat/brigade_movement_query.js';
import { computeSupplyReachability, type SupplyReachabilityReport } from '../state/supply_reachability.js';
import {
    deriveCorridors,
    deriveSupplyState,
    deriveCorridorsOsid,
    deriveSupplyStateByOsid,
    type CorridorDerivationReport,
    type SupplyStateDerivationReport
} from '../state/supply_state_derivation.js';
import type { GameState } from '../state/game_state.js';
import type { EquipmentClass } from '../state/recruitment_types.js';
import { isValidEquipmentClass } from '../state/recruitment_types.js';
import { deserializeState, serializeRuntimeState, serializeState } from '../state/serialize.js';
import { strictCompare } from '../state/validateGameState.js';
import { asArray, asRecord } from '../state/schema_validators.js';
import { getEffectiveOpsecSectors } from '../sim/combat/opsec_from_ops.js';
import type { Osid } from '../sim/combat/osid_adjacency.js';
import {
    canEliteLoanReachCorpsTerritory,
    deployEliteLoan,
    holdReserveAtMainStaff,
    isEliteAvailableForLoan,
    recallEliteLoan,
    retaskEliteLoan,
} from '../sim/combat/army_reserve_system.js';
import { ELITE_DEPLOY_COST } from '../ui/map/utils/commandAuthority.js';
import {
    isPlayerParamilitaryRequestGateHolding,
    resolvePlayerParamilitaryDecisions,
} from '../sim/combat/paramilitary_sweep.js';

// Electron main consumes simulation code through this built bundle. Direct
// source-relative imports from electron-main.cjs do not exist in packaged output.
export { overrideInterpretation } from '../sim/combat/order_interpretation.js';
export { dismissEventNotification } from '../sim/events/dismiss_notifications.js';
export { resolvePeacePlan } from '../sim/negotiation/peace_plans.js';
export { submitPlayerCounterOffer } from '../sim/negotiation/counter_offer_generator.js';
export { declineDaytonNegotiation } from '../sim/negotiation/dayton_negotiation.js';
export { parseDaytonProposal } from './dayton_proposal.js';
// Command loop L7: army clashes are raised and swept only from desktop IPC (never the war pipeline).
export { raiseArmyClash, sweepLapsedArmyClashes } from '../sim/combat/army_clashes.js';
// Engine Invariants §14.10c: a Level-1 stance answer writes the 4-turn corps hold (desktop IPC only).
export { recordLevel1StanceAnswerHold } from '../sim/combat/stance_matters.js';
// A9 P1 (ruling D9): the RBiH president's refusal of the negotiated evacuations for one pocket (desktop IPC only).
// The hook writes nothing for bots, staff or headless runs, so silence = allow.
export { recordNegotiatedEvacuationRefusal } from '../state/displacement.js';

/** Table a draft for the next Dayton round (DC A2): every other delegation answers; the round is recorded. */
export function tableDesktopDaytonRound(state: GameState, payload: unknown): TableDaytonRoundResult {
    const proposal = parseDaytonProposal(payload, state);
    return tableDaytonRound(state, proposal, evaluateBotResponseInEngine);
}

/**
 * Sign Dayton from the desktop. The bundled sim cannot resolve the source-relative
 * events directory, so the "Dayton signed" record is fired from the base-directory
 * catalog (`loadDesktopEventDefinitions`); without a base dir the engine falls back to
 * the source-tree loader.
 */
export function resolveDaytonNegotiation(
    state: GameState,
    proposal: DaytonProposal,
    baseDir?: string,
): DaytonResult {
    return resolveDaytonNegotiationInEngine(
        state,
        proposal,
        baseDir ? loadDesktopEventDefinitions(baseDir) : undefined,
    );
}

/** Resolve a new desktop offer and snapshot its terms and map for the caller. */
export function resolveDesktopDaytonAgreement(
    state: GameState,
    proposal: DaytonProposal,
    baseDir: string,
): { result: DaytonResult; agreement: DaytonAgreementRecord } {
    if (state.military.negotiation?.dayton_result) throw new Error('Dayton already resolved');
    // One owner for a recorded signature (terms, map, treaty against the draft, signing beat).
    return resolveDaytonWithRecord(state, proposal, loadDesktopEventDefinitions(baseDir));
}

export { evaluateBotResponse } from '../sim/negotiation/bot_negotiation.js';
export { createAiClient } from '../sim/ai_commander/ai_client.js';
export { getAdvisorRecommendation } from '../sim/ai_commander/player_advisor.js';
export { holdReserveAtMainStaff };

// Event definitions are static per build. Load + validate once per events dir and
// reuse across turns — the scenario runner likewise loads them once before its loop.
// Without this, the desktop turn ran evaluateEvents with no registry, so registry-driven
// decision events (rs_strategic_goals, war_199x, consequence chains) never fired.
let _eventDefinitionsCache: { dir: string; defs: EventDefinition[] } | null = null;
function loadDesktopEventDefinitions(baseDir: string): EventDefinition[] {
    const dir = join(baseDir, 'data/scenarios/events');
    if (_eventDefinitionsCache && _eventDefinitionsCache.dir === dir) {
        return _eventDefinitionsCache.defs;
    }
    // Start week 0: load the full April-1992 campaign event set. Each event still fires
    // only at its own trigger.turn_min inside evaluateEvents, not at load time.
    const defs = loadEventDefinitionsFromDir(0, dir);
    _eventDefinitionsCache = { dir, defs };
    return defs;
}

function settlementGraphOptions(baseDir: string): { settlementsPath: string; edgesPath: string } {
    return {
        settlementsPath: join(baseDir, 'data/source/settlements_initial_master.json'),
        edgesPath: join(baseDir, 'data/derived/settlement_edges.json'),
    };
}

function operationalSettlementGraphOptions(baseDir: string): { settlementsPath: string; edgesPath: string } {
    return {
        settlementsPath: join(baseDir, 'data/derived/operational/operational_settlements.geojson'),
        edgesPath: join(baseDir, 'data/derived/operational/operational_contact_graph.json'),
    };
}

function terrainScalarsPath(baseDir: string): string {
    return join(baseDir, 'data/derived/terrain/settlements_terrain_scalars.json');
}

export interface DesktopSimAdvanceResult {
    state: GameState;
    error?: string;
    game_over?: boolean;
    outcome?: string;
    report?: {
        phase: string;
        turn: number;
        details?: unknown;
    };
}

/** Scenario file used for "New Game" (April 1992 definitive war start, hybrid_1992). */
export const NEW_GAME_SCENARIO_RELATIVE = 'data/scenarios/apr1992_definitive_188w.json';
export type DesktopScenarioKey = 'apr_1992';
const DEFAULT_DESKTOP_SCENARIO_KEY: DesktopScenarioKey = 'apr_1992';
const SCENARIO_KEY_TO_PATH: Record<DesktopScenarioKey, string> = {
    apr_1992: NEW_GAME_SCENARIO_RELATIVE,
};
const OPENING_FOUNDATIONAL_EVENT_BY_FACTION: Record<'RBiH' | 'RS' | 'HRHB', string> = {
    RBiH: 'rbih_state_identity',
    RS: 'rs_strategic_goals',
    HRHB: 'hrhb_political_goal',
};

/** April 1992 game start: initial recruitment capital and equipment for desktop recruitment UI (from apr1992_definitive_188w). */
const NEW_GAME_RECRUITMENT_CAPITAL: Record<string, number> = { HRHB: 300, RBiH: 400, RS: 600 };
const NEW_GAME_EQUIPMENT_POINTS: Record<string, number> = { HRHB: 350, RBiH: 100, RS: 800 };

export interface StartNewCampaignOptions {
    /**
     * Return the untouched calibration startup state — no player faction, no
     * autonomy level, no decision mode, headless auto-control left ON, historical
     * operations left live, and no opening foundational decision queued.
     *
     * This is the parity baseline for `tools/ai_play/parity_probe.ts`, not a way
     * to play. Nothing can be decided in this mode because there is no player.
     */
    observerParity?: boolean;
}

export interface DesktopRuntimeFeatureFlags {
    srkStranglePostureActive: boolean;
}

export function getRuntimeFeatureFlags(): DesktopRuntimeFeatureFlags {
    return {
        srkStranglePostureActive: isSrkStranglePostureEnabled(),
    };
}

function collectEventDefinitionEffects(def: EventDefinition): EventEffect[] {
    return [def.effect, ...(def.effects ?? [])];
}

function getOpeningDecisionTitle(def: EventDefinition): string {
    if (def.title) return def.title;
    if (def.narrative) return def.narrative;
    const narrativeEffects = collectEventDefinitionEffects(def)
        .filter((effect) => effect.kind === 'narrative')
        .map((effect) => effect.text);
    return narrativeEffects.length > 0 ? narrativeEffects.join(' ') : def.id;
}

function recordOpeningEventFiring(state: GameState, eventId: string, turn: number): void {
    if (!state.military.fired_event_ids.includes(eventId)) {
        state.military.fired_event_ids.push(eventId);
    }
    state.military.event_fire_counts[eventId] = (state.military.event_fire_counts[eventId] ?? 0) + 1;
    state.military.event_last_fired_turn[eventId] = turn;
    state.military.event_readiness[eventId] = 0;
}

function buildOpeningPendingDecision(
    def: EventDefinition,
    playerFaction: 'RBiH' | 'RS' | 'HRHB',
    turn: number,
): PendingEventDecision {
    const responseOptions = def.response_options ?? [];
    return {
        event_id: def.id,
        event_title: getOpeningDecisionTitle(def),
        ...(def.narrative ? { narrative: def.narrative } : {}),
        ...(def.category ? { category: def.category } : {}),
        ...(def.situation ? { situation: def.situation } : {}),
        ...(def.staff_assessment ? { staff_assessment: def.staff_assessment } : {}),
        ...(def.trigger_evidence && def.trigger_evidence.length > 0
            ? { trigger_evidence: [...def.trigger_evidence] }
            : {}),
        ...(def.historical_source ? { historical_source: def.historical_source } : {}),
        ...(def.source_note ? { source_note: def.source_note } : {}),
        ...(def.source ? { source: def.source } : {}),
        turn_fired: turn,
        response_options: responseOptions,
        faction: playerFaction,
        requires_player_response: def.requires_player_response,
        ...(def.historical_default_response_id
            ? { historical_default_response_id: def.historical_default_response_id }
            : {}),
        ...(def.staff_recommended_response_id
            ? { staff_recommended_response_id: def.staff_recommended_response_id }
            : {}),
        ...(def.notifications_to_other_factions
            ? { notifications_to_other_factions: def.notifications_to_other_factions }
            : {}),
    };
}

function queueOpeningFoundationalDecision(
    state: GameState,
    eventDefinitions: EventDefinition[],
    playerFaction: 'RBiH' | 'RS' | 'HRHB',
): void {
    const eventId = OPENING_FOUNDATIONAL_EVENT_BY_FACTION[playerFaction];
    if ((state.military.pending_event_decisions ?? []).some((decision) => decision.event_id === eventId)) {
        return;
    }
    if (state.military.fired_event_ids.includes(eventId)) {
        return;
    }

    const def = eventDefinitions.find((entry) => entry.id === eventId);
    if (!def) {
        throw new Error(`Missing opening foundational event definition: ${eventId}`);
    }
    if (def.responding_faction !== playerFaction) {
        throw new Error(`Opening foundational event ${eventId} is authored for ${def.responding_faction ?? 'unknown'}, not ${playerFaction}`);
    }
    if (!def.response_options || def.response_options.length === 0) {
        throw new Error(`Opening foundational event ${eventId} has no response options`);
    }
    if (def.requires_player_response !== true) {
        throw new Error(`Opening foundational event ${eventId} must require player response`);
    }

    const turn = state.meta?.turn ?? 0;
    state.military.pending_event_decisions ??= [];
    // Bot-equivalent timing (§6 design T1): no opening card is fired at birth. Its card is still
    // queued here, so the player answers it at the start; the answer is filed and applied when
    // evaluate-events fires the event in its window, on the bot's turn (RS t1, RBiH t3, HRHB t4;
    // preFiresOpeningDecisionAtBirth, answer_ahead_of_firing.ts). The fire-at-birth path below is
    // what builds before T took for the RBiH and RS cards; it is no longer reached. Saves those builds
    // wrote keep their fired card and its old timing.
    if (!preFiresOpeningDecisionAtBirth(def, turn)) {
        state.military.pending_event_decisions.push(buildOpeningPendingDecision(def, playerFaction, turn));
        return;
    }
    applyEventEffects(state, collectEventDefinitionEffects(def));
    applyDefinitionDimensionShifts(state, def.dimension_shifts);
    applyDefinitionFlags(state, def.sets_flags);
    recordOpeningEventFiring(state, eventId, turn);

    state.military.pending_event_decisions.push(buildOpeningPendingDecision(def, playerFaction, turn));
}

/** Load a scenario file and return initial GameState. */
export async function loadScenarioFromPath(
    scenarioPath: string,
    baseDir: string
): Promise<{ state: GameState }> {
    const state = await createStateFromScenario(scenarioPath, baseDir);
    return { state };
}

/**
 * Start a new campaign: load April 1992 scenario, set player_faction, inject recruitment_state for desktop UI.
 * Deterministic: faction order and resource keys sorted.
 */
export async function startNewCampaign(
    baseDir: string,
    playerFaction: 'RBiH' | 'RS' | 'HRHB',
    scenarioKey: DesktopScenarioKey = DEFAULT_DESKTOP_SCENARIO_KEY,
    decisionMode: 'emergent' | 'historical' = 'emergent',
    options: StartNewCampaignOptions = {},
): Promise<{ state: GameState }> {
    const observerParity = options.observerParity === true;
    const key = scenarioKey in SCENARIO_KEY_TO_PATH ? scenarioKey : DEFAULT_DESKTOP_SCENARIO_KEY;
    const scenarioPath = join(baseDir, SCENARIO_KEY_TO_PATH[key]);
    const state = key === 'apr_1992'
        ? await loadStartupSnapshotState(baseDir, key)
        : await createStateFromScenario(scenarioPath, baseDir);

    const factionIds = (state.factions ?? []).map((f) => f.id).sort();
    if (factionIds.length === 0) {
        return { state };
    }

    if (key === 'apr_1992' && !state.military.recruitment_state) {
        state.military.recruitment_state = initializeRecruitmentResources(
            factionIds,
            NEW_GAME_RECRUITMENT_CAPITAL,
            NEW_GAME_EQUIPMENT_POINTS,
            undefined,
            undefined,
            1
        );
    }

    // OBSERVER PARITY (owner, 2026-08-31: *"a harness for playing that will be able
    // to produce the exact same results as the calibration runs. Only THEN can we
    // play with ahistorical results."*). Every mutation below this point is what
    // makes a PLAYER campaign a player campaign — and each one is a measured
    // divergence from the calibration line. `tools/ai_play/parity_probe.ts` reports
    // them at t0 as: meta.{player_faction, headless_scenario_auto_control,
    // decision_mode, autonomy_level, pending_proposal_reviews} and
    // military.{corps_command, fired_event_ids, event_fire_counts,
    // event_last_fired_turn, event_readiness, pending_event_decisions}.
    //
    // In observer-parity mode we skip all of them, so the returned state is the
    // untouched `buildScenarioStartupState` output — i.e. exactly what the
    // calibration runner starts from. This is the baseline that makes an
    // ahistorical playthrough's divergence attributable to CHOICES rather than
    // plumbing. It is NOT a play mode: there is no player faction, so nothing can
    // be decided. Live campaigns take the normal path below.
    if (observerParity) {
        return { state: canonicalizeStartupState(state).state };
    }

    if (state.meta) {
        state.meta.player_faction = playerFaction;
        state.meta.headless_scenario_auto_control = false;
        // Live play explicitly records the selected response policy. Legacy
        // unset states migrate to historical, but new campaigns do not rely on
        // that migration side effect.
        state.meta.decision_mode = decisionMode;
        // ALL THREE SIDES SIMULATED (owner, 2026-08-31). Since the player-override
        // model (owner 2026-11-25, Engine Invariants §14.10a-b) the staff runs the
        // player's faction at every autonomy level, so a hands-off game at any level
        // plays the headless war; the level only decides what is put to the
        // president. The historical reason for Level 2 (Level 0 dropped the player
        // from the staff pipeline and Level 1 held their plans at 'ready') is retired;
        // the shipped default stays Level 2 (Political) until the owner changes it.
        state.meta.autonomy_level = 2;
    }
    deferUnauthorizedHistoricalOperationsForPlayer(state);
    const canonicalState = canonicalizeStartupState(state).state;
    canonicalState.political.control_events = [];
    if (key === 'apr_1992') {
        initializeNegotiationState(canonicalState);
        queueOpeningFoundationalDecision(canonicalState, loadDesktopEventDefinitions(baseDir), playerFaction);
    }
    return { state: canonicalizeStartupState(canonicalState).state };
}

/** Load a saved state file (final_save.json or any GameState JSON). */
export function primeCombatTerrain(baseDir: string): void {
    setUrbanOsidSet(loadUrbanOsidSet(baseDir));
    setForestOsidSet(loadForestOsidSet(baseDir));
}

export async function loadStateFromPath(statePath: string, baseDir: string): Promise<{ state: GameState }> {
    const content = await readFile(statePath, 'utf8');
    const state = deserializeState(content);
    primeCombatTerrain(baseDir);
    // FRESH-COUNT (rulings §75): the transient multi-axis count is not saved; derive it before
    // the ratings read it (`computeDefenderPower`). The next turn derives it again per step.
    refreshActiveOffensivesAgainstCorps(state);
    // HOME-DISTANCE-FRESH (ruling §100): the transient home-distance cache is not saved either, and
    // the ratings read it (`computeDefenderPower`). Derive it from the same full OSID adjacency the
    // war phase uses, so a loaded save shows the ratings the uninterrupted game had. A root without
    // operational edges (tests, broken installs) leaves it absent, as before.
    const adjacency = await getCachedOsidAdjacency(baseDir).catch(() => null);
    if (adjacency) refreshHomeDistanceCacheOnState(state, adjacency);
    computeSectorCombatRatings(state, null);
    return { state };
}

/**
 * Advance one war-phase turn via the war pipeline (`runTurn`).
 * Returns new state; does not mutate the argument.
 */
export interface DesktopAdvanceTurnOptions {
    /**
     * PAUSE BEFORE COMBAT: forwarded to `runTurn` as `TurnInput.onPlayerDecisionsPending`.
     * Called with the pipeline's working state right after `evaluate-events` when that step
     * queued player decisions this turn; resolve them in place with
     * `resolveDesktopEventDecisionInPlace` (or `resolveEventDecision`) and the rest of the
     * turn (movement, combat, ...) runs on the answered state. Unset ⇒ unchanged behaviour.
     * PAUSE-ANSWER-ORDER (rulings §69): the callback answers on a copy; each answer lands on
     * the working state at its card's slot through `resolvePausedDecision`.
     */
    onPlayerDecisionsPending?: TurnInput['onPlayerDecisionsPending'];
    /**
     * Forwarded as `TurnInput.resolvePausedDecision`: the resolver the callback answers with
     * (`resolveDesktopEventDecisionInPlace` on the desktop). Unset ⇒ `resolveEventDecision`.
     */
    resolvePausedDecision?: TurnInput['resolvePausedDecision'];
}

export async function advanceTurn(
    state: GameState,
    baseDir: string,
    options: DesktopAdvanceTurnOptions = {},
): Promise<DesktopSimAdvanceResult> {
    const phase = state.meta?.phase ?? 'war';
    const seed = state.meta?.seed ?? 'desktop-seed';

    primeCombatTerrain(baseDir);

    const [graph, operationalSettlementGraph, operationalData, operationalCentroids] = await Promise.all([
        loadSettlementGraph(settlementGraphOptions(baseDir)),
        loadSettlementGraph(operationalSettlementGraphOptions(baseDir)),
        loadOperationalData(baseDir),
        loadOperationalCentroids(baseDir),
    ]);

    // PARITY WITH THE CALIBRATION PATH (2026-08-31). `scenario_runner` feeds these
    // seven census/OOB-derived inputs to `runTurn`; this function fed none of them,
    // so the shipped campaign and every `tools/ai_play` playthrough ran the war on a
    // different input set from the line the project calibrates against. Most
    // consequential: without `municipalityPopulation1991`, `formation_spawn.ts`
    // skips its minimum-eligible-population gate outright, so brigades spawned in
    // municipalities the calibration path suppresses. Single owner in
    // `scenario/turn_inputs.ts` so the two paths cannot drift apart again.
    const sharedTurnInputs = await loadSharedTurnInputs(baseDir, graph.settlements.keys());

    const graphForBrowser = graph as LoadedSettlementGraph;

    try {
        if (phase === 'war') {
            // SMART-BOT PASS (2026-08-31). `scenario_runner` runs `BotManager.runBots`
            // once per simulated week before `runTurn` whenever the scenario sets
            // `use_smart_bots` (the definitive 188w scenario does). This path ran no
            // smart-bot layer at all, so the shipped campaign fought a different war
            // from the calibrated one regardless of anything else.
            //
            // Constructed per call rather than held across turns: `SimpleGeneralBot`
            // assigns `this` only in its constructor and `makeDecisions` is a pure
            // read of GameState, so a fresh manager each turn is equivalent to a
            // reused one. `difficulty` and `scenarioStartWeek` are omitted because
            // their defaults (`medium`, `0`) are exactly the definitive scenario's
            // values; if a scenario ever needs different ones they must be persisted
            // to `meta`, not defaulted here.
            //
            // `sidToMun` is OSID-keyed, matching `scenario_runner`, which rebuilds it
            // via `buildOsidToMunFromReverseMap` once operational data is present —
            // passing the canonical SID map here would silently mis-key the bots.
            // MUTATION BOUNDARY. `runBots` writes postures and formation assignments straight
            // into the state it is given, and `advanceTurn`'s contract is that it does NOT
            // mutate its argument (see the doc comment above; `turn_result_production_callers`
            // pins it, and caught this). `scenario_runner` can call `runBots(state)` directly
            // because it owns its loop variable; here the state belongs to the caller — Electron
            // holds it and re-serializes it on failure. So the bot pass runs against a canonical
            // clone, and that clone is what `runTurn` advances.
            // structuredClone, NOT a serialize/deserialize round-trip: `serializeState` VALIDATES,
            // so cloning that way turns a deliberately-invalid input into "State failed
            // validation before serialize" and swallows the actionable post-turn invariant error
            // the desktop is supposed to surface (turn_result_production_callers pins that
            // message). structuredClone copies the shape without judging it.
            const turnState = structuredClone(state);
            const botManager = new BotManager({ seed: `${seed}:smart-bots` });
            const canonicalSidToMun = buildSidToMunFromSettlements(graph.settlements);
            const sidToMun = operationalData?.operationalToCanonical
                ? buildOsidToMunFromReverseMap(operationalData.operationalToCanonical, canonicalSidToMun)
                : canonicalSidToMun;
            botManager.runBots(turnState, computeFrontEdges(turnState, graph.edges), {
                edges: graph.edges,
                sidToMun,
                settlementsByMun: buildSettlementsByMun(graph.settlements),
            });

            const result = await runTurn(turnState, {
                dataBaseDir: baseDir,
                seed,
                settlementGraph: graphForBrowser,
                operationalSettlementGraph,
                operationalData: {
                    opData: operationalData,
                    edges: operationalSettlementGraph.edges,
                    centroids: operationalCentroids,
                },
                settlementEdges: graph.edges,
                municipalityPopulation1991: sharedTurnInputs.municipalityPopulation1991,
                settlementPopulationBySid: sharedTurnInputs.settlementPopulationBySid,
                settlementDataRaw: sharedTurnInputs.settlementDataRaw,
                municipalityHqSettlement: sharedTurnInputs.municipalityHqSettlement,
                historicalNameLookup: sharedTurnInputs.historicalNameLookup,
                historicalCorpsLookup: sharedTurnInputs.historicalCorpsLookup,
                historicalOobIdLookup: sharedTurnInputs.historicalOobIdLookup,
                historicalEquipmentClassLookup: sharedTurnInputs.historicalEquipmentClassLookup,
                eventDefinitions: loadDesktopEventDefinitions(baseDir),
                ...(options.onPlayerDecisionsPending
                    ? { onPlayerDecisionsPending: options.onPlayerDecisionsPending }
                    : {}),
                ...(options.resolvePausedDecision
                    ? { resolvePausedDecision: options.resolvePausedDecision }
                    : {}),
            });
            assertTurnSuccess(result);
            const { nextState, report } = result;
            return {
                state: nextState,
                game_over: nextState.meta.game_over === true ? true : undefined,
                outcome: nextState.meta.outcome ?? undefined,
                report: { phase, turn: nextState.meta.turn, details: report }
            };
        }
        return { state, error: `Unknown phase: ${phase}` };
    } catch (err) {
        return { state, error: err instanceof Error ? err.message : String(err) };
    }
}


/** Read-only query: movement range preview for deployed vs column stance. */
export async function queryMovementRangeForBrigade(
    state: GameState,
    brigadeId: string,
    baseDir: string
): Promise<MovementRangeQuery> {
    const graph = await loadSettlementGraph(settlementGraphOptions(baseDir));
    const terrain = await loadTerrainScalars(terrainScalarsPath(baseDir));
    return computeMovementRangeQuery(state, graph.edges, terrain, brigadeId);
}

/** Read-only query: movement path and ETA preview to destination settlement. */
export async function queryMovementPathForBrigade(
    state: GameState,
    brigadeId: string,
    destinationSid: string,
    baseDir: string
): Promise<MovementPathQuery | null> {
    const graph = await loadSettlementGraph(settlementGraphOptions(baseDir));
    const terrain = await loadTerrainScalars(terrainScalarsPath(baseDir));
    return computeMovementPathQuery(state, graph.edges, terrain, brigadeId, destinationSid);
}

/** Read-only query: deterministic pre-attack estimate for brigade->target. */
export async function queryCombatEstimateForBrigade(
    state: GameState,
    brigadeId: string,
    targetSid: string,
    baseDir: string
): Promise<AttackEstimate | null> {
    const formation = state.military.formations?.[brigadeId];
    if (!formation || (formation.kind ?? 'brigade') !== 'brigade') return null;
    const graph = await loadSettlementGraph(settlementGraphOptions(baseDir));
    const terrain = await loadTerrainScalars(terrainScalarsPath(baseDir));
    const settlementToMun = new Map<string, string>();
    for (const [sid, record] of graph.settlements.entries()) {
        settlementToMun.set(sid, record.mun1990_id ?? record.mun_code ?? sid);
    }
    return estimateAttackCost(state, formation, targetSid, graph.edges, terrain, settlementToMun);
}

export interface CorpsSectorQueryEntry {
    corps_id: string;
    faction: string;
    brigade_ids: string[];
    settlement_ids: string[];
    front_width_score: number;
    overextended: boolean;
}

export interface BattleEventQueryEntry {
    turn: number;
    settlement_id: string;
    from: string | null;
    to: string | null;
    mechanism: string;
    mun_id: string | null;
}

/** Result of supply query: reachability plus supply state and corridor summary for UI. */
export interface SupplyPathsQueryResult extends SupplyReachabilityReport {
    supply_state?: SupplyStateDerivationReport;
    corridors?: CorridorDerivationReport;
}

/** Read-only query: supply reachability, state (adequate/strained/critical counts), and corridor summary. */
export async function querySupplyPaths(
    state: GameState,
    baseDir: string
): Promise<SupplyPathsQueryResult> {
    const graph = await loadSettlementGraph(settlementGraphOptions(baseDir));
    const adjacency = buildAdjacencyMap(graph.edges);
    const reachability = computeSupplyReachability(state, adjacency);
    const corridorReport = deriveCorridors(state, adjacency, reachability);
    const supplyStateReport = deriveSupplyState(state, adjacency, reachability, corridorReport);
    return {
        ...reachability,
        supply_state: supplyStateReport,
        corridors: corridorReport
    };
}

/** Read-only query: derived corps sectors from brigade location (AoR or location_osid). */
export function queryCorpsSectors(
    state: GameState
): CorpsSectorQueryEntry[] {
    const formations = state.military.formations ?? {};
    const phase = state.meta?.phase as string | undefined;
    const corpsMap = new Map<string, { faction: string; brigades: Set<string>; settlements: Set<string> }>();

    for (const formationId of Object.keys(formations).sort()) {
        const formation = formations[formationId];
        if (!formation || (formation.kind ?? 'brigade') !== 'brigade' || !formation.corps_id) continue;
        const corpsId = formation.corps_id;
        if (!corpsMap.has(corpsId)) {
            corpsMap.set(corpsId, {
                faction: formation.faction ?? 'null',
                brigades: new Set<string>(),
                settlements: new Set<string>(),
            });
        }
        corpsMap.get(corpsId)!.brigades.add(formationId);
        const loc = (formation as { location_osid?: string }).location_osid;
        if (typeof loc === 'string' && loc) corpsMap.get(corpsId)!.settlements.add(loc);
    }

    const sectors: CorpsSectorQueryEntry[] = [];
    for (const corpsId of [...corpsMap.keys()].sort(strictCompare)) {
        const entry = corpsMap.get(corpsId)!;
        const metrics = computeFrontWidthMetrics(entry.settlements.size, entry.brigades.size);
        sectors.push({
            corps_id: corpsId,
            faction: entry.faction,
            brigade_ids: [...entry.brigades].sort(strictCompare),
            settlement_ids: [...entry.settlements].sort(strictCompare),
            front_width_score: metrics.front_width_score,
            overextended: metrics.overextended,
        });
    }
    return sectors;
}

// BATCH C §3.7: control_events is an optional IPC-bridge slot on
// PoliticalState. Helper accepts the typed `state.political` slot as `unknown` and walks
// down via `asRecord` / `asArray` from the Batch C0 schema_validators
// module. Returns an empty array when the parent or the field is missing
// or not an array — runtime-identical to the prior `Array.isArray(...)
// ? ... : []` ternary because the inner per-item narrowing inside
// queryBattleEvents still drops malformed entries.
function parseOptionalControlEvents(political: unknown): unknown[] {
    const parent = asRecord(political);
    if (parent === null) return [];
    return asArray(parent.control_events) ?? [];
}

/** Read-only query: normalized battle/control events sorted for deterministic replay. */
export function queryBattleEvents(
    state: GameState
): { turn: number; events: BattleEventQueryEntry[] } {
    const turn = state.meta?.turn ?? 0;
    const raw = parseOptionalControlEvents(state.political);
    const events: BattleEventQueryEntry[] = [];
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        if (typeof r.turn !== 'number' || typeof r.settlement_id !== 'string') continue;
        events.push({
            turn: r.turn,
            settlement_id: r.settlement_id,
            from: typeof r.from === 'string' ? r.from : null,
            to: typeof r.to === 'string' ? r.to : null,
            mechanism: typeof r.mechanism === 'string' ? r.mechanism : 'unknown',
            mun_id: typeof r.mun_id === 'string' ? r.mun_id : null,
        });
    }
    events.sort((a, b) => {
        if (a.turn !== b.turn) return a.turn - b.turn;
        const mech = strictCompare(a.mechanism, b.mechanism);
        if (mech !== 0) return mech;
        return strictCompare(a.settlement_id, b.settlement_id);
    });
    return { turn, events };
}

/**
 * Apply a single player recruitment action (desktop only). Mutates state in place.
 * Returns updated state on success so main can serialize and send to renderer.
 */
export async function applyPlayerRecruitment(
    state: GameState,
    baseDir: string,
    brigadeId: string,
    equipmentClass: string
): Promise<{ ok: true; state: GameState } | { ok: false; error: string }> {
    if (!state.military.recruitment_state) {
        return { ok: false, error: 'No recruitment state' };
    }
    const cls = equipmentClass.trim() as EquipmentClass;
    if (!isValidEquipmentClass(cls)) {
        return { ok: false, error: `Invalid equipment class: ${equipmentClass}` };
    }

    const [brigades, municipalityHqSettlement, graph, operationalData] = await Promise.all([
        loadOobBrigades(baseDir),
        loadMunicipalityHqSettlement(baseDir),
        loadSettlementGraph(settlementGraphOptions(baseDir)),
        loadOperationalData(baseDir),
    ]);

    const brigade = brigades.find((b) => b.id === brigadeId);
    if (!brigade) {
        return { ok: false, error: `Brigade not found: ${brigadeId}` };
    }

    const context = buildRecruitmentContext(state, graph.settlements, municipalityHqSettlement, operationalData);
    const playerFaction = state.meta.player_faction;

    const result = recruitBrigade(
        state,
        brigade,
        cls,
        state.military.recruitment_state,
        context.sidToMun,
        context.municipalityHqSettlement,
        context.canonicalToOperational,
        playerFaction,
    );

    if (!result.success) {
        return { ok: false, error: result.reason ?? 'Recruitment failed' };
    }

    applyRecruitment(state, result, state.military.recruitment_state);
    // A raise from the Recruit modal clears that brigade's hold (lane C s6 design sitting).
    setPlayerRecruitmentHold(state, brigadeId, false);
    return { ok: true, state };
}

/**
 * Hold or release one of the player faction's brigades (lane C s6 design sitting, 2026-11-24).
 * At autonomy 1+ the staff raise the player's brigades by the historical default and skip a held
 * one; holding is free, and the cost is going without the brigade. Only the player faction's own,
 * not-yet-raised catalog brigades can be held; releasing is always accepted. Mutates state.
 */
export async function setPlayerRecruitmentHoldForCampaign(
    state: GameState,
    baseDir: string,
    brigadeId: string,
    held: boolean,
): Promise<{ ok: true; state: GameState } | { ok: false; error: string }> {
    const resources = state.military.recruitment_state;
    if (!resources) return { ok: false, error: 'No recruitment state' };
    const playerFaction = state.meta.player_faction;
    if (!playerFaction) return { ok: false, error: 'No player faction' };
    if (held) {
        const brigade = (await loadOobBrigades(baseDir)).find((b) => b.id === brigadeId);
        if (!brigade) return { ok: false, error: `Brigade not found: ${brigadeId}` };
        if (brigade.faction !== playerFaction) return { ok: false, error: 'Only your own brigades can be held' };
        if (resources.recruited_brigade_ids.includes(brigadeId) || state.military.formations?.[brigadeId]) {
            return { ok: false, error: 'Brigade already raised' };
        }
    }
    setPlayerRecruitmentHold(state, brigadeId, held);
    return { ok: true, state };
}

/**
 * Load OOB brigade catalog for recruitment UI. Returns serializable list for renderer.
 */
export async function getRecruitmentCatalog(baseDir: string): Promise<{
    brigades: Array<{
        id: string;
        faction: string;
        name: string;
        home_mun: string;
        manpower_cost: number;
        capital_cost: number;
        default_equipment_class: string;
        available_from: number;
        mandatory: boolean;
    }>
}> {
    const brigades = await loadOobBrigades(baseDir);
    return {
        brigades: brigades.map((b) => ({
            id: b.id,
            faction: b.faction,
            name: b.name,
            home_mun: b.home_mun,
            manpower_cost: b.manpower_cost,
            capital_cost: b.capital_cost,
            default_equipment_class: b.default_equipment_class,
            available_from: b.available_from,
            mandatory: b.mandatory,
        })),
    };
}

/**
 * State-aware catalog used by the desktop player surface. `turn` and `autonomy_level` come
 * from the same state so the renderer's Desk recruitment matter compares like with like.
 * Read-only: eligibility is `evaluateRecruitmentEligibility`, unchanged.
 */
export async function getPlayerRecruitmentCatalog(state: GameState, baseDir: string): Promise<{
    turn: number;
    autonomy_level: number;
    brigades: Array<{
        id: string;
        faction: string;
        name: string;
        home_mun: string;
        manpower_cost: number;
        capital_cost: number;
        default_equipment_class: string;
        available_from: number;
        mandatory: boolean;
        eligible: boolean;
        reason_codes: string[];
        /** The president holds this brigade: the staff will not raise it (lane C s6). */
        held: boolean;
    }>;
}> {
    const [brigades, municipalityHqSettlement, graph, operationalData] = await Promise.all([
        loadOobBrigades(baseDir),
        loadMunicipalityHqSettlement(baseDir),
        loadSettlementGraph(settlementGraphOptions(baseDir)),
        loadOperationalData(baseDir),
    ]);
    const turn = state.meta.turn;
    const autonomy_level = state.meta.autonomy_level ?? 0;
    const resources = state.military.recruitment_state;
    if (!resources) return { turn, autonomy_level, brigades: [] };
    const context = buildRecruitmentContext(state, graph.settlements, municipalityHqSettlement, operationalData);
    const playerFaction = state.meta.player_faction;
    const heldIds = new Set(resources.player_held_brigade_ids ?? []);

    return {
        turn,
        autonomy_level,
        brigades: brigades.map((brigade) => {
            const eligibility = evaluateRecruitmentEligibility(
                state,
                brigade,
                brigade.default_equipment_class,
                resources,
                context.sidToMun,
                context.municipalityHqSettlement,
                context.canonicalToOperational,
                playerFaction,
            );
            return {
                id: brigade.id,
                faction: brigade.faction,
                name: brigade.name,
                home_mun: brigade.home_mun,
                manpower_cost: brigade.manpower_cost,
                capital_cost: brigade.capital_cost,
                default_equipment_class: brigade.default_equipment_class,
                available_from: brigade.available_from,
                mandatory: brigade.mandatory,
                ...eligibility,
                held: heldIds.has(brigade.id),
            };
        }),
    };
}

/**
 * Once play has ended (decision, peace plan or Dayton IPC), no further turn runs, so
 * write the no-choice records play already owes before the terminal state is saved.
 * Idempotent (once-only rows); a no-op while the war continues. Returns ids written.
 */
export function writeOwedTerminationRecords(state: GameState, baseDir: string): string[] {
    return writeOwedRecordsAtTermination(state, loadDesktopEventDefinitions(baseDir))
        .map((fired) => fired.id);
}

export function resolveDesktopEventDecision(
    state: GameState,
    eventId: string,
    responseId: string,
    baseDir: string,
): GameState {
    const eventDefinitions = loadDesktopEventDefinitions(baseDir);
    const resolved = resolvePlayerEventDecisionWithOpeningPolicy(state, eventDefinitions, eventId, responseId);
    // §6 E3a2, Codex #827: an older save's fallback pointer is settled by this routed answer now,
    // not by a second (modal) decision the advance gate would otherwise demand.
    settlePendingPeacePlanFromRecord(resolved, eventDefinitions);
    return resolved;
}

/**
 * The same resolution as `resolveDesktopEventDecision`, written back INTO `state`.
 *
 * The pause-before-combat callback holds the turn pipeline's working state object, which the
 * pipeline keeps using after the callback returns, so a resolution there must mutate that
 * object rather than return a new one. Top-level fields are replaced in their existing key
 * order (fields the resolution removed are deleted; new ones are appended), so the result is
 * the same object holding exactly the resolved state.
 */
export function resolveDesktopEventDecisionInPlace(
    state: GameState,
    eventId: string,
    responseId: string,
    baseDir: string,
): void {
    const resolved = resolveDesktopEventDecision(state, eventId, responseId, baseDir);
    replaceGameStateContents(state, resolved);
}

function replaceGameStateContents(target: GameState, source: GameState): void {
    for (const key of Object.keys(target)) {
        if (Object.prototype.hasOwnProperty.call(source, key)) {
            Reflect.set(target, key, Reflect.get(source, key));
        } else {
            Reflect.deleteProperty(target, key);
        }
    }
    for (const key of Object.keys(source)) {
        if (!Object.prototype.hasOwnProperty.call(target, key)) Reflect.set(target, key, Reflect.get(source, key));
    }
}

/** Re-export for main process (serialize/deserialize state for IPC). */
export {
    deserializeState,
    isPlayerParamilitaryRequestGateHolding,
    resolveEventDecision,
    resolvePlayerParamilitaryDecisions,
    serializeRuntimeState,
    serializeState,
};
// §6 design M (M-a1): the paramilitary review IPC's decision logic (validation, the T3 gate, the standing-order cap).
export { resolveParamilitaryReviewRequests } from './paramilitary_review_ipc.js';
export {
    PLAYER_DECISION_FAMILIES,
    summarizePlayerDecisions,
    countBlockingPlayerDecisions,
    listBlockingPlayerDecisions,
} from '../state/player_decision_manifest.js';

// TIER1-REPLAY-LIVE: browser-safe pure functions — no Node imports.
// Re-exported so electron-main.cjs can call sim.buildReplayFrameSummary /
// sim.buildReplaySaveManifest without an additional bundle entry.
export { buildReplayFrameSummary } from '../sim/replay/replay_frame_summary.js';
export { buildReplaySaveManifest, playerVisibleReplayManifestJson } from '../sim/replay/replay_manifest.js';

function getReserveRequestId(request: {
    request_id?: string;
    turn_requested?: number;
    corps_id?: string;
    reason?: string;
}): string {
    return request.request_id ?? `req:${Number(request.turn_requested ?? 0)}:${String(request.corps_id ?? '')}:${String(request.reason ?? '')}`;
}

// ── Operation Prediction Query ─────────────────────────────────────────

import { buildOsidAdjacency } from '../sim/combat/osid_adjacency.js';
import { buildTerrainCache } from '../sim/combat/combat_predictor.js';
import {
    computeOperationPrediction,
    type OperationPredictionRequest,
    type OperationPredictionResponse,
} from '../sim/combat/operation_prediction.js';
import { planDirectiveOperation } from '../sim/turn_phases/war_phases.js';
import { hasAvailableSlot } from '../sim/combat/corps_operation_helpers.js';

/**
 * Read-only query: predict operation outcomes using the full combat predictor.
 * Loads operational data, builds adjacency + terrain cache, delegates to computeOperationPrediction.
 */
/** Cached operational data for prediction queries (immutable during gameplay). */
const cachedPredictionDataByRoot = new Map<string, Promise<{
    opData: Awaited<ReturnType<typeof loadOperationalData>>;
    edges: Awaited<ReturnType<typeof loadOperationalEdges>>;
}>>();

async function getCachedPredictionData(baseDir: string) {
    const root = resolve(baseDir);
    let entry = cachedPredictionDataByRoot.get(root);
    if (!entry) {
        entry = Promise.all([loadOperationalData(root), loadOperationalEdges(root)])
            .then(([opData, edges]) => ({opData, edges}));
        cachedPredictionDataByRoot.set(root, entry);
        const pending = entry;
        void pending.catch(() => { if (cachedPredictionDataByRoot.get(root) === pending) cachedPredictionDataByRoot.delete(root); });
    }
    return entry;
}

async function getCachedOsidAdjacency(baseDir: string): Promise<Map<Osid, Osid[]>> {
    return buildOsidAdjacency((await getCachedPredictionData(baseDir)).edges);
}

async function loadOperationPredictionInputs(state: GameState, baseDir: string) {
    const {opData, edges} = await getCachedPredictionData(baseDir);
    const terrain = await loadTerrainScalars(terrainScalarsPath(baseDir));
    primeCombatTerrain(baseDir);
    const canonicalSids = new Set([...opData.operationalToCanonical.values()].flat());
    const shared = await loadSharedTurnInputs(baseDir, canonicalSids);
    const osidPopulationMap = shared?.municipalityPopulation1991
        ? computeOsidPopulation(opData.operationalToCanonical, shared.municipalityPopulation1991) : undefined;
    let ethnicComposition: ReturnType<typeof computeOsidEthnicComposition> | undefined;
    try {
        ethnicComposition = computeOsidEthnicComposition(opData.operationalToCanonical,
            await loadSettlementEthnicityData(join(baseDir, 'data/derived/settlement_ethnicity_data.json')));
    } catch { /* Same optional-census fixture fallback as war execution. */ }
    let supplyStateByOsid: ReturnType<typeof deriveSupplyStateByOsid> | undefined;
    if (opData.canonicalToOperational && opData.operationalToCanonical && edges.length > 0) {
        const reach = computeSupplyReachabilityOsid(state, edges, opData.canonicalToOperational, opData.operationalToCanonical);
        const corridors = deriveCorridorsOsid(state, edges, reach);
        supplyStateByOsid = deriveSupplyStateByOsid(state, edges, reach, corridors);
    }
    return {
        adjacency: buildOsidAdjacency(edges), reverseMap: opData.operationalToCanonical,
        terrainCache: buildTerrainCache(opData.operationalToCanonical, terrain),
        slopeByOsid: buildSlopeByOsid(opData.operationalToCanonical, terrain),
        supplyStateByOsid, osidPopulationMap, ethnicComposition,
    };
}

export async function queryOperationPrediction(
    state: GameState,
    request: OperationPredictionRequest,
    baseDir: string
): Promise<OperationPredictionResponse> {
    const inputs = await loadOperationPredictionInputs(state, baseDir);

    return computeOperationPrediction(
        state,
        request,
        inputs.adjacency, inputs.reverseMap, inputs.terrainCache,
        inputs.supplyStateByOsid, inputs.osidPopulationMap, inputs.slopeByOsid, inputs.ethnicComposition,
    );
}

export type { OperationPredictionRequest, OperationPredictionResponse };

/**
 * Result of a force-op pushback OBJECTION query (Presidential Command Model
 * "force-op pushback"). Read-only: a candidate plan + the commander's predicted
 * judgment, computed on a deserialized-fresh state with ZERO mutation.
 *
 * `recommendedAction` is the commander's go/no-go from the predictor
 * ('launch' | 'delay' | 'abort'). The UI shows the disposition-tinted objection card
 * only when it is NOT 'launch'. When the candidate op cannot even be built
 * (no force / unreachable / already owned …) `rejectionReason` carries the plan
 * reason code and the prediction fields are 0 — the directive would no-op, so the UI
 * surfaces the rejection rather than a pushback.
 */
export interface DirectiveObjectionResult {
    /** Candidate plan reason code when the op could NOT be built (else undefined). */
    rejectionReason?: string;
    /** Predicted attacker:defender force ratio (0 when no candidate plan). */
    forceRatio: number;
    /** Predicted attacker casualties (0 when no candidate plan). */
    estimatedCasualties: number;
    /** Commander go/no-go recommendation; defaults to 'abort' when no candidate plan
     *  (an un-buildable directive is the strongest possible objection). */
    recommendedAction: 'launch' | 'delay' | 'abort';
}

/**
 * Read-only OBJECTION query for the REQUEST/force-op pushback card. Runs the SAME
 * auto-selection the consume step (`inject-op-directive`) would run — via the shared
 * pure `planDirectiveOperation` helper — to obtain a candidate plan WITHOUT mutating
 * state, then asks the existing combat predictor for the commander's force ratio,
 * casualty estimate, and go/no-go. The caller (electron-main IPC) deserializes a fresh
 * state, so this never touches the live GameState.
 *
 * Determinism: pure read; no Math.random / Date.now. Mirrors queryOperationPrediction's
 * data-loading and adjacency/terrain caches.
 */
export async function queryDirectiveObjection(
    state: GameState,
    payload: { corpsId: string; targetOsid: string },
    baseDir: string,
): Promise<DirectiveObjectionResult> {
    const {edges} = await getCachedPredictionData(baseDir);
    const adjacency = buildOsidAdjacency(edges);

    const cmd = state.military?.corps_command?.[payload.corpsId];
    if (!cmd) {
        return { rejectionReason: 'corps_not_found', forceRatio: 0, estimatedCasualties: 0, recommendedAction: 'abort' };
    }

    const plan = planDirectiveOperation(state, cmd, payload.corpsId, payload.targetOsid, adjacency as Map<string, string[]>);
    if (!plan.ok) {
        // An un-buildable directive would no-op (op_directive_rejection). Surface the
        // reason; recommend 'abort' (the strongest objection) so the UI does not stage it.
        return { rejectionReason: plan.reason, forceRatio: 0, estimatedCasualties: 0, recommendedAction: 'abort' };
    }

    // Mirror injectOpDirectives' SAME slot gate: a plan can be buildable yet still be
    // rejected at injection when the corps is at its operation-slot limit
    // (hasAvailableSlot). Without this, the predictor would report a launchable plan, the
    // UI would stage + debit command authority, and the directive would then fail with
    // 'no_available_slot' in the next war phase. Surface the rejection here so the
    // pre-commit query and the consume step agree.
    if (!hasAvailableSlot(cmd, plan.corpsBrigadeCount)) {
        return { rejectionReason: 'no_available_slot', forceRatio: 0, estimatedCasualties: 0, recommendedAction: 'abort' };
    }

    const inputs = await loadOperationPredictionInputs(state, baseDir);

    const request: OperationPredictionRequest = {
        corpsId: payload.corpsId,
        axes: plan.axes.map((a) => ({
            axisId: a.axis_id,
            brigadeIds: a.assigned_brigades,
            objectiveOsids: a.objectives,
            stagingOsid: a.staging_osid,
        })),
        tempo: 'standard',
        artilleryPreparation: false,
    };

    const prediction = computeOperationPrediction(
        state,
        request,
        inputs.adjacency, inputs.reverseMap, inputs.terrainCache,
        inputs.supplyStateByOsid, inputs.osidPopulationMap, inputs.slopeByOsid, inputs.ethnicComposition,
    );

    return {
        forceRatio: prediction.overall.forceRatio,
        estimatedCasualties: prediction.overall.totalEstimatedCasualties,
        recommendedAction: prediction.commanderAssessment.recommendation,
    };
}

/** Phase K: Validate settlement-level movement order (1-4 contiguous, same-faction). */
export async function validateBrigadeMovementOrder(
    state: GameState,
    brigadeId: string,
    destinationSids: string[],
    baseDir: string
): Promise<{ valid: boolean; error?: string }> {
    if (!destinationSids.length || destinationSids.length > 4) {
        return { valid: false, error: 'Destination must be 1–4 settlements' };
    }
    const formation = state.military.formations?.[brigadeId];
    if (!formation || (formation.kind ?? 'brigade') !== 'brigade' || !formation.faction) {
        return { valid: false, error: 'Invalid brigade' };
    }
    const factionId = formation.faction;
    const pc = state.political.political_controllers ?? {};
    for (const sid of destinationSids) {
        if (pc[sid] !== factionId) {
            return { valid: false, error: 'All destinations must be controlled by your faction' };
        }
    }
    const graph = await loadSettlementGraph(settlementGraphOptions(baseDir));
    const adj = buildAdjacencyFromEdges(graph.edges);
    const sidSet = new Set(destinationSids);
    const queue = [destinationSids[0]];
    const reached = new Set<string>();
    reached.add(destinationSids[0]);
    let head = 0;
    while (head < queue.length) {
        const s = queue[head++]!;
        const neighbors = adj.get(s);
        if (neighbors) {
            for (const n of neighbors) {
                if (sidSet.has(n) && !reached.has(n)) {
                    reached.add(n);
                    queue.push(n);
                }
            }
        }
    }
    if (reached.size !== destinationSids.length) {
        return { valid: false, error: 'Destination settlements must be contiguous' };
    }

    const startSid = (formation as { location_osid?: string }).location_osid ?? formation.hq_sid ?? null;
    if (!startSid) {
        return { valid: false, error: 'Brigade has no current settlement to path from' };
    }
    const path = shortestPathThroughFriendly(
        state,
        graph.edges,
        startSid,
        destinationSids,
        factionId
    );
    if (!path) {
        return { valid: false, error: 'No friendly-only path to destination settlements' };
    }
    return { valid: true };
}

/** Retired compatibility validator: brigade reposition orders are no longer a live player command. */
export async function validateBrigadeRepositionOrder(
    state: GameState,
    brigadeId: string,
    settlementIds: string[],
    baseDir: string
): Promise<{ valid: boolean; error?: string }> {
    void state;
    void brigadeId;
    void settlementIds;
    void baseDir;
    return {
        valid: false,
        error: 'Brigade reposition orders are retired; use movement or sector assignment instead',
    };

    /*
    if (!settlementIds.length || settlementIds.length > 4) {
        return { valid: false, error: 'Settlements must be 1–4' };
    }
    const formation = state.military.formations?.[brigadeId];
    if (!formation || (formation.kind ?? 'brigade') !== 'brigade' || !formation.faction) {
        return { valid: false, error: 'Invalid brigade' };
    }
    const factionId = formation.faction;
    const pc = state.political.political_controllers ?? {};
    for (const sid of settlementIds) {
        if (pc[sid] !== factionId) {
            return { valid: false, error: 'All settlements must be controlled by your faction' };
        }
    }
    const graph = await loadSettlementGraph(settlementGraphOptions(baseDir));
    const adj = buildAdjacencyFromEdges(graph.edges);
    if (!isSettlementSetContiguous(settlementIds, adj)) {
        return { valid: false, error: 'Settlements must be contiguous' };
    }
    return { valid: true };
    */
}

/** Assign brigade to a corps front sector (permanent player override).
 *  sectorId = null clears the override, returning the brigade to bot assignment. */
export function assignBrigadeToSector(
    state: GameState,
    brigadeId: string,
    sectorId: string | null,
): { ok: true } | { ok: false; error: string } {
    const formation = state.military.formations?.[brigadeId];
    if (!formation || (formation.kind ?? 'brigade') !== 'brigade') {
        return { ok: false, error: 'Invalid brigade formation' };
    }
    if (sectorId !== null) {
        const sectors = state.military.corps_front_sectors ?? {};
        const sector = sectors[sectorId];
        if (!sector) return { ok: false, error: `Unknown sector: ${sectorId}` };
        if (sector.corps_id !== formation.corps_id) {
            return { ok: false, error: `Sector ${sectorId} belongs to ${sector.corps_id}, not brigade corps ${formation.corps_id}` };
        }
    }
    if (!state.military.brigade_sector_override) state.military.brigade_sector_override = {};
    if (sectorId === null) {
        delete state.military.brigade_sector_override[brigadeId];
    } else {
        state.military.brigade_sector_override[brigadeId] = sectorId;
    }
    return { ok: true };
}

/** Player approves a pending reserve request, deploying the suggested (or specified) brigade. */
export async function approveReserveRequest(
    state: GameState,
    requestId: string,
    brigadeId: string,
    decisionReason?: string,
    baseDir?: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
    const f = state.military.formations?.[brigadeId];
    if (!f) return { ok: false, error: `Brigade not found: ${brigadeId}` };
    if (!f.elite_loan_state) return { ok: false, error: `${brigadeId} is not an elite brigade` };
    if (f.elite_loan_state.on_loan) return { ok: false, error: `${brigadeId} is already on loan` };
    if (f.elite_loan_state.permanently_degraded) return { ok: false, error: `${brigadeId} has permanently lost elite status` };
    if (!isEliteAvailableForLoan(f, state.meta.turn)) {
        return { ok: false, error: `${brigadeId} is still in elite-loan cooldown` };
    }
    if (!baseDir) return { ok: false, error: 'Base directory required to validate reserve deployment route' };
    const pending = state.military.pending_reserve_requests ?? [];
    const req = pending.find((request) => getReserveRequestId(request) === requestId);
    if (!req) return { ok: false, error: `Reserve request not found: ${requestId}` };
    const corpsId = req.corps_id;
    if (typeof corpsId !== 'string' || corpsId.length === 0) {
        return { ok: false, error: `Reserve request ${requestId} has no corps owner` };
    }
    if (!canEliteLoanReachCorpsTerritory(state, brigadeId, corpsId, await getCachedOsidAdjacency(baseDir))) {
        return { ok: false, error: `No friendly route from ${brigadeId} to ${corpsId} sector territory` };
    }
    // ── ELITE-DEPLOY command-authority guard + debit (Presidential Command Model) ──
    // PLAYER IPC path ONLY. All deployability checks above (elite brigade exists, not
    // on loan / degraded, base dir present, request found, corps owner valid, friendly
    // route reachable) have passed. The primitive still returns an explicit result so
    // no caller can report success if its own validation ever drifts from the shared
    // contract. Ordering is: validate deployability → CA guard → deploy → debit, which
    // guarantees the president is NEVER charged for a rejected approval.
    // `command_authority` is player-only and absent in headless/calibration, so the
    // entire guard is a no-op there (the bot/headless auto-deploy path is unaffected —
    // it never calls approveReserveRequest).
    const auth = state.military.command_authority;
    if (auth) {
        if (auth.current < ELITE_DEPLOY_COST) {
            return { ok: false, error: `insufficient_command_authority (${auth.current}/${ELITE_DEPLOY_COST})` };
        }
    }
    const reason = req?.reason ?? 'offensive_support';
    const hops = req?.travel_hops ?? 0;
    const purpose = req?.purpose ?? 'defensive';
    const whyNeeded = req?.why_needed ?? req?.description ?? 'Corps requires immediate reinforcement.';
    const howToUse = req?.how_to_use ?? 'Stabilize front pressure and reinforce key sub-segments.';
    const armyReason = (decisionReason && decisionReason.trim().length > 0)
        ? decisionReason.trim()
        : 'Army CO accepted: request is actionable and priority justifies elite commitment.';
    const deployed = deployEliteLoan(
        state,
        brigadeId,
        corpsId,
        reason,
        hops,
        state.meta.turn,
        { purpose, why_needed: whyNeeded, how_to_use: howToUse },
        armyReason,
        'player'
    );
    if (!deployed) return { ok: false, error: `${brigadeId} is not available for elite loan` };
    if (auth) {
        auth.current -= ELITE_DEPLOY_COST;
        auth.spent_this_turn += ELITE_DEPLOY_COST;
        auth.lifetime_spent += ELITE_DEPLOY_COST;
    }
    if (!state.military.reserve_request_history) state.military.reserve_request_history = [];
    state.military.reserve_request_history.push({
        request_id: requestId,
        turn: state.meta.turn,
        faction: req?.faction ?? f.faction,
        corps_id: corpsId,
        brigade_id: brigadeId,
        outcome: 'accepted',
        reason: armyReason,
        decided_by: 'player',
        purpose,
        why_needed: whyNeeded,
        how_to_use: howToUse,
    });
    // Remove the fulfilled request from pending list
    state.military.pending_reserve_requests = pending
        .filter((request) => getReserveRequestId(request) !== requestId)
        .map((request) => request.suggested_brigade_id === brigadeId
            ? { ...request, suggested_brigade_id: null }
            : request);
    return { ok: true };
}

/** Player declines a pending reserve request and records Army CO rationale. */
export function declineReserveRequest(
    state: GameState,
    requestId: string,
    reason?: string
): { ok: true } | { ok: false; error: string } {
    const pending = state.military.pending_reserve_requests ?? [];
    const req = pending.find((request) => getReserveRequestId(request) === requestId);
    if (!req) return { ok: false, error: `Reserve request not found: ${requestId}` };
    const declineReason = (reason && reason.trim().length > 0)
        ? reason.trim()
        : 'Army CO declined: insufficient reserve margin for current strategic commitments.';
    const purpose = req.purpose ?? 'defensive';
    const whyNeeded = req.why_needed ?? req.description;
    const howToUse = req.how_to_use ?? 'Reinforce key front positions.';
    if (!state.military.reserve_request_history) state.military.reserve_request_history = [];
    state.military.reserve_request_history.push({
        request_id: req.request_id ?? requestId,
        turn: state.meta.turn,
        faction: req.faction,
        corps_id: req.corps_id,
        brigade_id: null,
        outcome: 'declined',
        reason: declineReason,
        decided_by: 'player',
        purpose,
        why_needed: whyNeeded,
        how_to_use: howToUse,
    });
    state.military.pending_reserve_requests = pending.filter((request) => getReserveRequestId(request) !== requestId);
    return { ok: true };
}

/** Player manually recalls an elite brigade from its current loan. */
export function recallEliteBrigade(
    state: GameState,
    brigadeId: string,
    reasonOverride?: string
): { ok: true } | { ok: false; error: string } {
    const f = state.military.formations?.[brigadeId];
    if (!f) return { ok: false, error: `Brigade not found: ${brigadeId}` };
    if (!f.elite_loan_state?.on_loan) return { ok: false, error: `${brigadeId} is not currently on loan` };
    const loanedCorps = f.elite_loan_state.loaned_to_corps;
    const faction = f.faction;
    const purpose: 'offensive' | 'defensive' = 'defensive';
    const whyNeeded = `Loan for ${loanedCorps ?? 'unknown corps'} terminated by Army CO/player order.`;
    const howToUse = 'Terminate deployment and return brigade to reserve base.';
    recallEliteLoan(state, brigadeId, 'player_recall', state.meta.turn);
    if (!state.military.reserve_request_history) state.military.reserve_request_history = [];
    state.military.reserve_request_history.push({
        request_id: `terminate:${state.meta.turn}:${brigadeId}`,
        turn: state.meta.turn,
        faction,
        corps_id: loanedCorps ?? 'unknown',
        brigade_id: brigadeId,
        outcome: 'terminated',
        reason: (reasonOverride && reasonOverride.trim().length > 0)
            ? reasonOverride.trim()
            : 'Army CO terminated loan and returned brigade to base reserve.',
        decided_by: 'player',
        purpose,
        why_needed: whyNeeded,
        how_to_use: howToUse,
    });
    return { ok: true };
}

/** Player transactionally retasks a live elite loan to a different corps. */
export async function redirectReserveLoan(
    state: GameState,
    brigadeId: string,
    newCorpsId: string,
    baseDir?: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
    const f = state.military.formations?.[brigadeId];
    if (!f) return { ok: false, error: `Brigade not found: ${brigadeId}` };
    if (!f.elite_loan_state) return { ok: false, error: `${brigadeId} is not an elite brigade` };
    if (!f.elite_loan_state.on_loan) return { ok: false, error: `${brigadeId} is not currently on loan` };
    if (f.elite_loan_state.loaned_to_corps === newCorpsId) {
        return { ok: false, error: `${brigadeId} is already loaned to ${newCorpsId}` };
    }
    if (f.elite_loan_state.permanently_degraded) {
        return { ok: false, error: `${brigadeId} has permanently lost elite status` };
    }
    if (!baseDir) return { ok: false, error: 'Base directory required to validate reserve redeployment route' };
    if (!canEliteLoanReachCorpsTerritory(state, brigadeId, newCorpsId, await getCachedOsidAdjacency(baseDir))) {
        return { ok: false, error: `No friendly route from ${brigadeId} to ${newCorpsId} sector territory` };
    }
    const req = state.military.pending_reserve_requests?.find(r => r.corps_id === newCorpsId);
    const reason = req?.reason ?? 'offensive_support';
    if (!retaskEliteLoan(state, brigadeId, newCorpsId, reason, 0, state.meta.turn, await getCachedOsidAdjacency(baseDir))) {
        return { ok: false, error: `${brigadeId} could not be redirected` };
    }
    return { ok: true };
}

/** Main-process projection metadata only; never added to canonical saves. */
export function getOpportunityOwnershipMetadata(): ReadonlyArray<{ opportunity_id: string; faction: string; primary_corps: string }> {
    return OPERATION_OPPORTUNITY_CATALOG.map(({ opportunity_id, faction, primary_corps }) => ({ opportunity_id, faction, primary_corps }));
}

/**
 * Main-process projection reader only (player_visible_state.cjs): the engine's effective OPSEC
 * group ids (OPSEC-STALE-POSITIONAL-IDS, opsec_from_ops.ts; honours its flag). Reads the state,
 * writes nothing; the result is never added to canonical saves.
 */
export function getEffectiveOpsecSectorIds(state: GameState): string[] {
    return [...getEffectiveOpsecSectors(state)];
}
