/**
 * operation_opportunities.ts — Phase 1 of LANE B (Operation Opportunity MVP).
 *
 * Generic substrate for the late-war Operation Opportunity system. An operation
 * opportunity is a typed proposal that:
 *
 *   (a) appears when its prerequisite axes are satisfied,
 *   (b) waits for an authorization decision from the player or bot,
 *   (c) on approval, instantiates a normal CorpsOperation through the canonical
 *       `buildCorpsOperation` factory, and
 *   (d) on completion, writes an OperationOpportunityResolution record so the
 *       Cost Ledger / Codex / Wrapped consumers can observe the catalog truth.
 *
 * This file is the SUBSTRATE only:
 *   - Types
 *   - Empty catalog (Phase 3 adds 5th Corps / Sana 95 content)
 *   - Pure deterministic evaluator (`evaluateOperationOpportunities`)
 *   - Pipeline step (`runOpportunityEvaluationStep`)
 *   - Decision applier (`applyOpportunityDecision`) routing approval through
 *     `buildCorpsOperation` — ONE owner path.
 *
 * It is NOT:
 *   - A combat-math change.
 *   - A new lifecycle (sector_offensive.ts remains the lifecycle owner).
 *   - A parallel CorpsOperation factory (corps_operation_helpers.ts is the
 *     ONLY factory; we call it).
 *   - A sensitive-history surface (Krivaja-95 / Stupcanica-95 / Gorazde T4 are
 *     out of scope per SENSITIVE_HISTORY_DESIGN_GATE.md §6).
 *
 * Design source: docs/plans/late-war-operation-opportunity-system-design.md
 * Architecture contract: docs/plans/2026-05-01-force-quality-operation-architecture-contract.md
 *
 * ═══════════════════════════════════════════════════════════════
 * OWNERSHIP: Canonical owner of operation-opportunity proposal lifecycle.
 * DOMAIN:    Authorization shell on top of CorpsOperation execution.
 * ═══════════════════════════════════════════════════════════════
 *
 * READS:     GameState (catalog predicates may read any field; evaluator
 *            itself reads only state.meta + state.military.operation_opportunities).
 * WRITES:    state.military.operation_opportunities (proposal queue),
 *            state.military.operation_opportunity_resolutions (decision log),
 *            state.military.corps_command[primary_corps].active_operations
 *            (only via buildCorpsOperation, on approval).
 * MUST NOT:  Touch combat math, attack share, or any combat multiplier.
 *            Write directly to map / political control. Build CorpsOperation
 *            objects bypassing the factory. Apply effects without going
 *            through the existing sector_offensive lifecycle.
 *
 * UPSTREAM:  war_phases.ts (`evaluate-operation-opportunities` step).
 * DOWNSTREAM: corps_operation_helpers.ts (`buildCorpsOperation`),
 *            sector_offensive.ts (lifecycle takes over after approval).
 *
 * TRUTH INVARIANTS:
 * - Pure evaluator: no Math.random, no Date.now, no localeCompare.
 * - Sorted iteration via strictCompare for catalog and proposal queues.
 * - Proposal IDs deterministic: "OPP_<turn>_<opportunity_id>".
 * - Approval ALWAYS routes through `buildCorpsOperation`.
 * - Sensitive-history T4 opportunities (Krivaja-95, Stupcanica-95, Gorazde)
 *   are NOT in this catalog and will require explicit historian +
 *   game-designer + war-or-game sign-off before being added.
 * ═══════════════════════════════════════════════════════════════
 */

import type {
    CorpsOperation,
    FactionId,
    FormationId,
    GameState,
    OperationAxis,
    PendingProposalReview,
} from '../../state/game_state.js';
import { isEligibleOperationFormation, MIN_ATTACK_PERSONNEL } from '../../state/formation_constants.js';
import { strictCompare } from '../../state/validateGameState.js';
import { getPoliticalControllerOSID } from '../../state/settlement_control.js';
import { isOperationObjectiveHostile } from './operation_objective_hostility.js';
import {
    canEliteLoanReachCorpsTerritory,
    deployEliteLoan,
    isEliteAvailableForLoan,
} from './army_reserve_system.js';
import { isSectorAssignmentExemptCorpsId } from './corps_front_sectors_constants.js';
import { buildCorpsOperation, findBrigadeLiveOperationAnywhere } from './corps_operation_helpers.js';
import { catalogExecutionMultFields } from './catalog_execution_mult.js';
import { getFormationCorpsId } from './corps_sector_partition.js';
import { isMainStaffOpAvailabilityEnabled } from './mainstaff_op_availability_gate.js';
import { assignOperationCommander } from './officer_system.js';
import {
    isEliteAuthoredForHistoricalOperation,
    isEliteReservedForHistoricalOperation,
} from './historical_elite_reservations.js';
import { isReasonCodeTopicEnabled, whenReasonCodeTopic } from './reason_code_debug.js';
import { isHeldByAnyAxisRow, isSelectedOnEarlierAxis } from './exclusive_axis_rosters.js';
import { resolveOperationFormation } from './operation_formation_resolver.js';
import type { Osid } from './osid_adjacency.js';
import {
    computeCorpsOperationReadiness,
    type CorpsOperationReadinessTraits,
} from './corps_operation_readiness.js';
import type { OperationAAR } from './operation_aar.js';
import { FIFTH_CORPS_OPPORTUNITIES } from './operation_opportunity_catalog_5th_corps.js';
import { CENTRAL_BOSNIA_VLASIC_OPPORTUNITIES } from './operation_opportunity_catalog_central_bosnia.js';
import { FEDERATION_WESTERN_BOSNIA_OPPORTUNITIES } from './operation_opportunity_catalog_federation_western_bosnia.js';
import { DAYTON_CONTINUATION_OPPORTUNITIES } from './operation_opportunity_catalog_dayton_continuation.js';
import { enterOperationRecovery } from './tactical_group_lifecycle.js';
import { effectiveOperationMinimum } from './operation_minimum_policy.js';
import {
    isAxisStagingOrApproachCell,
    isSoleDefenderOfFrontCell,
    isStrongestStayingCorpsFormation,
} from './sole_defender_gate.js';
import { isFactionBoundByOct1995Ceasefire } from './oct1995_ceasefire.js';
import { resolveBySilence } from '../player_override.js';
import { LEAD_AXIS_SUPPORT_ON_COSTLY, TRAILING_AXIS_MOVE_IN } from './bot_constants.js';

// ═══════════════════════════════════════════════════════════════════════════
// Public types
// ═══════════════════════════════════════════════════════════════════════════

/** Whether a prerequisite axis is required, optional, or not applicable. */
export type PrereqMode = 'required' | 'optional' | 'n_a';

/** The nine prerequisite axes per the design doc §4. */
export type PrereqAxis =
    | 'date_window'
    | 'political_authorization'
    | 'corps_readiness'
    | 'logistics'
    | 'staging_access'
    | 'weather_season'
    | 'commander_confidence'
    | 'enemy_weakness'
    | 'alliance_context'
    /**
     * LANE E: institutional force-quality signal beyond gross `corps_readiness`.
     * Designed for use as an OPTIONAL alternative to `logistics` so a single
     * saturating substrate signal cannot lock an entire opportunity family
     * away (LANE D railroad-by-omission finding). Predicate body should read
     * specific traits from `computeCorpsOperationReadiness` (e.g.
     * `staging_reliability`, `failure_recovery`, `axis_coordination`) — NOT
     * `operation_readiness`, which `corps_readiness` already gates on.
     */
    | 'force_quality';

/**
 * Tier mapping inherits from the late-war research catalog:
 *   T1 = first-class operation opportunity (offensive)
 *   T3 = defensive crisis subtype (counterattack/relief authorization)
 *   T4 = sensitive-history operation (territorial only; locked in §9)
 *
 * T4 is reserved for future authoring under the Sensitive History Design
 * Gate. The MVP content (5th Corps / Sana 95) is T1.
 */
export type OpportunityTier = 'T1' | 'T3' | 'T4';

/** Result of a single axis evaluation against current state. */
export interface AxisEvaluation {
    readonly axis: PrereqAxis;
    readonly mode: PrereqMode;
    /** True iff the axis is satisfied. */
    readonly green: boolean;
    /** Player-safe reason text (no raw OSIDs). */
    readonly reason: string;
}

/** Player-safe display surface for a single objective on the dossier. */
export interface OpportunityObjective {
    readonly osid: string;
    readonly label: string;
    readonly risk?: 'low' | 'medium' | 'high';
}

/**
 * One axis of attack within an opportunity. Mirrors `TriggeredAxisDef` shape
 * but lives here so the catalog has no cross-import to triggered_operations.ts.
 */
export interface OpportunityAxisDef {
    readonly axis_id: string;
    readonly name: string;
    /** Which corps provides the brigades for this axis. */
    readonly corps: string;
    /** Pre-authored brigade pool (catalog-time defaults; evaluator may filter). */
    readonly brigades: readonly FormationId[];
    /** OSID objectives in priority order. */
    readonly objectives: readonly string[];
    /** Optional per-axis staging override (otherwise the opportunity-level staging is used). */
    readonly staging_osid?: string;
    /** Preserve this authored axis sequence during planning and approach selection. */
    readonly preserve_objective_sequence?: boolean;
    /** TRAILING-AXIS-MOVE-IN data opt-in; copied to the live axis only while the flag is on. */
    readonly move_in_on_shared_capture?: boolean;
    /** LEAD-AXIS-SUPPORT-ON-COSTLY data opt-in; copied to the live axis only while the flag is on. */
    readonly support_moves_on_costly?: boolean;
    /**
     * Opt-in phase gate (default absent => today's behavior). While the operation's MAIN axis
     * (`main_axis_id`) has not produced this operation's owned, still-held captures of every
     * `requires_operation_captures` OSID, this axis may lawfully approach/hold but may not capture
     * any of its authored objectives; it then activates exactly once, or stalls if the main axis
     * ends terminal without them. See `operation_phase_gate.ts`.
     */
    readonly phase_gate?: {
        readonly main_axis_id: string;
        readonly requires_operation_captures: readonly string[];
        /** Brigade stays on `source_axis_id` until this gate activates, then transfers here. */
        readonly handoff?: {
            readonly brigade_id: FormationId;
            readonly source_axis_id: string;
        };
    };
}

/**
 * A named alternative variant the player can pick under "Redirect".
 * Catalog-only; the player UI maps this to a sub-decision.
 */
export interface OpportunityVariant {
    readonly variant_id: string;
    readonly name: string;
    /** The axes this variant uses (subset / alternative axis configuration). */
    readonly axes: readonly OpportunityAxisDef[];
    /** Optional staging override for the variant. */
    readonly staging_osid?: string;
}

/** Persisted map footprint for one opportunity proposal. UI resolves labels on read. */
export interface OperationOpportunityFootprintSnapshot {
    readonly objectives: readonly string[];
    readonly staging_osids: readonly string[];
}

/** Persisted player-selectable redirect variant surface for one proposal. */
export interface OperationOpportunityRedirectVariantSnapshot extends OperationOpportunityFootprintSnapshot {
    readonly variant_id: string;
    readonly name: string;
}

/**
 * Catalog-level opportunity definition. Authored in family docs and loaded into
 * `OPERATION_OPPORTUNITY_CATALOG`. Predicates are pure functions of GameState.
 */
export interface OperationOpportunityDef {
    /** Stable identifier. Lowercase snake_case. e.g. "sana_95". */
    readonly opportunity_id: string;
    /** Player-safe display name. e.g. "Operation Sana". */
    readonly name: string;
    readonly tier: OpportunityTier;
    readonly faction: FactionId;
    /** Primary corps that owns the operation. */
    readonly primary_corps: string;
    /** Default axes. Variants may override. */
    readonly axes: readonly OpportunityAxisDef[];
    /** Default staging OSID. Per-axis or per-variant overrides take precedence. */
    readonly staging_osid: string;
    /** Planning duration once approved. */
    readonly planning_duration: number;
    /** Optional authored delivery mode for an operation-owned preparation probe. */
    readonly preparation_probe_delivery?: CorpsOperation['preparation_probe_delivery'];
    /** Optional minimum-attack-outcome override on the resulting CorpsOperation. */
    readonly min_attack_outcome?: CorpsOperation['min_attack_outcome'];
    /** A decisive same-axis breach may advance one admitted supporting brigade. */
    readonly coordinated_advance?: CorpsOperation['coordinated_advance'];
    /**
     * Optional authored execution attack-power multiplier, as on a pre-planned definition
     * (clamped 0.5-3 by `buildCorpsOperation`). Read only while CATALOG-EXECUTION-MULT is ON
     * (`catalog_execution_mult.ts`, default OFF); ignored otherwise.
     */
    readonly execution_attack_power_mult?: number;
    /**
     * Optional opt-in, as on a pre-planned definition (§258): the launch-readiness forecast
     * scales its predicted power ratio by the live operation's execution multiplier
     * (`getForecastAttackMult`). Read only while CATALOG-EXECUTION-MULT is ON (§640).
     */
    readonly forecast_uses_execution_mult?: boolean;
    /** Family identifier — multiple opportunities may share a family (e.g. "5th_corps"). */
    readonly family: string;
    /** BB / ICTY / primary citation strings. */
    readonly citations: readonly string[];
    /** Catalog historical-reference outcome — for divergence reporting only. */
    readonly historical_exit_class:
        | 'did_not_launch'
        | 'decisive_success'
        | 'partial_success'
        | 'failed'
        | 'aborted';
    /**
     * Per-axis prerequisite mode mapping. Every axis must be listed (or `n_a`)
     * so reviewers can see how the family interpreted the generic vocabulary.
     */
    readonly prerequisites: Readonly<Record<PrereqAxis, PrereqMode>> & {
        /** How many `optional` axes must be green to consider the opportunity eligible. */
        readonly min_optional_axes: number;
    };
    /** Per-axis predicate. Returns the green flag + a player-safe reason. */
    readonly evaluators: Readonly<Record<PrereqAxis, AxisPredicate>>;
    /** Optional named alternative variants for the "Redirect" decision. */
    readonly variants?: readonly OpportunityVariant[];
    /**
     * Default staff recommendation when all required axes are green. The bot
     * default decision routes from this; player can override.
     */
    readonly staff_recommendation: 'approve' | 'delay' | 'under_resource' | 'decline';
    /**
     * CANONICAL: per late-war design §10, APWB / SVK ride as RS-aligned auxiliaries;
     * APWB-controlled OSIDs may be RBiH-painted in jan1993 baseline yet still
     * represent enemy targets. This override exempts them from the friendly-controller
     * filter at the buildCorpsOperation seam.
     *
     * SCOPE-RESTRICTED: only honored when `tier === 'T1'` AND `family === 'fifth_corps'`.
     * Outside that scope the override is ignored to prevent cross-family contamination.
     *
     * Default `undefined` — Sana 95 and any other entry not setting this is unaffected.
     */
    readonly targets_friendly_overrides?: readonly string[];
    /**
     * ANCHOR-GARRISON (Fable consult 21; rulings §161): the operation's own pocket-survival cells,
     * the same set its launch predicate requires held. The roster draw leaves each of them its
     * strongest line brigade (soft: deferred, re-admitted only to reach the floor). Filled from the
     * predicate's own constant; `undefined` (every other definition) draws exactly as before.
     */
    readonly pocket_survival_osids?: readonly string[];
    /**
     * Explicit handover from a live operation on the same corps (owner, 2026-11-07, Dayton
     * continuation): roster brigades committed to `operation_name` on `corps_id` are
     * admitted and stripped from it, as probe participants are; the predecessor enters
     * recovery ('manual_termination') only if left with no brigades.
     *
     * SCOPE-RESTRICTED: honoured only when `tier === 'T1'` AND
     * `family === 'dayton_continuation'`; ignored elsewhere.
     */
    readonly supersedes_live_operation?: { readonly corps_id: string; readonly operation_name: string };
}

/** Pure predicate: returns whether an axis is green + a player-safe reason. */
export type AxisPredicate = (
    state: GameState,
    turn: number,
    def: OperationOpportunityDef,
) => { green: boolean; reason: string };

/** Lifecycle status of a live opportunity proposal. */
export type OpportunityStatus =
    | 'eligible_pending_review'
    | 'delayed'
    | 'approved'
    | 'declined'
    | 'expired'
    | 'redirected'
    | 'under_resourced_approved';

/** Decision the player or bot can register against a proposal. */
export type OpportunityDecision =
    | 'approve'
    | 'delay'
    | 'redirect'
    | 'under_resource'
    | 'decline';

const OPPORTUNITY_DECISION_SET: ReadonlySet<string> = new Set([
    'approve',
    'delay',
    'redirect',
    'under_resource',
    'decline',
]);

/** Live state of one opportunity instance in the proposal queue. */
export interface OperationOpportunityState {
    readonly opportunity_id: string;
    /** Deterministic: "OPP_<eligibility_turn>_<opportunity_id>". */
    readonly proposal_id: string;
    readonly eligibility_turn: number;
    /** Hard expiry — derived from `prerequisites.date_window.turn_max` if any. */
    readonly expires_turn: number;
    status: OpportunityStatus;
    /** Faction that decides — usually the opportunity's own faction. */
    readonly approver_faction: FactionId;
    response_turn?: number;
    redirect_variant_id?: string;
    /** Set once approval has spawned the CorpsOperation. */
    executed_op_id?: string;
    /** Last full axis evaluation (re-snapshotted each turn the proposal sits in queue). */
    last_axis_evaluation: AxisEvaluation[];
    /** Latest authored objective/staging footprint snapshot for UI map highlighting. */
    last_footprint?: OperationOpportunityFootprintSnapshot;
    /** Latest authored redirect choices, if this opportunity has safe variants. */
    redirect_variants?: OperationOpportunityRedirectVariantSnapshot[];
    /**
     * Re-evaluation turn when in `delayed` status. Bot uses this to decide
     * whether to re-surface; cleared on response.
     */
    reevaluate_at_turn?: number;
    /** Latest player-safe force-quality trait snapshot for the primary corps. */
    last_force_quality_traits?: CorpsOperationReadinessTraits;
}

/**
 * LANE E observability: per-turn diagnostic emitted by the evaluator when an
 * opportunity is in its date_window but fails the eligibility check. Bounded
 * by len(catalog × in-window-turns); excludes out-of-season entries to avoid
 * log noise. Read by `tools/diagnostics/opportunity_health_audit.cjs` and any
 * future LANE-D-class stress audit.
 *
 * Owner: `evaluateOperationOpportunities` skip path. Pure observability —
 * does NOT affect eligibility, decision, op spawning, or AAR linkage.
 */
export interface OperationOpportunityIneligibilityDiagnostic {
    readonly turn: number;
    readonly opportunity_id: string;
    /** Required axes that were red. Empty if eligibility failed only on optional count. */
    readonly failed_required_axes: ReadonlyArray<{ readonly axis: PrereqAxis; readonly reason: string }>;
    /** Optional axes that were red. Useful for "what would have helped" diagnosis. */
    readonly failed_optional_axes: ReadonlyArray<{ readonly axis: PrereqAxis; readonly reason: string }>;
    /** How many optional axes were green. */
    readonly optional_green_count: number;
    /** Catalog-defined min_optional_axes threshold. */
    readonly min_optional_axes: number;
}

export type OperationOpportunityTraceEvent =
    | 'blocked'
    | 'eligible'
    | 'expired'
    | 'declined'
    | 'delayed'
    | 'redirected'
    | 'under_resourced_approved'
    | 'approved'
    | 'spawn_failed'
    | 't3_authorized_no_offensive';

/**
 * Compact opportunity lifecycle trace. Observability only: records enough to
 * separate in-window blocked, surfaced, accepted, and spawn-failed outcomes
 * before any late-war operation tuning.
 */
export interface OperationOpportunityTraceRow {
    readonly turn: number;
    readonly opportunity_id: string;
    readonly event: OperationOpportunityTraceEvent;
    readonly proposal_id?: string;
    readonly failed_required_axes?: ReadonlyArray<{ readonly axis: PrereqAxis; readonly reason: string }>;
    readonly failed_optional_axes?: ReadonlyArray<{ readonly axis: PrereqAxis; readonly reason: string }>;
    readonly optional_green_count?: number;
    readonly min_optional_axes?: number;
    readonly executed_op_name?: string;
    readonly redirect_variant_id?: string;
    /** Env-gated (`objective_filter`); absent from default-run serialization. */
    readonly objective_filter_rejections?: readonly OperationObjectiveFilterRejection[];
    /** Env-gated (`opportunity_roster`); includes admissions as its positive control. */
    readonly participant_evaluations?: readonly OperationParticipantEvaluation[];
}

export interface OperationObjectiveFilterRejection {
    readonly axis_id: string;
    readonly objective_osid: string;
    readonly controller: FactionId;
    readonly acting_faction: FactionId;
    readonly reason: 'friendly_controlled_without_override';
}

export type OperationParticipantEvaluationReason =
    | 'eligible_same_corps'
    | 'eligible_oob_alias_same_corps'
    | 'eligible_roster_attachment'
    | 'eligible_oob_alias_roster_attachment'
    | 'eligible_probe_preemption'
    /** Handed over from the live operation the opportunity explicitly supersedes (supersedes_live_operation). */
    | 'eligible_supersession'
    | 'missing_formation'
    | 'ambiguous_oob_reference'
    | 'corps_mismatch_gate_disabled'
    | 'corps_mismatch_not_sector_exempt'
    | 'missing_elite_loan_state'
    | 'elite_permanently_degraded'
    | 'elite_in_cooldown'
    | 'elite_committed_to_host_corps'
    | 'elite_loaned_to_other_corps'
    | 'committed_to_live_operation'
    | 'unreachable_to_host_corps'
    | 'ineligible_operation_formation'
    | 'below_min_attack_personnel'
    | 'disrupted'
    | 'in_transit'
    /** SOLE-DEFENDER-STRIP: the last own brigade on an enemy-adjacent own cell off the axis line. */
    | 'sole_defender_of_front_cell'
    /** ANCHOR-GARRISON: the strongest brigade of its corps on one of the operation's own survival cells. */
    | 'anchor_garrison_of_survival_cell'
    /** SOLE-DEFENDER-STRIP soft gate: re-admitted because the axis or operation floor needs it. */
    | 'eligible_sole_defender_floor'
    /** EXCLUSIVE-AXIS-ROSTERS (opt-in flag E, §298): an earlier axis of this spawn already holds it. */
    | 'selected_on_earlier_axis';

export interface OperationParticipantEvaluation {
    readonly axis_id: string;
    /** Catalog-authored reference. */
    readonly formation_id: FormationId;
    /** Live formation key after exact/OOB-tag resolution; null when unresolved. */
    readonly resolved_formation_id?: FormationId | null;
    readonly decision: 'admitted' | 'rejected';
    readonly reason: OperationParticipantEvaluationReason;
    readonly host_corps_id: string;
    readonly formation_corps_id: string | null;
    readonly kind: string | null;
    readonly status: string | null;
    readonly personnel: number | null;
    readonly disrupted_turns: number | null;
    readonly movement_status: string | null;
}

export interface OpportunityAdmissionPreflight {
    readonly admitted: boolean;
    readonly selected_participants: number;
    readonly required_participants: number;
    readonly reason: string | null;
}

/** Non-persistent result for callers that must distinguish an applied decision
 * from a pending proposal returned for legacy compatibility. */
export interface OpportunityDecisionOutcome {
    readonly proposal: OperationOpportunityState | null;
    readonly decision_applied: boolean;
    readonly reason: string | null;
}

function sortObjectiveFilterRejections(
    rows: readonly OperationObjectiveFilterRejection[],
): OperationObjectiveFilterRejection[] {
    return [...rows].sort((a, b) => {
        const axisCmp = strictCompare(a.axis_id, b.axis_id);
        return axisCmp !== 0 ? axisCmp : strictCompare(a.objective_osid, b.objective_osid);
    });
}

function sortParticipantEvaluations(
    rows: readonly OperationParticipantEvaluation[],
): OperationParticipantEvaluation[] {
    return [...rows].sort((a, b) => {
        const axisCmp = strictCompare(a.axis_id, b.axis_id);
        return axisCmp !== 0 ? axisCmp : strictCompare(a.formation_id, b.formation_id);
    });
}

function opportunityTraceEventRank(event: OperationOpportunityTraceEvent): number {
    switch (event) {
        case 'blocked': return 0;
        case 'eligible': return 1;
        case 'delayed': return 2;
        case 'declined': return 3;
        case 'expired': return 4;
        case 'redirected': return 5;
        case 'under_resourced_approved': return 6;
        case 't3_authorized_no_offensive': return 7;
        case 'spawn_failed': return 8;
        case 'approved': return 9;
    }
}

/** Resolution log entry written when a proposal exits the queue. */
export interface OperationOpportunityResolution {
    readonly proposal_id: string;
    readonly opportunity_id: string;
    readonly response: OpportunityDecision | 'expire';
    readonly response_turn: number;
    /** Linked CorpsOperation name if approval spawned one. */
    executed_op_name?: string;
    /** Filled when the spawned op completes — set by AAR closer (Phase 4 wiring). */
    executed_op_aar_id?: string;
    /**
     * Filled at AAR close — see design doc §7 exit classes.
     *
     * CANONICAL: `'t3_authorized_no_offensive'` is the T3 sentinel. T3 = defensive-crisis
     * subtype (per design doc §10): approve = "commit reserves to defend, accept the strain."
     * Resolution flows through the existing reactive defense / sector morale chain.
     * NO offensive CorpsOperation is built, so there is no AAR to link — the resolution
     * carries this sentinel instead. UI/records consumers must handle it explicitly.
     */
    exit_class?:
        | 'did_not_launch'
        | 'decisive_success'
        | 'partial_success'
        | 'failed'
        | 'aborted'
        | 't3_authorized_no_offensive';
}

// ═══════════════════════════════════════════════════════════════════════════
type OpportunityExitClass = NonNullable<OperationOpportunityResolution['exit_class']>;

export function exitClassFromOperationAAR(aar: OperationAAR): OpportunityExitClass {
    if (aar.outcome === 'success') return 'decisive_success';
    if (aar.outcome === 'partial') return 'partial_success';
    if (aar.outcome === 'orphaned') return 'aborted';
    if (aar.total_attacks === 0) return 'did_not_launch';
    return 'failed';
}

/**
 * Close the opportunity observability loop after sector_offensive finalizes a
 * normal OperationAAR. Matching is intentionally narrow: same operation name,
 * same response/start turn, and an unresolved AAR link.
 */
export function linkOpportunityResolutionToAAR(
    state: GameState,
    aar: OperationAAR,
): boolean {
    const resolutions = state.military.operation_opportunity_resolutions;
    if (!resolutions || resolutions.length === 0) return false;

    const matches = resolutions
        .map((resolution, index) => ({ resolution, index }))
        .filter(({ resolution }) =>
            resolution.executed_op_aar_id === undefined
            && resolution.executed_op_name === aar.operation_name
            && resolution.response_turn === aar.started_turn)
        .sort((a, b) => {
            const turnDelta = a.resolution.response_turn - b.resolution.response_turn;
            if (turnDelta !== 0) return turnDelta;
            const proposalDelta = strictCompare(a.resolution.proposal_id, b.resolution.proposal_id);
            if (proposalDelta !== 0) return proposalDelta;
            return a.index - b.index;
        });
    const target = matches[0]?.resolution;
    if (!target) return false;

    target.executed_op_aar_id = aar.operation_id;
    target.exit_class = exitClassFromOperationAAR(aar);
    return true;
}

// Catalog
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Canonical opportunity catalog. Phase 3 adds the 5th Corps / Sana 95 family.
 * Sensitive-history T4 entries (Krivaja-95, Stupcanica-95, Gorazde) require
 * historian + game-designer + war-or-game sign-off before appearing here.
 *
 * The catalog is composed from family-scoped sub-catalogs so each family doc
 * has a single source file. Ordering is irrelevant — the evaluator sorts by
 * opportunity_id deterministically.
 */
export const OPERATION_OPPORTUNITY_CATALOG: readonly OperationOpportunityDef[] = [
    ...FIFTH_CORPS_OPPORTUNITIES,
    ...CENTRAL_BOSNIA_VLASIC_OPPORTUNITIES,
    ...FEDERATION_WESTERN_BOSNIA_OPPORTUNITIES,
    // Owner, 2026-11-07: only while a refused Dayton is not yet imposed (gated in date_window).
    ...DAYTON_CONTINUATION_OPPORTUNITIES,
];

/** (primary corps, name) keys of catalog definitions that set `forecast_uses_execution_mult`. Built on first use. */
let catalogForecastExecutionMultKeys: ReadonlySet<string> | null = null;

/**
 * CATALOG-EXECUTION-MULT (§640): true when the live operation is a catalog operation (not
 * pre-planned) whose definition opts its readiness forecast into its execution multiplier.
 * Catalog lookup only; nothing is read from or written to state. The caller checks the flag.
 */
export function isCatalogForecastExecutionMultOperation(
    corpsId: string,
    operation: Pick<CorpsOperation, 'name' | 'is_pre_planned'>,
): boolean {
    if (operation.is_pre_planned === true) return false;
    if (catalogForecastExecutionMultKeys === null) {
        catalogForecastExecutionMultKeys = new Set(
            OPERATION_OPPORTUNITY_CATALOG
                .filter((def) => def.forecast_uses_execution_mult === true)
                .map((def) => `${def.primary_corps}\u0000${def.name}`),
        );
    }
    return catalogForecastExecutionMultKeys.has(`${corpsId}\u0000${operation.name}`);
}

// ═══════════════════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════════════════

const AXES_IN_DETERMINISTIC_ORDER: readonly PrereqAxis[] = [
    'date_window',
    'political_authorization',
    'corps_readiness',
    'logistics',
    'staging_access',
    'weather_season',
    'commander_confidence',
    'enemy_weakness',
    'alliance_context',
    'force_quality',
];

/**
 * Default expiry-turn extractor — reads `evaluators.date_window` if present
 * via a probe and falls back to a wide horizon otherwise. The catalog can
 * always store the actual window inside the evaluator closure.
 *
 * For the substrate we accept a separate explicit field via the catalog
 * (Phase 3 sets it). The default fallback is current_turn + 24 (≈6 months).
 */
function defaultExpiryTurn(currentTurn: number): number {
    return currentTurn + 24;
}

/** Build the deterministic proposal id for one opportunity at one turn. */
export function buildProposalId(opportunityId: string, eligibilityTurn: number): string {
    return `OPP_${eligibilityTurn}_${opportunityId}`;
}

/**
 * Evaluate every axis predicate. Pure read of state. Returns the axis records
 * in canonical (deterministic) order.
 */
export function evaluateAxes(
    state: GameState,
    turn: number,
    def: OperationOpportunityDef,
): AxisEvaluation[] {
    const results: AxisEvaluation[] = [];
    for (const axis of AXES_IN_DETERMINISTIC_ORDER) {
        const mode = def.prerequisites[axis];
        if (mode === 'n_a') {
            results.push({ axis, mode, green: true, reason: 'not applicable' });
            continue;
        }
        const predicate = def.evaluators[axis];
        if (!predicate) {
            // Catalog gap — treat as red so we do not silently surface broken opportunities.
            results.push({
                axis,
                mode,
                green: false,
                reason: 'no predicate authored',
            });
            continue;
        }
        const result = predicate(state, turn, def);
        results.push({ axis, mode, green: result.green, reason: result.reason });
    }
    return results;
}

/**
 * Determine whether an opportunity is eligible given its axis evaluation.
 * Required axes must all be green; optional axes must meet the
 * `min_optional_axes` threshold; n_a axes are ignored.
 */
export function isOpportunityEligible(
    def: OperationOpportunityDef,
    axes: readonly AxisEvaluation[],
): boolean {
    let optionalGreen = 0;
    for (const a of axes) {
        if (a.mode === 'required' && !a.green) return false;
        if (a.mode === 'optional' && a.green) optionalGreen++;
    }
    return optionalGreen >= def.prerequisites.min_optional_axes;
}

function pushUniqueOsid(out: string[], osid: string | undefined): void {
    if (!osid || out.includes(osid)) return;
    out.push(osid);
}

export function buildOpportunityFootprintSnapshot(
    axes: readonly OpportunityAxisDef[],
    stagingOsid: string | undefined,
): OperationOpportunityFootprintSnapshot {
    const objectives: string[] = [];
    const staging_osids: string[] = [];
    pushUniqueOsid(staging_osids, stagingOsid);
    for (const axis of axes) {
        for (const objective of axis.objectives) pushUniqueOsid(objectives, objective);
        pushUniqueOsid(staging_osids, axis.staging_osid);
    }
    return { objectives, staging_osids };
}

export function buildOpportunityRedirectVariantSnapshots(
    def: OperationOpportunityDef,
): OperationOpportunityRedirectVariantSnapshot[] {
    return (def.variants ?? []).map((variant) => {
        const footprint = buildOpportunityFootprintSnapshot(
            variant.axes,
            variant.staging_osid ?? def.staging_osid,
        );
        return {
            variant_id: variant.variant_id,
            name: variant.name,
            objectives: footprint.objectives,
            staging_osids: footprint.staging_osids,
        };
    });
}

// ═══════════════════════════════════════════════════════════════════════════
// Evaluator (pipeline step body)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Pure evaluator. Given the state and the catalog, produce the next state
 * for `state.military.operation_opportunities`:
 *
 *   - Existing proposals: refresh `last_axis_evaluation`. Move to `expired`
 *     once `turn > expires_turn`. Move out of `delayed` once
 *     `reevaluate_at_turn <= turn`. Resolved/terminal statuses are preserved.
 *   - New proposals: any catalog entry that is currently eligible AND has no
 *     live (non-terminal) proposal in the queue is enqueued at this turn.
 *
 * Determinism: catalog walked in stable id order; the returned proposal queue
 * is sorted by (eligibility_turn, opportunity_id, proposal_id).
 */
export function evaluateOperationOpportunities(
    state: GameState,
    turn: number,
    catalog: readonly OperationOpportunityDef[] = OPERATION_OPPORTUNITY_CATALOG,
): {
    proposals: OperationOpportunityState[];
    newResolutions: OperationOpportunityResolution[];
    /**
     * LANE E observability: in-window ineligibility records for this turn only.
     * The pipeline wrapper appends these to `state.military.operation_opportunity_diagnostics`.
     * Empty when every catalog entry was either eligible, out of date_window,
     * or already enqueued under the one-shot guard.
     */
    newDiagnostics: OperationOpportunityIneligibilityDiagnostic[];
    newTraces: OperationOpportunityTraceRow[];
} {
    // Defensive shallow clone of each proposal record so this evaluator is a
    // pure function of the snapshot at call time. The pipeline-step wrapper
    // (`runOpportunityEvaluationStep`) re-assigns the result back to state.
    const working: OperationOpportunityState[] = (state.military.operation_opportunities ?? [])
        .map(p => ({
            ...p,
            last_axis_evaluation: [...p.last_axis_evaluation],
            last_force_quality_traits: p.last_force_quality_traits
                ? { ...p.last_force_quality_traits }
                : undefined,
            last_footprint: p.last_footprint
                ? {
                    objectives: [...p.last_footprint.objectives],
                    staging_osids: [...p.last_footprint.staging_osids],
                }
                : undefined,
            redirect_variants: p.redirect_variants
                ? p.redirect_variants.map(v => ({
                    variant_id: v.variant_id,
                    name: v.name,
                    objectives: [...v.objectives],
                    staging_osids: [...v.staging_osids],
                }))
                : undefined,
        }));

    // Track every opportunity_id that already has a proposal in the queue —
    // whether pending, delayed, OR terminal. Terminal-status opportunities
    // (approved, under_resourced_approved, redirected, declined, expired)
    // must NOT be re-enqueued: a one-shot historical operation that has
    // already been authorized, declined, or expired is consumed for the
    // remainder of the scenario. (Future packets may add re-eligibility
    // cooldowns per design doc §5; for the MVP one-shot is correct.)
    //
    // The `live` map (only pending/delayed) is the subset that can transition
    // back to eligible via reevaluate_at_turn or be marked expired.
    const seenOpportunityIds = new Set<string>();
    const liveByOpportunityId = new Map<string, OperationOpportunityState>();
    for (const p of working) {
        seenOpportunityIds.add(p.opportunity_id);
        if (p.status === 'eligible_pending_review' || p.status === 'delayed') {
            liveByOpportunityId.set(p.opportunity_id, p);
        }
    }

    const newResolutions: OperationOpportunityResolution[] = [];
    const newDiagnostics: OperationOpportunityIneligibilityDiagnostic[] = [];
    const newTraces: OperationOpportunityTraceRow[] = [];

    const sortedCatalog = [...catalog].sort((a, b) =>
        strictCompare(a.opportunity_id, b.opportunity_id));

    for (const def of sortedCatalog) {
        const live = liveByOpportunityId.get(def.opportunity_id);
        const axes = evaluateAxes(state, turn, def);
        const eligible = isOpportunityEligible(def, axes);
        const footprint = buildOpportunityFootprintSnapshot(def.axes, def.staging_osid);
        const redirectVariants = buildOpportunityRedirectVariantSnapshots(def);
        let forceQualityTraits: CorpsOperationReadinessTraits | undefined;
        const getForceQualityTraits = (): CorpsOperationReadinessTraits => {
            forceQualityTraits ??= computeCorpsOperationReadiness(state, def.primary_corps);
            return forceQualityTraits;
        };

        if (live) {
            live.last_axis_evaluation = axes;
            live.last_force_quality_traits = getForceQualityTraits();
            live.last_footprint = footprint;
            live.redirect_variants = redirectVariants;

            if (live.status === 'delayed'
                && live.reevaluate_at_turn !== undefined
                && turn >= live.reevaluate_at_turn
                && eligible) {
                live.status = 'eligible_pending_review';
                live.reevaluate_at_turn = undefined;
            }

            if (turn > live.expires_turn
                && (live.status === 'eligible_pending_review' || live.status === 'delayed')) {
                live.status = 'expired';
                newResolutions.push({
                    proposal_id: live.proposal_id,
                    opportunity_id: live.opportunity_id,
                    response: 'expire',
                    response_turn: turn,
                });
                newTraces.push({
                    turn,
                    opportunity_id: live.opportunity_id,
                    event: 'expired',
                    proposal_id: live.proposal_id,
                });
            }
            continue;
        }

        if (!eligible) {
            // LANE E observability: emit a diagnostic only when the entry is in
            // its date_window — otherwise this writes ~7 records/turn for entries
            // that are simply out of season. "In window" = date_window axis is
            // present and green (every catalog entry uses date_window: 'required'
            // today, but the policy is robust against future n_a / optional uses).
            // Also skip if the one-shot guard would have blocked this entry
            // anyway: a terminal-status proposal isn't an interesting "miss."
            if (!seenOpportunityIds.has(def.opportunity_id)) {
                const dateWindowAxis = axes.find(a => a.axis === 'date_window');
                const inWindow = dateWindowAxis === undefined || dateWindowAxis.green;
                if (inWindow) {
                    const failedRequired: Array<{ axis: PrereqAxis; reason: string }> = [];
                    const failedOptional: Array<{ axis: PrereqAxis; reason: string }> = [];
                    let optionalGreen = 0;
                    for (const a of axes) {
                        if (a.mode === 'required' && !a.green) {
                            failedRequired.push({ axis: a.axis, reason: a.reason });
                        } else if (a.mode === 'optional') {
                            if (a.green) optionalGreen++;
                            else failedOptional.push({ axis: a.axis, reason: a.reason });
                        }
                    }
                    const traceShape = {
                        turn,
                        opportunity_id: def.opportunity_id,
                        failed_required_axes: failedRequired,
                        failed_optional_axes: failedOptional,
                        optional_green_count: optionalGreen,
                        min_optional_axes: def.prerequisites.min_optional_axes,
                    };
                    newDiagnostics.push(traceShape);
                    newTraces.push({
                        ...traceShape,
                        event: 'blocked',
                    });
                }
            }
            continue;
        }

        // One-shot guard: if this opportunity_id has ever been enqueued
        // (pending OR terminal), do not re-enqueue. This prevents the
        // post-approval re-enqueue bug surfaced in 188w n1601 verification
        // where Sana was approved at t175, then re-proposed every turn
        // because the prior `live` filter only looked at pending/delayed.
        if (seenOpportunityIds.has(def.opportunity_id)) continue;
        // October 1995 general ceasefire (council fix 3): the staff does not raise a new
        // offensive for a bound faction. The entry is not enqueued, so it is not consumed.
        if (isFactionBoundByOct1995Ceasefire(state, def.faction)) continue;

        const proposalId = buildProposalId(def.opportunity_id, turn);
        const expiresTurn = defaultExpiryTurn(turn);
        const fresh: OperationOpportunityState = {
            opportunity_id: def.opportunity_id,
            proposal_id: proposalId,
            eligibility_turn: turn,
            expires_turn: expiresTurn,
            status: 'eligible_pending_review',
            approver_faction: def.faction,
            last_axis_evaluation: axes,
            last_force_quality_traits: getForceQualityTraits(),
            last_footprint: footprint,
            redirect_variants: redirectVariants,
        };
        working.push(fresh);
        seenOpportunityIds.add(def.opportunity_id);
        liveByOpportunityId.set(def.opportunity_id, fresh);
        let optionalGreen = 0;
        for (const a of axes) {
            if (a.mode === 'optional' && a.green) optionalGreen++;
        }
        newTraces.push({
            turn,
            opportunity_id: def.opportunity_id,
            event: 'eligible',
            proposal_id: proposalId,
            optional_green_count: optionalGreen,
            min_optional_axes: def.prerequisites.min_optional_axes,
        });
    }

    const sortedProposals = working.sort((a, b) => {
        if (a.eligibility_turn !== b.eligibility_turn) return a.eligibility_turn - b.eligibility_turn;
        const cmpId = strictCompare(a.opportunity_id, b.opportunity_id);
        if (cmpId !== 0) return cmpId;
        return strictCompare(a.proposal_id, b.proposal_id);
    });

    // LANE E observability: sort diagnostics deterministically by
    // (turn, opportunity_id) — the wrapper appends them to a per-turn
    // log on state.military.
    const sortedDiagnostics = newDiagnostics.sort((a, b) => {
        if (a.turn !== b.turn) return a.turn - b.turn;
        return strictCompare(a.opportunity_id, b.opportunity_id);
    });

    const sortedTraces = newTraces.sort((a, b) => {
        if (a.turn !== b.turn) return a.turn - b.turn;
        const cmpId = strictCompare(a.opportunity_id, b.opportunity_id);
        if (cmpId !== 0) return cmpId;
        return opportunityTraceEventRank(a.event) - opportunityTraceEventRank(b.event);
    });

    return { proposals: sortedProposals, newResolutions, newDiagnostics: sortedDiagnostics, newTraces: sortedTraces };
}

/**
 * War-pipeline step entry point. Mutates state.military in place per the
 * deterministic evaluator's output.
 */
export function runOpportunityEvaluationStep(
    state: GameState,
    turn: number,
    catalog: readonly OperationOpportunityDef[] = OPERATION_OPPORTUNITY_CATALOG,
): void {
    const { proposals, newResolutions, newDiagnostics, newTraces } = evaluateOperationOpportunities(state, turn, catalog);
    state.military.operation_opportunities = proposals;
    if (newResolutions.length > 0) {
        if (!state.military.operation_opportunity_resolutions) {
            state.military.operation_opportunity_resolutions = [];
        }
        state.military.operation_opportunity_resolutions.push(...newResolutions);
    }
    // LANE E observability: append per-turn ineligibility records for
    // in-window misses. Append-only; future audits / health-diagnostic tools
    // read this for "why didn't opportunity X surface in window Y."
    if (newDiagnostics.length > 0) {
        if (!state.military.operation_opportunity_diagnostics) {
            state.military.operation_opportunity_diagnostics = [];
        }
        state.military.operation_opportunity_diagnostics.push(...newDiagnostics);
    }
    appendOpportunityTraces(state, newTraces);
}

function appendOpportunityTraces(state: GameState, rows: readonly OperationOpportunityTraceRow[]): void {
    if (rows.length === 0) return;
    if (!state.military.operation_opportunity_traces) {
        state.military.operation_opportunity_traces = [];
    }
    state.military.operation_opportunity_traces.push(...rows);
    state.military.operation_opportunity_traces.sort((a, b) => {
        if (a.turn !== b.turn) return a.turn - b.turn;
        const cmpId = strictCompare(a.opportunity_id, b.opportunity_id);
        if (cmpId !== 0) return cmpId;
        const proposalA = a.proposal_id ?? '';
        const proposalB = b.proposal_id ?? '';
        const cmpProposal = strictCompare(proposalA, proposalB);
        if (cmpProposal !== 0) return cmpProposal;
        return opportunityTraceEventRank(a.event) - opportunityTraceEventRank(b.event);
    });
}

// ═══════════════════════════════════════════════════════════════════════════
// Decision applier (Phase 2 wires this from the IPC; Phase 1 ships the body)
// ═══════════════════════════════════════════════════════════════════════════

/** Optional knobs passed alongside a decision. */
export interface OpportunityDecisionOptions {
    readonly redirect_variant_id?: string;
    readonly delay_turns?: number;
    /** Reduces brigade roster on under-resource; "minimum" cuts to half (rounded down). */
    readonly commitment_profile?: 'minimum' | 'standard' | 'reinforced';
    /**
     * Friendly-OSID adjacency, used ONLY to check that a sector-exempt roster
     * member can actually walk to the host corps's territory before it is loaned
     * onto the operation. Omitted (tests, IPC) the reachability check is skipped,
     * matching `buildAxesFromDef`'s optional-adjacency contract.
     */
    readonly adjacency?: Map<Osid, Osid[]>;
}

function normalizeOpportunityDecision(value: unknown): OpportunityDecision | null {
    if (typeof value !== 'string') return null;
    return OPPORTUNITY_DECISION_SET.has(value) ? value as OpportunityDecision : null;
}

function normalizeOpportunityDecisionOptions(value: unknown): OpportunityDecisionOptions {
    const raw = value && typeof value === 'object'
        ? value as Record<string, unknown>
        : {};
    const out: {
        redirect_variant_id?: string;
        delay_turns?: number;
        commitment_profile?: 'minimum' | 'standard' | 'reinforced';
    } = {};
    if (typeof raw.redirect_variant_id === 'string' && raw.redirect_variant_id.length > 0) {
        out.redirect_variant_id = raw.redirect_variant_id;
    }
    if (typeof raw.delay_turns === 'number' && Number.isFinite(raw.delay_turns)) {
        out.delay_turns = raw.delay_turns;
    }
    if (
        raw.commitment_profile === 'minimum'
        || raw.commitment_profile === 'standard'
        || raw.commitment_profile === 'reinforced'
    ) {
        out.commitment_profile = raw.commitment_profile;
    }
    return out;
}

/**
 * Apply a player or bot decision to a pending proposal. Single owner path:
 * approval ALWAYS routes through `buildCorpsOperation` so the resulting op is
 * indistinguishable from any other in `sector_offensive.ts`.
 *
 * Returns a non-persistent outcome so callers can distinguish a decision that
 * was applied from an admission rejection that leaves the proposal pending.
 * `reason` carries the exact admission failure without writing it to state.
 */
export function applyOpportunityDecisionDetailed(
    state: GameState,
    turn: number,
    proposalId: string,
    decision: OpportunityDecision,
    catalog: readonly OperationOpportunityDef[] = OPERATION_OPPORTUNITY_CATALOG,
    options: OpportunityDecisionOptions = {},
): OpportunityDecisionOutcome {
    const proposals = state.military.operation_opportunities;
    if (!proposals) return { proposal: null, decision_applied: false, reason: null };
    const proposal = proposals.find(p => p.proposal_id === proposalId);
    if (!proposal) return { proposal: null, decision_applied: false, reason: null };
    if (proposal.status !== 'eligible_pending_review' && proposal.status !== 'delayed') {
        return { proposal: null, decision_applied: false, reason: null };
    }
    const def = catalog.find(d => d.opportunity_id === proposal.opportunity_id);
    if (!def) return { proposal: null, decision_applied: false, reason: null };

    if (turn > proposal.expires_turn) {
        return { proposal: null, decision_applied: false, reason: null };
    }

    const admissionRequest = (() => {
        if (decision === 'redirect') {
            const variantId = options.redirect_variant_id;
            const variant = variantId ? def.variants?.find(v => v.variant_id === variantId) : undefined;
            return variant ? { axes: variant.axes, commitment: 'standard' as const } : null;
        }
        if (decision === 'under_resource') {
            return { axes: def.axes, commitment: 'minimum' as const };
        }
        if (decision === 'approve' && def.tier !== 'T3') {
            return {
                axes: def.axes,
                commitment: options.commitment_profile ?? 'standard',
            };
        }
        return null;
    })();
    if (admissionRequest) {
        const preflight = preflightOpportunityAdmission(
            state,
            def,
            admissionRequest.axes,
            admissionRequest.commitment,
            turn,
            options.adjacency,
        );
        if (!preflight.admitted) {
            return { proposal, decision_applied: false, reason: preflight.reason };
        }
    }

    if (!state.military.operation_opportunity_resolutions) {
        state.military.operation_opportunity_resolutions = [];
    }

    switch (decision) {
        case 'delay': {
            const delayTurns = Math.max(1, options.delay_turns ?? 4);
            proposal.status = 'delayed';
            proposal.reevaluate_at_turn = Math.min(turn + delayTurns, proposal.expires_turn + 1);
            appendOpportunityTraces(state, [{
                turn,
                opportunity_id: proposal.opportunity_id,
                event: 'delayed',
                proposal_id: proposal.proposal_id,
            }]);
            return { proposal, decision_applied: true, reason: null };
        }
        case 'decline': {
            proposal.status = 'declined';
            proposal.response_turn = turn;
            state.military.operation_opportunity_resolutions.push({
                proposal_id: proposal.proposal_id,
                opportunity_id: proposal.opportunity_id,
                response: 'decline',
                response_turn: turn,
            });
            appendOpportunityTraces(state, [{
                turn,
                opportunity_id: proposal.opportunity_id,
                event: 'declined',
                proposal_id: proposal.proposal_id,
            }]);
            return { proposal, decision_applied: true, reason: null };
        }
        case 'redirect': {
            const variantId = options.redirect_variant_id;
            if (!variantId || !def.variants?.some(v => v.variant_id === variantId)) {
                // Unknown variant → no-op, leaves proposal pending so caller can retry.
                return { proposal: null, decision_applied: false, reason: null };
            }
            proposal.status = 'redirected';
            proposal.response_turn = turn;
            proposal.redirect_variant_id = variantId;
            // Spawning the redirected op is the same approval path with overridden axes.
            const variant = def.variants.find(v => v.variant_id === variantId)!;
            const objectiveFilterRejections = isReasonCodeTopicEnabled('objective_filter')
                ? [] as OperationObjectiveFilterRejection[]
                : undefined;
            const participantEvaluations = isReasonCodeTopicEnabled('opportunity_roster')
                ? [] as OperationParticipantEvaluation[]
                : undefined;
            const opName = spawnCorpsOperationFromOpportunity(
                state,
                turn,
                def,
                variant.axes,
                variant.staging_osid ?? def.staging_osid,
                'standard',
                options.adjacency,
                objectiveFilterRejections,
                participantEvaluations,
            );
            if (opName) proposal.executed_op_id = opName;
            state.military.operation_opportunity_resolutions.push({
                proposal_id: proposal.proposal_id,
                opportunity_id: proposal.opportunity_id,
                response: 'redirect',
                response_turn: turn,
                executed_op_name: opName ?? undefined,
            });
            appendOpportunityTraces(state, [{
                turn,
                opportunity_id: proposal.opportunity_id,
                event: opName ? 'redirected' : 'spawn_failed',
                proposal_id: proposal.proposal_id,
                executed_op_name: opName ?? undefined,
                redirect_variant_id: variantId,
                ...whenReasonCodeTopic('objective_filter', () => ({
                    objective_filter_rejections: sortObjectiveFilterRejections(objectiveFilterRejections ?? []),
                })),
                ...whenReasonCodeTopic('opportunity_roster', () => ({
                    participant_evaluations: sortParticipantEvaluations(participantEvaluations ?? []),
                })),
            }]);
            return { proposal, decision_applied: true, reason: null };
        }
        case 'under_resource': {
            proposal.status = 'under_resourced_approved';
            proposal.response_turn = turn;
            const objectiveFilterRejections = isReasonCodeTopicEnabled('objective_filter')
                ? [] as OperationObjectiveFilterRejection[]
                : undefined;
            const participantEvaluations = isReasonCodeTopicEnabled('opportunity_roster')
                ? [] as OperationParticipantEvaluation[]
                : undefined;
            const opName = spawnCorpsOperationFromOpportunity(
                state,
                turn,
                def,
                def.axes,
                def.staging_osid,
                'minimum',
                options.adjacency,
                objectiveFilterRejections,
                participantEvaluations,
            );
            if (opName) proposal.executed_op_id = opName;
            state.military.operation_opportunity_resolutions.push({
                proposal_id: proposal.proposal_id,
                opportunity_id: proposal.opportunity_id,
                response: 'under_resource',
                response_turn: turn,
                executed_op_name: opName ?? undefined,
            });
            appendOpportunityTraces(state, [{
                turn,
                opportunity_id: proposal.opportunity_id,
                event: opName ? 'under_resourced_approved' : 'spawn_failed',
                proposal_id: proposal.proposal_id,
                executed_op_name: opName ?? undefined,
                ...whenReasonCodeTopic('objective_filter', () => ({
                    objective_filter_rejections: sortObjectiveFilterRejections(objectiveFilterRejections ?? []),
                })),
                ...whenReasonCodeTopic('opportunity_roster', () => ({
                    participant_evaluations: sortParticipantEvaluations(participantEvaluations ?? []),
                })),
            }]);
            return { proposal, decision_applied: true, reason: null };
        }
        case 'approve': {
            proposal.status = 'approved';
            proposal.response_turn = turn;
            // CANONICAL: T3 = defensive-crisis subtype. Approve = "commit reserves to
            // defend, accept the strain." Resolution flows through existing reactive
            // defense / sector morale chain. NO offensive CorpsOperation, NO new
            // lifecycle, NO new combat math. Decline / delay / under_resource / redirect
            // for T3 are unchanged and behave identically to T1 — only `approve` short-
            // circuits.
            if (def.tier === 'T3') {
                state.military.operation_opportunity_resolutions.push({
                    proposal_id: proposal.proposal_id,
                    opportunity_id: proposal.opportunity_id,
                    response: 'approve',
                    response_turn: turn,
                    executed_op_name: undefined,
                    executed_op_aar_id: undefined,
                    exit_class: 't3_authorized_no_offensive',
                });
                appendOpportunityTraces(state, [{
                    turn,
                    opportunity_id: proposal.opportunity_id,
                    event: 't3_authorized_no_offensive',
                    proposal_id: proposal.proposal_id,
                }]);
                return { proposal, decision_applied: true, reason: null };
            }
            const objectiveFilterRejections = isReasonCodeTopicEnabled('objective_filter')
                ? [] as OperationObjectiveFilterRejection[]
                : undefined;
            const participantEvaluations = isReasonCodeTopicEnabled('opportunity_roster')
                ? [] as OperationParticipantEvaluation[]
                : undefined;
            const opName = spawnCorpsOperationFromOpportunity(
                state,
                turn,
                def,
                def.axes,
                def.staging_osid,
                options.commitment_profile ?? 'standard',
                options.adjacency,
                objectiveFilterRejections,
                participantEvaluations,
            );
            if (opName) proposal.executed_op_id = opName;
            state.military.operation_opportunity_resolutions.push({
                proposal_id: proposal.proposal_id,
                opportunity_id: proposal.opportunity_id,
                response: 'approve',
                response_turn: turn,
                executed_op_name: opName ?? undefined,
            });
            appendOpportunityTraces(state, [{
                turn,
                opportunity_id: proposal.opportunity_id,
                event: opName ? 'approved' : 'spawn_failed',
                proposal_id: proposal.proposal_id,
                executed_op_name: opName ?? undefined,
                ...whenReasonCodeTopic('objective_filter', () => ({
                    objective_filter_rejections: sortObjectiveFilterRejections(objectiveFilterRejections ?? []),
                })),
                ...whenReasonCodeTopic('opportunity_roster', () => ({
                    participant_evaluations: sortParticipantEvaluations(participantEvaluations ?? []),
                })),
            }]);
            return { proposal, decision_applied: true, reason: null };
        }
    }
}

/**
 * Legacy decision API. Pending admission rejection continues to return the
 * unchanged proposal; callers needing to distinguish that from an applied
 * decision use `applyOpportunityDecisionDetailed`.
 */
export function applyOpportunityDecision(
    state: GameState,
    turn: number,
    proposalId: string,
    decision: OpportunityDecision,
    catalog: readonly OperationOpportunityDef[] = OPERATION_OPPORTUNITY_CATALOG,
    options: OpportunityDecisionOptions = {},
): OperationOpportunityState | null {
    return applyOpportunityDecisionDetailed(state, turn, proposalId, decision, catalog, options).proposal;
}

/**
 * Pure admission check for an opportunity-spawned sector attack. The count is
 * based on unique live participants on axes that would actually be built,
 * including the authored handoff guards. No proposal, operation, probe, loan,
 * trace, or resolution state is written here.
 */
export function preflightOpportunityAdmission(
    state: GameState,
    def: OperationOpportunityDef,
    axesIn: readonly OpportunityAxisDef[] = def.axes,
    commitment: 'minimum' | 'standard' | 'reinforced' = 'standard',
    turn: number = state.meta.turn,
    adjacency?: Map<Osid, Osid[]>,
): OpportunityAdmissionPreflight {
    const required = effectiveOperationMinimum('sector_attack');
    if (!state.military.corps_command?.[def.primary_corps]) {
        return insufficientAdmission(0, required);
    }
    // October 1995 general ceasefire (council fix 3): refuse admission. A refusal leaves the
    // proposal pending, so an approval given before the ceasefire is not consumed.
    if (isFactionBoundByOct1995Ceasefire(state, def.faction)) {
        return insufficientAdmission(0, required);
    }

    const overrideActive = def.tier === 'T1' && def.family === 'fifth_corps';
    const overrideSet: ReadonlySet<string> = overrideActive && def.targets_friendly_overrides
        ? new Set(def.targets_friendly_overrides)
        : new Set<string>();
    const candidateAxes: Array<{ axis: OpportunityAxisDef; participants: FormationId[] }> = [];

    const soleDefender: SoleDefenderDrawContext = {
        stagingOsid: def.staging_osid ?? null,
        pocketSurvival: new Set(def.pocket_survival_osids ?? []),
        drawn: new Set<FormationId>(),
        exempt: authoredHandoffBrigades(state, axesIn),
        deferredOut: [],
        letGo: new Map<FormationId, string>(),
    };
    const rows: SoleDefenderFloorRow[] = [];
    for (const axis of axesIn) {
        const handoff = axis.phase_gate?.handoff;
        const selectionAxis = handoff
            ? { ...axis, brigades: axis.brigades.filter((brigadeId) => brigadeId !== handoff.brigade_id) }
            : axis;
        soleDefender.deferredOut = [];
        const participants = selectEligibleOpportunityParticipants(
            state,
            selectionAxis,
            commitment,
            def.name,
            turn,
            adjacency,
            undefined,
            undefined,
            undefined,
            supersessionFor(def),
            soleDefender,
        );
        rows.push({
            axis: selectionAxis,
            participants,
            deferred: soleDefender.deferredOut,
            targetCount: commitmentTargetCount(selectionAxis, commitment),
            counts: axisHasLiveObjective(state, def, axis, overrideSet),
        });
    }
    admitSoleDefendersToFloor(state, rows, required, soleDefender.letGo);

    axesIn.forEach((axis, index) => {
        const row = rows[index]!;
        const handoff = axis.phase_gate?.handoff;
        if (row.participants.length === 0 && !handoff) return;
        if (!row.counts) return;
        candidateAxes.push({ axis, participants: row.participants });
    });

    for (let index = candidateAxes.length - 1; index >= 0; index--) {
        const candidate = candidateAxes[index]!;
        const gate = candidate.axis.phase_gate;
        if (!gate?.handoff || gate.requires_operation_captures.length === 0) continue;
        const handoff = gate.handoff;
        const resolvedHandoff = resolveOperationFormation(
            state.military.formations ?? {},
            handoff.brigade_id,
        ).formation_id;
        const source = candidateAxes.find(({ axis }) => axis.axis_id === handoff.source_axis_id);
        const assignedCount = candidateAxes.reduce(
            (count, row) => count + row.participants.filter(
                (brigadeId) => brigadeId === resolvedHandoff,
            ).length,
            0,
        );
        if (
            !resolvedHandoff
            ||
            handoff.source_axis_id !== gate.main_axis_id
            || !source
            || source === candidate
            || candidate.axis.brigades.length !== 0
            || !source.participants.includes(resolvedHandoff)
            || assignedCount !== 1
        ) {
            candidateAxes.splice(index, 1);
        }
    }

    const selected = new Set(candidateAxes.flatMap(({ participants }) => participants)).size;
    return selected >= required
        ? { admitted: true, selected_participants: selected, required_participants: required, reason: null }
        : insufficientAdmission(selected, required);
}

/** An authored objective is still worth attacking: unknown, hostile, or a scoped friendly override. */
function axisHasLiveObjective(
    state: GameState,
    def: OperationOpportunityDef,
    axis: OpportunityAxisDef,
    overrideSet: ReadonlySet<string>,
): boolean {
    return axis.objectives.some((osid) => {
        const controller = getPoliticalControllerOSID(state, osid, undefined);
        return controller === null
            || isOperationObjectiveHostile(state, def.faction, controller)
            || overrideSet.has(osid);
    });
}

function insufficientAdmission(selected: number, required: number): OpportunityAdmissionPreflight {
    return {
        admitted: false,
        selected_participants: selected,
        required_participants: required,
        reason: `below_minimum_brigades (${selected}/${required})`,
    };
}

/**
 * Build a CorpsOperation through the canonical factory and attach it to the
 * primary corps's active operations. Single owner path — never builds a
 * CorpsOperation directly; never bypasses `buildCorpsOperation`.
 *
 * Returns the operation name on success, null if the primary corps does not
 * exist or no axis has any participating brigades.
 */
function spawnCorpsOperationFromOpportunity(
    state: GameState,
    turn: number,
    def: OperationOpportunityDef,
    axesIn: readonly OpportunityAxisDef[],
    stagingOsid: string,
    commitment: 'minimum' | 'standard' | 'reinforced',
    adjacency?: Map<Osid, Osid[]>,
    objectiveFilterRejections?: OperationObjectiveFilterRejection[],
    participantEvaluations?: OperationParticipantEvaluation[],
): string | null {
    const cmd = state.military.corps_command?.[def.primary_corps];
    if (!cmd) return null;

    // CANONICAL: scope-restricted to T1 fifth_corps to prevent cross-family contamination.
    // Other tiers / families ignore the override even if authored, so an accidental copy
    // into (e.g.) a T1 posavina entry cannot cross-target friendly OSIDs.
    const overrideActive = def.tier === 'T1' && def.family === 'fifth_corps';
    const overrideSet: ReadonlySet<string> = overrideActive && def.targets_friendly_overrides
        ? new Set(def.targets_friendly_overrides)
        : new Set<string>();

    const builtAxes: OperationAxis[] = [];
    // Complete AUTHORED objective list per built axis, captured before the friendly-controller
    // filter: the phase gate protects every authored target, including one friendly at spawn that
    // is lost to the enemy while the axis is holding.
    const authoredObjectivesByAxis = new Map<string, string[]>();
    const allParticipating: FormationId[] = [];
    const probePreemptions: ProbePreemption[] = [];
    // Elite loans owed to sector-exempt roster members, deployed only once the
    // operation is certain to spawn so an aborted spawn mutates nothing.
    const eliteLoans: Array<{ brigadeId: FormationId; corpsId: string }> = [];
    // Selection first, for every axis, so the SOLE-DEFENDER-STRIP soft gate can restore the
    // axis and operation floors before anything is built (same procedure as the preflight).
    const soleDefender: SoleDefenderDrawContext = {
        stagingOsid,
        pocketSurvival: new Set(def.pocket_survival_osids ?? []),
        drawn: new Set<FormationId>(),
        exempt: authoredHandoffBrigades(state, axesIn),
        deferredOut: [],
        letGo: new Map<FormationId, string>(),
    };
    const selectionRows: Array<SoleDefenderFloorRow & {
        loans: Array<{ brigadeId: FormationId; corpsId: string }>;
        preemptions: ProbePreemption[];
    }> = [];
    for (const axis of axesIn) {
        const axisLoans: Array<{ brigadeId: FormationId; corpsId: string }> = [];
        const axisProbePreemptions: ProbePreemption[] = [];
        const handoff = axis.phase_gate?.handoff;
        const selectionAxis = handoff
            ? { ...axis, brigades: axis.brigades.filter((brigadeId) => brigadeId !== handoff.brigade_id) }
            : axis;
        soleDefender.deferredOut = [];
        const participants = selectEligibleOpportunityParticipants(
            state,
            selectionAxis,
            commitment,
            def.name,
            turn,
            adjacency,
            axisLoans,
            participantEvaluations,
            axisProbePreemptions,
            supersessionFor(def),
            soleDefender,
        );
        selectionRows.push({
            axis: selectionAxis,
            participants,
            deferred: soleDefender.deferredOut,
            targetCount: commitmentTargetCount(selectionAxis, commitment),
            counts: axisHasLiveObjective(state, def, axis, overrideSet),
            loans: axisLoans,
            preemptions: axisProbePreemptions,
        });
    }
    admitSoleDefendersToFloor(state, selectionRows, effectiveOperationMinimum('sector_attack'), soleDefender.letGo);

    for (const [axisIndex, axis] of axesIn.entries()) {
        const selectionRow = selectionRows[axisIndex]!;
        const axisLoans = selectionRow.loans;
        const axisProbePreemptions = selectionRow.preemptions;
        const handoff = axis.phase_gate?.handoff;
        const brigadesForAxis = selectionRow.participants;
        // A handoff destination is intentionally empty until activation. Its brigade is admitted
        // once through the declared source axis and must never be reserved on both axes.
        if (brigadesForAxis.length === 0 && !handoff) continue;

        // Friendly-controller filter — mirrors triggered_operations.ts:buildOperation
        // (lines 542-545). Objectives painted/controlled by the acting faction or its
        // ally are skipped UNLESS the OSID is in `targets_friendly_overrides` AND the
        // override scope (T1 fifth_corps) holds. This is the single seam where
        // APWB-paint-as-RBiH OSIDs get exempted for the 5th Corps family.
        const filteredObjectives = axis.objectives.filter((osid) => {
            const controller = getPoliticalControllerOSID(state, osid, undefined);
            if (controller === null) return true;            // unpainted / unknown → keep
            if (isOperationObjectiveHostile(state, def.faction, controller)) return true;
            if (overrideSet.has(osid)) return true;          // scoped friendly override → keep
            objectiveFilterRejections?.push({
                axis_id: axis.axis_id,
                objective_osid: osid,
                controller,
                acting_faction: def.faction,
                reason: 'friendly_controlled_without_override',
            });
            return false;
        });

        if (filteredObjectives.length === 0) continue;
        // Full OperationAxis init shape — mirrors createSingleAxis() in
        // sector_offensive_axis_helpers.ts so the lifecycle owner can advance
        // these axes without ever distinguishing opportunity-spawned ops from
        // any other corps op.
        builtAxes.push({
            axis_id: axis.axis_id,
            name: axis.name,
            assigned_brigades: brigadesForAxis,
            objectives: [...filteredObjectives],
            current_objective_index: 0,
            status: 'executing',
            failure_count: 0,
            consecutive_failures_on_current: 0,
            momentum: 0,
            attack_attempt_count: 0,
            objective_capture_count: 0,
            movement_only_execution_turns: 0,
            idle_execution_turn_streak: 0,
            ...(axis.staging_osid ? { staging_osid: axis.staging_osid } : {}),
            ...(axis.preserve_objective_sequence === true ? { preserve_objective_sequence: true } : {}),
            ...(TRAILING_AXIS_MOVE_IN && axis.move_in_on_shared_capture === true ? { move_in_on_shared_capture: true } : {}),
            ...(LEAD_AXIS_SUPPORT_ON_COSTLY && axis.support_moves_on_costly === true ? { support_moves_on_costly: true } : {}),
        });
        authoredObjectivesByAxis.set(axis.axis_id, [...axis.objectives]);
        for (const b of brigadesForAxis) allParticipating.push(b);
        for (const loan of axisLoans) eliteLoans.push(loan);
        for (const preemption of axisProbePreemptions) probePreemptions.push(preemption);
    }
    // Opt-in phase gate: initialise `late_phase` on each authored gated axis whose main axis was
    // actually built (an absent main axis leaves the axis ungated rather than holding forever).
    // `gated_objectives` is the axis's COMPLETE authored objective set BEFORE the friendly filter.
    for (let builtIndex = builtAxes.length - 1; builtIndex >= 0; builtIndex--) {
        const built = builtAxes[builtIndex]!;
        const gate = axesIn.find((candidate) => candidate.axis_id === built.axis_id)?.phase_gate;
        if (!gate || gate.requires_operation_captures.length === 0) continue;
        const mainAxis = builtAxes.find((candidate) => candidate.axis_id === gate.main_axis_id);
        if (!mainAxis) {
            if (gate.handoff) builtAxes.splice(builtIndex, 1);
            continue;
        }
        if (gate.handoff) {
            const handoff = gate.handoff;
            const resolvedHandoff = resolveOperationFormation(
                state.military.formations ?? {},
                handoff.brigade_id,
            ).formation_id;
            const sourceAxis = builtAxes.find((candidate) => candidate.axis_id === handoff.source_axis_id);
            const authoredDestination = axesIn.find((candidate) => candidate.axis_id === built.axis_id);
            const assignedCount = builtAxes.reduce(
                (count, candidate) => count + candidate.assigned_brigades.filter(
                    (brigadeId) => brigadeId === resolvedHandoff,
                ).length,
                0,
            );
            const participantCount = allParticipating.filter(
                (brigadeId) => brigadeId === resolvedHandoff,
            ).length;
            if (
                !resolvedHandoff
                ||
                handoff.source_axis_id !== gate.main_axis_id
                || !sourceAxis
                || sourceAxis === built
                || authoredDestination?.brigades.length !== 0
                || !sourceAxis.assigned_brigades.includes(resolvedHandoff)
                || assignedCount !== 1
                || participantCount !== 1
            ) {
                builtAxes.splice(builtIndex, 1);
                continue;
            }
        }
        built.late_phase = {
            phase: 'holding',
            main_axis_id: gate.main_axis_id,
            requires: [...gate.requires_operation_captures],
            gated_objectives: [...(authoredObjectivesByAxis.get(built.axis_id) ?? built.objectives)],
            receipts: [],
            ...(gate.handoff ? {
                handoff: {
                    ...gate.handoff,
                    brigade_id: resolveOperationFormation(
                        state.military.formations ?? {},
                        gate.handoff.brigade_id,
                    ).formation_id!,
                },
            } : {}),
        };
    }

    if (builtAxes.length === 0) return null;

    preemptOpportunityProbeParticipants(state, turn, probePreemptions);
    deployOpportunityEliteLoans(state, eliteLoans, def, turn, adjacency);

    const op = buildCorpsOperation(
        {
            name: def.name,
            planning_duration: def.planning_duration,
            staging_osid: stagingOsid,
            ...(def.preparation_probe_delivery != null
                ? { preparation_probe_delivery: def.preparation_probe_delivery }
                : {}),
            ...(def.min_attack_outcome ? { min_attack_outcome: def.min_attack_outcome } : {}),
            ...(def.coordinated_advance === true ? { coordinated_advance: true } : {}),
            ...catalogExecutionMultFields(def),
        },
        builtAxes,
        allParticipating,
        turn,
        false,            // is_pre_planned: false — opportunity ops do NOT occupy slot 0.
        undefined,
    );
    // §82: remember the cell each sole defender the gate let go was standing on, for the one
    // read at op end. Only brigades the built op actually carries; keys in strictCompare order;
    // omitted when empty so every other op is byte-identical.
    const carried = new Set<string>(op.participating_brigades);
    const drawnCells = [...soleDefender.letGo.keys()]
        .filter((brigadeId) => carried.has(brigadeId))
        .sort(strictCompare);
    if (drawnCells.length > 0) {
        op.drawn_sole_defender_cells = Object.fromEntries(
            drawnCells.map((brigadeId) => [brigadeId, soleDefender.letGo.get(brigadeId)!]),
        ) as Record<FormationId, string>;
    }

    cmd.active_operations.push(op);
    assignOperationCommander(state, op, def.primary_corps, def.faction);
    return op.name;
}

interface ProbePreemption {
    readonly brigadeId: FormationId;
    readonly hostCorpsId: FormationId;
    readonly op: CorpsOperation;
    /** 'supersession' = explicit handover via supersedes_live_operation. Default: probe. */
    readonly kind?: 'probe' | 'supersession';
}

/** The supersession a def may claim, or null outside its authorised scope. */
function supersessionFor(def: OperationOpportunityDef): OperationOpportunityDef['supersedes_live_operation'] | null {
    if (def.tier !== 'T1' || def.family !== 'dayton_continuation') return null;
    return def.supersedes_live_operation ?? null;
}

function preemptOpportunityProbeParticipants(
    state: GameState,
    turn: number,
    preemptions: readonly ProbePreemption[],
): void {
    const seen = new Set<string>();
    for (const preemption of preemptions) {
        const key = `${preemption.hostCorpsId}:${preemption.op.name}:${preemption.brigadeId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        preemption.op.participating_brigades = preemption.op.participating_brigades
            .filter((brigadeId) => brigadeId !== preemption.brigadeId);
        for (const axis of preemption.op.axes ?? []) {
            axis.assigned_brigades = axis.assigned_brigades
                .filter((brigadeId) => brigadeId !== preemption.brigadeId);
        }
        if (preemption.op.participating_brigades.length === 0) {
            enterOperationRecovery(
                state,
                preemption.hostCorpsId,
                preemption.op,
                turn,
                preemption.kind === 'supersession' ? 'manual_termination' : 'probe_complete',
            );
        }
    }
}

/**
 * Deploy elite loans for sector-exempt brigades named on an opportunity roster.
 *
 * Mirrors `deployPrePlannedEliteLoans` in pre_planned_operations.ts, with one
 * deliberate difference: `auto_join_operation: false`. The pre-planned path is
 * safe to let `deployEliteLoan` auto-join because it refuses to inject when the
 * corps already has an active operation. Opportunity operations do NOT occupy
 * slot 0, so the receiving corps may well have another op running — auto-join
 * would attach the brigade to whichever axis of THAT op has the fewest brigades.
 * The roster already places the brigade on the axis its author named.
 */
function deployOpportunityEliteLoans(
    state: GameState,
    eliteLoans: ReadonlyArray<{ brigadeId: FormationId; corpsId: string }>,
    def: OperationOpportunityDef,
    turn: number,
    adjacency?: Map<Osid, Osid[]>,
): void {
    const deployed = new Set<FormationId>();
    for (const loan of eliteLoans) {
        if (deployed.has(loan.brigadeId)) continue;
        deployed.add(loan.brigadeId);
        if (adjacency && !canEliteLoanReachCorpsTerritory(state, loan.brigadeId, loan.corpsId, adjacency)) {
            continue;
        }
        deployEliteLoan(
            state,
            loan.brigadeId,
            loan.corpsId,
            'offensive_support',
            0,
            turn,
            {
                purpose: 'offensive',
                why_needed: `Opportunity roster: ${loan.brigadeId} named on ${def.name}`,
                how_to_use: `Assault reserve on the authored axis of ${def.name}`,
            },
            `Opportunity elite loan for ${def.name}`,
            'army_ai',
            adjacency,
            { auto_join_operation: false },
        );
    }
}

/**
 * Apply the triggered-operation formation gates while retaining the catalog's
 * authored priority. For minimum commitments, later eligible entries substitute
 * for ineligible leading entries until the authored commitment size is filled.
 */
function selectEligibleOpportunityParticipants(
    state: GameState,
    axis: OpportunityAxisDef,
    commitment: 'minimum' | 'standard' | 'reinforced',
    operationName: string,
    turn: number,
    adjacency?: Map<Osid, Osid[]>,
    eliteLoansOut?: Array<{ brigadeId: FormationId; corpsId: string }>,
    evaluationsOut?: OperationParticipantEvaluation[],
    probePreemptionsOut?: ProbePreemption[],
    supersedes?: OperationOpportunityDef['supersedes_live_operation'] | null,
    soleDefender?: SoleDefenderDrawContext,
): FormationId[] {
    const formations = state.military.formations ?? {};
    const movementState = state.military.brigade_movement_state ?? {};
    const targetCount = commitmentTargetCount(axis, commitment);
    const axisStaging = axis.staging_osid ?? soleDefender?.stagingOsid ?? null;
    const selected: FormationId[] = [];

    for (const authoredBrigadeId of axis.brigades) {
        const resolved = resolveOperationFormation(formations, authoredBrigadeId);
        const aliasMatches = resolved.alias_matches;
        const brigadeId = resolved.formation_id;
        const formation = resolved.formation ?? undefined;
        const movementStatus = brigadeId ? movementState[brigadeId]?.status ?? null : null;
        const liveCommitment = brigadeId ? findBrigadeLiveOperationAnywhere(state, brigadeId) : null;
        const resolvedByOobAlias = resolved.resolution === 'oob_alias';
        const record = (
            decision: OperationParticipantEvaluation['decision'],
            reason: OperationParticipantEvaluationReason,
        ): void => {
            evaluationsOut?.push({
                axis_id: axis.axis_id,
                formation_id: authoredBrigadeId,
                resolved_formation_id: brigadeId,
                decision,
                reason,
                host_corps_id: axis.corps,
                formation_corps_id: formation ? getFormationCorpsId(formation) : null,
                kind: formation?.kind ?? null,
                status: formation?.status ?? null,
                personnel: formation?.personnel ?? null,
                disrupted_turns: formation?.disrupted_turns ?? null,
                movement_status: movementStatus,
            });
        };
        if (aliasMatches.length > 1) {
            record('rejected', 'ambiguous_oob_reference');
            continue;
        }
        if (!brigadeId || !formation) {
            record('rejected', 'missing_formation');
            continue;
        }
        // EXCLUSIVE-AXIS-ROSTERS (opt-in flag E, §298): one brigade, one axis per spawn.
        if (isSelectedOnEarlierAxis(soleDefender?.drawn, brigadeId)) {
            record('rejected', 'selected_on_earlier_axis');
            continue;
        }

        // Sector-exempt reserves (main staff / general staff) never carry the
        // host corps' id, so this predicate alone makes every main-staff brigade
        // an author NAMES on a roster undeliverable. Mirrors the contract the
        // pre-planned path already implements (pre_planned_operations.ts
        // `buildAxesFromDef`): being named on the roster authorises the loan, and
        // the loan is what delivers the brigade. See the explicit contract in
        // mainstaff_op_availability_gate.ts.
        let admittedByRosterAttachment = false;
        let alreadyLoanedToHost = false;
        if (getFormationCorpsId(formation) !== axis.corps) {
            if (!isMainStaffOpAvailabilityEnabled()) {
                record('rejected', 'corps_mismatch_gate_disabled');
                continue;
            }
            if (!isSectorAssignmentExemptCorpsId(getFormationCorpsId(formation))) {
                record('rejected', 'corps_mismatch_not_sector_exempt');
                continue;
            }
            if (!formation.elite_loan_state) {
                record('rejected', 'missing_elite_loan_state');
                continue;
            }
            const loanState = formation.elite_loan_state;
            if (loanState.on_loan) {
                if (loanState.loaned_to_corps !== axis.corps) {
                    record('rejected', 'elite_loaned_to_other_corps');
                    continue;
                }
                admittedByRosterAttachment = true;
                alreadyLoanedToHost = true;
            }
            if (!alreadyLoanedToHost && !isEliteAvailableForLoan(formation, state.meta.turn)) {
                record('rejected', loanState.permanently_degraded
                    ? 'elite_permanently_degraded'
                    : 'elite_in_cooldown');
                continue;
            }
            if (!alreadyLoanedToHost
                && adjacency
                && !canEliteLoanReachCorpsTerritory(state, brigadeId!, axis.corps, adjacency)) {
                record('rejected', 'unreachable_to_host_corps');
                continue;
            }
            admittedByRosterAttachment = true;
        }
        const supersededCommitment = !!liveCommitment
            && !!supersedes
            && liveCommitment.corps_id === supersedes.corps_id
            && liveCommitment.op.name === supersedes.operation_name;
        if (liveCommitment && liveCommitment.op.type !== 'probe' && !supersededCommitment) {
            record('rejected', 'committed_to_live_operation');
            continue;
        }
        if (!isEligibleOperationFormation(formation)) {
            record('rejected', 'ineligible_operation_formation');
            continue;
        }
        if ((formation.personnel ?? 0) < MIN_ATTACK_PERSONNEL) {
            record('rejected', 'below_min_attack_personnel');
            continue;
        }
        if ((formation.disrupted_turns ?? 0) > 0) {
            record('rejected', 'disrupted');
            continue;
        }
        const exactReservedTransitAdmission = movementStatus === 'in_transit'
            && isEliteReservedForHistoricalOperation(brigadeId, turn)
            && isEliteAuthoredForHistoricalOperation(brigadeId, operationName);
        if (movementStatus === 'in_transit' && !exactReservedTransitAdmission) {
            record('rejected', 'in_transit');
            continue;
        }

        const loan = admittedByRosterAttachment && !alreadyLoanedToHost
            ? { brigadeId, corpsId: axis.corps }
            : null;
        const preemption: ProbePreemption | null = liveCommitment
            && (liveCommitment.op.type === 'probe' || supersededCommitment)
            ? {
                brigadeId,
                hostCorpsId: liveCommitment.corps_id,
                op: liveCommitment.op,
                kind: supersededCommitment ? 'supersession' : 'probe',
            }
            : null;

        // SOLE-DEFENDER-STRIP (§78.3): never take the last own brigade off an enemy-adjacent own
        // cell unless that cell is where the axis wants it (staging, or touching an objective).
        // SOFT: the brigade is deferred, not dropped. admitSoleDefendersToFloor re-admits it when
        // the axis or the operation would otherwise fall under its participant floor, so this gate
        // never blocks a launch. Later roster entries substitute for a deferred one.
        const offLineSoleDefender = soleDefender !== undefined
            && isSoleDefenderOfFrontCell(state, brigadeId, soleDefender.drawn, adjacency)
            && !isAxisStagingOrApproachCell(state, formation.location_osid!, axisStaging, axis.objectives, adjacency);
        // ANCHOR-GARRISON (Fable consult 21; rulings §161): the operation's own pocket-survival cells
        // (the set its launch predicate requires held) each keep their strongest line brigade of the
        // brigade's corps. Same soft gate as above: deferred, a later roster entry substitutes, and
        // re-admitted (cell recorded, §82) only when a floor needs it. The staging and approach cells
        // are exempt as above. An empty set short-circuits, so other definitions draw as before.
        const anchorGarrison = soleDefender !== undefined
            && soleDefender.pocketSurvival.size > 0
            && formation.location_osid !== undefined
            && formation.location_osid !== null
            && soleDefender.pocketSurvival.has(formation.location_osid)
            && !offLineSoleDefender
            && isStrongestStayingCorpsFormation(state, brigadeId, soleDefender.drawn)
            && !isAxisStagingOrApproachCell(state, formation.location_osid, axisStaging, axis.objectives, adjacency);
        if (soleDefender && (offLineSoleDefender || anchorGarrison) && !soleDefender.exempt.has(brigadeId)) {
            record('rejected', anchorGarrison ? 'anchor_garrison_of_survival_cell' : 'sole_defender_of_front_cell');
            soleDefender.deferredOut.push({
                brigadeId,
                cell: formation.location_osid!,
                loan,
                preemption,
                recordReadmission: () => record('admitted', 'eligible_sole_defender_floor'),
            });
            continue;
        }

        if (loan && eliteLoansOut) eliteLoansOut.push(loan);
        if (preemption && probePreemptionsOut) probePreemptionsOut.push(preemption);

        selected.push(brigadeId);
        soleDefender?.drawn.add(brigadeId);
        // §82: the exempt handoff brigade leaves its cell bare all the same; remember the cell.
        if (soleDefender && (offLineSoleDefender || anchorGarrison)) soleDefender.letGo.set(brigadeId, formation.location_osid!);
        record('admitted', supersededCommitment
            ? 'eligible_supersession'
            : liveCommitment?.op.type === 'probe'
            ? 'eligible_probe_preemption'
            : admittedByRosterAttachment
            ? resolvedByOobAlias ? 'eligible_oob_alias_roster_attachment' : 'eligible_roster_attachment'
            : resolvedByOobAlias ? 'eligible_oob_alias_same_corps' : 'eligible_same_corps');
        if (selected.length >= targetCount) break;
    }

    return selected;
}

function commitmentTargetCount(
    axis: OpportunityAxisDef,
    commitment: 'minimum' | 'standard' | 'reinforced',
): number {
    return commitment === 'minimum'
        ? Math.max(1, Math.floor(axis.brigades.length / 2))
        : Number.POSITIVE_INFINITY;
}

/** SOLE-DEFENDER-STRIP draw context, shared by every axis of one operation's selection. */
interface SoleDefenderDrawContext {
    /** Opportunity-level staging, used when the axis has no staging override. */
    readonly stagingOsid: string | null;
    /** ANCHOR-GARRISON: the operation's own pocket-survival cells (empty for most definitions). */
    readonly pocketSurvival: ReadonlySet<string>;
    /** Brigades already drawn in this selection (counted as leaving their cells). */
    readonly drawn: Set<FormationId>;
    /**
     * Authored phased-axis handoff brigades. Never deferred: the handoff destination axis has no
     * other brigade, so the soft floor would always re-admit it, and deferring it on the source
     * axis would drop the destination axis that main builds (consult 9: no launch blocked).
     */
    readonly exempt: ReadonlySet<FormationId>;
    /** Deferred sole defenders of the axis being selected, in roster order. */
    deferredOut: DeferredSoleDefender[];
    /**
     * §82: sole defenders the gate let go anyway (floor re-admissions and exempt handoff
     * brigades), brigade id -> the cell each stood on at selection. Spawn writes it onto the op
     * as `drawn_sole_defender_cells`; the preflight discards it.
     */
    readonly letGo: Map<FormationId, string>;
}

function authoredHandoffBrigades(
    state: GameState,
    axes: readonly OpportunityAxisDef[],
): ReadonlySet<FormationId> {
    const exempt = new Set<FormationId>();
    for (const axis of axes) {
        const handoff = axis.phase_gate?.handoff;
        if (!handoff) continue;
        const resolved = resolveOperationFormation(state.military.formations ?? {}, handoff.brigade_id).formation_id;
        if (resolved) exempt.add(resolved);
    }
    return exempt;
}

interface DeferredSoleDefender {
    readonly brigadeId: FormationId;
    /** The enemy-adjacent own cell the brigade stood on, alone, at selection. */
    readonly cell: string;
    readonly loan: { brigadeId: FormationId; corpsId: string } | null;
    readonly preemption: ProbePreemption | null;
    readonly recordReadmission: () => void;
}

interface SoleDefenderFloorRow {
    readonly axis: OpportunityAxisDef;
    readonly participants: FormationId[];
    readonly deferred: DeferredSoleDefender[];
    readonly targetCount: number;
    /** The axis has a live objective, so its participants count toward the operation floor. */
    readonly counts: boolean;
    readonly loans?: Array<{ brigadeId: FormationId; corpsId: string }>;
    readonly preemptions?: ProbePreemption[];
}

/**
 * SOLE-DEFENDER-STRIP soft gate. Re-admits deferred sole defenders, in axis then roster order,
 * only as far as the floors require: first every counted axis keeps at least one participant,
 * then the operation reaches its admission minimum. A re-admitted brigade takes its authored
 * roster place, and never beyond what the commitment would have taken.
 */
function admitSoleDefendersToFloor(
    state: GameState,
    rows: readonly SoleDefenderFloorRow[],
    required: number,
    letGo: Map<FormationId, string>,
): void {
    const admit = (row: SoleDefenderFloorRow): FormationId | null => {
        let deferred = row.deferred.shift();
        // EXCLUSIVE-AXIS-ROSTERS (opt-in flag E, §298): never re-admit a brigade another axis holds.
        while (deferred && isHeldByAnyAxisRow(rows, deferred.brigadeId)) deferred = row.deferred.shift();
        if (!deferred) return null;
        row.participants.push(deferred.brigadeId);
        letGo.set(deferred.brigadeId, deferred.cell);
        const rosterOrder = row.axis.brigades.map((authored) =>
            resolveOperationFormation(state.military.formations ?? {}, authored).formation_id);
        row.participants.sort((a, b) => rosterOrder.indexOf(a) - rosterOrder.indexOf(b));
        if (deferred.loan) row.loans?.push(deferred.loan);
        if (deferred.preemption) row.preemptions?.push(deferred.preemption);
        deferred.recordReadmission();
        return deferred.brigadeId;
    };
    for (const row of rows) {
        if (row.counts && row.participants.length === 0) admit(row);
    }
    const unique = new Set<FormationId>(rows.filter((row) => row.counts).flatMap((row) => row.participants));
    for (const row of rows) {
        if (!row.counts) continue;
        while (unique.size < required && row.participants.length < row.targetCount) {
            const admitted = admit(row);
            if (!admitted) break;
            unique.add(admitted);
        }
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// Bot default decision (Phase 2 will wire this; Phase 1 ships the body)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Deterministic default decision for a bot-controlled faction. Reads only the
 * proposal's own state + the catalog's `staff_recommendation`. No randomness;
 * no faction personality look-ups (those land in a future packet).
 *
 * The default is the catalog's `staff_recommendation` when all required axes
 * are green; otherwise `delay`. The bot will never `redirect` or
 * `under_resource` by default — those require explicit personality wiring.
 */
export function defaultBotDecisionForOpportunity(
    proposal: OperationOpportunityState,
    def: OperationOpportunityDef,
): OpportunityDecision {
    const allRequiredGreen = proposal.last_axis_evaluation
        .filter(a => a.mode === 'required')
        .every(a => a.green);
    if (!allRequiredGreen) return 'delay';
    return def.staff_recommendation;
}

// ═══════════════════════════════════════════════════════════════════════════
// Phase 2 — autonomy / IPC review surface
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Proposed_action prefix for opportunity decisions in `pending_proposal_reviews`.
 * Format: "OPPORTUNITY:<proposal_id>" — the IPC accept/reject handler simply
 * marks `accepted` on the proposal row; the war-pipeline consumer
 * `applyResolvedOpportunityDecisions` reads the accepted flag and routes to
 * `applyOpportunityDecision`. Phase E may add a richer IPC for the
 * delay/redirect/under_resource branches; the binary accept/reject path here
 * intentionally maps to approve/decline only.
 */
export const OPPORTUNITY_PROPOSAL_ACTION_PREFIX = 'OPPORTUNITY:';

/**
 * Defensive opportunities are never put to the President (owner decision 2, 2026-11-14;
 * command-loop proposal §5B; Engine Invariants §14.10b). The classification is a code-side
 * lookup on the catalog tier, never a field copied into persisted opportunity state: T3 is the
 * defensive-crisis subtype (approve commits reserves and spawns no operation). Every T1/T4
 * catalog entry is a corps operation or campaign, so no catalog entry is a small local attack.
 */
export function isDefensiveOpportunity(def: OperationOpportunityDef): boolean {
    return def.tier === 'T3';
}

/**
 * A live president is present: player faction set and not headless auto-control. The defensive
 * rule applies only then, so headless runs keep their review-then-auto-resolve timing and stay
 * byte-identical (same gate as `isLivePresident` in stance_matters.ts, inlined to avoid an import cycle).
 */
function hasLivePresident(state: GameState): boolean {
    return Boolean(state.meta?.player_faction) && state.meta?.headless_scenario_auto_control !== true;
}

/** True when this player-faction opportunity is decided by staff instead of the President's review queue. */
function isStaffDecidedPlayerOpportunity(state: GameState, def: OperationOpportunityDef): boolean {
    return hasLivePresident(state) && isDefensiveOpportunity(def);
}

/**
 * Apply default bot decisions for any pending opportunity whose
 * `approver_faction` is NOT a human-controlled player (levels 0/1). Runs synchronously after the
 * evaluator so bot opportunities are resolved on the same turn they become
 * eligible — never sitting in the player's review queue.
 *
 * Player faction may be null (no human player) — in which case all factions'
 * opportunities are bot-decided.
 */
export function applyBotOpportunityDecisions(
    state: GameState,
    turn: number,
    playerFaction: FactionId | null,
    catalog: readonly OperationOpportunityDef[] = OPERATION_OPPORTUNITY_CATALOG,
    adjacency?: Map<Osid, Osid[]>,
): OpportunityDecisionOutcome[] {
    const proposals = state.military.operation_opportunities;
    if (!proposals || proposals.length === 0) return [];
    // Snapshot the proposal ids first — the apply mutates the underlying array.
    const targets: Array<{ proposalId: string; def: OperationOpportunityDef; proposal: OperationOpportunityState }> = [];
    for (const p of proposals) {
        if (p.status !== 'eligible_pending_review') continue;
        // October 1995 general ceasefire (council fix 3): no bot approval while it binds; a
        // pending proposal waits and expires on its own clock.
        if (isFactionBoundByOct1995Ceasefire(state, p.approver_faction)) continue;
        const def = catalog.find(d => d.opportunity_id === p.opportunity_id);
        if (!def) continue;
        // A live president's staff decides their opportunities on the turn headless decides them,
        // at every autonomy level (player-override model, owner 2026-11-25, §14.10a; lane C s8
        // ruling, H-15): silence is `defaultBotDecisionForOpportunity`. Their explicit decision on a
        // review row (an opportunity the staff could not apply stays pending and is put to them at
        // Levels 0/1) is consumed first, by apply-resolved-opportunity-decisions at the start of
        // the next turn. Only a headless run with an authored player faction keeps the older
        // review-then-auto-resolve timing below Level 2, so its baselines stay byte-identical.
        if (playerFaction !== null && p.approver_faction === playerFaction
            && !hasLivePresident(state)
            && (state.meta.autonomy_level ?? 0) < 2
            && !isStaffDecidedPlayerOpportunity(state, def)) continue;
        targets.push({ proposalId: p.proposal_id, def, proposal: p });
    }
    // Sort deterministically so bot decisions are stable across replays.
    targets.sort((a, b) => strictCompare(a.proposalId, b.proposalId));
    const outcomes: OpportunityDecisionOutcome[] = [];
    for (const t of targets) {
        const decision = defaultBotDecisionForOpportunity(t.proposal, t.def);
        // Below Level 2 this opportunity would have been put to the President: the staff
        // proceeded by silence, and the record-only receipt says so (ruling Q6).
        const surfacedToPresident = playerFaction !== null
            && t.proposal.approver_faction === playerFaction
            && hasLivePresident(state)
            && (state.meta.autonomy_level ?? 0) < 2
            && !isStaffDecidedPlayerOpportunity(state, t.def);
        resolveBySilence(
            state,
            {
                id: `OPPORTUNITY_SILENCE_${t.proposalId}`,
                faction: t.proposal.approver_faction,
                turn,
                domain: 'ops',
                description: `${t.def.name} — staff proceeded: ${decision}`,
                proposed_action: `${OPPORTUNITY_PROPOSAL_ACTION_PREFIX}${t.proposalId}`,
                adopted: true,
                proposed_value: decision,
            },
            () => {
                const applied = applyOpportunityDecisionDetailed(
                    state, turn, t.proposalId, decision, catalog, { adjacency },
                );
                outcomes.push(applied);
                // No receipt unless the President would have seen it and the staff's decision applied.
                return surfacedToPresident && applied.decision_applied;
            },
        );
    }
    return outcomes;
}

/**
 * Build `PendingProposalReview` rows for any opportunity whose
 * `approver_faction === playerFaction` AND status is
 * `eligible_pending_review`. Levels 0/1 retain human review; levels 2/3
 * auto-apply military opportunities and therefore produce no review rows.
 *
 * The proposed_action format is `OPPORTUNITY:<proposal_id>`. The accept/reject
 * IPC handlers (electron-main.cjs) simply mark `accepted` on the row; the
 * `applyResolvedOpportunityDecisions` step consumes those marks on the next
 * turn and routes to `applyOpportunityDecision`.
 *
 * The description is the player-safe opportunity name plus a short staff line
 * derived from the catalog's `staff_recommendation`. NO raw OSIDs leak.
 */
export function generateOpportunityProposalReviews(
    state: GameState,
    playerFaction: FactionId,
    catalog: readonly OperationOpportunityDef[] = OPERATION_OPPORTUNITY_CATALOG,
): PendingProposalReview[] {
    if ((state.meta.autonomy_level ?? 0) >= 2) return [];
    // October 1995 general ceasefire (council fix 3): the staff puts no offensive to the president.
    if (isFactionBoundByOct1995Ceasefire(state, playerFaction)) return [];
    const proposals = state.military.operation_opportunities;
    if (!proposals || proposals.length === 0) return [];

    const pending = proposals
        .filter(p => p.status === 'eligible_pending_review' && p.approver_faction === playerFaction)
        .sort((a, b) => strictCompare(a.proposal_id, b.proposal_id));

    const existingActions = new Set((state.meta.pending_proposal_reviews ?? [])
        .filter(r => r.faction === playerFaction && r.accepted == null
            && r.opportunity_decision == null && r.resolved_turn == null)
        .map(r => r.proposed_action));
    const out: PendingProposalReview[] = [];
    for (let i = 0; i < pending.length; i++) {
        const p = pending[i];
        if (existingActions.has(`${OPPORTUNITY_PROPOSAL_ACTION_PREFIX}${p.proposal_id}`)) continue;
        const def = catalog.find(d => d.opportunity_id === p.opportunity_id);
        if (!def) continue;
        // Defensive opportunities are never put to the President (§14.10b).
        if (isStaffDecidedPlayerOpportunity(state, def)) continue;
        const recommendation = def.staff_recommendation;
        const desc = `${def.name} — staff recommendation: ${recommendation}`;
        out.push({
            id: `PROP_${state.meta.turn}_opportunity_${i}`,
            turn: state.meta.turn,
            faction: playerFaction,
            domain: 'ops',
            description: desc,
            proposed_action: `${OPPORTUNITY_PROPOSAL_ACTION_PREFIX}${p.proposal_id}`,
            current_value: 'pending_review',
            proposed_value: recommendation,
        });
    }
    return out;
}

/**
 * Headless harness helper: mark unresolved opportunity review rows with the
 * same deterministic staff recommendation the player would see in the review
 * queue. This does not apply the decision directly; the existing next-turn
 * `applyResolvedOpportunityDecisions` owner still routes through
 * `applyOpportunityDecision`.
 */
export function autoResolveOpportunityProposalReviews(
    state: GameState,
    turn: number,
    playerFaction: FactionId | null,
): number {
    const reviews = state.meta.pending_proposal_reviews;
    if (!reviews || reviews.length === 0) return 0;

    let marked = 0;
    for (const review of reviews) {
        if (!review.proposed_action.startsWith(OPPORTUNITY_PROPOSAL_ACTION_PREFIX)) continue;
        if (review.accepted != null || review.resolved_turn != null || normalizeOpportunityDecision(review.opportunity_decision) !== null) continue;
        if (playerFaction !== null && review.faction !== playerFaction) continue;

        const decision = normalizeOpportunityDecision(review.proposed_value);
        if (decision === null) continue;

        review.opportunity_decision = decision;
        review.resolved_turn = turn;
        marked += 1;
    }
    return marked;
}

/**
 * Consume any `pending_proposal_reviews` rows whose `proposed_action` starts
 * with `OPPORTUNITY:` and which carry either an explicit rich
 * `opportunity_decision` or the legacy binary `accepted` flag. Rich decisions
 * let the desktop bridge expose delay / redirect / under_resource without
 * moving opportunity state ownership out of the war pipeline.
 *
 * Runs at the START of each war turn, before `apply-autonomy-transition` GCs
 * the prior turn's resolved proposals. The IPC handler only marks `accepted`;
 * this step is the single owner that translates that into a decision on the
 * opportunity queue.
 */
export function applyResolvedOpportunityDecisions(
    state: GameState,
    turn: number,
    catalog: readonly OperationOpportunityDef[] = OPERATION_OPPORTUNITY_CATALOG,
    adjacency?: Map<Osid, Osid[]>,
): OpportunityDecisionOutcome[] {
    const reviews = state.meta.pending_proposal_reviews;
    if (!reviews || reviews.length === 0) return [];
    // Sort deterministically so the order of decisions is replay-stable.
    const targets = reviews
        .filter(r =>
            r.proposed_action.startsWith(OPPORTUNITY_PROPOSAL_ACTION_PREFIX)
            && (normalizeOpportunityDecision(r.opportunity_decision) !== null || r.accepted != null))
        .sort((a, b) => strictCompare(a.id, b.id));
    const outcomes: OpportunityDecisionOutcome[] = [];
    for (const r of targets) {
        const proposalId = r.proposed_action.slice(OPPORTUNITY_PROPOSAL_ACTION_PREFIX.length);
        const explicitDecision = normalizeOpportunityDecision(r.opportunity_decision);
        const decision: OpportunityDecision = explicitDecision ?? (r.accepted ? 'approve' : 'decline');
        const options = explicitDecision
            ? normalizeOpportunityDecisionOptions(r.opportunity_decision_options)
            : {};
        outcomes.push(applyOpportunityDecisionDetailed(
            state, turn, proposalId, decision, catalog, { ...options, adjacency },
        ));
    }
    return outcomes;
}
