import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const PHASE_1_FILES = [
    'src/state/game_state.ts',
    'src/state/serialize.ts',
    'src/state/validateGameState.ts',
    'src/state/displacement.ts',
    'src/state/supply_reserves.ts',
];

const PHASE_2_COMBAT_BATCH_4_FILES = [
    'src/sim/combat/army_co_lifecycle.ts',
    'src/sim/combat/army_co_roster_data.ts',
    'src/sim/combat/army_co_roster_loader.ts',
    'src/sim/combat/attack_casualty_distribution.ts',
    'src/sim/combat/combat_estimate.ts',
];

const PHASE_2_COMBAT_BATCH_5_FILES = [
    'src/sim/combat/combat_math.ts',
    'src/sim/combat/faction_progression.ts',
    'src/sim/combat/operation_casualty_attribution.ts',
    'src/sim/combat/warlord_friction.ts',
];

const PHASE_2_COMBAT_BATCH_7_FILES = [
    'src/sim/combat/attack_history_recording.ts',
    'src/sim/combat/commander/briefing.ts',
    'src/sim/combat/exhaustion.ts',
    'src/sim/combat/militia_garrison.ts',
    'src/sim/combat/osid_graph_analysis.ts',
];

const PHASE_2_COMBAT_BATCH_8_FILES = [
    'src/sim/combat/brigade_movement_query.ts',
];

const PHASE_2_COMBAT_BATCH_9_FILES = [
    'src/sim/combat/bot_brigade_eval_attack.ts',
];

const PHASE_2_COMBAT_BATCH_10_FILES = [
    'src/sim/combat/hv_integration.ts',
    'src/sim/combat/sector_splitting.ts',
];

const PHASE_2_COMBAT_BATCH_11_FILES = [
    'src/sim/combat/brigade_home_return.ts',
    'src/sim/combat/brigade_movement.ts',
    'src/sim/combat/brigade_front_distribution.ts',
];

const PHASE_2_COMBAT_BATCH_12_FILES = [
    'src/sim/combat/subsegment_assignment.ts',
];

const PHASE_2_COMBAT_BATCH_13_FILES = [
    'src/sim/combat/ongoing_mobilization.ts',
];

const PHASE_2_COMBAT_BATCH_14_FILES = [
    'src/sim/combat/jna_phantom_brigades.ts',
];

const PHASE_2_COMBAT_BATCH_15_FILES = [
    'src/sim/combat/army_reserve_system.ts',
];

const PHASE_2_COMBAT_BATCH_16_FILES = [
    'src/sim/combat/army_order_interpretation.ts',
];

const PHASE_2_COMBAT_BATCH_17_FILES = [
    'src/sim/combat/attack_retreat_displacement.ts',
];

const PHASE_2_COMBAT_BATCH_19_FILES = [
    'src/sim/combat/bot_brigade_ai_osid.ts',
    'src/sim/combat/bot_brigade_eval_front.ts',
    'src/sim/combat/officer_system.ts',
    'src/sim/combat/operation_preparation.ts',
    'src/sim/combat/osid_column_movement.ts',
];

const PHASE_2_COMBAT_BATCH_20_FILES = [
    'src/sim/combat/attack_resolution_osid.ts',
    'src/sim/combat/commander/emit.ts',
    'src/sim/combat/commander/plan.ts',
];

const PHASE_2_COMBAT_BATCH_18_FILES = [
    'src/sim/combat/battle_resolution.ts',
    'src/sim/combat/combat_predictor.ts',
    'src/sim/combat/commander/force_eval.ts',
    'src/sim/combat/corps_operation_readiness.ts',
    'src/sim/combat/front_emergence.ts',
];

const PHASE_3_EARLY_WAR_BATCH_39_FILES = [
    'src/sim/bot/simple_general_bot.ts',
    'src/sim/early_war/authority_degradation.ts',
    'src/sim/early_war/militia_emergence.ts',
];

const PHASE_3_EARLY_WAR_BATCH_40_FILES = [
    'src/sim/early_war/control_flip.ts',
    'src/sim/early_war/control_strain.ts',
    'src/sim/early_war/pool_population.ts',
];

const PHASE_4_SCENARIO_BATCH_41_FILES = [
    'src/scenario/combat_causality.ts',
    'src/scenario/oob_early_war_entry.ts',
];

const PHASE_6_WARROOM_BATCH_42_FILES = [
    'src/ui/warroom/components/FactionOverviewPanel.ts',
    'src/ui/warroom/components/IvpBreakdownModal.ts',
    'src/ui/warroom/components/NewspaperModal.ts',
    'src/ui/warroom/components/ReportsModal.ts',
    'src/ui/warroom/components/warroom_utils.ts',
    'src/ui/warroom/data/war_data_extractor.ts',
];

const SIM_NON_COMBAT_BATCH_43_FILES = [
    'src/sim/codex/dynamic_section_builder.ts',
    'src/sim/compile_turn_summary.ts',
    'src/sim/consolidation_scoring.ts',
    'src/sim/events/evaluate_events.ts',
    'src/sim/local_truces.ts',
];

// Batch 44 lists only the files that are FULLY clean across all
// inventory categories. desktop_sim.ts, corps_dialogue.ts, and
// political_control_init.ts retain non-FactionId-cast escapes (as_unknown
// state-shape widenings + JSON.parse(...) as unknown loader guards) that
// are out of scope for this lane per the safe-slice stop-gates.
const STATE_SIM_DESKTOP_BATCH_44_FILES = [
    'src/sim/negotiation/compute_combat_effective.ts',
    'src/sim/turn_phases/early_war_phases.ts',
    'src/state/assignable_front_segments.ts',
    'src/state/seed_organizational_penetration_from_control.ts',
];

const WAR_PIPELINE_BATCH_45_FILES = [
    'src/sim/turn_phases/war_phases.ts',
];

const WAR_PHASES_NON_NULL_TAIL_FILES = [
    'src/sim/turn_phases/war_phases.ts',
];

const STATE_BATCH_46_FILES = [
    'src/state/displacement.ts',
    'src/state/displacement_takeover.ts',
    'src/state/supply_reserves.ts',
];

const PHASE_2_COMBAT_BATCH_47_FILES = [
    'src/sim/combat/paramilitary_sweep.ts',
    'src/sim/combat/sector_offensive.ts',
    'src/sim/combat/sector_building.ts',
    'src/sim/combat/supply_condition.ts',
];

const PHASE_5_ADAPTER_BATCH_48_FILES = [
    'src/ui/map/data/GameStateAdapter.ts',
];

const AI_COMMANDER_BATCH_49_FILES = [
    'src/sim/ai_commander/response_parser.ts',
];

// Batch C (Strict-Null schema-boundary lane, 2026-05-21): each of the twelve
// files in scope had its `as_unknown_casts` count driven to zero. Per-file
// slice constants pin the floor so future edits cannot silently regress.
// Plan: docs/plans/2026-05-20-strict-null-schema-boundary-validation-plan.md
const BATCH_C_SECTOR_OFFENSIVE_LAUNCH_HELPERS_FILES = [
    'src/sim/combat/sector_offensive_launch_helpers.ts',
];
const BATCH_C_VALIDATE_GAME_STATE_FILES = [
    'src/state/validateGameState.ts',
];
const BATCH_C_REPLAY_FRAME_SUMMARY_FILES = [
    'src/sim/replay/replay_frame_summary.ts',
];
const BATCH_C_WAR_DISPATCHES_FILES = [
    'src/sim/ai_commander/war_dispatches.ts',
];
const BATCH_C_DESKTOP_SIM_FILES = [
    'src/desktop/desktop_sim.ts',
];
const BATCH_C_COLLECT_BRIEFING_FILES = [
    'src/sim/briefing/collect_briefing.ts',
];
const BATCH_C_SERIALIZE_FILES = [
    'src/state/serialize.ts',
];
const BATCH_C_POLITICAL_CONTROL_INIT_FILES = [
    'src/state/political_control_init.ts',
];
const BATCH_C_OOB_LOADER_FILES = [
    'src/scenario/oob_loader.ts',
];
const BATCH_C_SCENARIO_LOADER_FILES = [
    'src/scenario/scenario_loader.ts',
];
const BATCH_C_WAR_TIMELINE_FILES = [
    'src/state/war_timeline.ts',
];
const BATCH_C_BRIGADE_TEMPORAL_EMIT_FILES = [
    'src/scenario/brigade_temporal_emit.ts',
];

const POST_BATCH_C_UNKNOWN_TAIL_FILES = [
    'src/scenario/scenario_runner.ts',
    'src/sim/ai_commander/prompt_builder.ts',
    'src/ui/map/components/AutonomyPanel.tsx',
    'src/ui/map/components/SituationTab.tsx',
    'src/ui/map/components/icons/Icon.tsx',
    'src/ui/map/components/warroom/AdvanceTurnModal.tsx',
    'src/ui/map/desktop/useIPC.ts',
    'src/ui/map/scripts/debugLoadSave.ts',
    'src/ui/warroom/ClickableRegionManager.ts',
];

const VALIDATE_FORMATIONS_AS_ANY_TAIL_FILES = [
    'src/validate/formations.ts',
];

const VALIDATE_MILITIA_POOLS_AS_ANY_TAIL_FILES = [
    'src/validate/militia_pools.ts',
];

const VALIDATE_END_STATE_AS_ANY_TAIL_FILES = [
    'src/validate/end_state.ts',
];

const VALIDATE_FRONT_SEGMENTS_AS_ANY_TAIL_FILES = [
    'src/validate/front_segments.ts',
];

const VALIDATE_FRONT_STATE_AS_ANY_TAIL_FILES = [
    'src/validate/front_posture.ts',
    'src/validate/front_posture_regions.ts',
    'src/validate/front_pressure.ts',
];

const UI_CORPS_FRONT_LINES_AS_ANY_TAIL_FILES = [
    'src/ui/map/map/builders/buildCorpsFrontLinesGeoJSON.ts',
];

const UI_MAP_NON_NULL_TAIL_FILES = [
    'src/ui/map/map/MapContainer.tsx',
    'src/ui/map/map/builders/buildCorpsFrontLinesGeoJSON.ts',
];

const SAFE_UNKNOWN_TAIL_FILES = [
    'src/sim/ai_commander/corps_dialogue.ts',
    'src/sim/negotiation/scoring.ts',
];

const VALIDATE_FACTIONS_SUPPLY_RIGHTS_AS_ANY_TAIL_FILES = [
    'src/validate/factions.ts',
    'src/validate/supply_rights.ts',
];

const LOW_RISK_AS_ANY_LEAF_FILES = [
    'src/map/front_regions.ts',
    'src/sim/economy/smuggling_routes.ts',
    'src/sim/events/strategic_dimensions.ts',
    'src/sim/early_war/alliance_update.ts',
    'src/state/territorial_valuation.ts',
    'src/state/political_control_init.ts',
    'src/ui/map/data/diplomacyView.ts',
];

const UI_WINDOW_BRIDGE_AS_ANY_TAIL_FILES = [
    'src/ui/map/App.tsx',
    'src/ui/map/components/SidePickerOverlay.tsx',
];

const BOT_RESPONSE_INTERACTION_LAYER_AS_ANY_TAIL_FILES = [
    'src/sim/events/bot_response.ts',
    'src/ui/map/map/interactionLayerConfig.ts',
];

const CLI_POLITICAL_SIDE_MAPKIT_AS_ANY_TAIL_FILES = [
    'src/cli/mapkit_validate.ts',
    'src/cli/sim_formations.ts',
    'src/cli/sim_generate_formations.ts',
    'src/cli/sim_militia.ts',
    'src/cli/sim_negcap.ts',
    'src/cli/sim_phase5_check.ts',
    'src/cli/sim_set_posture.ts',
    'src/cli/sim_set_posture_region.ts',
];

const CORE_SINGLETON_AS_ANY_TAIL_FILES = [
    'src/state/serialize.ts',
    'src/state/validateGameState.ts',
    'src/sim/turn_phases/war_phase_negotiation_steps.ts',
    'src/sim/turn_phases/war_phases.ts',
];

const AI_SETTINGS_PANEL_AS_ANY_TAIL_FILES = [
    'src/ui/map/components/AiSettingsPanel.tsx',
];

const CLI_FRONT_STATE_AS_ANY_TAIL_FILES = [
    'src/cli/sim_front_state.ts',
];

const POLITICAL_CONTROL_AUDIT_CLI_AS_ANY_TAIL_FILES = [
    'src/cli/phaseD0_political_control_inputs_audit.ts',
    'src/cli/phaseE4_null_political_control_diagnosis.ts',
];

const CLI_TREATY_AS_ANY_TAIL_FILES = [
    'src/cli/sim_treaty.ts',
];

const UI_WARROOM_DIPLOMACY_STRICT_NULL_TAIL_FILES = [
    'src/ui/warroom/map_viewer_app.ts',
    'src/ui/map/components/DiplomacyOverview.tsx',
];

const EVENT_EFFECTS_LOADED_STATE_UNKNOWN_TAIL_FILES = [
    'src/sim/events/apply_effects.ts',
    'src/ui/map/__mocks__/loadedGameState.ts',
];

const FORCE_READINESS_AS_ANY_TAIL_FILES = [
    'src/ui/map/components/army_hq/ForceReadiness.tsx',
];

const SUPPLY_INTELLIGENCE_AS_ANY_TAIL_FILES = [
    'src/ui/map/components/army_hq/SupplyIntelligence.tsx',
];

const OPS_MAP_AS_ANY_TAIL_FILES = [
    'src/ui/map/components/ops_modal/OpsMap.tsx',
];

const PHASE_D2_SETTLEMENT_RECONCILE_AS_ANY_TAIL_FILES = [
    'src/cli/phaseD2_settlement_count_reconcile_audit.ts',
];

const PHASE_D3_TRACE_MISSING_CENSUS_AS_ANY_TAIL_FILES = [
    'src/cli/phaseD3_trace_missing_census_settlements.ts',
];

const PHASE_F0_NULL_CONTROL_AS_ANY_TAIL_FILES = [
    'src/cli/phaseF0_null_political_control_settlements_report.ts',
];

const PHASE_F1_UNKNOWN_CONTROL_AS_ANY_TAIL_FILES = [
    'src/cli/phaseF1_unknown_control_behavior_audit.ts',
];

const PHASE_F2_CONTROLSTATUS_AS_ANY_TAIL_FILES = [
    'src/cli/phaseF2_controlstatus_migration_audit.ts',
];

const PHASE_F4_UNKNOWN_ATTRIBUTION_AS_ANY_TAIL_FILES = [
    'src/cli/phaseF4_unknown_control_attribution_audit.ts',
];

const SIM_RUN_CLI_AS_ANY_TAIL_FILES = [
    'src/cli/sim_run.ts',
];

const MAP_CONTAINER_AS_ANY_TAIL_FILES = [
    'src/ui/map/map/MapContainer.tsx',
];

const WARROOM_MOCK_STATE_STRICT_NULL_TAIL_FILES = [
    'src/ui/warroom/warroom.ts',
];

const VERDICT_SCREEN_CODEX_UNKNOWN_TAIL_FILES = [
    'src/ui/map/components/VerdictScreen.tsx',
];

const SCENARIO_RUNNER_AS_ANY_TAIL_FILES = [
    'src/scenario/scenario_runner.ts',
];

const SIM_SCENARIO_AS_ANY_TAIL_FILES = [
    'src/cli/sim_scenario.ts',
];

const PHASE3A_AB_HARNESS_AS_ANY_TAIL_FILES = [
    'src/cli/phase3a_ab_harness.ts',
];

const PHASE3ABC_AUDIT_HARNESS_AS_ANY_TAIL_FILES = [
    'src/cli/phase3abc_audit_harness.ts',
];

const SAVE_MIGRATION_AS_ANY_TAIL_FILES = [
    'src/state/save_migration.ts',
];

const RUNTIME_NON_NULL_ASSERTION_TAIL_FILES = [
    'src/scenario/anomaly_detector.ts',
    'src/scenario/scenario_runner.ts',
    'src/sim/negotiation/counter_offer_generator.ts',
    'src/state/displacement_takeover.ts',
];

const RUNTIME_NON_NULL_ASSERTION_TAIL_2_FILES = [
    'src/sim/combat/sector_offensive.ts',
    'src/sim/turn_phases/war_phase_negotiation_steps.ts',
    'src/sim/war_stories.ts',
    'src/state/displacement_state_utils.ts',
];

const RUNTIME_NON_NULL_ASSERTION_TAIL_3_FILES = [
    'src/sim/combat/commander_march_correction.ts',
    'src/sim/combat/paramilitary_sweep.ts',
];

const RUNTIME_NON_NULL_ASSERTION_TAIL_4_FILES = [
    'src/sim/formation_spawn.ts',
];

const RECRUITMENT_ENGINE_NON_NULL_TAIL_FILES = [
    'src/sim/recruitment_engine.ts',
];

const PHASE3C_EXHAUSTION_GATING_NON_NULL_TAIL_FILES = [
    'src/sim/pressure/phase3c_exhaustion_collapse_gating.ts',
];

const SUPPLY_RESERVES_NON_NULL_TAIL_FILES = [
    'src/state/supply_reserves.ts',
];

const DISPLACEMENT_NON_NULL_TAIL_FILES = [
    'src/state/displacement.ts',
];

const TREATY_APPLY_NON_NULL_TAIL_FILES = [
    'src/state/treaty_apply.ts',
];

// The Phase 5 GameStateAdapter tail is closed for inventory-counted escapes.
// The historical Batch 48 list below records the former retained sites:
//   - 1 JSON entry boundary at L401 (`json: unknown` → `any`)
//   - 4 `Record<string, unknown>` field widenings at L551/607/665/736
//     (f.ops, f.combat_summary, f.brigade_history × 2 — load-bearing for
//     downstream free-form property access through the FormationRecord
//     `Record<string, unknown>` boundary)
//   - 2 multi-branch ternary widenings at L934 + L2278 (`activeOps` /
//     `opsArray` joining a typed-array branch with a `[singleton]` branch)
//   - 1 JSON-import baseline cast at L2916 (`historicalBaseline as any`
//     to bypass structural mismatch with the `HistoricalBaseline` interface
//     across a JSON resolve)
//   - 2 UI-local literal-union `FactionId` casts at L1842 + L1863 — the
//     UI `FactionId` in `src/ui/map/data/types.ts:8` is the literal union
//     `'RS' | 'RBiH' | 'HRHB' | null` and SHADOWS the engine
//     `FactionId = string` alias from `src/state/game_state.ts:45`; the
//     `string` source value (`ENCLAVE_UI_DEFINITIONS[i].faction`) does not
//     structurally match the literal union without the cast.
const ACCEPTED_PHASE_5_ADAPTER_BATCH_48_REMAINING = 0;

const ESCAPE_CATEGORIES = [
    'as_factionid_casts',
    'as_unknown_casts',
    'as_any_casts',
    'non_null_assertions_dot',
    'non_null_assertions_index',
] as const;

const ACCEPTED_PHASE_1_REMAINING_ESCAPE_HATCHES = 25;

type EscapeCategory = typeof ESCAPE_CATEGORIES[number];

interface InventoryCategory {
    counts_by_file?: Record<string, number>;
}

interface StrictNullInventory {
    counts: Record<string, number>;
    categories: Record<string, InventoryCategory>;
    optional_field_domains: {
        total: number;
        domain_counts: Record<string, number>;
        unknown_justifications: unknown[];
    };
    optional_field_interfaces: {
        interfaces: Array<{
            interface: string;
            domain: string;
            count: number;
            fields: string[];
        }>;
    };
}

function phaseCount(inventory: StrictNullInventory, category: EscapeCategory, files: readonly string[]): number {
    const countsByFile = inventory.categories[category]?.counts_by_file ?? {};
    return files.reduce((sum, file) => sum + (countsByFile[resolve(file)] ?? 0), 0);
}

// The diagnostic recursively scans the repository. Its result is immutable for the lifetime
// of this test module, so all assertions share one inventory rather than repeating the same
// filesystem and parser work 91 times.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const STRICT_NULL_DIAGNOSTIC = require('../tools/diagnostics/strict_null_inventory.cjs') as {
    buildInventory: (rootDir: string) => StrictNullInventory;
};
const CURRENT_INVENTORY = STRICT_NULL_DIAGNOSTIC.buildInventory(process.cwd());

describe('strict null inventory progress', () => {
    it('pins the optional GameState contract domain floor after current escape closeout', () => {
        const current = CURRENT_INVENTORY;

        // TG activation (commit 0b681ffe, flags default-ON) added +5 optional GameState fields in
        // the `sim` domain (TG/Army-HQ/OG-promotion state: e.g. ArmyHqOperation.tg_id,
        // CorpsOperation.{army_hq_op_id,tg_commander_officer_id,op_kind_donor_policy},
        // MilitaryState.{tg_recent_compositions,tg_formations_by_corps,og_promotions,army_hq_*},
        // FormationState.{tg_recovery_suppressed_until_turn,tg_donations_this_scenario}), so
        // 482 → 487 / sim 312 → 317; then +1 → 488 / sim 318 for the new optional
        // CorpsOperation.army_hq_telemetry_snapshot (AAR Army-HQ telemetry sidecar snapshotted
        // at beginRecovery so finalizeOperationAAR can emit it after TG dissolution — #48,
        // telemetry-only, behaviorally hash-neutral on territory/anchors). The as_unknown_casts (3) and non_null_assertions_dot (7)
        // escape hatches live in src/ui/map/data/backTheOfficer.ts (TG-UI surfacing, commit
        // 9fede550 — predates this activation); they are existing accepted UI-layer hatches.
        // Free War Phase 0 (decision_mode de-railroad) added +1 optional GameState
        // field in the `state` domain (GameStateMeta.decision_mode, an optional
        // 'historical' | 'emergent' in src/state/game_state.ts), so 488 → 489 /
        // state 162 → 163. Unset = historical = byte-identical baseline; the field
        // gates the bot event-decision scorer (emergent) vs the historical railroad.
        // Free War Phase 4 (author-new-op, #67) added +12 optional GameState fields:
        //   - AuthoredOpDef (new interface, classifyDomain → `state` via game_state.ts
        //     path): axes, sector_id, staging_osid, target_settlements, tempo,
        //     min_attack_outcome, schwerpunkt_osid, artillery_preparation,
        //     planning_duration = +9 state.
        //   - CorpsCommandState (classifyDomain → `sim` via /Corps/): pending_authored_op,
        //     authored_op_rejection = +2 sim.
        //   - CorpsOperation (classifyDomain → `sim` via /Corps|Operation/):
        //     authored_by_player = +1 sim.
        // So 489 → 501 / state 163 → 172 / sim 318 → 321. All OPTIONAL → absent in
        // old saves and all headless scenarios → byte-identical baseline by construction.
        // STOP-OP presidential lever (Presidential Command Model slice 1/N) added +2
        // optional GameState fields on CorpsCommandState (classifyDomain → `sim` via
        // /Corps/): pending_op_halt, halted_op_record. So 501 → 503 / sim 321 → 323.
        // Both OPTIONAL → absent in old saves and all headless scenarios → byte-identical
        // baseline by construction (apply-op-halts early-outs when none staged).
        // REQUEST-OP presidential lever (Presidential Command Model slice 2/N) added +3
        // optional GameState fields (all classifyDomain → `sim`):
        //   - CorpsCommandState (via /Corps/): pending_op_directive, op_directive_rejection = +2 sim.
        //   - CorpsOperation (via /Corps|Operation/): requested_by_president = +1 sim.
        // So 503 → 506 / sim 323 → 326. All OPTIONAL → absent in old saves and all headless
        // scenarios → byte-identical baseline by construction (inject-op-directive early-outs
        // when none staged).
        // REPLACE-CO presidential lever (Presidential Command Model slice 3/N) added +2
        // optional GameState fields on CorpsCommandState (classifyDomain → `sim` via
        // /Corps/): pending_co_replacement, co_replacement_record. So 506 → 508 / sim 326 → 328.
        // Both OPTIONAL → absent in old saves and all headless scenarios → byte-identical
        // baseline by construction (apply-co-replacements early-outs when none staged).
        // Patron-defiance consequence-receipt (Slice 4a) added +1 optional GameState field
        // on MilitaryState (classifyDomain → `sim` via /Military/): patron_defiance_supply_cuts.
        // So 508 → 509 / sim 328 → 329. OPTIONAL append-only → absent in old saves and all
        // headless/historical scenarios (written only inside decision_mode === 'emergent' on a
        // non-zero cut) → byte-identical baseline by construction.
        // B7 Sarajevo lifeline substrate (PR #271) added +1 optional GameState field on
        // SarajevoState (classifyDomain → `state` via game_state.ts path): `lifeline`
        // (SiegeLifelineState). So 507 → 508 / state 172 → 173. OPTIONAL + re-derived each
        // turn → absent on every flag-OFF run (ENABLE_SARAJEVO_LIFELINE default-OFF) and on
        // legacy saves → byte-identical baseline by construction (40w bb0462f4d37dab2d / 188w
        // 0abca945388ddb59 unchanged). No new type-escape cast: as_factionid_casts / as_any_casts /
        // as_unknown_casts / non_null_assertions all UNCHANGED — this bump is purely the
        // optional-field ratchet recording the contract-mandated new persisted field.
        // Command-friction lane: +1 optional field `command_friction_record` on
        // CorpsCommandState (game_state.ts:819, sim domain). So 508 → 509 / sim
        // 327 → 328. OPTIONAL + written ONLY by the two player-only apply paths
        // (replace-CO / force-op consequences) → absent on every headless/historical
        // run → byte-identical baseline by construction (40w bb0462f4d37dab2d / 188w
        // 0abca945388ddb59 unchanged).
        // Dayton build P1-3 (#277): +2 optional GameState-reachable fields
        // (peace_dysfunction_index / entity_autonomy_index on the Dayton/verdict path —
        // post-w188, so 40w/52w byte-identical) → 509→511 / derived 8→10. +1 as_unknown:
        // one contained JSON-import double-cast `osidAreas as unknown as OsidAreaData`
        // (package_area_resolver.ts), the established typed-JSON-import idiom (joins the
        // existing 3). non_null_assertions / as_factionid / as_any UNCHANGED.
        // FORCE-LAUNCH patron-cost lane (#327): +1 optional field
        // `force_launch_consequence_applied` on CorpsOperation (game_state.ts, sim domain) —
        // the one-shot guard that marks an op's force-launch-over-objection patron cost as
        // charged. So 511 → 512 / sim 328 → 329. OPTIONAL + set ONLY on the player-only
        // force-launch apply path (was_force_launched is never set on the bot/headless path)
        // → absent on every headless/historical run → byte-identical baseline by construction
        // (40w 235c61f408dc3d95 unchanged). No new type-escape: the apply step narrows via an
        // `if (!cmd ...) continue` guard, so as_factionid / as_unknown / as_any /
        // non_null_assertions are ALL UNCHANGED — this bump is purely the optional-field ratchet.
        // VRS contain-posture lane (#339): +1 optional field
        // `last_contained_osids_by_faction` on PoliticalState (game_state.ts → `state`
        // domain via the "Political" interface-name match). So 512 → 513 / state 173 → 174.
        // OPTIONAL + written ONLY when `AWWV_VRS_CONTAIN_POSTURE` is enabled (the war_phases
        // compute block early-skips via `if (isVrsContainPostureEnabled())`, and the §6
        // strangle-not-capture posture is default-OFF) → absent on every headless/historical
        // run → byte-identical baseline by construction (40w 235c61f408dc3d95 unchanged). No
        // new type-escape: the contain build's new src code (contain_posture_gate.ts /
        // enclave_resilience.ts / commander/plan.ts / war_phases.ts compute block) uses the
        // `'RS'` string literal, NOT an `as FactionId` cast, so as_factionid (still 1) /
        // as_unknown / as_any / non_null_assertions are ALL UNCHANGED — this bump is purely
        // the optional-field ratchet recording the contract-mandated new persisted field.
        // R5 persistence classification (#448): `sector_intel` moved optional -> required
        // on MilitaryState, so 529 -> 528 optional GameState fields (checked separately
        // below via optional_fields_game_state). Two unrelated lanes landed +2
        // as_factionid_casts in the same window, both guarded narrowing helpers, not
        // unguarded widenings: `canonicalPlayerFaction()` in
        // src/sim/events/realized_consequence_receipts.ts checks
        // `CANONICAL_FACTIONS.includes(value as FactionId)` before returning the cast value
        // or `null`; generateWrappedSlides.ts:400 casts only inside
        // `if (VALID_FACTION_IDS.has(playerFaction))`. So as_factionid 1 -> 3. R1's seamless
        // map-transition build (19b2f80ca7) added +1 as_unknown_casts: DataLoader.ts:59's
        // `Reflect.get(target, property, readonlyMap) as unknown` inside a read-only Map
        // Proxy `get` trap — the standard cast-through-unknown Proxy-typing idiom, not a
        // widened escape. So as_unknown 4 -> 5. as_any / non_null_assertions UNCHANGED.
        expect(current.counts).toMatchObject({
            as_factionid_casts: 3,
            as_unknown_casts: 5,
            as_any_casts: 0,
            non_null_assertions_dot: 7,
            non_null_assertions_index: 0,
            // A2 close-out (#71): +1 optional field `StateMeta.dayton_close_out` (the
            // default-off scenario flag arming the Dayton terminal verdict). state domain,
            // player/scenario-gated → byte-identical when unset. 513→514 / state 174→175.
            // Displacement v36 (per-OSID flow tally): +1 optional field
            // `DisplacementDomainState.displacement_flows_by_osid[].by_ethnicity` (the
            // optional per-OSID per-ethnicity breakdown inside the new read-model substrate).
            // state domain; read-model only → calibration byte-identical. 514→515 / state 175→176.
            // Robustness audit P1-B (task #95): +1 optional field
            // `MilitaryState.event_effect_anomalies` (append-only diagnostic log of REJECTED
            // non-finite event-effect payloads; writer recordNonFiniteEffectAnomaly in
            // apply_effects.ts). sim domain (/Military/ match). Written ONLY when an effect
            // carries a NaN/±Infinity payload — never on hand-authored finite historical data
            // → absent on every calibration run → byte-identical baseline by construction.
            // 515→516 / sim 329→330. No new type-escape casts.
            // War-weariness Chronicle #402: +1 optional field
            // `PoliticalState.war_weariness_band_first_reached` (the OBSERVATIONAL
            // first-crossing turn anchor per faction/FEEL-band, recorded by
            // recordWarWearinessBandCrossings in src/state/exhaustion.ts). state domain
            // (PoliticalState → "Political" interface match). Written ONLY once a faction
            // crosses a band; PURELY OBSERVATIONAL (no sim code reads it → control/
            // territory/ops byte-identical). Absent on a steady-only/legacy save → the
            // no-crossing path is byte-identical. The 40w final save gains this anchor
            // once crossings occur (a clean, honest ratchet of newly-realized info, NOT a
            // behavior change). No new type-escape casts (uses sorted localeCompare, the
            // 'strained'|'cracking'|'collapsing' literals, and the WarWearinessBand alias).
            // 516→517 / state 176→177.
            // Command-anchor polish (#records-command): +1 optional field
            // `FormationState.hq_osid` (command-only operational HQ anchor for corps/army HQ
            // drilldowns). sim domain; display/drilldown metadata only. It does not imply
            // tactical field presence and is absent-safe via existing location fallback, so
            // calibration stays byte-identical when unset. 517->518 / sim 330->331. No new
            // type-escape casts.
            // Pre-planned op satisfaction trace: +1 optional field
            // `MilitaryState.preplanned_operations_satisfied_by_start`, an observability-only
            // list of pre-planned operations already satisfied at scenario injection. sim domain;
            // no sim reader consumes it for behavior, so absent legacy saves and non-satisfied
            // injections remain byte-identical. 518->519 / sim 331->332. No new type-escape casts.
            // Command Authority political-income lane (#474): +4 optional fields on
            // CommandAuthority (`reserve`, `reserve_max`, `last_recovery`,
            // `last_recovery_source`). state domain; player-faction gated in war_phases and
            // absent on headless/historical saves, so calibration baselines remain
            // byte-identical. 519->523 / state 177->181. No new type-escape casts.
            // Paramilitary request/decision receipts preserve their authored mode.
            // +2 optional sim fields; no new type escapes.
            // RS 52-week operation telemetry adds deterministic per-objective battle
            // counters to OperationAxis and CorpsOperation. +2 optional sim fields;
            // legacy saves remain absent-safe and no type escapes are required.
            // R3 canonical TG exhaustion adds two optional, omit-empty sim fields:
            // `TacticalGroup.last_exhaustion_tick_turn` prevents a duplicate tick at the
            // two canonical execution chokepoints, and
            // `ArmyHqOperation.recovery_started_turn` owns the exact four-turn cap tail.
            // Schema 36 keeps legacy saves absent-safe; both fields are deterministic and
            // add no type escape. The inventory classifies TacticalGroup as sim and
            // ArmyHqOperation as state: 527->529 / sim 336->337 / state 181->182.
            // R5 persistence classification (#448) + R4 Phase 1 Records receipt land in the
            // same window: MilitaryState's `corps_front_sectors` and `sector_intel` move
            // optional -> required (sim domain, -2), while StateMeta gains +1 optional field
            // `proposal_decision_history` (the durable Records receipt for resolved ordinary
            // autonomy proposals, state domain). Net 529->528 / sim 337->335 / state 182->183.
            // Brčko-corridor investigation: StateMeta gains +2 optional fields,
            // `embargo_offensive_gate_enabled` and `firepower_deficit_penalty_enabled`
            // (both default-off scenario flags; the embargo gate throttles offensive-op
            // launch eligibility off the RBiH arms-embargo phase, the firepower-deficit
            // penalty reduces attacker power when assaulting a heavy-weapons-equipped
            // defender with negligible heavy weapons of its own, turn-175-gated). state
            // domain, absent on every run unless the owning scenario sets the flag ->
            // calibration byte-identical when unset. 528->530 / state 183->185. No new
            // type-escape casts.
            // D-selection persistence (#72): +1 optional SettlementState field,
            // `legitimacy_state`, stores the deterministic legitimacy classification used
            // by the retained two-turn selection window. State domain; legacy saves remain
            // absent-safe. 530->531 / state 185->186. No new type-escape casts.
            // Reason-code instrumentation (item 3): +1 optional OperationAxis field,
            // `launch_blocker_detail`, which records WHICH predicate refused an axis
            // behind a `zero_eligible_axis` verdict. Written only under
            // `AWWV_DEBUG_REASON_CODES=axis_reject`, so it is absent from every default
            // run and the save hash is unmoved (verified: 188w reproduces
            // final_state_hash 8bb624ebafa7a925 with all eight run artifacts
            // byte-identical to the reference run). 531->532 / state 186->187.
            // ONLY +1, DELIBERATELY: the nested `AxisRejectionBrigadeFact` fields are
            // declared REQUIRED-WITH-NULL rather than optional precisely so a single
            // gated diagnostic does not cost six entries against this floor — see the
            // type's own comment in game_state.ts. No new type-escape casts.
            // Triggered-operation sequence preservation: +1 optional CorpsOperation field,
            // `preserve_objective_sequence`. The flag is authored only on historical
            // triggered operations whose sequential route must retain its prefix; legacy
            // and ordinary/pre-planned operations remain absent-safe. 532->533 / sim 336->337.
            // Launch-to-order causal harness: +2 optional OperationAxis fields,
            // `launch_readiness_detail` and `order_generation_details`. Both are
            // observation-only and written exclusively under
            // `AWWV_DEBUG_REASON_CODES=axis_reject`; default saves omit both keys.
            // Their nested fact fields are required-with-null to keep the ratchet
            // limited to these two gated containers. 533->535 / sim 337->339.
            // Consolidation sweep (2026-08-25): +1 optional field
            // `GameStateMeta.consolidation_sweep_enabled` (game_state.ts → `state` domain).
            // Lets the paramilitary sweep target contiguous enemy villages in municipalities a
            // faction already controls, not only isolated pockets — the 1992 upper-Drina
            // village-clearing mechanism the engine had no way to represent. OPTIONAL and
            // DEFAULT OFF: the scenario flag is not set on apr1992_definitive_188w, and
            // collectConsolidationCandidates is reached only via
            // `state.meta?.consolidation_sweep_enabled === true` → absent on every headless
            // /historical run → byte-identical baseline by construction (n293 reproduces
            // n290's 4714d66780640887). No new type-escape: the candidate builder narrows via
            // `if (!controller || controller === faction) continue` and reuses
            // getFactionOrganizationScore, so as_factionid (3) / as_unknown (5) / as_any (0) /
            // non_null_assertions (7) are ALL UNCHANGED — this bump is purely the
            // optional-field ratchet. So 535 → 536 / state 186 → 187.
            // Probe handoff (commits df42faa86 + 33d5844a2): +3 optional sim fields.
            // SectorIntelRecord.{own_stable_key,enemy_stable_key} preserve content-based
            // sector identity across positional renumbering; CorpsOperation.occupies_on_victory
            // declares whether a victory holds ground. All three are legacy-save-safe and add
            // no type escapes. So 536 → 539 / sim 339 → 342.
            // RE P2A removes two obsolete, writerless CorpsOperation fields:
            // `dig_in_on_halt` and `halt_delay_turns_remaining`.
            // No compatibility reader or replacement state is introduced: unknown keys in old
            // saves remain ignored by ordinary structural loading, while current serialization
            // can no longer emit either field. So 539 → 537 / sim 342 → 340.
            // Queued-operation movement ownership: +2 optional sim fields,
            // BrigadeMovementOrder.owner and BrigadeMovementState.owner. Untagged
            // legacy/player/recall/loan movement remains protected; only unified
            // bot routing writes `bot_discretionary`. So 537 → 539 / sim 340 → 342.
            // Authored local-operation viability: +1 optional CorpsOperation field,
            // `minimum_viable_participants`. It persists the catalog's explicit floor so
            // lifecycle reevaluation cannot silently restore the generic two-brigade
            // default. Absent legacy operations retain that default. So 539 → 540 /
            // sim 342 → 343, with no type escape.
            // 540 -> 543, and the +3 is fully attributed rather than blanket-blessed.
            // Measured on the base commit e24ec2e15 this counter already read 542: +2
            // from two unrelated lanes that landed in the same window without moving the
            // pin. The remaining +1 is `MilitiaPoolState.wounded_pending?`, added by the
            // militia casualty-persistence lane (schema v38) so a pool that has taken
            // militia losses can report wounded awaiting return to `available`.
            // as_any / as_factionid / as_unknown / non_null_assertions are ALL unchanged
            // at 0 / 3 / 5 / 7 — this bump is purely the optional-field ratchet, with no
            // new type escape. All three land in the `sim` domain (343 -> 346); `state`
            // is unchanged at 187, because classifyDomain routes MilitiaPoolState by its
            // interface-name rule rather than by the file it lives in.
            // April-1994 operation calibration adds three absent-safe operation fields on
            // top of the mainline 543 count: all-axis synchronization, assembly floors,
            // and per-objective forward floors. 543 -> 546; no type escapes.
            // ENGINE-HEALTH B3 (2026-09-19) adds +2: `tg_formation_decline` on
            // `OperationAxis` and on `CorpsOperation` — the reason-code record for a
            // declined Tactical Group augmentation, replacing the retired
            // `insufficient_donation` launch blocker. Both are OPTIONAL and written ONLY
            // under `AWWV_DEBUG_REASON_CODES=tg_formation`, so they are absent on every
            // default run and on every legacy save; the save hash is unmoved by
            // construction (`whenReasonCodeTopic` spreads an empty object when the topic
            // is off, so the keys are absent rather than present-and-null). 546 -> 548.
            // as_any / as_factionid / as_unknown / non_null_assertions are ALL unchanged
            // at 0 / 3 / 5 / 7 — no new type escape. `classifyDomain` routes both to `sim`
            // on the /Corps|Operation/ interface-name rule, so sim 349 -> 351 and `state`
            // is unchanged at 187.
            // Lukavac calibration adds optional CorpsOperation.coordinated_advance;
            // OperationAxis.shared_objective_wait_turns adds the next absent-safe
            // operation field, and triggered-operation sequence preservation adds
            // CorpsOperation.preserve_objective_sequence. Both are source-confirmed
            // optional sim fields and change no cast category: 548 -> 551.
            // Opt-in phased-operation gate (operation_phase_gate.ts): +5 optional fields, all absent
            // on every operation/save without the opt-in: OperationAxis.late_phase,
            // OperationAxisLatePhase.{hold_started_turn,activated_turn,terminal_reason} (sim) and
            // MilitaryState.brigade_attack_order_owners (state interface, counted in sim by the
            // inventory's interface rule). No new type escape. 551 -> 556.
            // Formation cadre lifecycle receipts add the absent-safe optional
            // MilitaryState.formation_lifecycle_events_fired field. 556 -> 557.
            // Subordinate preparation probes add six absent-safe fields:
            // CorpsOperation.preparation_probe_delivery and preparation_probe_link,
            // plus PreparationProbeLink.{source_axes[].axis_id,entered_execution_turn,
            // order_opportunity_turn,restored_to_parent}. Legacy operations omit both
            // top-level keys. 557 -> 563 / sim 360 -> 362 / state 187 -> 191.
            // Sana's owner-approved phase-gate handoff adds the absent-safe optional
            // OperationAxisLatePhase.handoff field. It is opt-in on Sana only and adds
            // no type escape. 563 -> 564 / sim 362 -> 363.
            // Posture model option 2 (2026-11-12) adds the optional stance-matter schema:
            // StanceMatter / StanceMatterReceipt / PresidentialStanceHold optional fields, plus
            // GameStateMeta.stance_matters / stance_matter_history and
            // MilitaryState.stance_matter_state. Written only for a live president; absent in
            // headless runs (40w artifacts byte-identical). No new type escape. 564 -> 591.
            // RF-3 siege displacement (DA1, 2026-11-14): DisplacementState.unsupplied_pressure_turns,
            // the persisted siege counter (was a module cache). No new type escape. 591 -> 592.
            // RF-5B policy displacement (2026-11-14): HostileTakeoverTimerState.cause, absent on every
            // battle/flip-seeded timer. No new type escape. 592 -> 593.
            // Council fix 3 (2026-11-14): CorpsOperation.ceasefire_stand_down, recorded only on an
            // offensive executing when the October 1995 ceasefire binds. No new type escape. 593 -> 594.
            // Command loop L6 (2026-11-15): command_authority.last_recovery_breakdown, written only by
            // the live recovery step. No new type escape. 594 -> 595.
            // Command loop L7 (2026-11-15): StateMeta.army_clashes / army_clash_history and
            // MilitaryState.army_clash_state (live president only). No new type escape. 595 -> 598.
            // Zombie-TG fix (2026-11-16): TacticalGroup.host_corps_id, the TG's stable lifecycle
            // identity (absent on legacy TGs). No new type escape. 598 -> 599.
            // A2b refugee compact (2026-11-17): RbihHrhbState.refugee_compact_suspended_until, written
            // only while a played HRHB compact is active (absent in every bot run). No new type escape. 599 -> 600.
            // Sep-1991 peace start retired (schema v40, 2026-11-17): StateMeta.peace_war_start_control_path
            // removed. 600 -> 599.
            // Package P2 (2026-11-17): CorpsDirective.sector_reassignment_orders[].empty_sector_relief,
            // set only on an empty-sector relief order. No new type escape. 599 -> 600.
            // RB9 (2026-11-16): HostileTakeoverTimerState.dormant_since_turn / cumulative_routed /
            // return_hold_since_turn / cumulative_pool_cut and DisplacementEvent.returned, absent on every
            // timer and event before RB9. No new type escape. 600 -> 605.
            // Patron-defiance panel (2026-11-17): equipment_quality_modifiers[].source and the
            // patron_defiance_supply_cuts[] receipt fields tag, expires_turn, combined_multiplier and
            // floor_binding, written only by the patron_supply_cut effect (played defiance answers;
            // absent on every hands-off run). No new type escape. 605 -> 610.
            // P3 mismatch rider (2026-11-21): CorpsOperation.planning_phase_started_turn (written at
            // the sector planning -> execution transition) and CorpsOperation.launch_demotion_count
            // (absent until a zero-order launch is demoted). No new type escape. 610 -> 612.
            // Never-ending-op exit (2026-11-22): CorpsOperation.silent_execution_turn_streak
            // (absent until an executing op issues a turn with no orders). No new type escape. 612 -> 613.
            // A6 (SD9, batch A round 2, unanimous; strict-null pin +1 per round 1 ruling 3):
            // DisplacementState.siege_outflow_carry_by_side, the integer ppm siege-outflow carry, absent
            // when no side has a carry (old saves load). No new type escape.
            // §6 mechanics item 2 (2026-11-24): the paramilitary history row became a union. +3 optional
            // markers that keep it discriminated: ParamilitaryRequestDecisionRecord.kind (`?: undefined`) and
            // ParamilitaryStandingOrderRecord.target_osid / decision (`?: never`, never present). No persisted
            // field is optional that was required before; headless writes no row. No new type escape.
            // 613 -> 614 (A6) -> 617 (§6 item 2).
            // Ledger lines 1-2 (§6 + §4 panels, s6_ledger12, 2026-11-25): +2 write-only display fields,
            // absent until first written (old saves load): DisplacementDomainState.moved_on_at_capture_by_people
            // (line 1, cumulative by people) and DisplacementState.unable_to_leave_by_side (line 2, this
            // week's stock). Nothing in the sim reads them. No new type escape. 617 -> 619.
            // Player-override model PR-B (2026-11-25): +1 record-only optional field
            // `PendingProposalReview.resolved_by` ('silence' receipt; never read by a sim decision,
            // live-president only, absent on headless runs). No new type escape. 619 -> 620.
            // A9 P0-A pocket fall (8-seat §6 ruling D2/D5, 2026-11-25): +2 optional fields, absent until first
            // written (old saves load): DisplacementDomainState.pocket_fall_records (write-only display record)
            // and DisplacementState.pocket_fall_originals_booked_by_side (booked-once marker, read only by the
            // step). No new type escape. 620 -> 622.
            // A9 P1 negotiated-evacuation convoy (8-seat §6 ruling D9, 2026-11-25): +2 optional fields, absent until
            // first written (old saves load): DisplacementDomainState.negotiated_evacuation_records (write-only
            // display record) and DisplacementState.negotiated_evacuation_by_side (episode state, read only by the
            // convoy rule). No new type escape. 622 -> 624.
            // G1 follow-up (lane C s14, 2026-11-26): +2 record-only optional fields on the
            // co_replacement_record entry (CorpsCommandState): requested_officer_id and pick_fallback,
            // written only when the President's REPLACE-CO pick could not be seated; never read by a sim
            // decision; absent on headless runs. No new type escape. 624 -> 626.
            // SOLE-DEFENDER-STRIP (rulings §82, §84): +1 op-scoped optional field,
            // CorpsOperation.drawn_sole_defender_cells, written at spawn, read once at op end; an old save
            // without it means no return. No new type escape. 626 -> 627.
            // RECOVERY-ROSTER (ruling §88): +1 optional sim field `CorpsOperation.execution_started_turn`
            // (stamped at execution start; absent on old saves, read as "never executed"). No new type
            // escape. 627 -> 628.
            // DISPLACED-LINE-NO-RETURN id-free recall (rulings §99 (j), §100): +1 optional sim field
            // `CorpsDirective.sector_reassignment_orders[].home_recall` (absent on old saves and on
            // every non-recall entry). No new type escape. 628 -> 629.
            // THE RETIRED-FIELD SWEEP (schema 45, rulings §134.2a, §151): -13 retired optional fields
            // (meta peace_scheduled_* x2 and supply_reserves_enabled; military siege_turn_counters,
            // general_supply_reserve, heavy_munitions_reserve, airdrop_allocation, pending_convoy_decisions,
            // convoy_decision_history, smuggling_allocation, smuggling_routes; political enclaves;
            // PendingConvoyDecision.decision) and +2 (SD2's front_segments / front_pressure become optional).
            // No new type escape. 629 -> 618.
            // TRAILING-AXIS-MOVE-IN (calib2 oct1995 part 6, §205.4 flag, default off): +1 optional sim field
            // `OperationAxis.move_in_on_shared_capture` (copied from the catalog only while the flag is on;
            // absent on every default run and old save). No new type escape. 618 -> 619.
            // LEAD-AXIS-SUPPORT-ON-COSTLY (§315, §205.4 flag, default off): +1 optional sim field
            // `OperationAxis.support_moves_on_costly` (copied only while the flag is on). 619 -> 620.
            // RELIEF-PAIR-R2-ONLY (§505, §205.4 flag, default off): +1 optional sim field
            // `MilitaryState.contact_relief_r2_marches` (written only while the flag is on). 620 -> 621.
            // ALLIANCE-PREWAR-TENSION (O1, §564; default ON §566): +1 optional state field
            // `RbihHrhbState.prewar_tension` (written only before the war, deleted at war start;
            // absent = 0 on old saves). No new type escape. 621 -> 622.
            optional_fields_game_state: 622,
        });
        // Reason-code instrumentation (item 3): +1, `OperationAxis.launch_blocker_detail`.
        // `classifyDomain` routes it to `sim` on the /Corps|Operation/ interface-name rule,
        // so sim 335->336 and state is UNCHANGED at 186. Gated by
        // `AWWV_DEBUG_REASON_CODES=axis_reject`; absent on every default run.
        // Posture model option 2 (2026-11-12): +1 sim (MilitaryState.stance_matter_state),
        // +26 state (StanceMatter, StanceMatterReceipt, PresidentialStanceHold optional fields;
        // StateMeta.stance_matters / stance_matter_history). 564 -> 591.
        // RF-3 (DA1): +1 state (DisplacementState.unsupplied_pressure_turns). 591 -> 592 / state 217 -> 218.
        // RF-5B: +1 state (HostileTakeoverTimerState.cause). 592 -> 593 / state 218 -> 219.
        // Council fix 3: +1 sim (CorpsOperation.ceasefire_stand_down). 593 -> 594 / sim 364 -> 365.
        // Command loop L6: +1 state (command_authority.last_recovery_breakdown). 594 -> 595 / state 219 -> 220.
        // Command loop L7: +2 state (StateMeta.army_clashes / army_clash_history), +1 sim
        // (MilitaryState.army_clash_state). 595 -> 598 / state 220 -> 222 / sim 365 -> 366.
        // Zombie-TG fix: +1 state (TacticalGroup.host_corps_id). 598 -> 599 / state 222 -> 223.
        // A2b: +1 state (RbihHrhbState.refugee_compact_suspended_until). 599 -> 600 / state 223 -> 224.
        // Sep-1991 peace start retired (v40): -1 state (StateMeta.peace_war_start_control_path). 600 -> 599 / state 224 -> 223.
        // Package P2: +1 sim (CorpsDirective.sector_reassignment_orders[].empty_sector_relief). 599 -> 600 / sim 366 -> 367.
        // RB9: +5 state (four HostileTakeoverTimerState fields and DisplacementEvent.returned). 600 -> 605 / state 223 -> 228.
        // Patron-defiance panel: +5 sim (MilitaryState equipment_quality_modifiers[].source and
        // patron_defiance_supply_cuts[] tag / expires_turn / combined_multiplier / floor_binding).
        // 605 -> 610 / sim 367 -> 372.
        // P3 mismatch rider: +2 sim (CorpsOperation.planning_phase_started_turn /
        // launch_demotion_count). 610 -> 612 / sim 372 -> 374.
        // Never-ending-op exit: +1 sim (CorpsOperation.silent_execution_turn_streak). 612 -> 613 / sim 374 -> 375.
        // A6 (SD9): +1 state (DisplacementState.siege_outflow_carry_by_side). §6 item 2: +3 sim (classifyDomain
        // matches the Paramilitary* interface names: ParamilitaryRequestDecisionRecord.kind,
        // ParamilitaryStandingOrderRecord.target_osid / decision, the union's discriminating markers).
        // 613 -> 617 / state 228 -> 229 / sim 375 -> 378.
        // Ledger lines 1-2: +2 state (moved_on_at_capture_by_people, unable_to_leave_by_side). 617 -> 619 / state 229 -> 231.
        // Player-override model PR-B: +1 (PendingProposalReview.resolved_by). 619 -> 620 / state 231 -> 232.
        // A9 P0-A: +2 state (pocket_fall_records, pocket_fall_originals_booked_by_side). 620 -> 622 / state 232 -> 234.
        // A9 P1: +2 state (negotiated_evacuation_records, negotiated_evacuation_by_side). 622 -> 624 / state 234 -> 236.
        // G1 follow-up: +2 sim (co_replacement_record.requested_officer_id / pick_fallback). 624 -> 626 / sim 378 -> 380.
        // SOLE-DEFENDER-STRIP (§82): +1 sim (CorpsOperation.drawn_sole_defender_cells). 626 -> 627 / sim 380 -> 381.
        // RECOVERY-ROSTER (§88): +1 sim (CorpsOperation.execution_started_turn). 627 -> 628 / sim 381 -> 382.
        // DLNR id-free recall (§99 (j)): +1 sim (CorpsDirective.sector_reassignment_orders[].home_recall). 628 -> 629 / sim 382 -> 383.
        // TRAILING-AXIS-MOVE-IN: +1 sim (OperationAxis.move_in_on_shared_capture). 618 -> 619 / sim 377 -> 378.
        // LEAD-AXIS-SUPPORT-ON-COSTLY: +1 sim (OperationAxis.support_moves_on_costly). 619 -> 620 / sim 378 -> 379.
        // RELIEF-PAIR-R2-ONLY: +1 sim (MilitaryState.contact_relief_r2_marches). 620 -> 621 / sim 379 -> 380.
        // ALLIANCE-PREWAR-TENSION (O1, §564/§566): +1 state (RbihHrhbState.prewar_tension). 621 -> 622 / state 231 -> 232.
        expect(current.optional_field_domains.total).toBe(622); // O1 prewar_tension +1. 621 -> 622. THE SWEEP (schema 45): -13 retired, +2 SD2 optional. 629 -> 618. TRAILING-AXIS-MOVE-IN +1. 618 -> 619. LEAD-AXIS-SUPPORT-ON-COSTLY +1. 619 -> 620. RELIEF-PAIR-R2-ONLY +1. 620 -> 621.
        expect(current.optional_field_domains.domain_counts).toMatchObject({
            derived: 10,
            ipc: 0,
            scenario: 0,
            sim: 380, // RELIEF-PAIR-R2-ONLY +1 (MilitaryState.contact_relief_r2_marches). 379 -> 380. LEAD-AXIS-SUPPORT-ON-COSTLY +1 (OperationAxis.support_moves_on_costly). 378 -> 379. TRAILING-AXIS-MOVE-IN +1 (OperationAxis.move_in_on_shared_capture). 377 -> 378. SOLE-DEFENDER-STRIP: +1 (CorpsOperation.drawn_sole_defender_cells). 380 -> 381. RECOVERY-ROSTER +1. 381 -> 382. DLNR home_recall +1. 382 -> 383. THE SWEEP (schema 45): -6 net. 383 -> 377.
            state: 232, // +1 RbihHrhbState.prewar_tension (O1, §564/§566). 231 -> 232. +1 PendingProposalReview.resolved_by (player-override model PR-B), +2 A9 P0-A, +2 A9 P1; THE SWEEP (schema 45): -5 net
            ui_adapter: 0,
            unknown: 0,
        });
        expect(current.optional_field_domains.unknown_justifications).toEqual([]);

        const watchedOperationTrace = current.optional_field_interfaces.interfaces.find(
            (entry) => entry.interface === 'WatchedOperationTraceRow',
        );
        expect(watchedOperationTrace).toEqual({
            interface: 'WatchedOperationTraceRow',
            domain: 'sim',
            count: 9,
            fields: [
                'breakdown',
                'launch_attacker_power',
                'launch_defender_count',
                'launch_defender_ids',
                'launch_defender_power',
                'launch_defender_power_by_id',
                'launch_feasibility_ratio',
                'launch_objective_osid',
                'launch_primary_defender_id',
            ],
        });
    });

    it('keeps Phase 1 state-schema escape hatches at or below the accepted deferred ceiling', () => {
        const current = CURRENT_INVENTORY;
        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_1_FILES),
            0,
        );

        expect(currentTotal).toBeLessThanOrEqual(ACCEPTED_PHASE_1_REMAINING_ESCAPE_HATCHES);
    });

    it('cleans the Batch 4 Phase 2 combat leaf slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_2_COMBAT_BATCH_4_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 5 Phase 2 combat continuation slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_2_COMBAT_BATCH_5_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 7 Phase 2 combat continuation slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_2_COMBAT_BATCH_7_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 8 Phase 2 combat continuation slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_2_COMBAT_BATCH_8_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 9 Phase 2 combat continuation slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_2_COMBAT_BATCH_9_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 10 Phase 2 combat continuation slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_2_COMBAT_BATCH_10_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 11 Phase 2 combat continuation slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_2_COMBAT_BATCH_11_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 12 Phase 2 combat continuation slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_2_COMBAT_BATCH_12_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 13 Phase 2 combat continuation slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_2_COMBAT_BATCH_13_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 14 Phase 2 combat continuation slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_2_COMBAT_BATCH_14_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 15 Phase 2 combat continuation slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_2_COMBAT_BATCH_15_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 16 Phase 2 combat continuation slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_2_COMBAT_BATCH_16_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 17 Phase 2 combat continuation slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_2_COMBAT_BATCH_17_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 18 Phase 2 combat continuation slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_2_COMBAT_BATCH_18_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 19 Phase 2 combat continuation slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_2_COMBAT_BATCH_19_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 20 Phase 2 combat continuation slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_2_COMBAT_BATCH_20_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 39 Phase 3 early-war + bot safe slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_3_EARLY_WAR_BATCH_39_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 40 Phase 3 early-war continuation slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_3_EARLY_WAR_BATCH_40_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 41 Phase 4 scenario safe slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_4_SCENARIO_BATCH_41_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 42 Phase 6 warroom safe slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_6_WARROOM_BATCH_42_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 43 sim non-combat safe slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, SIM_NON_COMBAT_BATCH_43_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 44 state + sim + desktop safe slice', () => {
        const current = CURRENT_INVENTORY;

        const currentTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, STATE_SIM_DESKTOP_BATCH_44_FILES),
            0,
        );

        expect(currentTotal).toBe(0);
    });

    it('cleans the Batch 45 war pipeline FactionId-cast slice', () => {
        const current = CURRENT_INVENTORY;

        // war_phases.ts retains save-shape-preserving non-null assertions on
        // optional supply_reserve / heavy_munitions_reserve / events_fired
        // collections plus one deliberately preserved `as any` widening. Those
        // are documented as out-of-scope per the lane's save-shape stop-gate
        // (analogous to the Batch 19 commander_march_correction precedent).
        // This slice pins only the as_factionid_casts category at zero.
        const factionIdCount = phaseCount(current, 'as_factionid_casts', WAR_PIPELINE_BATCH_45_FILES);

        expect(factionIdCount).toBe(0);
    });

    it('cleans the Batch 46 state FactionId-cast slice', () => {
        const current = CURRENT_INVENTORY;

        // displacement.ts, displacement_takeover.ts, and supply_reserves.ts
        // retain save-shape-preserving `non_null_assertions_index` escapes on
        // optional state collections (e.g. `state.military.general_supply_reserve![fid]`)
        // that would shift serialized save shape if rewritten to an idempotent
        // default-init. Those are documented as out-of-scope per the lane's
        // save-shape stop-gate (analogous to the Batch 19 / Batch 45 precedent).
        // This slice pins only the as_factionid_casts category at zero.
        const factionIdCount = phaseCount(current, 'as_factionid_casts', STATE_BATCH_46_FILES);

        expect(factionIdCount).toBe(0);
    });

    it('cleans the Batch 47 Phase 2 combat closeout FactionId-cast slice', () => {
        const current = CURRENT_INVENTORY;

        // paramilitary_sweep.ts, sector_offensive.ts, sector_building.ts, and
        // supply_condition.ts close out the Batch 46-D decision packet's
        // Phase 2 combat sites. Other inventory categories in these files
        // remain out-of-scope per the Phase 2 long-tail classification
        // (gated / load-bearing / save-shape / cross-file refactor): see
        // `docs/40_reports/audits/20260518_STRICT_NULL_PHASE2_LONG_TAIL_CLASSIFICATION.md`.
        // GameStateAdapter.ts (Phase 5) and response_parser.ts (LLM-schema) sites
        // from the Batch 46-D packet are not in this slice — they remain
        // documented as future-owner lanes per their respective stop-gates.
        // This slice pins only the as_factionid_casts category at zero.
        const factionIdCount = phaseCount(current, 'as_factionid_casts', PHASE_2_COMBAT_BATCH_47_FILES);

        expect(factionIdCount).toBe(0);
    });

    it('closes the Phase 5 GameStateAdapter adapter-local escape inventory', () => {
        const current = CURRENT_INVENTORY;

        // GameStateAdapter.ts retains exactly 10 documented load-bearing
        // escapes after Batch 48 (see `ACCEPTED_PHASE_5_ADAPTER_BATCH_48_REMAINING`
        // constant for the per-site classification):
        // - 1 JSON entry boundary cast (`json as any`)
        // - 4 Record<string, unknown> field widenings (f.ops, f.combat_summary,
        //   f.brigade_history × 2)
        // - 2 multi-branch ternary widenings (activeOps / opsArray)
        // - 1 JSON-import baseline cast (historicalBaseline as any)
        // - 2 UI-local literal-union FactionId casts (enclave faction lookups
        //   against ENCLAVE_UI_DEFINITIONS[i].faction: string, target field
        //   typed as `'RS' | 'RBiH' | 'HRHB' | null | undefined`)
        // The former Batch 48 retained sites are now closed; keep this exact
        // zero unless a new adapter stop-gate is explicitly documented first.
        const adapterTotal = ESCAPE_CATEGORIES.reduce(
            (sum, category) => sum + phaseCount(current, category, PHASE_5_ADAPTER_BATCH_48_FILES),
            0,
        );

        expect(adapterTotal).toBe(ACCEPTED_PHASE_5_ADAPTER_BATCH_48_REMAINING);
    });

    it('cleans the Batch C sector_offensive_launch_helpers slice', () => {
        const current = CURRENT_INVENTORY;
        const unknownCount = phaseCount(current, 'as_unknown_casts', BATCH_C_SECTOR_OFFENSIVE_LAUNCH_HELPERS_FILES);
        expect(unknownCount).toBe(0);
    });

    it('cleans the Batch C validateGameState slice', () => {
        const current = CURRENT_INVENTORY;
        const unknownCount = phaseCount(current, 'as_unknown_casts', BATCH_C_VALIDATE_GAME_STATE_FILES);
        expect(unknownCount).toBe(0);
    });

    it('cleans the Batch C replay_frame_summary slice', () => {
        const current = CURRENT_INVENTORY;
        const unknownCount = phaseCount(current, 'as_unknown_casts', BATCH_C_REPLAY_FRAME_SUMMARY_FILES);
        expect(unknownCount).toBe(0);
    });

    it('cleans the Batch C war_dispatches slice', () => {
        const current = CURRENT_INVENTORY;
        const unknownCount = phaseCount(current, 'as_unknown_casts', BATCH_C_WAR_DISPATCHES_FILES);
        expect(unknownCount).toBe(0);
    });

    it('cleans the Batch C desktop_sim slice', () => {
        const current = CURRENT_INVENTORY;
        const unknownCount = phaseCount(current, 'as_unknown_casts', BATCH_C_DESKTOP_SIM_FILES);
        expect(unknownCount).toBe(0);
    });

    it('cleans the Batch C collect_briefing slice', () => {
        const current = CURRENT_INVENTORY;
        const unknownCount = phaseCount(current, 'as_unknown_casts', BATCH_C_COLLECT_BRIEFING_FILES);
        expect(unknownCount).toBe(0);
    });

    it('cleans the Batch C serialize slice', () => {
        const current = CURRENT_INVENTORY;
        const unknownCount = phaseCount(current, 'as_unknown_casts', BATCH_C_SERIALIZE_FILES);
        expect(unknownCount).toBe(0);
    });

    it('cleans the Batch C political_control_init slice', () => {
        const current = CURRENT_INVENTORY;
        const unknownCount = phaseCount(current, 'as_unknown_casts', BATCH_C_POLITICAL_CONTROL_INIT_FILES);
        expect(unknownCount).toBe(0);
    });

    it('cleans the Batch C oob_loader slice', () => {
        const current = CURRENT_INVENTORY;
        const unknownCount = phaseCount(current, 'as_unknown_casts', BATCH_C_OOB_LOADER_FILES);
        expect(unknownCount).toBe(0);
    });

    it('cleans the Batch C scenario_loader slice', () => {
        const current = CURRENT_INVENTORY;
        const unknownCount = phaseCount(current, 'as_unknown_casts', BATCH_C_SCENARIO_LOADER_FILES);
        expect(unknownCount).toBe(0);
    });

    it('cleans the Batch C war_timeline slice', () => {
        const current = CURRENT_INVENTORY;
        const unknownCount = phaseCount(current, 'as_unknown_casts', BATCH_C_WAR_TIMELINE_FILES);
        expect(unknownCount).toBe(0);
    });

    it('cleans the Batch C brigade_temporal_emit slice', () => {
        const current = CURRENT_INVENTORY;
        const unknownCount = phaseCount(current, 'as_unknown_casts', BATCH_C_BRIGADE_TEMPORAL_EMIT_FILES);
        expect(unknownCount).toBe(0);
    });

    it('cleans the post-Batch-C unknown-cast tail safe slice', () => {
        const current = CURRENT_INVENTORY;
        const unknownCount = phaseCount(current, 'as_unknown_casts', POST_BATCH_C_UNKNOWN_TAIL_FILES);
        expect(unknownCount).toBe(0);
    });

    it('cleans the validateFormations as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', VALIDATE_FORMATIONS_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the validateMilitiaPools as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', VALIDATE_MILITIA_POOLS_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the validateEndState as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', VALIDATE_END_STATE_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the validateFrontSegments as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', VALIDATE_FRONT_SEGMENTS_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the front posture and pressure validator as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', VALIDATE_FRONT_STATE_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the UI corps front-lines builder as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', UI_CORPS_FRONT_LINES_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the factions and supply-rights validator as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', VALIDATE_FACTIONS_SUPPLY_RIGHTS_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the low-risk as-any leaf slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', LOW_RISK_AS_ANY_LEAF_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the UI window bridge as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', UI_WINDOW_BRIDGE_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the bot response and interaction-layer as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', BOT_RESPONSE_INTERACTION_LAYER_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the CLI political-side and MapKit singleton as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', CLI_POLITICAL_SIDE_MAPKIT_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the core singleton as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', CORE_SINGLETON_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the AI settings panel IPC as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', AI_SETTINGS_PANEL_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the CLI front-state diagnostic as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', CLI_FRONT_STATE_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the political-control audit CLI as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', POLITICAL_CONTROL_AUDIT_CLI_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the treaty CLI as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', CLI_TREATY_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the warroom viewer and diplomacy overview strict-null tail slice', () => {
        const current = CURRENT_INVENTORY;

        const categories: Array<keyof Pick<
            StrictNullInventory['categories'],
            'as_any_casts' | 'non_null_assertions_dot' | 'non_null_assertions_index'
        >> = [
            'as_any_casts',
            'non_null_assertions_dot',
            'non_null_assertions_index',
        ];
        const total = categories.reduce(
            (sum, category) => sum + phaseCount(current, category, UI_WARROOM_DIPLOMACY_STRICT_NULL_TAIL_FILES),
            0
        );
        expect(total).toBe(0);
    });

    it('cleans the event-effects and loaded-state mock unknown-cast tail slice', () => {
        const current = CURRENT_INVENTORY;
        const unknownCount = phaseCount(current, 'as_unknown_casts', EVENT_EFFECTS_LOADED_STATE_UNKNOWN_TAIL_FILES);
        expect(unknownCount).toBe(0);
    });

    it('cleans the ForceReadiness Army HQ as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', FORCE_READINESS_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the SupplyIntelligence Army HQ as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', SUPPLY_INTELLIGENCE_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the OpsMap deck overlay as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', OPS_MAP_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the Phase D2 settlement reconcile CLI as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', PHASE_D2_SETTLEMENT_RECONCILE_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the Phase D3 missing-census trace CLI as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', PHASE_D3_TRACE_MISSING_CENSUS_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the Phase F0 null-control CLI as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', PHASE_F0_NULL_CONTROL_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the Phase F1 unknown-control CLI as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', PHASE_F1_UNKNOWN_CONTROL_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the Phase F2 control-status CLI as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', PHASE_F2_CONTROLSTATUS_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the Phase F4 unknown-attribution CLI as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', PHASE_F4_UNKNOWN_ATTRIBUTION_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the sim-run CLI as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', SIM_RUN_CLI_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the tactical MapContainer MapLibre/deck bridge as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', MAP_CONTAINER_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the warroom mock-state strict-null tail slice', () => {
        const current = CURRENT_INVENTORY;

        const anyCount = phaseCount(current, 'as_any_casts', WARROOM_MOCK_STATE_STRICT_NULL_TAIL_FILES);
        const unknownCount = phaseCount(current, 'as_unknown_casts', WARROOM_MOCK_STATE_STRICT_NULL_TAIL_FILES);

        expect(anyCount).toBe(0);
        expect(unknownCount).toBe(0);
    });

    it('cleans the VerdictScreen Codex ghost-entry unknown-cast tail slice', () => {
        const current = CURRENT_INVENTORY;
        const unknownCount = phaseCount(current, 'as_unknown_casts', VERDICT_SCREEN_CODEX_UNKNOWN_TAIL_FILES);
        expect(unknownCount).toBe(0);
    });

    it('cleans the scenario runner startup/max-turn as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', SCENARIO_RUNNER_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the sim_scenario CLI as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', SIM_SCENARIO_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the Phase 3A A/B harness as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', PHASE3A_AB_HARNESS_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the Phase 3ABC audit harness as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', PHASE3ABC_AUDIT_HARNESS_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the save migration as-any tail slice', () => {
        const current = CURRENT_INVENTORY;
        const anyCount = phaseCount(current, 'as_any_casts', SAVE_MIGRATION_AS_ANY_TAIL_FILES);
        expect(anyCount).toBe(0);
    });

    it('cleans the runtime non-null assertion tail slice', () => {
        const current = CURRENT_INVENTORY;

        const nonNullDotCount = phaseCount(current, 'non_null_assertions_dot', RUNTIME_NON_NULL_ASSERTION_TAIL_FILES);
        const nonNullIndexCount = phaseCount(current, 'non_null_assertions_index', RUNTIME_NON_NULL_ASSERTION_TAIL_FILES);

        expect(nonNullDotCount).toBe(0);
        expect(nonNullIndexCount).toBe(0);
    });

    it('cleans the second runtime non-null assertion tail slice', () => {
        const current = CURRENT_INVENTORY;

        const nonNullDotCount = phaseCount(current, 'non_null_assertions_dot', RUNTIME_NON_NULL_ASSERTION_TAIL_2_FILES);
        const nonNullIndexCount = phaseCount(current, 'non_null_assertions_index', RUNTIME_NON_NULL_ASSERTION_TAIL_2_FILES);

        expect(nonNullDotCount).toBe(0);
        expect(nonNullIndexCount).toBe(0);
    });

    it('cleans the third runtime non-null assertion tail slice', () => {
        const current = CURRENT_INVENTORY;

        const anyCount = phaseCount(current, 'as_any_casts', RUNTIME_NON_NULL_ASSERTION_TAIL_3_FILES);
        const nonNullDotCount = phaseCount(current, 'non_null_assertions_dot', RUNTIME_NON_NULL_ASSERTION_TAIL_3_FILES);
        const nonNullIndexCount = phaseCount(current, 'non_null_assertions_index', RUNTIME_NON_NULL_ASSERTION_TAIL_3_FILES);

        expect(anyCount).toBe(0);
        expect(nonNullDotCount).toBe(0);
        expect(nonNullIndexCount).toBe(0);
    });

    it('cleans the formation-spawn runtime non-null assertion tail slice', () => {
        const current = CURRENT_INVENTORY;
        const nonNullIndexCount = phaseCount(current, 'non_null_assertions_index', RUNTIME_NON_NULL_ASSERTION_TAIL_4_FILES);
        expect(nonNullIndexCount).toBe(0);
    });

    it('cleans the recruitment-engine non-null assertion tail slice', () => {
        const current = CURRENT_INVENTORY;
        const nonNullIndexCount = phaseCount(current, 'non_null_assertions_index', RECRUITMENT_ENGINE_NON_NULL_TAIL_FILES);
        expect(nonNullIndexCount).toBe(0);
    });

    it('cleans the Phase 3C exhaustion-gating non-null assertion tail slice', () => {
        const current = CURRENT_INVENTORY;
        const nonNullDotCount = phaseCount(current, 'non_null_assertions_dot', PHASE3C_EXHAUSTION_GATING_NON_NULL_TAIL_FILES);
        expect(nonNullDotCount).toBe(0);
    });

    it('cleans the supply-reserves non-null assertion tail slice', () => {
        const current = CURRENT_INVENTORY;
        const nonNullIndexCount = phaseCount(current, 'non_null_assertions_index', SUPPLY_RESERVES_NON_NULL_TAIL_FILES);
        expect(nonNullIndexCount).toBe(0);
    });

    it('cleans the displacement non-null assertion tail slice', () => {
        const current = CURRENT_INVENTORY;
        const nonNullIndexCount = phaseCount(current, 'non_null_assertions_index', DISPLACEMENT_NON_NULL_TAIL_FILES);
        expect(nonNullIndexCount).toBe(0);
    });

    it('cleans the treaty-apply non-null assertion tail slice', () => {
        const current = CURRENT_INVENTORY;
        const nonNullIndexCount = phaseCount(current, 'non_null_assertions_index', TREATY_APPLY_NON_NULL_TAIL_FILES);
        expect(nonNullIndexCount).toBe(0);
    });

    it('cleans the war-phases non-null assertion tail slice', () => {
        const current = CURRENT_INVENTORY;
        const nonNullDotCount = phaseCount(current, 'non_null_assertions_dot', WAR_PHASES_NON_NULL_TAIL_FILES);
        const nonNullIndexCount = phaseCount(current, 'non_null_assertions_index', WAR_PHASES_NON_NULL_TAIL_FILES);
        expect(nonNullDotCount).toBe(0);
        expect(nonNullIndexCount).toBe(0);
    });

    it('cleans the UI map non-null assertion tail slice', () => {
        const current = CURRENT_INVENTORY;
        const nonNullDotCount = phaseCount(current, 'non_null_assertions_dot', UI_MAP_NON_NULL_TAIL_FILES);
        expect(nonNullDotCount).toBe(0);
    });

    it('cleans the safe unknown-cast tail slice', () => {
        const current = CURRENT_INVENTORY;
        const unknownCount = phaseCount(current, 'as_unknown_casts', SAFE_UNKNOWN_TAIL_FILES);
        expect(unknownCount).toBe(0);
    });

    it('cleans the Batch 49 AI commander response_parser schema-validation slice', () => {
        const current = CURRENT_INVENTORY;

        // response_parser.ts is the AI commander JSON boundary that ingests
        // `unknown` LLM output and narrows it to typed AdvisorResponse /
        // ArmyDecision / CorpsDecision shapes. Batch 49 replaces the two
        // inventory-counted escape sites with explicit schema validation:
        //   - 1 `as FactionId` widening on `data.faction` at parseAdvisorResponse
        //     replaced by `parseFactionId(value, fallback)` helper that requires
        //     both `typeof === 'string'` and `CANONICAL_FACTIONS.includes(value)`.
        //     Fallback semantics narrow: non-canonical strings and non-string
        //     truthy values now fall back to the supplied default ('RBiH' for
        //     parseAdvisorResponse) instead of being passed through. Documented
        //     in the Batch 49 ledger entry; covered by new parser tests.
        //   - 1 `d!.stance` non-null-assertion-dot at parseArmyResponse hoisted
        //     to a `rawStance` local with `typeof === 'string' &&
        //     VALID_STANCES.has(rawStance)` narrowing. Behavior-identical because
        //     VALID_STANCES only matches the three valid string stances.
        // The adjacent `parseAdvisorContextType` helper also replaced the
        // redundant `(data.context_type as AdvisorResponse['context_type']) ??
        // 'situation_analysis'` widening — that cast was not in the inventory
        // regex but is part of the same schema boundary. Other unknown→typed
        // widenings in this file (`data.operation_plan as
        // CorpsDecision['operation_plan']`, `data.brigade_movements as
        // CorpsDecision['brigade_movements']`, `data.reserve_deployment as
        // ArmyDecision['reserve_deployment']`, plus the `Record<string,
        // unknown>` directive/sector_stances widenings and the `as string[]` /
        // `as 'accept' | 'reject'` literal-union narrowings) do not match the
        // inventory regex and remain as future schema-validation lane work.
        // This slice pins both `as_factionid_casts` and `non_null_assertions_dot`
        // categories at zero for response_parser.ts.
        const factionIdCount = phaseCount(current, 'as_factionid_casts', AI_COMMANDER_BATCH_49_FILES);
        const nonNullDotCount = phaseCount(current, 'non_null_assertions_dot', AI_COMMANDER_BATCH_49_FILES);

        expect(factionIdCount).toBe(0);
        expect(nonNullDotCount).toBe(0);
    });
});
