/**
 * CANONICAL GameState schema definition.
 *
 * This file is the SINGLE SOURCE OF TRUTH for all GameState types.
 * Do not duplicate type definitions elsewhere.
 *
 * Phase A consolidation: Merged with schema.ts.
 * schema.ts now re-exports from this file for backward compatibility.
 *
 * Canon constraints (Engine Invariants v0.3.0, CANON.md):
 * - 1 game turn = 1 week (meta.turn is integer weeks; no dates/timestamps in state).
 * - No serialization of derived states (Engine Invariants §13.1–§13.2); derived state must be recomputed each turn.
 * - Political control exists independently; must be initialized deterministically before other systems (Engine Invariants §9.2, Rulebook §4).
 * - No randomness / no timestamps in state or derived artifacts (Engine Invariants §11.1–§11.2).
 *
 * Deterministic ordering (Engine Invariants §11.3):
 * - Allowed collection shapes: Record<Id, T> or Map-like structures. When producing arrays from
 *   maps/records (e.g. for output or deterministic comparison), always use sorted keys (e.g. by
 *   id localeCompare). If using Map: convert to arrays via sorted keys before any output or
 *   deterministic comparisons. See validateGameState.ts sortedKeysForRecord().
 *
 * Includes:
 * - Core types (FactionId, FormationId, MunicipalityId, etc.)
 * - All interface definitions (GameState, FactionState, FormationState, etc.)
 * - Phase 3C collapse eligibility types
 * - Phase 5B/5D exposure types
 * - Phase 12C/12D treaty types
 * - Phase 21/22 displacement and sustainability types
 */
import type { BrigadeHistory } from './brigade_history.js';
import type { OperationWeeklyEntry, PendingOperationCasualties, OperationAAR } from '../sim/combat/operation_aar.js';
import type { OpInjectionWarning } from '../sim/combat/operation_validation.js';
import type { CasualtyLedger } from './casualty_ledger.js';
import type { CombatSummary } from './combat_summary.js';
import type { BrigadeDecoration } from './decoration_types.js';
import type { EliteLoanState, ArmyReserveRequest, EliteBrigadeTracker, ArmyReserveDecisionRecord } from './elite_loan_types.js';
import type { BrigadeWarStory } from '../sim/war_stories.js';
import type { ArmyLabel } from './identity.js';
import type { RecruitmentResourceState } from './recruitment_types.js';
import type { CommanderState } from '../sim/combat/commander/commander_state.js';

// v40 retired the September 1991 peace start (#773), §6 E2 took 41, §6 E4 took 42 (#797:
// patron_pressure -> patron_support in pending decisions), §6 E3a2 took 43 (#815: plan_answer on
// pending peace-plan decisions; their standing and refusal patron effects stripped) and the
// patron-defiance panel took 44 (#812: patron_supply_cut in pending decisions; legacy receipts dropped).
export const CURRENT_SCHEMA_VERSION = 44 as const;

// --- ID types (canonical) ---
export type FactionId = string;
/** Alias for faction identity in political control and authority contexts. */
export type FactionKey = FactionId;
/** The three canonical factions in AWWV. */
export const CANONICAL_FACTIONS: readonly FactionId[] = ['RBiH', 'RS', 'HRHB'] as const;

export type FormationId = string;

export type MunicipalityId = string;

export type PostureLevel = 'hold' | 'probe' | 'push';

// --- Brigade Operations System types ---

/** Brigade posture (War phase). Controls pressure output, defensive resilience, and exhaustion rate. */
export type BrigadePosture = 'hold' | 'defend' | 'defend_at_all_costs' | 'elastic_defense' | 'counterattack' | 'dig_in' | 'attack' | 'assault';

/** Equipment condition for a typed equipment category (tanks, artillery). */
export interface EquipmentCondition {
    operational: number;  // fraction [0,1]
    degraded: number;     // fraction [0,1]
    non_operational: number; // fraction [0,1]
}

/** Typed brigade composition: what a brigade is made of beyond headcount. */
export interface BrigadeComposition {
    infantry: number;      // personnel with small arms
    tanks: number;         // MBTs and APCs
    artillery: number;     // howitzers, mortars, MLRS
    aa_systems: number;    // anti-aircraft systems
    tank_condition: EquipmentCondition;
    artillery_condition: EquipmentCondition;
}

/** AoR reshape order: transfer a settlement from one brigade to another. */
export interface BrigadeAoROrder {
    settlement_id: SettlementId;
    from_brigade: FormationId;
    to_brigade: FormationId;
}

/** Brigade municipality movement order: replace brigade municipality assignment for this turn. (Legacy; AoR removed.) */
export type BrigadeMunicipalityOrder = Record<FormationId, MunicipalityId[] | null>;

/**
 * Legacy AoR keys: present only when loading old saves. Do not write; not serialized.
 * Use for transition casts where code still reads during AoR phase-out.
 */
export interface LegacyBrigadeAoRState {
    brigade_aor?: Record<SettlementId, FormationId | null>;
    brigade_aor_orders?: BrigadeAoROrder[];
    brigade_mun_orders?: BrigadeMunicipalityOrder;
    brigade_municipality_assignment?: Record<FormationId, MunicipalityId[]>;
}

/** Cast state to include legacy AoR keys (read-only; do not assign). Used during AoR phase-out. */
export function getLegacyAoR(state: GameState): LegacyBrigadeAoRState {
    return state as GameState & LegacyBrigadeAoRState;
}

/** Brigade posture order: set a brigade's posture. */
export interface BrigadePostureOrder {
    brigade_id: FormationId;
    posture: BrigadePosture;
}

/** Brigade movement status (Brigade AoR Redesign Phase C: pack/unpack cycle). */
export type BrigadeMovementStatus = 'deployed' | 'packing' | 'in_transit' | 'unpacking';

/** Authority that created a brigade movement record. Untagged legacy records are protected. */
/**
 * `sole_defender_return` (SOLE-DEFENDER-STRIP, rulings §82, §90): the post-operation return of a drawn
 * sole defender to the cell it left. The routine march correction (T3/T6) exempts it; every other
 * reader treats it like an untagged record. Optional-persisted: an old save never carries it.
 */
export type BrigadeMovementOwner = 'bot_discretionary' | 'authored_preplanned' | 'sole_defender_return';

/** Deployment posture action staged by UI/IPC. */
export type BrigadeDeployAction = 'deploy' | 'undeploy';

/** Per-brigade movement state. When status is in_transit, brigade has no AoR. */
export interface BrigadeMovementState {
    status: BrigadeMovementStatus;
    /** Movement posture: combat (default) or column (undeployed). */
    stance?: 'combat' | 'column';
    /** Destination settlement(s) (1–4 contiguous). Set when packing or in_transit. */
    destination_sids?: SettlementId[];
    /** Path through friendly territory (current segment when in_transit). Sorted for determinism. */
    path?: SettlementId[];
    /** Turns remaining in transit. Decremented each turn. */
    turns_remaining?: number;
    /** Present only when the transit may be superseded by a higher operation owner. */
    owner?: BrigadeMovementOwner;
}

/** Pending movement order consumed by combat/column movement systems. */
export interface BrigadeMovementOrder {
    /** Destination settlement(s), normally 1-4 contiguous faction-controlled settlements. */
    destination_sids: SettlementId[];
    /** Movement posture. Column orders are undeployed operational marches. */
    stance?: 'combat' | 'column';
    /** Present only when the order may be superseded by a higher operation owner. */
    owner?: BrigadeMovementOwner;
}

/** Corps standing stance (always active, modifies subordinate brigades). */
export type CorpsStance = 'defensive' | 'balanced' | 'offensive' | 'reorganize';

/** Political directive from a faction's patron state (e.g., Zagreb for HVO). */
export interface PatronDirective {
    name: string;
    start_week: number;
    end_week: number;
    /** Maximum corps stance allowed under this directive. */
    stance_ceiling: CorpsStance;
    description: string;
}

/** Army-level stance (overrides corps stances when set). */
export type ArmyStance = 'general_defensive' | 'balanced' | 'general_offensive' | 'total_mobilization';

/** Operation preparation sub-phase (within planning phase). */
export type PreparationSubPhase = 'intel_gathering' | 'force_staging' | 'supply_check' | 'assessment' | 'ready' | 'waiting_for_sync';

/** Commander's go/no-go recommendation at end of preparation. */
export type CommanderAssessment = 'launch' | 'postpone' | 'abort';

/** Active probe sub-action during operation preparation. */
export interface OperationActiveProbe {
    target_osid: string;
    brigade_ids: FormationId[];
    started_turn: number;
    resolved: boolean;
    result_confidence_gain?: number;
}

/** Persisted ownership link for a preparation probe temporarily detached from a planning parent. */
export interface PreparationProbeLink {
    parent_operation_name: string;
    parent_started_turn: number;
    request_started_turn: number;
    target_osid: string;
    source_axes: Array<{
        brigade_id: FormationId;
        axis_id?: string;
    }>;
    entered_execution_turn?: number;
    order_opportunity_turn?: number;
    restored_to_parent?: boolean;
}

// --- Sector-facing intelligence (replaces legacy SID-keyed recon_intelligence) ---

/** Estimated enemy sector strength from sector-pair observation. */
export type SectorStrengthCategory = 'unknown' | 'thin' | 'moderate' | 'dense' | 'fortress';

/** Observed enemy posture across a shared front boundary. */
export type SectorPostureObserved = 'unknown' | 'defensive' | 'entrenched' | 'offensive_prep';

/**
 * Per-friendly-sector, per-enemy-sector intelligence record.
 * Keyed: sector_intel[friendly_sector_id] = SectorIntelRecord[].
 * One record per enemy sector that shares front edges with the friendly sector.
 */
export type SectorStrengthClass = 'fortress' | 'strong' | 'adequate' | 'thin' | 'critical';

export interface SectorCombatRating {
    sector_id: string;
    faction: string;
    /** Total attack power of all sector brigades. */
    offensive_power: number;
    /** Total defense power across all edges. */
    defensive_power: number;
    /** defensive_power / edge_count. */
    defense_per_edge: number;
    /** Raw headcount in sector. */
    personnel: number;
    /** Average morale (0-100). */
    morale_avg: number;
    /** Average cohesion (0-100). */
    cohesion_avg: number;
    /** Average fatigue (0-30). */
    fatigue_avg: number;
    /** Front edges to defend. */
    edge_count: number;
    /** Active brigades in sector. */
    brigade_count: number;
    /** Comparative strength class. */
    strength_class: SectorStrengthClass;
}

export type SectorIntelSource = 'passive_contact' | 'patrol' | 'scout' | 'combat';

export interface SectorIntelOsidConfidence {
    osid: string;
    /** Current OSID-level intelligence confidence [0.0, 1.0]. */
    confidence: number;
    /** Sorted low-level observation sources contributing to this estimate. */
    sources: SectorIntelSource[];
}

export interface SectorIntelRecord {
    enemy_sector_id: string;
    enemy_faction: FactionId;
    enemy_corps_id: FormationId;
    /** Number of front edges shared between friendly and enemy sector (always known). */
    front_edge_count: number;
    /** Estimated enemy density/strength. Requires confidence >= CONFIDENCE_ROUGH_STRENGTH. */
    strength_category: SectorStrengthCategory;
    /** Observed enemy posture. Requires confidence >= CONFIDENCE_FULL_STRENGTH. */
    posture_observed: SectorPostureObserved;
    /** True if enemy offensive preparation detected. Requires confidence >= CONFIDENCE_DEEP_INTEL and recon_range >= 2. */
    offensive_signs: boolean;
    /** Current intelligence confidence [0.0, 1.0]. Drives all observable thresholds. */
    confidence: number;
    /** Consecutive turns this sector pair has been in contact (sharing front edges). */
    turns_in_contact: number;
    /** Enemy brigade IDs visible at current confidence level. Empty when confidence < CONFIDENCE_FRONT_BRIGADES. */
    visible_brigade_ids: FormationId[];
    /** Optional bounded confidence for front-visible enemy OSIDs. Sorted by OSID. */
    osid_confidence?: SectorIntelOsidConfidence[];
    /** Turn this record was last updated. */
    last_updated_turn: number;
    /**
     * STABLE IDENTITY of the two sectors in this pair, added 2026-08-26.
     *
     * WHY. `sector_id` and `enemy_sector_id` are POSITIONAL indices re-minted every turn
     * (`corps_front_sectors.ts`, `` `sector:${corpsId}:${nextIndex++}` ``). One edge appearing,
     * one split or merge, renumbers every later sector of that corps — and this record was keyed
     * on those numbers on BOTH sides, so the carry-forward in `deriveSectorIntel` silently failed
     * and `FACTION_INITIAL_INTEL_CONFIDENCE` was reinstated.
     *
     * MEASURED on three provenance-stamped 188-week runs: median `turns_in_contact` of **1-2**
     * after four years of continuous front-line contact. RBiH needs ~18 uninterrupted turns to
     * reach its 0.40 launch threshold, so intel was UNREACHABLE BY CONSTRUCTION — which made
     * `shouldLaunchProbeInstead` permanently true and produced a 38-probe streak that looked like
     * a broken counter.
     *
     * These keys are derived from sector CONTENT (the lexicographically smallest edge id), so they
     * survive renumbering. OPTIONAL so pre-2026-08-26 saves load unchanged and fall back to the
     * positional path.
     */
    own_stable_key?: string;
    enemy_stable_key?: string;
}

/**
 * One operation-owned capture receipt: this exact operation instance's resolving lead,
 * acting on its own surviving emitted order, flipped `osid` from an enemy to the acting
 * faction in ordinary combat. Written by the resolver only for operations that carry a
 * phase gate (`OperationAxis.late_phase`); absent everywhere else.
 */
export interface OperationCaptureReceipt {
    osid: string;
    turn: number;
    /** Deterministic battle join key: {turn}:{osid}:{lead brigade}:{defender|null}. */
    battle_id: string;
    /** The ACTUAL resolving lead (lexicographically first attacker) whose emitted order owned the capture. */
    attacker_brigade: string;
    /** Exact operation instance: "{host corps}:{operation name}:t{started_turn}". */
    operation_id: string;
    /** Axis of the lead at consumption (must be the gate's main axis). */
    axis_id: string;
}

/** Authored same-operation brigade transfer performed atomically when a phase gate activates. */
export interface OperationAxisHandoff {
    brigade_id: FormationId;
    source_axis_id: string;
}

/**
 * Opt-in phase gate on a multi-axis operation axis (authored on the opportunity axis as
 * `phase_gate`). While `phase === 'holding'` the axis may lawfully approach/hold but may
 * not capture ANY of `gated_objectives`; it activates exactly once when this operation's
 * main axis has produced owned, still-held captures of every `requires` OSID, and stalls if
 * the main axis becomes terminal without them. Absent on every axis without the opt-in.
 */
export interface OperationAxisLatePhase {
    phase: 'holding' | 'capture';
    /** Axis whose owned captures satisfy `requires`. */
    main_axis_id: string;
    /** OSIDs this operation's main axis must capture (owned receipts) before capture authority. */
    requires: string[];
    /** Complete capture-authority target set: every authored objective of the gated axis at spawn. */
    gated_objectives: string[];
    receipts: OperationCaptureReceipt[];
    /** Optional exact-once source-to-this-axis transfer. Gate phase is the persisted applied truth. */
    handoff?: OperationAxisHandoff;
    /** Set once at the planning->execution transition. */
    hold_started_turn?: number;
    /** Set exactly once at activation. */
    activated_turn?: number;
    /** Set when the held phase ended terminally (main axis terminal without the owned captures). */
    terminal_reason?: 'main_axis_terminal_without_prerequisites';
}

/**
 * Pending emitted-order ownership for one brigade's attack order (this turn only). Written by
 * the operation evaluator ONLY for brigades of operations that carry a phase gate; validated at
 * resolver consumption against the surviving order (same turn, same target) before any receipt.
 */
export interface BrigadeAttackOrderOwner {
    operation_id: string;
    axis_id: string;
    target: string;
    turn: number;
}

/**
 * Independent axis of advance within a multi-axis operation.
 * Each axis has its own contiguous objective chain and assigned brigades.
 * Multiple axes can converge on a shared terminal objective.
 */
export interface OperationAxis {
    axis_id: string;
    name: string;
    assigned_brigades: FormationId[];
    /** Designated main effort brigade — highest basePower at launch. Full combat power. */
    main_brigade?: FormationId;
    /** All other brigades on this axis. Reduced combat power, reduced casualties. */
    support_brigades?: FormationId[];
    /** Authored physical assembly floor at an approach to the current objective. */
    minimum_staged_brigades?: number;
    /** Assigned brigades required on friendly approaches before a new objective is attacked. */
    minimum_forward_brigades?: number;
    /** Authored axis sequence must not skip forward while its current objective is unreachable. */
    preserve_objective_sequence?: boolean;
    /** Opt-in phase gate (see OperationAxisLatePhase). Absent => today's behavior. */
    late_phase?: OperationAxisLatePhase;
    objectives: string[];
    current_objective_index: number;
    status: 'executing' | 'stalled' | 'complete';
    failure_count: number;
    consecutive_failures_on_current: number;
    momentum: number;
    last_result?: 'captured' | 'failed' | 'stalemate' | 'approach';
    attack_attempt_count: number;
    objective_capture_count: number;
    movement_only_execution_turns: number;
    idle_execution_turn_streak: number;
    /** Consecutive turns where attack on current objective resulted in catastrophic outcome.
     *  After 2 consecutive catastrophics on the same target, axis stalls — no commander
     *  sends men to die at the same fortified position three turns running. */
    consecutive_catastrophic_on_current?: number;
    /** Turns spent waiting for a sibling axis to capture a shared current objective.
     *  When an axis is idle and about to stall, but another executing axis in the same
     *  operation is advancing on the same objective, the idle axis waits up to
     *  MAX_SHARED_OBJECTIVE_WAIT_TURNS before stalling. Reset on objective advance. */
    shared_objective_wait_turns?: number;
    /** Friendly OSID where this axis's brigades stage during planning. */
    staging_osid?: string;
    /** Diagnostic (write-only): set true at launch-readiness check when this axis's
     *  current objective has zero approach OSIDs (front-unreachable from any friendly
     *  position). Does NOT change execution flow — silent-skip behavior is preserved.
     *  The op still launches on its other axes; this axis stays in 'executing' but
     *  never attacks. Persists through to AxisAAR for post-mortem visibility.
     *  See LATE_WAR_OPERATION_COMBAT_DELIVERY_MEGA_LANE Phase C, sector_offensive_launch_helpers.ts. */
    unreachable_at_launch?: boolean;
    /** Typed diagnostic for axes that fail the opening-attack launch gate.
     *  ENGINE-HEALTH B3 (2026-09-19): `'insufficient_donation'` is RETIRED — nothing
     *  writes it any more. Inadequate donor support now declines the Tactical Group
     *  augmentation (see `tg_formation_decline`) instead of refusing the axis. The
     *  literal is retained so saves and run artifacts written before the repair still
     *  load and read back correctly. */
    launch_blocker?: 'participants_below_attack_floor' | 'participants_below_assembly_floor' | 'no_approach_osid' | 'zero_eligible_axis' | 'recent_catastrophic_losses_at_objective' | 'insufficient_donation';
    /**
     * REASON-CODE INSTRUMENTATION, topic `tg_formation` — ENGINE-HEALTH B3 (2026-09-19).
     * Written ONLY when `AWWV_DEBUG_REASON_CODES` requests it, so a default run never
     * carries this field and the save hash is unmoved.
     *
     * Why this axis's Tactical Group AUGMENTATION was declined. A decline is not an
     * operation failure: the axis continues under the ordinary opening-attack gates with
     * its own participants at their real strength, and no donor cost is paid.
     */
    tg_formation_decline?: TgFormationDeclineDetail;
    /**
     * REASON-CODE INSTRUMENTATION, topic `axis_reject` — item 3. Written ONLY
     * when `AWWV_DEBUG_REASON_CODES` requests it, so a default run never carries
     * this field and the save hash is unmoved.
     *
     * `launch_blocker: 'zero_eligible_axis'` above names THAT every candidate was
     * rejected. It never names WHICH predicate rejected them, and the three states
     * it collapses call for opposite remedies: nobody adjacent at all, brigades
     * present but the objective unreachable from where they stand, or brigades
     * present and targetable but predicted too weak. This field is the
     * discrimination, on the artifact rather than on stdout.
     */
    launch_blocker_detail?: AxisRejectionDetail;
    /**
     * Diagnostic-only snapshot of the most recent opening-attack readiness
     * evaluation. Written only for `AWWV_DEBUG_REASON_CODES=axis_reject` and
     * never read by engine decisions. Unlike `launch_blocker_detail`, this is
     * retained when readiness succeeds so the launch verdict can be compared
     * with downstream brigade-order generation from the same artifact.
     */
    launch_readiness_detail?: AxisLaunchReadinessDetail;
    /**
     * Diagnostic-only order-generation outcomes for this axis in the current
     * turn. Written only for `AWWV_DEBUG_REASON_CODES=axis_reject`.
     */
    order_generation_details?: AxisOrderGenerationDetail[];
    /** Battles conducted by this axis this turn (reset each turn). */
    battles_this_turn?: number;
    /** Battles resolved against this axis's current objective this turn. */
    objective_battles_this_turn?: number;
    /** Total battles conducted by this axis since operation start. */
    total_battles?: number;
}

/**
 * REASON-CODE INSTRUMENTATION (topic `tg_formation`) — ENGINE-HEALTH B3 (2026-09-19).
 *
 * Why a Tactical Group augmentation was declined at `formTgsAtReadyTransition`. Replaces
 * the retired `insufficient_donation` launch blocker, which reported an OPERATION failure
 * for what is only a declined augmentation — hence `operation_remains_executable`, which
 * is the fact the old reason code got wrong.
 *
 * Every field is a value the formation path already computes. Nothing here is read by any
 * predicate, and the whole object is absent on a default run.
 */
export interface TgFormationDeclineDetail {
    declined: true;
    /** `no_eligible_donors` = the pool was empty; `donation_below_readiness` = it was too weak. */
    reason: 'no_eligible_donors' | 'donation_below_readiness';
    anchor_brigade_id: string;
    anchor_personnel: number;
    faction: string | null;
    donor_count: number;
    /** Sum of `personnel_lent` over the candidate pool (falloff/cap/floor already applied). */
    donated_personnel: number;
    /** Faction's readiness fraction — the HRHB band is visible here rather than implied. */
    readiness_fraction: number;
    /** `readiness_fraction * anchor_personnel`. */
    required_donation: number;
    /** Always true: a declined augmentation never refuses the underlying operation. */
    operation_remains_executable: true;
}

/**
 * REASON-CODE INSTRUMENTATION (topic `axis_reject`) — the discrimination behind
 * a `zero_eligible_axis` verdict.
 *
 * Every field is a value `axisHasExecutableOpeningAttack` already computes and
 * discards on its way to returning `false`. Nothing here is recomputed and
 * nothing here is read by any predicate.
 */
export interface AxisRejectionDetail {
    /**
     * Which of the three collapsed states this rejection actually was:
     *   dead_axis                    — no brigade adjacent and none in transit.
     *   not_reachable_from_position  — brigades exist, but the predictor does not
     *                                  offer the objective from where they stand.
     *                                  This is the genuinely-still-marching case.
     *   present_too_weak             — brigades are adjacent and targetable, and
     *                                  every predicted outcome fell below threshold.
     */
    collapsed_state: 'dead_axis' | 'not_reachable_from_position' | 'present_too_weak';
    /** Brigades counted by the gate, INCLUDING committed-in-transit ones. */
    gate_adjacent: number;
    /** Brigades physically adjacent — the ones that actually concentrate power. */
    staged_adjacent: number;
    /** Predicted-outcome threshold this axis was judged against. */
    threshold: string;
    /** One record per candidate, sorted by brigade id. */
    brigades: AxisRejectionBrigadeFact[];
}

export interface AxisLaunchReadinessDetail {
    executable: boolean;
    result_state: 'executable' | AxisRejectionDetail['collapsed_state'];
    /** Immutable opening objective evaluated by launch prediction. */
    objective: string;
    gate_adjacent: number;
    staged_adjacent: number;
    threshold: string;
    brigades: AxisRejectionBrigadeFact[];
}

export interface AxisOrderGenerationDetail {
    brigade_id: FormationId;
    turn: number;
    phase: CorpsOperation['phase'];
    location_osid: string;
    objective: string | null;
    objective_controller: FactionId | null;
    tactically_adjacent: boolean;
    threshold: string | null;
    predicted_outcome: string | null;
    power_ratio: number | null;
    /** The attacker's firepower deficit the battle would apply (1 = none). `power_ratio`
     *  is by mass and leaves it out (MASS-DOCTRINE, rulings §75). Null when no forecast. */
    firepower_deficit_mult: number | null;
    concentrated_outcome: string | null;
    decision:
        | 'objective_missing_or_friendly'
        | 'direct_attack'
        | 'direct_attack_unavailable'
        | 'direct_attack_below_threshold'
        | 'direct_attack_capacity_reached'
        | 'march_to_approach'
        | 'attack_intermediate'
        | 'defend_no_route_or_viable_target'
        | 'in_transit_skipped';
    issued_target_osid: string | null;
}

/**
 * Per-candidate record inside {@link AxisRejectionDetail}. Sorted by `id`.
 *
 * EVERY FIELD IS REQUIRED, WITH `null` FOR "DID NOT APPLY", and that is a
 * deliberate departure from the optional-field shape the underlying probe uses.
 * Two reasons. First, absence carries no byte-identity value here: the whole
 * parent object is absent on a default run, so optionality inside it buys
 * nothing and only widens the GameState optional-field surface that
 * `tests/strict_null_inventory_progress.test.ts` exists to hold down — six new
 * optional fields for one diagnostic is a bad trade. Second, a reader diffing
 * two rejections wants `"skip_reason": null` to mean "this brigade was
 * considered", not to wonder whether the key was dropped by a serializer.
 */
export interface AxisRejectionBrigadeFact {
    id: FormationId;
    /** False when the brigade was dropped before any prediction was attempted. */
    considered: boolean;
    /** THE REASON CODE. Non-null exactly when `considered` is false. */
    skip_reason: 'missing' | 'wrong_faction' | 'inactive' | 'below_personnel_floor' | 'disrupted' | null;
    /** Whether the predictor offered the objective from this brigade's position. */
    found_in_predictor: boolean | null;
    predicted_outcome: string | null;
    power_ratio: number | null;
    /** Outcome with stack concentration applied, or null when it did not apply. */
    concentrated_outcome: string | null;
}

/** Named corps operation (multi-turn: planning → execution → recovery). */
export interface CorpsOperation {
    name: string;
    type: 'general_offensive' | 'sector_attack' | 'strategic_defense' | 'reorganization' | 'feint' | 'probe';
    /**
     * Does a victory by this operation result in HOLDING the ground? Added 2026-08-26.
     *
     * WHY THIS EXISTS. `attack_resolution_osid.ts` used to read `flip = won && !isProbeOp` — the
     * resolver computed a victory and a boolean deleted its consequence. Measured in n294 with the
     * only control that settles it, the 148 decisive victories won by REAL operations in the same
     * run: probe decisive wins are **statistically indistinguishable** from them (median power
     * ratio 6.13 vs 6.18, median defender casualties 151 vs 144). Probes were winning the same
     * fights, at the same odds, killing the same numbers — and **157 decisive victories were being
     * discarded by fiat.** The probe channel also carried 61.7% of all attacker casualties in the
     * war for zero ground.
     *
     * The engine had no way to say "won, but holds nothing", because occupation is a CONSEQUENCE
     * of the flip (`:1560` walks the attacker in AFTER control changes) rather than a cause of it.
     * This field is that missing statement.
     *
     * ⚠ NOT A PROXY FOR `type`, and the test is: a predicate is a proxy iff it cannot vary WITHIN
     * a type. This can — a `sector_attack` run as a spoiling attack, a raid or a demonstration sets
     * it false; a reconnaissance that converts to exploitation sets it true. **Stated plainly
     * because a reviewer will spot it: TODAY exactly one factory sets it false, so its behaviour
     * is currently identical to `op.type === 'probe'`. The payoff is structural, not immediate.**
     *
     * ⚠ DEFAULT TRUE at every read site (`?? true`). An attack that has not declared it does not
     * intend to hold is an ordinary attack. Defaulting false would delete a large share of combat
     * captures and breach the anchors — that is the one variant of this change that is
     * unambiguously wrong.
     *
     * ⚠ READ IT OFF THE UN-PHASE-GATED HANDLE. In `attack_resolution_osid.ts`, `activeOp` is
     * present for any phase but `activeOperationId` is written ONLY in `execution` — which is why
     * 25% of combat captures LOOK opless in the artifacts while the engine has their operation
     * perfectly well. Read `activeOp`, never `executionOp`.
     *
     * ⇒ THE INTENDED LONG-TERM CARRIER IS BRIGADE POSTURE, not this field. `BrigadePosture`
     * already has a `'probe'` member and posture is per-formation and per-battle, so it answers
     * opless battles natively and without a default. It is not usable yet: `buildProbeOperation`
     * does not set it and the only writer is `bot_early_war.ts:141`. If this effect ever needs to
     * reach opless battles, non-corps formations or player-ordered raids, move it to posture —
     * a brigade's intent belongs to the brigade, not to the paperwork above it.
     */
    occupies_on_victory?: boolean;
    phase: 'planning' | 'execution' | 'recovery';
    started_turn: number;
    phase_started_turn: number;
    /**
     * P3 mismatch rider (launch order confirmation). The planning-phase `phase_started_turn`
     * recorded at the sector planning -> execution transition, so a launch that the same turn's
     * order emission refuses (zero participant attack orders, zero participant movement) can be
     * demoted back to planning with its planning clock intact. Optional; absent on saves and
     * operations that never launched through `advanceSectorOffensives`.
     */
    planning_phase_started_turn?: number;
    /**
     * P3 mismatch rider. Number of zero-order launches demoted back to planning by
     * `confirmLaunchedOperationOrders`. The second ends the operation `zero_eligible_axis`.
     * Optional; absent until the first demotion.
     */
    launch_demotion_count?: number;
    /**
     * RECOVERY-ROSTER (ruling §88). The turn this operation first entered execution, stamped only
     * if absent by `markOperationExecuting` (all four execution writers call it) and deleted by
     * `confirmLaunchedOperationOrders` when a same-turn launch is demoted or ended
     * `zero_eligible_axis`. A recovering operation without it went from planning straight to
     * recovery, so its participants never left the line and stay on their own sector's defence
     * roster (`isStandingOgDefenseBrigadeAvailable`). Optional: an old save without it reads as
     * "never executed". A pure function of the turn; no wall-clock.
     * @persistence optional-persisted
     */
    execution_started_turn?: number;
    target_settlements?: SettlementId[];
    participating_brigades: FormationId[];
    // --- Multi-axis structure (standard for all operations) ---
    /** Independent axes of advance. When present, per-axis fields drive execution. */
    axes?: OperationAxis[];
    // --- Sector offensive fields (type === 'sector_attack') ---
    /**
     * Primary sector anchor — the sector this operation is anchored to.
     * Under the sector-anchored launch contract (Phase 3), this must be set at launch
     * and the default eligible brigade pool must be derived from this sector's assigned brigades.
     * Do NOT add a separate `primary_sector_id` field — this IS the primary sector anchor.
     */
    sector_id?: string;

    // --- Sector-anchored launch contract — Phase 2 scaffolding (not yet populated) ---
    /** Sectors explicitly contributing attachments or accepting transferred risk. */
    supporting_sector_ids?: string[];
    /** Brigade IDs drawn from the primary sector at launch time. Stored for traces. Deterministic order. */
    primary_sector_brigades?: string[];
    /** Brigade IDs from outside the primary sector, explicitly attached as reinforcements. Deterministic order. */
    attached_brigades?: string[];
    /** Why non-primary brigades are present. Absent = all brigades from primary sector. */
    reinforcement_source?: 'adjacent_sector' | 'corps_reserve' | 'army_loan';
    /** Ordered OSID targets (legacy flat list — used when axes is absent). */
    objectives?: string[];
    /** Next OSID to attack (legacy — used when axes is absent). */
    current_objective_index?: number;
    /** Turns of preparation required (from scope). */
    planning_duration?: number;
    /** Explicit authored delivery mode for an operation-owned preparation probe. */
    preparation_probe_delivery?: 'subordinate';
    /** Authored live-roster floor; when absent, the operation type default applies. */
    minimum_viable_participants?: number;
    /** Active, non-disrupted, non-empty authored formations required before planning may transition to execution. */
    minimum_assembled_participants?: number;
    /** Authored synchronized operation: every live axis must have an executable opening attack before launch. */
    require_all_axes_ready?: boolean;
    /** Authored execution quality for exceptional operations; defaults to 1.0. */
    execution_attack_power_mult?: number;
    /** A decisive same-axis breach may advance a second participating brigade. */
    coordinated_advance?: boolean;
    /** Fraction of participating brigades with adequate supply (0-1). */
    supply_readiness?: number;
    /** Consecutive objective captures (legacy — used when axes is absent). */
    momentum?: number;
    /** Result of last objective attack (legacy — used when axes is absent). */
    last_result?: 'captured' | 'failed' | 'stalemate' | 'approach';
    /** Total failures across all objectives (legacy — used when axes is absent). */
    failure_count?: number;
    /** Consecutive failures on current objective (legacy — used when axes is absent). */
    consecutive_failures_on_current?: number;
    /** Friendly OSID where brigades stage during planning phase. */
    staging_osid?: string;
    /** Cumulative objective attack attempts (legacy — used when axes is absent). */
    attack_attempt_count?: number;
    /** Cumulative objectives captured (legacy — used when axes is absent). */
    objective_capture_count?: number;
    /** Execution turns spent maneuvering (legacy — used when axes is absent). */
    movement_only_execution_turns?: number;
    /** Consecutive idle execution turns (legacy — used when axes is absent). */
    idle_execution_turn_streak?: number;
    /**
     * Never-ending-op exit (P3 brief 13, ruling 1). Consecutive execution turns on which bot
     * order emission gave no participant an attack order and no participant a move in flight
     * (`recordExecutionOrderSilence`). At 5 the operation leaves through the no-attack exit
     * whatever its lifetime attack count. Optional and absent whenever it is 0, so saves that
     * predate it load unchanged.
     */
    silent_execution_turn_streak?: number;
    /** Operation-specific attack approval override. */
    min_attack_outcome?: CorpsDirective['min_attack_outcome'];
    /** Operation tempo preset. */
    tempo?: 'methodical' | 'standard' | 'all_out';
    /** Main effort objective. */
    schwerpunkt_osid?: string;
    /** First-turn artillery preparation toggle. */
    artillery_preparation?: boolean;
    /** Launch immediately from planning when set. */
    force_launch?: boolean;
    /** True if this operation was ever force-launched by the player. Permanent — not cleared on recovery. */
    was_force_launched?: boolean;
    /** One-shot guard: true once the faction-asymmetric FORCE-LAUNCH patron_confidence
     *  consequence has been charged for this op (apply-force-launch-consequences). Prevents
     *  re-charging the same override every turn the op stays active. Player-only: never set
     *  in headless (was_force_launched is never set on the bot path) → byte-identical baselines. */
    force_launch_consequence_applied?: boolean;
    /** Internal consumption flag for artillery preparation. */
    artillery_preparation_consumed?: boolean;
    /** Reason the operation entered recovery.
     *  ENGINE-HEALTH B3 (2026-09-19): `'insufficient_donation'` is RETIRED as a producible
     *  reason — it reached this union only by being propagated from the removed
     *  opening-attack donation gate. Retained so pre-repair saves and run artifacts still
     *  load and read back correctly. */
    recovery_reason?: 'completed' | 'max_failures' | 'orphaned_sector' | 'no_logged_attempt' | 'manual_termination' | 'probe_complete' | 'brigade_attrition' | 'political_blocked' | 'planning_invalidated' | 'no_launch_readiness' | 'defender_power_too_high' | 'participants_below_attack_floor' | 'participants_below_assembly_floor' | 'no_approach_osid' | 'zero_eligible_axis' | 'insufficient_donation' | 'offensive_ops_suppressed' | 'ceasefire' | 'tg_cohesion_exhausted' | 'tg_max_lifecycle';
    /**
     * Council fix 3 (src/sim/combat/oct1995_ceasefire.ts): recorded once, on the first turn the
     * October 1995 general ceasefire binds, on an offensive that was executing. Each axis (key
     * `axis_id`, or `__op__` for a single-axis operation) may conclude only the objective it was
     * already fighting for: its cap is that objective's index, or -1 when it had not yet attacked.
     * Once every axis has moved past its cap or stopped executing, the operation stands down
     * (recovery reason `ceasefire`). Optional; absent on every operation outside the ceasefire.
     */
    ceasefire_stand_down?: { from_turn: number; objective_cap_by_axis: Record<string, number> };
    /**
     * REASON-CODE INSTRUMENTATION, topic `tg_formation` — ENGINE-HEALTH B3 (2026-09-19).
     * Legacy single-axis counterpart of `OperationAxis.tg_formation_decline`. Absent on a
     * default run.
     */
    tg_formation_decline?: TgFormationDeclineDetail;
    /** Named officer commanding this operation (if any). */
    commander_officer_id?: string;
    /** Named tactical_commander leading this op's Tactical Group anchor assault (ADR-0006 Phase 3A).
     *  Distinct from `commander_officer_id` (the planning/corps-modifier role): this officer's
     *  competence/aggression applies to the TG ANCHOR brigade only, not donors. Optional scalar —
     *  omitEmpty-safe, undefined when ENABLE_TG_FORMATION is off; no schema migration (schema stays
     *  v34, mirrors army_hq_op_id / op_kind_donor_policy additive pattern). */
    tg_commander_officer_id?: string;
    /** True when this operation was launched from the pre-planned operations catalog
     *  (vs auto-generated by the bot during a sector offensive). Used for theater-aware
     *  follow-on suppression: only pre-planned ops reset the inter-theater cooldown. */
    is_pre_planned?: boolean;
    /** Preserve the authored objective order during planning reconciliation.
     *  Triggered historical operations use sequential routes that must not skip an
     *  unreachable waypoint merely because a deeper objective has a live approach. */
    preserve_objective_sequence?: boolean;
    /** True when this operation was authored by the player via the ops modal and
     *  injected by the `inject-authored-operations` war-phase step (Free War Phase 4,
     *  #67). Provenance tag only — does not change execution. Optional/omitEmpty so
     *  bot and pre-planned ops stay byte-identical. */
    authored_by_player?: boolean;
    /** True when this operation was built by the engine from a presidential REQUEST-OP
     *  directive (Presidential Command Model slice 2/N): the president named the target
     *  OSID, the engine auto-selected the force + axis/staging and injected it via the
     *  `inject-op-directive` war-phase step. Provenance tag only — does not change
     *  execution. Optional/omitEmpty so bot and pre-planned ops stay byte-identical. */
    requested_by_president?: boolean;

    // --- Operation preparation sub-phases (within planning) ---
    /** Current sub-phase of preparation (only meaningful when phase === 'planning'). */
    preparation_sub_phase?: PreparationSubPhase;
    /** Turns elapsed in preparation (incremented each turn while phase === 'planning'). */
    preparation_turns_elapsed?: number;
    /** Max preparation turns before forced decision (derived from commander aggressiveness). */
    preparation_max_turns?: number;
    /** Intel confidence snapshot at assessment time (for briefing display). */
    intel_confidence_at_assessment?: number;
    /** Supply readiness snapshot at assessment time (for briefing display). */
    supply_readiness_at_assessment?: number;
    /** Commander's estimated force ratio (accuracy depends on intel + competence). */
    force_ratio_estimate?: number;
    /** Commander's go/no-go recommendation. */
    commander_assessment?: CommanderAssessment;
    /** Snapshot of commander's go/no-go recommendation at the moment of presidential approval or force-launch.
     *  Set once at decision time; never recomputed. Survives recovery reset. */
    commander_assessment_at_launch?: CommanderAssessment;
    /** Number of postponements (max 2 before forced abort). */
    postponement_count?: number;
    /** Active probe sub-action within preparation. */
    active_probe?: OperationActiveProbe;
    /** Ownership link for a subordinate probe created by an opted-in planning parent. */
    preparation_probe_link?: PreparationProbeLink;
    /**
     * SOLE-DEFENDER-STRIP (rulings §80, §82): brigade id -> the OSID it stood on when this
     * operation drew it although it was the last own brigade on that enemy-adjacent own cell
     * (a floor re-admission, or the exempt phased-axis handoff brigade). Written once, at spawn
     * (`spawnCorpsOperationFromOpportunity`), as a pure function of state at spawn; read once, at
     * operation end (`issuePostOperationReturnMarches`), which sends each listed brigade back to
     * that cell or the nearest vacant enemy-adjacent cell of its own sector. Nothing else reads it.
     * Keys are sorted (strictCompare) when written and iterated in strictCompare order.
     * Omitted when empty, so operations that drew no sole defender stay byte-identical.
     * An old save without it means no return for that operation.
     * The finished-op copy in `CorpsCommandState.last_completed_operation` keeps the field; it is
     * inert there (nothing reads it), per ruling §84.
     * @persistence optional-persisted
     */
    drawn_sole_defender_cells?: Record<FormationId, string>;

    // --- AAR accumulator fields (populated during lifecycle) ---
    /** Per-turn log entries for the operation AAR. */
    weekly_log?: OperationWeeklyEntry[];
    /** Total personnel of participating brigades at operation start. */
    initial_strength?: number;
    /** Pending casualties from battles this turn (drained into weekly_log). */
    pending_casualties?: PendingOperationCasualties;
    /** Previous turn's objective control snapshot for diff (OSID→faction). */
    _prev_objective_state?: Record<string, string | null>;

    /** Legacy: true on an emergency defensive operation. Its creator was retired (RF-emergency-defense
     *  2026-11-15); kept so older saves load. Such an op gets the `limited` donor policy. */
    is_emergency?: boolean;

    // --- Synchronized operation fields (Army HQ Gathering v0.4.7) ---
    /** If part of a synchronized operation, the sync op name */
    sync_operation_name?: string;
    /** Earliest turn to launch (from sync window) */
    sync_launch_after?: number;

    // --- Corps-wide operation reinforcement (brigade concentration) ---
    /** Brigades loaned from other sectors for this operation, with source tracking. */
    loaned_brigades?: Array<{
        brigade_id: FormationId;
        source_sector_id: string;
        arrived: boolean;
    }>;

    // --- Combat feedback counters (for API commanders / GUI) ---
    /** Battles conducted this turn (reset each turn). */
    battles_this_turn?: number;
    /** Battles resolved against the current flat-operation objective this turn. */
    objective_battles_this_turn?: number;
    /** OSIDs captured this turn (reset each turn). */
    territory_gained_this_turn?: number;
    /** Total battles since operation started. */
    total_battles?: number;
    /** Total OSIDs captured since operation started. */
    total_territory_gained?: number;

    // --- Reevaluation diagnostics ---
    /** Log of reevaluation checks (when brigades are lost mid-operation). */
    reevaluation_log?: Array<{
        turn: number;
        reason: string;
        decision: 'continue' | 'abort';
        active_brigades: number;
        total_personnel: number;
    }>;

    // --- Phase 4 (Force Quality Foundation) — readiness trait snapshot ---
    /** Snapshot of force-quality readiness traits + the input snapshot at plan-creation
     *  time. Populated when the operation was emitted from a commander plan with
     *  force_quality_traits attached. Carried through the lifecycle and copied into
     *  the AAR at finalize. Optional + zero-default for back-compat with prior saves. */
    force_quality_traits_at_launch?: import('../sim/combat/commander/commander_state.js').ForceQualityPlanSnapshot;
    /** Phase 4: true if force-quality readiness gated the proposal (operation_readiness < threshold).
     *  Diagnostic flag — does not affect combat math. */
    force_quality_blocked_at_launch?: boolean;
    /** Phase 4: max axes derived from axis_coordination soft gate; 1 means single-axis only. */
    force_quality_max_axes_at_launch?: number;

    // --- Army HQ Operation linkage (ADR-0005 v3.0) ---
    /** When set, this operation is carried out as part of a faction-wide Army HQ op
     *  (cross-corps donor pool, doubled cohesion bleed, frequency-capped). Optional
     *  scalar — omitEmpty-safe, undefined when ENABLE_TG_ARMY_HQ_OPS is off; no schema
     *  migration (mirrors the v2.3 tg_recent_compositions additive pattern, schema stays v34). */
    army_hq_op_id?: ArmyHqOpId;
    /** Army-HQ telemetry snapshot captured at TG-dissolution time (beginRecovery). The op's TG is
     *  dissolved when the op enters recovery, but finalizeOperationAAR runs only after the recovery
     *  window elapses — by then the live TG is gone, so the telemetry must be snapshotted up front
     *  (P2 #48). finalizeOperationAAR prefers the live TG, falling back to this snapshot. Only set
     *  when ENABLE_TG_ARMY_HQ_OPS is on AND the op was carried by an Army-HQ TG; otherwise undefined
     *  (omitEmpty-safe, no schema migration — mirrors the army_hq_op_id additive pattern). */
    army_hq_telemetry_snapshot?: import('../sim/combat/operation_aar.js').ArmyHqOpAarTelemetry;

    // --- Tactical Group donor policy (ADR-0005 Phase 2 routing) ---
    /** Per-operation donor policy classifying how this op forms its Tactical Group:
     *  'full' (offensive — full donor pull), 'limited' (emergency — capped donors),
     *  'none' (probe/feint — anchor-only, no TG). When unset, the kind-derived default
     *  from `classifyOpDonorPolicy` applies (keyed off `type` + `is_emergency`). Optional
     *  scalar — omitEmpty-safe, undefined when ENABLE_TG_FORMATION is off; no schema
     *  migration (mirrors the army_hq_op_id additive pattern, schema stays v34). */
    op_kind_donor_policy?: 'full' | 'limited' | 'none';
}

// === Tactical Group / Operational Group entity (ADR-0005 v2.0) ===
// Canonical OG per Rulebook v0.9.0 §5.7 + Systems Manual v0.9.0 §6.3.
// Engine internals use TG nomenclature per ADR-0005 decision #18.
// ADR-0006 separately handles STANDING OGs (corps_front_sectors); these types
// model TEMPORARY OGs/TGs for offensive operations.

/** Tactical Group identifier. Format: "tg:<corps_id>:<op_id>:<anchor_brigade_id>". */
export type TgId = string;

/** Army HQ Operation identifier. Format: "ahq:<faction_id>:<scenario_year>:<op_name>". */
export type ArmyHqOpId = string;

/** TG lifecycle status. */
export type TgStatus = 'forming' | 'engaged' | 'recovering' | 'dissolved';

/** Per-donor contribution within a TG. See ADR-0005 §Schema. */
export interface TgDonorContribution {
    brigade_id: FormationId;
    source_corps_id: FormationId;
    /** BFS hops anchor→donor at TG formation; frozen for determinism. */
    distance_hops: number;
    personnel_lent: number;
    heavy_equipment_lent: { tanks: number; artillery: number; aa_systems: number };
    /** Per-brigade casualty tally (ADR-0005 Hard Invariant #3); pro-rata bookkeeping. */
    casualties_so_far: number;
    equipment_losses_so_far: { tanks: number; artillery: number; aa_systems: number };
    /** Cohesion bleed applied at ready→execution; locked 8 turns. */
    cohesion_bleed_applied: number;
}

/** Canonical Operational Group entity (engine TG naming), primary offensive
 *  ops construct under ADR-0005 v2.0+. Schema-stable from v19; v2.0 ships the
 *  shape with empty defaults; v2.2 lights it up via sub-flags. */
export interface TacticalGroup {
    id: TgId;
    /** Anchor brigade's parent corps; ownership backref. */
    corps_id: FormationId;
    /** Associated CorpsOperation.id, or ArmyHqOpId for faction-scope ops. */
    op_id: string;
    /** When set, this TG is part of an Army HQ op (faction-scope donor pool). */
    army_hq_op_id?: ArmyHqOpId;
    /**
     * The corps whose CorpsOperation this TG serves: its stable lifecycle identity together with
     * `op_id` (zombie-TG fix, 2026-11-16). Differs from `corps_id` when the anchor is a brigade
     * of another corps. Absent on TGs formed before the field existed; those keep the legacy
     * host-corps = `corps_id` match.
     */
    host_corps_id?: FormationId;
    anchor_brigade_id: FormationId;
    /** Pre-sorted by brigade_id (strictCompare) for determinism. */
    donor_contributions: TgDonorContribution[];
    /** Mirrors anchor.location_osid. */
    location_osid: string;
    status: TgStatus;
    formed_on_turn: number;
    dissolved_on_turn?: number;
    /** OG cohesion per canon §6.3; drains per-turn. */
    cohesion: number;
    /** Idempotency marker for the last operation-owned exhaustion tick. */
    last_exhaustion_tick_turn?: number;
}

/**
 * ARBiH OG→Division promotion record (ADR-0006 historical reorganization).
 *
 * A one-way IDENTITY / COMMAND-ECHELON re-badge of a standing OG into a permanent Division.
 * Records the upgrade so it is queryable and persistent across future turn-boundary sector rebuilds.
 * `corps_front_sectors` is itself a materialized persisted snapshot; this record drives its next
 * projected display_name. NO force inflation: no brigades/personnel/equipment
 * are added — the SAME brigades are re-badged under the Division identity.
 *
 * Determinism: written only inside the ENABLE_TG_OG_PROMOTION gate; one-way (never demoted).
 * Optional/omitEmpty-safe — schema stays v34.
 */
export interface OgPromotionRecord {
    /** Corps whose standing OG was promoted. */
    corps_id: FormationId;
    /** Faction (always 'RBiH' — promotion is ARBiH-specific). */
    faction: FactionId;
    /** OG ordinal that was promoted (1-based). */
    og_ordinal: number;
    /** Promoted Division number from an explicit, verified (corps, OG ordinal) mapping. */
    division_number: number;
    /** New display identity, e.g. "21. Division". */
    division_display_name: string;
    /** Turn the promotion took effect (frozen; one-way). */
    promoted_on_turn: number;
}

/** Faction-wide cross-corps offensive entity (Krivaja-95, Farz 95
 *  pattern). Capped at most once per year per faction per ADR-0005 §Army HQ
 *  Operations. v2.0 scaffold; v3.0 wires triggers + pipeline step. */
export interface ArmyHqOperation {
    id: ArmyHqOpId;
    faction_id: FactionId;
    name: string;
    /** Corps owning the anchor brigade. */
    anchor_corps_id: FormationId;
    /** Same-faction corps with eligible brigades; cross-corps regardless of adjacency. */
    donor_corps_ids: FormationId[];
    /** Active TG carrying out the op (set at TG formation). */
    tg_id?: TgId;
    status: 'queued' | 'planning' | 'executing' | 'recovering' | 'completed';
    formed_on_turn: number;
    /** First real CorpsOperation execution-to-recovery transition; retained after completion. */
    recovery_started_turn?: number;
    /** floor((started_turn - 1) / 52); for the once-per-year gate. */
    scenario_year: number;
}

/** Independent sector stances — each sector can differ from its corps stance. */
export type SectorStance = 'fortify' | 'defend' | 'elastic' | 'active_defense' | 'screening';

export interface SectorStanceOrder {
    sector_id: string;
    /** New: sets sector_stance directly (not brigade postures). */
    stance: SectorStance;
}

/**
 * Corps-level directive: what the corps commander tells subordinate brigades to do.
 * Generated each turn by bot_corps_ai.ts; consumed by bot_brigade_ai_osid.ts.
 * Replaces per-brigade strategic scoring — brigades execute, corps decides.
 *
 * Deterministic: all arrays sorted by strictCompare.
 */
export interface CorpsDirective {
    /** Front segments this corps is responsible for covering. */
    assigned_front_ids: string[];
    /** OSIDs the corps wants attacked this turn (priority-sorted, highest first). */
    offensive_targets: string[];
    /** OSIDs that must be held at all costs (chokepoints, enclaves, corridors). */
    hold_osids: string[];
    /** OSIDs to avoid attacking (heartland, political constraints). */
    avoid_osids: string[];
    /** Maximum simultaneous attackers per target OSID. */
    max_attackers_per_target: number;
    /** Fraction of subordinate brigades to keep in reserve (0.0–0.5). */
    reserve_fraction: number;
    /** Minimum predicted outcome to approve an attack. */
    min_attack_outcome: 'decisive_victory' | 'victory' | 'costly_victory' | 'stalemate' | 'repulsed';
    /** Aggression modifier from doctrine phase (-0.1 to 0.15). */
    aggression_modifier: number;
    /** Per-sector offensive targets (sector_id → target OSIDs). Multi-sector corps only. */
    sector_targets?: Record<string, string[]>;
    /** Sector IDs that are under-density and need brigade reinforcement. */
    reinforce_sector_ids?: string[];
    /** Priority sector for offensive concentration (sector with most offensive targets). */
    priority_sector_id?: string;
    /** Explicit brigade-to-sector reassignment orders from density equalization.
     *  Brigade AI reads these and issues column march orders to move brigades to their assigned sector. */
    sector_reassignment_orders?: Array<{
        brigade_id: string;
        to_sector_id: string;
        /**
         * Set on a relief march the corps commander has committed: an empty-sector relief
         * (computeEmptySectorReliefReassignments) or a home-sector recall of a displaced brigade
         * (computeHomeSectorReliefReassignments, DISPLACED-LINE-NO-RETURN, ruling §90). Its march
         * releases a dug-in donor, like an operation-authorized order (package P2 step 1).
         */
        empty_sector_relief?: true;
        /**
         * DISPLACED-LINE-NO-RETURN (rulings §90, §99 (j), §100): set, with `empty_sector_relief`, on
         * a home-sector recall. Its target is derived from the brigade at every consumer (its corps's
         * front cells in its home municipality, `homeRecallTargetOsids`), so `to_sector_id` is NOT
         * read for it: sector ids are re-numbered after corps orders. Optional; absent on every
         * other entry and in older saves (no recall then).
         */
        home_recall?: true;
    }>;
}

/**
 * Army HQ directive forcing a corps to launch an operation.
 * Rare — army commander overriding corps-level caution for strategic necessity.
 */
export interface ArmyHQOverride {
    corps_id: string;
    operation_name: string;
    min_brigades: number;
    target_osids: string[];
    reason: string;
    issued_turn: number;
    type: 'offensive' | 'probe' | 'feint';
    max_brigades?: number;
}

/**
 * Player-authored operation definition (Free War Phase 4, #67).
 * Captured by the desktop IPC handler when the player authors a new op, then
 * consumed once engine-side by the `inject-authored-operations` war-phase step.
 * Sets OBJECTIVES only — never writes OSID control (control flips in combat
 * resolution exclusively). Participants are brigade-only (attack-floor +
 * isEligibleOperationFormation enforce this at injection).
 */
export interface AuthoredOpDef {
    corps_id: FormationId;
    name: string;
    type: CorpsOperation['type'];
    objectives: string[];
    axes?: OperationAxis[];
    participating_brigades: FormationId[];
    sector_id?: string;
    staging_osid?: string;
    target_settlements?: SettlementId[];
    tempo?: CorpsOperation['tempo'];
    min_attack_outcome?: CorpsOperation['min_attack_outcome'];
    schwerpunkt_osid?: string;
    artillery_preparation?: boolean;
    planning_duration?: number;
}

/** Per-corps command state. */
export interface CorpsCommandState {
    command_span: number;
    subordinate_count: number;
    og_slots: number;
    active_ogs: FormationId[];
    corps_exhaustion: number;
    stance: CorpsStance;
    active_operations: CorpsOperation[];
    reserves_committed_until_turn?: number;
    /** Corps directive for subordinate brigades (generated each turn by corps AI). */
    directive?: CorpsDirective | null;
    /** Queue of operation names to inject when current op completes. */
    queued_operations?: string[];
    /** Number of consecutive probe operations launched without a full attack. Reset on full op or completion. */
    consecutive_probes?: number;
    /** Last completed operation — used for theater-aware follow-on suppression. */
    last_completed_operation?: CorpsOperation | null;
    /** Turn on which the last operation completed — used for post-op cooldown. */
    last_completed_operation_turn?: number;
    /**
     * Per-OSID failure tracking for offensive targets.
     * Maps OSID → { failure_count, cooldown_until_turn }.
     * When an objective is attempted N times without capture, it enters a cooldown
     * period and is excluded from future targeting until the cooldown expires.
     * Prevents suicidal repeated assaults on hardened positions.
     */
    failed_offensive_objectives?: Record<string, { failure_count: number; cooldown_until_turn: number }>;
    /** True if this corps was decided by AI commander this turn. Formula bot skips AI-decided corps. */
    ai_decided?: boolean;
    /** AI commander's assessment text for this corps (displayed in UI). */
    ai_assessment?: string;
    /** Diagnostic: why this corps is/isn't launching operations. */
    status_reason?: string;
    /** Diagnostic: gate audit trace for operation launch evaluation. */
    op_launch_trace?: string[];
    /** Latest commander-generated reinforcement pressure signals for Army HQ consumption. */
    commander_reinforcement_requests?: Array<{
        zone_id: string;
        brigades_needed: number;
        priority: 'critical' | 'high' | 'medium' | 'low';
    }>;
    /** Persistent commander state for v0.8 intelligent corps AI. */
    commander_state?: CommanderState;
    /** Turn number when command stabilization cooldown expires (Wave 4). Set after Stabilize action. */
    stabilization_cooldown_until?: number;
    /** Player's ordered stance (level-1 accept/reject of a SET_STANCE proposal). Holds for the turn it was issued; cleared at turn end by the `clear-player-ordered-stances` war step. */
    player_ordered_stance?: string | null;
    /** Formula bot's recommended stance computed this turn. Set by generateCorpsStanceOrders; read by Level 1 proposal generation. */
    ai_recommended_stance?: CorpsStance;
    /** v0.8.4 Phase D: Player response to op proposal at Level 1. Cleared each turn by apply-autonomy-transition.
     *  `force_launched` distinguishes a proactive/override force-launch (Direct Intervention — tags the emitted op
     *  as force-launched and costs CA) from an ordinary Commit/accept-proposal. Only the force-launch IPC handlers set it. */
    player_op_response?: { plan_id: string; approved: boolean; turn: number; force_launched?: boolean };
    /**
     * Player-authored operation staged by the desktop IPC handler (Free War Phase 4, #67).
     * Consumed ONCE by the `inject-authored-operations` war-phase step (validate →
     * filter participants → build CorpsOperation → clear). Always cleared after
     * processing. OPTIONAL — absent in old saves and all headless scenarios, so the
     * injection step early-outs and stays byte-identical when no corps has one. */
    pending_authored_op?: { def: AuthoredOpDef; turn: number; ca_cost: number };
    /**
     * Lightweight rejection record set by `inject-authored-operations` when a staged
     * pending_authored_op fails validation (so the UI can surface why the op did not
     * launch). Overwritten each injection attempt; never blocks. Optional — absent in
     * headless scenarios. */
    authored_op_rejection?: { op_name: string; reason: string; turn: number };
    /**
     * STOP-OP presidential lever (Presidential Command Model slice 1/N). The
     * president halts a LIVE operation, trading the military opportunity for
     * command authority. Staged by the desktop IPC handler (stage-op-halt-order →
     * op_halt.cjs) and consumed ONCE by the `apply-op-halts` war-phase step, which
     * finds the matching live op in active_operations, releases its commander,
     * removes it via the canonical clean-removal path, appends halted_op_record, and
     * ALWAYS clears this field. OPTIONAL — absent in old saves and all headless
     * scenarios, so the apply step early-outs and stays byte-identical when no corps
     * has one. The political-consequence dimension (patron_confidence gain etc.) is a
     * deliberate FOLLOW-UP, not this slice. */
    pending_op_halt?: { op_id?: string; op_name?: string; turn: number; ca_cost: number };
    /**
     * Append-only log of operations the president has halted via STOP-OP (one entry
     * per applied halt). Surfaced to the UI and consumed by the (follow-up) political
     * consequence wiring. Optional — absent in headless scenarios. `operation_id`
     * (AAR id format) and `executed_attacks` keep a halted op's attack evidence,
     * since a halt writes no AAR; both are absent in records from older saves. */
    halted_op_record?: { op_name: string; turn: number; operation_id?: string; executed_attacks?: number }[];
    /**
     * REQUEST-OP presidential lever (Presidential Command Model slice 2/N). The
     * president names a strategic OBJECTIVE (target_osid) for this corps; the engine
     * then builds the operation the way a commander would — auto-selecting the force
     * and an axis/staging toward the target. The president does NOT pick brigades or
     * axes. Staged by the desktop IPC handler (stage-op-directive-order →
     * op_directive_staging.cjs) and consumed ONCE by the `inject-op-directive`
     * war-phase step, which auto-selects available eligible brigades, builds a
     * reachable axis (friendly staging adjacent to the target), validates, injects a
     * CorpsOperation tagged requested_by_president, and ALWAYS clears this field.
     * OPTIONAL — absent in old saves and all headless scenarios, so the inject step
     * early-outs and stays byte-identical when no corps has one.
     *
     * `forced_over_objection` (Presidential Command Model slice "force-op pushback"):
     * set true by the desktop UI ONLY when the player confirmed past a SHOWN commander
     * objection (queryDirectiveObjection returned recommendedAction !== 'launch'). When
     * true and the op injects, `inject-op-directive` tags the op was_force_launched +
     * commander_assessment_at_launch and records a presidential override on the CO
     * (override_count / cowed bump). OPTIONAL — absent in headless → no consequence path. */
    pending_op_directive?: { target_osid: string; turn: number; ca_cost: number; forced_over_objection?: boolean };
    /**
     * Lightweight rejection record set by `inject-op-directive` when a staged
     * pending_op_directive cannot be built into a viable op (objective already owned,
     * no reachable friendly staging, too few available brigades). Surfaced to the UI;
     * overwritten each attempt; never blocks. Optional — absent in headless scenarios. */
    op_directive_rejection?: { target_osid: string; reason: string; turn: number };
    /**
     * REPLACE-CO presidential lever (Presidential Command Model slice 3/N). The
     * president sacks this corps's current commanding officer and installs a
     * replacement (an explicit reserve officer or an auto-picked successor), trading
     * command authority for a cohesion/morale cost. Staged by the desktop IPC handler
     * (stage-co-replacement-order → co_replacement.cjs) and consumed ONCE by the
     * `apply-co-replacements` war-phase step, which reuses relieveOfficer (retires the
     * current CO, installs the reserve/acting replacement for RELIEF_ACTING_DURATION,
     * emits officer_relieved), applies the returned morale hit, writes a
     * co_replacement_record, and ALWAYS clears this field. OPTIONAL — absent in old
     * saves and all headless scenarios, so the apply step early-outs and stays
     * byte-identical when no corps has one. */
    pending_co_replacement?: { replacement_officer_id?: string; turn: number; ca_cost: number };
    /**
     * Append-only log of corps-CO replacements the president has ordered via REPLACE-CO
     * (one entry per applied replacement). Surfaced to the UI and consumed by any
     * follow-up consequence wiring. Optional — absent in headless scenarios. */
    co_replacement_record?: {
        relieved_officer_id: string;
        replacement_officer_id: string | null;
        turn: number;
        /** Present only when the President's explicit pick could not be seated (G1): the pick and why. */
        requested_officer_id?: string;
        pick_fallback?: 'requested_officer_not_eligible';
    }[];
    /**
     * Append-only log of faction-asymmetric COMMAND-LEVER CONSEQUENCES (Presidential
     * Command Model §4) applied to this corps: the deferred political fallout of a
     * REPLACE-CO that triggered an officer-corps revolt, or a FORCE-OP forced past a
     * commander objection. Each entry carries the lever, the faction, the
     * patron_confidence / internal_cohesion deltas applied, and (replace-CO only) whether
     * a revolt fired. Structurally matches `CommandFrictionRecord`
     * (sim/combat/command_lever_consequences.ts) — declared inline to avoid a state→sim
     * import. Written ONLY by player-only apply steps (gated on pending_co_replacement /
     * pending_op_directive.forced_over_objection) → absent in headless scenarios, so
     * baselines stay byte-identical. Surfaced by the consequence-receipt read-model. */
    command_friction_record?: {
        lever: 'replace_co' | 'force_op' | 'stop_op';
        faction: FactionId;
        corps_id: string;
        turn: number;
        patron_confidence_delta: number;
        cohesion_delta: number;
        revolt: boolean;
    }[];
}

/** Operational group activation order. */
export interface OGActivationOrder {
    corps_id: FormationId;
    donors: Array<{ brigade_id: FormationId; personnel_contribution: number }>;
    focus_settlements: SettlementId[];
    posture: BrigadePosture;
    max_duration: number;
}

/** Settlement holdout state (Peace phase settlement-level control). */
export interface SettlementHoldoutState {
    holdout: boolean;
    holdout_faction: FactionId;
    /** Attacker currently attempting to clear the holdout (may not yet control settlement). */
    occupying_faction?: FactionId;
    holdout_resistance: number;
    holdout_since_turn: number;
    /** Turns without supply connection to same-faction territory. */
    isolated_turns: number;
}

/**
 * Canonical phase names (game phase, not turn sub-phase).
 * Phase 0 = Pre-War; Peace phase = Early War (Phase_Specifications_v0_3_0, Phase_0/Phase_I specs). // legacy-phase-term-ok
 */
export type PhaseName = 'peace' | 'war';

export interface FormationAssignment {
    kind: 'region' | 'edge' | 'sector';
    region_id?: string;
    edge_id?: string;
    /** Sector ID when kind === 'sector'. Set by brigade-to-sector sync. */
    sector_id?: string;
    /** Role within sector: 'front', 'reserve', or 'rear' (sector-attached but not at the line). */
    role?: 'front' | 'reserve' | 'rear';
}

export interface FormationOpsState {
    fatigue: number; // finite number >= 0; persisted operational fatigue may be fractional
    last_supplied_turn: number | null; // null or <= current turn
}

// Peace phase.0: Formation lifecycle states (Systems Manual §5)
export type FormationReadinessState = 'forming' | 'active' | 'overextended' | 'degraded';

// Peace phase.0: Formation types (Systems Manual §4)
export type FormationKind = 'militia' | 'brigade' | 'operational_group' | 'corps_asset' | 'corps' | 'og' | 'army_hq' | 'jna_phantom' | 'hv_phantom' | 'paramilitary';

export interface FormationState {
    id: FormationId;
    faction: FactionId;
    name: string;
    created_turn: number;
    status: 'active' | 'inactive';
    assignment: FormationAssignment | null;
    tags?: string[]; // optional, descriptive only, no gameplay meaning
    ops?: FormationOpsState; // Phase 10: operational degradation tracking
    force_label?: ArmyLabel; // optional, presentational army label (ARBiH/VRS/HVO) for visibility
    // Peace phase.0: Formation organization substrate
    kind?: FormationKind; // default: 'brigade' for backward compatibility
    /** Troops in formation. Brigades: spawn at MIN_BRIGADE_SPAWN (1000), reinforce from pool up to MAX_BRIGADE_PERSONNEL (2500). When absent, treat as 1000. */
    personnel?: number;
    readiness?: FormationReadinessState; // default: 'active' for backward compatibility
    cohesion?: number; // [0,100] formation cohesion, affects effectiveness and collapse risk
    /** Willingness to fight [0,100]. Non-monotonic. Distinct from cohesion (tactical effectiveness). Gates retreat resistance. */
    morale?: number;
    experience?: number; // [0,1] formation experience (Peace phase / System 10)
    /** Unit honor/decoration title. Affects combat power: slavna (1.10×), viteska (1.20×). ARBiH decoration system; reflects veteran status and battle-hardened capability. */
    honor?: 'slavna' | 'viteska';
    activation_gated?: boolean; // true if activation is blocked by time, authority, or supply constraints
    activation_turn?: number | null; // turn when formation activated (null if still forming)
    // System 3: Heavy equipment state.
    equipment_state?: EquipmentState;
    // System 9: Doctrine eligibility and activation.
    doctrine_state?: DoctrineState;
    /** HQ settlement for map placement and clickable icon. When set, icon is drawn at this settlement; when absent, fallback to municipality centroid. */
    hq_sid?: SettlementId;
    /** Command-only operational HQ anchor for corps/army HQ drilldowns. Does not imply tactical field presence. */
    hq_osid?: SettlementId;
    /** Operational settlement ID (OSID). Set at creation from hq_sid via canonical_to_operational_map. */
    location_osid?: SettlementId;
    // --- Brigade Operations System fields ---
    /** Brigade posture (War phase). Default: 'hold'. */
    posture?: BrigadePosture;
    /** True when brigade is defending its ethnic homeland (auto-set by posture system). */
    home_defense_active?: boolean;
    /** Countdown from 2 after a retreat; 0 = expired. Enables counterattack posture eligibility. */
    counterattack_window_turns?: number;
    /** Dig-in construction progress [0.0, 1.0]; full effect at >= 0.75; resets on displacement/move. */
    dig_in_progress?: number;
    /** Parent corps formation ID (null = unattached). */
    corps_id?: FormationId | null;
    /** Typed brigade composition (tanks, artillery, infantry). */
    composition?: BrigadeComposition;
    /** Equipment class for progression (police → light_infantry → mountain). See recruitment_types.EquipmentClass. */
    equipment_class?: string;
    /** 1-turn disruption flag from AoR reshaping; reduces pressure output. */
    disrupted?: boolean;
    /** Turns on current OSID without moving; resets on move; caps at MAX_ENTRENCHMENT (6). */
    entrenchment_turns?: number;
    /** HoI: consecutive successful defenses; resets on move or attacker success; caps at MAX_RESILIENCE_STREAK (4). */
    defense_streak?: number;
    /** HoI: turns remaining disrupted (0 = not disrupted); set by push-back outcome. */
    disrupted_turns?: number;
    /** Consecutive turns at morale 0; after 3+, 5% personnel attrition per turn. */
    zero_morale_turns?: number;
    /**
     * LANE-NIGHTSHIFT-N4-CANON-AMENDMENT (Engine Invariants v0.7.0 §6.2.4 +
     * Systems Manual v0.7.0 §6.4, 2026-05-03): consecutive turns at
     * morale <= MORALE_OVERRIDE_THRESHOLD (15). Increments each turn when
     * morale <= 15; resets to 0 when morale > 20 (5-point hysteresis band).
     * When this counter reaches MORALE_OVERRIDE_TURNS (8), the brigade
     * dissolves on the next dissolution check regardless of personnel cap —
     * BUT ONLY when the env flag MORALE_OVERRIDE_ENABLED is true (shadow-flag
     * default-off; counter increments either way for diagnostic visibility).
     * Save/load: persisted; absent on legacy saves deserializes to 0.
     */
    morale_low_streak?: number;
    /** How many battle outcomes this formation has processed through morale drift. Used for habituation — diminishing morale effect of combat over time. */
    battle_outcome_count?: number;
    /** Per-brigade personnel cap. When set, overrides MAX_BRIGADE_PERSONNEL for reinforcement. Derived from OOB max_personnel field. Varies by formation type and faction — historical brigades ranged from 1500 (enclave) to 3500 (mechanized). */
    max_personnel?: number;
    /** WIA trickleback: wounded pending return to this formation (only return when out of combat). */
    wounded_pending?: number;
    /** Counter-attack tracking: OSID this brigade retreated from and the turn it happened.
     *  Only the retreated brigade may initiate a counter-attack against this OSID next turn. */
    last_retreat_from?: { osid: string; turn: number };
    /** Fog of war: OSID where this brigade's attack was repulsed/catastrophic.
     *  Lifts fog for this target — brigade learned enemy strength the hard way. */
    last_repulsed_from?: { osid: string; turn: number };
    // Peace-phase Overhaul: proto-brigade lifecycle tracking
    /** Municipality where formation originally emerged (for naming displaced-origin brigades). */
    origin_mun?: string;
    /** Municipality the brigade's soldiers originally came from (refugees/displaced). Informational. */
    displaced_from?: string;
    /** Turn when formation was promoted to its current kind. */
    promoted_turn?: number;
    /** OOB brigade catalog entry matched on promotion (inherits name/corps/equipment). */
    matched_oob_id?: string;
    /** Per-brigade terrain defense bonus from OOB (e.g. mountain/fortified position). Multiplicative: × (1 + bonus). */
    defense_terrain_bonus?: number;
    /** When set, formation recruits from this faction's militia pools instead of its own. Cross-faction recruitment (e.g. HVO-designation ARBiH brigades recruiting from Croatian pools). */
    recruit_pool_faction?: FactionId;
    /** Fallback OSID where brigade reforms if stranded with no retreat path. Set from OOB. */
    fallback_osid?: string;
    /** Stranded brigade lifecycle status. 'none' = not stranded, 'holding' = isolated and degrading,
     *  'reconnected' = friendly path restored (clears next turn), 'collapsed' = dissolved.
     *  Managed by update-stranded-brigade-lifecycle pipeline step. */
    stranded_status?: 'none' | 'holding' | 'reconnected' | 'collapsed';
    /** Turn when brigade first became stranded (entered 'holding' status). */
    stranded_since_turn?: number;
    /** Last turn when brigade was reachable to a same-corps sector front via friendly OSID path. */
    last_reachable_turn?: number;
    /** Origin OSID — where this brigade was raised / permanently based. Used for home distance effectiveness. Set at creation, never changes. */
    home_osid?: string;
    /** Elite reserve base OSID used for return after loan termination/recall. */
    base_osid?: string;
    /** Sub-segment this brigade is assigned to defend (AoR). Materialized at turn boundaries and persisted with the standing-OG snapshot. */
    assigned_sub_segment_id?: string;
    /** Garrison unit — only defends, never attacks. Set from OOB (e.g. VRS 65th Protection Regiment). */
    garrison?: boolean;
    /** Target OSID for paramilitary sweep. When set, this paramilitary unit marches to and captures this OSID, then dissolves. */
    paramilitary_target?: string;
    /** Turns remaining until paramilitary unit reaches target and captures it. */
    paramilitary_eta?: number;
    /** Paramilitary mode: 'rear_pocket' (default) or 'offensive' (Drina valley ethnic cleansing). */
    paramilitary_mode?: 'rear_pocket' | 'offensive';

    /** Fractional scavenge accumulator — sub-integer amounts from battlefield scavenging.
     *  When a brigade scavenges 0.3 tanks from a battle, it's stored here.
     *  When the accumulator reaches ≥1.0, a whole unit is granted and debited. */
    scavenge_accumulator?: { tanks: number; artillery: number };

    // --- OOB Rework: Brigade history, decorations, elite loan, lifecycle ---
    /** Brigade combat history (engagement log + running tallies). Initialized on first battle or at creation. */
    brigade_history?: BrigadeHistory;
    /** Decorations awarded to this brigade (earned during the war). Highest tier bonus applies (no stacking). */
    decorations?: BrigadeDecoration[];
    /**
     * Historical distinction potential: this unit has the character to earn this tier.
     * Reduces decoration-earning thresholds by ~30% (tier_1) / 35% (tier_2/3).
     * Set from OOB for units that earned decorations in the historical war; replaces
     * the old `historical_decorations` start-of-war pre-award.
     */
    distinction_potential?: 'tier_1' | 'tier_2' | 'tier_3';
    /** Elite loan lifecycle state (army-level elite units only). */
    elite_loan_state?: EliteLoanState;
    /** Formation lifecycle status. Default 'active'. Set by lifecycle event processing. */
    lifecycle_status?: 'active' | 'forming' | 'disbanded' | 'merged' | 'destroyed' | 'withdrawn' | 'displaced';
    /** Turn when formation was destroyed (for reconstitution delay calculation). */
    destruction_turn?: number;
    /** Turn at which a JNA phantom brigade withdraws (equipment handed off, formation removed). */
    withdrawal_turn?: number;
    /** VRS equipment decay factor [0,1]. Applied as multiplier to equipment ratio. 1.0 = full effectiveness, 0.6 = floor. */
    equipment_decay?: number;
    /** Brigade officer quality [0,1]. Abstracted command competence at brigade level. Grows with combat experience, decays with casualties. Faction defaults: VRS starts high (~0.55), ARBiH starts low (~0.05), HVO stable (~0.225). */
    officer_quality?: number;
    /** Progressive war story — regenerated each war turn from brigade_history. */
    war_story?: BrigadeWarStory;
    /** Corps/Army aggregate combat summary — computed each war turn from subordinate brigade_histories. */
    combat_summary?: CombatSummary;

    // --- Fall-1995 mechanics (corps-level only — used when kind === 'corps') ---
    /**
     * Corps operational coordination coherence [0,1]. Default 1.0 (full coherence).
     * Decays under multi-front simultaneous pressure, adjacent-OSID losses, severed C2
     * (NATO Deliberate Force / similar), and parallel-command-crisis events.
     * Thresholds:
     *  - < 0.7: corps cannot launch new offensive ops
     *  - < 0.5: brigades cannot be assigned to defend OSIDs > 1 hop from current location
     *  - < 0.3: corps "fragments" — brigades retreat independently
     * Models the operational-level coordination failure that destroyed VRS 2KK in Sept 1995
     * (per `docs/40_reports/proposals/20260523_ENGINE_SYNTHESIS_FALL_1995.md` §3 E-B1).
     */
    coordination_coherence?: number;
    /**
     * Strategic depth [0,1]. Default 1.0. Computed from friendly-adjacent municipalities,
     * distance to nearest non-friendly front, and partner-force presence (e.g. SVK arc for
     * VRS 2KK pre-Storm). Storm event drops 2KK strategic_depth ~0.7 → ~0.1.
     * Used as input to coordination_coherence decay rate. See synthesis §3 E-B3.
     */
    strategic_depth?: number;
    // === Tactical Group donor accounting (ADR-0005 v2.0) ===
    // Current donation state — cleared on TG dissolution. Sum of values must
    // never exceed brigade.personnel. effectivePersonnel = personnel - sum(values).
    /** Personnel currently lent out to one or more TGs. Hard Invariant #1: at most one TG per brigade. */
    personnel_lent_by_tg?: Record<TgId, number>;
    /** Heavy equipment currently lent out to TGs. */
    equipment_lent_by_tg?: Record<TgId, { tanks: number; artillery: number; aa_systems: number }>;
    /** Absolute turn count after which brigade is eligible to donate again
     *  (Hard Invariant #2: TG_DONOR_COOLDOWN_TURNS = 6). */
    tg_cooldown_until_turn?: number;
    /** Per-scenario donation count (anti-fire-hose cap; max MAX_DONATIONS_PER_SCENARIO = 6). */
    tg_donations_this_scenario?: number;
    /** ADR-0005 v3.0 Phase D: absolute turn until which POSITIVE ambient cohesion drift is
     *  suppressed for a donor on an Army HQ op (recovery-suppression Pyrrhic cost). Never
     *  clamps below the faction floor; only zeroes upward drift. Set at TG formation; gated
     *  by ENABLE_TG_ARMY_HQ_OPS so flag-off leaves cohesion_drift byte-identical. */
    tg_recovery_suppressed_until_turn?: number;
}

export interface FrontPostureAssignment {
    edge_id: string;
    posture: PostureLevel;
    // integer >= 0, default 0 (allocation counter; no effects yet)
    weight: number;
}

export interface FrontPostureState {
    // keyed by edge_id
    assignments: Record<string, FrontPostureAssignment>;
}

export interface FrontRegionPostureAssignment {
    region_id: string;
    posture: PostureLevel;
    weight: number;
}

export interface FrontRegionPostureState {
    // keyed by region_id
    assignments: Record<string, { posture: PostureLevel; weight: number }>;
}

export interface FrontPressureState {
    edge_id: string;
    // signed pressure: positive means “side_a advantage”, negative means “side_b advantage”
    // side_a / side_b are derived from current front_edges snapshot when present
    value: number; // integer, can be negative
    max_abs: number; // maximum absolute value observed
    last_updated_turn: number;
}

export interface FrontEdgeState {
    edge_id: string;
    a: SettlementId;
    b: SettlementId;
    side_a: FactionId | null;
    side_b: FactionId | null;
}

export interface FrontSegmentState {
    edge_id: string;
    active: boolean;
    created_turn: number;
    since_turn: number;
    last_active_turn: number;
    // Deterministic scaffolding for future static-front hardening (no mechanics yet).
    // consecutive turns currently active (0 if inactive)
    active_streak: number;
    // maximum active_streak ever achieved
    max_active_streak: number;
    // Deterministic scaffolding for future pressure/supply/exhaustion coupling (no mechanics yet).
    // current friction counter (integer >= 0)
    friction: number;
    // maximum friction ever observed (integer >= 0)
    max_friction: number;
}

/**
 * HoI-style assignable front segment (contiguous hostile boundary component).
 * Distinct from edge-keyed front_segments used for friction/hardening scaffolding.
 */
export interface AssignableFrontSegmentState {
    front_id: string;
    edge_ids: string[];
    side_a: FactionId | null;
    side_b: FactionId | null;
    /** Deterministic proxy for segment extent (edge count for now). */
    length_edges: number;
    /** Optional player/scenario label (e.g. "Sarajevo line"). */
    name?: string;
    /** Phase 3 planned: theatre ownership for this segment. */
    theatre_id?: string;
}

export interface TheatreState {
    id: string;
    name: string;
    faction: FactionId;
    army_ids?: FormationId[];
    region_scope?: MunicipalityId[];
}

export interface AuthorityProfile {
    authority: number;
    legitimacy: number;
    control: number;
    logistics: number;
    exhaustion: number;
}

export interface PatronState {
    material_support_level: number; // 0..1
    diplomatic_isolation: number; // 0..1
    constraint_severity: number; // 0..1
    patron_commitment: number; // 0..1
    last_updated: number; // turn index
}

export interface InternationalVisibilityPressure {
    sarajevo_siege_visibility: number; // 0..1
    enclave_humanitarian_pressure: number; // 0..1
    atrocity_visibility: number; // 0..1
    negotiation_momentum: number; // 0..1
    composite_ivp?: number; // 0..1
    last_major_shift: number | null; // turn index
}

/** Retired smuggling-route record (moved from the deleted smuggling_routes.ts, 2026-11-17).
 * Retired 2026-11-17 (Fable consult 6): the supply-reserve economy is not modelled in 1.0; kept optional so old saves load; no new game creates it.
 * @persistence compatibility-only */
export interface SmugglingRouteState {
    id: string;
    /** Capacity [0-100]. */
    capacity: number;
    /** Whether the route was disrupted that turn. */
    disrupted: boolean;
    /** Cumulative turns the route had been active. */
    active_turns: number;
}

/** Retired F1i 2026-11-16: humanitarian convoys are not modelled in 1.0; kept optional so old saves load; nothing writes it. */
export interface PendingConvoyDecision {
    id: string;
    target_enclave: string;
    route_faction: FactionId;
    supply_amount: number;
    decision?: 'allow' | 'block' | 'divert';
}

/** Retired F1i 2026-11-16: humanitarian convoys are not modelled in 1.0; kept optional so old saves load; nothing writes it. */
export interface ConvoyDecisionRecord {
    id: string;
    turn: number;
    target_enclave: string;
    route_faction: FactionId;
    target_faction: FactionId;
    supply_amount: number;
    decision: 'allow' | 'block' | 'divert';
    decided_by: 'player' | 'bot';
}

/** Paramilitary deployment request awaiting player authorization. */
export interface ParamilitaryRequest {
    /** Target OSID to capture. */
    target_osid: string;
    /** Faction requesting deployment. */
    faction: FactionId;
    /** Estimated paramilitary strength (personnel). */
    strength: number;
    /** Operational mode: rear-pocket cleanup or offensive sweep. */
    mode?: 'rear_pocket' | 'offensive';
    /** Projected civilian casualties as an integer count. Required for player-facing ask-mode review. */
    estimated_civilian_risk?: number;
    /** Player decision: 'allow' deploys paramilitary, 'deny' skips, 'regular' flags for corps priority. */
    decision?: 'allow' | 'deny' | 'regular';
}

/** The player's answer to one paramilitary request (written by `resolvePlayerParamilitaryDecisions`). */
export interface ParamilitaryRequestDecisionRecord {
    /** Absent on request answers; only the standing-order variant carries a kind. */
    kind?: undefined;
    id: string;
    turn: number;
    target_osid: string;
    faction: FactionId;
    strength: number;
    decision: 'allow' | 'deny' | 'regular';
    mode?: 'rear_pocket' | 'offensive';
    estimated_civilian_risk?: number;
}

/**
 * A standing order the manual (Full Control) player gave with no request pending (§6 mechanics item 2, signed
 * 2026-11-23). It has no target and no `decision`: the order sits in its own field, never `decision: 'allow'`.
 * It is the side's own record (the own-record readers count it, so it ends the no-card historical default),
 * and every per-target reader skips it: no receipt, grade, cost-ledger line, deployment or spawn. Id
 * `paramilitary_order:${turn}:${faction}` (deterministic; one per faction per turn, the latest order wins).
 * Written only by `recordPlayerParamilitaryStandingOrder` (paramilitary_sweep.ts).
 */
export interface ParamilitaryStandingOrderRecord {
    kind: 'standing_order';
    id: string;
    turn: number;
    faction: FactionId;
    order: 'always_allow' | 'always_deny' | 'ask';
    /** Never present: a standing order answers no request, so it has no target and no decision. */
    target_osid?: never;
    decision?: never;
}

export type ParamilitaryDecisionRecord = ParamilitaryRequestDecisionRecord | ParamilitaryStandingOrderRecord;

/** Whether a paramilitary history row is a target-less standing order (§6 item 2); per-target readers skip these. */
export function isParamilitaryStandingOrderRecord(record: unknown): record is ParamilitaryStandingOrderRecord {
    return record !== null && typeof record === 'object' && (record as { kind?: unknown }).kind === 'standing_order';
}

export interface OfficerDecisionRecord {
    id: string;
    turn: number;
    faction: FactionId;
    event_id: string;
    event_type: string;
    officer_id: string;
    current_commander_id?: string;
    corps_id?: string;
    decision: 'acknowledged' | 'override_confirmed' | 'replacement_accepted';
    new_officer_id?: string;
    outgoing_officer_id?: string;
}

export type MunicipalitySupportType =
    | 'weapons_shipment'
    | 'staff_priority'
    | 'croatian_support_package';

export interface MunicipalitySupportOrder {
    faction: FactionId;
    mun_id: MunicipalityId;
    type: MunicipalitySupportType;
    staged_turn: number;
}

export interface EmbargoProfile {
    heavy_equipment_access: number; // 0..1
    ammunition_resupply_rate: number; // 0..1
    maintenance_capacity: number; // 0..1
    smuggling_efficiency: number; // 0..1
    external_pipeline_status: number; // 0..1
}

export interface MaintenanceCapacity {
    base_capacity: number; // 0..1
    skilled_technicians: number; // 0..1
    spare_parts_availability: number; // 0..1
    workshop_access: number; // 0..1
    external_support: number; // 0..1
}

export interface CapabilityProfile {
    year: number;
    equipment_access?: number; // 0..1
    equipment_operational?: number; // 0..1
    training_quality: number; // 0..1
    organizational_maturity: number; // 0..1
    croatian_support?: number; // 0..1
    doctrine_effectiveness?: Record<string, number>;
}

export interface EquipmentState {
    operational_heavy: number;
    degraded_heavy: number;
    non_operational_heavy: number;
    total_heavy: number;
    maintenance_deficit: number; // 0..1
    last_maintenance: number | null; // turn index
}

export type WatchedOperationBlocker =
    | ''
    | 'active_primary_corps'
    | 'active_secondary_corps'
    | 'cooldown_decline_state'
    | 'already_owned_objectives'
    | 'empty_live_axes'
    | 'validation_warning'
    | 'validation_blocker'
    | 'build_failure'
    | 'accepted_injected';

export interface WatchedOperationDefenderPowerBreakdown {
    base: number;
    posture_mult: number;
    entrenchment_mult: number;
    supply_mult: number;
    terrain_mult: number;
    terrain_class_mult: number;
    to_terrain_mult: number;
    per_brigade_terrain_bonus: number;
    corps_def_mult: number;
    resilience_mult: number;
    front_density_mult: number;
    ethnic_mult: number;
    final_env_mult: number;
    disruption_mult: number;
    officer_mult: number;
    fatigue_mult: number;
    home_mult: number;
    morale_mult: number;
    equipment_quality_mult: number;
}

export interface WatchedOperationTraceRow {
    operation_id: string;
    operation_name: string;
    canonical_window: string;
    catalog_status: 'present' | 'missing' | 'not_applicable';
    eligibility_status: 'eligible' | 'not_eligible' | 'unknown';
    launch_status: 'launched' | 'blocked' | 'not_launched' | 'unknown';
    delivery_status: 'blocked' | 'unknown' | 'missing';
    blocker_code: WatchedOperationBlocker | string;
    typed_blocker: WatchedOperationBlocker | string;
    turn: number;
    launch_objective_osid?: string;
    launch_primary_defender_id?: FormationId;
    launch_defender_count?: number;
    launch_defender_ids?: FormationId[];
    launch_defender_power_by_id?: Array<{
        formation_id: FormationId;
        power: number;
        stacked_power: number;
        breakdown?: WatchedOperationDefenderPowerBreakdown;
    }>;
    launch_feasibility_ratio?: number;
    launch_attacker_power?: number;
    launch_defender_power?: number;
}

export interface PreplannedOperationSatisfiedByStart {
    corps_id: FormationId;
    operation_name: string;
    faction: FactionId;
    turn: number;
    objective_count: number;
}

export type DoctrineType = 'INFILTRATE' | 'ARTILLERY_COUNTER' | 'COORDINATED_STRIKE' | 'STATIC_DEFENSE' | 'ATTACK' | 'DEFEND';

export interface DoctrineState {
    active: DoctrineType | null;
    eligible: Record<DoctrineType, boolean>;
    active_turns: number;
}

export interface NegotiationState {
    pressure: number; // integer >= 0, monotonically non-decreasing
    last_change_turn: number | null; // null or <= current turn
    // Phase 12A: Negotiation capital (spendable leverage currency)
    capital: number; // integer >= 0, can go up/down
    spent_total: number; // integer >= 0, monotonic
    last_capital_change_turn: number | null; // null or <= current turn
}

export interface FactionState {
    id: FactionId;
    profile: AuthorityProfile;
    // No map yet: keep as generic IDs for future AoR assignment.
    areasOfResponsibility: string[];
    // Input-only field for supply reachability reporting (no gameplay effects yet).
    supply_sources: string[]; // settlement sids
    // System 1: Patron pressure and IVP effects.
    patron_state?: PatronState;
    // System 2: Arms embargo asymmetry profile.
    embargo_profile?: EmbargoProfile;
    // System 3: Maintenance capacity (per faction).
    maintenance_capacity?: MaintenanceCapacity;
    // System 10: Capability progression profile.
    capability_profile?: CapabilityProfile;
    // Command capacity for Phase 9: integer >= 0, default 0 (no extra capacity configured).
    // If > 0, applies global scaling when total demand exceeds capacity.
    command_capacity?: number;
    // Phase 11A: Negotiation pressure accounting (no deal-making yet).
    negotiation?: NegotiationState;
    // Phase 0: Pre-War Capital (non-renewable). RS=100, RBiH=70, HRHB=40 (Phase_0_Spec §4.1).
    prewar_capital?: number;
    // Phase 0: Declaration pressure accumulation; declares when >= 100 (Phase_0_Spec §4.4).
    declaration_pressure?: number;
    // Phase 0: Faction has declared (RS or HRHB independence).
    declared?: boolean;
    // Phase 0: Turn when faction declared; null if not declared.
    declaration_turn?: number | null;
}

export interface MilitiaPoolState {
    mun_id: MunicipalityId;
    /** Faction for (mun_id, faction) pool. Non-null for composite-key pools. */
    faction: FactionId | null; // null allowed for legacy single-per-mun pools
    available: number; // integer >= 0
    committed: number; // integer >= 0, reserved for later conversion to formations
    exhausted: number; // integer >= 0, reserved for later attrition and displacement effects
    updated_turn: number; // integer, last mutation turn, deterministic from state.meta.turn (NOT wall clock)
    tags?: string[]; // optional labels, no mechanics
    fatigue?: number; // Phase 10: integer >= 0, irreversible operational degradation
    /**
     * Schema v38: militia wounded awaiting return to `available`, integer >= 0.
     *
     * Only manpower actually drawn from `available` by a militia-only battle is credited
     * here, so WIA recovery can never CREATE manpower in a pool the defenders were not
     * taken from. Militia defence is NOT capped by `available` — that field is the
     * post-mobilization recruitment residual, structurally 0 wherever militia-only defence
     * occurs, so capping by it would delete historically attested local defence.
     * See docs/20_engineering/MILITIA_BRIGADE_FORMATION_DESIGN.md.
     */
    wounded_pending?: number;
}

/**
 * Formation spawn directive (FORAWWV H2.4). When present and active for current turn, pipeline may run formation spawn.
 */
export interface FormationSpawnDirective {
    /** Which kind to spawn: militia only, brigade only, or both (militia first by policy). */
    kind?: 'militia' | 'brigade' | 'both';
    /** Turn when directive is active; if absent, active when present. */
    turn?: number;
    /** Allow forming formations from displaced when conditions met. */
    allow_displaced_origin?: boolean;
}

// Phase 21: Population displacement state (per municipality)
export interface DisplacementState {
    mun_id: MunicipalityId;
    original_population: number; // immutable baseline from census or existing data
    displaced_out: number; // cumulative people who left this municipality; reduced only when routed survivors return (RB9 return rule)
    displaced_in: number; // cumulative (people who arrived from other municipalities)
    /** When set, displaced_in is split by recruiting faction (Bosniak→RBiH, Serb→RS, Croat→HRHB) so pool population can add to the correct faction's pool at this mun. */
    displaced_in_by_faction?: Partial<Record<FactionId, number>>;
    lost_population: number; // cumulative (killed, emigrated, unreachable - abstracted)
    last_updated_turn: number; // integer, last mutation turn
    /** OSID-level tracking: origin OSID → count displaced from. */
    displaced_out_by_osid?: Record<string, number>;
    /** OSID-level tracking: destination OSID → count settled in. */
    displaced_in_by_osid?: Record<string, number>;
    /**
     * Pressure path (siege trigger), per side holding settlements here: consecutive turns its
     * settlements were under front pressure with none supplied, and the turn last counted (a
     * gap restarts the count). A side is absent when the condition does not hold; the field is
     * absent when no side qualifies. Persisted so a save round trip keeps the count (DA1).
     */
    unsupplied_pressure_by_side?: Partial<Record<FactionId, { turns: number; last_turn: number }>>;
    /**
     * A6 (SD9, broader bright-line panel batch A round 2): per side holding settlements here,
     * the integer parts-per-million remainder of the siege outflow, carried week to week so a
     * pocket under 1,000 people still drains at the sourced rate instead of rounding to 0.
     * Always in [0, 1e6). Advances on the attempted outflow (`wanted`), not on the routed count.
     * A side is absent when its carry is 0 or reset (side no longer holds settlements here,
     * neither trigger holds, nobody remains); the field is absent when no side has a carry.
     */
    siege_outflow_carry_by_side?: Partial<Record<FactionId, number>>;
    /**
     * Ledger line 2 (A5; §6 + §4 panels 2026-11-24, `s6_ledger12_ruling.md`). WRITE-ONLY, display
     * only: no simulation code reads it. Per side holding a besieged pocket here, this week's STOCK
     * of people the siege outflow would have moved who had no supplied, connected destination
     * (`trapped` = wanted - routed), stamped with the turn it was written (`state.meta.turn`).
     * Cleared from every municipality at the start of each `updateDisplacement`, then rewritten;
     * never summed across weeks. Only `amount >= 1` is stored; the field is absent when none.
     * The UI shows an entry only when its `turn` equals the current `meta.turn`, and the
     * projection keeps only the player's own side.
     */
    unable_to_leave_by_side?: Partial<Record<FactionId, { amount: number; turn: number }>>;
    /**
     * A9 P0-A (SD13, 8-seat §6 ruling D2, 2026-11-25): booked-once marker of the pocket-fall step. Per side
     * (the people), the turn on which the step took that side's ORIGINAL residents here at a pocket fall,
     * so they are never taken a second time. Written and read ONLY by `src/state/pocket_fall.ts`
     * (source-scan test `pocket_fall_records_write_only`). Absent until the first such booking; old saves
     * load without it.
     */
    pocket_fall_originals_booked_by_side?: Partial<Record<FactionId, number>>;
    /**
     * A9 P1 (SD13, 8-seat §6 ruling D9, 2026-11-25; DISPLACEMENT_MASTER §3.6): per side (the people), the
     * negotiated-evacuation episode open for that side's besieged pocket here. Written and read only by the
     * convoy rule in `updateDisplacement` (`src/state/displacement.ts`) and its refusal writer
     * `recordNegotiatedEvacuationRefusal`. Created when the convoy predicate first opens; deleted when the
     * squeeze (a recent capture of the pocket's ground by the besieger) ends or the side no longer holds
     * ground here, so a new squeeze is a new episode. Absent until first written; old saves load without it.
     */
    negotiated_evacuation_by_side?: Partial<Record<FactionId, NegotiatedEvacuationEpisode>>;
}

/**
 * A9 P1 (ruling D9): one negotiated-evacuation episode of one pocket (municipality and people).
 */
export interface NegotiatedEvacuationEpisode {
    /** Turn the convoy predicate first opened for this episode. */
    opened_turn: number;
    /** Convoys run this episode (at most one a week). */
    convoys: number;
    /** People moved this episode; never above `NEGOTIATED_EVACUATION_EPISODE_CAP`. */
    people: number;
    /** Turn of the last convoy, or null before the first. */
    last_convoy_turn: number | null;
    /**
     * Turn a human RBiH president refused the evacuations for this episode, or null (the historical default:
     * allow). Read only while the side is human-controlled; bots, staff and headless runs always allow. The
     * refusal ends with the episode; it has no reward and the people stay trapped.
     */
    refused_turn: number | null;
}

/**
 * A9 P1 (ruling D9): one convoy, as aggregates only. Display only (the Humanitarian Ledger). `side` is the people
 * moved; `besieger` the pressing side whose squeeze opened it. `people` = `from_sheltered` + `from_residents`,
 * every one of them arrived in the side's supplied main body (nobody is killed or sent abroad by a convoy).
 */
export interface NegotiatedEvacuationRecord {
    turn: number;
    mun_id: MunicipalityId;
    side: FactionId;
    besieger: FactionId;
    people: number;
    from_sheltered: number;
    from_residents: number;
    /** 1-based convoy number within the episode. */
    convoy: number;
    /** Episode total after this convoy. */
    episode_people: number;
    reason: 'negotiated_evacuation';
}

/**
 * A9 P0-A (SD13, 8-seat §6 ruling D5, 2026-11-25): one pocket fall, as aggregates only. Display only.
 * `side` is the people taken; `captor` the side holding most of the municipality's settlements that
 * turn, to whose forces the figures are attributed. `left` = `routed` + `fled_abroad` (the people who
 * left the pocket). `killed` is `null` when not recorded (a negotiated fall, never 0). No age or sex split.
 */
export interface PocketFallRecord {
    turn: number;
    mun_id: MunicipalityId;
    side: FactionId;
    captor: FactionId;
    left: number;
    routed: number;
    fled_abroad: number;
    killed: number | null;
    negotiated: boolean;
    reason: 'pocket_fall';
}

/** Per-event displacement record for tracking and reporting. Sorted by (turn, origin_mun). */
/** Single OSID control-change event. Used by GUI battle-markers layer; does not affect simulation. */
export interface ControlEvent {
    turn: number;
    settlement_id: string;
    mechanism: 'combat' | 'paramilitary' | 'consolidation' | 'abandoned' | 'event' | 'setup_control';
    from: string | null;
    to: string | null;
    mun_id?: string;
    /** Deterministic join key: {turn}:{osid}:{attacker_brigade}:{defender_brigade|null} */
    battle_id?: string;
    /** Brigade that attacked to cause this control change. */
    attacker_brigade?: string;
}

export interface DisplacementEvent {
    turn: number;
    origin_mun: MunicipalityId;
    origin_osid?: string;
    dest_mun: MunicipalityId;
    dest_osid?: string;
    ethnicity: FactionId;
    /** Faction controlling the origin OSID at time of displacement (the causer). */
    caused_by?: FactionId;
    /**
     * Routed share only: people moved to another municipality inside BiH. The whole wave is
     * `displaced + killed + fled_abroad`, each person once (RB1). Before RB1 the killed and fled abroad
     * were also counted inside `displaced`; a save played across the upgrade keeps cumulative stores
     * (refugees_created, flows, turn summaries) that mix both contracts (recorded limitation, no migration).
     */
    displaced: number;
    /** People killed in this wave (not displaced). */
    killed: number;
    /** People who left BiH in this wave. */
    fled_abroad: number;
    settled: number;
    /**
     * RB9 return rule: routed survivors of an earlier expulsion who came home to `origin_osid` this
     * turn (no expulsion; `displaced`, `killed` and `fled_abroad` are 0, and `refugees_created` is not
     * touched). Absent on every other event.
     */
    returned?: number;
}

/**
 * War phase: delayed hostile-takeover displacement timer.
 * Starts on settlement control flip (when factions are at war) and matures after N turns.
 */
export interface HostileTakeoverTimerState {
    mun_id: MunicipalityId;
    from_faction: FactionId;
    to_faction: FactionId;
    started_turn: number;
    /** Set when initial displacement fires. Undefined = still in 4-turn countdown. */
    matured_turn?: number;
    /**
     * Cumulative persons displaced from this OSID (initial + all sustained rounds). Set before
     * maturation only when a capture replaces a timer whose wave already fired (an RF-5B policy
     * timer, or a dormant timer, RB9): it then carries the people already expelled, and the new
     * initial wave draws on those who remain, never on the 1991 census again.
     */
    cumulative_displaced?: number;
    /**
     * RB9: set when a timer whose wave already fired would have been deleted (the expelled side
     * retook the OSID, the sides made peace, a policy holder lost it, or the community ran out).
     * A dormant timer never fires; it only remembers `cumulative_displaced`, so a later capture of
     * the same OSID inherits it instead of counting the same people from the census a second time.
     */
    dormant_since_turn?: number;
    /**
     * RB9 return rule: the survivors of this timer's waves who were routed inside BiH (camp or
     * another municipality), as opposed to the killed and the fled abroad. Only these people can
     * come back. Carried with `cumulative_displaced` on inheritance.
     */
    cumulative_routed?: number;
    /**
     * RB9 return rule: militia the expulsion removed from the group's home pool at this municipality
     * (the source-pool cut). When survivors return, their share of it goes back to the home pool, so
     * manpower is not lost twice (engine seat E3). Carried on inheritance.
     */
    cumulative_pool_cut?: number;
    /**
     * RB9 return rule: the turn since which a dormant record's OSID has been held by the expelled
     * group's own side or a side not at war with it. Cleared when a hostile side holds it again.
     */
    return_hold_since_turn?: number;
    /**
     * RF-5B: why the timer exists when no control change seeded it. 'policy_expulsion' =
     * seeded once by a faction's recorded minority policy ("expel") at the RBiH-HRHB war
     * start (`displacement_takeover.ts` step 0b); it fires one bounded wave and never
     * drains further. Absent = battle/flip-seeded (legacy behaviour).
     */
    cause?: 'policy_expulsion';
}

/**
 * War phase: temporary municipality holding pool (camp simulation) prior to rerouting.
 */
export interface DisplacementCampState {
    mun_id: MunicipalityId;
    population: number;
    started_turn: number;
    by_faction: Partial<Record<FactionId, number>>;
}

/**
 * War phase: non-takeover minority flight (settlement-level).
 * Tracks gradual (RBiH 50% over 26 turns) or completed (HRHB/RS 100% immediate).
 * Key: SettlementId. Canon: displacement redesign 2026-02-17.
 */
export interface MinorityFlightStateEntry {
    started_turn: number;
    cumulative_fled: number;
    target_faction: FactionId;
    /** Initial minority population at settlement when flight started (for 50% cap). */
    initial_minority_pop: number;
}

// Phase 22: Sustainability collapse state (per municipality)
export interface SustainabilityState {
    mun_id: MunicipalityId;
    is_surrounded: boolean;
    unsupplied_turns: number; // integer >= 0, consecutive turns without supply
    sustainability_score: number; // integer 0-100, monotonic decreasing
    collapsed: boolean; // true when sustainability_score <= 0
    last_updated_turn: number; // integer, last mutation turn
}

/**
 * Peace phase (Early War): JNA withdrawal and asset transfer state (Phase_I_Spec §4.6).
 * War start remains referendum-gated; JNA transition does not start the war.
 */
export interface JNATransitionState {
    /** True when RS has declared and JNA withdrawal has begun. */
    transition_begun: boolean;
    /** Withdrawal progress [0, 1]; 0.05 per turn per spec. */
    withdrawal_progress: number;
    /** Asset transfer to RS (VRS) [0, 1]; 5% per turn per spec. */
    asset_transfer_rs: number;
}

/**
 * Peace-phase §4.8: RBiH–HRHB bilateral relationship state.
 * Tracks the full lifecycle: fragile alliance → strain → open war → ceasefire → Washington Agreement.
 * All fields deterministic; no timestamps or randomness.
 */
export interface RbihHrhbState {
    /** Turn when alliance crossed below HOSTILE_THRESHOLD (0.0); null if war not started. */
    war_started_turn: number | null;
    /** Turn when alliance first dropped below ALLIED_THRESHOLD (0.20); null if not yet. Mobilization period starts here. */
    mobilization_started_turn: number | null;
    /** True when bilateral ceasefire preconditions met and ceasefire fired. */
    ceasefire_active: boolean;
    /** Turn when ceasefire was established; null if not yet. */
    ceasefire_since_turn: number | null;
    /**
     * True when Washington Agreement signing PREDICATE has fired (Path A or
     * Path B preconditions in `src/sim/early_war/washington_agreement.ts`).
     *
     * SEMANTIC NOTE — distinct from the calendar event:
     * - This flag (`washington_signed`) fires when sim conditions converge on
     *   the W1-W6 (diplomatic) or P1-P3 (patron-override) gates clearing. The
     *   timing is emergent from gameplay state and may differ from the
     *   historical date.
     * - The CALENDAR event `hrhb_washington_agreement_1994` (in
     *   `state.military.event_last_fired_turn`) fires on a fixed historical
     *   schedule (~w101 from April 1992 = March 18, 1994) regardless of state.
     *
     * Consumers gating on bilateral combat suppression (e.g.,
     * `battle_resolution.ts:914`) read THIS flag, not the calendar event.
     * Per #29 sub-issue 3 — leave names as-is; the semantics ARE different.
     */
    washington_signed: boolean;
    /** Turn when Washington was signed; null if not yet. */
    washington_turn: number | null;
    /** Consecutive turns with 0 bilateral RBiH-HRHB flips (stalemate counter). */
    stalemate_turns: number;
    /** Bilateral flips counted this turn (reset per turn; consumed by next turn's alliance update). */
    bilateral_flips_this_turn: number;
    /** Weighted territorial competition incidents counted this turn; consumed by next turn's alliance update. */
    territorial_incidents_this_turn: number;
    /** Cumulative bilateral flips since war started. */
    total_bilateral_flips: number;
    /** Dynamic list of municipalities with both RBiH and HRHB formations/pools. Sorted deterministically. */
    allied_mixed_municipalities: string[];
    /** Per-faction corps temporarily diverted to the RBiH-HRHB bilateral front. */
    bilateral_diverted_corps?: Partial<Record<FactionId, FormationId>>;
    /** Per-faction release progress after ceasefire/Washington, in turns. */
    bilateral_corps_release_progress?: Partial<Record<FactionId, number>>;
    /**
     * A2b refugee compact (src/sim/early_war/refugee_compact.ts): the compact's refugee-pressure
     * damping is suspended while turn < this value, after a bilateral flip during an active compact.
     * Optional and written only while a compact is active, so saves without one never carry it.
     */
    refugee_compact_suspended_until?: number;
}

export interface NegotiationStatus {
    ceasefire_active: boolean;
    ceasefire_since_turn: number | null;
    last_offer_turn: number | null;
    /** Per-faction turn of last counter-offer emission; enforces one counter per turn. */
    last_counter_turn?: Record<FactionId, number>;
}

export interface CeasefireFreezeEntry {
    since_turn: number;
    until_turn: number | null; // null for indefinite
}

/**
 * v0.8.4: Records a player override of a specific AI-proposed decision.
 * Stored on state.meta.autonomy_overrides for the current turn.
 * Cleared by apply-autonomy-transition at the start of each turn.
 */
export interface AutonomyOverride {
    turn: number;
    level: 'army' | 'corps' | 'event';
    target_id: string;
    faction: FactionId;
}

/**
 * v0.8.4 Phase B: An AI-generated proposal waiting for player review at Level 1 (Assisted).
 * Created by the formula AI when autonomy_level === 1. Player must accept/reject via IPC.
 */
export interface PendingProposalReview {
    /** Deterministic: "PROP_<turn>_<domain>_<seq>" */
    id: string;
    turn: number;
    faction: FactionId;
    domain: 'military' | 'political' | 'events' | 'ops';
    /** Human-readable summary of the proposal. */
    description: string;
    /** Canonical action identifier. */
    proposed_action: string;
    /** Set when player responds; absent = pending. */
    accepted?: boolean;
    /**
     * Rich decision for operation-opportunity reviews. This preserves the
     * war-pipeline ownership boundary: desktop IPC records intent here, then
     * apply-resolved-opportunity-decisions consumes it next turn.
     */
    opportunity_decision?: 'approve' | 'delay' | 'redirect' | 'under_resource' | 'decline';
    opportunity_decision_options?: {
        redirect_variant_id?: string;
        delay_turns?: number;
        commitment_profile?: 'minimum' | 'standard' | 'reinforced';
    };
    /** Turn when player responded. */
    resolved_turn?: number;
    /** The value currently active (e.g. current corps stance). */
    current_value?: string;
    /** The value the AI is proposing (e.g. proposed corps stance). */
    proposed_value?: string;
    /**
     * Record-only: 'silence' when the player left the decision unanswered and the staff's choice
     * was applied (player-override model, Engine Invariants §14.10a; `resolveBySilence` in
     * sim/player_override.ts). Absent for an explicit answer. Never read by a simulation decision.
     */
    resolved_by?: 'silence';
}

/** Durable receipt for an ordinary player-facing autonomy proposal disposition. */
export interface ProposalDecisionRecord extends PendingProposalReview {
    accepted: boolean;
    resolved_turn: number;
}

// ═══════════════════════════════════════════════════════════════════════════
// Stance matters (posture model option 2, plan 2026-11-12-posture-model-option2-stance-matters.md)
// At autonomy 2 a player-army corps or OG commander's stance change is reported to the
// president, who may confirm, countermand or constrain it before the next turn. Silence =
// the commander's choice stands. Written only on the live-president path
// (src/sim/combat/stance_matters.ts isStanceMatterPathActive); absent in headless runs.
// ═══════════════════════════════════════════════════════════════════════════

export type StanceMatterScope = 'corps' | 'og';
export type StanceMatterAnswer = 'confirm' | 'countermand' | 'constrain';
/** Narrowing constraints drawn from the existing stance vocabulary. Corps: ceilings on CorpsStance. OG: allowed SectorStance subsets. */
export type StanceMatterConstraint = 'ceiling_balanced' | 'ceiling_defensive' | 'no_active_defense' | 'hold_no_counterattacks';
export type StanceMatterReason =
    | 'reorganize_critical'
    | 'threat_high'
    | 'readiness_low'
    | 'opportunity'
    | 'doctrine'
    | 'campaign_plan'
    | 'army_directive'
    | 'alliance_front'
    | 'patron_ceiling'
    | 'ceasefire'
    | 'enemy_massing'
    | 'situation_eased'
    | 'other';

export interface StanceMatter {
    /** Deterministic: "STANCE_<turn>_<corpsId>" or "STANCE_<turn>_<corpsId>_og<n>". */
    id: string;
    turn: number;
    faction: FactionId;
    scope: StanceMatterScope;
    corps_id: FormationId;
    /** OG matters: the sector id at the time of the matter (positional; not stable across turns). */
    sector_id?: string;
    /** OG matters: hashed, sorted front-edge fingerprint used to follow the OG across sector rebuilds. */
    sector_fingerprint?: string[];
    from_stance: string;
    to_stance: string;
    /** Serving corps commander (named officer id) when the matter was raised. */
    commander_officer_id?: string;
    reason: StanceMatterReason;
    /** Staff assessment figures (rounded): subordinate average cohesion, average strength share [0,1], sector threat. */
    avg_cohesion?: number;
    avg_strength?: number;
    sector_threat?: number;
    /** HRHB: ceiling imposed by the active Zagreb patron directive on this corps, when one applies. */
    patron_ceiling?: CorpsStance;
    /** Last turn the president can answer; the matter lapses as 'stood' when this turn resolves. */
    deadline_turn: number;
    /** Constraints that actually narrow the commander's choice. Empty when none apply. */
    constraint_options: StanceMatterConstraint[];
    /** False when this commander was countermanded within the overrule window; only confirm and constrain remain. */
    countermand_allowed: boolean;
    /** Preview of the countermand cost: Main Staff delay (turns) and patron_confidence shift. */
    main_staff_delay_turns: number;
    patron_shift: number;
    /** Set by the desktop IPC; consumed by the resolve-stance-matters pipeline step. */
    answer?: StanceMatterAnswer;
    constraint?: StanceMatterConstraint;
    answered_turn?: number;
}

export type StanceMatterOutcome =
    | 'stood'
    | 'confirmed'
    | 'countermanded'
    | 'constrained'
    /** Change made by the commander but not put to the president (cap, cooldown or hold). */
    | 'not_put'
    /** A hold ended early: its OG dissolved, the president's own operation order superseded it, or autonomy left level 2. */
    | 'hold_lapsed'
    /** An answer was recorded but autonomy left level 2 before it could take effect (never reported as 'stood'). */
    | 'answered_lapsed'
    /**
     * A countermand or constraint delayed by the Main Staff took effect this turn. The
     * resolution receipt only records the order and its effective date; this one records
     * that it happened. Never written for a hold that lapsed first.
     */
    | 'hold_in_force';

export interface StanceMatterReceipt {
    id: string;
    turn: number;
    faction: FactionId;
    scope: StanceMatterScope;
    corps_id: FormationId;
    sector_id?: string;
    from_stance: string;
    to_stance: string;
    outcome: StanceMatterOutcome;
    resolved_turn: number;
    constraint?: StanceMatterConstraint;
    /** First turn the hold applies (after any Main Staff delay). */
    effective_from_turn?: number;
    /** Last turn the hold applies. */
    until_turn?: number;
    main_staff_delay_turns?: number;
    patron_shift?: number;
    /** 'army_stance': an army-level stance override governs combat, so the corps change was not put. */
    not_put_reason?: 'cap' | 'cooldown' | 'held' | 'army_stance';
    /** Number of changes this one not_put line stands for (same corps, scope and reason, same turn). Absent = 1. */
    not_put_count?: number;
    lapse_reason?: 'og_dissolved' | 'presidential_operation' | 'autonomy_changed';
}

export interface PresidentialStanceHold {
    matter_id: string;
    faction: FactionId;
    scope: StanceMatterScope;
    corps_id: FormationId;
    /** OG holds: fingerprint, refreshed each turn to the matched sector. */
    sector_fingerprint?: string[];
    /** OG holds: the matched sector's current (positional) id, for display; refreshed with the fingerprint. */
    sector_id?: string;
    /** 'fixed' = keep `stance` (countermand); 'ceiling' = narrow to `stance` (corps) or `allowed` (OG). */
    mode: 'fixed' | 'ceiling';
    stance?: string;
    allowed?: SectorStance[];
    effective_from_turn: number;
    until_turn: number;
    /** OG holds: last turn the hold was not applied because a live operation ran in the OG. */
    suspended_turn?: number;
}

export interface StanceMatterState {
    /** Player corps stance at the end of the last bot pass (the "before" for the next turn). */
    last_corps_stance: Record<string, CorpsStance>;
    /** Player OG stances at the end of the last bot pass, with fingerprints, sorted by (corps_id, fingerprint). */
    last_og: Array<{ corps_id: FormationId; stance: SectorStance; fingerprint: string[] }>;
    /** No new matter for a corps (and its OGs) before this turn. */
    cooldown_until_by_corps: Record<string, number>;
    /** Turn of the last countermand/constraint per corps (overrule window). */
    last_overrule_turn_by_corps: Record<string, number>;
    holds: PresidentialStanceHold[];
}

/**
 * World-level deterministic bookkeeping (Engine Invariants §11).
 * Conceptually "WorldState": current_turn (weeks), phase, seed.
 * No timestamps; no randomness. Turn is integer weeks only.
 * Phase 0: Referendum and war-start gating (Phase_0_Spec §4.5, CANON War Start Rule).
 */
export interface StateMeta {
    /** Current turn (integer weeks). 1 game turn = 1 week (CANON, Engine Invariants). */
    turn: number;
    /** Deterministic seed for reproducibility; no wall-clock time. */
    seed: string;
    /** Game phase (Phase 0 / Peace phase / War phase). Optional for backward compatibility. */
    phase?: PhaseName;
    /** Phase 0: Referendum has been held. War start only when true and current_turn == war_start_turn. */
    referendum_held?: boolean;
    /** Phase 0: Turn when referendum was held; null if not yet held. */
    referendum_turn?: number | null;
    /** Phase 0: Turn when war starts (referendum_turn + 4). Peace phase entered only at this turn. */
    war_start_turn?: number | null;
    /** Phase 0: Optional scheduled referendum turn for deterministic historical starts when referendum is not held at turn 0. */
    peace_scheduled_referendum_turn?: number | null;
    /** Phase 0: Optional scheduled war-start turn override used with scheduled referendum starts. */
    peace_scheduled_war_start_turn?: number | null;
    /** Phase 0: First turn when referendum became eligible (both RS and HRHB declared). */
    referendum_eligible_turn?: number | null;
    /** Phase 0: Deadline turn for referendum; if reached without referendum → non-war terminal. */
    referendum_deadline_turn?: number | null;
    /** Phase 0: Game ended (e.g. non-war terminal). Peace phase unreachable when true without war. */
    game_over?: boolean;
    /** Phase 0: Outcome label when game_over (e.g. 'non_war_terminal'). */
    outcome?: string;
    /** Phase 0→I: Turn when Phase 0 ended (audit; set at transition). §8 Output Contract. */
    peace_end_turn?: number | null;
    /** Phase 0→I: Turn when Peace phase started (audit; set at transition). §8 Output Contract. */
    war_start_lifecycle_phase_turn?: number | null;
    /** Phase 0→I: What triggered transition (e.g. 'war_start_turn'). §8 Output Contract. */
    escalation_reason?: string | null;
    /** Peace → War phase: Consecutive turns with opposing-control edges >= MIN_OPPOSING_EDGES (D0.9.1). Default 0 on load. */
    war_opposing_edges_streak?: number;
    /** Peace→War phase: Optional initial entrenchment turns (0..12) for all brigades at transition; set from scenario. */
    war_entrenchment_init_turns?: number;
    /** Stuck-in-Peace-phase fallback: force transition after this many Peace phase turns since war_start_turn (e.g. 52). */
    war_force_transition_after_turns?: number;
    /** War phase §11.3: Operation Storm (Oluja) actual western-theater rupture has occurred. */
    operation_storm_triggered?: boolean;
    /** War phase §11.3: Turn when abstract Operation Storm preconditions first aligned. */
    operation_storm_precondition_turn?: number;
    /** War phase §11.3: True once abstract Operation Storm preconditions have aligned. */
    operation_storm_preconditions_met?: boolean;
    /** War phase §11.3: Turn when the Operation Storm event opened the western theater. */
    operation_storm_turn?: number;
    /** War phase §6.3: HV brigades have been spawned (one-shot flag, set after Washington + delay). */
    hv_brigades_spawned?: boolean;
    /** Synthesis §3 E-B3: Cross-border Republic of Serbian Krajina (SVK) partner
     *  presence. True from scenario init until Operation Storm fires (~turn 154);
     *  then set false by the operation_storm_1995 event. Consumed by
     *  strategic_depth.computeStrategicDepth for VRS 2nd Krajina Corps. */
    svk_corps_active?: boolean;
    /** Peace-phase §4.8 (historical fidelity): Earliest turn when RBiH–HRHB open war can begin. When turn < this value, RBiH–HRHB treated as allied for flips and alliance cannot drop below ALLIED_THRESHOLD. Default 26 when absent (October 1992 for April 1992 start). */
    rbih_hrhb_war_earliest_turn?: number | null;
    /** Peace-phase §4.8: When false, alliance value is not updated (RBiH–HRHB remain at init_alliance_rbih_hrhb). Set from scenario.enable_rbih_hrhb_dynamics. */
    enable_rbih_hrhb_dynamics?: boolean;
    /** Desktop GUI: which side the human plays (RBiH, RS, HRHB). Set when starting a new campaign from the app. Non-normative for simulation. */
    player_faction?: FactionId;
    /** Scenario-runner proof mode: non-interactive harness auto-controls every faction, including player_faction, for bot brigade orders. */
    headless_scenario_auto_control?: boolean;
    /** Calendar date corresponding to turn 0 for this scenario. Defaults to { year: 1991, month: 8, day: 1 } (1 September 1991) when absent. Non-normative for simulation — used by UI only. */
    scenario_start_date?: { year: number; month: number; day: number };
    /** Peace-phase Overhaul: recruitment mode from scenario config. Controls whether bottom-up TO detachment
     *  lifecycle is active ("bottom_up") or legacy brigade spawn is used ("auto_oob" / "player_choice"). */
    recruitment_mode?: 'player_choice' | 'auto_oob' | 'bottom_up';
    /**
     * @deprecated Non-empty values are banned calibration escapes. Fix bot targeting,
     * OOB stats, or painted targets instead; use osid_control_overrides only for
     * factual initial-control corrections.
     */
    avoided_osids_by_faction?: Record<string, string[]>;
    /** Former supply-reserve economy switch.
     * Retired 2026-11-17 (Fable consult 6): the supply-reserve economy is not modelled in 1.0; kept optional so old saves load; no new game creates it.
     * @persistence compatibility-only */
    supply_reserves_enabled?: boolean;
    /**
     * When true, gates offensive-operation launch eligibility on the RBiH arms
     * embargo phase (`EMBARGO_PHASE_CAPS`), independent of the retired supply-reserve economy
     * — does not touch the general-supply-reserve pipeline, siege counters, or
     * enclave resilience. A faction whose current embargo cap is below
     * `EMBARGO_OFFENSIVE_GATE_CAP_THRESHOLD` cannot launch new offensive corps
     * operations that turn (RS/HRHB caps are always 1.0, so this is a no-op for
     * them by data, not a hardcoded faction check).
     */
    embargo_offensive_gate_enabled?: boolean;
    /**
     * When true, penalizes attacker power when the attacking force has
     * negligible heavy weapons (tanks/artillery) against a defender with real
     * heavy weapons — independent of `embargo_offensive_gate_enabled`. See
     * `getAttackerFirepowerDeficitMult` (combat_math.ts) for the mechanism.
     */
    firepower_deficit_penalty_enabled?: boolean;
    /** See Scenario.consolidation_sweep_enabled. */
    consolidation_sweep_enabled?: boolean;
    /** Maximum turns before game ends in stalemate. Default 208 (4 years). Set from scenario.weeks or explicit override. */
    max_turns?: number;
    /** Scenario victory conditions, stored at scenario load for pipeline evaluation. */
    victory_conditions?: import('../scenario/scenario_types.js').ScenarioVictoryConditions;
    /** Scenario-authored Sarajevo numeric siege tuning. ID-set geometry remains code-side canon. */
    sarajevo_overrides?: import('../scenario/scenario_types.js').SarajevoSiegeOverrides;
    /** AI Commander configuration (mode, API key, cost estimate). Desktop-only; not used by sim engine. */
    ai_commander_config?: import('../sim/ai_commander/ai_config.js').AiCommanderConfig;
    /** Calendar date string for current turn (set at runtime in saves, not always present). */
    date?: string;
    /** Free War Phase 0: bot event-decision resolution mode. Unset/'historical' = bots replay historical defaults (calibration byte-identical); 'emergent' = bots choose from battlefield/political signals. Set by the entry point (game = emergent, calibration = historical). */
    decision_mode?: 'historical' | 'emergent';
    /** A2 Dayton close-out (task #71). When true, the Dayton trigger pulls forward to
     *  week 180 and the harness resolves any still-pending Dayton menu at the horizon
     *  via the historical-default proposal → terminal verdict + game_over. DEFAULT
     *  OFF: calibration scenarios omit it (byte-identical 188w/40w). */
    dayton_close_out?: boolean;
    /** v0.8.4: Current autonomy level. 0 = Full Control (default). 1 = Strategic. 2 = Political. 3 = Observer. */
    autonomy_level?: 0 | 1 | 2 | 3;
    /** v0.8.4: Queued autonomy change; takes effect at the start of the next turn via apply-autonomy-transition. */
    autonomy_level_pending?: 0 | 1 | 2 | 3;
    /** v0.8.4: Per-decision player overrides this turn. Cleared each turn by apply-autonomy-transition. */
    autonomy_overrides?: AutonomyOverride[];
    /** v0.8.4 Phase B: Pending AI proposal reviews at Level 1 (Assisted). Player must accept or reject before they take effect. */
    pending_proposal_reviews?: PendingProposalReview[];
    /** Durable Records receipt for resolved ordinary autonomy proposals. */
    proposal_decision_history?: ProposalDecisionRecord[];
    /** Open (and just-answered) corps/OG stance matters for the president (autonomy 2, live only). */
    stance_matters?: StanceMatter[];
    /** Durable receipts of stance matters (bounded, sorted by resolved_turn then id). */
    stance_matter_history?: StanceMatterReceipt[];
    /** Open army clash for the president (command loop L7; live only, at most one per faction). */
    army_clashes?: import('./army_clash_types.js').ArmyClash[];
    /** Durable army-clash receipts (bounded at 200, sorted by resolved_turn then id). */
    army_clash_history?: import('./army_clash_types.js').ArmyClashReceipt[];
    /**
     * LANE-NIGHTSHIFT-N3 (D#2, 2026-05-03): frozen endgame snapshot.
     *
     * Set ONCE at game-over from `freezeEndgameSnapshot(state)` (3 termination
     * writers: resolvePeacePlan-allAccepted, resolveDaytonNegotiation, and
     * checkWarTermination collapse/turn-limit branches). The adapter prefers
     * this snapshot over recomputing `gameVerdict` / `costLedger` /
     * `historicalComparison` from live state, so post-Dayton bot drift can't
     * perturb the verdict on save/load round-trip.
     *
     * Older saves without this field fall back to the existing recompute path.
     */
    endgame_snapshot?: EndgameSnapshot;
    /**
     * v0.9.2 tutorial/onboarding skeleton (LANE-NIGHTSHIFT-ROUND2-TUTORIAL-ONBOARDING-SKELETON).
     *
     * Tracks first-session tutorial overlay state. Additive, optional — absent on
     * older saves and treated as "not yet dismissed" so the overlay shows on a
     * fresh campaign. Faction-agnostic, UI-only; the simulation does not read
     * this field. `dismissed=true` hides the overlay permanently for the save;
     * `current_step` and `completed_steps` track the step walkthrough deterministically.
     */
    tutorial_state?: {
        dismissed: boolean;
        current_step?: string;
        completed_steps: string[];
    };
}

/**
 * LANE-NIGHTSHIFT-N3 (D#2, 2026-05-03): frozen endgame outcome.
 *
 * Three derived shapes captured at termination so save/load round-trips
 * preserve verdict identical regardless of post-termination engine drift.
 * Fields are typed as opaque `unknown` to avoid cross-package type imports
 * in `game_state.ts`; the adapter narrows them back to their original
 * shapes when reading.
 */
export interface EndgameSnapshot {
    /** Turn at which the snapshot was frozen. */
    frozen_turn: number;
    /** Outcome string at freeze time (`meta.outcome`). Stored for cross-check. */
    outcome: string;
    /** GameVerdict from `computeFullVerdict` at freeze time. */
    verdict?: unknown;
    /** Cost ledger from `buildCostLedger` at freeze time. */
    cost_ledger?: unknown;
    /** Historical comparison from `compareToHistorical` at freeze time. */
    historical_comparison?: unknown;
    /**
     * Peace dysfunction index (D3, 0-100) computed at freeze for Dayton outcomes.
     * Frozen here so the keystone metric survives save/load round-trip even if
     * post-Dayton bot drift mutates live state. Absent for non-Dayton endings
     * and on pre-D3 saves. See src/sim/negotiation/peace_dysfunction.ts.
     */
    peace_dysfunction_index?: number;
    /** Full deterministic PeaceDysfunctionBreakdown of the index (D3). */
    peace_dysfunction?: unknown;
}

export interface NegotiationLedgerEntry {
    id: string; // deterministic id: "NLED_<turn>_<faction_id>_<kind>_<seq>"
    turn: number;
    faction_id: string;
    kind: 'gain' | 'spend' | 'adjust';
    amount: number; // integer >= 0
    reason: string; // fixed enum-like string
    meta?: Record<string, number | string>; // optional, keep small and deterministic
}

export type SettlementId = string;
export type PoliticalSideId = FactionId;

/**
 * Settlement-level state (canonical). Reserved for future settlement-scoped fields.
 * Political control is authoritative at political_controllers; no duplicate storage permitted.
 * See GameState.political.political_controllers. Engine Invariants §9.1.
 */
export interface SettlementState {
    // Placeholder for future fields. political_controller is NOT stored here.
    legitimacy_state?: LegitimacyState;
}

/**
 * Phase 0: Per-municipality organizational factors (Phase_0_Spec §4.2, §7.2).
 * Used for Stability Score derivation and Peace phase hand-off.
 */
export interface OrganizationalPenetration {
    /** Police loyalty to controller: loyal | mixed | hostile */
    police_loyalty?: 'loyal' | 'mixed' | 'hostile';
    /** Territorial Defense control: controlled | contested | lost */
    to_control?: 'controlled' | 'contested' | 'lost';
    /** SDS penetration level (0–100). Party/paramilitary investment by RS. */
    sds_penetration?: number;
    /** SDA penetration (0–100). Party investment by RBiH. Phase_0_Spec §4.2.3. */
    sda_penetration?: number;
    /** HDZ penetration (0–100). Party investment by HRHB. Phase_0_Spec §4.2.3. */
    hdz_penetration?: number;
    /** Patriotska Liga presence (0–100). Paramilitary investment by RBiH. Phase_0_Spec §4.2.4. */
    patriotska_liga?: number;
    /** Paramilitary presence by RS (0–100). Phase_0_Spec §4.2.4. */
    paramilitary_rs?: number;
    /** Paramilitary presence by HRHB (0–100). Phase_0_Spec §4.2.4. */
    paramilitary_hrhb?: number;
    /** JNA garrison present in municipality. */
    jna_presence?: boolean;
}

/** Phase 0: Stability-derived control status (System 11). */
export type ControlStatus = 'SECURE' | 'CONTESTED' | 'HIGHLY_CONTESTED';

/**
 * Municipality-level state placeholders (authority/control/legitimacy).
 * Distinct fields; not collapsed. Full mechanics in later phases.
 * Phase 0: stability_score and organizational_penetration (Phase_0_Spec §4.6, §7).
 */
export interface MunicipalityState {
    /** Placeholder: authority level (0..1 or scale TBD). */
    authority?: number;
    /** Placeholder: control consolidation. */
    control?: 'contested' | 'consolidated' | 'fragmented';
    /** Placeholder: legitimacy. */
    legitimacy?: number;
    /** Phase 0: Stability Score [0, 100]. Carried to Peace phase as flip resistance. */
    stability_score?: number;
    /** Phase 0: Stability-derived control status (SECURE/CONTESTED/HIGHLY_CONTESTED). */
    control_status?: ControlStatus;
    /** Phase 0: Organizational factors for Stability Score and hand-off. */
    organizational_penetration?: OrganizationalPenetration;
}

export type ProductionFacilityType = 'ammunition' | 'heavy_equipment' | 'small_arms';

export interface ProductionFacilityState {
    facility_id: string;
    name: string;
    municipality_id: MunicipalityId;
    type: ProductionFacilityType;
    base_capacity: number;
    current_condition: number;
    required_inputs: {
        electricity: boolean;
        raw_materials: boolean;
        skilled_labor: boolean;
    };
}

/** Phase C enclave resilience structured entry (backward-compat: old saves store bare number). */
export interface EnclaveResilienceEntry {
    resilience: number;         // [0, 30]
    isolation_turns: number;    // consecutive turns critical or strained
    hardening_active: boolean;  // true when isolation_turns >= HARDENING_THRESHOLD
}

export interface LegitimacyState {
    legitimacy_score: number; // 0..1
    demographic_legitimacy: number; // 0..1
    institutional_legitimacy: number; // 0..1
    stability_bonus: number; // 0..1
    coercion_penalty: number; // 0..1
    last_updated_turn: number;
    last_controller: FactionId | null;
    last_control_change_turn: number | null;
}

export interface EnclaveState {
    id: string;
    faction_id: FactionId;
    settlement_ids: SettlementId[];
    integrity: number; // 0..1
    components: {
        supply: number;
        authority: number;
        population: number;
        connectivity: number;
    };
    humanitarian_pressure: number; // 0..1
    siege_duration: number; // turns
    collapsed: boolean;
}

export type SarajevoSiegeStatus = 'OPEN' | 'PARTIAL' | 'BESIEGED';

/**
 * B7 lifeline status band. Derived from airlift + tunnel availability.
 *   OPEN      — lifeline carrying significant relief (working tunnel/airlift).
 *   STRANGLED — partial lifeline (one channel, or degraded).
 *   SEVERED   — no functioning lifeline (total blockade).
 */
export type SiegeLifelineStatus = 'OPEN' | 'STRANGLED' | 'SEVERED';

/**
 * B7 continuous siege-condition lifeline substrate (DEFAULT-ON as of the
 * 2026-08-07 adopt; opt out via `ENABLE_SARAJEVO_LIFELINE=false`). Derived
 * per-turn from event truth (the Dobrinja–Butmir tunnel completion + UN airlift
 * window), NOT calendar. OPTIONAL: absent on flag-opt-out runs and on legacy
 * saves (re-derived each turn, so safe to default `undefined`). When present,
 * `throughput` (0..1) is the single shared scalar the four siege fragments read
 * instead of self-deriving siege state. The adopt is 188w territory-flat (moves
 * no control on any turn); only siege supply/exhaustion internals change.
 */
export interface SiegeLifelineState {
    /** Derived band from `throughput`. */
    status: SiegeLifelineStatus;
    /** UN airlift (Operation Provide Promise) window active this turn. */
    airlift_active: boolean;
    /** Dobrinja–Butmir tunnel completed (event truth, post sarajevo_tunnel_completed_1993). */
    tunnel_active: boolean;
    /** 0..1 derived throughput multiplier — the consolidation scalar. */
    throughput: number;
    /** Turn this lifeline state was last derived. */
    last_updated_turn: number;
}

export interface SarajevoState {
    mun_id: MunicipalityId;
    mun_ids?: MunicipalityId[];
    settlement_ids: SettlementId[];
    siege_status: SarajevoSiegeStatus;
    siege_duration: number;
    external_supply: number; // 0..1
    internal_supply: number; // 0..1
    siege_intensity: number; // 0..1
    international_focus: number;
    humanitarian_pressure: number; // 0..1
    last_updated_turn: number;
    /**
     * B7 (DEFAULT-ON as of 2026-08-07): continuous lifeline substrate. Present
     * on default runs while the siege is active; absent (and inert) only when
     * opted out (`ENABLE_SARAJEVO_LIFELINE=false`) or on legacy saves, which
     * then remain byte-identical to the pre-flag path.
     */
    lifeline?: SiegeLifelineState;
}

// Phase 12C.2: Negotiated control overrides (treaty-based control assignments)
export interface ControlOverrideState {
    side: PoliticalSideId;
    kind: 'treaty_transfer' | 'treaty_recognition';
    treaty_id: string;
    since_turn: number;
}

export interface ControlRecognitionState {
    side: PoliticalSideId;
    treaty_id: string;
    since_turn: number;
}

// Phase 12C.3: Supply corridor right-of-way (traversal rights without control change)
export interface SupplyCorridorRight {
    id: string; // deterministic
    treaty_id: string;
    beneficiary: PoliticalSideId;
    scope: { kind: 'region'; region_id: string } | { kind: 'edges'; edge_ids: string[] } | { kind: 'settlements'; sids: string[] };
    since_turn: number;
    until_turn: number | null; // null = indefinite
}

export interface SupplyRightsState {
    corridors: SupplyCorridorRight[];
}

// Phase 12D.0: Peace end-state marker
export type EndStateKind = 'peace_treaty';

// Phase 12D.1: End-state snapshot (frozen final outcome)
// Phase 13A.0: Added competences array
export interface EndStateSnapshot {
    turn: number;
    // Canonical control outcome
    controllers: Array<[number, string]>; // sorted by sid asc, includes BRCKO_CONTROLLER_ID if applicable
    settlements_by_controller: Array<[string, number]>; // sorted by controller_id asc
    // Optional summaries, ONLY if already available in state without new mechanics
    exhaustion_totals?: Array<[string, number]>; // per side_id, sorted by side_id
    negotiation_spend?: Array<{ side_id: string; category: string; amount: number }>; // sorted
    // Phase 13A.0: Institutional competences allocated at peace
    competences?: Array<{
        competence: string; // CompetenceId
        holder: string; // PoliticalSideId or special identifier (e.g. "INTERNATIONAL_SUPERVISION")
    }>; // sorted by competence ID
    outcome_hash: string; // sha256 over canonical snapshot object
}

export interface EndState {
    kind: EndStateKind;
    treaty_id: string;
    since_turn: number;
    note?: string;
    snapshot?: EndStateSnapshot; // Phase 12D.1: Frozen snapshot created once at peace entry
}

// Phase 3C: Collapse eligibility state (per faction, per domain)
export interface CollapseEligibilityState {
    // Tier-0: Per-domain eligibility flags (faction-level)
    eligible_authority: boolean;
    eligible_cohesion: boolean;
    eligible_spatial: boolean;
    // Tier-0: Per-domain persistence counters (consecutive turns above threshold)
    persistence_authority: number;
    persistence_cohesion: number;
    persistence_spatial: number;
    // Suppression/immunity flags
    suppressed: boolean;
    immune: boolean;
    // Last updated turn (for determinism)
    last_updated_turn: number;
}

export interface Tier1EntityEligibilityState {
    // Per-domain eligibility flags
    domains: {
        authority: boolean;
        cohesion: boolean;
        spatial: boolean;
    };
    // Per-domain persistence counters
    persistence: {
        authority: number;
        cohesion: number;
        spatial: number;
    };
    // Suppression/immunity flags
    suppressed: boolean;
    immune: boolean;
    // Optional debug info (keep small)
    debug?: {
        exposure: number;
        gates?: {
            authority?: { threshold_met: boolean; degradation_exists: boolean };
            cohesion?: { threshold_met: boolean; degradation_exists: boolean };
            spatial?: { threshold_met: boolean; degradation_exists: boolean };
        };
    };
}

export interface LocalStrainState {
    // Per-entity (settlement SID) local strain accumulator
    by_entity: Record<string, number>; // EntityId -> strain value (monotonic, clamped)
}

export interface CollapseCombatIncidenceWindowRow {
    turn: number;
    battle_id: string;
    target_osid: string;
}

export interface CollapseCombatIncidenceWindowState {
    /** Canonically sorted resolved-battle rows from the current and prior two turns. */
    rows: CollapseCombatIncidenceWindowRow[];
}

export interface CollapseDamageState {
    // Per-entity (settlement SID) collapse damage accumulator
    by_entity: Record<string, {
        authority: number; // [0,1] monotonic damage track
        cohesion: number;  // [0,1] monotonic damage track
        spatial: number;   // [0,1] monotonic damage track
    }>;
}

export interface CapacityModifiersState {
    // Per-entity (settlement SID) capacity modifiers
    by_sid: Record<string, {
        authority_mult: number;    // [0,1] multiplier for authority/control capacity
        cohesion_mult: number;     // [0,1] multiplier for cohesion/formation capacity
        supply_mult: number;       // [0,1] multiplier for supply throughput
        pressure_cap_mult: number; // [0,1] multiplier for front pressure generation cap
    }>;
}

// Exposes intended vs effective posture for visibility/debugging
export interface EffectivePostureExposureState {
    // Per faction, per edge: intended vs effective posture data
    by_faction: Record<FactionId, {
        // Per edge: exposure data
        by_edge: Record<string, {
            // Intended posture (as set by player)
            intended_posture: PostureLevel;
            intended_weight: number; // base_weight from commitment report
            // Effective posture multiplier actually used this turn
            effective_weight: number; // effective_weight from commitment report
            // Raw contributing scalars (diagnostics only)
            friction_factor: number; // [0,1] friction factor from commitment
            commit_points: number; // integer milli-points committed
            // Global capacity factor if applied
            global_factor?: number; // [0,1] global capacity scaling factor
        }>;
    }>;
    // Last updated turn (for determinism)
    last_updated_turn: number;
}

// Exposes trends and warnings derived from existing irreversible state
export type TrendDirection = 'up' | 'flat' | 'down';

export interface LossOfControlTrendExposureState {
    // Per faction: exhaustion trends
    by_faction: Record<FactionId, {
        exhaustion_trend: TrendDirection; // derived from exhaustion delta
        exhaustion_increasing: boolean; // true if exhaustion delta > 0
        collapse_eligible: boolean; // true if any domain eligible (from collapse_eligibility)
    }>;
    // Per settlement (SID): capacity degradation warnings
    by_settlement: Record<string, {
        capacity_degraded: boolean; // true if any capacity_mult < 1
        supply_fragile: boolean; // true if supply_mult < 1
        will_not_recover: boolean; // true if collapse_damage present (irreversible)
        capacity_trend: TrendDirection; // derived from capacity_mult change
    }>;
    // Per edge: pressure/supply trends
    by_edge: Record<string, {
        pressure_trend: TrendDirection; // derived from pressure value change
        supply_fragile: boolean; // true if min(supply_mult endpoints) < 1
        command_friction_worsening: boolean; // true if friction increased (from front_segments)
    }>;
    // Previous turn snapshot (for trend computation)
    previous_turn_snapshot?: {
        turn: number;
        faction_exhaustion: Record<FactionId, number>;
        settlement_capacity: Record<string, { supply_mult: number; pressure_cap_mult: number }>;
        edge_pressure: Record<string, number>;
        edge_friction: Record<string, number>;
    };
    // Last updated turn (for determinism)
    last_updated_turn: number;
}

/**
 * War phase: In-memory front descriptor (non-geometric). Not serialized (Engine Invariants §13.1).
 * Fronts are derived each turn from settlement-level interaction; this type describes one logical front.
 */
export type FrontStability = 'fluid' | 'static' | 'oscillating';

export interface FrontDescriptor {
    /** Stable identifier for this front (e.g. "F_<edge_id_0>_<turn>"). */
    id: string;
    /** Edge IDs that constitute this front (settlement contact edges). */
    edge_ids: string[];
    /** Turn when this front was first detected. */
    created_turn: number;
    /** Stability: fluid (mobile), static (hardened), oscillating. */
    stability: FrontStability;
}

// --- Phase E (Spatial & Interaction) — derived types only; not serialized (Engine Invariants §13.1) ---
/**
 * Phase E: Pressure is stored in state.front_pressure (edge-keyed; Phase 3A canonical field).
 * No separate pressure_map / pressure_fields; Phase E uses front_pressure for diffusion and eligibility.
 */

/**
 * Phase E: AoR membership descriptor (derived each turn; not serialized).
 * Represents which formation has influence over which edges/settlements within front-active zones.
 * Overlapping AoRs allowed; reversible when conditions change.
 */
export interface PhaseEAorMembershipEntry {
    formation_id: FormationId;
    /** Edge IDs in this formation's AoR (front-active only). */
    edge_ids: string[];
    /** Influence weight [0, 1] for pressure diffusion; derived from sustained dominance. */
    influence_weight: number;
}

export interface PhaseEAorMembership {
    /** Per formation: AoR edges and influence. Recomputed each turn. */
    by_formation: Record<FormationId, PhaseEAorMembershipEntry>;
}

/**
 * Phase E: Rear Political Control Zone descriptor (derived each turn; not serialized).
 * Settlements outside all brigade AoRs; retain control, do not generate/absorb pressure (Engine §9.4).
 */
export interface PhaseERearZoneDescriptor {
    /** Settlement IDs in rear (not in any AoR). Recomputed each turn. */
    settlement_ids: string[];
}

/** Phase 0 event (stored in phase0_events_log). */
export interface Phase0Event {
    type: string;
    turn: number;
    faction?: FactionId;
    municipality?: MunicipalityId;
    details: Record<string, unknown>;
}

export interface GameState {
    schema_version: number;
    meta: StateMeta;
    factions: FactionState[];
    // --- Turn after-action reports (GUI only) ---
    /**
     * Per-turn after-action reports compiled at the end of each war turn.
     * Kept for last 3 turns, most recent first (index 0 = latest).
     * Written by compile-turn-summary pipeline step; read-only to all other systems.
     * Does not affect simulation logic.
     */
    turn_summaries?: import('./turn_summary.js').TurnSummary[];
    /** Completed operation After-Action Reports (persisted for GUI + artifact export). */
    operation_history?: OperationAAR[];

    // --- Local Truces (Graz Accords, 6 May 1992) ---
    // --- Paramilitary rear pocket cleanup ---
    /**
     * Pending paramilitary deployment requests for the player faction.
     * Populated each turn when rear enemy pockets are detected.
     * Bot factions auto-approve; player gets batch decision panel.
     */
    pending_paramilitary_requests?: ParamilitaryRequest[];
    /**
     * Player standing policy for paramilitary deployments.
     * 'always_allow' | 'always_deny' | 'ask' (default: 'ask').
     */
    paramilitary_policy?: 'always_allow' | 'always_deny' | 'ask';
    /** Cumulative count of paramilitary deployments per faction (for consequence scaling). */
    paramilitary_deployment_count?: Record<FactionId, number>;
    /** Filed paramilitary authorization decisions for player-facing consequence records. */
    paramilitary_decision_history?: ParamilitaryDecisionRecord[];
    military: MilitaryState;
    political: PoliticalState;
    displacement: DisplacementDomainState;
}

/**
 * Corps front sector: a corps' managed slice of hostile boundary.
 * Materialized at each turn boundary and persisted as the current standing
 * order-of-grouping/AoR snapshot. Loading must preserve it byte-for-byte;
 * rebuilding can relocate formations and is therefore a gameplay mutation.
 * Deterministic: sorted iteration via strictCompare.
 */
export interface CorpsFrontSector {
    /** Unique ID: "sector:{corps_id}". */
    sector_id: string;
    /** Owning corps formation ID. */
    corps_id: FormationId;
    /** Faction that owns this sector. */
    faction: FactionId;
    /** Enemy faction(s) on the other side. */
    opposing_factions: FactionId[];
    /** OSID hostile-boundary edge IDs composing this sector. */
    edge_ids: string[];
    /** Sub-segments: contiguous groups of edges within this sector (for disjoint fronts). */
    sub_segments: CorpsFrontSubSegment[];
    /** Total edge count (proxy for front width). */
    length_edges: number;
    /** All friendly OSIDs in this sector's territory (front edges + depth via Voronoi BFS). */
    territory_osids: string[];
    /** Brigade IDs assigned to this sector's active line. */
    assigned_brigade_ids: FormationId[];
    /** Brigade IDs designated reserve for this sector (deep interior, not in any sector territory). */
    reserve_brigade_ids: FormationId[];
    /** Brigade IDs owned by this sector but positioned in rear territory rather than the live line. */
    rear_brigade_ids?: FormationId[];
    /**
     * Canonical truth flag: this sector packet preserves a live faction-side war front,
     * but no assigned/reserve brigade physically owns that line right now.
     */
    unstaffed_front?: boolean;
    /** Density: assigned_brigades / length_edges. */
    density: number;
    /**
     * Sector pressure index (NOT a force ratio, despite the name): enemy personnel on the
     * sector's enemy-side cells, summed over the whole sector, divided by `defensive_power`,
     * which is own cohesion-weighted personnel PER FRONT EDGE. It therefore rises as own cohesion
     * or own men fall, and with sector length (enemy personnel on the whole sector divided by own
     * cohesion-weighted power per edge); 9999 when enemies face a sector with no defensive power.
     * Typical staffed values run from 1 to several hundred. About 20 readers have thresholds
     * tuned to this scale, so it is kept as is (accepted as final, 2026-11-16). For a real local
     * force ratio, divide enemy personnel by own effective personnel instead.
     */
    threat_ratio: number;
    /** Computed defensive power (same formula as LocalFront). */
    defensive_power: number;
    /** Independent sector stance (Layer B). Defaults to 'defend'. */
    sector_stance: SectorStance;
    /** Who set this stance: bot AI or player. Player overrides persist until changed. */
    stance_source: 'bot' | 'player';
    /** This sector is strategically critical — its loss carries outsized consequences. */
    must_hold?: boolean;
    /** Who set must_hold: authored in scenario data, bot assessment, or player decision. */
    must_hold_source?: 'scenario' | 'bot' | 'player';
    /** Human-readable label for CoS briefing (e.g. "Posavina Corridor anchor"). */
    must_hold_reason?: string;
    /** ADR-0006 Phase 3A — optional faction-asymmetric display label for this standing sector/OG
     *  (e.g. "Majevica OG", "TG Drina", "OZ Posavina"). UI/read-model identity only — does NOT
     *  affect simulation. CRITICAL DETERMINISM: written ONLY when ENABLE_TG_FORMATION is on
     *  (faction naming generator populates it at TG formation). Flag-off it is never assigned and
     *  serializeGameState skips undefined, so the flag-off serialized/hashed state is byte-identical.
     *  Optional scalar — omitEmpty-safe; no schema migration (schema stays v34). The UI read-path
     *  (GameStateAdapter.resolveAttestedOgName) prefers this label and falls back to a computed
     *  default when absent. */
    display_name?: string;
}

/**
 * A contiguous group of edges within a corps' front sector.
 * A corps with disjoint territory (e.g. enclaves) gets multiple sub-segments.
 */
export interface CorpsFrontSubSegment {
    /** Sub-segment ID: "subseg:{corps_id}:{index}". */
    sub_segment_id: string;
    /** Edge IDs in this contiguous group. */
    edge_ids: string[];
    /** Friendly-side OSIDs touching these edges. */
    friendly_osids: string[];
    /** Enemy-side OSIDs touching these edges. */
    enemy_osids: string[];
    /** Edge count. */
    length_edges: number;
    /** Brigade IDs assigned as primary defenders of this sub-segment. */
    primary_brigade_ids: string[];
    /** True if this sub-segment has no primary brigade (gap in the line). */
    gap?: boolean;
}

/** Civilian casualties from displacement (killed, fled abroad) per faction (ethnicity-aligned). */
export interface CivilianCasualtiesByFaction {
    [factionId: string]: { killed: number; fled_abroad: number };
}

/** Audit trail entry for event causality (enables / closes / mutex / overflow / flag-open / flag-close).
 *  Phase B Sub-slice B2: shape only — no writer wired yet (Sub-slice B3 lands the
 *  writer surface in `evaluate_events.ts` / `resolve_decision.ts` / `apply_effects.ts`).
 *  Determinism: log must be sorted at read per
 *  (turn, from_event, to_event ?? '', to_flag ?? '', kind, source_response_id ?? '')
 *  via `strictCompare`. See packet
 *  `docs/40_reports/proposals/20260527_EVENT_DATABASE_RUNTIME_SEMANTICS_PACKET.md` §2.3, §3.4, §3.7. */
export interface CausalityLogEntry {
    turn: number;
    from_event: string;
    to_event: string | null;
    to_flag: string | null;
    kind: 'enables' | 'closes' | 'opens_flag' | 'closes_flag' | 'mutex_suppressed' | 'overflowed';
    source_response_id?: string;
}

export interface MilitaryState {
formations: Record<FormationId, FormationState>;
/** Stable lifecycle directive receipts (directive id -> firing turn). Optional for legacy saves. @persistence optional-persisted */
formation_lifecycle_events_fired?: Record<string, number>;
front_segments: Record<string, FrontSegmentState>;
front_posture: Record<FactionId, FrontPostureState>;
front_posture_regions: Record<FactionId, FrontRegionPostureState>;
front_pressure: Record<string, FrontPressureState>;
/** Municipality-level militia pools. Key: MunicipalityId (legacy) or "mun_id:faction" (composite). Plan: militia_and_brigade_formation_system. */
militia_pools: Record<string, MilitiaPoolState>;
/** Faction-level strategic manpower reserve. Excess pool.available from rear municipalities flows here;
     *  under-strength front-line brigades draw from it at reduced rate. Key: FactionId → available manpower. */
strategic_reserves?: Record<string, number>;
/** War phase (Brigade AoR Redesign Phase B): Per-settlement militia garrison strength. Derived from militia_pools + org penetration; settlements with a brigade use brigade garrison instead. Recomputed each turn. @persistence derived/transient */
militia_garrison?: Record<SettlementId, number>;
/** War phase (Brigade AoR Redesign Phase C): Per-brigade movement state (packing / in_transit / unpacking). When in_transit, brigade has no AoR. */
brigade_movement_state?: Record<FormationId, BrigadeMovementState>;
/** War phase (Brigade AoR Redesign Phase C): Pending movement orders (consumed each turn). destination_sids = 1–4 contiguous faction-controlled settlements. */
brigade_movement_orders?: Record<FormationId, BrigadeMovementOrder>;
/** Retired compatibility residue from older saves/tools. Live runtime no longer consumes brigade reposition orders. Supported load boundary: every schema accepted by applyMigrations (v0 through CURRENT_SCHEMA_VERSION). @persistence compatibility-only */
brigade_reposition_orders?: Record<FormationId, { settlement_ids: SettlementId[] }>;
/** War phase tactical deploy/undeploy staging (consumed each turn). */
brigade_deploy_orders?: Record<FormationId, BrigadeDeployAction>;
/** War phase (Brigade AoR Redesign Phase G): Per-brigade encirclement (AoR entirely in enclave). Used for cohesion drain, garrison penalty, movement block. */
brigade_encircled?: Record<FormationId, boolean>;
/** War phase (Brigade AoR Redesign Peace phase): Per-settlement cumulative battle damage [0, 1] (exhaustion-as-terrain). */
battle_damage?: Record<SettlementId, number>;
/** Formation spawn directive (FORAWWV H2.4). When set and active for current turn, formation spawn may run. */
formation_spawn_directive?: FormationSpawnDirective;
/** Strategic production facilities (capturable local supply contributors). */
production_facilities?: Record<string, ProductionFacilityState>;
/** Decision Room `stage-logistics-priority` per-faction-per-edge supply bias. Range [0.5, 1.5], default 1.0. Read by formation fatigue and combat supply math. */
logistics_priority?: Record<FactionId, Record<string, number>>;
/** Sector-level defensive intent translated into brigade posture orders each turn. */
sector_stance_orders?: SectorStanceOrder[];
/** Stance-matter bookkeeping and presidential stance holds (live president at autonomy 2 only). @persistence optional-persisted */
stance_matter_state?: StanceMatterState;
/** Army-clash volume bookkeeping (command loop L7; live president only). @persistence optional-persisted */
army_clash_state?: import('./army_clash_types.js').ArmyClashState;
/** Militia strength [0, 100] per municipality per faction; Peace-phase §4.2. */
war_militia_strength?: Record<MunicipalityId, Record<FactionId, number>>;
/** JNA withdrawal and asset transfer; Peace-phase §4.6. Does not start war. */
war_jna?: JNATransitionState;
/** Consecutive critical-supply turns per faction:OSID. Key: `${factionId}:${osid}`.
 * Retired 2026-11-17 (§6 panel, Fable consult 6): siege counters / bombardment attrition / siege morale drain are not modelled in 1.0; kept optional so old saves load; nothing writes it.
 * @persistence compatibility-only */
siege_turn_counters?: Record<string, number>;
/** General supply reserves per faction [0..100].
 * Retired 2026-11-17 (Fable consult 6): the supply-reserve economy is not modelled in 1.0; kept optional so old saves load; no new game creates it.
 * @persistence compatibility-only */
general_supply_reserve?: Record<FactionId, number>;
/** Scenario-authored must-hold OSIDs per corps. Set once at scenario load; read by commander briefing. Key: corps_id. */
must_hold_osids_by_corps?: Record<string, string[]>;
/** Per-corps comms quality override loaded from scenario. Key: corps_id. */
comms_override_by_corps?: Record<string, { before_turn: number; mode: 'radio' | 'full' }>;
/** Heavy munitions reserves per faction [0..100].
 * Retired 2026-11-17 (Fable consult 6): the supply-reserve economy is not modelled in 1.0; kept optional so old saves load; no new game creates it.
 * @persistence compatibility-only */
heavy_munitions_reserve?: Record<FactionId, number>;
/** Canonical front-edge snapshot for GUI rendering and deterministic diagnostics. */
front_edges?: FrontEdgeState[];
/** OSID front-edge snapshot (War phase operational view) for HoI/OSID consumers. */
war_front_edges_osid?: FrontEdgeState[];
/** Legacy compatibility snapshot for old saves/tests only. No live turn-pipeline step should rebuild or consume it as frontline truth. Supported load boundary: every schema accepted by applyMigrations (v0 through CURRENT_SCHEMA_VERSION). @persistence compatibility-only */
assignable_front_segments?: AssignableFrontSegmentState[];
// COMPATIBILITY-ONLY: brigade_front_assignment is not written by any live runtime code.
// It is retained for save/load backward compatibility with pre-v0.8 saves only.
// Do NOT read this field for frontline truth. Use corps_front_sectors instead.
// See: docs/40_reports/implemented/20260403_FRONTLINE_AUTHORITY_AND_PLAYER_SHELL_INTEL_REDUCTION.md
/** Legacy compatibility fallback only. Null = reserve; sectors/front edges are the live frontline truth. Supported load boundary: every schema accepted by applyMigrations (v0 through CURRENT_SCHEMA_VERSION). @persistence compatibility-only */
brigade_front_assignment?: Record<FormationId, string | null>;
/** Legacy theatre compatibility state. Required current-save record; not a live player-shell or turn-pipeline authority. Supported load boundary: every schema accepted by applyMigrations (v0 through CURRENT_SCHEMA_VERSION). @persistence compatibility-only */
theatres: Record<string, TheatreState>;
/** Legacy theatre compatibility assignment. Required current-save record; preserved only for old saves/tools. Supported load boundary: every schema accepted by applyMigrations (v0 through CURRENT_SCHEMA_VERSION). @persistence compatibility-only */
army_theatre_assignment: Record<FormationId, string>;
/** Legacy AoR tuning compatibility field. Do not expose in the live player shell and do not write new values. Supported load boundary: every schema accepted by applyMigrations (v0 through CURRENT_SCHEMA_VERSION). @persistence compatibility-only */
brigade_desired_aor_cap?: Record<FormationId, number>;
/** Pending brigade posture orders (consumed once per turn). */
brigade_posture_orders?: BrigadePostureOrder[];
/** Attack orders: one target settlement per brigade per turn; null = no attack (Brigade Realism plan §3.4). Consumed once per turn. */
brigade_attack_orders?: Record<FormationId, SettlementId | null>;
/** Pending emitted-order ownership for this turn's attack orders; present ONLY while an operation with a phase gate has pending orders (opt-in), deleted when orders are consumed. */
brigade_attack_order_owners?: Record<FormationId, BrigadeAttackOrderOwner>;
/**
     * Corps-level attack axis orders: target geometry compressed as ordered edge_ids.
     * Intent-only order surface; translated to brigade orders by deterministic assignment.
     */
/** Corps command state. Key: corps FormationId. */
corps_command?: Record<FormationId, CorpsCommandState>;
/** Equipment reserve per corps: excess from JNA phantom withdrawals. Drawn during brigade reinforcement. */
corps_equipment_reserve?: Record<FormationId, { tanks: number; artillery: number; apcs: number }>;
/** Operation injection validation warnings (collected at injection time, surfaced in run_summary). */
op_injection_warnings?: OpInjectionWarning[];
/** Pre-planned operations whose objectives were already faction-held at scenario injection. */
preplanned_operations_satisfied_by_start?: PreplannedOperationSatisfiedByStart[];
/** Compact triggered-operation lifecycle diagnostics. Observability only; does not affect launch behavior. */
watched_operations?: WatchedOperationTraceRow[];
/** Triggered operations that have been offered and accepted (operation name → turn accepted). */
triggered_operations_accepted?: Record<string, number>;
/** Triggered operations that have been declined (operation name → { declined_turn, decline_count }). */
declined_operations?: Record<string, { declined_turn: number; decline_count: number }>;
/** LANE B Phase 1 (Operation Opportunity MVP): live opportunity proposal queue.
 *  Owner: src/sim/combat/operation_opportunities.ts. Sorted deterministically by
 *  (eligibility_turn, opportunity_id, proposal_id). Optional + safe to omit. */
operation_opportunities?: import('../sim/combat/operation_opportunities.js').OperationOpportunityState[];
/** LANE B: append-only resolution log for opportunity decisions
 *  (approve / delay / decline / redirect / under_resource / expire).
 *  AAR-loop closure fills executed_op_aar_id + exit_class when approved ops complete. */
operation_opportunity_resolutions?: import('../sim/combat/operation_opportunities.js').OperationOpportunityResolution[];
/** LANE E: append-only diagnostic log for in-window opportunity misses.
 *  Owner: src/sim/combat/operation_opportunities.ts evaluator skip path.
 *  Pure observability — does NOT affect eligibility, decisions, op spawning,
 *  or AAR linkage. Read by tools/diagnostics/opportunity_health_audit.cjs and
 *  any LANE-D-class stress audit. Bounded by len(catalog × in-window-turns). */
operation_opportunity_diagnostics?: import('../sim/combat/operation_opportunities.js').OperationOpportunityIneligibilityDiagnostic[];
/** Compact operation-opportunity lifecycle trace. Observability only; separates
 *  in-window blocked, eligible, decision, spawn-failed, and no-offensive T3 rows
 *  before late-war operation outcome tuning. */
operation_opportunity_traces?: import('../sim/combat/operation_opportunities.js').OperationOpportunityTraceRow[];
/** Army-level stance per faction. */
army_stance?: Record<FactionId, ArmyStance>;
/** OG activation orders (consumed once per turn). */
og_orders?: OGActivationOrder[];
/** Settlement holdout state (Peace phase settlement-level control). Key: SettlementId. */
settlement_holdouts?: Record<SettlementId, SettlementHoldoutState>;
/** Recruitment resources: capital pools, equipment pools, recruited brigade tracking. */
recruitment_state?: RecruitmentResourceState;
/** Cumulative casualty ledger (killed, wounded, missing/captured) per faction and formation. */
casualty_ledger?: CasualtyLedger;
/** Corps front sectors: materialized current-turn standing OG/AoR snapshot. Rebuilt at turn boundaries and persisted for zero-turn command/UI continuity. @persistence required-persisted */
corps_front_sectors: Record<string, CorpsFrontSector>;
/** Active non-exempt field brigades that could not be placed truthfully into any sector this turn. Derived each turn. @persistence derived/transient */
unresolved_sector_brigades?: FormationId[];
/** Sector combat power ratings: per-sector offensive/defensive power. Derived each turn after sector partition. @persistence derived/transient */
sector_combat_ratings?: Record<string, SectorCombatRating>;
/** Sector-facing intelligence: history-bearing confidence and contact memory updated each turn and persisted across save/load. @persistence required-persisted */
sector_intel: Record<string, SectorIntelRecord[]>;
/** Home distance cache: formationId → BFS hop distance from home_osid to location_osid. Derived each turn. @persistence derived/transient */
home_distance_cache?: Record<string, number>;
/** Fall-1995 mechanic E-A3 (multi-axis simultaneity penalty): count of active
 *  enemy offensive CorpsOperations (phase==='execution') whose objectives
 *  include at least one OSID currently controlled by this defender corps's
 *  faction. Derived from state before every war step (`runNamedPhase`) and by
 *  between-turn forecast readers (`active_offensives_count.ts`, FRESH-COUNT §75);
 *  read in `combat_math.ts` `computeDefenderPowerBreakdown`. Keyed by defender
 *  corps FormationId. Transient: never saved, safe to drop. @persistence derived/transient */
active_offensives_against_corps?: Record<FormationId, number>;
/** Player-issued permanent sector assignments. Overrides bot assignment in classifyBrigadesByTerritory.
 *  Keyed by brigadeId → sector_id. Persists until manually cleared. */
brigade_sector_override?: Record<string, string>;
/** War timeline: externalized faction temporal profiles (doctrine, cohesion, reinforcement, etc). Loaded from data/scenarios/timelines/{id}.json. */
war_timeline?: import('./war_timeline.js').WarTimeline;
/** Named officer static data (loaded from JSON). Immutable during simulation. */
named_officer_data?: import('./officer_types.js').NamedOfficer[];
/** Named officer mutable state keyed by officer ID. */
named_officers?: Record<string, import('./officer_types.js').NamedOfficerState>;
/** Humanitarian airdrop split by enclave id.
 * Retired 2026-11-17 (Fable consult 6): the supply-reserve economy is not modelled in 1.0; kept optional so old saves load; no new game creates it.
 * @persistence compatibility-only */
airdrop_allocation?: Record<string, number>;
/** Retired F1i 2026-11-16: humanitarian convoys are not modelled in 1.0; kept optional so old saves load; nothing writes it. */
pending_convoy_decisions?: PendingConvoyDecision[];
/** Retired F1i 2026-11-16: humanitarian convoys are not modelled in 1.0; kept optional so old saves load; nothing writes it. */
convoy_decision_history?: ConvoyDecisionRecord[];
/** Smuggling split by enclave id.
 * Retired 2026-11-17 (Fable consult 6): the supply-reserve economy is not modelled in 1.0; kept optional so old saves load; no new game creates it.
 * @persistence compatibility-only */
smuggling_allocation?: Record<string, { type: 'ammo' | 'food'; amount: number }>;
/** One-turn municipality-targeted local support orders for asymmetric Phase E player agency. */
municipality_support_orders?: Partial<Record<FactionId, MunicipalitySupportOrder>>;
/** One-time Sarajevo tunnel unlock. */
sarajevo_tunnel_operational?: boolean;
/** Smuggling route capacity and disruption state per route id.
 * Retired 2026-11-17 (Fable consult 6): the supply-reserve economy is not modelled in 1.0; kept optional so old saves load; no new game creates it.
 * @persistence compatibility-only */
smuggling_routes?: SmugglingRouteState[];
/** Sector ids with OPSEC active. */
opsec_sectors?: string[];
/** Tracks which operation names have been used (name → turn used). Sequential consumption, no repeats. */
used_operation_names?: Record<string, number>;
/** Pending army reserve loan requests from corps, awaiting army-AI or player approval this turn. */
pending_reserve_requests?: ArmyReserveRequest[];
/** Reserve decision history (accepted/declined/terminated) for Army HQ dialogue log. */
reserve_request_history?: ArmyReserveDecisionRecord[];
/** Army HQ overrides forcing corps to launch operations. Consumed and cleared each turn. */
army_hq_overrides?: ArmyHQOverride[];
/** Active campaign plan per faction (null = no plan, use defaults). */
campaign_plans?: Record<string, import('../sim/combat/army_hq_gathering_types.js').CampaignPlan | null>;
/** Turn of last gathering per faction. */
last_gathering_turn?: Record<string, number>;
/**
 * A2 substrate (LANE-NIGHTSHIFT-A2-ARMY-CO-LOOP-SUBSTRATE):
 * Per-faction army-level decision traces — append-only "why" log for
 * army-CO-loop decisions so UI (A5 Army HQ pushback) can surface them.
 *
 * DDR-cited per `docs/40_reports/audits/20260506_AI_OFFICERS_ARMY_COS_DESIGN_DECISIONS.md`
 * (eee308e0). Single canonical owner; no parallel state.
 *
 * Writer: A3 (army-level order-interpretation lane). Reader: A5 UI.
 * Faction-symmetric mechanism; faction-asymmetric data populated per faction.
 * Each entry: turn (integer ≥0), campaign_role (mirrors FrontPriority['role']
 * vocabulary), human-readable rationale, optional raw_directive_id linking back
 * to the originating ArmyHQOverride / sync-op for cross-reference.
 *
 * Bounded by trim policy (A3 owns trim/GC). Entries sorted by turn ascending
 * for deterministic serialization.
 */
army_co_decision_traces: Record<string, Array<{
    turn: number;
    campaign_role: string;
    rationale: string;
    raw_directive_id?: string;
}>>;
/**
 * C1 substrate (LANE-NIGHTSHIFT-C1-CORPS-DIRECTIVE-CONSUMER-WIRE):
 * Per-faction × per-corps directive map once persisted by A3's
 * `applyArmyDirectiveInterpretation` and read by the C1 briefing overlay
 * (both retired, freeze cut B3; see below).
 *
 * DDR-cited per `docs/40_reports/audits/20260506_C_LANE_BOT_CORPS_ORDERS_CONSUMER_DDR.md`
 * (57cec91c).
 *
 * RETIRED CHAIN (freeze cut B3, 2026-11-16): no turn-pipeline step writes this
 * slot and the briefing no longer reads it; save migration v39 empties it. The
 * field stays (required since schema v10) for save compatibility and for the
 * library/tooling paths in army_order_interpretation.ts. Former writer: the A3
 * step `apply-army-directive-interpretation`; former reader: the C1 overlay in
 * briefing.ts. Nested directive metadata remains optional.
 *
 * Env flag `C_LANE_CORPS_DIRECTIVE_CONSUMER_DISABLED=true` short-circuits
 * BOTH the persist path (A3) and the read path (briefing) for byte-stable A/B.
 *
 * Inner record keyed by corps_id (from formations[corpsId].faction lookup);
 * value mirrors `ArmyCorpsDirective` from army_order_interpretation.ts:
 * `{corps_id, role: 'primary'|'secondary'|'economy'|'contain', deviated: boolean}`
 * plus optional directive vocabulary metadata.
 */
army_corps_directives_by_faction: Record<string, Record<string, {
    corps_id: string;
    role: 'primary' | 'secondary' | 'economy' | 'contain';
    /** Optional political directive intensity copied through from A3. */
    directive_magnitude?: 'limited' | 'standard' | 'maximum';
    /** Optional closed political authorization flags copied through from A3. */
    permission_flags?: Array<
        'authorize_offensive'
        | 'authorize_reserve_commitment'
        | 'preserve_reserve'
        | 'avoid_escalation'
    >;
    deviated: boolean;
    /**
     * Q2 (LANE-NIGHTSHIFT-Q2-COMPLIANCE-DEVIATION-REASON): canonical reason
     * code explaining WHY this corps deviated from the raw role. Defined iff
     * `deviated === true`; omitted when `deviated === false`. See
     * `ArmyCorpsDirectiveDeviationReason` in
     * `src/sim/combat/army_order_interpretation.ts` for the closed enum and
     * mapping rules.
     */
    deviation_reason?: 'aggressive_preference' | 'cautious_preference' | 'compliance_score_low';
}>>;
/** Per-brigade elite deployment tracker. Keyed by brigade FormationId. */
elite_brigade_tracker?: Record<string, EliteBrigadeTracker>;
/** Pending officer personnel events for player notification (new arrivals, suggested replacements). */
pending_officer_events?: import('./officer_types.js').PendingOfficerEvent[];
/** Filed officer/personnel decisions for Records/Desk consequence trail. */
officer_decision_history?: OfficerDecisionRecord[];
/** Average competence of active officers per faction (updated each turn). */
faction_officer_maturity?: Record<string, number>;
/** Warlord friction events (low-reliability commanders ignoring orders). */
friction_events?: import('../sim/combat/warlord_friction.js').FrictionEvent[];
/** Negotiation capital, patron relationships, peace plan history. */
negotiation?: import('./negotiation_types.js').NegotiationState;
/** Event IDs that have already fired (prevents re-fire for once-only events). */
fired_event_ids: string[];
/** Event IDs delayed only by the per-turn event cap. Re-evaluated before new candidates. */
event_overflow_queue?: string[];
/** Pending event decisions awaiting player response. */
pending_event_decisions?: import('../sim/events/event_types.js').PendingEventDecision[];
/** Structured audit trail of every event-decision resolution — bot or player.
 *  Append-only; one entry per resolution. Distinguishes the three pick paths
 *  (`bot_political`, `bot_v1`, `player`) so replay + Chronicle UI can show
 *  "VRS chose `aggressive` branch on turn 1 for rs_strategic_goals". The
 *  existing `fired_events[]` records that the event fired; this records WHICH
 *  option won. Writers: `recordEventDecision` in evaluate_events.ts (bot paths)
 *  and resolve_decision.ts (player path). Reader: Chronicle / audit surfaces. */
event_decision_log: Array<{
    event_id: string;
    response_id: string;
    decision_source: 'bot_political' | 'bot_v1' | 'bot_ai_default' | 'player';
    faction: FactionId | null;
    turn: number;
}>;
/** Informational event notifications for non-source factions. Never blocks turn advance. */
pending_event_notifications?: import('../sim/events/event_types.js').EventNotification[];
/** Event ids explicitly foreclosed by a player or bot decision response.
 *  Sorted, deduped, deterministic. Phase B Sub-slice B2: shape only — no
 *  writer/reader wired yet (Sub-slice B3 lands eligibility short-circuit
 *  + recordClosedEvents helper). See packet
 *  `docs/40_reports/proposals/20260527_EVENT_DATABASE_RUNTIME_SEMANTICS_PACKET.md` §2.3, §3.2. */
closed_event_ids?: string[];
/** Audit trail for event causality (enables/closes/mutex/overflow).
 *  Sorted on read per (turn, from_event, to_event ?? '', to_flag ?? '',
 *  kind, source_response_id ?? ''). Phase B Sub-slice B2: shape only —
 *  no writer wired yet (Sub-slice B3). See packet §2.3, §3.4, §3.7. */
event_causality_log?: CausalityLogEntry[];
/** Temporary aggression modifiers from events (e.g. VRS fury after barracks seizure). Expires after duration_turns. */
event_aggression_modifiers?: Array<{ faction: string; delta: number; expires_turn: number }>;
// ─── v0.9.0 Consequence System state (Phase 1 Session 1) ─────────────────
// Writers in src/sim/events/apply_effects.ts. Consumers land in Session 2.
// All readers MUST filter by `expires_turn > currentTurn` — no cleanup GC yet.
/** Active guerrilla threat zones. Brigades in listed municipalities take cohesion/morale attrition per turn. */
guerrilla_threats?: Array<{
    faction: FactionId;
    municipalities: string[];
    intensity: number;
    expires_turn: number;
}>;
/** Active recruitment modifiers. Stack multiplicatively with ongoing_mobilization scale. */
recruitment_modifiers?: Array<{
    faction: FactionId;
    pool_multiplier: number;
    expires_turn: number;
}>;
/** Active equipment-quality modifiers. Stack multiplicatively with combat power
 *  in `computeAttackerPower` / `computeDefenderPower`. Reader returns 1.0
 *  (no-op, byte-stable) when this array is empty/undefined. Writer:
 *  `applyEquipmentQualityModifier` in apply_effects.ts. GC by
 *  `cleanupExpiredEventModifiers`. Single canonical owner; no parallel tensor. */
equipment_quality_modifiers?: Array<{
    faction: FactionId;
    multiplier: number;
    expires_turn: number;
    /** Set only by the `patron_supply_cut` event effect. The combat reader floors the
     *  product of a faction's patron entries at `PATRON_SUPPLY_CUT_FLOOR`
     *  (active_modifiers.ts). Absent on every other entry and in older saves. */
    source?: 'patron_supply_cut';
}>;
/**
 * Patron-defiance receipts (patron-defiance panel, 2026-11-17; Systems Manual §7.10.3).
 * Append-only: one entry each time a defiance answer's `patron_supply_cut` effect applies
 * (apply_effects.ts). The live cost itself is the paired `equipment_quality_modifiers`
 * entry; this record has no engine reader. Readers: the patron panel (diplomacyView.ts),
 * the consequence ledger (decisionConsequenceLedger.ts) and the turn aftermath
 * (consequenceReceipts.ts). Only an answer writes one, and bots never pick these answers,
 * so hands-off runs carry none. Before this panel the array held a per-turn record of a
 * display-only term that never reached combat; the save migration drops those entries
 * (no `tag`). Deterministic: append order is the effect-application order. */
patron_defiance_supply_cuts?: Array<{
    /** Faction whose patron cut materiel (RS | HRHB; never RBiH). */
    faction: FactionId;
    /** Turn the cut was applied. */
    turn: number;
    /** This answer's cut, 1 - multiplier (0 < cut_fraction < 1). */
    cut_fraction: number;
    /** The patron's support (`support_level` / 100, the §6 E4 support semantics) after the answer applied (0..1). */
    support_after: number;
    /** The answer that drew the cut, `<event_id>#<option_id>`. Absent only on pre-panel entries. */
    tag?: string;
    /** Turn the cut ends (exclusive): active while `turn < expires_turn`. */
    expires_turn?: number;
    /** The faction's combined patron multiplier right after this cut, floored as the combat
     *  reader applies it (0..1). */
    combined_multiplier?: number;
    /** Present (true) when the patron floor already limits the combined cut, so this cut adds
     *  less than its own size until an earlier cut expires. */
    floor_binding?: true;
}>;
/** Fall-1995 mechanic E-A4: cascade-pressure penalties on OSIDs adjacent to a
 *  just-lost OSID. Applied one turn after a control flip; defender power on these
 *  OSIDs is multiplied by `multiplier` (typically 0.85) until `expires_turn`.
 *  Models the counter-clockwise collapse pattern (VRS 2KK Sept 1995). Reader:
 *  `getCascadePenaltyForOsid` in active_modifiers.ts. Writer: control-flip resolution
 *  in `attack_resolution_osid.ts`. */
cascade_penalties?: Array<{
    osid: string;
    multiplier: number;
    expires_turn: number;
}>;
/** Fall-1995 mechanic E-A5: external-stopping-condition suppression of offensive
 *  ops for a faction (e.g. Holbrooke's 51:49 halt at Banja Luka). When active,
 *  the faction cannot launch new offensive operations through the planning gate.
 *  Reader: `isFactionOffensiveOpsSuppressed` in active_modifiers.ts. Writer:
 *  `applyOffensiveOpsSuppression` in apply_effects.ts. */
offensive_ops_suppressions?: Array<{
    faction: FactionId;
    expires_turn: number;
    reason?: string;
}>;
/** Active alliance floor/ceiling locks on the RBiH-HRHB alliance value. */
alliance_locks?: Array<{
    mode: 'floor' | 'ceiling';
    value: number;
    expires_turn: number;
}>;
/** Runtime bot-strategy priority shifts, merged with static FACTION_STRATEGIES at directive-generation time. */
bot_priority_shifts?: Array<{
    faction: FactionId;
    add_objectives?: string[];
    remove_objectives?: string[];
    expires_turn: number;
}>;
/** Robustness audit P1-B (task #95): append-only diagnostic log of non-finite
 *  numeric event-effect payloads (NaN/±Infinity) that were REJECTED before
 *  reaching persisted morale/cohesion/supply/alliance state. Pure observability —
 *  never read by sim logic. Absent on every well-formed run (the historical
 *  calibration path only carries hand-authored finite deltas, so nothing ever
 *  appends → serialized state byte-identical by construction). Writer:
 *  `recordNonFiniteEffectAnomaly` in src/sim/events/apply_effects.ts.
 *  Deterministic: append order follows the sorted effect-application order;
 *  `faction` is null for faction-agnostic effects (alliance_change); no timestamps. */
event_effect_anomalies?: Array<{
    turn: number;
    effect_kind: string;
    faction: FactionId | null;
    value_repr: string;
}>;
// v0.6.0 emergent event system state
/** Pressure system readiness counters per event ID. */
event_readiness: Record<string, number>;
/** How many times each event has fired (for recurrence tracking). */
event_fire_counts: Record<string, number>;
/** Turn number when each event last fired (for cooldown tracking). */
event_last_fired_turn: Record<string, number>;
/** General event flag bus for event decisions, chains, and downstream event consumers. */
event_flags: Record<string, string | number | boolean>;
/** Event IDs unlocked by event chains (enables_events). */
enabled_event_ids: string[];
/** Phantom brigade IDs that have ever been spawned by `spawnJnaPhantomBrigades`.
 *  Prevents re-spawn after withdrawal — when a phantom withdraws, its formation
 *  entry is removed from `formations[]` entirely, so the spawn function's
 *  `if (formations[def.id])` skip-check fails on subsequent turns and would
 *  re-spawn (and JNA phantoms with `capture_osids` would re-flip controllers).
 *  This marker is the canonical "has been spawned" set. Append-only; never
 *  cleared. See `docs/40_reports/proposals/20260523_HV_EXPEDITIONARY_GHOST_DESIGN.md`
 *  + n2004 regression diagnosis. */
phantoms_spawned: string[];
/** Event-imposed constraints on military operations. */
event_constraints?: import('../sim/events/event_constraints.js').EventConstraints;
/** AI commander decision log for replay determinism. */
ai_decision_log?: import('../sim/ai_commander/ai_types.js').CommandDecisionLogEntry[];
/** AI commander army-level decisions for current turn (consumed by corps directive step). */
ai_army_decisions?: Record<string, import('../sim/ai_commander/ai_types.js').ArmyDecision>;
/** Corps commander dialogue responses for current turn (cosmetic flavor; never affects gameplay). */
corps_dialogues?: import('../sim/ai_commander/corps_dialogue.js').CorpsDialogueEntry[];
/** Rolling buffer of war dispatches from outside perspectives (UNHCR, NATO analyst, etc). Max 10. Cosmetic only. */
war_dispatches?: import('../sim/ai_commander/war_dispatches.js').WarDispatch[];
/** Rolling buffer of the last 20 after-action battle narratives (cosmetic, never affects gameplay). */
battle_narratives?: import('../sim/ai_commander/aar_narrative.js').BattleNarrative[];
/** Queue of significant battles awaiting narrative generation (populated during combat, consumed by ai-battle-narratives step). */
narrative_queue?: import('../sim/ai_commander/aar_narrative.js').NarrativeQueueEntry[];
/** Command briefing assembled for player faction each turn (cosmetic, never affects gameplay). */
last_briefing?: import('../sim/briefing/collect_briefing.js').CommandBriefing;
/** Per-enclave state tracking (fallen status, resilience, etc). Key: enclave name. */
enclave_state?: Record<string, { fallen?: boolean; status?: string; [key: string]: unknown }>;
/** Presidential command authority resource. Spent on Level 3 (Direct Intervention) actions; recovers through political capacity.
 *  See docs/20_engineering/PRESIDENTIAL_COMMAND_DOCTRINE.md §Level 3. */
command_authority?: CommandAuthority;
/** Audit-only annotations attached to the cost ledger by divergence events.
 *  Read-only surface — `buildCostLedger` reflects these without applying mechanical
 *  effects. Each entry records the annotating event id, narrative tag, and turn. */
cost_ledger_annotations?: Array<{
    event_id: string;
    tag: string;
    text?: string;
    turn: number;
    /** Optional faction subject when the annotation is faction-scoped. */
    faction?: FactionId;
}>;
// === Tactical Group state (ADR-0005 v2.0) ===
// v2.0 ships empty defaults via the v34 migration; v2.2 sub-flag lights it up.
// NOTE: serializeState does NOT strip empty Records (serializeGameState only skips
// undefined values, not empty {} objects), so the four empty Records the v34 migration
// creates DO change the serialized final_state_hash (40w a969d44719aaa40e → 78e231e35b08cf53).
// This is a schema scaffold only — behaviorally/calibration-neutral with flags off, NOT
// byte-identical to the pre-v34 baseline.
/** Active Tactical Groups (temporary OGs for offensive ops). Cleared on dissolution. */
tactical_groups?: Record<TgId, TacticalGroup>;
/** Army HQ Operations scaffold. v3.0 wires triggers + pipeline step. */
army_hq_operations?: Record<ArmyHqOpId, ArmyHqOperation>;
/** Per-faction tracking: most recent Army HQ op firing turn (52-turn cooldown gate). */
army_hq_last_op_turn?: Record<FactionId, number>;
/** Per-faction year-bucket Army HQ op count (year-boundary defense; 2/year ceiling). */
army_hq_op_count_by_year?: Record<FactionId, Record<number, number>>;
/**
 * v2.3 (ADR-0005 Hard Invariant #9): recently-dissolved TG composition hashes →
 * cooldown-until turn. Blocks reforming a same-composition TG (anchor + sorted donor
 * ids) within the cooldown window via a different op_id. Written at dissolution and
 * checked at formation, only while ENABLE_TG_COHESION_BLEED is on; stays empty/omitted
 * (byte-identical) when the flag is off.
 */
tg_recent_compositions?: Record<string, number>;
/**
 * ARBiH OG→Division promotion (ADR-0006). Per-corps count of Tactical Group formations the
 * corps has anchored over the scenario — the deterministic longevity/sustained-success signal
 * the promotion criterion reads. Incremented at TG formation ONLY while ENABLE_TG_OG_PROMOTION
 * is on; stays empty/omitted (byte-identical) when the flag is off. Schema stays v34.
 */
tg_formations_by_corps?: Record<FormationId, number>;
/**
 * ARBiH OG→Division promotions (ADR-0006), keyed by corps_id. One-way identity/command-echelon
 * re-badge records (no force inflation). Written only inside ENABLE_TG_OG_PROMOTION; empty/omitted
 * (byte-identical) when the flag is off. Schema stays v34 (optional + omitEmpty-safe).
 */
og_promotions?: Record<FormationId, OgPromotionRecord>;
}

/** Presidential command authority — the player's resource for overriding the command chain.
 *  Distinct from political_capital (PoliticalLeaderState), which is the non-player bot's resource. */
export interface CommandAuthority {
    /** Current authority [0, max]. */
    current: number;
    /** Maximum authority (default 100). */
    max: number;
    /** Overflow authority banked when current is already at max. */
    reserve?: number;
    /** Maximum banked overflow authority. */
    reserve_max?: number;
    /** Authority spent this turn (reset each turn start). */
    spent_this_turn: number;
    /** Lifetime total authority spent. */
    lifetime_spent: number;
    /** Last recovered authority amount. */
    last_recovery?: number;
    /** Last recovery source classification; must stay inside the Section 6-approved CA source set. */
    last_recovery_source?: import('../shared/commandAuthorityEconomy.js').CommandAuthorityIncomeSource;
    /**
     * Command loop L6 (2026-11-14): the last weekly recovery broken down by source, so the
     * Desk can show next week's income and where it comes from. Optional; written only by
     * the `recover-command-authority` step for a live president (never at seed time, never
     * in headless runs), so old saves and headless artifacts never carry it.
     */
    last_recovery_breakdown?: import('../shared/commandAuthorityEconomy.js').CommandAuthorityRecoveryBreakdownRecord;
}

/**
 * War-weariness FEEL bands that warrant a Chronicle beat (steady is the baseline
 * and never recorded). Ordered lowest → highest. Canonical definition + the
 * numeric thresholds live in the BROWSER-SAFE leaf module
 * src/state/war_weariness_bands.ts (zero Node imports). Imported type-only
 * (erased at runtime — no runtime import edge) so it is in local scope below AND
 * re-exported, without duplicating the union or adding a Node dependency.
 */
import type { WarWearinessBand } from './war_weariness_bands.js';
export type { WarWearinessBand };

export interface PoliticalState {
negotiation_status?: NegotiationStatus;
ceasefire?: Record<string, CeasefireFreezeEntry>;
negotiation_ledger?: NegotiationLedgerEntry[];
control_overrides?: Record<SettlementId, ControlOverrideState>;
control_recognition?: Record<SettlementId, ControlRecognitionState>;
supply_rights?: SupplyRightsState;
end_state?: EndState;
collapse_eligibility?: Record<FactionId, CollapseEligibilityState>;
collapse_eligibility_tier1?: Record<string, Tier1EntityEligibilityState>;
local_strain?: LocalStrainState;
collapse_combat_incidence_window?: CollapseCombatIncidenceWindowState;
collapse_damage?: CollapseDamageState;
capacity_modifiers?: CapacityModifiersState;
effective_posture_exposure?: EffectivePostureExposureState;
loss_of_control_trends?: LossOfControlTrendExposureState;
/**
     * Political control substrate (per settlement, independent of AoR).
     * CANONICAL: Political control is authoritative at political_controllers; no duplicate storage permitted.
     * Engine Invariants §9.1: every settlement must have an entry; value may be null but key must exist.
     * Initialized deterministically before fronts/AoR/pressure (Engine Invariants §9.2).
     */
political_controllers?: Record<SettlementId, FactionId | null>;
/** Snapshot of political_controllers at scenario initialization. Never mutated after init. Used by UI timeline to distinguish "held at start" from "taken during sim." */
initial_political_controllers?: Record<SettlementId, FactionId | null>;
/**
     * Political control contested flag (per settlement).
     * true => contested at initialization; false => uncontested.
     */
contested_control?: Record<SettlementId, boolean>;
/** Phase 0: Per-municipality state (stability_score, organizational_penetration). Hand-off to Peace phase. */
municipalities?: Record<MunicipalityId, MunicipalityState>;
/** System 4: Settlement-level state (legitimacy, etc). */
settlements?: Record<SettlementId, SettlementState>;
/** System 1: International Visibility Pressure (IVP). */
international_visibility_pressure?: InternationalVisibilityPressure;
/** Active IVP threshold consequences. */
ivp_consequences_active?: string[];
/** System 5: Enclave integrity tracking. */
enclaves?: EnclaveState[];
/** System 6: Sarajevo exception state. */
sarajevo_state?: SarajevoState;
/** Turn (inclusive) until which municipality cannot flip control; keyed by MunicipalityId. */
war_consolidation_until: Record<MunicipalityId, number>;
/** Control strain accumulated per municipality; Peace-phase §4.5. */
war_control_strain: Record<MunicipalityId, number>;
/** RBiH–HRHB alliance relationship [-1, 1]; Peace-phase §4.8. */
war_alliance_rbih_hrhb?: number;
/** Peace-phase §4.8: RBiH–HRHB bilateral state (war tracking, ceasefire, Washington Agreement). */
rbih_hrhb_state?: RbihHrhbState;
/** B4: Coercion pressure [0, 1] per municipality; reduces flip threshold (makes flip easier). Scenario/init can supply (e.g. Prijedor, Zvornik). */
coercion_pressure_by_municipality?: Record<MunicipalityId, number>;
/** Cumulative supply pressure per faction [0, 100]; higher = worse. Live current supply readers should prefer war_supply_condition via supply_condition.ts helpers. */
war_supply_pressure: Record<FactionId, number>;
/** Live faction supply condition [0, 100] derived from current OSID supply state; higher = better. */
war_supply_condition: Record<FactionId, number>;
/** Faction-level exhaustion (monotonic, irreversible). Engine Invariants §8. */
war_exhaustion: Record<FactionId, number>;
/**
 * OBSERVATIONAL read-model anchor: the turn each faction FIRST reached a given
 * war-weariness feel-band (strained/cracking/collapsing — thresholds in
 * src/ui/map/data/warWeariness.ts). Written once per (faction, band) when the
 * band is first crossed and NEVER overwritten (monotonic, like war_exhaustion).
 *
 * PURELY OBSERVATIONAL — no sim code reads this; it does not feed combat,
 * control, ops, or any decision. Its sole consumer is the War-Weariness
 * Chronicle beat, which pins each one-time threshold-crossing beat to the turn
 * the band was first crossed (so the UI shows it ONCE at that week instead of
 * re-emitting it dated at the latest turn every render). war_exhaustion is
 * monotonic, so the current band is the highest ever reached — but the CURRENT
 * value cannot recover WHEN a band was first crossed; this map records it.
 *
 * Absent on legacy saves and whenever no faction has crossed a band — a faction
 * below the strained floor writes nothing, so the no-crossing path is
 * byte-identical. Optional; no migration needed (read defensively).
 */
war_weariness_band_first_reached?: Partial<Record<FactionId, Partial<Record<WarWearinessBand, number>>>>;
/** Optional local (per-settlement) exhaustion accumulator; monotonic when present. */
war_exhaustion_local: Record<SettlementId, number>;
/** Enclave resilience per enclave ID. Phase C: EnclaveResilienceEntry; old saves: bare number. */
enclave_resilience?: Record<string, number | EnclaveResilienceEntry>;
/** Phase 0 event log: array of per-turn event arrays. Index = turn number. */
phase0_events_log?: Phase0Event[][];
/** Phase 0 relationship tracking (bilateral numeric values). */
phase0_relationships?: {
        rbih_rs: number;
        rbih_hrhb: number;
    };
// --- Control change events (added in Phase 5 for GUI battle markers; now load-bearing for
// bot priorities, ceasefire preconditions and calibration scoring — see below) ---
/**
     * APPEND-ONLY log of OSID control changes for the WHOLE campaign, each carrying an
     * explicit mechanism. Written by the control-flip producers (`attack_resolution_osid`,
     * `sector_offensive`, `paramilitary_sweep`, `rear_pocket_consolidation`,
     * `jna_phantom_brigades`, `events/apply_effects`, `early_war/control_flip`) and sorted
     * by (turn, settlement_id) after resolution for determinism (`war_phases.ts`). Nothing
     * truncates it; the only reset is in `desktop_sim.ts`, which starts a NEW desktop
     * campaign with an empty log.
     *
     * DO NOT PRUNE IT. Two independent things need the log complete:
     *
     * 1. IT AFFECTS SIMULATION LOGIC. `bot_strategy.priorityAreaTrend` scales each army
     *    priority's weight by the recent territory trend of that priority's own target area
     *    and can re-order the argmax within a corps;
     *    `army_hq_gathering.computeRecentTerritoryChange` feeds corps assessment; and
     *    `war_phases` derives the bilateral-flip and territorial-incident counts behind
     *    stalemate turns and ceasefire precondition C4, which gates Washington Agreement
     *    Path A.
     * 2. IT IS THE ONLY SOURCE OF CONTROL AT AN INTERMEDIATE WEEK. Replayed over
     *    `initial_political_controllers` it reconstructs the controller map at any turn,
     *    which is how `tools/verify_checkpoints.cjs` and `tools/calibration_timeline.mjs`
     *    produce the four checkpoint scores. Truncating it destroys the calibration floors
     *    silently.
     *
     * Corrected 2026-09-08: this comment previously said the log was cleared each
     * attack-resolution step, kept for 3 turns, and GUI-only. All three were false —
     * measured against a persisted save carrying 220 events spanning turns 1→188.
     */
control_events?: ControlEvent[];
/** Last computed supply state per OSID. Persisted for supply transition tracking in the settlement timeline. */
last_supply_state_by_osid?: Record<string, string>;
/**
     * Per-turn enclave-containment set per besieging faction (contain Lane V,
     * §6 VRS strangle-not-capture posture). Maps a besieging FactionId to the
     * sorted list of enemy enclave OSIDs it should CONTAIN (withhold organic
     * assault target-generation against) this turn. Consumed by the commander
     * opportunity planner to drop these OSIDs from candidate objectives.
     *
     * ONLY written when `AWWV_VRS_CONTAIN_POSTURE` is enabled; the field is
     * absent (and the calibration baselines byte-identical) when the flag is
     * off. The 1995-pivot release empties the eastern-enclave entries before the
     * historical fall window so Srebrenica/Žepa STILL FALL and the genocide
     * rupture STILL RECORDS. See contain_posture_gate.ts + enclave_resilience.ts.
     */
last_contained_osids_by_faction?: Partial<Record<FactionId, string[]>>;
// --- Local Truces (Graz Accords, 6 May 1992) ---
/**
     * Turn at which the Graz Accords fired (RS-HRHB non-aggression).
     * Corps-pair truces (Herzegovina, 2KK/Tomislavgrad) + OSID-level Kiseljak exclusion.
     * Posavina NOT covered — VRS attacks freely.
     * Field name kept as vienna_declaration_turn for save compatibility.
     */
vienna_declaration_turn?: number;
// --- Local Truces (Graz Accords, 6 May 1992) ---
/**
     * Turn at which each faction broke the Graz Accords truce.
     * Key: FactionId ('RS' or 'HRHB'). Value: turn number.
     * When set, the opponent bot receives an aggression modifier spike for 6 turns.
     */
truce_broken_turn?: Record<FactionId, number>;
// --- Local Truces (Graz Accords, 6 May 1992) ---
/** Per-faction acceptance of the Graz Accords. True = accepted. */
vienna_accepted?: Record<FactionId, boolean>;
// --- Local Truces (Graz Accords, 6 May 1992) ---
/** True when the Kiseljak OSID-level exclusion has been broken by either side. */
vienna_kiseljak_broken?: boolean;
// --- Local Truces (Graz Accords, 6 May 1992) ---
/** Which faction broke the Herzegovina corps-pair truce. null = unbroken. */
vienna_herzegovina_broken_by?: FactionId;
/** Turn at which east Herzegovina truce activates (after Op Jackal ends). null = not yet active.
 * West Herzegovina truce activates at Graz Accords (w4). East pair is delayed until Op Jackal completes. */
graz_east_herzegovina_active_turn?: number;
}

export interface DisplacementDomainState {
displacement_state: Record<MunicipalityId, DisplacementState>;
/** War phase: delayed hostile takeover timers (per OSID). */
hostile_takeover_timers: Record<string, HostileTakeoverTimerState>;
/** War phase: temporary camp holding pools before rerouting (per municipality). */
displacement_camp_state: Record<MunicipalityId, DisplacementCampState>;
/** War phase: non-takeover minority flight state (per settlement). Canon: displacement redesign 2026-02-17. */
minority_flight_state: Record<SettlementId, MinorityFlightStateEntry>;
/** Cumulative displacement event log, sorted by (turn, origin_mun). */
displacement_event_log: DisplacementEvent[];
sustainability_state: Record<MunicipalityId, SustainabilityState>;
/** Peace-phase §4.4: displacement initiated turn per municipality (hook only; no population change). */
war_displacement_initiated: Record<MunicipalityId, number>;
/** Settlement-level displacement (capacity degradation) [0, 1]. Monotonic; never decreases. */
settlement_displacement: Record<SettlementId, number>;
/** Turn when displacement began at this settlement (optional; for reporting only). */
settlement_displacement_started_turn: Record<SettlementId, number>;
/** Municipality-level displacement (capacity degradation) [0, 1]. Monotonic; never decreases. */
municipality_displacement: Record<MunicipalityId, number>;
/** Cumulative civilian displacement casualties (killed, fled_abroad) by ethnicity-aligned faction. */
civilian_casualties: CivilianCasualtiesByFaction;
/**
 * Ledger line 1 (A4; §6 + §4 panels 2026-11-24, `s6_ledger12_ruling.md`). WRITE-ONLY, display only:
 * no simulation code reads it (source-scan test `ledger_lines_write_only`). The cumulative
 * number of sheltered refugees moved on when the place sheltering them was taken (the
 * `capture_pass_through` routing), keyed by the people's own ethnicity-aligned faction bucket.
 * Written only by `routeDisplacedCohort`, never via `appendDisplacementEvent`. Absent until the
 * first such move; old saves load without it.
 */
moved_on_at_capture_by_people?: Partial<Record<FactionId, number>>;
/**
 * A9 P0-A (SD13, 8-seat §6 ruling D5, 2026-11-25). WRITE-ONLY, display only: nothing in the
 * simulation reads it (source-scan test `pocket_fall_records_write_only`). One aggregate record per
 * pocket fall (municipality and people), appended by `processPocketFalls` (`src/state/pocket_fall.ts`)
 * and kept sorted by (turn, mun_id, side). It feeds no score, no capital, no condemnation input and no
 * event log. Absent until the first fall; old saves load without it.
 */
pocket_fall_records?: PocketFallRecord[];
/**
 * A9 P1 (SD13, 8-seat §6 ruling D9, 2026-11-25). WRITE-ONLY, display only: nothing in the simulation reads
 * it (source-scan test `negotiated_evacuation_write_only`). One aggregate record per negotiated-evacuation
 * convoy, appended by the convoy rule in `updateDisplacement` (`src/state/displacement.ts`) and kept sorted by
 * (turn, mun_id, side). It feeds no score, no capital, no condemnation input and no event log. Absent until
 * the first convoy; old saves load without it.
 */
negotiated_evacuation_records?: NegotiatedEvacuationRecord[];
/**
 * Per-faction cumulative humanitarian aggregates (LANE D-PRE substrate).
 * Bounded ~3 factions x 3 ethnicities x 3 numbers = 27 numbers total
 * (plus an optional '_unknown' caused_by bucket for legacy events without
 * caused_by attribution).
 *
 * Updated at append-time alongside displacement_event_log via
 * `appendDisplacementEvent` (see src/state/displacement_event_log.ts).
 *
 * Read by compute_capital.ts in LANE D-CONTENT (currently unread; D-PRE
 * writes the substrate, D-CONTENT rebinds the consumer).
 *
 * Outer key: caused_by faction ('RBiH' | 'RS' | 'HRHB' | '_unknown')
 *   For refugees_received the outer key is the faction controlling the
 *   destination OSID at append time (controllers[evt.dest_osid]).
 * Inner key: ethnicity ('RBiH' | 'RS' | 'HRHB' as ethnicity-aligned faction).
 * Value: cumulative counts.
 */
displacement_humanitarian_aggregates: Record<string, Record<string, {
    /** Sum of (displaced + killed + fled_abroad) for events caused_by this faction with this ethnicity. */
    refugees_created: number;
    /** Sum of `settled` for events whose dest_osid was controlled by this faction at append time. */
    refugees_received: number;
    /** Sum of `killed` for events caused_by this faction with this ethnicity. */
    civilian_casualties_caused: number;
}>>;
/**
 * Per-(origin_mun, ethnicity) -> Record<dest_mun, settled_total> aggregate
 * (LANE D-PRE substrate).
 *
 * Bounded by displaced-affected origin municipalities (~111 muns x 3
 * ethnicities = ~333 outer keys, ~8 inner keys avg) — see analytical bound
 * in DISPLACEMENT_MASTER.md.
 *
 * Used by brigade_reconstitution.ts Path B in LANE D-CONTENT (currently
 * unread; D-PRE writes the substrate).
 *
 * Outer key: `${origin_mun}|${ethnicity}` (composite to avoid nested map).
 * Inner key: dest_mun.
 * Value: total settled count from origin_mun (this ethnicity) -> dest_mun
 *   accumulated across all turns. Only events with dest_mun !== origin_mun
 *   and settled > 0 contribute (matches consumer's filter at line 193-195).
 */
displacement_origin_dest_arrivals: Record<string, Record<string, number>>;
/**
 * Per-turn refugee-created totals for recent narrative windows.
 *
 * Updated at append-time alongside `displacement_event_log`. Unlike the
 * per-turn event buffer, this survives end-of-turn log clearing so cosmetic
 * dispatch prompts can compute a 4-turn/monthly displacement cue without
 * restoring the unbounded full-history event log.
 *
 * Key: turn number serialized as an object key.
 * Value: sum of displaced + killed + fled_abroad for events on that turn.
 */
displacement_recent_by_turn: Record<number, number>;
/**
 * Per-OSID cumulative displacement flow tally (schema v36 read-model substrate).
 *
 * Restores per-OSID departed / killed-or-fled / arrived precision to the live
 * desktop UI. The per-turn `displacement_event_log` is drained and cleared each
 * turn (war_phases.ts clear-displacement-event-log), so the desktop adapter's
 * per-OSID `displacementByOsid` is otherwise always empty and the settlement
 * panel can only show the coarse municipality-scaled approximation. This bounded
 * aggregate survives the per-turn clear so the panel can show exact per-OSID
 * flows live, mirroring the displacement_humanitarian_aggregates precedent.
 *
 * Updated at append-time alongside displacement_event_log via
 * `appendDisplacementEvent` (see src/state/displacement_event_log.ts). O(1) per
 * event, order-insensitive (sums commute), bounded (~744 OSIDs).
 *
 * Read by the UI adapter (GameStateAdapter) as a fallback for displacementByOsid
 * /departedByOsid when the event log is empty. NOT read by any sim consumer.
 *
 * Outer key: origin/dest OSID.
 * Value:
 *   - out: cumulative `displaced` from this OSID (people routed elsewhere only;
 *     killed + fled are ADDITIONAL to it, as in `refugees_created`).
 *   - lost: cumulative `killed + fled_abroad` from this OSID (on top of out).
 *   - in: cumulative `settled` arrivals to this OSID.
 *   - by_ethnicity: optional cumulative `displaced` from this OSID keyed by the
 *     departing ethnicity-aligned faction (drives the per-OSID "fled here"
 *     breakdown without the event log).
 */
displacement_flows_by_osid: Record<string, {
    out: number;
    lost: number;
    in: number;
    by_ethnicity?: Record<string, number>;
}>;
}
