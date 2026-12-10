import type { BrigadeEvaluationContext } from './bot_brigade_eval_types.js';
import { botOrdersPerfTime } from './_perf_profile_bot_orders.js';
import type { OperationalToCanonicalReverseMap } from '../../data/operational_data.js';
import { getAdjacentEnemyOsids, analysisFacesEnemy } from './bot_brigade_context.js';
import { getPoliticalControllerOSID } from '../../state/settlement_control.js';
import { isGatedObjectiveHeld, recordOperationOrderOwner } from './operation_phase_gate.js';
import { isSafeAreaCapitalClosedToInitiative } from './enclave_resilience.js';
import { strictCompare } from '../../state/validateGameState.js';
import { findNearestFriendlyOsidDestination } from './bot_brigade_context.js';
import { predictAllAdjacentTargets, predictCombatOutcome } from './combat_predictor.js';
import {
    scoreTargetFromDirective,
    isOutcomeSufficientForAttack,
    outcomeRank,
    outcomeFromRank,
    MAX_ATTACKERS_PER_TARGET,
    OUTCOME_RANK,
} from './bot_brigade_targeting.js';
import { getAttackerSupplyPenalty, getRsVsHrhbPenalty } from './bot_brigade_supply_ethnic.js';
import { findAdjacentFrontGap } from './bot_brigade_movement_ai.js';
import { countFactionBrigadesAtOsid, getCorpsBrigadeCountAtOsid } from './bot_brigade_context.js';
import type { Osid } from './osid_adjacency.js';
import { getTacticalAdjacentOsids } from './tactical_adjacency.js';
import { effectivePersonnel } from './tactical_group_personnel.js';
import type { AxisOrderGenerationDetail, BrigadePosture, CorpsOperation, FactionId, FormationId, FormationState, GameState } from '../../state/game_state.js';
import { findSubSegmentForOsid } from './corps_front_sectors.js';
import type { CorpsFrontSector, CorpsFrontSubSegment } from '../../state/game_state.js';
import { isFriendlyFaction, isRbihHrhbCombatBlocked } from '../early_war/alliance_update.js';
import { assignedBrigadeNotOnSectorFrontOsids } from './bot_brigade_eval_front.js';
import {
    MAX_SECTOR_COUNTER_ATTACKS_PER_TURN,
    COUNTER_ATTACK_MIN_PERSONNEL,
    COUNTER_ATTACK_MIN_COHESION,
    COUNTER_ATTACK_MAX_HOPS,
    COUNTER_ATTACK_RETREAT_WINDOW,
} from './bot_constants.js';

const HOME_DEFENSE_PROFILE_PREFIX = 'bot_orders.executeFactionDirectives.eval';
const DEFENSIVE_PROFILE_PREFIX = 'bot_orders.executeFactionDirectives.eval';
const SECTOR_ATTACK_PROFILE_PREFIX = 'bot_orders.executeFactionDirectives.eval';
const SECTOR_ATTACK_DIRECT_OBJECTIVE_PREDICT_PROFILE_PREFIX =
    'bot_orders.executeFactionDirectives.eval.sectorAttack.executionDirectObjective.predictCombatOutcome';

function homeDefenseProfileTime<T>(labelSuffix: string, fn: () => T): T {
    return botOrdersPerfTime(`${HOME_DEFENSE_PROFILE_PREFIX}${labelSuffix}`, fn);
}

function defensiveProfileTime<T>(labelSuffix: string, fn: () => T): T {
    return botOrdersPerfTime(`${DEFENSIVE_PROFILE_PREFIX}${labelSuffix}`, fn);
}

function sectorAttackProfileTime<T>(labelSuffix: string, fn: () => T): T {
    return botOrdersPerfTime(`${SECTOR_ATTACK_PROFILE_PREFIX}${labelSuffix}`, fn);
}

// The following functions are assumed to be exported/accessible from bot_brigade_ai_osid or another common file.
// We will import them appropriately. For now, I'll import from bot_brigade_ai_osid if needed, but they are pure.
// Oh wait, some are local functions inside bot_brigade_ai_osid.ts that need to be moved or exported.
// I will just copy them here if they are small, or import them if they are exported.
import {
    getSectorOffensiveCurrentObjective,
    getSectorOffensiveApproachOsids,
    getSectorOffensiveProbeThreshold,
    applySectorOffensiveDirectiveOverride,
    getBrigadeAxis,
} from './bot_brigade_ai_osid.js'; // Will need to export these from bot_brigade_ai_osid.ts
import { MIN_ATTACK_PERSONNEL } from '../../state/formation_constants.js';
import { getConvergingOperationBrigades, getSynchronizedOperationBrigadesAtObjective } from './corps_operation_helpers.js';
import { emitAxisOrderTraceRecord, isReasonCodeTopicEnabled } from './reason_code_debug.js';

export function recordAxisOrderGenerationDetail(
    activeOp: CorpsOperation,
    brigadeId: FormationId,
    detail: Omit<AxisOrderGenerationDetail, 'brigade_id'>,
): void {
    const persistLegacyDetail = isReasonCodeTopicEnabled('axis_reject');
    const emitTrace = isReasonCodeTopicEnabled('axis_order_trace');
    if (!persistLegacyDetail && !emitTrace) return;
    const axis = getBrigadeAxis(activeOp, brigadeId);
    if (!axis) return;
    const fact = { brigade_id: brigadeId, ...detail };
    if (emitTrace) {
        emitAxisOrderTraceRecord({
            operation_name: activeOp.name,
            operation_started_turn: activeOp.started_turn,
            operation_phase: activeOp.phase,
            axis_id: axis.axis_id,
            ...fact,
        });
    }
    if (!persistLegacyDetail) return;
    if (axis.order_generation_details?.[0]?.turn !== detail.turn) {
        axis.order_generation_details = [];
    }
    const facts = axis.order_generation_details ??= [];
    const existing = facts.findIndex((fact) => fact.brigade_id === brigadeId);
    if (existing >= 0) facts[existing] = fact;
    else facts.push(fact);
    facts.sort((a, b) => strictCompare(a.brigade_id, b.brigade_id));
}

export function evaluateHomeDefense(ctx: BrigadeEvaluationContext): boolean {
    const { brigade, loc, adjacency, result, isActiveSectorOperationParticipant, graphAnalysis, adjEnemy, state, faction, reverseMap } = ctx;

    // --- Home-ground brigades: defend or counterattack only, never attack ---
    if (brigade.home_defense_active === true && !isActiveSectorOperationParticipant) {
        // Deep-rear home defense brigades (no enemy adjacent, 2+ hops from front)
        // should NOT be trapped here — they must march toward the front via
        // evaluateInteriorMovement instead of sitting idle in the rear.
        if (adjEnemy.length === 0) {
            const shouldFallThroughToInterior = homeDefenseProfileTime('.homeDefense.deepRearNearFront', () => {
                // ALLIED-FRONT-RAMP (§530): ON, an ally-only border is a front only where watched.
                const osidAnalysis = graphAnalysis.osid_analysis.get(loc);
                if (analysisFacesEnemy(osidAnalysis, state, reverseMap, graphAnalysis)) return false;
                const neighbors = adjacency.get(loc as Osid) ?? [];
                const nearFront = neighbors.some(n =>
                    analysisFacesEnemy(graphAnalysis.osid_analysis.get(n as Osid), state, reverseMap, graphAnalysis));
                return !nearFront;
            });
            if (shouldFallThroughToInterior) return false; // deep rear - fall through to interior movement
        }
        if ((brigade.counterattack_window_turns ?? 0) > 0) {
            result.posture_orders.push({ brigade_id: brigade.id, posture: 'counterattack' });
        } else {
            // Home defense: defend in place. Attacks only through operations.
            result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
        }
        return true;
    }
    return false;
}

export function evaluateSupplyGate(ctx: BrigadeEvaluationContext): boolean {
    const { brigade, state, loc, brigadeSupplyState, isActiveSectorOperationParticipant, result } = ctx;
    if (brigadeSupplyState === 'critical') {
        // Operation participants at critical supply still need to reposition —
        // let them through to evaluateSectorAttack which handles movement-toward-approach.
        // They won't attack (combat predictor penalizes critical supply), but they can march.
        if (isActiveSectorOperationParticipant) return false;
        // Line brigades off their sector front must reach the front before sitting in defend.
        if (assignedBrigadeNotOnSectorFrontOsids(state, brigade, loc, ctx.assignedSectorFrontOsids)) return false;
        result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
        return true;
    }
    return false;
}

function buildObjectivePathDistances(
    state: GameState,
    faction: FactionId,
    currentObjective: Osid,
    objectiveController: FactionId | null,
    adjacency: Map<Osid, Osid[]>,
    reverseMap: OperationalToCanonicalReverseMap,
): Map<Osid, number> {
    const distances = new Map<Osid, number>();
    if (objectiveController === null) return distances;
    distances.set(currentObjective, 0);
    const queue: Osid[] = [currentObjective];
    for (let index = 0; index < queue.length; index += 1) {
        const osid = queue[index]!;
        const distance = distances.get(osid)!;
        const neighbors = [...getTacticalAdjacentOsids(state, osid, adjacency)].sort(strictCompare);
        for (const neighbor of neighbors) {
            if (distances.has(neighbor)) continue;
            const controller = getPoliticalControllerOSID(state, neighbor, reverseMap);
            const pathAllowed = controller === objectiveController
                || (controller !== null && isFriendlyFaction(controller, faction, state));
            if (!pathAllowed) continue;
            distances.set(neighbor, distance + 1);
            queue.push(neighbor);
        }
    }
    return distances;
}

function findFlaggedAxisStagingDestination(
    state: GameState,
    faction: FactionId,
    loc: Osid,
    stagingOsid: Osid | undefined,
    adjacency: Map<Osid, Osid[]>,
    reverseMap: OperationalToCanonicalReverseMap,
): Osid | null {
    if (!stagingOsid) return null;

    const stagingController = getPoliticalControllerOSID(state, stagingOsid, reverseMap);
    const stagingIsFriendly = stagingController === faction
        || (stagingController != null && isFriendlyFaction(stagingController, faction, state));
    if (stagingIsFriendly) {
        const exactDestination = findNearestFriendlyOsidDestination(
            state, faction, loc, adjacency, reverseMap, new Set([stagingOsid]),
        );
        if (exactDestination) return exactDestination;
    }

    const friendlyNeighbors = new Set(
        getTacticalAdjacentOsids(state, stagingOsid, adjacency).filter((neighbor) => {
            const controller = getPoliticalControllerOSID(state, neighbor, reverseMap);
            return controller === faction
                || (controller != null && isFriendlyFaction(controller, faction, state));
        }),
    );
    if (friendlyNeighbors.size === 0) return null;
    const neighborDestination = findNearestFriendlyOsidDestination(
        state, faction, loc, adjacency, reverseMap, friendlyNeighbors,
    );
    return neighborDestination && neighborDestination !== loc ? neighborDestination : null;
}

function wasRecentlyRepulsedFromTarget(
    brigade: FormationState,
    targetOsid: string,
    currentTurn: number,
    cooldownTurns = COUNTER_ATTACK_RETREAT_WINDOW,
): boolean {
    const repulseInfo = (brigade as { last_repulsed_from?: { osid: string; turn: number } }).last_repulsed_from;
    return repulseInfo?.osid === targetOsid
        && repulseInfo.turn >= currentTurn - cooldownTurns;
}

/**
 * Real joint-attacker cohort for a direct-objective forecast.
 *
 * Candidates are same-objective operation/sync peers that the caller actually accepted
 * this pass, plus prior authored orders that win the upcoming merge. A candidate counts
 * only if it is the same faction, active, at least MIN_ATTACK_PERSONNEL, tactically
 * adjacent to the objective, and not currently in transit. No hypothetical or filtered
 * brigades are imputed. Deterministic: deduped and sorted by brigade id.
 */
export function collectActualJointDirectObjectiveAttackers(
    state: GameState,
    faction: FactionId,
    targetOsid: Osid,
    brigadeId: FormationId,
    operationCohort: readonly FormationId[],
    processedBrigadeIds: readonly FormationId[] | undefined,
    authoritativePriorAttackOrders: Readonly<Record<string, string>> | undefined,
    adjacency: Map<Osid, Osid[]>,
    decidedBrigadeIds?: ReadonlySet<FormationId>,
    passAttackOrders?: Readonly<Record<string, string | null | undefined>>,
): FormationId[] {
    const cohort = new Set<FormationId>();
    const processed = processedBrigadeIds ? new Set(processedBrigadeIds) : null;
    for (const peerId of operationCohort) {
        if (processed && !processed.has(peerId)) continue;
        // COHORT-MISMATCH: a peer already evaluated this pass supports only if it
        // holds an order on this target (the set the final consistency veto counts).
        if (decidedBrigadeIds?.has(peerId) && passAttackOrders?.[peerId] !== targetOsid) continue;
        cohort.add(peerId);
    }
    if (authoritativePriorAttackOrders) {
        for (const [peerId, target] of Object.entries(authoritativePriorAttackOrders)) {
            if (target === targetOsid) cohort.add(peerId as FormationId);
        }
    }
    cohort.delete(brigadeId);

    const supporters: FormationId[] = [];
    for (const peerId of [...cohort].sort(strictCompare)) {
        const formation = state.military.formations?.[peerId];
        if (!formation || formation.status !== 'active' || formation.faction !== faction) continue;
        if ((formation.personnel ?? 0) < MIN_ATTACK_PERSONNEL) continue;
        const peerLoc = formation.location_osid;
        if (!peerLoc) continue;
        if (state.military.brigade_movement_state?.[peerId]?.status === 'in_transit') continue;
        if (!getTacticalAdjacentOsids(state, peerLoc as Osid, adjacency).includes(targetOsid)) continue;
        supporters.push(peerId);
    }
    return supporters;
}

export function evaluateSectorAttack(ctx: BrigadeEvaluationContext): boolean {
    const { brigade, activeOp, isActiveSectorOperationParticipant, loc, faction, adjacency, state, reverseMap, terrainCache, slopeByOsid, supplyStateByOsid, osidPopulationMap, ethnicMap, chosenTargets, result, officerCombatLookup, getOfficerCombatLookup } = ctx;

    // Combat ineffective gate: brigades below minimum personnel (500) defend only.
    // A sub-battalion unit cannot execute an attack — it needs to reconstitute.
    // Uses MIN_ATTACK_PERSONNEL from formation_constants (canonical single source).
    const offAssignedFront = sectorAttackProfileTime('.sectorAttack.offAssignedFront', () =>
        !isActiveSectorOperationParticipant &&
        assignedBrigadeNotOnSectorFrontOsids(state, brigade, loc, ctx.assignedSectorFrontOsids)
    );
    if (offAssignedFront) {
        return false;
    }
    if ((brigade.personnel ?? 0) < MIN_ATTACK_PERSONNEL) {
        result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
        return true;
    }

    if (isActiveSectorOperationParticipant && (activeOp?.type === 'sector_attack' || activeOp?.type === 'probe')) {
        if (activeOp.phase === 'planning') {
            const planningApproachOsids = sectorAttackProfileTime(
                '.sectorAttack.planningApproaches',
                () => getSectorOffensiveApproachOsids(
                    state,
                    activeOp,
                    faction,
                    adjacency,
                    reverseMap,
                    brigade.id,
                )
            );
            if (planningApproachOsids.size > 0 && !planningApproachOsids.has(loc)) {
                // Not at an approach OSID — march toward one
                const nearestApproach = sectorAttackProfileTime(
                    '.sectorAttack.planningApproachPath',
                    () => findNearestFriendlyOsidDestination(
                        state,
                        faction,
                        loc,
                        adjacency,
                        reverseMap,
                        planningApproachOsids
                    )
                );
                if (nearestApproach) {
                    result.column_march_orders[brigade.id] = nearestApproach;
                }
            } else if (planningApproachOsids.size === 0) {
                // No approach OSIDs found — fall back to staging area
                sectorAttackProfileTime('.sectorAttack.planningApproachPath', () => {
                    const operationAxis = getBrigadeAxis(activeOp, brigade.id);
                    const axisStaging = operationAxis?.staging_osid ?? activeOp.staging_osid;
                    if (operationAxis?.preserve_objective_sequence === true) {
                        const stagingDestination = findFlaggedAxisStagingDestination(
                            state, faction, loc, axisStaging, adjacency, reverseMap,
                        );
                        if (stagingDestination && stagingDestination !== loc) {
                            result.column_march_orders[brigade.id] = stagingDestination;
                        }
                        return;
                    }
                    if (axisStaging && loc !== axisStaging) {
                        const nearestStaging = findNearestFriendlyOsidDestination(
                            state,
                            faction,
                            loc,
                            adjacency,
                            reverseMap,
                            new Set([axisStaging])
                        );
                        if (nearestStaging) {
                            result.column_march_orders[brigade.id] = nearestStaging;
                        }
                    }
                });
            }
            // else: already at an approach OSID — stay in position
            result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
            return true;
        }

        if (activeOp.phase === 'recovery') {
            result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
            return true;
        }

        if (activeOp.phase === 'execution') {
            const assignedAxis = getBrigadeAxis(activeOp, brigade.id);
            // Terminal axes no longer own fresh attack or approach orders. Their
            // result updater intentionally skips them while executing siblings
            // continue; issuing orders here would create untracked assaults.
            if (assignedAxis && assignedAxis.status !== 'executing') {
                result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
                return true;
            }
            const currentObjective = getSectorOffensiveCurrentObjective(activeOp, brigade.id);
            // Skip objective if controlled by own faction OR by an allied faction.
            // Allied capture counts as mission success — advance to next objective.
            const objController = currentObjective ? getPoliticalControllerOSID(state, currentObjective, reverseMap) : null;
            const objCapturedByFriendly = objController === faction
                || (objController != null && isFriendlyFaction(objController, faction, state));
            const recordOrderDecision = (
                decision: AxisOrderGenerationDetail['decision'],
                overrides: Partial<Pick<AxisOrderGenerationDetail,
                    'tactically_adjacent' | 'threshold' | 'predicted_outcome' | 'power_ratio' |
                    'firepower_deficit_mult' | 'concentrated_outcome' | 'issued_target_osid'>> = {},
            ): void => recordAxisOrderGenerationDetail(activeOp, brigade.id, {
                turn: state.meta?.turn ?? 0,
                phase: activeOp.phase,
                location_osid: loc,
                objective: currentObjective ?? null,
                objective_controller: objController,
                tactically_adjacent: overrides.tactically_adjacent ?? false,
                threshold: overrides.threshold ?? null,
                predicted_outcome: overrides.predicted_outcome ?? null,
                power_ratio: overrides.power_ratio ?? null,
                // MASS-DOCTRINE (§75): the by-mass ratio above, and the deficit the battle
                // will apply, so a trace reads "0.85 by mass, 0.30 with fire".
                firepower_deficit_mult: overrides.firepower_deficit_mult ?? null,
                concentrated_outcome: overrides.concentrated_outcome ?? null,
                decision,
                issued_target_osid: overrides.issued_target_osid ?? null,
            });
            if (!currentObjective || objCapturedByFriendly) {
                recordOrderDecision('objective_missing_or_friendly');
                result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
                return true;
            }

            const tacticallyAdjacentToObjective = sectorAttackProfileTime(
                '.sectorAttack.executionTacticalAdjacency',
                () => getTacticalAdjacentOsids(state, loc as Osid, adjacency).includes(currentObjective)
            );
            const operationAxis = getBrigadeAxis(activeOp, brigade.id);
            const minimumForwardBrigades = operationAxis?.minimum_forward_brigades;
            const forwardAssaultGroupReady = minimumForwardBrigades == null || operationAxis == null
                || operationAxis.assigned_brigades.filter((brigadeId) => {
                    const axisBrigade = state.military.formations?.[brigadeId];
                    const axisLocation = axisBrigade?.location_osid as Osid | undefined;
                    if (!axisLocation) return false;
                    const locationController = getPoliticalControllerOSID(state, axisLocation, reverseMap);
                    if (locationController !== faction && !isFriendlyFaction(locationController, faction, state)) {
                        return false;
                    }
                    return getTacticalAdjacentOsids(state, axisLocation, adjacency).includes(currentObjective);
                }).length >= minimumForwardBrigades;
            const avoidedOsidsForFaction = state.meta?.avoided_osids_by_faction?.[faction];
            const directObjectiveAttack = tacticallyAdjacentToObjective
                ? sectorAttackProfileTime('.sectorAttack.executionDirectObjective', () => {
                    const skipDirectObjective = sectorAttackProfileTime(
                        '.sectorAttack.executionDirectObjective.gates',
                        () => {
                            if (avoidedOsidsForFaction?.includes(currentObjective as string)) return true;
                            if (objController === null || objController === faction) return true;
                            // PRIM-A2b (rulings §25.4, the §19 class): the battle's own gate, which also
                            // blocks before the earliest war turn, under a ceasefire and after Washington.
                            if (isRbihHrhbCombatBlocked(state, faction, objController)) return true;
                            return false;
                        },
                    );
                    if (skipDirectObjective) return undefined;
                    const combatOfficerLookup = getOfficerCombatLookup?.() ?? officerCombatLookup;
                    const prediction = sectorAttackProfileTime(
                        '.sectorAttack.executionDirectObjective.predict',
                        () => {
                            return predictCombatOutcome(
                                'by_mass',
                                state,
                                brigade.id,
                                currentObjective as Osid,
                                adjacency,
                                reverseMap,
                                terrainCache,
                                'attack',
                                undefined,
                                supplyStateByOsid,
                                osidPopulationMap,
                                slopeByOsid,
                                ethnicMap,
                                SECTOR_ATTACK_DIRECT_OBJECTIVE_PREDICT_PROFILE_PREFIX,
                                combatOfficerLookup,
                            );
                        },
                    );
                    return prediction ? { osid: currentObjective as Osid, prediction } : undefined;
                })
                : undefined;
            const alreadyAssigned = chosenTargets.get(currentObjective) ?? 0;
            let directAttackSufficient = false;
            let directAttackThreshold: string | null = null;
            let directConcentratedOutcome: string | null = null;
            if (directObjectiveAttack) {
                const probeThreshold = getSectorOffensiveProbeThreshold(activeOp, brigade.id);
                directAttackThreshold = probeThreshold;
                const predictedOutcome = directObjectiveAttack.prediction.predicted_outcome;
                const axisBrigades = activeOp.sync_operation_name
                    ? getSynchronizedOperationBrigadesAtObjective(state, activeOp, faction, currentObjective)
                    : getConvergingOperationBrigades(activeOp, brigade.id);
                // Joint forecast uses actual physically eligible brigades that the caller
                // accepted (operation/sync peers) plus prior authored same-target orders
                // that win the merge. No count-based copies of this brigade are imputed.
                const jointAttackers = sectorAttackProfileTime(
                    '.sectorAttack.executionAdjacentParticipants',
                    () => collectActualJointDirectObjectiveAttackers(
                        state,
                        faction,
                        currentObjective as Osid,
                        brigade.id,
                        axisBrigades,
                        ctx.processedBrigadeIds,
                        ctx.authoritativePriorAttackOrders,
                        adjacency,
                        ctx.decidedBrigadeIds,
                        result.attack_orders,
                    ),
                );
                const combatOfficerLookup = getOfficerCombatLookup?.() ?? officerCombatLookup;
                const concentratedOutcome = jointAttackers.length > 0
                    ? sectorAttackProfileTime(
                        '.sectorAttack.executionDirectObjective.predictJoint',
                        () => predictCombatOutcome(
                            'by_mass',
                            state,
                            brigade.id,
                            currentObjective as Osid,
                            adjacency,
                            reverseMap,
                            terrainCache,
                            'attack',
                            jointAttackers,
                            supplyStateByOsid,
                            osidPopulationMap,
                            slopeByOsid,
                            ethnicMap,
                            `${SECTOR_ATTACK_DIRECT_OBJECTIVE_PREDICT_PROFILE_PREFIX}.joint`,
                            combatOfficerLookup,
                        )?.predicted_outcome ?? null,
                    )
                    : null;
                const canDirectAttackObjective = forwardAssaultGroupReady
                    && !isGatedObjectiveHeld(operationAxis, currentObjective)
                    && (
                    isOutcomeSufficientForAttack(predictedOutcome, probeThreshold) ||
                    (concentratedOutcome != null &&
                        isOutcomeSufficientForAttack(concentratedOutcome, probeThreshold))
                );
                directAttackSufficient = canDirectAttackObjective;
                directConcentratedOutcome = concentratedOutcome;
                if (canDirectAttackObjective && brigade.corps_id) {
                    result.eligible_attackers_by_corps[brigade.corps_id] =
                        (result.eligible_attackers_by_corps[brigade.corps_id] ?? 0) + 1;
                }
                if (canDirectAttackObjective && alreadyAssigned < MAX_ATTACKERS_PER_TARGET) {
                    recordOrderDecision('direct_attack', {
                        tactically_adjacent: true,
                        threshold: probeThreshold,
                        predicted_outcome: predictedOutcome,
                        power_ratio: directObjectiveAttack.prediction.power_ratio,
                        firepower_deficit_mult: directObjectiveAttack.prediction.firepower_deficit_mult,
                        concentrated_outcome: concentratedOutcome,
                        issued_target_osid: currentObjective,
                    });
                    const attackPosture: BrigadePosture = (brigade.cohesion ?? 0) >= 60 ? 'assault' : 'attack';
                    result.posture_orders.push({ brigade_id: brigade.id, posture: attackPosture });
                    result.attack_orders[brigade.id] = currentObjective;
                    result.attack_scores[brigade.id] = 900;
                    recordOperationOrderOwner(state, result, brigade.id, currentObjective);
                    chosenTargets.set(currentObjective, alreadyAssigned + 1);
                    return true;
                }
            }
            if (tacticallyAdjacentToObjective) {
                recordOrderDecision(
                    !directObjectiveAttack
                        ? 'direct_attack_unavailable'
                        : (directAttackSufficient && alreadyAssigned >= MAX_ATTACKERS_PER_TARGET
                            ? 'direct_attack_capacity_reached'
                            : 'direct_attack_below_threshold'),
                    {
                        tactically_adjacent: true,
                        threshold: directAttackThreshold,
                        predicted_outcome: directObjectiveAttack?.prediction.predicted_outcome ?? null,
                        power_ratio: directObjectiveAttack?.prediction.power_ratio ?? null,
                        firepower_deficit_mult: directObjectiveAttack?.prediction.firepower_deficit_mult ?? null,
                        concentrated_outcome: directConcentratedOutcome,
                    },
                );
                result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
                return true;
            }

            // ── March toward objective first ─────────────────────────
            // Brigades follow orders: column-march toward a friendly OSID adjacent
            // to the objective. Use column_march_orders (sets brigade_movement_state
            // in_transit) so the stall detector (anyMoved) can see the movement.
            // movement_orders (1-hop regular move) is invisible to anyMoved and causes
            // the idle_execution_turn_streak to accumulate incorrectly — leading to
            // premature axis stall before brigades reach attack position (#34 root cause).
            const objectiveApproachOsids = sectorAttackProfileTime(
                '.sectorAttack.executionApproachOsids',
                () => getSectorOffensiveApproachOsids(
                    state,
                    activeOp,
                    faction,
                    adjacency,
                    reverseMap,
                    brigade.id,
                )
            );
            objectiveApproachOsids.delete(loc);
            if (objectiveApproachOsids.size > 0) {
                // Use Destination (actual target OSID) so the Dijkstra path covers all hops.
                // findNearestFriendlyOsidInSet returns only the first step — passing a 1-hop
                // destination to column_march_orders would stop the column after 1 hop.
                const approachDest = sectorAttackProfileTime(
                    '.sectorAttack.executionApproachPath',
                    () => findNearestFriendlyOsidDestination(
                        state,
                        faction,
                        loc,
                        adjacency,
                        reverseMap,
                        objectiveApproachOsids
                    )
                );
                if (approachDest) {
                    recordOrderDecision('march_to_approach', { issued_target_osid: approachDest });
                    result.column_march_orders[brigade.id] = approachDest;
                    result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
                    return true;
                }
            }

            // A sequence-committed axis must not attack through a sibling axis while
            // its own current objective has no lawful approach.  The authored staging
            // cell may still be enemy-held (Sana: Ivanjska before the sibling capture),
            // so the friendly-only route can legitimately produce no order; hold until
            // the current objective or its real approach opens instead.
            if (operationAxis?.preserve_objective_sequence === true) {
                const stagingDestination = findFlaggedAxisStagingDestination(
                    state, faction, loc, operationAxis.staging_osid, adjacency, reverseMap,
                );
                if (stagingDestination && stagingDestination !== loc) {
                    recordOrderDecision('march_to_approach', { issued_target_osid: stagingDestination });
                    result.column_march_orders[brigade.id] = stagingDestination;
                } else {
                    recordOrderDecision('defend_no_route_or_viable_target');
                }
                result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
                return true;
            }

            // ── Attack through: last resort when march path blocked ──
            // No friendly path to objective — must fight through enemy
            // territory to open a route. Only attack intermediates held
            // by the SAME faction as the objective.
            // Scenario avoid-list: don't attack historically excluded OSIDs even
            // as attack-through intermediaries (e.g. Brčko city center — VRS held
            // the corridor but not the city core; without this, operation brigades
            // sweep through avoided OSIDs opportunistically).
            const objectiveController = getPoliticalControllerOSID(state, currentObjective, reverseMap);
            const objectivePathDistances = sectorAttackProfileTime(
                '.sectorAttack.executionObjectivePathDistances',
                () => buildObjectivePathDistances(
                    state,
                    faction,
                    currentObjective,
                    objectiveController,
                    adjacency,
                    reverseMap,
                )
            );
            const locObjectiveDistance = objectivePathDistances.get(loc as Osid);
            const allTargets = sectorAttackProfileTime(
                '.sectorAttack.executionPredictTargets',
                () => predictAllAdjacentTargets(
                    state,
                    brigade.id,
                    adjacency,
                    reverseMap,
                    terrainCache,
                    'attack',
                    supplyStateByOsid,
                    osidPopulationMap,
                    slopeByOsid,
                    ethnicMap
                )
            );
            // Alliance filter: HRHB must not attack RBiH targets (and vice versa) whenever the
            // battle would block the pair (PRIM-A2b: `isRbihHrhbCombatBlocked`, the battle's gate:
            // allied, mobilizing, before the earliest war turn, ceasefire, Washington). Applies to
            // the attack-through fallback.
            const targets = faction === 'HRHB' || faction === 'RBiH'
                ? allTargets.filter(t =>
                    !isRbihHrhbCombatBlocked(state, faction, getPoliticalControllerOSID(state, t.osid, reverseMap)))
                : allTargets;
            const { intermediateTargets, bestIntermediate } = sectorAttackProfileTime(
                '.sectorAttack.executionIntermediateTargets',
                () => {
                    const _avoidedOsids = state.meta?.avoided_osids_by_faction?.[faction];
                    const filteredIntermediateTargets = (objectiveController
                        ? targets.filter(t => getPoliticalControllerOSID(state, t.osid, reverseMap) === objectiveController)
                        : targets).filter(t => {
                            if (_avoidedOsids?.includes(t.osid)) return false;
                            // Phase gate: a holding axis may not capture a gated objective through the
                            // attack-through fallback either (lawful approach captures elsewhere stay).
                            if (isGatedObjectiveHeld(operationAxis, t.osid)) return false;
                            // §452/§456 (a): no attack-through on a safe-area capital closed to initiative.
                            if (isSafeAreaCapitalClosedToInitiative(state, faction, t.osid)) return false;
                            const targetDistance = objectivePathDistances.get(t.osid);
                            return targetDistance !== undefined
                                && locObjectiveDistance !== undefined
                                && targetDistance < locObjectiveDistance;
                        });
                    const intermediateThreshold = getSectorOffensiveProbeThreshold(activeOp, brigade.id);
                    const best = filteredIntermediateTargets.find((t) => {
                        const alreadyAt = chosenTargets.get(t.osid) ?? 0;
                        if (alreadyAt >= MAX_ATTACKERS_PER_TARGET) return false;
                        return isOutcomeSufficientForAttack(t.prediction.predicted_outcome, intermediateThreshold);
                    });
                    return { intermediateTargets: filteredIntermediateTargets, bestIntermediate: best };
                }
            );
            if (intermediateTargets.length > 0) {
                if (bestIntermediate) {
                    recordOrderDecision('attack_intermediate', {
                        threshold: getSectorOffensiveProbeThreshold(activeOp, brigade.id),
                        predicted_outcome: bestIntermediate.prediction.predicted_outcome,
                        power_ratio: bestIntermediate.prediction.power_ratio,
                        firepower_deficit_mult: bestIntermediate.prediction.firepower_deficit_mult,
                        issued_target_osid: bestIntermediate.osid,
                    });
                    const attackPosture: BrigadePosture = (brigade.cohesion ?? 0) >= 60 ? 'assault' : 'attack';
                    result.posture_orders.push({ brigade_id: brigade.id, posture: attackPosture });
                    result.attack_orders[brigade.id] = bestIntermediate.osid;
                    result.attack_scores[brigade.id] = 800;
                    recordOperationOrderOwner(state, result, brigade.id, bestIntermediate.osid);
                    chosenTargets.set(bestIntermediate.osid, (chosenTargets.get(bestIntermediate.osid) ?? 0) + 1);
                    return true;
                }
            }

            recordOrderDecision('defend_no_route_or_viable_target');
            result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
            return true;
        }
    }

    return false;
}

export function evaluateReorganize(ctx: BrigadeEvaluationContext): boolean {
    const { brigade, corpsStance, adjEnemy, directive, state, faction, result, chosenTargets, graphAnalysis, loc, adjacency, reverseMap } = ctx;
    // --- Rule 3: Corps stance reorganize → rest, defend in place ---
    if (corpsStance === 'reorganize') {
        // Deep-rear brigades should march toward front, not sit idle in reorganize
        if (adjEnemy.length === 0) {
            // ALLIED-FRONT-RAMP (§530): ON, an ally-only border is a front only where watched.
            const osidAnalysis = graphAnalysis.osid_analysis.get(loc);
            if (!analysisFacesEnemy(osidAnalysis, state, reverseMap, graphAnalysis)) {
                const neighbors = adjacency.get(loc as Osid) ?? [];
                const nearFront = neighbors.some(n =>
                    analysisFacesEnemy(graphAnalysis.osid_analysis.get(n as Osid), state, reverseMap, graphAnalysis));
                if (!nearFront) return false; // deep rear — fall through to interior movement
            }
        }
        result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
        return true;
    }
    return false;
}

import { findBrigadeSectorId } from './bot_brigade_context.js';
import type { PredictedOutcome } from './combat_predictor.js';

const effectiveDirectiveDefault: import('../../state/game_state.js').CorpsDirective = {
    assigned_front_ids: [],
    offensive_targets: [],
    hold_osids: [],
    avoid_osids: [],
    max_attackers_per_target: 2,
    reserve_fraction: 0.2,
    min_attack_outcome: 'costly_victory' as const,
    aggression_modifier: 0,
};

/**
 * BFS from source OSIDs up to maxHops, returning enemy-controlled OSIDs found.
 * Only traverses through the adjacency graph — does not filter by faction during traversal.
 * Deterministic: sorted iteration at each BFS level.
 */
export function getEnemyOsidsWithinHops(
    sourceOsids: string[],
    maxHops: number,
    adjacency: Map<Osid, Osid[]>,
    state: GameState,
    faction: FactionId,
): Set<string> {
    const enemyOsids = new Set<string>();
    const visited = new Set<string>(sourceOsids);
    let frontier = [...sourceOsids].sort(strictCompare);

    for (let hop = 0; hop < maxHops; hop++) {
        const nextFrontier: string[] = [];
        for (const osid of frontier) {
            const neighbors = adjacency.get(osid as Osid) ?? [];
            for (const n of neighbors) {
                if (visited.has(n)) continue;
                visited.add(n);
                const controller = (state.political.political_controllers ?? {})[n] as string | undefined;
                if (controller && controller !== faction) {
                    enemyOsids.add(n);
                }
                // Continue BFS through both friendly and enemy territory
                nextFrontier.push(n);
            }
        }
        frontier = nextFrontier.sort(strictCompare);
    }

    return enemyOsids;
}

/**
 * Retake-only counter-attack, in ANY corps stance (package "1994-95 attack and defence", P2 step 3,
 * ratified 2026-11-16; before, only a `defensive` corps could counter-attack, so the 1st Krajina
 * stayed "offensive" while losing Ozren and never struck back).
 *
 * The one brigade-level exception to "attacks go through operations", unchanged in kind and gates:
 *  - self-retreat (score 1000): the cell this brigade retreated from last turn, if adjacent and
 *    enemy-held, the brigade not disrupted;
 *  - sector (score 950): a healthy brigade (COUNTER_ATTACK_MIN_PERSONNEL / _MIN_COHESION, not
 *    disrupted) on the front, at most MAX_SECTOR_COUNTER_ATTACKS_PER_TURN per sector.
 * Both need a predicted outcome of at least costly_victory and respect the per-target attacker cap
 * and the recent-repulse memory.
 *
 * Retake-only: every target must be in `recentLostCells`, a cell this faction lost in combat within
 * COUNTER_ATTACK_RETREAT_WINDOW turns and has not taken back (militia-held losses included). The
 * sector variant used to reach any enemy cell within COUNTER_ATTACK_MAX_HOPS of a retreat; it is now
 * restricted to the lost cells themselves, so a counter-attack can never capture new ground.
 */
export function evaluateRetakeCounterAttack(ctx: BrigadeEvaluationContext): boolean {
    const { brigade, counterAttackTarget, adjEnemy, directive, state, reverseMap, terrainCache, slopeByOsid, supplyStateByOsid, osidPopulationMap, ethnicMap, chosenTargets, result, adjacency, sectorCounterAttackCount } = ctx;
    const lost = ctx.recentLostCells;
    if (!lost || lost.size === 0 || adjEnemy.length === 0) return false;
    const lostAdjacent = defensiveProfileTime('.defensive.sectorCounterAttackCollectTargets',
        () => adjEnemy.filter((osid) => lost.has(osid)).sort(strictCompare));
    if (lostAdjacent.length === 0) return false;

    const disruptedTurns = (brigade as { disrupted_turns?: number }).disrupted_turns ?? 0;
    if (disruptedTurns > 0) return false;
    const maxAtt = (directive ?? effectiveDirectiveDefault).max_attackers_per_target;
    const currentTurn = state.meta?.turn ?? 0;
    let targets: ReturnType<typeof predictAllAdjacentTargets> | null = null;
    const predicted = (label: string) => (targets ??= defensiveProfileTime(label, () => predictAllAdjacentTargets(
        state, brigade.id, adjacency, reverseMap, terrainCache, 'attack', supplyStateByOsid, osidPopulationMap, slopeByOsid, ethnicMap,
    )));
    let sectorIdCache: string | null | undefined;
    const sectorIdFor = (label: string): string | null => {
        if (sectorIdCache === undefined) sectorIdCache = defensiveProfileTime(label, () => findBrigadeSectorId(state, brigade)) ?? null;
        return sectorIdCache;
    };

    // Self-retreat: this brigade's own just-lost cell.
    if (counterAttackTarget && lostAdjacent.includes(counterAttackTarget)) {
        const counter = predicted('.defensive.selfRetreatPredictTargets').find((t) => t.osid === counterAttackTarget
            && (chosenTargets.get(t.osid) ?? 0) < maxAtt
            && isOutcomeSufficientForAttack(t.prediction.predicted_outcome, 'costly_victory'));
        if (counter) {
            result.posture_orders.push({ brigade_id: brigade.id, posture: 'attack' });
            result.attack_orders[brigade.id] = counter.osid;
            result.attack_scores[brigade.id] = 1000;
            chosenTargets.set(counter.osid, (chosenTargets.get(counter.osid) ?? 0) + 1);
            const sectorId = sectorIdFor('.defensive.selfRetreatSectorLookup');
            if (sectorId) sectorCounterAttackCount.set(sectorId, (sectorCounterAttackCount.get(sectorId) ?? 0) + 1);
            return true;
        }
    }

    // Sector: a healthy front brigade retakes an adjacent just-lost cell.
    if ((brigade.personnel ?? 0) < COUNTER_ATTACK_MIN_PERSONNEL || (brigade.cohesion ?? 0) < COUNTER_ATTACK_MIN_COHESION) return false;
    const sectorId = sectorIdFor('.defensive.sectorCounterAttackSectorLookup');
    if (!sectorId) return false;
    const sectorCount = sectorCounterAttackCount.get(sectorId) ?? 0;
    if (sectorCount >= MAX_SECTOR_COUNTER_ATTACKS_PER_TURN) return false;
    let best: ReturnType<typeof predictAllAdjacentTargets>[number] | null = null;
    for (const candidate of lostAdjacent) {
        if (wasRecentlyRepulsedFromTarget(brigade, candidate, currentTurn)) continue;
        const t = predicted('.defensive.sectorCounterAttackPredictTargets').find((p) => p.osid === candidate);
        if (!t) continue;
        if ((chosenTargets.get(t.osid) ?? 0) >= maxAtt) continue;
        if (!isOutcomeSufficientForAttack(t.prediction.predicted_outcome, 'costly_victory')) continue;
        if (!best || t.prediction.power_ratio > best.prediction.power_ratio) best = t;
    }
    if (!best) return false;
    result.posture_orders.push({ brigade_id: brigade.id, posture: 'attack' });
    result.attack_orders[brigade.id] = best.osid;
    result.attack_scores[brigade.id] = 950;
    chosenTargets.set(best.osid, (chosenTargets.get(best.osid) ?? 0) + 1);
    sectorCounterAttackCount.set(sectorId, sectorCount + 1);
    return true;
}

export function evaluateDefensive(ctx: BrigadeEvaluationContext): boolean {
    const { brigade, corpsStance, counterAttackTarget, adjEnemy, directive, faction, isAlliedWithRBiH, state, reverseMap, terrainCache, slopeByOsid, supplyStateByOsid, osidPopulationMap, ethnicMap, chosenTargets, result, adjacency, loc, graphAnalysis, sectorRecentRetreats, sectorCounterAttackCount } = ctx;

    // --- Rule 4: Defensive stance → defend, with retreat-based counter-attack only ---

    if (corpsStance === 'defensive') {
        // Deep-rear brigades should march toward front, not sit idle in defensive
        if (adjEnemy.length === 0) {
            // ALLIED-FRONT-RAMP (§530): ON, an ally-only border is a front only where watched.
            const osidAnalysis = graphAnalysis.osid_analysis.get(loc);
            if (!analysisFacesEnemy(osidAnalysis, state, reverseMap, graphAnalysis)) {
                const neighbors = adjacency.get(loc as Osid) ?? [];
                const nearFront = defensiveProfileTime('.defensive.deepRearNearFront', () => neighbors.some(n =>
                    analysisFacesEnemy(graphAnalysis.osid_analysis.get(n as Osid), state, reverseMap, graphAnalysis)));
                if (!nearFront) return false; // deep rear — fall through to interior movement
            }
        }

        // Counter-attacks moved to evaluateRetakeCounterAttack (package P2 step 3): any stance,
        // just-lost cells only. It runs before this evaluator.

        // Fill adjacent front gaps even in defensive stance
        const defHere = defensiveProfileTime(
            '.defensive.frontGapCountHere',
            () => ctx.corpsBrigadeCountsByOsid
                ? getCorpsBrigadeCountAtOsid(ctx.corpsBrigadeCountsByOsid, null, loc)
                : countFactionBrigadesAtOsid(state, faction, loc)
        );
        if (defHere >= 2) {
            const gap = defensiveProfileTime(
                '.defensive.frontGapSearch',
                () => findAdjacentFrontGap(state, loc, faction, adjacency, reverseMap, graphAnalysis)
            );
            if (gap) {
                result.movement_orders[brigade.id] = gap;
                result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
                return true;
            }
        }
        // Defensive stance, no attack — dig_in if cohesion sufficient
        if ((brigade.cohesion ?? 0) >= 20) {
            result.posture_orders.push({ brigade_id: brigade.id, posture: 'dig_in' });
        } else {
            result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
        }
        return true;
    }

    return false;
}

export function evaluateOffensive(ctx: BrigadeEvaluationContext): boolean {
    const { brigade, corpsStance, adjEnemy, result } = ctx;

    // ── Ops-only attack doctrine ──────────────────────────────────────────
    // Brigades NEVER attack independently. All attacks go through operations
    // (handled by evaluateSectorAttack). This function only handles non-op
    // brigades in offensive/balanced stance: they defend on the front line
    // and wait for the corps to assign them to an operation.
    //
    // The sole brigade-level exception is counter-attacks, handled in
    // evaluateDefensive() — a brigade that lost a position last turn may
    // counter-attack to retake it.

    if (corpsStance !== 'offensive' && corpsStance !== 'balanced') return false;
    if (adjEnemy.length === 0) return false;

    // Offensive/balanced brigade on the front with no active op: defend in place.
    // High cohesion → dig in for better entrenchment.
    if ((brigade.cohesion ?? 0) >= 40) {
        result.posture_orders.push({ brigade_id: brigade.id, posture: 'dig_in' });
    } else {
        result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
    }
    return true;
}

// ═══════════════════════════════════════════════════════════════════════════
// Phase C: Sub-segment targeting — find weakest sub-segment for bot AI
// ═══════════════════════════════════════════════════════════════════════════

export const WEAK_SUBSEGMENT_SCORE_BONUS = 50;

/**
 * Find the weakest sub-segment in a sector by estimated defense strength.
 *
 * Gap sub-segments (no assigned brigades) are automatically weakest.
 * Otherwise, defense strength = sum of primary_brigade_ids' personnel.
 * Returns null if the sector has no sub-segments.
 *
 * Deterministic: on tie, returns the sub-segment with the lowest sub_segment_id.
 */
export function findWeakestSubSegment(
    sector: CorpsFrontSector,
    formations: Record<string, FormationState | undefined>
): CorpsFrontSubSegment | null {
    if (sector.sub_segments.length === 0) return null;

    let weakest: CorpsFrontSubSegment | null = null;
    let weakestStrength = Infinity;

    for (const ss of sector.sub_segments) {
        // Gap sub-segments are automatically weakest
        if (ss.gap) {
            if (weakest === null || !weakest.gap ||
                ss.sub_segment_id < weakest.sub_segment_id) {
                weakest = ss;
                weakestStrength = 0;
            }
            continue;
        }

        // Already found a gap — skip non-gap sub-segments
        if (weakest?.gap) continue;

        // Estimate defense strength as sum of primary brigade personnel.
        // Phase 0 (ADR-0005): home-availability read — a defender that lent personnel to a TG
        // is weaker on its own sub-segment. Flag-off: effectivePersonnel === personnel.
        let strength = 0;
        for (const bid of ss.primary_brigade_ids) {
            const f = formations[bid];
            if (f && f.status === 'active') {
                strength += effectivePersonnel(f);
            }
        }

        if (strength < weakestStrength ||
            (strength === weakestStrength && weakest !== null &&
             ss.sub_segment_id < weakest.sub_segment_id)) {
            weakest = ss;
            weakestStrength = strength;
        }
    }

    return weakest;
}

/** Edges per brigade above which a sub-segment is considered overstretched. */
const OVERSTRETCHED_EDGES_PER_BRIGADE = 6;

/**
 * Score bonus for attack targets in the weakest sub-segment of the defending sector.
 * Returns WEAK_SUBSEGMENT_SCORE_BONUS if the target OSID is in the weakest sub-segment,
 * doubled if that sub-segment is overstretched (too many edges per brigade).
 * This is a soft preference (additive bonus), not a hard filter.
 */
export function getWeakSubSegmentBonus(
    targetOsid: string,
    defendingSector: CorpsFrontSector | undefined,
    formations: Record<string, FormationState | undefined>
): number {
    if (!defendingSector) return 0;
    const weakest = findWeakestSubSegment(defendingSector, formations);
    if (!weakest) return 0;
    if (weakest.enemy_osids.includes(targetOsid)) {
        // Overstretched sub-segments (too many edges per brigade) are extra vulnerable
        const edgesPerBrigade = weakest.primary_brigade_ids.length > 0
            ? weakest.length_edges / weakest.primary_brigade_ids.length
            : Infinity;
        return edgesPerBrigade > OVERSTRETCHED_EDGES_PER_BRIGADE
            ? WEAK_SUBSEGMENT_SCORE_BONUS * 2
            : WEAK_SUBSEGMENT_SCORE_BONUS;
    }
    return 0;
}
