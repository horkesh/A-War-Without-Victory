/**
 * B1→v0.4.1 Event framework: types for trigger/effect and event definitions.
 * Deterministic: no timestamps; random events use caller-provided RNG.
 * v0.4.1: Unified Event Effect System — mechanical effects beyond narrative.
 */

import type { FactionId, GameState } from '../../state/game_state.js';
import { operationExecutedAttackCount } from '../combat/operation_attack_count.js';
import type { EventConstraints } from './event_constraints.js';

/** State-based condition for conditional event triggers. */
export type EventCondition =
    | { type: 'territory_control'; municipality?: string; osid?: string; faction: string; threshold?: number }
    | { type: 'alliance_below'; value: number }
    | { type: 'alliance_above'; value: number }
    /** O1 (audit 14): true when `rbih_hrhb_state.prewar_tension` (absent = 0) is above `value`. */
    | { type: 'alliance_tension_above'; value: number }
    /** B5 A2: true when the RBiH-HRHB war has started (`rbih_hrhb_state.war_started_turn` set), the engine's own record of it. */
    | { type: 'rbih_hrhb_war_started'; value: boolean }
    /**
     * OS-2 (2026-12-11): true once the RBiH-HRHB war has reached a ceasefire or the Washington Agreement.
     * Reads only set-once fields: `rbih_hrhb_state.ceasefire_since_turn` (bilateral_ceasefire.ts, washington_agreement.ts)
     * and `washington_signed`; neither is ever cleared, so the answer never goes back to false.
     */
    | { type: 'rbih_hrhb_ceasefire_reached'; value: boolean }
    | { type: 'faction_controls_municipality'; faction: string; municipality: string; threshold?: number }
    // 'siege_active' retired 2026-11-17 (§6 panel): siege counters are not modelled in 1.0.
    | { type: 'operation_completed'; operation_name_pattern: string; min_attacks?: number }
    | { type: 'operation_attacked'; operation_name_pattern: string; min_attacks?: number }
    | { type: 'and'; conditions: EventCondition[] }
    | { type: 'or'; conditions: EventCondition[] }
    | { type: 'not'; condition: EventCondition }
    // v0.6.0 emergent condition types
    // 'supply_below' / 'supply_above' retired 2026-11-17 (Fable consult 6): they read the faction supply
    // reserve, which is not modelled in 1.0 (supply is connection, not stock). Use `enclave_supply_status`
    // for live supply.
    | { type: 'territory_percentage'; faction: FactionId; comparator: 'above' | 'below'; threshold: number }
    | { type: 'dimension_above'; faction: FactionId; dimension: DimensionId; threshold: number }
    | { type: 'dimension_below'; faction: FactionId; dimension: DimensionId; threshold: number }
    | { type: 'flag_equals'; flag: string; value: string | number | boolean }
    | { type: 'flag_not_set'; flag: string }
    | { type: 'patron_pressure_above'; faction: FactionId; threshold: number }
    | { type: 'war_crimes_above'; faction: FactionId; threshold: number }
    | { type: 'morale_average_below'; faction: FactionId; threshold: number }
    | { type: 'week_since_event'; event_id: string; min_weeks?: number; max_weeks?: number }
    | { type: 'event_fire_count'; event_id: string; min_count?: number; max_count?: number }
    | { type: 'enclave_supply_status'; municipality: string; status: 'adequate' | 'strained' | 'critical' }
    // ─── Ring-1 divergence-event predicates (LANE-NIGHTSHIFT-ROUND2-DIVERGENCE-EVENT-SEEDS) ──
    /** True when state.political.paramilitary_mode equals the given value (defaults to 'rear_pocket' when undefined). Faction-agnostic. */
    | { type: 'paramilitary_mode_equals'; value: 'rear_pocket' | 'offensive' }
    /** RF-PM1: true when the faction's paramilitary deployment count (state.paramilitary_deployment_count) is at most `max` (missing = 0). Per-faction. */
    | { type: 'paramilitary_deployments_at_most'; faction: FactionId; max: number }
    /** Aggregates state.political.enclave_resilience entries via 'max' | 'min' | 'mean' and compares to threshold.
     *  Both bare-number and EnclaveResilienceEntry shapes are read; EnclaveResilienceEntry uses .resilience. */
    | { type: 'enclave_resilience_aggregate'; aggregate: 'max' | 'min' | 'mean'; comparator: 'above' | 'below'; threshold: number }
    /** True when the named numeric event_flag is at least `min` (missing flag treated as 0). Faction-agnostic. */
    | { type: 'flag_at_least'; flag: string; min: number }
    /** Compares an aggregate metric across two factions and (optionally) a static baseline.
     *  metric='officer_quality_avg' aggregates active brigade.officer_quality.
     *  comparator='less_than': require factionA < factionB.
     *  When baseline_drop is set, additionally require (baseline - factionA) >= baseline_drop. */
    | {
        type: 'metric_compare_factions';
        metric: 'officer_quality_avg';
        faction_a: FactionId;
        faction_b: FactionId;
        comparator: 'less_than';
        baseline?: number;
        baseline_drop?: number;
    }
    // ─── LANE-NIGHTSHIFT-CONSEQUENCE-BREADTH (additive Ring 1, faction-agnostic) ──
    /**
     * Alliance-drift predicate. True when current RBiH-HRHB alliance ≤ `value`.
     * Optional `min_recent_drop` additionally requires (canonical_initial − current) ≥ min_recent_drop,
     * where canonical_initial is the implicit alliance baseline of 1.0. Stateless / deterministic.
     * Faction-agnostic in the sense that the alliance is between the two non-RS factions and is
     * the only first-class alliance modeled by the engine.
     */
    | { type: 'alliance_drift'; value: number; min_recent_drop?: number }
    /**
     * Territory-loss window predicate. True when `faction`'s area-weighted share dropped by
     * at least `min_loss_pct` (fractional, e.g. 0.05 = 5%) over the last `window_turns`.
     * Reads `state.turn_summaries[]` (most-recent-first; engine retains last 3 by canon).
     * Returns false when history is shallower than the window (conservative deterministic miss).
     */
    | { type: 'territory_loss_window'; faction: FactionId; min_loss_pct: number; window_turns: number }
    /**
     * Cumulative displaced-in aggregate predicate. True when the faction-aligned cumulative
     * displaced-in count across all municipalities is ≥ `threshold`. Reads
     * `state.displacement.displacement_state[*].displaced_in_by_faction[faction]`.
     * Faction-agnostic predicate; integer comparison; deterministic.
     */
    | { type: 'displaced_in_aggregate'; faction: FactionId; threshold: number }
    /**
     * Fall-1995 E-A5 trigger. True when `faction`'s area-weighted territory share is
     * `at_most` / `at_least` `value` (fractional 0..1). Reads the latest
     * `state.turn_summaries[0].territory_snapshot[faction]` (area-weighted, 0..1).
     * Returns false (conservative miss) when no snapshot exists. Deterministic.
     * Used to gate `us_halts_federation_advance_1995` on RS area-share ≤ 0.51
     * (the Holbrooke 51:49 halt line). Faction-agnostic predicate.
     */
    | { type: 'faction_area_ratio'; faction: FactionId; comparator: 'at_most' | 'at_least'; value: number }
    /**
     * §6 E4 round 3 (Q3). True when the plan record holds a RESOLVED entry for `plan_id`
     * whose answer for `faction` is `response`. Reads
     * `state.military.negotiation.peace_plan_history` (the single source, §6 E3a1 D3), never
     * a card or a pending plan. Used to gate `belgrade_embargo_rs_1994` on the RS rejection
     * of the Contact Group plan. Deterministic (existence check).
     */
    | { type: 'peace_plan_response'; plan_id: string; faction: FactionId; response: 'accepted' | 'rejected' };

/** Trigger: when to consider firing (turn range + optional prerequisites). */
export interface EventTrigger {
    /** Inclusive. Omit for no lower bound. */
    turn_min?: number;
    /** Inclusive. Omit for no upper bound. */
    turn_max?: number;
    /** Require this phase. */
    phase?: 'war';
    /** All listed event IDs must have already fired (checked against fired_event_ids). */
    requires_events?: string[];
    /** State-based condition that must be true for the event to fire. */
    condition?: EventCondition;
}

/** Effect: narrative only (no mechanical mutation). */
export interface EventEffectNarrative {
    kind: 'narrative';
    text: string;
}

/** Effect: morale delta applied to brigades of faction. Clamped [0, 100].
 *  When `affected_corps` is present, the delta is THEATER-SCOPED — applied only to
 *  brigades whose `corps_id` is in the list — so a regional operation (e.g. the western
 *  fall-1995 offensives Sana/Mistral-2) demoralizes only the corps actually in that
 *  theater, not the whole faction (the eastern VRS held historically). Absent → the
 *  legacy faction-wide behavior (byte-identical). */
export interface EventEffectMoraleChange {
    kind: 'morale_change';
    faction: FactionId;
    delta: number;
    affected_corps?: string[];
    /**
     * Optional tag scope (rulings §415): when non-empty, the delta lands only on the faction's
     * active formations whose `tags` include ALL of these. No match: nothing changes. Absent or
     * empty: faction-wide (or `affected_corps`), byte-identical to before.
     */
    target_tags?: string[];
}

/** Effect: cohesion delta applied to all brigades of faction. Clamped [0, 100]. */
export interface EventEffectCohesionChange {
    kind: 'cohesion_change';
    faction: FactionId;
    delta: number;
    /** Optional tag scope, as on `morale_change` (rulings §415). Absent or empty: faction-wide. */
    target_tags?: string[];
}

/** Effect: humanitarian impact (war crimes tracking). */
export interface EventEffectHumanitarianImpact {
    kind: 'humanitarian_impact';
    faction: FactionId;
    war_crimes_delta?: number;
}

/** Effect: patron support delta for faction (§6 E4: positive = the patron's backing rises).
 *  Writes `patron_relationships[faction].support_level`. Pressure toward peace is the
 *  per-turn patron override, not this effect. */
export interface EventEffectPatronSupport {
    kind: 'patron_support';
    faction: FactionId;
    delta: number;
}

/** Effect: RBiH–HRHB alliance value delta. Clamped [-1, 1]. */
export interface EventEffectAllianceChange {
    kind: 'alliance_change';
    delta: number;
}

/** Effect (O1, audit 14): spend the pre-war tension store on the meter. The meter falls by
 *  min(max, share x store) and the same amount leaves the store. Before the earliest war turn the
 *  meter may go no lower than PREWAR_RELEASE_METER_FLOOR (0.22); the rest stays in the store.
 *  Active alliance locks still bound the meter. No-op when the store is empty. */
export interface EventEffectAllianceTensionRelease {
    kind: 'alliance_tension_release';
    share: number;
    max: number;
}

/** Effect (O2, audit 14): ease the pre-war tension store without moving the meter. The store
 *  loses min(amount, store). Used by the historical restraint after Prozor (I6). No-op on an
 *  empty store. */
export interface EventEffectAllianceTensionEase {
    kind: 'alliance_tension_ease';
    amount: number;
}

/** Effect: grant equipment (tanks/artillery) to a faction's best-equipped brigade.
 *  Zero-sum when paired with another faction's loss. Equipment starts degraded. */
export interface EventEffectEquipmentGrant {
    kind: 'equipment_grant';
    faction: FactionId;
    tanks?: number;
    artillery?: number;
    aa_systems?: number;
    /** Municipality to target — equipment goes to a brigade in this municipality if possible. */
    target_municipality?: string;
}

/** Effect: temporary aggression modifier for a faction's doctrine.
 *  Applied as a flat bonus to corps aggression for duration_turns. */
export interface EventEffectAggressionModifier {
    kind: 'aggression_modifier';
    faction: FactionId;
    delta: number;
    duration_turns: number;
}

/** Effect: flip OSID control to a faction. Used for barracks seizures, territorial events. */
export interface EventEffectControlChange {
    kind: 'control_change';
    faction: FactionId;
    osids: string[];
}

// ─── v0.9.0 Consequence System effects (Phase 1 Session 1) ──────────────────
// Writers only in this slice. Consumers land in Phase 1 Session 2.

/** Effect: guerrilla threat in faction's rear-area municipalities.
 *  Brigades stationed in listed munis lose cohesion/morale per turn,
 *  proportional to intensity. Supply routes through the area take a
 *  throughput penalty. Consumer: `guerrilla_attrition` (Session 2). */
export interface EventEffectGuerrillaThreat {
    kind: 'guerrilla_threat';
    faction: FactionId;
    municipalities: string[];
    /** Range [0, 1]. 1 = maximum attrition pressure. */
    intensity: number;
    duration_turns: number;
}

/** Effect: multiplicative modifier on a faction's recruitment pool rate.
 *  Stacks multiplicatively with existing mobilization scales.
 *  Consumer: `ongoing_mobilization` (Session 2). */
export interface EventEffectRecruitmentModifier {
    kind: 'recruitment_modifier';
    faction: FactionId;
    pool_multiplier: number;
    duration_turns: number;
}

/** Effect: faction-scoped multiplicative modifier on combat power.
 *  Mirrors `recruitment_modifier` shape: faction-scoped, multiplicative, time-bounded.
 *  Stacks multiplicatively across simultaneously-active modifiers via the
 *  `getActiveEquipmentQualityMultiplier` reader. Returns 1.0 (no-op) when no
 *  modifier is active for the faction.
 *
 *  Consumed at exactly one site: `computeAttackerPower` and `computeDefenderPower`
 *  in `src/sim/combat/combat_math.ts`, gated `if (eqMult !== 1.0)` so the
 *  arithmetic on the historical (no-event) path is byte-identical.
 *
 *  Models the combat-effectiveness uplift from arms-flow / embargo-lift events
 *  (Iran flights, Croatia weapons pipeline, post-Dayton transition, partial
 *  embargo lift). The "+5 quality" embargo-lift framing in the spec is
 *  interpreted as +5% multiplicative power, since no 0-100 quality score
 *  exists in the engine — see audit
 *  `docs/40_reports/audits/20260504_EQUIPMENT_QUALITY_MODIFIER_SUBSTRATE.md`. */
export interface EventEffectEquipmentQualityModifier {
    kind: 'equipment_quality_modifier';
    faction: FactionId;
    /** Multiplicative on combat power. 1.05 = "+5%". Must be > 0. */
    multiplier: number;
    duration_turns: number;
}

/** Effect: a patron throttles a client's materiel because the client defied it
 *  (patron-defiance panel, 2026-11-17; Systems Manual §7.10.3). Belgrade (RS) or
 *  Zagreb (HRHB) holds back ammunition, fuel, spares and seconded officers, which is
 *  combat effectiveness at the front, for `duration_turns`.
 *
 *  It is the one live material carrier of a defiance answer. Applying it writes one
 *  `equipment_quality_modifiers` entry (the existing combat-power reader, attack and
 *  defence) marked `source: 'patron_supply_cut'`, and one `patron_defiance_supply_cuts`
 *  receipt for the patron panel, consequence ledger and chronicle. It carries a
 *  `multiplier`, never a `delta`, so no bot scorer reads it (bot_response.ts,
 *  political_event_decision.ts) and no hands-off answer can change.
 *
 *  Loader rules (event_loader.ts `validatePatronSupplyCut`): faction RS or HRHB;
 *  0 < multiplier < 1; integer duration >= 1; a non-empty `tag`; response options only,
 *  never the event's historical default; the same option carries a negative patron move
 *  (a `patron_confidence` shift or a `patron_support` cost) for that faction; at most one
 *  material carrier (this, `equipment_quality_modifier` or `recruitment_modifier`) per
 *  option and faction. */
export interface EventEffectPatronSupplyCut {
    kind: 'patron_supply_cut';
    faction: FactionId;
    /** Multiplicative on combat power while active. 0.95 = "-5%". 0 < multiplier < 1. */
    multiplier: number;
    duration_turns: number;
    /** Stable id of the defiance answer (`<event_id>#<option_id>`), written on the receipt. */
    tag: string;
}

/** Effect: pushes operation/doctrine/scope restrictions onto the existing
 *  `state.military.event_constraints` bus (see `event_constraints.ts`).
 *  Consumer path already live — `isOperationBlocked`, `getActiveDoctrineOverride`,
 *  `filterByScope` are called from bot AI. The top-level `duration_turns`
 *  stamps `expires_turn` on every pushed sub-entry, overriding any
 *  per-entry `expires_turn` in the provided `constraint`. */
export interface EventEffectDoctrineConstraint {
    kind: 'doctrine_constraint';
    faction: FactionId;
    constraint: EventConstraints;
    duration_turns: number;
}

/** Effect: suppress new offensive operations for a faction for `duration_turns`.
 *  Models externally-imposed stopping conditions (e.g. Holbrooke's 51:49 halt at
 *  Banja Luka, Oct 1995). Consumer: launch-gate in `sector_offensive.ts` reads
 *  `isFactionOffensiveOpsSuppressed` and refuses to accept new offensive ops.
 *  See `docs/40_reports/proposals/20260523_ENGINE_SYNTHESIS_FALL_1995.md` §3 E-A5. */
export interface EventEffectOffensiveOpsSuppression {
    kind: 'offensive_ops_suppression';
    faction: FactionId;
    duration_turns: number;
    /** Optional human-readable reason for debugging / logs. */
    reason?: string;
}

/** Effect: lock the RBiH-HRHB alliance value at or above a floor, or at or
 *  below a ceiling, for `duration_turns`. Consumer: `alliance_change` handler
 *  clamps incoming deltas against active locks (Session 2). */
export interface EventEffectAllianceLock {
    kind: 'alliance_lock';
    mode: 'floor' | 'ceiling';
    value: number;
    duration_turns: number;
}

/** Effect: runtime additions/removals on a faction's bot strategy objectives.
 *  Merged with static `FACTION_STRATEGIES` at directive-generation time.
 *  Consumer: `bot_strategy` accessor (Session 2). */
export interface EventEffectBotPriorityShift {
    kind: 'bot_priority_shift';
    faction: FactionId;
    add_objectives?: string[];
    remove_objectives?: string[];
    duration_turns: number;
}

/** Effect: append an audit-only annotation to state.military.cost_ledger_annotations.
 *  Read by `buildCostLedger` for narrative surfaces; never drives mechanical effects.
 *  Faction-scoped when `faction` is provided. */
export interface EventEffectCostLedgerAnnotation {
    kind: 'cost_ledger_annotation';
    /** Short stable tag (e.g. 'un_safe_areas_intact'). Used as a key for downstream consumers. */
    tag: string;
    /** Optional human-readable narrative line. */
    text?: string;
    /** Optional subject faction. */
    faction?: FactionId;
}

/** Effect: displace a faction's enclave formations when the enclave falls via
 *  EVENT (Srebrenica/Žepa fall through the event path, not simulated combat).
 *  Formations located on `source_osids` and tagged 'enclave' take `casualty_fraction`
 *  personnel losses (execution-skewed KIA/WIA/MIA, attributed to the event not a
 *  battle) and are either relocated to `destination_osid` at reduced strength
 *  (`reconstitute_as: 'reduced'` — Srebrenica: the column reached Tuzla and reformed)
 *  or removed from the theatre (`reconstitute_as: 'none'` — Žepa: forcible deportation,
 *  ICTY Tolimir IT-05-88/2). Victim-side consequence only; confers NO benefit on the
 *  perpetrator (that faction's costs live on the fall event's other effects — §6:
 *  atrocity is never rewarded). Flag-gated (AWWV_ENCLAVE_COLUMN_DISPLACEMENT, default
 *  OFF => no-op => byte-identical). Ref:
 *  docs/plans/2026-08-05-enclave-column-displacement-and-codex-lane.md; ICTY Krstić
 *  IT-98-33 para 546/68/88. */
export interface EventEffectEnclaveFormationDisplacement {
    kind: 'enclave_formation_displacement';
    faction: FactionId;
    /** OSIDs of the falling enclave; only formations located here AND tagged 'enclave' are affected. */
    source_osids: string[];
    /** Friendly OSID in the formation's own corps AOR where survivors relocate. */
    destination_osid: string;
    /** Fraction of personnel lost, [0,1]. Panel-set within the ICTY Krstić para-546 band (~0.5-0.7 for Srebrenica). */
    casualty_fraction: number;
    /** 'reduced' = survivors relocate and reform at reduced strength; 'none' = removed from theatre (deportation). */
    reconstitute_as: 'reduced' | 'none';
}

export type EventEffect =
    | EventEffectNarrative
    | EventEffectMoraleChange
    | EventEffectCohesionChange
    | EventEffectHumanitarianImpact
    | EventEffectPatronSupport
    | EventEffectAllianceChange
    | EventEffectAllianceTensionRelease
    | EventEffectAllianceTensionEase
    | EventEffectEquipmentGrant
    | EventEffectAggressionModifier
    | EventEffectControlChange
    // v0.9.0 Consequence System
    | EventEffectGuerrillaThreat
    | EventEffectRecruitmentModifier
    | EventEffectEquipmentQualityModifier
    | EventEffectDoctrineConstraint
    | EventEffectAllianceLock
    | EventEffectBotPriorityShift
    | EventEffectCostLedgerAnnotation
    | EventEffectEnclaveFormationDisplacement
    // Fall-1995 mechanic E-A5
    | EventEffectOffensiveOpsSuppression
    // Patron-defiance panel (2026-11-17): the live material cost of defying a patron.
    | EventEffectPatronSupplyCut;

export type EventFutureConsequenceTiming = 'immediate' | 'next_turn' | 'future' | 'endgame';
export type EventFutureConsequenceCertainty = 'guaranteed' | 'conditional' | 'risk';

/** Player-facing branch-visibility metadata for response options.
 *  Diagnostic/UI contract only: evaluators do not use this for gating. */
export interface EventFutureConsequence {
    /** Stable metadata id unique enough for the owning response option. */
    id: string;
    /** Short player-facing summary label. */
    label: string;
    /** When the consequence becomes visible or relevant. */
    timing: EventFutureConsequenceTiming;
    /** How certain the consequence is if this response is chosen. */
    certainty: EventFutureConsequenceCertainty;
    /** Event IDs this response can make available later. Diagnostic metadata only. */
    opens_events?: string[];
    /** Event IDs this response can foreclose later. Diagnostic metadata only. */
    closes_events?: string[];
    /** Flag IDs this response can make available later. Diagnostic metadata only. */
    opens_flags?: string[];
    /** Flag IDs this response can foreclose later. Diagnostic metadata only. */
    closes_flags?: string[];
    /** References to material effect previews or effect-kind summaries. */
    material_effect_refs?: string[];
    /** Player-facing explanation of the branch visibility. */
    explanation: string;
}

/** A player/bot response option for decision events. */
export interface EventResponseOption {
    /** Response identifier, e.g. 'accept', 'reject', 'negotiate'. */
    id: string;
    /** Human-readable button label. */
    label: string;
    /** Optional longer description of consequences. */
    description?: string;
    /** Player-facing marker for historical/default calibration context. */
    historical_marker?: 'historical_default' | 'counterfactual';
    /** Effects applied when this response is chosen. */
    effects: EventEffect[];
    /** Desktop-authored per-unit decoration target; resolved only for generated
     * `decorate_steadfast_*__<formationId>` responses. */
    target_formation_id?: string;
    // v0.6.0 metagame fields
    /** Flags set when this option is chosen. */
    sets_flags?: Record<string, string | number | boolean>;
    /** Strategic dimension shifts applied when chosen. */
    dimension_shifts?: DimensionShift[];
    /** Only appears on Nth+ firing of a recurring event. */
    available_from_fire?: number;
    /** Disappears after Nth firing of a recurring event. */
    unavailable_after_fire?: number;
    /** Bot scoring hint: aggressive commanders prefer positive values. [-1, 1] */
    aggression_affinity?: number;
    /** Bot scoring hint: cautious commanders avoid high risk. [0, 1] */
    risk_level?: number;
    /** Optional player-facing future branch visibility metadata. */
    future_consequences?: EventFutureConsequence[];
    /**
     * Phase B Sub-slice B1 (schema-only) — branch tag identifying the canonical
     * branch state set by this option. Must reference a tag in
     * `event_families.ts` vocabulary. Loader-validated; evaluator does not
     * read this field in B1.
     */
    branch_tag?: string;
    /**
     * Phase B Sub-slice B1 (schema-only) — event ids this response
     * runtime-enables (writes `state.military.enabled_event_ids`).
     *
     * Declared in schema, validated in loader; evaluator wiring lands in
     * Sub-slice B3. Loader enforces dangling-ref, disjointness from
     * `closes_events_runtime`, and alignment with at least one
     * `future_consequences[*].opens_events` entry on the same option.
     */
    enables_events_runtime?: string[];
    /**
     * Phase B Sub-slice B1 (schema-only) — event ids this response
     * runtime-closes (writes `state.military.closed_event_ids`).
     *
     * Declared in schema, validated in loader; evaluator wiring lands in
     * Sub-slice B3 (which also adds `closed_event_ids` to MilitaryState in
     * Sub-slice B2). Loader enforces dangling-ref, disjointness from
     * `enables_events_runtime`, and alignment with at least one
     * `future_consequences[*].closes_events` entry on the same option.
     */
    closes_events_runtime?: string[];
    /**
     * §6 E3a2: the peace-plan answer this option records for the card's responding faction.
     * A card is "routed" when its options declare this field; every option of a routed card
     * declares it, and `null` is an explicit no-write (owen_stoltenberg_plan_1993#accept).
     * evaluate-peace-plans reads it from the catalog for each routed row of
     * `event_decision_log`; the option applier never writes the plan record itself.
     */
    plan_answer?: PlanAnswer | null;
}

/**
 * §6 E3a2 ruling item 2: the one conditional form. The answer is `accepted` when `faction`'s
 * answer to the same plan, as resolved in the same resolution (recorded or fallback), equals
 * `response`; otherwise it is the declared `response` of the plan answer. Used only by
 * hrhb_vance_owen_acceptance_1993#condition_on_arbih_reciprocity.
 */
export interface PlanAnswerAcceptedIf {
    type: 'peace_plan_response';
    plan_id: string;
    faction: FactionId;
    response: 'accepted' | 'rejected';
}

/** §6 E3a2 ruling item 2: the option-level carrier of a side's peace-plan answer. */
export interface PlanAnswer {
    plan_id: string;
    response: 'accepted' | 'rejected';
    accepted_if?: PlanAnswerAcceptedIf;
}

/** Event category for UI display and filtering. */
export type EventCategory = 'military' | 'political' | 'humanitarian' | 'diplomatic' | 'economic' | 'command' | 'territorial';

export interface EventNotificationText {
    headline: string;
    body: string;
}

export type EventNotificationTextByResponse = Record<
    string,
    Partial<Record<FactionId, EventNotificationText>>
>;

export interface EventNotification {
    notification_id: string;
    event_id: string;
    source_faction: FactionId;
    target_faction: FactionId;
    response_id: string;
    surfaced_on_turn: number;
    headline: string;
    body: string;
    consumed: boolean;
}

export interface EventResponseOptionLocalization {
    label?: string;
    description?: string;
}

export interface EventDefinitionLocalization {
    title?: string;
    narrative?: string;
    situation?: string;
    staff_assessment?: string;
    trigger_evidence?: string[];
    historical_source?: string;
    source_note?: string;
    source?: string;
    response_options?: Record<string, EventResponseOptionLocalization>;
    /** Display copy for the notifications sent after a response; overrides by response and recipient. */
    notifications_to_other_factions?: EventNotificationTextByResponse;
}

export interface EventDefinition {
    id: string;
    /** Display title for event UI headline. */
    title?: string;
    /** Narrative text (2-3 sentences, historically accurate, present tense). */
    narrative?: string;
    /** Event category for UI grouping and badge display. */
    category?: EventCategory;
    /** Optional player-facing situation summary for decision dossiers. */
    situation?: string;
    /** Optional authored/player-facing staff assessment for decision dossiers. */
    staff_assessment?: string;
    /** Optional authored/player-facing trigger evidence for decision dossiers. */
    trigger_evidence?: string[];
    /** Optional illustration asset path (relative to assets dir). */
    image?: string;
    trigger: EventTrigger;
    /** Primary effect (required). */
    effect: EventEffect;
    /** Additional effects applied alongside the primary effect. */
    effects?: EventEffect[];
    /**
     * When set, event is probabilistic: fire with this probability [0,1] using rng().
     * When omitted, event fires when trigger matches (historical).
     */
    probability?: number;
    /** If true, event can fire only once (tracked via fired_event_ids on state). Default: false. */
    once?: boolean;
    /**
     * Allow this automatic, once-only event to observe prerequisite receipts written
     * by the primary event wave in the same turn. Evaluated in one non-recursive
     * post-primary snapshot; loader validation forbids pressure and response options.
     */
    same_turn_requires_events?: boolean;
    /** Player choice options. When present, each affected faction must respond. */
    response_options?: EventResponseOption[];
    /** Explicit response option id used as the historical/default calibration path. */
    historical_default_response_id?: string;
    /** Explicit response option id used as non-historical staff advice for abstract decisions. */
    staff_recommended_response_id?: string;
    /** Canonical faction that must respond to this event (bot auto-respond path).
     *  Explicit over soft convention. When absent, fallback chain in evaluate_events.ts applies.
     *  Phase 3 hardening: author new events with this field set. */
    responding_faction?: FactionId;
    /** When true, blocks turn advance until the player responds. */
    requires_player_response?: boolean;
    /** How bot factions auto-respond. */
    bot_response_logic?: 'accept_first' | 'reject_all' | 'capital_based' | 'capital_weighted' | 'historical' | 'personality_weighted' | 'strategic_weighted';
    /** Authored informational notifications shown to non-source factions after a response resolves. */
    notifications_to_other_factions?: EventNotificationTextByResponse;
    /**
     * Who may see this event's acknowledgement notice (read-model/UI only; evaluators ignore it): `'all'`, or the list of
     * factions whose player is shown it. Absent means the default rule of `src/ui/map/data/eventAudience.ts`: a `csq_*`
     * consequence notice whose effect (else trigger) names exactly one faction is shown only to that faction, every other
     * notice to all. Authored only where the rule cannot settle a case (a public event keyed to one faction, a notice
     * both sides of an agreement must see, one side's internals in a war event); each ruling carries its panel record.
     */
    audience?: 'all' | FactionId[];
    /**
     * Optional authored display localizations. Read-model/UI only; evaluators ignore it.
     * `localizations.en` is the English display copy for strings the engine persists:
     * `title` is copied into `turn_summaries[].events_fired` and notification text into
     * `pending_event_notifications`, both inside the hashed save. Correcting such a string in
     * place would move the save hash, so the corrected English lives here and the UI prefers
     * it (see `src/ui/map/data/eventDisplayCopy.ts`).
     */
    localizations?: Record<string, EventDefinitionLocalization>;
    // v0.6.0 metagame fields (all optional for backward compat)
    /** Pressure system config: readiness counter with increment/decay. */
    pressure?: PressureConfig;
    /** Voluntary desktop-action cap/cooldown. The natural event evaluator ignores this field. */
    action_cadence?: ActionCadenceConfig;
    /** Recurrence model: how many times this event can fire. */
    recurrence?: RecurrenceConfig;
    /** Flags set on fire (before player choice). */
    sets_flags?: Record<string, string | number | boolean>;
    /** Strategic dimension shifts on fire (before player choice). */
    dimension_shifts?: DimensionShift[];
    // `auto_resolve_turns` retired 2026-11-17: nothing in the engine auto-resolves an unanswered decision
    // after N turns (the loader rejects the field).
    /**
     * Lower = fires first when multiple events trigger. Default 100.
     * Priority tiers: 1=fire-or-miss anchors (single-turn windows),
     * 10=cascade prerequisites, 20=cascade consequents,
     * 50=major political, 100=default.
     */
    priority?: number;
    /** Only one event per mutex group fires per turn. */
    mutex_group?: string;
    /** Tags for querying/filtering. */
    tags?: string[];
    /** Chain: firing this event unlocks these event IDs for evaluation. */
    enables_events?: string[];
    /** ICTY/BB citation for historical grounding. */
    historical_source?: string;
    /** Optional compact source note for player-facing dossiers. */
    source_note?: string;
    /** Optional alternate source field for imported/authored event packets. */
    source?: string;
    /**
     * Phase B Sub-slice B1 (schema-only) — opt-in gate. When true, the event
     * only fires if its id is in `state.military.enabled_event_ids`.
     *
     * Default `false`. Sub-slice B1 introduces this as a presentation-only
     * flag: NO evaluator gating change in B1; the eligibility short-circuit
     * lands in Sub-slice B3. Loader rejects unreachable gates (no opener
     * anywhere in catalog).
     */
    requires_enabled?: boolean;
    /**
     * O2 (audit 14): an engine flag that gates this row at load time
     * (`resolveEngineFlagRows`, src/sim/early_war/alliance_onset_incidents.ts). OFF: the row
     * is dropped before validation. ON: the row is kept, or replaces `replaces_event_id`.
     */
    engine_flag?: string;
    /** O2 (audit 14): with `engine_flag` ON, this row takes this id and its catalog place. */
    replaces_event_id?: string;
    /**
     * Phase B Sub-slice B1 (schema-only) — branch family classification for
     * diagnostics. Vocabulary in `event_families.ts`. Loader does not
     * enforce membership of `family` in the section arrays (worksheets use
     * worksheet-derived slugs beyond the branch-tag set); the field is
     * surfaced by taxonomy diagnostics in later sub-slices.
     */
    family?: string;
    /**
     * Phase B Sub-slice B1 (schema-only) — source standard tier per packet
     * §5. Required by the modal-readiness gate when `historical_source` is
     * asserted; loader only validates the enum shape in B1.
     */
    source_tier?:
        | 'icty_icj_un'
        | 'agreement_text'
        | 'balkan_battlegrounds'
        | 'corroborated_participant'
        | 'design_counterfactual'
        | 'pending';
    /**
     * Phase B Sub-slice B1 (schema-only) — authored emergence class per packet
     * §2.2. Finished modal-ready rows must not be
     * `'legacy_calendar_pending_conversion'`; loader only validates the
     * enum shape in B1.
     */
    emergence_class?:
        | 'incident'
        | 'pressure'
        | 'threshold'
        | 'duration'
        | 'compound'
        | 'exogenous'
        | 'legacy_calendar_pending_conversion';
    /**
     * §6 E3b (ruling 2026-11-17): whether this war-crimes row's firing is an incident its side
     * AUTHORIZED in play. `true` counts each firing in `authoredWarCrimeIncidents`
     * (`authored_war_crimes.ts`); `false` keeps it in the historical record only. Required on a
     * row that books a `war_crimes_delta` and whose trigger or prerequisites read a flag a
     * response option writes (or a `paramilitary_*` condition); allowed on no other row
     * (`validateWarCrimeAuthorship`, event_loader.ts). An authored row may not carry a negative
     * `international_standing` shift. Option-level `war_crimes_delta` is always authored.
     */
    authored_by_choice?: boolean;
}

/** A pending decision awaiting player response. Stored on MilitaryState. */
export interface PendingEventDecision {
    event_id: string;
    event_title: string;
    /** Authored player-facing narrative copied from EventDefinition when present. */
    narrative?: string;
    /** Authored category copied from EventDefinition when present. */
    category?: EventCategory;
    /** Authored player-facing situation summary copied from EventDefinition when present. */
    situation?: string;
    /** Authored/player-facing staff assessment copied from EventDefinition when present. */
    staff_assessment?: string;
    /** Authored/player-facing trigger evidence copied from EventDefinition when present. */
    trigger_evidence?: string[];
    /** Authored historical citation copied from EventDefinition when present. */
    historical_source?: string;
    /** Authored compact source note copied from EventDefinition when present. */
    source_note?: string;
    /** Authored alternate source field copied from EventDefinition when present. */
    source?: string;
    turn_fired: number;
    response_options: EventResponseOption[];
    /** Which faction must respond. */
    faction: FactionId;
    /** If true, the player must resolve this decision before advancing the turn. */
    requires_player_response?: boolean;
    /** Explicit historical/default option id for modal display, when authored. */
    historical_default_response_id?: string;
    /** Explicit non-historical staff recommendation option id for modal display, when authored. */
    staff_recommended_response_id?: string;
    /** Sparse authored notification text carried until the player resolves this decision. */
    notifications_to_other_factions?: EventNotificationTextByResponse;
}

export interface FiredEvent {
    id: string;
    text: string;
}

export type Rng = () => number;

// ══════════════════════════════════════════════════════════════════════════════
// v0.6.0 Metagame Types
// ══════════════════════════════════════════════════════════════════════════════

/** The six strategic dimensions that track faction reputation and position. */
export type DimensionId =
    | 'military_credibility'
    | 'territorial_legitimacy'
    | 'international_standing'
    | 'patron_confidence'
    | 'internal_cohesion'
    | 'negotiating_leverage';

/** A single dimension's value: base (computed from state) + event modifier (from choices). */
export interface StrategicDimension {
    base_value: number;
    event_modifier: number;
    effective_value: number;
}

/** A shift to a strategic dimension, applied by events or response options. */
export interface DimensionShift {
    faction: FactionId;
    dimension: DimensionId;
    delta: number;
}

/** Pressure system config on an EventDefinition. */
export interface PressureConfig {
    /** Readiness increment per turn while conditions hold. */
    base_rate: number;
    /** Readiness value at which the event fires. */
    threshold: number;
    /** Readiness decay per turn when conditions lapse. */
    decay_rate: number;
    /** Situational rate adjustments. */
    modifiers?: PressureModifier[];
}

/** A conditional rate modifier for the pressure system. */
export interface PressureModifier {
    condition: EventCondition;
    rate_bonus: number;
}

/** Recurrence model for events that fire multiple times. */
export interface RecurrenceConfig {
    /** Maximum number of times this event can fire. */
    max_fires: number;
    /** Minimum turns between firings. */
    cooldown_turns: number;
    /** How stakes change on each recurrence. */
    escalation: 'static' | 'escalating' | 'deteriorating';
}

/**
 * Cap/cooldown metadata for a player-initiated desktop action.
 *
 * Kept distinct from `recurrence`: action handlers consume this contract,
 * while `evaluateEvents` continues to apply `once` to the row's natural
 * occurrence and never uses this field to manufacture another decision.
 */
export interface ActionCadenceConfig {
    /**
     * Lifetime cap on player-initiated fires. Optional: without it the action is renewable and
     * limited by `cooldown_turns` alone (renewable gestures, Fable consult 1 appendix D).
     */
    max_fires?: number;
    /** Minimum turns between player-initiated fires (positive when `max_fires` is absent). */
    cooldown_turns: number;
    /** How stakes change on each fire. */
    escalation: 'static' | 'escalating' | 'deteriorating';
}

/** Check if trigger matches current state (deterministic). */
export function triggerMatches(def: EventDefinition, state: GameState, currentTurn: number): boolean {
    const t = def.trigger;
    if (t.turn_min != null && currentTurn < t.turn_min) return false;
    if (t.turn_max != null && currentTurn > t.turn_max) return false;
    if (t.phase != null && state.meta.phase !== t.phase) return false;
    if (t.requires_events != null && t.requires_events.length > 0) {
        const firedIds = state.military.fired_event_ids ?? [];
        if (!t.requires_events.every(id => firedIds.includes(id))) return false;
    }
    // State-based condition check
    if (t.condition) {
        if (!evaluateCondition(t.condition, state)) return false;
    }
    return true;
}

/** Evaluate a state-based condition against current game state. */
export function evaluateCondition(condition: EventCondition, state: GameState): boolean {
    switch (condition.type) {
        case 'territory_control': {
            const pc = state.political?.political_controllers ?? {};
            if (condition.osid) {
                return pc[condition.osid] === condition.faction;
            }
            if (condition.municipality) {
                const threshold = condition.threshold ?? 0.5;
                const munOsids = Object.keys(pc).filter(osid => osid.includes(`:${condition.municipality}:`));
                if (munOsids.length === 0) return false;
                const controlled = munOsids.filter(osid => pc[osid] === condition.faction).length;
                return (controlled / munOsids.length) >= threshold;
            }
            return false;
        }
        case 'alliance_below':
            return (state.political?.war_alliance_rbih_hrhb ?? 1.0) < condition.value;
        case 'alliance_above':
            return (state.political?.war_alliance_rbih_hrhb ?? 1.0) > condition.value;
        case 'alliance_tension_above':
            return (state.political?.rbih_hrhb_state?.prewar_tension ?? 0) > condition.value;
        case 'rbih_hrhb_war_started':
            return (state.political?.rbih_hrhb_state?.war_started_turn != null) === condition.value;
        case 'rbih_hrhb_ceasefire_reached': {
            const rhs = state.political?.rbih_hrhb_state;
            const reached = rhs?.ceasefire_since_turn != null || rhs?.washington_signed === true;
            return reached === condition.value;
        }
        case 'faction_controls_municipality': {
            const pc2 = state.political?.political_controllers ?? {};
            const threshold2 = condition.threshold ?? 0.5;
            const munOsids2 = Object.keys(pc2).filter(osid => osid.includes(`:${condition.municipality}:`));
            if (munOsids2.length === 0) return false;
            const controlled2 = munOsids2.filter(osid => pc2[osid] === condition.faction).length;
            return (controlled2 / munOsids2.length) >= threshold2;
        }
        case 'operation_completed': {
            // True when a completed operation in operation_history matches the pattern.
            // operation_history holds AARs only for operations that have ended, so any
            // matching entry is by definition "completed". The pattern is matched as a
            // case-sensitive substring against both operation_id and operation_name so
            // authors can target either the canonical id or the display name. Existence
            // check → order-independent → deterministic.
            const history = state.operation_history;
            if (!history || history.length === 0) return false;
            const pattern = condition.operation_name_pattern;
            for (const aar of history) {
                if (!aar) continue;
                if ((aar.total_attacks ?? 0) < (condition.min_attacks ?? 0)) continue;
                if (aar.operation_id?.includes(pattern)) return true;
                if (aar.operation_name?.includes(pattern)) return true;
            }
            return false;
        }
        case 'operation_attacked': {
            // True once a matching operation has executed at least `min_attacks`
            // (floor 1) attacks, whether it is still live or has ended. Live ops are
            // read from corps_command active_operations using the same attack
            // counters the AAR later copies (axis sum, else the op-level counter);
            // those counters reset to 0 when execution starts, so a planned-only op
            // never qualifies. Ended ops use the AAR total; player-halted ops (which
            // write no AAR) use the attack count kept on their halted_op_record.
            // Existence check → order-independent → deterministic.
            const pattern = condition.operation_name_pattern;
            const minAttacks = Math.max(1, condition.min_attacks ?? 1);
            for (const aar of state.operation_history ?? []) {
                if (!aar || (aar.total_attacks ?? 0) < minAttacks) continue;
                if (aar.operation_id?.includes(pattern)) return true;
                if (aar.operation_name?.includes(pattern)) return true;
            }
            for (const corps of Object.values(state.military?.corps_command ?? {})) {
                for (const op of corps?.active_operations ?? []) {
                    if (op?.name?.includes(pattern) && operationExecutedAttackCount(op) >= minAttacks) return true;
                }
                for (const halted of corps?.halted_op_record ?? []) {
                    if ((halted?.executed_attacks ?? 0) < minAttacks) continue;
                    if (halted.operation_id?.includes(pattern)) return true;
                    if (halted.op_name?.includes(pattern)) return true;
                }
            }
            return false;
        }
        case 'and':
            return condition.conditions.every(c => evaluateCondition(c, state));
        case 'or':
            return condition.conditions.some(c => evaluateCondition(c, state));
        case 'not':
            return !evaluateCondition(condition.condition, state);
        case 'territory_percentage': {
            const pc = state.political?.political_controllers ?? {};
            const allOsids = Object.keys(pc);
            const factionOsids = allOsids.filter(osid => pc[osid] === condition.faction);
            const pct = allOsids.length > 0 ? factionOsids.length / allOsids.length : 0;
            return condition.comparator === 'above' ? pct >= condition.threshold : pct < condition.threshold;
        }
        case 'dimension_above': {
            const dims = state.military.negotiation?.strategic_dimensions?.[condition.faction];
            const dim = dims?.[condition.dimension];
            return (dim?.effective_value ?? 50) >= condition.threshold;
        }
        case 'dimension_below': {
            const dims = state.military.negotiation?.strategic_dimensions?.[condition.faction];
            const dim = dims?.[condition.dimension];
            return (dim?.effective_value ?? 50) < condition.threshold;
        }
        case 'flag_equals': {
            const flags = state.military.event_flags ?? {};
            return flags[condition.flag] === condition.value;
        }
        case 'flag_not_set': {
            const flags = state.military.event_flags ?? {};
            return !(condition.flag in flags);
        }
        case 'patron_pressure_above': {
            const pr = state.military.negotiation?.patron_relationships?.[condition.faction];
            return (pr?.override_authority ?? 0) >= condition.threshold;
        }
        case 'war_crimes_above': {
            const cap = state.military.negotiation?.capital?.[condition.faction];
            return (cap?.war_crimes_events ?? 0) >= condition.threshold;
        }
        case 'morale_average_below': {
            const formations = state.military?.formations ?? {};
            const factionBrigades = Object.values(formations)
                .filter((f) => f.faction === condition.faction && f.kind === 'brigade' && f.status === 'active');
            if (factionBrigades.length === 0) return false;
            const avgMorale = factionBrigades.reduce((sum, f) => sum + (f.morale ?? 50), 0) / factionBrigades.length;
            return avgMorale < condition.threshold;
        }
        case 'week_since_event': {
            const lastFired = state.military.event_last_fired_turn?.[condition.event_id];
            if (lastFired == null) return false;
            const weeksSince = (state.meta?.turn ?? 0) - lastFired;
            if (condition.min_weeks != null && weeksSince < condition.min_weeks) return false;
            if (condition.max_weeks != null && weeksSince > condition.max_weeks) return false;
            return true;
        }
        case 'event_fire_count': {
            const count = state.military.event_fire_counts?.[condition.event_id] ?? 0;
            if (condition.min_count != null && count < condition.min_count) return false;
            if (condition.max_count != null && count > condition.max_count) return false;
            return true;
        }
        case 'enclave_supply_status': {
            // Check if any OSID in target municipality has supply at or worse than target status
            const supplyByOsid = state.political?.last_supply_state_by_osid;
            if (!supplyByOsid) return false;
            const SUPPLY_SEVERITY: Record<string, number> = { adequate: 0, strained: 1, critical: 2 };
            const targetSeverity = SUPPLY_SEVERITY[condition.status] ?? 0;
            for (const osid of Object.keys(supplyByOsid)) {
                if (osid.split(':')[1] !== condition.municipality) continue;
                const osidSeverity = SUPPLY_SEVERITY[supplyByOsid[osid]] ?? 0;
                if (osidSeverity >= targetSeverity) return true;
            }
            return false;
        }
        case 'paramilitary_mode_equals': {
            // Per-brigade `paramilitary_mode` lives on BrigadeFormation. The aggregate
            // "current authorized mode" is: 'offensive' if any active formation has
            // paramilitary_mode='offensive', else 'rear_pocket'. Faction-agnostic.
            const formations = state.military?.formations ?? {};
            let anyOffensive = false;
            for (const fid of Object.keys(formations).sort()) {
                const f = formations[fid];
                if (!f || f.status !== 'active') continue;
                if (f.paramilitary_mode === 'offensive') { anyOffensive = true; break; }
            }
            const mode: 'rear_pocket' | 'offensive' = anyOffensive ? 'offensive' : 'rear_pocket';
            return mode === condition.value;
        }
        case 'paramilitary_deployments_at_most': {
            // RF-PM1: how many paramilitary sweeps the faction has actually deployed
            // (state.paramilitary_deployment_count, written by paramilitary_sweep.ts).
            // A missing entry means none.
            const deployed = state.paramilitary_deployment_count?.[condition.faction] ?? 0;
            return deployed <= condition.max;
        }
        case 'enclave_resilience_aggregate': {
            const er = state.political?.enclave_resilience;
            if (!er) return false;
            const ids = Object.keys(er).sort();
            if (ids.length === 0) return false;
            const values: number[] = [];
            for (const id of ids) {
                const entry = er[id];
                if (entry == null) continue;
                const v = typeof entry === 'number' ? entry : entry.resilience;
                if (typeof v === 'number' && !Number.isNaN(v)) values.push(v);
            }
            if (values.length === 0) return false;
            let agg: number;
            if (condition.aggregate === 'max') agg = values.reduce((a, b) => a > b ? a : b, values[0]);
            else if (condition.aggregate === 'min') agg = values.reduce((a, b) => a < b ? a : b, values[0]);
            else agg = values.reduce((s, v) => s + v, 0) / values.length;
            return condition.comparator === 'above' ? agg > condition.threshold : agg < condition.threshold;
        }
        case 'flag_at_least': {
            const flags = state.military.event_flags ?? {};
            const raw = flags[condition.flag];
            const num = typeof raw === 'number' ? raw : (typeof raw === 'boolean' ? (raw ? 1 : 0) : 0);
            return num >= condition.min;
        }
        case 'metric_compare_factions': {
            const formations = state.military?.formations ?? {};
            const sortedIds = Object.keys(formations).sort();
            const collect = (faction: FactionId): number => {
                const vals: number[] = [];
                for (const fid of sortedIds) {
                    const f = formations[fid];
                    if (!f || f.faction !== faction || f.status !== 'active' || f.kind !== 'brigade') continue;
                    if (typeof f.officer_quality === 'number') vals.push(f.officer_quality);
                }
                if (vals.length === 0) return Number.NaN;
                return vals.reduce((s, v) => s + v, 0) / vals.length;
            };
            const a = collect(condition.faction_a);
            const b = collect(condition.faction_b);
            if (Number.isNaN(a) || Number.isNaN(b)) return false;
            if (condition.comparator !== 'less_than') return false;
            if (!(a < b)) return false;
            if (condition.baseline != null && condition.baseline_drop != null) {
                if (!((condition.baseline - a) >= condition.baseline_drop)) return false;
            }
            return true;
        }
        case 'alliance_drift': {
            const current = state.political?.war_alliance_rbih_hrhb ?? 1.0;
            if (!(current <= condition.value)) return false;
            if (condition.min_recent_drop != null) {
                // Canonical initial alliance value is 1.0; treat as the implicit baseline.
                const drop = 1.0 - current;
                if (!(drop >= condition.min_recent_drop)) return false;
            }
            return true;
        }
        case 'territory_loss_window': {
            const summaries = state.turn_summaries ?? [];
            if (summaries.length === 0) return false;
            // turn_summaries are stored most-recent-first; index 0 = latest.
            const latest = summaries[0];
            const latestSnap = latest.territory_snapshot?.[condition.faction];
            if (latestSnap == null) return false;
            // Pick the oldest entry inside the window, falling back to oldest available.
            const windowIdx = Math.min(condition.window_turns, summaries.length - 1);
            if (windowIdx <= 0) return false;
            const past = summaries[windowIdx];
            const pastSnap = past.territory_snapshot?.[condition.faction];
            if (pastSnap == null) return false;
            const loss = pastSnap - latestSnap;
            return loss >= condition.min_loss_pct;
        }
        case 'displaced_in_aggregate': {
            const dispMap = state.displacement?.displacement_state;
            if (!dispMap) return false;
            let total = 0;
            for (const munId of Object.keys(dispMap).sort()) {
                const ds = dispMap[munId];
                const byFaction = ds?.displaced_in_by_faction;
                if (!byFaction) continue;
                const v = byFaction[condition.faction];
                if (typeof v === 'number' && Number.isFinite(v)) total += v;
            }
            return total >= condition.threshold;
        }
        case 'peace_plan_response': {
            // §6 E4 round 3 (Q3): the plan record, resolved entries only.
            return (state.military?.negotiation?.peace_plan_history ?? []).some((entry) => (
                entry.plan_id === condition.plan_id
                && entry.resolved
                && entry.responses?.[condition.faction] === condition.response
            ));
        }
        case 'faction_area_ratio': {
            // Fall-1995 E-A5: area-weighted territory share from the latest turn summary.
            // turn_summaries are stored most-recent-first; index 0 = latest snapshot.
            const summaries = state.turn_summaries ?? [];
            if (summaries.length === 0) return false;
            const snap = summaries[0].territory_snapshot?.[condition.faction];
            if (typeof snap !== 'number' || !Number.isFinite(snap)) return false;
            return condition.comparator === 'at_most'
                ? snap <= condition.value
                : snap >= condition.value;
        }
        default:
            return true;
    }
}
