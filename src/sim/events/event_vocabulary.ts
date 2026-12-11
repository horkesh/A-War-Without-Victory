/**
 * Canonical event semantic vocabulary shared by runtime loaders and diagnostics.
 * Additive event kinds or condition predicates must be registered here before
 * catalog rows can load.
 */

export const VALID_EVENT_FACTIONS = ['RBiH', 'RS', 'HRHB'] as const;

export const KNOWN_EVENT_EFFECT_KINDS = [
    'aggression_modifier',
    'alliance_change',
    'alliance_lock',
    // O1 (audit 14, §564): spends the pre-war tension store (alliance_prewar_tension.ts).
    'alliance_tension_release',
    // O2 (audit 14): eases the store without moving the meter (I6 restraint).
    'alliance_tension_ease',
    'bot_priority_shift',
    'cohesion_change',
    'control_change',
    'cost_ledger_annotation',
    'doctrine_constraint',
    'enclave_formation_displacement',
    'equipment_grant',
    'equipment_quality_modifier',
    'guerrilla_threat',
    'humanitarian_impact',
    'morale_change',
    'narrative',
    // 'negotiation_capital' retired (§6 E2, 2026-11-17): it wrote into raw
    // NegotiationBreakdown counters under dimension names that never existed there,
    // so every catalog use was a silent no-op. Strategic-dimension effects are
    // authored as `dimension_shifts`; the loader now rejects the old kind.
    'offensive_ops_suppression',
    // §6 E4 (2026-11-17): renamed from 'patron_pressure'. One semantics, SUPPORT:
    // a positive delta means the patron's material and political backing rises
    // (`patron_relationships[faction].support_level`). Pressure toward peace is the
    // per-turn patron override (state/patron_pressure.ts), which keeps its name, as
    // does the `patron_pressure_above` condition that reads it. The loader rejects
    // the old kind name.
    'patron_support',
    // Patron-defiance panel (2026-11-17): a defiance answer's one live material
    // carrier (combat power for N weeks plus a patron-panel receipt). Rules in
    // event_loader.ts `validatePatronSupplyCut`.
    'patron_supply_cut',
    'recruitment_modifier',
] as const;

export const KNOWN_EVENT_CONDITION_TYPES = [
    'alliance_above',
    'alliance_below',
    'alliance_drift',
    // O1 (audit 14, §564): reads rbih_hrhb_state.prewar_tension.
    'alliance_tension_above',
    'and',
    'dimension_above',
    'dimension_below',
    'displaced_in_aggregate',
    'enclave_resilience_aggregate',
    'enclave_supply_status',
    'event_fire_count',
    'faction_area_ratio',
    'faction_controls_municipality',
    'flag_at_least',
    'flag_equals',
    'flag_not_set',
    'metric_compare_factions',
    'morale_average_below',
    'not',
    'operation_attacked',
    'operation_completed',
    'or',
    'paramilitary_deployments_at_most',
    'paramilitary_mode_equals',
    'patron_pressure_above',
    // §6 E4 round 3 (Q3): reads negotiation.peace_plan_history (resolved entries).
    'peace_plan_response',
    // OS-2 (2026-12-11): set-once record that the RBiH-HRHB war reached a ceasefire or Washington.
    'rbih_hrhb_ceasefire_reached',
    'rbih_hrhb_war_started',
    'territory_control',
    'territory_loss_window',
    'territory_percentage',
    'war_crimes_above',
    'week_since_event',
] as const;

export const VALID_EVENT_FACTION_SET = new Set<string>(VALID_EVENT_FACTIONS);
export const KNOWN_EVENT_EFFECT_KIND_SET = new Set<string>(KNOWN_EVENT_EFFECT_KINDS);
export const KNOWN_EVENT_CONDITION_TYPE_SET = new Set<string>(KNOWN_EVENT_CONDITION_TYPES);
