import { isSupportBrigadeOnActiveOp } from './sector_offensive_axis_helpers.js';
import {computeAttackForcePower, findTgForAnchor} from './attack_force_power.js';
import { getAttackIntelConfidence } from './attack_intel_context.js';
import { holdsInAlliedCell } from './allied_cell_displacement.js';
import { collectAverageDefenseRoster, collectSectorDefenseBrigades } from './sector_defense_roster.js';
/**
 * ═══════════════════════════════════════════════════════════════
 * OWNERSHIP: Execution-Only
 * DOMAIN:    Combat resolution — attack outcomes, retreats, advances
 * ═══════════════════════════════════════════════════════════════
 *
 * DECIDES:   Nothing strategic — resolves combat-forced position changes only
 * WRITES:    location_osid (defender retreat, attacker advance, displacement)
 * READS:     combat outcome, fallback destinations, terrain/supply modifiers
 * MUST NOT:  issue march orders — only resolve positions forced by battle outcome
 *
 * UPSTREAM:  sector_offensive.ts (attack orders), bot_brigade_ai_osid.ts (attack posture)
 * DOWNSTREAM: political_controllers (OSID flip), brigade history recorder
 *
 * TRUTH INVARIANTS:
 * - One attack resolution = at most one OSID control flip (Engine Invariants §6)
 * - Deterministic: sorted formation IDs and target OSIDs; no Math.random()
 * - Never writes brigade_movement_orders — only location_osid and retreat/advance state
 *
 * MOVEMENT TIER: T4 — Combat Consequence (see MOVEMENT_AUTHORITY.md)
 * ═══════════════════════════════════════════════════════════════
 */

/**
 * War phase: OSID-based attack resolution per Attack Resolution Formula Spec.
 *
 * Formulas: §2–§5, §9 state, §10 constants (docs/30_planning/20260222_ATTACK_RESOLUTION_FORMULA_SPEC.md).
 * One attack resolution = at most one OSID control flip (Engine Invariants §6).
 * Deterministic: sorted formation IDs and target OSIDs; no randomness.
 */

import type { EdgeRecord } from '../../map/settlements.js';
import type { TerrainScalarsData } from '../../map/terrain_scalars.js';
import { recordBattleHistory } from './attack_history_recording.js';
import { recordTgDonorLoss } from './brigade_history_recorder.js';
import { updateSectorIntelFromCombat } from './sector_intel.js';
import {
    initializeCasualtyLedger,
    recordBattleCasualties,
} from '../../state/casualty_ledger.js';
import type {
    ControlEvent,
    FactionId,
    FormationId,
    FormationState,
    GameState,
    CorpsOperation,
} from '../../state/game_state.js';
import { getPoliticalControllerOSID } from '../../state/settlement_control.js';
import type { SupplyStateByOsidReport } from '../../state/supply_state_derivation.js';
import { strictCompare } from '../../state/validateGameState.js';
import { isVlasicCohaExceptionAttackOrder } from './coha_operation_exception.js';
import {
    isFactionBoundByOct1995Ceasefire,
    isOct1995CeasefireInForce,
    isOct1995CeasefireStandDownAttackOrder,
} from './oct1995_ceasefire.js';
import {
    anyOperationHasPhaseGate,
    clearAttackOrderOwners,
    invalidateReceiptsOnControlChange,
    isHeldCaptureOrder,
    pruneAttackOrderOwners,
    recordOwnedCaptureReceipt,
} from './operation_phase_gate.js';
import type { OperationalToCanonicalReverseMap, OsidPopulationMap } from '../../data/operational_data.js';
import { getSeasonalModifiers } from './seasonal_effects.js';
import {
    buildOsidAdjacency,
    munFromOsid,
    type Osid
} from './osid_adjacency.js';
import {
    type OsidEthnicComposition,
    getCoEthnicShare,
    getEthnicDefenseBonus,
} from './ethnic_defense.js';
import { isRbihHrhbCombatBlocked } from '../early_war/alliance_update.js';
import { getPostWashingtonJointPressureMultiplier } from '../early_war/washington_agreement.js';
import { clampExecutionAttackPowerMult, findBrigadeCombatOperationAnywhere, findBrigadeOperationAnywhere, withPrunedAxisNotOpAttacker } from './corps_operation_helpers.js';
import { getBrigadeAxis } from './bot_brigade_ai_osid.js';
import { selectTrailingAxisMovers } from './trailing_axis_move_in.js';
import { selectCostlyLeadAxisSupporter } from './lead_axis_support_on_costly.js';
import { resolveLinkedPreparationProbeBattle } from './operation_preparation.js';
import { evacuateFormationsSeveredByCapture } from './salient_withdrawal.js';

// ── Shared combat math ──────────────────────────────────────────────────
import {
    type CombatOutcome,
    // Constants used directly in resolver
    MILITIA_DEFENSE_RATIO,
    computeMilitiaDefensePower,
    STACKING_DEFENDER_SUPPORT,
    COHESION_ATTACKER,
    // Functions (getMoraleResistFloor moved to attack_morale_absorption.ts)
    getArtillerySuppression,
    getBombardmentCasualtyMult,
    getDefensiveFireMult,
    getSupplyMult,
    classifyOutcome,
    computeDefenderPower,
    getAttackerFirepowerDeficitMult,
    buildTerrainMultByOsid,
    getPowerRatioCasualtyMult,
    // Re-exported for test consumers
    getEquipmentRatio,
    getToTerrainDefenseMult,
    rankDefendersByPower,
    MIN_DEFENSE_FLOOR_FRACTION,
    applyMinimumSectorDefenseFloor,
    MAX_EDGES_PER_BRIGADE,
    REACTIVE_DEFENSE_RATIO,
    DEFENDER_CASUALTY_ENGAGEMENT_CAP,
    bfsDistanceFriendly,
    getReactiveDistanceWeight,
    HOME_DEFENSE_REACTIVE_BONUS,
    SECTOR_STANCE_REACTIVE_BONUS,
    getIntelAmbushAttackerCasualtyMult,
    getIntelAmbushDefenderCasualtyMult,
    getIntelExecutionFrictionMultipliers,
    selectWeightedPrimaryDefender,
    PROBE_FAILED_ATTACKER_LOSS_MULT,
} from './combat_math.js';
// OFFICER_CASUALTY_MULT, OFFICER_QUALITY_FLOOR moved to attack_post_battle_effects.ts
// Nested default-OFF ambush-DEPTH amplifier (packet 20260605_INTEL_AMBUSH_FRICTION_DESIGN).
import { isIntelAmbushDepthEnabled } from './intel_ambush_depth_gate.js';
import { creditMergedBattleNonLeadOps, isMergedBattleOpCreditEnabled } from './merged_battle_op_credit.js';
import { getAmbushDepthFactor } from './intel_ambush_depth.js';
// REASON-CODE INSTRUMENTATION: env-gated, inert by default. See reason_code_debug.ts.
import { emitOperationCaptureOwnershipRecord, isReasonCodeTopicEnabled, whenReasonCodeTopic } from './reason_code_debug.js';
// ADR-0005 v2.2b: TG combat-power synthesis + casualty distribution. Flag-gated.
import { ENABLE_TG_COMBAT_SYNTHESIS } from './tactical_group_config.js';
import { distributeCasualtiesAcrossTg } from './tactical_group_casualties.js';
import {
    getStandingOgEngagedDefenseBrigadeIds,
} from './standing_og_defense.js';
// ADR-0005 v2.2c #2: Hard Invariant #6 — immediate dissolution on anchor destruction.
import { dissolveTacticalGroup, TG_ANCHOR_DISSOLVE_COHESION_FLOOR } from './tactical_group_lifecycle.js';
import { MIN_ATTACK_PERSONNEL, MIN_COMBAT_PERSONNEL } from '../../state/formation_constants.js';
import { findSectorForEnemyOsid, findSubSegmentForOsid } from './corps_front_sectors.js';
import { getEnclaveGarrisonPower, isEnclaveCapital } from './enclave_resilience.js';
import { getCollapseDefenderMultiplier } from '../collapse/capacity_modifiers.js';
import { getTacticalAdjacentOsids } from './tactical_adjacency.js';
// frontDensityModifier import removed — no longer used in sector defense

// ── Retreat & displacement helpers (extracted to attack_retreat_displacement.ts) ──
import {
    buildSlopeByOsid,
    buildFriendlySet,
    getFriendlyRetreatDestinations,
    resetFormationEntrenchment,
    forceRetreatWithPenalties,
    relocateFormationAfterCombat,
    applyDefeatPenalties,
    applyPersonnelLoss,
    findEmergencyRetreatOsid as _findEmergencyRetreatOsid,
    displaceFormationsInEnemyTerritory as _displaceFormationsInEnemyTerritory,
} from './attack_retreat_displacement.js';

// ── Equipment battle effects (extracted to attack_equipment_effects.ts) ──
import {
    computeFormationEquipmentLoss,
    processEquipmentTransfers,
    buildBattleEquipmentReport,
    type EquipmentTransferResult,
    type BattleEquipmentData,
} from './attack_equipment_effects.js';

// ── Battle report types (extracted to attack_resolution_types.ts) ──
import {
    type AttackResolutionOsidSnapEventType,
    type AttackResolutionOsidSnapEvent,
    type AttackResolutionOsidReport,
    type AttackOrderSkipReason,
    type DefenderContribution,
    type IntelConfidenceBand,
    type IntelFrictionLabel,
    type PublicIntelFrictionAnnotation,
    pushSnapEvent,
} from './attack_resolution_types.js';

// ── Morale absorption & homeland determination (extracted to attack_morale_absorption.ts) ──
import { evaluateAndApplyMoraleAbsorption } from './attack_morale_absorption.js';

// ── Resource aftermath: combat fatigue (extracted to attack_resource_aftermath.ts) ──
import { applyCombatFatigue } from './attack_resource_aftermath.js';

// ── Casualty calculation & distribution (extracted to attack_casualty_distribution.ts) ──
import {
    splitKiaWiaMia,
    computeFinalCasualties,
    computeAttackerCasualtyShares,
    attackerCasualtyRecord,
    computeDefenderCasualtySplit,
    distributeDefenderCasualties,
    buildDefenderContributions,
} from './attack_casualty_distribution.js';
import { applyMilitiaBattleCasualties, type MilitiaBattleCasualtyResult } from './militia_casualties.js';
import { militiaCasualtyRecordFields, noteMilitiaPartForTrace } from './militia_cas_op_attribution.js';
import { isSectorUnderOpsec } from './opsec_from_ops.js';
import { applyCellMilitiaFloor } from './hollow_defender_floor.js';

// ── Post-battle effects (extracted to attack_post_battle_effects.ts) ──
import { OFFICER_LOSS_OWN_SHARE } from './bot_constants.js';
import {
    applyExperienceGain,
    applyOfficerCasualtyLoss,
    primaryDefenderOfficerLossBasis,
    applyDisruptionFromOutcome,
    applyAmmoCrisisPyrrhicEffects,
    applyDefenderBattleAftermath,
    applyPostBattleMorale,
    COMMANDER_EXP_LOSS,
} from './attack_post_battle_effects.js';

// Backward-compat re-exports (types)
export type AttackOutcome = CombatOutcome;
export { getEquipmentRatio, getToTerrainDefenseMult };
export type { CombatOutcome };
export type { AttackResolutionOsidSnapEventType, AttackResolutionOsidSnapEvent, AttackResolutionOsidReport, DefenderContribution };
export { pushSnapEvent };

// Backward-compat re-exports for retreat/displacement (consumers may import from this file)
export { _findEmergencyRetreatOsid as findEmergencyRetreatOsid };
export { _displaceFormationsInEnemyTerritory as displaceFormationsInEnemyTerritory };

/**
 * ADR-0005 v2.2b: locate the active TG anchored on a specific brigade.
 *
 * Returns the first non-dissolved TG with `anchor_brigade_id === brigadeId`.
 * Iterates `tactical_groups` in strictCompare order for determinism.
 *
 * Only called when ENABLE_TG_COMBAT_SYNTHESIS is true; otherwise dormant.
 * Returns null when no TG matches — caller treats the attacker as a solo
 * physical brigade (v1 behavior).
 */

/**
 * ADR-0005 Phase 4 (Fix 4) — territory-revert support. True if a friendly NON-TG
 * brigade can hold `targetOsid` after a dissolved TG vacated it: i.e. an active
 * same-faction brigade sits on a 1-hop neighbor of `targetOsid` and is NOT currently
 * committed to any active TG (neither anchor nor donor). Such a brigade can occupy the
 * captured OSID, so the capture stands; otherwise the OSID reverts to contested.
 *
 * Deterministic: 1-hop neighbors are sorted (getTacticalAdjacentOsids), formations
 * iterated in sorted-key order, TG membership is a pure set lookup.
 * Only called when ENABLE_TG_COMBAT_SYNTHESIS is true (caller-gated).
 */
export function hasFriendlyNonTgHolder(
    state: GameState,
    targetOsid: string,
    friendlyFaction: FactionId,
    adjacency: Map<string, string[]>,
): boolean {
    const formations = state.military?.formations;
    if (!formations) return false;

    const neighbors = new Set(getTacticalAdjacentOsids(state, targetOsid, adjacency));
    if (neighbors.size === 0) return false;

    // Brigades currently committed to an active TG (anchors + donors) cannot hold —
    // they are the dissolving/dissolved force or pledged elsewhere.
    const tgCommitted = new Set<string>();
    const tgs = state.military?.tactical_groups ?? {};
    for (const id of Object.keys(tgs).sort(strictCompare)) {
        const tg = tgs[id];
        if (!tg || tg.status === 'dissolved') continue;
        tgCommitted.add(tg.anchor_brigade_id);
        for (const d of tg.donor_contributions) tgCommitted.add(d.brigade_id);
    }

    for (const id of Object.keys(formations).sort(strictCompare)) {
        const f = formations[id];
        if (!f || f.status !== 'active') continue;
        if (f.faction !== friendlyFaction) continue;
        if (!f.location_osid || !neighbors.has(f.location_osid)) continue;
        if (tgCommitted.has(f.id)) continue;          // committed to a TG → can't occupy
        if ((f.personnel ?? 0) < MIN_ATTACK_PERSONNEL) continue; // too weak to occupy
        return true;
    }
    return false;
}

/**
 * REASON-CODE INSTRUMENTATION (topic `battle_power`), PRUNED-AXIS-NOT-OP-ATTACKER (§370):
 * the attackers whose operation roster match is not a combat match under the flag (on the
 * roster, on no axis), and the battle's attacker power and ratio under the flag's rule.
 * Null when no attacker is affected. Observation only: `recompute` runs the force-power
 * arithmetic under a scoped flag override and writes nothing.
 */
function buildPrunedAxisLeakDebug(
    state: GameState,
    attackerFormations: FormationState[],
    defenderPower: number,
    effectiveAttackerPower: number,
    recompute: () => number,
): Record<string, unknown> | null {
    const brigades: Array<Record<string, unknown>> = [];
    for (const attacker of attackerFormations) {
        const roster = findBrigadeOperationAnywhere(state, attacker.id);
        if (!roster || findBrigadeCombatOperationAnywhere(state, attacker.id, true)) continue;
        brigades.push({
            brigade_id: attacker.id,
            operation_id: `${roster.corps_id}:${roster.op.name}:t${roster.op.started_turn}`,
            operation_phase: roster.op.phase,
            execution_mult: roster.op.phase === 'execution'
                ? clampExecutionAttackPowerMult(roster.op.execution_attack_power_mult)
                : 1,
        });
    }
    // A tactical-group donor on no axis reaches the anchor's power through its own op multiplier,
    // so the power is recomputed for every battle and a change alone is also reported.
    const powerWithout = recompute();
    if (brigades.length === 0 && powerWithout === effectiveAttackerPower) return null;
    return {
        brigades,
        attacker_power: effectiveAttackerPower,
        attacker_power_without: powerWithout,
        power_ratio_without: defenderPower <= 0 ? 10 : powerWithout / defenderPower,
    };
}

/**
 * CAS-REPORT §15: personnel an attacker can actually lose in one battle. Its own
 * personnel above MIN_COMBAT_PERSONNEL; a TG anchor adds each donor's remaining loan,
 * bounded by that donor's own room above the floor (Hard Invariant #5).
 */
function attackerRemovablePersonnel(state: GameState, attacker: FormationState): number {
    let room = Math.max(0, (attacker.personnel ?? 0) - MIN_COMBAT_PERSONNEL);
    if (ENABLE_TG_COMBAT_SYNTHESIS) {
        const tg = findTgForAnchor(state, attacker.id);
        for (const donorContrib of tg?.donor_contributions ?? []) {
            const donor = state.military.formations[donorContrib.brigade_id];
            if (!donor) continue;
            const loanRoom = Math.max(0, donorContrib.personnel_lent - donorContrib.casualties_so_far);
            room += Math.min(loanRoom, Math.max(0, (donor.personnel ?? 0) - MIN_COMBAT_PERSONNEL));
        }
    }
    return room;
}

function getIntelConfidenceBand(confidence: number): IntelConfidenceBand {
    if (confidence < 1 / 3) return 'low';
    if (confidence < 2 / 3) return 'medium';
    return 'high';
}

function buildPublicIntelFrictionAnnotation(
    confidence: number,
    attackerPowerMult: number,
    defenderPowerMult: number,
    attackerCasualtyMult: number,
): PublicIntelFrictionAnnotation | undefined {
    const labels: IntelFrictionLabel[] = [];
    if (attackerPowerMult < 1) labels.push('stale_intel');
    if (defenderPowerMult > 1) labels.push('defender_opsec');
    if (attackerCasualtyMult > 1) labels.push('ambush_risk');
    if (labels.length === 0) return undefined;
    return {
        labels,
        ...(attackerPowerMult < 1 ? { attacker_confidence_band: getIntelConfidenceBand(confidence) } : {}),
    };
}

// ═══════════════════════════════════════════════════════════════════════════
// Resolver-only constants
// ═══════════════════════════════════════════════════════════════════════════

// MORALE_ABSORPTION_CAS_MULT moved to attack_morale_absorption.ts

// SECTOR_COVERAGE_PENALTY removed — replaced by distance-weighted reactive defense (n666).
// SECTOR_ROUT_* and EMERGENCY_RETREAT_* constants moved to attack_retreat_displacement.ts

// KIA_FRACTION, WIA_FRACTION, MIA_FRACTION moved to attack_casualty_distribution.ts

// Equipment loss rates moved to attack_equipment_effects.ts

// Experience constants + COMMANDER_EXP_LOSS moved to attack_post_battle_effects.ts

// Defeat/displacement helpers, terrain helpers, retreat/displacement functions
// moved to attack_retreat_displacement.ts — imported above.

// Types and pushSnapEvent imported from attack_resolution_types.ts above.

/**
 * Fall-1995 mechanic E-A4: cascade trigger writer.
 *
 * When OSID `targetOsid` flips from `prevController` to a new faction in
 * turn T, every front-edge-adjacent OSID Y still owned by `prevController`
 * receives a 1-turn defender-power penalty applied in turn T+1.
 *
 * Models the counter-clockwise collapse pattern in VRS 2nd Krajina Corps
 * Sept 1995: adjacent-OSID loss demoralizes/destabilizes the remaining
 * defenders before they can entrench or reposition.
 *
 * Determinism: adjacent OSIDs are iterated in sorted order via strictCompare.
 * GC: `cleanupExpiredEventModifiers` (in active_modifiers.ts) drops entries
 *   when `expires_turn <= currentTurn`. The reader filter
 *   `getCascadePenaltyForOsid` uses `expires_turn > currentTurn`, so
 *   `expires_turn = turn + 2` means the penalty is active exactly on
 *   turn `turn+1` and is GC'd at start of turn `turn+2`.
 * Byte-stability: writes only on a flip with a non-null `prevController`.
 *
 * Singular ownership: this writer is the only path that emits cascade entries
 * for E-A4. Reader: `getCascadePenaltyForOsid` (active_modifiers.ts) consumed
 * in `computeDefenderPowerBreakdown` (combat_math.ts).
 *
 * See docs/40_reports/proposals/20260523_ENGINE_SYNTHESIS_FALL_1995.md §3 E-A4.
 *
 * Exported for unit-test isolation; production caller is the OSID-flip site
 * in `resolveAttackOrdersOsid` below.
 */
export function emitCascadePenaltiesOnFlip(
    state: GameState,
    targetOsid: string,
    prevController: FactionId | null,
    adjacency: ReadonlyMap<string, readonly string[]> | Map<string, string[]>,
    multiplier: number = 0.85,
): void {
    if (!prevController) return;
    const currentTurn = state.meta?.turn ?? 0;
    const neighbors = adjacency.get(targetOsid) ?? [];
    const sortedNeighbors = [...neighbors].sort(strictCompare);
    const pcMap = state.political?.political_controllers ?? {};
    const penaltyList = (state.military.cascade_penalties ??= []);
    for (const neighborOsid of sortedNeighbors) {
        if (neighborOsid === targetOsid) continue;
        if (pcMap[neighborOsid] !== prevController) continue;
        penaltyList.push({
            osid: neighborOsid,
            multiplier,
            expires_turn: currentTurn + 2,
        });
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// Main resolver
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Resolve all brigade attack orders (target = OSID) for one turn.
 * Mutates state: political_controllers, formations, casualty_ledger.
 * Clears brigade_attack_orders. At most one OSID control flip per attack.
 */
export function resolveAttackOrdersOsid(
    state: GameState,
    edges: EdgeRecord[],
    reverseMap: OperationalToCanonicalReverseMap,
    terrainData?: TerrainScalarsData | null,
    supplyStateByOsid?: SupplyStateByOsidReport | null,
    osidPopulationMap?: OsidPopulationMap | null,
    ethnicComposition?: OsidEthnicComposition | null,
    preComputedAdjacency?: ReadonlyMap<string, readonly string[]>,
): AttackResolutionOsidReport {
    const report: AttackResolutionOsidReport = {
        orders_processed: 0,
        unique_attack_targets: 0,
        flips_applied: 0,
        casualty_attacker: 0,
        casualty_defender: 0,
        orders_by_faction: {},
        orders_seen_by_brigade: {},
        engaged_formation_ids: [],
        snap_events: [],
        snap_event_counts: {},
        skipped_attack_orders: [],
        battles: []
    };
    const currentTurn = state.meta?.turn ?? 0;
    const observeOwnership = isReasonCodeTopicEnabled('operation_capture_ownership');
    const initialOwnerInventory = observeOwnership
        ? Object.entries(state.military.brigade_attack_order_owners ?? {}).sort(([a], [b]) => strictCompare(a, b)).map(([brigadeId, owner]) => {
            return { brigade_id: brigadeId, final_target: state.military.brigade_attack_orders?.[brigadeId as FormationId] ?? null, ...owner };
        })
        : [];
    if (observeOwnership) emitOperationCaptureOwnershipRecord({ kind: 'resolver_pass_start', turn: currentTurn, owner_inventory: initialOwnerInventory });
    const emitOwnershipPassEnd = (terminal: string): void => {
        if (!observeOwnership) return;
        emitOperationCaptureOwnershipRecord({ kind: 'resolver_pass_end', turn: currentTurn, terminal, orders_processed: report.orders_processed, flips_applied: report.flips_applied });
    };

    // COHA suppresses combat, except for the one authored Vlašić operation
    // window. Generic and unrelated orders remain auditable and are consumed.
    if (state.military.event_flags?.coha_active === true) {
        report.combat_suppressed_reason = 'coha_ceasefire';
        report.operation_lifecycle_paused_reason = 'coha_ceasefire';
        const suppressedOrders = state.military.brigade_attack_orders ?? {};
        const permittedOrders: Record<FormationId, Osid> = {};
        for (const brigadeId of Object.keys(suppressedOrders).sort(strictCompare) as FormationId[]) {
            const target = suppressedOrders[brigadeId];
            if (!target) continue;
            if (isVlasicCohaExceptionAttackOrder(state, brigadeId, target)) {
                permittedOrders[brigadeId] = target;
                continue;
            }
            (report.orders_seen_by_brigade ??= {})[brigadeId] = target;
            (report.suppressed_attack_orders ??= []).push({
                brigade_id: brigadeId,
                target_osid: target,
                reason: 'coha_ceasefire',
            });
            const faction = state.military.formations?.[brigadeId]?.faction;
            if (faction) {
                report.orders_by_faction[faction] = (report.orders_by_faction[faction] ?? 0) + 1;
            }
        }
        state.military.brigade_attack_orders = Object.keys(permittedOrders).length > 0
            ? permittedOrders
            : undefined;
        pruneAttackOrderOwners(state);
        if (Object.keys(permittedOrders).length === 0) { emitOwnershipPassEnd('coha_suppressed'); return report; }
    }

    // The October 1995 general ceasefire suppresses combat for every bound faction like the COHA
    // above, with explicit receipts so causality diagnostics never infer a missing attempt
    // (council fix 3; oct1995_ceasefire.ts). Inert unless the ceasefire flag is set.
    if (isOct1995CeasefireInForce(state)) {
        const orders = state.military.brigade_attack_orders ?? {};
        const permittedOrders: Record<FormationId, Osid> = {};
        let suppressedAny = false;
        for (const brigadeId of Object.keys(orders).sort(strictCompare) as FormationId[]) {
            const target = orders[brigadeId];
            if (!target) continue;
            const faction = state.military.formations?.[brigadeId]?.faction;
            if (!isFactionBoundByOct1995Ceasefire(state, faction)
                || isOct1995CeasefireStandDownAttackOrder(state, brigadeId, target)) {
                permittedOrders[brigadeId] = target;
                continue;
            }
            suppressedAny = true;
            (report.orders_seen_by_brigade ??= {})[brigadeId] = target;
            (report.suppressed_attack_orders ??= []).push({
                brigade_id: brigadeId,
                target_osid: target,
                reason: 'oct1995_ceasefire',
            });
            if (faction) {
                report.orders_by_faction[faction] = (report.orders_by_faction[faction] ?? 0) + 1;
            }
        }
        if (suppressedAny) report.combat_suppressed_reason ??= 'oct1995_ceasefire';
        state.military.brigade_attack_orders = Object.keys(permittedOrders).length > 0
            ? permittedOrders
            : undefined;
        pruneAttackOrderOwners(state);
        if (Object.keys(permittedOrders).length === 0) { emitOwnershipPassEnd('oct1995_ceasefire_suppressed'); return report; }
    }

    const terrainMultByOsid = buildTerrainMultByOsid(reverseMap, terrainData);
    const slopeByOsid = buildSlopeByOsid(reverseMap, terrainData);

    const startDate = state.meta?.scenario_start_date;

    const orders = state.military.brigade_attack_orders;
    const adjacency = (preComputedAdjacency as Map<Osid, Osid[]>) ?? buildOsidAdjacency(edges);
    const fmts = state.military.formations ?? {};
    const allFormations = Object.keys(fmts).sort(strictCompare).map(k => fmts[k]!);

    // Lazy per-faction friendly sets for direction-aware retreat
    const friendlyCache = new Map<string, Set<string>>();
    const getFriendlyForFaction = (fac: string): Set<string> => {
        let s = friendlyCache.get(fac);
        if (!s) {
            const pc = state.political?.political_controllers ?? {};
            s = buildFriendlySet(pc, fac);
            friendlyCache.set(fac, s);
        }
        return s;
    };
    if (!orders || typeof orders !== 'object') {
        clearAttackOrderOwners(state);
        // No orders this turn — still run displacement pass so formations left in enemy territory from a previous turn are fixed
        for (const f of allFormations) {
            if (!f || f.status !== 'active') continue;
            const loc = (f as { location_osid?: string }).location_osid;
            if (!loc) continue;
            const factionId = f.faction;
            const noOrdersController = getPoliticalControllerOSID(state, loc, reverseMap);
            if (noOrdersController === factionId) continue;
            const otherFormation = f as FormationState & { location_osid?: string; fallback_osid?: string };
            const retreatDests = getFriendlyRetreatDestinations(state, otherFormation, adjacency, reverseMap);
            const dest = retreatDests[0];
            if (dest != null) {
                relocateFormationAfterCombat(state, otherFormation, dest);
                resetFormationEntrenchment(otherFormation);
            } else if (holdsInAlliedCell(state, factionId, noOrdersController)) {
                // ALLIED-CELL-NO-FORCED-RETREAT (opt-in): an allied cell is legal ground; stay.
            } else {
                forceRetreatWithPenalties(state, otherFormation, reverseMap, loc, { adjacency, friendlyOsids: getFriendlyForFaction(factionId) });
            }
        }
        emitOwnershipPassEnd('no_orders');
        return report;
    }

    const formationIds = Object.keys(orders).sort(strictCompare) as FormationId[];
    const targetToAttackers = new Map<Osid, FormationId[]>();
    // Opt-in phase gate (operation_phase_gate.ts): the FINAL consumer refuses capture orders onto a
    // gated objective of a still-holding axis regardless of which writer produced the order.
    const phaseGateActive = anyOperationHasPhaseGate(state);
    const heldCaptureOrders: Array<{ brigadeId: FormationId; target: string }> = [];
    for (const fid of formationIds) {
        const target = orders[fid] as string | undefined;
        if (!target) continue;
        if (phaseGateActive && isHeldCaptureOrder(state, fid, target)) {
            heldCaptureOrders.push({ brigadeId: fid, target });
            (report.orders_seen_by_brigade ??= {})[fid] = target as Osid;
            continue;
        }
        const list = targetToAttackers.get(target) ?? [];
        list.push(fid);
        targetToAttackers.set(target, list);
        (report.orders_seen_by_brigade ??= {})[fid] = target as Osid;
    }
    const targetOsids = Array.from(targetToAttackers.keys()).sort(strictCompare);
    report.unique_attack_targets = targetOsids.length;
    // A sector's mobile reserves cannot answer separate axes of the same
    // operation at full strength in the same week. Count only current,
    // executable axis objectives with a physically adjacent attacker; a
    // planning axis or a paper objective does not dilute the defense.
    const sectorAxesByOperation = new Map<CorpsOperation, Map<string, Set<string>>>();
    const targetOperationSector = new Map<Osid, { operation: CorpsOperation; sectorId: string }>();
    for (const target of targetOsids) {
        const controller = getPoliticalControllerOSID(state, target, reverseMap);
        if (!controller) continue;
        const sector = findSectorForEnemyOsid(state, target, controller);
        if (!sector) continue;
        for (const brigadeId of targetToAttackers.get(target) ?? []) {
            const brigade = fmts[brigadeId];
            if (!brigade || brigade.status !== 'active' || brigade.faction === controller) continue;
            if (!brigade.location_osid || !getTacticalAdjacentOsids(state, brigade.location_osid as Osid, adjacency).includes(target)) continue;
            if (isRbihHrhbCombatBlocked(state, brigade.faction, controller)) continue;
            const match = findBrigadeOperationAnywhere(state, brigadeId);
            if (!match || match.op.phase !== 'execution' || match.op.type !== 'sector_attack') continue;
            const axis = getBrigadeAxis(match.op, brigadeId);
            if (!axis || axis.status !== 'executing' || axis.objectives[axis.current_objective_index] !== target) continue;
            let sectors = sectorAxesByOperation.get(match.op);
            if (!sectors) {
                sectors = new Map();
                sectorAxesByOperation.set(match.op, sectors);
            }
            let axes = sectors.get(sector.sector_id);
            if (!axes) {
                axes = new Set();
                sectors.set(sector.sector_id, axes);
            }
            axes.add(axis.axis_id);
            targetOperationSector.set(target, { operation: match.op, sectorId: sector.sector_id });
            break;
        }
    }
    for (const fid of formationIds) {
        const f = state.military.formations?.[fid];
        if (!f) continue;
        const fac = f.faction as string;
        report.orders_by_faction[fac] = (report.orders_by_faction[fac] ?? 0) + 1;
    }

    const recordSkippedOrder = (
        brigadeId: FormationId,
        targetOsid: Osid,
        reason: AttackOrderSkipReason,
        locationOsid?: string,
        targetController?: FactionId | null,
    ): void => {
        (report.skipped_attack_orders ??= []).push({
            brigade_id: brigadeId,
            target_osid: targetOsid,
            reason,
            ...(locationOsid ? { location_osid: locationOsid } : {}),
            ...(targetController !== undefined ? { target_controller: targetController } : {}),
        });
    };

    for (const held of heldCaptureOrders) {
        recordSkippedOrder(held.brigadeId, held.target as Osid, 'capture_phase_held');
    }

    if (!state.military.casualty_ledger) {
        const factionIds = (state.factions ?? []).map(f => f.id);
        state.military.casualty_ledger = initializeCasualtyLedger(factionIds);
    }

    for (const targetOsid of targetOsids) {
        const attackerIds = targetToAttackers.get(targetOsid)!;
        if (attackerIds.length === 0) continue;

        const attackerFormations: FormationState[] = [];
        for (const attackerId of attackerIds) {
            const formation = state.military.formations?.[attackerId];
            if (!formation || formation.status !== 'active') {
                recordSkippedOrder(attackerId, targetOsid, 'missing_or_inactive_formation');
                continue;
            }
            const loc = (formation as { location_osid?: string }).location_osid;
            if (!loc) {
                recordSkippedOrder(attackerId, targetOsid, 'no_location');
                continue;
            }
            const neighbors = getTacticalAdjacentOsids(state, loc as Osid, adjacency);
            if (!neighbors.includes(targetOsid)) {
                recordSkippedOrder(attackerId, targetOsid, 'not_tactically_adjacent', loc);
                continue;
            }
            attackerFormations.push(formation);
        }
        attackerFormations.sort((a, b) => strictCompare(a.id, b.id));
        if (attackerFormations.length === 0) continue;

        const firstAttacker = attackerFormations[0]!;
        const attackerOperationMatches = new Map(attackerFormations.map((attacker) => [
            attacker.id,
            findBrigadeCombatOperationAnywhere(state, attacker.id),
        ]));
        const firstAttackerPreBattleOsid = firstAttacker.location_osid;
        const attackerFaction = firstAttacker.faction;

        // Safety gate: suppress HRHB↔RBiH combat when mobilizing, ceasefire-active, or
        // post-Washington. Belt-and-suspenders if an order slips through upstream.
        const targetController = getPoliticalControllerOSID(state, targetOsid, reverseMap);
        if (isRbihHrhbCombatBlocked(state, attackerFaction, targetController)) {
            for (const attacker of attackerFormations) {
                recordSkippedOrder(attacker.id, targetOsid, 'alliance_blocked', attacker.location_osid, targetController);
            }
            continue;
        }

        const defenderFormations = (allFormations as FormationState[])
            .filter(f => f.status === 'active' && (f as { location_osid?: string }).location_osid === targetOsid && f.faction !== attackerFaction)
            .sort((a, b) => strictCompare(a.id, b.id));
        const controller = targetController;
        const isEnemyControlled = controller !== null && controller !== attackerFaction;

        let defenderPower: number;
        let defenderFormation: FormationState | null = null;
        let isSectorCoverageDefense = false;
        let sectorDefenseBrigades: FormationState[] | null = null;
        // Per-brigade reactive weights for distance-weighted casualty distribution
        let sectorBrigadeWeights: Map<FormationId, number> | null = null;
        // Per-brigade metadata for defender contribution records (Layer C)
        let sectorBrigadeMeta: Map<FormationId, { hops: number; isHome: boolean }> | null = null;
        // Phase B: sub-segment responsible for defending this OSID
        let defendingSubSegmentId: string | undefined;
        let defendingSectorId: string | undefined;
        // REASON-CODE INSTRUMENTATION (topic `battle_power`) — DECLARATIONS ONLY.
        // These mirror locals that already exist inside the sector-defence branch
        // below. Hoisting the declaration lets the battle record read them without
        // moving a single assignment or branch: each is written in exactly the place
        // its original is computed, and read only where the record is constructed.
        // Nothing the sim decides reads them, and on a default run nothing reads them
        // at all.
        let dbgDefenderPowerPath: 'sector' | 'osid_brigades' | 'non_enemy_osid' | 'militia_only' = 'militia_only';
        let dbgDefenderPhysicalPower = 0;
        let dbgDefenderReactiveResponse = 0;
        let dbgMinFloorApplied = false;
        let dbgSectorStance: string | null = null;
        const artSuppression = getArtillerySuppression(attackerFormations, attackerFaction, state);
        const ethBonus = (d: FormationState) => getEthnicDefenseBonus(getCoEthnicShare(targetOsid, d.faction, ethnicComposition));
        const pc = state.political?.political_controllers ?? {};
        const localMilitiaDefensePower = computeMilitiaDefensePower(osidPopulationMap?.get(targetOsid));

        // ── Distance-weighted sector defense model ───────────────────
        // Physical defenders at the OSID fight at full power.
        // Sector reserves contribute proportional to BFS distance through
        // friendly territory + home-municipality motivation bonus.
        // Casualties distributed by the same weights.
        if (isEnemyControlled) {
            const sector = findSectorForEnemyOsid(state, targetOsid, controller);
            defendingSectorId = sector?.sector_id;
            // Phase B: identify which sub-segment is responsible for this OSID
            const defendingSubSeg = sector ? findSubSegmentForOsid(sector, targetOsid) : undefined;
            defendingSubSegmentId = defendingSubSeg?.sub_segment_id;
            const sectorBrigades = collectSectorDefenseBrigades(
                state, sector, targetOsid, controller!, adjacency, defenderFormations,
            );
            if (sectorBrigades.length > 0) {
                const { primary, totalPower } = rankDefendersByPower(sectorBrigades, state, targetOsid, terrainMultByOsid, artSuppression, supplyStateByOsid, ethBonus);
                // Fable consult 7 bound: seam brigades only add; the cap and floor average the owning roster.
                const averageRoster = collectAverageDefenseRoster(state, sector, targetOsid, controller!, adjacency, defenderFormations, sectorBrigades);
                const avgBrigadePower = averageRoster
                    ? rankDefendersByPower(averageRoster, state, targetOsid, terrainMultByOsid, artSuppression, supplyStateByOsid, ethBonus).totalPower / averageRoster.length
                    : totalPower / sectorBrigades.length;
                const targetMun = munFromOsid(targetOsid);

                // Single-pass: compute per-brigade power, distance weight, and accumulate
                let physicalPower = 0;
                let effectiveReserves = 0;
                let contributingBrigadeCount = 0;
                const brigadeWeights = new Map<FormationId, number>();
                const brigadeMeta = new Map<FormationId, { hops: number; isHome: boolean }>();
                for (const b of sectorBrigades) {
                    const locOsid = (b as { location_osid?: string }).location_osid ?? '';
                    const bPower = computeDefenderPower(state, b, targetOsid as Osid, terrainMultByOsid, artSuppression, supplyStateByOsid, ethBonus(b));
                    const homeMun = munFromOsid((b as { home_osid?: string }).home_osid ?? '');
                    const isHome = !!(homeMun && homeMun === targetMun);
                    const homeBonus = isHome ? HOME_DEFENSE_REACTIVE_BONUS : 1.0;

                    if (locOsid === targetOsid) {
                        // Physical defenders: full power, weight = 1.0 × homeBonus
                        physicalPower += bPower;
                        brigadeWeights.set(b.id, bPower * homeBonus);
                        brigadeMeta.set(b.id, { hops: 0, isHome });
                        if (bPower * homeBonus > 0) contributingBrigadeCount += 1;
                    } else {
                        // Reserve: distance-weighted contribution
                        const hops = bfsDistanceFriendly(locOsid, targetOsid, adjacency, pc, controller!);
                        const distWeight = getReactiveDistanceWeight(hops);
                        const contribution = bPower * distWeight * homeBonus;
                        effectiveReserves += contribution;
                        brigadeWeights.set(b.id, contribution);
                        brigadeMeta.set(b.id, { hops, isHome });
                        if (contribution > 0) contributingBrigadeCount += 1;
                    }
                }

                // Apply sector stance reactive bonus (Layer B)
                const stanceReactiveBonus = SECTOR_STANCE_REACTIVE_BONUS[sector?.sector_stance ?? 'defend'];
                const commitment = targetOperationSector.get(targetOsid);
                const simultaneousAxes = commitment && commitment.sectorId === sector?.sector_id
                    ? (sectorAxesByOperation.get(commitment.operation)?.get(commitment.sectorId)?.size ?? 1)
                    : 1;
                const boostedReserves = effectiveReserves * stanceReactiveBonus / simultaneousAxes;

                // Cap reactive response proportional to attack size
                const avgReactivePower = avgBrigadePower;
                const reactiveResponse = Math.min(
                    boostedReserves,
                    attackerFormations.length * avgReactivePower * REACTIVE_DEFENSE_RATIO
                );
                defenderPower = physicalPower + reactiveResponse;
                const minFloor = avgReactivePower * MIN_DEFENSE_FLOOR_FRACTION;
                // REASON-CODE INSTRUMENTATION (topic `battle_power`): capture the
                // floor comparison BEFORE the Math.max collapses it. Read-only —
                // the comparison below is the engine's, unchanged.
                dbgMinFloorApplied = contributingBrigadeCount > 0 && minFloor > defenderPower;
                defenderPower = applyMinimumSectorDefenseFloor(
                    defenderPower,
                    minFloor,
                    contributingBrigadeCount,
                );
                // P3 (§543.3, AWWV_HOLLOW_DEFENDER_MILITIA_FLOOR): ON floors a held cell too.
                defenderPower = applyCellMilitiaFloor(defenderPower, localMilitiaDefensePower, defenderFormations.length > 0);
                // REASON-CODE INSTRUMENTATION (topic `battle_power`): mirror the
                // decomposition out of this block's scope. No engine value changes.
                dbgDefenderPowerPath = 'sector';
                dbgDefenderPhysicalPower = physicalPower;
                dbgDefenderReactiveResponse = reactiveResponse;
                dbgSectorStance = sector?.sector_stance ?? null;
                // A sector roster may contain only unreachable formations. Their
                // zero weighted contribution must not make them the physical
                // defender or route militia casualties into remote brigades.
                if (contributingBrigadeCount > 0) {
                    // Power/caps/floors above still use the nominal full roster.
                    // N5 (2026-11-16): the primary defender (who carries the defender-only
                    // aftermath) is the brigade in the cell with the largest weight, else the
                    // largest weighted contributor; ties by fewer hops, then id. It used to be
                    // the nominally strongest contributor, so a strong brigade five hops away
                    // took the defeat effects while the brigade in contact took none.
                    const hopsById = new Map<string, number>();
                    for (const [id, meta] of brigadeMeta) hopsById.set(id, meta.hops);
                    const eligiblePrimary = selectWeightedPrimaryDefender(sectorBrigades, brigadeWeights, hopsById);
                    defenderFormation = eligiblePrimary ?? primary;
                    isSectorCoverageDefense = true;
                    sectorDefenseBrigades = sectorBrigades;
                    sectorBrigadeWeights = brigadeWeights;
                    sectorBrigadeMeta = brigadeMeta;
                } else {
                    defenderFormation = null;
                    isSectorCoverageDefense = false;
                    sectorDefenseBrigades = null;
                    sectorBrigadeWeights = null;
                    sectorBrigadeMeta = null;
                }
            } else if (defenderFormations.length > 0) {
                // Brigade at OSID but not in any sector (edge case: garrison, enclave)
                const { primary, totalPower } = rankDefendersByPower(defenderFormations, state, targetOsid, terrainMultByOsid, artSuppression, supplyStateByOsid, ethBonus);
                defenderPower = applyCellMilitiaFloor(totalPower, localMilitiaDefensePower, true);
                // REASON-CODE INSTRUMENTATION (topic `battle_power`): no sector, so the
                // whole denominator is physical — there is no reactive term to report.
                dbgDefenderPowerPath = 'osid_brigades';
                dbgDefenderPhysicalPower = totalPower;
                defenderFormation = primary;
                // Populate sector defense data for proportional casualty distribution
                if (defenderFormations.length > 1) {
                    sectorDefenseBrigades = defenderFormations;
                    const totalPers = defenderFormations.reduce((s, b) => s + (b.personnel ?? 0), 0);
                    sectorBrigadeWeights = new Map<FormationId, number>();
                    sectorBrigadeMeta = new Map<FormationId, { hops: number; isHome: boolean }>();
                    for (const b of defenderFormations) {
                        const pers = b.personnel ?? 0;
                        sectorBrigadeWeights.set(b.id, totalPers > 0 ? pers / totalPers : 1 / defenderFormations.length);
                        sectorBrigadeMeta.set(b.id, { hops: 0, isHome: false });
                    }
                }
            } else {
                // Truly undefended: no sector, no brigade — militia ghost only
                defenderPower = localMilitiaDefensePower;
            }
        } else if (defenderFormations.length > 0) {
            // Non-enemy OSID with defenders (shouldn't happen, but safe fallback)
            const { primary, totalPower } = rankDefendersByPower(defenderFormations, state, targetOsid, terrainMultByOsid, artSuppression, supplyStateByOsid, ethBonus);
            defenderPower = totalPower;
            // REASON-CODE INSTRUMENTATION (topic `battle_power`): as above — all physical.
            dbgDefenderPowerPath = 'non_enemy_osid';
            dbgDefenderPhysicalPower = totalPower;
            defenderFormation = primary;
            // Populate sector defense data for proportional casualty distribution
            if (defenderFormations.length > 1) {
                sectorDefenseBrigades = defenderFormations;
                const totalPers = defenderFormations.reduce((s, b) => s + (b.personnel ?? 0), 0);
                sectorBrigadeWeights = new Map<FormationId, number>();
                sectorBrigadeMeta = new Map<FormationId, { hops: number; isHome: boolean }>();
                for (const b of defenderFormations) {
                    const pers = b.personnel ?? 0;
                    sectorBrigadeWeights.set(b.id, totalPers > 0 ? pers / totalPers : 1 / defenderFormations.length);
                    sectorBrigadeMeta.set(b.id, { hops: 0, isHome: false });
                }
            }
        } else {
            for (const attacker of attackerFormations) {
                recordSkippedOrder(
                    attacker.id,
                    targetOsid,
                    'not_enemy_controlled_without_defenders',
                    attacker.location_osid,
                    targetController,
                );
            }
            continue;
        }

        // ── Enclave garrison bonus ──────────────────────────────────────
        // Organized civilian defense (TDF, Patriotic League, police, volunteers)
        // fights alongside regular brigades in besieged enclaves.
        // Added to ALL defense paths — even ghost militia gets reinforced.
        const garrisonPower = getEnclaveGarrisonPower(
            state, targetOsid, osidPopulationMap?.get(targetOsid) ?? 0, attackerFaction
        );
        defenderPower += garrisonPower;
        // COLLAPSE PHASE IV-e — combat consumer (own-OSID-only defender degradation).
        // A chronically-collapsed defender OSID is materially weaker on its OWN ground:
        // scale the assembled defenderPower by this OSID's collapse supply_mult floor
        // (read from capacity_modifiers.by_sid[targetOsid] — own-OSID only, NO edge
        // read, so the §6 edge-min residual stays inert). This DEGRADES the collapsing
        // faction's own defender so its OSID can fall through the normal one-flip
        // combat path; it never aids the attacker and never flips control directly.
        // Default 1.0 (no-op) when collapse is OFF (nothing written) or for any
        // enclave OSID (G1 keeps enclaves out of by_sid) → byte-identical baseline.
        // Applied ONCE per battle here (per-OSID), not per-brigade. Stacks on IV-c+IV-d.
        defenderPower *= getCollapseDefenderMultiplier(state, targetOsid);
        defenderPower *= getPostWashingtonJointPressureMultiplier(state, controller, attackerFaction, targetOsid);

        const battleSnapEvents: AttackResolutionOsidSnapEvent[] = [];

        // Snap: Last Stand — defender has no friendly adjacent OSID to retreat to
        let lastStandCasMult = 1;
        let defenderAftermathEntries: Array<{ formation: FormationState; casualties: number }> = [];
        let defenderAftermathFormations: FormationState[] = [];
        if (defenderFormation) {
            const retreatDests = getFriendlyRetreatDestinations(state, defenderFormation, adjacency, reverseMap);
            if (retreatDests.length === 0) {
                defenderPower *= 1.5;
                lastStandCasMult = 2;
                const ev: AttackResolutionOsidSnapEvent = {
                    snap_type: 'last_stand',
                    trigger_phase: 'pre_battle',
                    attacker_brigade: firstAttacker.id,
                    target_osid: targetOsid,
                    affected_formation: defenderFormation.id,
                    description: 'Defender has no valid retreat; defensive power and casualty intensity increased.',
                    effects: { defender_power_mult: 1.5, casualty_mult: 2 },
                };
                battleSnapEvents.push(ev);
                pushSnapEvent(report, ev);
            }
        }

        const targetSlope = slopeByOsid[targetOsid] ?? 0;
        const seasonal = getSeasonalModifiers(currentTurn, startDate, targetSlope);
        const targetTerrainMult = terrainMultByOsid[targetOsid] ?? 1.0;
        const opMatch = attackerOperationMatches.get(firstAttacker.id);
        const firepowerDeficitMult = getAttackerFirepowerDeficitMult(
            state, attackerFormations,
            sectorDefenseBrigades ?? (defenderFormation ? [defenderFormation] : []),
            sectorDefenseBrigades && sectorBrigadeMeta
                ? new Map(Array.from(sectorBrigadeMeta, ([id, meta]) => [id, meta.hops] as [string, number]))
                : null,
        );
        const attackerPower = computeAttackForcePower(
            state, attackerFormations, targetOsid, adjacency, targetTerrainMult,
            seasonal.attack_mult, supplyStateByOsid, undefined, firepowerDeficitMult,
        );
        defenderPower *= seasonal.defense_mult;
        const attackerIntelConfidence = getAttackIntelConfidence(
            state,
            firstAttacker.location_osid ?? '',
            defendingSectorId,
            targetOsid,
        );
        // OPSEC-STALE-POSITIONAL-IDS (opsec_from_ops.ts): OFF is `(opsec_sectors ?? []).includes(id)`,
        // the same value the three reads below took before (nothing here writes the list).
        const defenderOpsecActive = defendingSectorId ? isSectorUnderOpsec(state, defendingSectorId) : false;
        const intelFriction = getIntelExecutionFrictionMultipliers(
            attackerIntelConfidence,
            defenderOpsecActive,
        );
        // Ambush-DEPTH amplifier (default OFF): only compute a non-zero depth when the
        // nested sub-flag is on. Flag-off ⇒ depthFactor 0 ⇒ byte-identical to baseline.
        const ambushDepthFactor = isIntelAmbushDepthEnabled()
            ? getAmbushDepthFactor(state, firstAttacker.location_osid ?? '', defendingSectorId, targetOsid)
            : 0;
        const intelAmbushAttackerCasualtyMult = getIntelAmbushAttackerCasualtyMult(
            attackerIntelConfidence,
            defenderOpsecActive,
            ambushDepthFactor,
        );
        const intelAmbushDefenderCasualtyMult = getIntelAmbushDefenderCasualtyMult(
            attackerIntelConfidence,
            defenderOpsecActive,
            ambushDepthFactor,
        );
        const effectiveAttackerPower = attackerPower * intelFriction.attackerPowerMult;
        defenderPower *= intelFriction.defenderPowerMult;
        const executionFriction = buildPublicIntelFrictionAnnotation(
            attackerIntelConfidence,
            intelFriction.attackerPowerMult,
            intelFriction.defenderPowerMult,
            intelAmbushAttackerCasualtyMult,
        );

        const powerRatio = defenderPower <= 0 ? 10 : effectiveAttackerPower / defenderPower;
        // REASON-CODE INSTRUMENTATION (topic `battle_power`), PRUNED-AXIS-NOT-OP-ATTACKER (§370):
        // attackers on an operation's roster but on none of its axes, and the attacker power
        // recomputed under the flag's rule. Taken here, before casualties change any personnel.
        // Absent on a default run.
        const dbgPrunedAxisLeak = isReasonCodeTopicEnabled('battle_power')
            ? buildPrunedAxisLeakDebug(state, attackerFormations, defenderPower, effectiveAttackerPower, () => withPrunedAxisNotOpAttacker(true, () => computeAttackForcePower(
                state, attackerFormations, targetOsid, adjacency, targetTerrainMult,
                seasonal.attack_mult, supplyStateByOsid, undefined, firepowerDeficitMult,
            )) * intelFriction.attackerPowerMult)
            : null;
        // Snap: Surrender Cascade
        const surrenderCascade = defenderFormation !== null
            && (defenderFormation.cohesion ?? 60) < 10
            && powerRatio > 2.5;
        if (surrenderCascade && defenderFormation) {
            const ev: AttackResolutionOsidSnapEvent = {
                snap_type: 'surrender_cascade',
                trigger_phase: 'pre_battle',
                attacker_brigade: firstAttacker.id,
                target_osid: targetOsid,
                affected_formation: defenderFormation.id,
                description: 'Defender cohesion collapsed under overwhelming assault; surrender cascade triggered.',
                effects: { retreat_allowed: false, forced_decisive_victory: true },
            };
            battleSnapEvents.push(ev);
            pushSnapEvent(report, ev);
        }
        let outcome: CombatOutcome = surrenderCascade ? 'decisive_victory' : classifyOutcome(powerRatio);

        report.orders_processed += attackerIds.length;
        for (const a of attackerFormations) report.engaged_formation_ids.push(a.id);
        for (const defenderId of getStandingOgEngagedDefenseBrigadeIds(defenderFormation)) {
            report.engaged_formation_ids.push(defenderId);
        }

        const personnelAttacker = attackerFormations.reduce((s, a) => s + (a.personnel ?? 0), 0);
        // Sector defense: all sector brigades contribute to the casualty base, matching
        // the fact that defense POWER aggregates the entire sector. Without this, a 5-brigade
        // sector generates massive defense power (→ catastrophic outcome for attacker) but
        // bases defender casualties on one brigade's 500 personnel → absurd 44:1 ratios.
        // In reality, the entire sector front absorbs the attack — all brigades take losses.
        // n701 fix: cap engaged defender personnel at DEFENDER_CASUALTY_ENGAGEMENT_CAP × attacker
        // personnel — applied unconditionally (was previously skipped for single-brigade sectors,
        // allowing 109 attackers to generate 900+ defender casualties from an uncapped 3,000-person
        // brigade, producing 0.07:1 att:def ratios).
        // Only positive contributors form the engaged casualty base. The full
        // roster remains on sectorDefenseBrigades for diagnostics and nominal
        // power; zero-weight entries cannot inflate defender casualties.
        const engagementWeights = sectorBrigadeWeights;
        const engagedDefenseBrigades = sectorDefenseBrigades && engagementWeights
            ? sectorDefenseBrigades.filter((b) => (engagementWeights.get(b.id) ?? 0) > 0)
            : sectorDefenseBrigades;
        const rawPersonnelDefender = engagedDefenseBrigades && engagedDefenseBrigades.length > 0
            ? engagedDefenseBrigades.reduce((s, b) => s + (b.personnel ?? 0), 0)
            : defenderFormation ? (defenderFormation.personnel ?? 0) : 5000 * MILITIA_DEFENSE_RATIO;
        const personnelDefender = Math.min(rawPersonnelDefender, personnelAttacker * DEFENDER_CASUALTY_ENGAGEMENT_CAP);
        const bombardmentMult = getBombardmentCasualtyMult(attackerFormations, attackerFaction, state);
        // Militia-only defense: attacker takes reduced but non-trivial casualties.
        // "Undefended" Bosniak villages had Patriotic League, police, armed residents.
        // n536: raised 0.15→0.30 — sweeping a village costs more than 5 men.
        const militiaOnlyMult = defenderFormation ? 1.0 : 0.30;
        const [attCasMult, defCasMult] = getPowerRatioCasualtyMult(powerRatio);
        const defensiveFireMult = getDefensiveFireMult(
            sectorDefenseBrigades ?? (defenderFormation ? [defenderFormation] : []),
            controller ?? attackerFaction,
            state
        );
        const { finalAttackerCas, finalDefenderCas } = computeFinalCasualties({
            personnelAttacker,
            personnelDefender,
            outcome,
            lastStandCasMult,
            militiaOnlyMult,
            attCasMult: attCasMult * intelAmbushAttackerCasualtyMult,
            defCasMult: defCasMult * intelAmbushDefenderCasualtyMult,
            defensiveFireMult,
            bombardmentMult,
            attackerCount: attackerFormations.length,
            powerRatio,
            // Failed probe only: every attacker is on a probe op and the attack failed.
            failedProbeAttackerLossMult: (outcome === 'repulsed' || outcome === 'catastrophic')
                && attackerFormations.every((attacker) => attackerOperationMatches.get(attacker.id)?.op.type === 'probe')
                ? PROBE_FAILED_ATTACKER_LOSS_MULT
                : 1,
        });
        // E1 (RESERVE_CASUALTY_SHARE_BY_WEIGHT, §407.4): an off-cell contributor pays at most
        // its reactive weight × the bill; `defenderMilitiaRemainder` is the uncovered rest,
        // booked to the cell's militia below. Flag off: the legacy shares and a remainder of 0.
        const defenderCasualtySplit = defenderFormation
            ? computeDefenderCasualtySplit({
                defenderFormation,
                sectorDefenseBrigades,
                sectorBrigadeWeights,
                finalDefenderCas,
                sectorBrigadeMeta,
            })
            : undefined;
        const defenderCasualtyShares = defenderCasualtySplit?.shares;
        const defenderMilitiaRemainder = defenderCasualtySplit?.militiaRemainder ?? 0;
        // Militia losses are applied further down (the no-formation branch, and under E1 the
        // remainder of a formation battle); the result carries the pool key and the RAW
        // total actually applied.
        let militiaResult: MilitiaBattleCasualtyResult | null = null;
        const appliedDefenderCas = defenderCasualtyShares
            ? [...defenderCasualtyShares.values()].reduce((sum, cas) => sum + cas, 0) + defenderMilitiaRemainder
            : finalDefenderCas;

        // Build defender contribution records for Layer C battle reports
        const defenderContributions = (sectorBrigadeWeights && sectorBrigadeMeta && sectorDefenseBrigades && sectorDefenseBrigades.length > 1)
            ? buildDefenderContributions({
                sectorDefenseBrigades,
                sectorBrigadeWeights,
                sectorBrigadeMeta,
                finalDefenderCas,
                primaryDefenderId: defenderFormation?.id,
            })
            : undefined;

        // Battle report pushed AFTER equipment processing (below) so it includes equipment data.
        // Collect equipment tracking variables here:
        let battleEquipAttackerTanksLost = 0, battleEquipAttackerArtLost = 0;
        let battleEquipDefenderTanksLost = 0, battleEquipDefenderArtLost = 0;
        let battleEquipScavengedTanks = 0, battleEquipScavengedArt = 0;
        let battleEquipCapturedTanks = 0, battleEquipCapturedArt = 0;
        let battleEquipScavengedBy = '' as string;
        let battleEquipCapturedBy = '' as string;

        report.casualty_defender += appliedDefenderCas;

        // Equipment loss accumulators for battlefield scavenging (summed across attacker formations)
        let totalATanksLost = 0;
        let totalAArtLost = 0;
        let totalDTanksLost = 0;
        let totalDArtLost = 0;

        // Pre-classify support roles for weight computation
        // ADR-0005 Phase 4 (Fix 4): track whether a TG anchor died and its TG dissolved
        // THIS battle. Used after the territory-flip block to revert a just-captured OSID to
        // contested when no friendly non-TG brigade can hold it (no dissolved-TG ghost hold).
        let tgAnchorDissolvedThisBattle = false;
        const anySupport = attackerFormations.some(a => isSupportBrigadeOnActiveOp(state, a.id, a.corps_id));
        // CAS-REPORT §15: each share is capped at what the brigade can actually lose (its
        // personnel above MIN_COMBAT_PERSONNEL, plus a TG anchor's donor room), as the
        // defender shares are. The record reports finalAttackerCas less every share's
        // shortfall (rounded share minus the personnel actually removed), so it equals
        // finalAttackerCas exactly whenever nothing is clamped and never counts a loss the
        // floor refused. (Summing the rounded shares instead would drift by rounding in
        // every multi-attacker battle.)
        const attackerShareInputs = attackerFormations.map(a => ({
            id: a.id,
            personnel: a.personnel ?? 0,
            supportRole: isSupportBrigadeOnActiveOp(state, a.id, a.corps_id) ? 'support' as const
                : anySupport ? 'main' as const : 'none' as const,
            removable: attackerRemovablePersonnel(state, a),
        }));
        const uncappedShares = computeAttackerCasualtyShares(
            attackerShareInputs.map(({ removable: _removable, ...input }) => input),
            personnelAttacker,
            finalAttackerCas,
        );
        const casShares = computeAttackerCasualtyShares(attackerShareInputs, personnelAttacker, finalAttackerCas);
        const appliedAttackerById = new Map<FormationId, number>();
        // CAS-REPORT-4 (§22): a TG anchor's own applied loss, apart from its donors', and
        // each donor's applied loss, so brigade history credits each brigade its own men.
        const ownAppliedAttackerById = new Map<FormationId, number>();
        const tgDonorLosses: Array<{ donor: FormationState; casualties: number }> = [];
        for (const a of attackerFormations) {
            const cas = casShares.get(a.id) ?? 0;
            let appliedCas = 0;
            let ownAppliedCas: number | null = null;
            // ADR-0005 v2.2b: TG anchor distributes casualties to donors per pro-rata
            // math. Anchor floor ≥50% (Hard Inv); donor cap = personnel_lent (Hard Inv #5).
            // Flag-off: falls through to the original single-brigade applyPersonnelLoss.
            if (ENABLE_TG_COMBAT_SYNTHESIS) {
                const tg = findTgForAnchor(state, a.id);
                if (tg && tg.donor_contributions.length > 0) {
                    const dist = distributeCasualtiesAcrossTg(cas, a.id, tg.donor_contributions);
                    ownAppliedCas = applyPersonnelLoss(a, dist.anchor_casualties);
                    appliedCas += ownAppliedCas;
                    for (const donorContrib of tg.donor_contributions) {
                        const donorCas = dist.donor_casualties[donorContrib.brigade_id] ?? 0;
                        if (donorCas <= 0) continue;
                        const donor = state.military.formations[donorContrib.brigade_id];
                        // TG-LOAN (§17): the loan counter books the donor loss actually
                        // removed. A donor near its floor is clamped by applyPersonnelLoss,
                        // and booking the planned share over-counted the loan loss.
                        const donorApplied = donor ? applyPersonnelLoss(donor, donorCas) : 0;
                        appliedCas += donorApplied;
                        donorContrib.casualties_so_far += donorApplied;
                        if (donor && donorApplied > 0) tgDonorLosses.push({ donor, casualties: donorApplied });
                    }
                } else {
                    appliedCas = applyPersonnelLoss(a, cas);
                }
            } else {
                appliedCas = applyPersonnelLoss(a, cas);
            }
            appliedAttackerById.set(a.id, appliedCas);
            ownAppliedAttackerById.set(a.id, ownAppliedCas ?? appliedCas);
            a.cohesion = Math.max(0, Math.min(100, (a.cohesion ?? 60) + (COHESION_ATTACKER[outcome] ?? 0)));

            // ADR-0005 v2.2c #2 / Hard Invariant #6: anchor destroyed mid-op → dissolve its TG
            // immediately (don't wait for the next-tick beginRecovery in sector_offensive.ts).
            // dissolveTacticalGroup clears donor personnel_lent_by_tg/equipment fields and sets
            // tg_cooldown_until_turn on anchor + donors; surviving donors keep their already-debited
            // casualties and return. ADR-0005 Phase 4 (Fix 4): the territory-revert sub-clause is
            // now implemented after the flip block below — a dissolved TG must not leave a "ghost"
            // hold on a just-captured OSID with no friendly brigade able to occupy it. Flag-gated.
            if (ENABLE_TG_COMBAT_SYNTHESIS
                && ((a.personnel ?? 0) < MIN_ATTACK_PERSONNEL || (a.cohesion ?? 60) < TG_ANCHOR_DISSOLVE_COHESION_FLOOR)) {
                const anchorTg = findTgForAnchor(state, a.id);
                if (anchorTg) {
                    dissolveTacticalGroup(state, anchorTg.id, state.meta?.turn ?? 0);
                    tgAnchorDissolvedThisBattle = true;
                }
            }

            // Record battle outcome for morale drift (victory boost / defeat penalty).
            (a as { recent_battle_outcome?: string }).recent_battle_outcome = outcome;

            applyDisruptionFromOutcome(a, outcome, targetOsid, state.meta?.turn ?? 0);
            recordBattleCasualties(state.military.casualty_ledger!, a.faction, a.id, splitKiaWiaMia(appliedCas));
            // Equipment losses (extracted to attack_equipment_effects.ts)
            const { tanksLost: aTanksLost, artLost: aArtLost } = computeFormationEquipmentLoss(a, 'attacker', state.military.casualty_ledger!);
            totalATanksLost += aTanksLost;
            totalAArtLost += aArtLost;
            battleEquipAttackerTanksLost += aTanksLost;
            battleEquipAttackerArtLost += aArtLost;
        }
        const appliedAttackerCas = attackerCasualtyRecord(finalAttackerCas, uncappedShares, appliedAttackerById);
        report.casualty_attacker += appliedAttackerCas;
        if (defenderFormation) {
            // ── Distance-weighted casualty distribution ───────────────────
            distributeDefenderCasualties({
                defenderFormation,
                sectorDefenseBrigades,
                sectorBrigadeWeights,
                finalDefenderCas,
                casualtyLedger: state.military.casualty_ledger!,
                sectorBrigadeMeta,
            });
            // E1: the part of the bill no off-cell reserve pays is paid by the cell's own
            // militia, through the single militia writer (it removes men, never adds them).
            if (defenderMilitiaRemainder > 0 && controller) {
                militiaResult = applyMilitiaBattleCasualties({
                    state,
                    faction: controller,
                    targetOsid,
                    rawCasualties: splitKiaWiaMia(defenderMilitiaRemainder),
                });
            }

            defenderAftermathEntries = [{ formation: defenderFormation, casualties: finalDefenderCas }];
            defenderAftermathFormations = defenderAftermathEntries.map((entry) => entry.formation);
            applyDefenderBattleAftermath({
                defenderFormations: defenderAftermathFormations,
                outcome,
                primaryDefenderId: defenderFormation.id,
                corpsFrontSectors: state.military.corps_front_sectors,
                turn: state.meta?.turn ?? 0,
                warTimeline: state.military.war_timeline,
            });
            // Record battle outcome for morale drift — defender's perspective is inverted
            // Defender equipment losses (extracted to attack_equipment_effects.ts)
            for (const defender of defenderAftermathFormations) {
                const { tanksLost: dTanksLost, artLost: dArtLost } = computeFormationEquipmentLoss(defender, 'defender', state.military.casualty_ledger!);
                totalDTanksLost += dTanksLost;
                totalDArtLost += dArtLost;
                battleEquipDefenderTanksLost += dTanksLost;
                battleEquipDefenderArtLost += dArtLost;
                // Snap: Commander Casualty
                const defenderCohesion = defender.cohesion ?? 0;
                if (defenderCohesion < 20) {
                    defender.cohesion = Math.max(0, defenderCohesion - 8);
                    (defender as { defense_streak?: number }).defense_streak = 0;
                    const prevExp = defender.experience ?? 0;
                    if (prevExp > 0.3) {
                        defender.experience = Math.max(0, prevExp - COMMANDER_EXP_LOSS);
                    }
                    const ev: AttackResolutionOsidSnapEvent = {
                        snap_type: 'commander_casualty',
                        trigger_phase: 'post_battle',
                        attacker_brigade: firstAttacker.id,
                        target_osid: targetOsid,
                        affected_formation: defender.id,
                        description: 'Defender command cohesion collapsed after heavy losses.',
                        effects: { defender_cohesion_delta: -8, defense_streak_reset: true },
                    };
                    battleSnapEvents.push(ev);
                    pushSnapEvent(report, ev);
                }
            }
        } else if (finalDefenderCas > 0 && controller) {
            // ── Militia-only defence ──────────────────────────────────────────
            // No formation defended this OSID, but a local garrison did and it took
            // losses. Before this branch those losses were reported and then dropped.
            // One atomic writer owns the pool debit and the ledger row together, so the
            // battle report, the AAR and the casualty ledger cannot disagree.
            //
            // This does NOT change how much defence the OSID had — the militia defence
            // power above is untouched. See militia_casualties.ts for why capping it by
            // pool manpower was falsified before implementation.
            militiaResult = applyMilitiaBattleCasualties({
                state,
                faction: controller,
                targetOsid,
                rawCasualties: splitKiaWiaMia(finalDefenderCas),
            });
        }

        // ── Equipment transfers (extracted to attack_equipment_effects.ts) ──
        const attackerLost = outcome === 'repulsed' || outcome === 'catastrophic';
        const attackerWon = outcome === 'decisive_victory' || outcome === 'victory' || outcome === 'costly_victory';

        const transfers = processEquipmentTransfers({
            outcome, firstAttacker, defenderFormation, attackerFaction,
            controller, targetOsid,
            totalATanksLost, totalAArtLost, totalDTanksLost, totalDArtLost,
            osidPopulationMap,
        });
        battleEquipScavengedTanks = transfers.scavengedTanks;
        battleEquipScavengedArt = transfers.scavengedArt;
        battleEquipScavengedBy = transfers.scavengedBy;
        battleEquipCapturedTanks = transfers.capturedTanks;
        battleEquipCapturedArt = transfers.capturedArt;
        battleEquipCapturedBy = transfers.capturedBy;

        const attackerBrigadeIds = attackerFormations
            .map((attacker) => attacker.id)
            .sort(strictCompare);
        const contributingOperationIds = Array.from(new Set(
            attackerFormations.flatMap((attacker) => {
                const match = attackerOperationMatches.get(attacker.id);
                return match?.op.phase === 'execution'
                    ? [`${match.corps_id}:${match.op.name}:t${match.op.started_turn}`]
                    : [];
            }),
        )).sort(strictCompare);
        const activeOpMatch = attackerOperationMatches.get(firstAttacker.id);
        const activeOp = activeOpMatch?.op ?? null;
        const attackerCorpsId = activeOpMatch?.corps_id ?? firstAttacker.corps_id;
        const executionOp = activeOp?.phase === 'execution' ? activeOp : null;
        const activeOperationId = executionOp && activeOpMatch
            ? `${activeOpMatch.corps_id}:${executionOp.name}:t${executionOp.started_turn}`
            : undefined;

        // Compute deterministic battle_id join key
        const battleId = `${currentTurn}:${targetOsid}:${firstAttacker.id}:${defenderFormation?.id ?? 'null'}`;

        // Push battle report with equipment data. The reference is kept so morale
        // absorption (below) can add the extra losses it applies (CAS-REPORT-2).
        const battleRecord: AttackResolutionOsidReport['battles'][number] = {
            battle_id: battleId,
            attacker_brigade: firstAttacker.id,
            attacker_brigades: attackerBrigadeIds,
            contributing_operation_ids: contributingOperationIds,
            attacker_faction: attackerFaction,
            defender_faction: controller ?? attackerFaction,
            target_osid: targetOsid,
            outcome,
            power_ratio: powerRatio,
            attacker_won: outcome === 'decisive_victory' || outcome === 'victory' || outcome === 'costly_victory',
            defender_brigade: defenderFormation?.id ?? null,
            defender_kind: defenderFormation ? 'formation' : (militiaResult ? 'militia' : 'none'),
            ...(militiaResult ? { defender_militia_pool_key: militiaResult.poolKey } : {}),
            snap_events: battleSnapEvents,
            attacker_casualties: appliedAttackerCas,
            defender_casualties: appliedDefenderCas,
            // MILITIA-CAS-OP-ATTRIBUTION (§205.4; default ON since §681): the militia part of
            // `defender_casualties`. Flag OFF or no remainder: spreads `{}`, so the record is
            // byte-identical to the pre-fix shape.
            ...militiaCasualtyRecordFields(defenderMilitiaRemainder),
            defender_contributions: defenderContributions,
            ...(executionFriction ? { execution_friction: executionFriction } : {}),
            defending_sub_segment_id: defendingSubSegmentId,
            equipment: buildBattleEquipmentReport(
                battleEquipAttackerTanksLost, battleEquipAttackerArtLost,
                battleEquipDefenderTanksLost, battleEquipDefenderArtLost,
                transfers,
            ),
            ...(executionOp ? {
                operation_id: activeOperationId,
                operation_name: executionOp.name,
            } : {}),
            // REASON-CODE INSTRUMENTATION (topic `battle_power`) — item 2. Absent on a
            // default run, so this record serializes byte-identically to today's.
            // Every value is a local already computed above; `effectiveAttackerPower`
            // and `defenderPower` are literally the two operands of the `powerRatio`
            // division earlier in this block, and neither is touched again between
            // that division and here (verified: no assignment to either in between).
            ...whenReasonCodeTopic('battle_power', () => ({
                power_breakdown: {
                    attacker_power: effectiveAttackerPower,
                    attacker_power_raw: attackerPower,
                    attacker_count: attackerFormations.length,
                    defender_power: defenderPower,
                    // REVIEW C1: `defendingSectorId` is assigned near the top of the
                    // `isEnemyControlled` block, BEFORE the branch that chooses the
                    // defence path, and is never cleared. So a `militia_only` battle —
                    // where the sector roster contributed NOTHING — still had a sector
                    // named next to `physical_power: 0`, `reactive_response: 0` and
                    // `sector_brigade_count: 0`. Measured at 49 of 155 battles on a 40w
                    // flag-on run: every non-sector battle. A reader who does not
                    // already know the mechanism infers a sector that was not involved,
                    // which is a reason code explaining the wrong thing — the exact
                    // failure this lane exists to retire, and the second time it has
                    // appeared in this lane's own output.
                    //
                    // Reported as null off the sector path. The ENGINE local is
                    // untouched: it is read elsewhere (the opsec-sector check) and
                    // clearing it would be a behaviour change, not an observation.
                    defending_sector_id: dbgDefenderPowerPath === 'sector' ? (defendingSectorId ?? null) : null,
                    defender_power_path: dbgDefenderPowerPath,
                    sector_brigade_count: sectorDefenseBrigades?.length ?? 0,
                    sector_stance: dbgSectorStance,
                    physical_power: dbgDefenderPhysicalPower,
                    reactive_response: dbgDefenderReactiveResponse,
                    min_floor_applied: dbgMinFloorApplied,
                    ...(dbgPrunedAxisLeak ? { pruned_axis_leak: dbgPrunedAxisLeak } : {}),
                },
            })),
        };
        // Trace only (AWWV_MILITIA_CAS_OP_ATTRIBUTION_TRACE=1): a WeakMap side channel, never state.
        noteMilitiaPartForTrace(battleRecord, defenderMilitiaRemainder);
        report.battles.push(battleRecord);

        const linkedChildren = new Map<string, { corpsId: FormationId; op: CorpsOperation }>();
        for (const attacker of attackerFormations) {
            const match = attackerOperationMatches.get(attacker.id);
            if (!match || match.op.phase !== 'execution' || !match.op.preparation_probe_link) continue;
            linkedChildren.set(`${match.corps_id}:${match.op.name}:t${match.op.started_turn}`, {
                corpsId: match.corps_id,
                op: match.op,
            });
        }
        for (const operationId of [...linkedChildren.keys()].sort(strictCompare)) {
            const linked = linkedChildren.get(operationId)!;
            resolveLinkedPreparationProbeBattle(
                state,
                linked.corpsId,
                linked.op,
                targetOsid,
                attackerBrigadeIds,
                battleId,
            );
        }

        const ammoCrisis = attackerLost && getSupplyMult(firstAttacker, state, 'attack', supplyStateByOsid) < 0.5;
        const pyrrhic = attackerWon && personnelAttacker > 0 && appliedAttackerCas / personnelAttacker > 0.15;
        const crisisEvent = applyAmmoCrisisPyrrhicEffects({
            isAmmoCrisis: ammoCrisis,
            isPyrrhic: pyrrhic,
            firstAttackerId: firstAttacker.id,
            targetOsid,
            attackerFormations,
        });
        if (crisisEvent) {
            battleSnapEvents.push(crisisEvent);
            pushSnapEvent(report, crisisEvent);
        }

        // Parts 6b/6c (supply-reserve expenditure, facility combat damage) retired 2026-11-17
        // (Fable consult 6): both were no-ops unless supply_reserves_enabled.

        // Part 7a: Experience gain (extracted to attack_post_battle_effects.ts)
        for (const a of attackerFormations) applyExperienceGain(a, attackerWon);
        for (const defender of defenderAftermathFormations) {
            if ((defender.personnel ?? 0) > 0) applyExperienceGain(defender, !attackerWon);
        }

        // Officer quality loss from casualties (extracted to attack_post_battle_effects.ts)
        for (const a of attackerFormations) {
            const frac = (a.personnel ?? 0) / Math.max(1, personnelAttacker);
            applyOfficerCasualtyLoss(a, Math.round(appliedAttackerCas * frac), a.personnel ?? 0);
        }
        // E2 (OFFICER_LOSS_OWN_SHARE): on, the primary's own applied share; off, the whole bill.
        for (const entry of defenderAftermathEntries) {
            const basis = primaryDefenderOfficerLossBasis({
                personnelAfter: entry.formation.personnel ?? 0,
                finalDefenderCas: entry.casualties,
                ownShare: defenderCasualtyShares ? (defenderCasualtyShares.get(entry.formation.id) ?? 0) : null,
                ownShareFlag: OFFICER_LOSS_OWN_SHARE,
            });
            applyOfficerCasualtyLoss(entry.formation, basis.cas, basis.preBattlePersonnel);
        }

        // Probes are recon-by-force and never capture territory. Capture
        // requires a sector_attack or other offensive op type. See
        // buildProbeOperation in corps_operation_helpers.ts.
        // OCCUPATION, not operation TYPE. Was `flip = won && !isProbeOp` — the resolver computed a
        // victory and a boolean deleted its consequence. Measured against the only control that
        // settles it (the 148 decisive victories won by real operations in the same run), probe
        // decisive wins were INDISTINGUISHABLE — median power ratio 6.13 vs 6.18, median defender
        // casualties 151 vs 144 — so 157 decisive victories were being discarded by fiat, not by a
        // rule about what a probe is. See `occupies_on_victory` in game_state.ts for the full note.
        //
        // Every validated contributor must permit occupation. An operationless attacker or an
        // operation without a declaration defaults TRUE; an explicit FALSE vetoes the shared flip.
        const occupiesOnVictory = attackerFormations.every((attacker) =>
            attackerOperationMatches.get(attacker.id)?.op.occupies_on_victory ?? true
        );
        let flip = (outcome === 'decisive_victory' || outcome === 'victory' || outcome === 'costly_victory')
            && occupiesOnVictory;

        // === MORALE-BASED RETREAT RESISTANCE + HOMELAND DETERMINATION (extracted to attack_morale_absorption.ts) ===
        const {
            moraleAbsorbed,
            flip: updatedFlip,
            extraAttackerApplied,
            extraDefenderApplied,
            extraAttackerByBrigade,
        } = evaluateAndApplyMoraleAbsorption({
            defenderFormation,
            attackerFormations,
            targetOsid,
            outcome,
            flip,
            personnelAttacker,
            finalAttackerCas: appliedAttackerCas,
            finalDefenderCas: appliedDefenderCas,
            casualtyLedger: state.military.casualty_ledger!,
            report,
            firstAttackerId: firstAttacker.id,
            battleSnapEvents,
        });
        flip = updatedFlip;
        // CAS-REPORT-2 (§16): the record reports exactly the applied loss on both sides,
        // including the homeland-determination extras. Only the record is touched; every
        // behaviour reader above (Pyrrhic check, officer loss) keeps the pre-absorption figure.
        battleRecord.attacker_casualties += extraAttackerApplied;
        battleRecord.defender_casualties += extraDefenderApplied;
        if (extraDefenderApplied > 0 && defenderFormation && battleRecord.defender_contributions) {
            const primary = battleRecord.defender_contributions.find((c) => c.brigade_id === defenderFormation.id);
            if (primary) primary.casualties_taken += extraDefenderApplied;
        }
        // CAS-REPORT-3 (§21): per-brigade applied losses for brigade history (and through it
        // the turn summary and compute_capital). Attackers: their own applied share (a TG
        // anchor's excludes its donors', CAS-REPORT-4 §22) plus the absorption extra.
        // Defenders: the applied share, the primary also taking the extra.
        const attackerAppliedById = new Map<FormationId, number>();
        for (const a of attackerFormations) {
            attackerAppliedById.set(a.id, (ownAppliedAttackerById.get(a.id) ?? 0) + (extraAttackerByBrigade.get(a.id) ?? 0));
        }
        // CAS-ATTACKER-SHARES (§42): the record names each attacker's own applied loss, so
        // `attacker_casualties` (the stack's) is never read as `attacker_brigade`'s. A TG
        // anchor's entry includes the loss of the men its donors lent it: they fought inside
        // the TG, and the entries then sum to the stack total. Brigade history books each
        // donor its own loss (CAS-REPORT-4 §22), so it reads `attackerAppliedById` instead.
        battleRecord.attacker_contributions = [...attackerAppliedById.keys()]
            .sort(strictCompare)
            .map((id) => ({
                brigade_id: id,
                casualties_taken: (appliedAttackerById.get(id) ?? 0) + (extraAttackerByBrigade.get(id) ?? 0),
            }));
        const defenderAppliedById = new Map<FormationId, number>(defenderCasualtyShares ?? []);
        if (defenderFormation && extraDefenderApplied > 0) {
            defenderAppliedById.set(defenderFormation.id, (defenderAppliedById.get(defenderFormation.id) ?? 0) + extraDefenderApplied);
        }

        if (flip) {
            if (!state.political.political_controllers) state.political.political_controllers = {};
            const prevController = state.political.political_controllers[targetOsid] ?? null;
            state.political.political_controllers[targetOsid] = attackerFaction;
            report.flips_applied += 1;
            // Record control event for GUI battle markers (does not affect simulation logic).
            (state.political.control_events ??= []).push({
                turn: state.meta?.turn ?? 0,
                settlement_id: targetOsid,
                mechanism: 'combat',
                from: prevController,
                to: attackerFaction,
                mun_id: targetOsid.split(':')[1] ?? undefined,
                battle_id: battleId,
                attacker_brigade: firstAttacker.id as string,
            } satisfies ControlEvent);

            // ADR-0005 Phase 4 (Fix 4) / Hard Invariant #6 territory-revert sub-clause:
            // when the capturing TG's anchor died and the TG dissolved THIS battle, the
            // just-captured OSID has no committed force left to hold it. Revert it to
            // CONTESTED (prevController) UNLESS a friendly NON-TG brigade sits on a 1-hop
            // neighbor and can occupy it — otherwise a dissolved TG would leave a "ghost"
            // hold. Flag-gated (ENABLE_TG_COMBAT_SYNTHESIS); flag-off never sets the flag.
            if (ENABLE_TG_COMBAT_SYNTHESIS && tgAnchorDissolvedThisBattle
                && !hasFriendlyNonTgHolder(state, targetOsid, attackerFaction, adjacency)) {
                // Revert to the prior controller (CONTESTED). When there was no prior
                // controller, remove the entry entirely so the OSID is unowned/contested.
                if (prevController == null) {
                    delete state.political.political_controllers[targetOsid];
                } else {
                    state.political.political_controllers[targetOsid] = prevController;
                }
                report.flips_applied -= 1;
                (state.political.control_events ??= []).push({
                    turn: state.meta?.turn ?? 0,
                    settlement_id: targetOsid,
                    mechanism: 'combat',
                    from: attackerFaction,
                    to: prevController,
                    mun_id: targetOsid.split(':')[1] ?? undefined,
                    battle_id: battleId,
                    attacker_brigade: firstAttacker.id as string,
                } satisfies ControlEvent);
                flip = false; // downstream op feedback must not credit territory for a reverted flip
            }

            // Fall-1995 mechanic E-A4: cascade trigger (writer extracted for testability).
            // Codex P2 #47: emit cascade penalties only AFTER the TG-anchor-died revert
            // check above, and only when the capture STILL STANDS (post-revert flip === true).
            // Otherwise adjacent prevController defenders would be weakened for a territory
            // loss that was immediately rolled back and never actually occurred.
            if (flip) {
                if (prevController) {
                    evacuateFormationsSeveredByCapture(
                        state,
                        targetOsid,
                        prevController,
                        adjacency,
                        reverseMap,
                    );
                }
                emitCascadePenaltiesOnFlip(state, targetOsid, prevController, adjacency);
                // Opt-in phase gate: a standing capture receipt for this OSID is void once control
                // changes to another faction (the capturing operation's own new receipt, if any, is
                // written later in this function, after this invalidation).
                if (phaseGateActive) invalidateReceiptsOnControlChange(state, targetOsid, attackerFaction);
            }
        }

        // ── Increment operation combat feedback counters ──────────────
        // Find the attacker's active corps operation (if any) and update
        // per-turn and cumulative battle/territory counters.
        if (activeOp && activeOp.phase === 'execution') {
            activeOp.battles_this_turn = (activeOp.battles_this_turn ?? 0) + 1;
            activeOp.total_battles = (activeOp.total_battles ?? 0) + 1;
            const activeAxis = activeOp.axes?.find(axis => axis.assigned_brigades.includes(firstAttacker.id as FormationId));
            if (activeAxis) {
                activeAxis.battles_this_turn = (activeAxis.battles_this_turn ?? 0) + 1;
                activeAxis.total_battles = (activeAxis.total_battles ?? 0) + 1;
                const currentAxisObjective = activeAxis.objectives[activeAxis.current_objective_index ?? 0];
                if (currentAxisObjective === targetOsid) {
                    activeAxis.objective_battles_this_turn = (activeAxis.objective_battles_this_turn ?? 0) + 1;
                }
            } else {
                const currentObjective = activeOp.objectives?.[activeOp.current_objective_index ?? 0];
                if (currentObjective === targetOsid) {
                    activeOp.objective_battles_this_turn = (activeOp.objective_battles_this_turn ?? 0) + 1;
                }
            }
            if (flip) {
                activeOp.territory_gained_this_turn = (activeOp.territory_gained_this_turn ?? 0) + 1;
                activeOp.total_territory_gained = (activeOp.total_territory_gained ?? 0) + 1;
                // Opt-in phase gate: operation-owned capture receipt, recorded only AFTER all
                // result/revert handling (flip is the post-revert value) for a real
                // enemy-to-friendly combat flip whose ACTUAL resolving lead's surviving emitted
                // order belongs to this exact operation instance, axis and target.
                if (phaseGateActive && controller != null && controller !== attackerFaction) {
                    const survivingTarget = state.military.brigade_attack_orders?.[firstAttacker.id as FormationId] ?? null;
                    const owner = state.military.brigade_attack_order_owners?.[firstAttacker.id as FormationId] ?? null;
                    const receiptRecorded = recordOwnedCaptureReceipt(state, {
                        op: activeOp,
                        corpsId: attackerCorpsId as string,
                        leadId: firstAttacker.id,
                        targetOsid,
                        battleId,
                        turn: currentTurn,
                    });
                    if (observeOwnership) emitOperationCaptureOwnershipRecord({
                        kind: 'owned_capture_resolution', turn: currentTurn, corps_id: attackerCorpsId,
                        operation_id: `${attackerCorpsId}:${activeOp.name}:t${activeOp.started_turn}`,
                        operation_name: activeOp.name, battle_id: battleId, resolving_lead: firstAttacker.id,
                        attacker_faction: attackerFaction,
                        target_osid: targetOsid, controller_before: controller,
                        controller_after: state.political.political_controllers?.[targetOsid] ?? null,
                        flip_after_revert: flip, surviving_target: survivingTarget, owner,
                        receipt_recorded: receiptRecorded,
                    });
                }
            }
        }
        // §466 (§205.4, default ON since §470): a merged battle also credits every other contributing
        // execution op (and its lead attacker's axis), not only the lead attacker's op.
        if (isMergedBattleOpCreditEnabled()) {
            creditMergedBattleNonLeadOps(
                attackerBrigadeIds, attackerOperationMatches, activeOperationId, targetOsid,
            );
        }

        // ── AAR narrative queue ───────────────────────────────────────
        // Enqueue significant battles for async narrative generation.
        // Significance: decisive/catastrophic outcome, OR territory flip, OR ≥200 total casualties.
        // Guard: skip in cadet mode (no AI client).
        if (state.meta.ai_commander_config?.mode !== 'cadet') {
            const aarTotalCas = battleRecord.attacker_casualties + battleRecord.defender_casualties;
            const aarSignificant =
                outcome === 'decisive_victory' ||
                outcome === 'catastrophic' ||
                flip ||
                aarTotalCas >= 200;
            if (aarSignificant && attackerCorpsId) {
                (state.military.narrative_queue ??= []).push({
                    faction: attackerFaction,
                    corpsId: attackerCorpsId,
                    input: {
                        officerName: 'Corps Commander',
                        faction: attackerFaction,
                        corpsId: attackerCorpsId,
                        targetOsid,
                        outcome,
                        attackerCasualties: battleRecord.attacker_casualties,
                        defenderCasualties: battleRecord.defender_casualties,
                        attackerBrigades: attackerFormations.map(a => a.id),
                        defenderBrigades: defenderFormation ? [defenderFormation.id] : [],
                        territoryChanged: flip,
                    },
                });
            }
        }

        if (flip && defenderFormation) {
            // Sector-coverage defenders are physically at a DIFFERENT OSID than the
            // target — they project defense across the front line. When the target
            // flips, only physically present defenders should be displaced. Moving a
            // sector-coverage defender would vacate their actual OSID, creating a
            // walk-in opportunity for the enemy (the Gradačac bug).
            const isPhysicalDefender = defenderFormation.location_osid === targetOsid;

            if (isPhysicalDefender) {
                const retreatDests = surrenderCascade ? [] : getFriendlyRetreatDestinations(state, defenderFormation, adjacency, reverseMap);
                const dest = retreatDests[0];
                if (dest != null) {
                    relocateFormationAfterCombat(state, defenderFormation, dest);
                    applyDefeatPenalties(defenderFormation, targetOsid, state.meta?.turn ?? 0, outcome);
                } else {
                    forceRetreatWithPenalties(state, defenderFormation, reverseMap, targetOsid, { adjacency, friendlyOsids: getFriendlyForFaction(defenderFormation.faction as string) });
                }
            } else {
                // Sector-coverage defender: DO NOT change location_osid.
                // Apply morale/disruption penalties at their current position —
                // losing a covered OSID is demoralizing and disrupts the formation,
                // but the brigade stays where it physically is.
                applyDefeatPenalties(defenderFormation, targetOsid, state.meta?.turn ?? 0, outcome, {
                    recordRetreatOrigin: false,
                });
            }
        }

        // === POST-BATTLE MORALE EFFECTS (extracted to attack_post_battle_effects.ts) ===
        applyPostBattleMorale({ attackerFormations, defenderFormation, defenderFormations: defenderAftermathFormations, outcome, flip, moraleAbsorbed });

        if (flip) {
            const advanceFormation = attackerFormations[0];
            if (advanceFormation) {
                relocateFormationAfterCombat(state, advanceFormation, targetOsid);
                (advanceFormation as { entrenchment_turns?: number }).entrenchment_turns = 0;
            }
            // A decisive operation breach can carry one supporting brigade
            // through the same opening. Both formations must have fought on
            // the same axis; this keeps an unrelated adjacent attack from
            // inheriting the operation's pursuit and caps the lead axis at two.
            const advancedIds = new Set<FormationId>(advanceFormation ? [advanceFormation.id] : []);
            if (outcome === 'decisive_victory' && opMatch?.op.phase === 'execution' && opMatch.op.coordinated_advance === true) {
                const leadAxis = getBrigadeAxis(opMatch.op, firstAttacker.id);
                const support = leadAxis && attackerFormations.slice(1).find((attacker) =>
                    getBrigadeAxis(opMatch.op, attacker.id)?.axis_id === leadAxis.axis_id
                );
                if (support) {
                    relocateFormationAfterCombat(state, support, targetOsid);
                    support.entrenchment_turns = 0;
                    advancedIds.add(support.id);
                }
            }
            // LEAD-AXIS-SUPPORT-ON-COSTLY (flag, default off): a flagged lead axis's supporter also
            // moves in on a costly victory. Before TA, so TA sees it as already moved.
            const costlySupport = selectCostlyLeadAxisSupporter({
                state,
                attackerFormations,
                attackerFaction,
                targetOsid,
                outcome,
                op: opMatch?.op,
                alreadyMoved: advancedIds,
                adjacency,
            });
            if (costlySupport) {
                relocateFormationAfterCombat(state, costlySupport, targetOsid);
                costlySupport.entrenchment_turns = 0;
                advancedIds.add(costlySupport.id);
            }
            // TRAILING-AXIS-MOVE-IN (flag, default off): another axis whose own current objective
            // this was advances the same way (at most two per axis). See trailing_axis_move_in.ts.
            for (const mover of selectTrailingAxisMovers({
                state,
                attackerFormations,
                attackerFaction,
                targetOsid,
                outcome,
                operationMatches: attackerOperationMatches,
                alreadyMoved: advancedIds,
                adjacency,
            })) {
                relocateFormationAfterCombat(state, mover, targetOsid);
                mover.entrenchment_turns = 0;
            }
            // Displace any other formations still in the flipped OSID (invariant: no brigade in enemy territory)
            const formations = state.military.formations ?? {};
            for (const fid of Object.keys(formations).sort(strictCompare)) {
                const f = formations[fid];
                if (!f || f.status !== 'active' || (f as { location_osid?: string }).location_osid !== targetOsid) continue;
                if (f.faction === attackerFaction) continue;
                const otherFormation = f as FormationState & { location_osid?: string; fallback_osid?: string };
                const retreatDests = getFriendlyRetreatDestinations(state, otherFormation, adjacency, reverseMap);
                const dest = retreatDests[0];
                if (dest != null) {
                    relocateFormationAfterCombat(state, otherFormation, dest);
                    resetFormationEntrenchment(otherFormation);
                } else {
                    forceRetreatWithPenalties(state, otherFormation, reverseMap, targetOsid, { adjacency, friendlyOsids: getFriendlyForFaction(f.faction as string) });
                }
            }
        }

        // === BRIGADE HISTORY RECORDING ===
        recordBattleHistory({
            attackerFormations,
            defenderFormation,
            sectorDefenseBrigades: engagedDefenseBrigades,
            sectorBrigadeWeights,
            currentTurn,
            targetOsid,
            outcome,
            attackerFaction,
            controller,
            flip,
            finalAttackerCas: battleRecord.attacker_casualties,
            finalDefenderCas: battleRecord.defender_casualties,
            attackerAppliedById,
            defenderAppliedById,
            state,
            battleId,
            battleEquipDefenderTanksLost,
            battleEquipDefenderArtLost,
            battleEquipAttackerTanksLost,
            battleEquipAttackerArtLost,
            battleEquipCapturedBy,
            battleEquipCapturedTanks,
            battleEquipCapturedArt,
        });
        // CAS-REPORT-4 (§22): each TG donor's history records the men it lost. A donor is
        // not credited with the battle (no engagement row, no battles_fought): lending men
        // is not fighting the battle as a unit.
        for (const { donor, casualties } of tgDonorLosses) {
            recordTgDonorLoss(donor, casualties, currentTurn, state);
        }

        // === SECTOR INTEL: RECON BY FORCE ===
        updateSectorIntelFromCombat(state, firstAttackerPreBattleOsid ?? targetOsid, targetOsid, currentTurn);
        updateSectorIntelFromCombat(state, targetOsid, firstAttackerPreBattleOsid ?? targetOsid, currentTurn);

        // === COMBAT FATIGUE ===
        applyCombatFatigue({
            attackerFormations,
            defenderFormation,
        });
    }

    // Final pass: displace any formation still in enemy territory (e.g. moved to an OSID that flipped in a later battle this turn)
    // Rebuild fresh friendly sets — political_controllers changed during combat
    const finalFriendlyCache = new Map<string, Set<string>>();
    const getFinalFriendly = (fac: string): Set<string> => {
        let s = finalFriendlyCache.get(fac);
        if (!s) {
            const pcFinal = state.political?.political_controllers ?? {};
            s = buildFriendlySet(pcFinal, fac);
            finalFriendlyCache.set(fac, s);
        }
        return s;
    };
    const formations = state.military.formations ?? {};
    for (const fid of Object.keys(formations).sort(strictCompare)) {
        const f = formations[fid];
        if (!f || f.status !== 'active') continue;
        const loc = (f as { location_osid?: string }).location_osid;
        if (!loc) continue;
        const factionId = f.faction;
        const controller = getPoliticalControllerOSID(state, loc, reverseMap);
        if (controller === factionId) continue;
        const otherFormation = f as FormationState & { location_osid?: string; fallback_osid?: string };
        const retreatDests = getFriendlyRetreatDestinations(state, otherFormation, adjacency, reverseMap);
        const dest = retreatDests[0];
        if (dest != null) {
            relocateFormationAfterCombat(state, otherFormation, dest);
            resetFormationEntrenchment(otherFormation);
        } else if (holdsInAlliedCell(state, factionId, controller)) {
            // ALLIED-CELL-NO-FORCED-RETREAT (opt-in): an allied cell is legal ground; stay.
        } else {
            forceRetreatWithPenalties(state, otherFormation, reverseMap, loc, { adjacency, friendlyOsids: getFinalFriendly(factionId) });
        }
    }

    report.snap_events.sort((a, b) => {
        if (a.target_osid !== b.target_osid) return strictCompare(a.target_osid, b.target_osid);
        if (a.attacker_brigade !== b.attacker_brigade) return strictCompare(a.attacker_brigade, b.attacker_brigade);
        if (a.snap_type !== b.snap_type) return strictCompare(a.snap_type, b.snap_type);
        return strictCompare(a.trigger_phase, b.trigger_phase);
    });
    state.military.brigade_attack_orders = undefined;
    emitOwnershipPassEnd('complete');
    clearAttackOrderOwners(state);
    // (defense path logging removed)
    return report;
}
