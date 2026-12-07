/**
 * Elite loan system types.
 *
 * Army-level elite units can be temporarily "loaned" to a corps.
 * Loans are op-tied (no fixed expiry) — brigade stays until:
 *   - Operation concludes and need evaporates (op_complete / need_expired)
 *   - Player manually recalls (player_recall)
 *   - Forced recall: ≥30% casualties, morale < 35, or ≥50% personnel loss
 *
 * Cooldown of 4 turns between loans prevents thrash.
 * Permanent degradation if personnel drops below 50% of loan start.
 */

// ─── Loan state ──────────────────────────────────────────────────────────────

/** Elite loan lifecycle state for a single formation. */
export interface EliteLoanState {
    /** Whether this formation is currently deployed on loan to a corps. */
    on_loan: boolean;
    /** Corps ID receiving the loan (null when not on loan). */
    loaned_to_corps: string | null;
    /** Turn when current loan started (null when not on loan). */
    loan_start_turn: number | null;
    /** Turn when last loan ended (null if never loaned). */
    last_recall_turn: number | null;
    /** Personnel at start of current loan (for casualty threshold). */
    loan_start_personnel: number | null;
    /** Whether elite status has been permanently lost (personnel dropped below 50%). */
    permanently_degraded: boolean;
    /** Index of the current active episode in EliteBrigadeTracker.episodes (null when not on loan). */
    current_episode_id: number | null;
    /**
     * The defensive-gap sector this loan was granted for (package P2 step 2, Codex review on #774):
     * deployment reinforces it before any operation staging or the highest pressure-index sector.
     * Absent on other loans.
     */
    defend_sector_id?: string;
}

// ─── Constants ───────────────────────────────────────────────────────────────

/** Minimum turns on loan before army AI will consider voluntary recall (prevents thrash). */
export const ELITE_LOAN_MIN_DURATION = 6;
/** Hard cap: force recall after this many turns regardless of op status (prevents indefinite loans). */
/** Turns of cooldown between loans. */
export const ELITE_LOAN_COOLDOWN = 4;
/** Fraction of loan-start personnel lost that triggers forced recall. */
export const ELITE_CASUALTY_THRESHOLD = 0.30;
/** Morale floor that triggers forced recall. */
export const ELITE_MORALE_RECALL = 35;
/** Cohesion floor that triggers forced recall. */
export const ELITE_COHESION_RECALL = 25;
/** Fraction of loan-start personnel lost that triggers permanent degradation. */
export const ELITE_DEGRADATION_THRESHOLD = 0.50;
/** Reinforcement rate when returned to army HQ pool. */
export const ELITE_REINFORCEMENT_RATE = 0.50;
/** Bot AI will not auto-assign a brigade more than this many BFS hops away from the requesting corps. */
export const MAX_AUTO_DEPLOY_HOPS = 8;

// ─── Request / tracker types ─────────────────────────────────────────────────

export type ReserveRequestReason =
    | 'offensive_support'   // corps has active op with momentum, wants reinforcement
    | 'defensive_gap'       // sectors under high threat_ratio, understrength
    | 'exploitation'        // corps just captured territory, wants to exploit
    | 'enclave_relief';     // enclave under siege, resilience falling

export type ReserveRequestProvenanceDriver =
    | 'active_operation'
    | 'sector_threat'
    | 'captured_objectives'
    | 'commander_request';

export type ReserveRequestPurpose = 'offensive' | 'defensive';
export type ReserveDecisionOutcome = 'accepted' | 'declined' | 'terminated';

export type EliteRecallReason =
    | 'op_complete'
    | 'need_expired'
    | 'player_recall'
    | 'casualty_threshold'
    | 'morale_collapse'
    | 'cohesion_collapse'
    | 'permanent_degradation'
    /** The brigade was transferred to another corps (corps_reorganisation.ts forced transfer). */
    | 'corps_reorganisation';

export interface ArmyReserveRequest {
    /** Deterministic request ID for player/UI actions. */
    request_id?: string;
    corps_id: string;
    faction: string;
    reason: ReserveRequestReason;
    /** Canonical source that produced this request in army reserve generation. */
    provenance_driver?: ReserveRequestProvenanceDriver;
    /** Explicit commander escalation priority when provenance_driver is commander_request. */
    commander_request_priority?: 'critical' | 'high' | 'medium' | 'low';
    /** Total brigades requested across commander reinforcement signals. */
    commander_request_brigades_needed?: number;
    /** Zone ID at the head of the commander reinforcement request queue. */
    commander_focus_zone_id?: string;
    /** Threat ratio observed when a thin sector triggered this request. */
    sector_threat_ratio?: number;
    /** The defensive-gap sector chosen by the request (breach first; package P2 step 2). */
    sector_id?: string;
    /** Number of brigades assigned to the threatened sector when the request fired. */
    sector_assigned_brigade_count?: number;
    /** Active operation name when reserve support is being driven by a live operation. */
    operation_name?: string;
    /** Active operation phase when reserve support is being driven by a live operation. */
    operation_phase?: string;
    /** Planning sub-phase when an operation is driving pre-execution reserve staging. */
    operation_preparation_sub_phase?: string;
    /** Operation momentum when an execution-phase offensive is driving reserve support. */
    operation_momentum?: number;
    /** Objectives captured by the live operation when exploitation support is being requested. */
    operation_objective_capture_count?: number;
    /** High-level purpose for Army CO review and player readability. */
    purpose?: ReserveRequestPurpose;
    /** Corps CO statement: why this loan is needed right now. */
    why_needed?: string;
    /** Corps CO concept of employment for the elite brigade. */
    how_to_use?: string;
    /** Priority after geographic penalty applied (0–100, or negative = rejected). */
    priority: number;
    /** Priority before geographic penalty. */
    raw_priority: number;
    /** BFS hops from best available brigade to this corps (computed at request time). */
    travel_hops: number;
    turn_requested: number;
    description: string;
    suggested_brigade_id: string | null;
}

export interface ArmyReserveDecisionRecord {
    request_id: string;
    turn: number;
    faction: string;
    corps_id: string;
    brigade_id: string | null;
    outcome: ReserveDecisionOutcome;
    reason: string;
    decided_by: 'army_ai' | 'player';
    purpose: ReserveRequestPurpose;
    why_needed: string;
    how_to_use: string;
}

export interface EliteLoanEpisode {
    /** Sequential episode index within this brigade's tracker (0-based). */
    episode_id: number;
    corps_id: string;
    reason: ReserveRequestReason;
    loan_start_turn: number;
    /** null while loan is still active */
    loan_end_turn: number | null;
    /** null while loan is still active */
    recall_reason: EliteRecallReason | null;
    travel_hops: number;
    personnel_start: number;
    personnel_end: number | null;
    /** personnel_start - personnel_end (updated on close) */
    casualties_taken: number;
    /** Battles fought while on this loan */
    battles_fought: number;
    /** Enemy OSIDs captured while on this loan */
    osids_captured: number;
    /** Estimated KIA inflicted while on this loan */
    kia_inflicted_est: number;
    /** Corps CO request text captured at approval time. */
    request_dialogue?: {
        purpose: ReserveRequestPurpose;
        why_needed: string;
        how_to_use: string;
    };
    /** Army CO decision text captured when approved. */
    approval_dialogue?: {
        decided_by: 'army_ai' | 'player';
        reason: string;
    };
    /**
     * The operation the corps request named (offensive support / exploitation). Written only while
     * LOAN_ATTACH_REQUIRES_REACH is on, where auto-attachment prefers this operation when reachable.
     */
    request_operation_name?: string;
}

export interface EliteBrigadeTracker {
    brigade_id: string;
    total_loans: number;
    total_turns_deployed: number;
    total_battles: number;
    total_casualties_taken: number;
    total_osids_captured: number;
    episodes: EliteLoanEpisode[];
}

// ─── Factory ──────────────────────────────────────────────────────────────────

/** Create initial elite loan state (not on loan, not degraded). */
export function createEliteLoanState(): EliteLoanState {
    return {
        on_loan: false,
        loaned_to_corps: null,
        loan_start_turn: null,
        last_recall_turn: null,
        loan_start_personnel: null,
        permanently_degraded: false,
        current_episode_id: null,
    };
}

/** Create initial tracker for an elite brigade. */
export function createEliteBrigadeTracker(brigadeId: string): EliteBrigadeTracker {
    return {
        brigade_id: brigadeId,
        total_loans: 0,
        total_turns_deployed: 0,
        total_battles: 0,
        total_casualties_taken: 0,
        total_osids_captured: 0,
        episodes: [],
    };
}
