import { describe, expect, it } from 'vitest';
import oobBrigades from '../data/source/oob_brigades.json';

import {
    OPERATION_OPPORTUNITY_CATALOG,
    applyBotOpportunityDecisions,
    applyOpportunityDecision,
    applyOpportunityDecisionDetailed,
    buildProposalId,
    evaluateAxes,
    isOpportunityEligible,
    linkOpportunityResolutionToAAR,
    preflightOpportunityAdmission,
    runOpportunityEvaluationStep,
} from '../src/sim/combat/operation_opportunities.js';
import { advanceSectorOffensives } from '../src/sim/combat/sector_offensive.js';
import { resolveAttackOrdersOsid } from '../src/sim/combat/attack_resolution_osid.js';
import { generateAllBotOrdersOsid } from '../src/sim/combat/bot_brigade_ai_osid.js';
import { processOsidColumnMovement } from '../src/sim/combat/osid_column_movement.js';
import { buildAttackOrderOwner } from '../src/sim/combat/operation_phase_gate.js';
import { canFormationReachAssemblyInTime } from '../src/sim/combat/sector_offensive_launch_helpers.js';
import { initializeCasualtyLedger } from '../src/state/casualty_ledger.js';
import { loadCorpsReorganisationEvents, processCorpsReorganisationEvents } from '../src/sim/corps_reorganisation.js';
import {
    BEHAR_I_94_OPPORTUNITY,
    CENTRAL_BOSNIA_VLASIC_OPPORTUNITIES,
    DONJI_VAKUF_95_OPPORTUNITY,
    KUPRES_CINCAR_94_OPPORTUNITY,
    PAKLAREVO_LOCAL_94_MODEL_OPPORTUNITY,
    VLASIC_RIDGE_95_OPPORTUNITY,
} from '../src/sim/combat/operation_opportunity_catalog_central_bosnia.js';
import type { OperationAAR } from '../src/sim/combat/operation_aar.js';
import type { CorpsCommandState, FactionId, GameState } from '../src/state/game_state.js';
import type { EdgeRecord } from '../src/map/settlements.js';

const STAGING_ANCHORS = [
    'op:travnik:travnik_2',
    'op:travnik:turbe_2',
    'op:travnik:cukle_2',
];

// The authored March ridge objectives (VLASIC_TRAVNIK_RIDGE_OBJECTIVES): Domet-1's
// two historical targets. Varošluk/Komar belongs to the September 1995 Donji Vakuf
// advance, not Domet-1 (see PROJECT_LEDGER.md "Owner approval for March Vlašić
// objective scope"); the op:skender_vakuf cells were removed 2026-09-02.
const VLASIC_OBJECTIVES = [
    'op:travnik:paklarevo',
    'op:travnik:gornje_krcevine',
];

const PAKLAREVO_TRIO = [
    'arbih_712th_mountain',
    'arbih_727th_slavna',
    'arbih_770th_slavna_mountain',
];
const PAKLAREVO_UNRELATED_PLAN = [
    'arbih_708th_mountain',
    'arbih_733rd_mountain',
    'arbih_717th_slavna_mountain',
    'arbih_725th_mountain',
];

// RF-1 Phase B: the Vlašić ridge is hosted on the 7th Corps from week 99. Its main
// ridge axis carries the 7th Corps brigades (plus the General Staff Guards loan); the
// Zenica brigades stay in the 3rd Corps and support the ridge on their own axis.
const VLASIC_HOST_CORPS = 'arbih_7th_corps';
const VLASIC_SUPPORT_CORPS = 'arbih_3rd_corps';
const VLASIC_RIDGE_AXIS_BRIGADES = [
    'arbih_17th_vitezka_mountain',
    'arbih_706th_muslim_mountain',
    'arbih_727th_slavna',
    'arbih_712th_mountain',
    'arbih_737th_muslim_light',
    'arbih_705th_slavna_mountain',
    'arbih_guards_brigade',
    'arbih_717th_slavna_mountain',
];
const VLASIC_ZENICA_SUPPORT_BRIGADES = [
    'arbih_7th_vitezka_muslim_liberation',
    'arbih_314th_slavna_liberation',
    'arbih_303rd_vitezka_mountain',
];
const VLASIC_BRIGADES = [
    ...VLASIC_RIDGE_AXIS_BRIGADES,
    ...VLASIC_ZENICA_SUPPORT_BRIGADES,
];

const DONJI_VAKUF_STAGING_ANCHORS = [
    'op:travnik:turbe_2',
    'op:bugojno:gracanica',
    'op:bugojno:kopcic_2',
];

const DONJI_VAKUF_OBJECTIVES = [
    'op:donji_vakuf:komar_2',
    'op:donji_vakuf:donji_vakuf_2',
    'op:donji_vakuf:oborci_2',
    'op:donji_vakuf:babin_potok_2',
    'op:donji_vakuf:kutanja',
    'op:donji_vakuf:torlakovac_2',
    'op:donji_vakuf:pribraca_2',
    'op:donji_vakuf:prusac_2',
];

const DONJI_VAKUF_BRIGADES = [
    'arbih_17th_vitezka_mountain',
    'arbih_705th_slavna_mountain',
    'arbih_706th_muslim_mountain',
    'arbih_707th_slavna_mountain',
    'arbih_727th_slavna',
];

const KUPRES_STAGING_ANCHORS = [
    'op:livno:livno_2',
    'op:duvno:tomislavgrad_2',
    'op:kupres:kupres_2',
    'op:kupres:goravci',
];

const KUPRES_OBJECTIVES = [
    'op:kupres:bucovaca',
    'op:kupres:donji_malovan',
    'op:kupres:novo_selo_2',
];

const KUPRES_GLAMOC_SHOULDER_OBJECTIVES = [
    'op:glamoc:glamoc_2',
    'op:glamoc:pribelja',
    'op:glamoc:vidimlije_2',
];

// engine audit 17c §633 C2: the catalog's sourced Cincar-94 roster (BB2 Annex 58), the 1st, 2nd and
// 3rd HVO Guards. In this fixture they stand in the host corps (same-corps path); the main-staff
// loan path is covered by the participant-selection tests.
const KUPRES_BRIGADES = [
    'hvo_1st_guard_abb',
    'hvo_2nd_guard_mechanized',
    'hvo_3rd_guard_jastrebovi',
];

// Fixture roster: the two-proxy allocation the mechanism tests below were written for. Since
// calib2 apr1995 P9 the catalog keeps the 164th on Župča, so the catalog roster is the 162nd alone
// (below the two-brigade minimum; the Toljenak Attack (Model) takes the hill instead).
const BEHAR_I_BRIGADES = [
    'arbih_162nd_mountain',
    'arbih_164th_mountain',
];
const BEHAR_I_CATALOG_BRIGADES = ['arbih_162nd_mountain'];

/** Run `fn` with the Behar-I catalog axis set to the two-proxy fixture roster, then restore it. */
function withBeharIFixtureRoster(fn: () => void): void {
    const axis = BEHAR_I_94_OPPORTUNITY.axes[0] as unknown as { brigades: readonly string[] };
    const saved = axis.brigades;
    axis.brigades = [...BEHAR_I_BRIGADES];
    try {
        fn();
    } finally {
        axis.brigades = saved;
    }
}
const BEHAR_I_STAGING = 'op:vares:budozelje_2';
const BEHAR_I_TARGET = 'op:vares:toljenak';
const BEHAR_I_GRAPH = new Map<string, string[]>([
    ['op:vares:ravne', ['op:vares:vares_2', BEHAR_I_TARGET]],
    ['op:vares:vares_2', ['op:vares:ravne', BEHAR_I_STAGING, BEHAR_I_TARGET]],
    ['op:vares:gornja_borovica_2', [BEHAR_I_STAGING]],
    [BEHAR_I_STAGING, ['op:vares:vares_2', 'op:vares:gornja_borovica_2', BEHAR_I_TARGET]],
    [BEHAR_I_TARGET, ['op:vares:ravne', 'op:vares:vares_2', BEHAR_I_STAGING]],
]);
const BEHAR_I_EDGES: EdgeRecord[] = [
    { edge_id: 'ravne-vares', a: 'op:vares:ravne', b: 'op:vares:vares_2' } as EdgeRecord,
    { edge_id: 'ravne-toljenak', a: 'op:vares:ravne', b: BEHAR_I_TARGET } as EdgeRecord,
    { edge_id: 'vares-budozelje', a: 'op:vares:vares_2', b: BEHAR_I_STAGING } as EdgeRecord,
    { edge_id: 'vares-toljenak', a: 'op:vares:vares_2', b: BEHAR_I_TARGET } as EdgeRecord,
    { edge_id: 'borovica-budozelje', a: 'op:vares:gornja_borovica_2', b: BEHAR_I_STAGING } as EdgeRecord,
    { edge_id: 'budozelje-toljenak', a: BEHAR_I_STAGING, b: BEHAR_I_TARGET } as EdgeRecord,
];
const BEHAR_I_TARGET_SECTOR = 'sector:arbih_1st_corps:behar_target';

function buildBeharIState(opts: {
    turn: number;
    targetHeldByRs?: boolean;
    stagingHeld?: boolean;
    reverseInsertion?: boolean;
}): GameState {
    const cmd: CorpsCommandState = {
        command_span: 2,
        subordinate_count: 2,
        og_slots: 1,
        active_ogs: [],
        corps_exhaustion: 8,
        stance: 'offensive',
        active_operations: [],
        commander_state: { current_plan: null, decision_trace: null, operation_history: [] } as unknown as CorpsCommandState['commander_state'],
    };
    const rows = BEHAR_I_BRIGADES.map((id, index) => [id, {
        id,
        name: id,
        kind: 'brigade',
        status: 'active',
        faction: 'RBiH',
        corps_id: 'arbih_1st_corps',
        personnel: 1800,
        strength: 1800,
        officer_quality: 0.7,
        cohesion: 62,
        morale: 100,
        location_osid: index === 0 ? 'op:vares:ravne' : 'op:vares:gornja_borovica_2',
        composition: {
            infantry: 1800,
            tanks: 0,
            artillery: 1,
            aa_systems: 0,
            tank_condition: { operational: 0 },
            artillery_condition: { operational: 1 },
        },
        ops: { fatigue: 0, last_supplied_turn: opts.turn },
        disrupted_turns: 0,
        readiness: 'active',
        created_turn: 0,
        posture: 'attack',
    }] as const);
    if (opts.reverseInsertion) rows.reverse();
    const formations = Object.fromEntries([
        ...rows,
        ['arbih_1st_corps', {
            id: 'arbih_1st_corps', name: 'ARBiH 1st Corps', kind: 'corps', status: 'active', faction: 'RBiH',
        }],
    ]);
    return {
        schema_version: 0,
        meta: { turn: opts.turn, seed: 'behar-i-test', phase: 'war' },
        factions: [{
            id: 'RBiH',
            capability_profile: {
                training_quality: 0.7,
                organizational_maturity: 0.7,
                equipment_access: 0.5,
                equipment_operational: 0.5,
                doctrine_effectiveness: { ATTACK: 0.6, COORDINATED_STRIKE: 0.6 },
            },
        }],
        military: {
            formations,
            front_segments: {},
            front_posture: {},
            front_posture_regions: {},
            front_pressure: {},
            militia_pools: {},
            corps_command: { arbih_1st_corps: cmd },
            corps_front_sectors: {
                [BEHAR_I_TARGET_SECTOR]: {
                    sector_id: BEHAR_I_TARGET_SECTOR,
                    corps_id: 'arbih_1st_corps',
                    faction: 'RBiH',
                    edge_ids: ['budozelje-toljenak', 'ravne-toljenak'],
                    territory_osids: [BEHAR_I_STAGING, 'op:vares:ravne'],
                    sub_segments: [{
                        sub_segment_id: `subseg:${BEHAR_I_TARGET_SECTOR}:0`,
                        edge_ids: ['budozelje-toljenak', 'ravne-toljenak'],
                        friendly_osids: [BEHAR_I_STAGING, 'op:vares:ravne'],
                        enemy_osids: [BEHAR_I_TARGET],
                    }],
                    assigned_brigade_ids: [],
                    reserve_brigade_ids: [],
                    rear_brigade_ids: [],
                },
                'sector:arbih_1st_corps:behar_ravne': {
                    sector_id: 'sector:arbih_1st_corps:behar_ravne',
                    corps_id: 'arbih_1st_corps', faction: 'RBiH', edge_ids: [],
                    territory_osids: ['op:vares:ravne', 'op:vares:vares_2'], sub_segments: [],
                    assigned_brigade_ids: ['arbih_162nd_mountain'], reserve_brigade_ids: [], rear_brigade_ids: [],
                },
                'sector:arbih_1st_corps:behar_borovica': {
                    sector_id: 'sector:arbih_1st_corps:behar_borovica',
                    corps_id: 'arbih_1st_corps', faction: 'RBiH', edge_ids: [],
                    territory_osids: ['op:vares:gornja_borovica_2'], sub_segments: [],
                    assigned_brigade_ids: ['arbih_164th_mountain'], reserve_brigade_ids: [], rear_brigade_ids: [],
                },
            },
            sector_intel: {
                [BEHAR_I_TARGET_SECTOR]: [{
                    enemy_sector_id: 'sector:vrs_sarajevo_romanija:behar', enemy_faction: 'RS',
                    enemy_corps_id: 'vrs_sarajevo_romanija', front_edge_count: 1,
                    strength_category: 'thin', posture_observed: 'defensive', offensive_signs: false,
                    confidence: 1, turns_in_contact: 3, visible_brigade_ids: [], last_updated_turn: opts.turn,
                }],
            },
            war_front_edges_osid: [{
                edge_id: 'budozelje-toljenak', a: BEHAR_I_STAGING, b: BEHAR_I_TARGET,
                side_a: 'RBiH', side_b: 'RS',
            }, {
                edge_id: 'ravne-toljenak', a: 'op:vares:ravne', b: BEHAR_I_TARGET,
                side_a: 'RBiH', side_b: 'RS',
            }],
            brigade_attack_orders: {},
            brigade_movement_orders: {},
            brigade_posture_orders: [],
            faction_officer_maturity: { RBiH: 3.5 },
        },
        political: {
            political_controllers: {
                [BEHAR_I_STAGING]: (opts.stagingHeld ?? true) ? 'RBiH' : 'RS',
                [BEHAR_I_TARGET]: (opts.targetHeldByRs ?? true) ? 'RS' : 'RBiH',
                'op:vares:ravne': 'RBiH',
                'op:vares:vares_2': 'RBiH',
                'op:vares:gornja_borovica_2': 'RBiH',
            },
            war_alliance_rbih_hrhb: 1,
            // Retained n91 carries the live condition and a legacy report pressure of 100.
            // The production helper correctly derives live pressure 16 from condition 84.
            war_supply_condition: { RBiH: 84 },
            war_supply_pressure: { RBiH: 100 },
        } as unknown as GameState['political'],
        displacement: {} as GameState['displacement'],
    } as unknown as GameState;
}

function buildVlasicState(opts: {
    turn: number;
    alliance?: number;
    stagingHeld?: boolean;
    objectivesHeldByRs?: boolean;
    addCommanderState?: boolean;
    supplyPressure?: number;
    axisCoordinationLow?: boolean;
}): GameState {
    const cmd: CorpsCommandState = {
        command_span: 8,
        subordinate_count: 8,
        og_slots: 1,
        active_ogs: [],
        corps_exhaustion: 8,
        stance: 'offensive',
        active_operations: [],
        commander_state: (opts.addCommanderState ?? true)
            ? { current_plan: null, decision_trace: null, operation_history: [] } as unknown as CorpsCommandState['commander_state']
            : undefined,
    };

    const controllers: Record<string, FactionId> = {};
    for (const osid of STAGING_ANCHORS) {
        controllers[osid] = (opts.stagingHeld ?? true) ? 'RBiH' : 'RS';
    }
    for (const osid of VLASIC_OBJECTIVES) {
        controllers[osid] = (opts.objectivesHeldByRs ?? true) ? 'RS' : 'RBiH';
    }

    const formations: Record<string, unknown> = {};
    for (const id of VLASIC_BRIGADES) {
        const is717 = id === 'arbih_717th_slavna_mountain';
        const is303 = id === 'arbih_303rd_vitezka_mountain';
        const reserve = is717 || is303;
        formations[id] = {
            id,
            name: id,
            kind: 'brigade',
            // Eleven authored IDs include the inactive 706th. This fixture
            // supplies ten eligible participants because the Guards brigade
            // is available here. That is distinct from the actual retained
            // Guards loan, where only nine participants are expected.
            status: id === 'arbih_706th_muslim_mountain' ? 'inactive' : 'active',
            faction: 'RBiH',
            corps_id: VLASIC_ZENICA_SUPPORT_BRIGADES.includes(id) ? VLASIC_SUPPORT_CORPS : VLASIC_HOST_CORPS,
            personnel: reserve ? 1800 : 1400,
            strength: reserve ? 1800 : 1400,
            officer_quality: opts.axisCoordinationLow ? 0.25 : 0.75,
            cohesion: opts.axisCoordinationLow ? 35 : (reserve ? 62 : 70),
            morale: opts.axisCoordinationLow ? 40 : (reserve ? 95 : 72),
            // Synthetic fully-ready 303rd fixture: inventory matches the existing
            // OOB, but condition fractions are 1/0/0. Actual retained wear differs
            // and must be measured, not inferred from this fixture.
            composition: {
                tanks: is303 ? 2 : 0,
                artillery: is303 ? 3 : 1,
                tank_condition: is303 ? { operational: 1, degraded: 0, non_operational: 0 } : { operational: 0 },
                artillery_condition: is303 ? { operational: 1, degraded: 0, non_operational: 0 } : { operational: 1 },
            },
        };
    }

    return {
        schema_version: 0,
        meta: { turn: opts.turn, seed: 'vlasic-test', phase: 'war' },
        factions: [{
            id: 'RBiH',
            capability_profile: {
                training_quality: opts.axisCoordinationLow ? 0.3 : 0.7,
                organizational_maturity: opts.axisCoordinationLow ? 0.3 : 0.7,
                equipment_access: 0.5,
                equipment_operational: 0.5,
                doctrine_effectiveness: { ATTACK: 0.6, COORDINATED_STRIKE: 0.6 },
            },
        }],
        military: {
            formations,
            front_segments: {},
            front_posture: {},
            front_posture_regions: {},
            front_pressure: {},
            militia_pools: {},
            corps_command: {
                [VLASIC_HOST_CORPS]: cmd,
                [VLASIC_SUPPORT_CORPS]: {
                    ...cmd,
                    command_span: 3,
                    subordinate_count: 3,
                    active_ogs: [],
                    active_operations: [],
                    commander_state: { current_plan: null, decision_trace: null, operation_history: [] } as unknown as CorpsCommandState['commander_state'],
                },
            },
            faction_officer_maturity: { RBiH: opts.axisCoordinationLow ? 1.5 : 3.5 },
        },
        political: {
            political_controllers: controllers,
            war_alliance_rbih_hrhb: opts.alliance ?? 0.65,
            war_supply_pressure: { RBiH: opts.supplyPressure ?? 55 },
        } as unknown as GameState['political'],
        displacement: {} as GameState['displacement'],
    } as unknown as GameState;
}

function buildDonjiVakufState(opts: {
    turn: number;
    stormRuptured?: boolean;
    stagingHeld?: boolean;
    objectivesHeldByRs?: boolean;
    addCommanderState?: boolean;
    supplyPressure?: number;
    axisCoordinationLow?: boolean;
}): GameState {
    const cmd: CorpsCommandState = {
        command_span: 4,
        subordinate_count: 4,
        og_slots: 1,
        active_ogs: [],
        corps_exhaustion: 8,
        stance: 'offensive',
        active_operations: [],
        commander_state: (opts.addCommanderState ?? true)
            ? { current_plan: null, decision_trace: null, operation_history: [] } as unknown as CorpsCommandState['commander_state']
            : undefined,
    };

    const controllers: Record<string, FactionId> = {};
    for (const osid of DONJI_VAKUF_STAGING_ANCHORS) {
        controllers[osid] = (opts.stagingHeld ?? true) ? 'RBiH' : 'RS';
    }
    for (const osid of DONJI_VAKUF_OBJECTIVES) {
        controllers[osid] = (opts.objectivesHeldByRs ?? true) ? 'RS' : 'RBiH';
    }

    const formations: Record<string, unknown> = {};
    for (const id of DONJI_VAKUF_BRIGADES) {
        formations[id] = {
            id,
            name: id,
            kind: 'brigade',
            status: 'active',
            faction: 'RBiH',
            // RF-1 Phase B: hosted on the 7th Corps from week 99
            corps_id: 'arbih_7th_corps',
            own_corps_cmd: 'arbih_7th_corps',
            personnel: 1350,
            strength: 1350,
            officer_quality: opts.axisCoordinationLow ? 0.25 : 0.72,
            cohesion: opts.axisCoordinationLow ? 34 : 68,
            morale: opts.axisCoordinationLow ? 40 : 70,
            composition: {
                tanks: 0,
                artillery: 1,
                tank_condition: { operational: 0 },
                artillery_condition: { operational: 1 },
            },
        };
    }

    return {
        schema_version: 0,
        meta: {
            turn: opts.turn,
            seed: 'donji-vakuf-test',
            phase: 'war',
            operation_storm_turn: (opts.stormRuptured ?? true) ? 172 : undefined,
        },
        factions: [{
            id: 'RBiH',
            capability_profile: {
                training_quality: opts.axisCoordinationLow ? 0.3 : 0.7,
                organizational_maturity: opts.axisCoordinationLow ? 0.3 : 0.7,
                equipment_access: 0.55,
                equipment_operational: 0.55,
                doctrine_effectiveness: { ATTACK: 0.62, COORDINATED_STRIKE: 0.62 },
            },
        }],
        military: {
            formations,
            front_segments: {},
            front_posture: {},
            front_posture_regions: {},
            front_pressure: {},
            militia_pools: {},
            corps_command: { arbih_7th_corps: cmd },
            faction_officer_maturity: { RBiH: opts.axisCoordinationLow ? 1.5 : 3.5 },
            event_last_fired_turn: (opts.stormRuptured ?? true) ? { operation_storm_1995: 172 } : {},
        },
        political: {
            political_controllers: controllers,
            war_supply_pressure: { RBiH: opts.supplyPressure ?? 55 },
            war_alliance_rbih_hrhb: 0.65,
        } as unknown as GameState['political'],
        displacement: {} as GameState['displacement'],
    } as unknown as GameState;
}

async function buildDonjiVakufSourceOobState(turn: number): Promise<GameState> {
    const state = buildDonjiVakufState({ turn });
    // RF-1 Phase B: the source OOB still files these brigades under the 3rd Corps; the
    // production week-99 corps_reorganisation event moves them to the 7th Corps. Start
    // from the source owner and apply the real event, so the operation is spawned against
    // the brigade owner the live game actually has at this turn.
    for (const id of DONJI_VAKUF_BRIGADES) {
        const formation = state.military.formations[id] as { corps_id?: string; own_corps_cmd?: string };
        formation.corps_id = 'arbih_3rd_corps';
        formation.own_corps_cmd = 'arbih_3rd_corps';
    }
    (state.military.formations as Record<string, unknown>)['arbih_7th_corps'] = {
        id: 'arbih_7th_corps', name: 'ARBiH 7th Corps', kind: 'corps', status: 'active', faction: 'RBiH',
    };
    const report = processCorpsReorganisationEvents(state, await loadCorpsReorganisationEvents(process.cwd()));
    expect(report?.transferred.map((t) => t.formation_id).filter((id) => DONJI_VAKUF_BRIGADES.includes(id)).sort())
        .toEqual([...DONJI_VAKUF_BRIGADES].sort());
    return state;
}

function buildPaklarevoState(opts: {
    turn?: number;
    exhaustion?: number;
    supplyPressure?: number;
    activeOgs?: string[];
    lowReadiness?: boolean;
} = {}): GameState {
    const turn = opts.turn ?? 139;
    const plan = {
        plan_id: 'ai-plan-123-unrelated',
        objective_description: 'Unrelated pre-123 plan',
        target_osids: ['op:travnik:paklarevo', 'op:donji_vakuf:komar_2'],
        required_brigades: 4,
        assigned_brigades: [...PAKLAREVO_UNRELATED_PLAN],
        staging_zone: 'travnik',
        status: 'concentrating',
        created_turn: 120,
        target_ready_turn: 125,
        concentration_progress: 0.5,
        viability_score: 0.5,
        source: 'reactive',
    };
    const cmd: CorpsCommandState = {
        command_span: 8,
        subordinate_count: 8,
        og_slots: 1,
        active_ogs: [...(opts.activeOgs ?? [])],
        corps_exhaustion: opts.exhaustion ?? 28,
        stance: 'offensive',
        active_operations: [],
        commander_state: {
            current_plan: plan,
            decision_trace: null,
            operation_history: [],
        } as unknown as CorpsCommandState['commander_state'],
    };
    const formation = (id: string, location_osid: string, cohesion: number) => ({
        id,
        name: id,
        kind: 'brigade',
        status: 'active',
        faction: 'RBiH',
        // RF-1 Phase B: hosted on the 7th Corps from week 99
        corps_id: 'arbih_7th_corps',
        own_corps_cmd: 'arbih_7th_corps',
        personnel: 1800,
        strength: 1800,
        officer_quality: opts.lowReadiness ? 0.2 : 0.75,
        cohesion: opts.lowReadiness ? 30 : cohesion,
        morale: opts.lowReadiness ? 35 : 95,
        location_osid,
        disruption: 0,
        disrupted_turns: 0,
        readiness: 'active',
        posture: 'attack',
        ops: { fatigue: 0, last_supplied_turn: turn },
        composition: {
            tanks: 0,
            artillery: 1,
            tank_condition: { operational: 0 },
            artillery_condition: { operational: 1 },
        },
    });
    const formations: Record<string, unknown> = {
        'arbih_7th_corps': {
            id: 'arbih_7th_corps', name: 'ARBiH 7th Corps', kind: 'corps',
            status: 'active', faction: 'RBiH',
        },
        'arbih_712th_mountain': formation('arbih_712th_mountain', 'op:travnik:turbe_2', 62),
        'arbih_727th_slavna': formation('arbih_727th_slavna', 'op:travnik:ovcarevo', 62),
        'arbih_770th_slavna_mountain': formation('arbih_770th_slavna_mountain', 'op:travnik:gluha_bukovica', 73.13),
        'arbih_708th_mountain': formation('arbih_708th_mountain', 'op:donji_vakuf:medini', 70),
        'arbih_733rd_mountain': formation('arbih_733rd_mountain', 'op:travnik:turbe_2', 70),
        'arbih_717th_slavna_mountain': formation('arbih_717th_slavna_mountain', 'op:travnik:turbe_2', 70),
        'arbih_725th_mountain': formation('arbih_725th_mountain', 'op:travnik:turbe_2', 70),
    };
    return {
        schema_version: 0,
        meta: { turn, seed: 'paklarevo-model-test', phase: 'war' },
        factions: [{
            id: 'RBiH',
            capability_profile: {
                training_quality: opts.lowReadiness ? 0.25 : 0.7,
                organizational_maturity: opts.lowReadiness ? 0.25 : 0.7,
                equipment_access: 0.5,
                equipment_operational: 0.5,
                doctrine_effectiveness: { ATTACK: 0.6, COORDINATED_STRIKE: 0.6 },
            },
        }],
        military: {
            formations,
            front_segments: {},
            front_posture: {},
            front_posture_regions: {},
            front_pressure: {},
            militia_pools: {},
            corps_command: { arbih_7th_corps: cmd },
            faction_officer_maturity: { RBiH: opts.lowReadiness ? 1.2 : 3.5 },
            corps_front_sectors: {
                'sector:arbih_7th_corps:paklarevo': {
                    sector_id: 'sector:arbih_7th_corps:paklarevo',
                    corps_id: 'arbih_7th_corps',
                    assigned_brigade_ids: [...PAKLAREVO_TRIO],
                    reserve_brigade_ids: [...PAKLAREVO_UNRELATED_PLAN],
                    sub_segments: [],
                },
            },
        },
        political: {
            political_controllers: {
                'op:travnik:turbe_2': 'RBiH',
                'op:travnik:paklarevo': 'RS',
            },
            war_supply_pressure: { RBiH: opts.supplyPressure ?? 55 },
            war_alliance_rbih_hrhb: 0.65,
        },
        displacement: {},
    } as unknown as GameState;
}

function buildKupresCincarState(opts: {
    turn: number;
    alliance?: number;
    stagingHeld?: boolean;
    objectivesHeldByRs?: boolean;
    addCommanderState?: boolean;
    supplyPressure?: number;
    axisCoordinationLow?: boolean;
}): GameState {
    const cmd: CorpsCommandState = {
        command_span: 6,
        subordinate_count: 6,
        og_slots: 1,
        active_ogs: [],
        corps_exhaustion: 10,
        stance: 'offensive',
        active_operations: [],
        commander_state: (opts.addCommanderState ?? true)
            ? { current_plan: null, decision_trace: null, operation_history: [] } as unknown as CorpsCommandState['commander_state']
            : undefined,
    };

    const controllers: Record<string, FactionId> = {};
    for (const osid of KUPRES_STAGING_ANCHORS) {
        controllers[osid] = (opts.stagingHeld ?? true) ? 'HRHB' : 'RS';
    }
    for (const osid of [...KUPRES_OBJECTIVES, ...KUPRES_GLAMOC_SHOULDER_OBJECTIVES]) {
        controllers[osid] = (opts.objectivesHeldByRs ?? true) ? 'RS' : 'HRHB';
    }

    const formations: Record<string, unknown> = {};
    for (const id of KUPRES_BRIGADES) {
        formations[id] = {
            id,
            name: id,
            kind: 'brigade',
            status: 'active',
            faction: 'HRHB',
            corps_id: 'hvo_tomislavgrad',
            personnel: 1450,
            strength: 1450,
            officer_quality: opts.axisCoordinationLow ? 0.25 : 0.72,
            cohesion: opts.axisCoordinationLow ? 34 : 68,
            morale: opts.axisCoordinationLow ? 40 : 70,
            composition: {
                tanks: 1,
                artillery: 2,
                tank_condition: { operational: 1 },
                artillery_condition: { operational: 2 },
            },
        };
    }

    return {
        schema_version: 0,
        meta: { turn: opts.turn, seed: 'kupres-cincar-test', phase: 'war', hv_brigades_spawned: true },
        factions: [{
            id: 'HRHB',
            capability_profile: {
                training_quality: opts.axisCoordinationLow ? 0.3 : 0.7,
                organizational_maturity: opts.axisCoordinationLow ? 0.3 : 0.7,
                equipment_access: 0.65,
                equipment_operational: 0.65,
                doctrine_effectiveness: { ATTACK: 0.65, COORDINATED_STRIKE: 0.65 },
            },
        }],
        military: {
            formations,
            front_segments: {},
            front_posture: {},
            front_posture_regions: {},
            front_pressure: {},
            militia_pools: {},
            corps_command: { hvo_tomislavgrad: cmd },
            faction_officer_maturity: { HRHB: opts.axisCoordinationLow ? 1.5 : 3.5 },
        },
        political: {
            political_controllers: controllers,
            war_alliance_rbih_hrhb: opts.alliance ?? 0.65,
            war_supply_pressure: { HRHB: opts.supplyPressure ?? 55 },
            rbih_hrhb_state: { washington_signed: true, washington_turn: 85 },
        } as unknown as GameState['political'],
        displacement: {} as GameState['displacement'],
    } as unknown as GameState;
}

function buildKonjicState(opts: {
    turn: number;
    stagingHeld?: boolean;
    objectivesHeldByRs?: boolean;
    alliance?: number;
    addCommanderState?: boolean;
    supplyPressure?: number;
    axisCoordinationLow?: boolean;
    missingCommand?: boolean;
}): GameState {
    const low = opts.axisCoordinationLow ?? false;
    const cmd: CorpsCommandState = {
        command_span: 2,
        subordinate_count: 2,
        og_slots: 1,
        active_ogs: [],
        corps_exhaustion: low ? 100 : 8,
        stance: 'offensive',
        active_operations: [],
        commander_state: (opts.addCommanderState ?? true)
            ? { current_plan: null, decision_trace: null, operation_history: [] } as unknown as CorpsCommandState['commander_state']
            : undefined,
    };

    const controllers: Record<string, FactionId> = {
        'op:konjic:konjic_2': (opts.stagingHeld ?? true) ? 'RBiH' : 'RS',
        'op:konjic:bijela_2': (opts.objectivesHeldByRs ?? true) ? 'RS' : 'RBiH',
        'op:konjic:glavaticevo_2': (opts.objectivesHeldByRs ?? true) ? 'RS' : 'RBiH',
        'op:konjic:ljuta': (opts.objectivesHeldByRs ?? true) ? 'RS' : 'RBiH',
    };

    const formations: Record<string, unknown> = {
        arbih_4th_corps: {
            id: 'arbih_4th_corps',
            name: 'ARBiH 4th Corps',
            kind: 'corps',
            status: 'active',
            faction: 'RBiH',
            corps_id: 'arbih_4th_corps',
            personnel: 50,
            cohesion: 80,
            morale: 75,
        },
    };
    for (const id of ['arbih_443rd_mountain', 'arbih_450th_light', 'arbih_4th_muslim_light']) {
        formations[id] = {
            id,
            name: id,
            kind: 'brigade',
            status: 'active',
            faction: 'RBiH',
            corps_id: 'arbih_4th_corps',
            personnel: low ? 100 : 1800,
            strength: low ? 100 : 1800,
            officer_quality: low ? 0.1 : 0.75,
            cohesion: low ? 10 : 62,
            morale: low ? 10 : 97,
            composition: {
                tanks: 0,
                artillery: 1,
                tank_condition: { operational: 0 },
                artillery_condition: { operational: 1 },
            },
        };
    }

    return {
        schema_version: 0,
        meta: { turn: opts.turn, seed: 'konjic-test', phase: 'war' },
        factions: [{
            id: 'RBiH',
            capability_profile: {
                training_quality: low ? 0.3 : 0.7,
                organizational_maturity: low ? 0.3 : 0.7,
                equipment_access: 0.5,
                equipment_operational: 0.5,
                doctrine_effectiveness: { ATTACK: 0.6, COORDINATED_STRIKE: 0.6 },
            },
        }],
        military: {
            formations,
            front_segments: {},
            front_posture: {},
            front_posture_regions: {},
            front_pressure: {},
            militia_pools: {},
            corps_command: opts.missingCommand ? {} : { arbih_4th_corps: cmd },
            faction_officer_maturity: { RBiH: low ? 1 : 3.5 },
        },
        political: {
            political_controllers: controllers,
            war_alliance_rbih_hrhb: opts.alliance ?? 0.65,
            war_supply_pressure: { RBiH: opts.supplyPressure ?? 55 },
        } as unknown as GameState['political'],
        displacement: {} as GameState['displacement'],
    } as unknown as GameState;
}

describe('Central Bosnia / Vlasic operation opportunity catalog', () => {
    it('authors BEHAR-I as a Toljenak-only allocation that the catalog roster no longer admits (calib2 apr1995 P9)', () => {
        expect(BEHAR_I_94_OPPORTUNITY).toMatchObject({
            opportunity_id: 'behar_i_94',
            name: 'Operation Behar-I',
            faction: 'RBiH',
            primary_corps: 'arbih_1st_corps',
            staging_osid: BEHAR_I_STAGING,
            planning_duration: 3,
        });
        expect(BEHAR_I_94_OPPORTUNITY).not.toHaveProperty('min_attack_outcome');
        expect(BEHAR_I_94_OPPORTUNITY).not.toHaveProperty('coordinated_advance');
        expect(BEHAR_I_94_OPPORTUNITY.axes).toEqual([expect.objectContaining({
            axis_id: 'nisici_plateau',
            brigades: BEHAR_I_CATALOG_BRIGADES,
            staging_osid: BEHAR_I_STAGING,
            objectives: [BEHAR_I_TARGET],
        })]);
        expect(preflightOpportunityAdmission(buildBeharIState({ turn: 133 }), BEHAR_I_94_OPPORTUNITY))
            .toMatchObject({ admitted: false, selected_participants: 1, required_participants: 2 });
        expect(BEHAR_I_94_OPPORTUNITY.citations.join('\n')).toContain(
            'docs/40_reports/implemented/20261023_BEHAR_I_TOLJENAK_CANDIDATE.md',
        );
        expect(BEHAR_I_94_OPPORTUNITY.citations.join('\n')).toContain(
            'current-model predecessor allocation only, with no exact capturing formation claim',
        );
        expect(CENTRAL_BOSNIA_VLASIC_OPPORTUNITIES).toContain(BEHAR_I_94_OPPORTUNITY);
        expect(OPERATION_OPPORTUNITY_CATALOG).toContain(BEHAR_I_94_OPPORTUNITY);

        withBeharIFixtureRoster(() => {
            const eligible = buildBeharIState({ turn: 133 });
            expect(isOpportunityEligible(
                BEHAR_I_94_OPPORTUNITY,
                evaluateAxes(eligible, 133, BEHAR_I_94_OPPORTUNITY),
            )).toBe(true);
            for (const turn of [132, 134]) {
                const state = buildBeharIState({ turn });
                expect(isOpportunityEligible(
                    BEHAR_I_94_OPPORTUNITY,
                    evaluateAxes(state, turn, BEHAR_I_94_OPPORTUNITY),
                )).toBe(false);
            }
        });
    });

    it('admits both live proxies deterministically and rejects an unavailable or committed proxy (fixture roster)', () => withBeharIFixtureRoster(() => {
        const state = buildBeharIState({ turn: 133 });
        expect(preflightOpportunityAdmission(state, BEHAR_I_94_OPPORTUNITY))
            .toEqual({ admitted: true, selected_participants: 2, required_participants: 2, reason: null });

        const reversed = buildBeharIState({ turn: 133, reverseInsertion: true });
        runOpportunityEvaluationStep(state, 133);
        runOpportunityEvaluationStep(reversed, 133);
        applyOpportunityDecision(state, 133, buildProposalId('behar_i_94', 133), 'approve');
        applyOpportunityDecision(reversed, 133, buildProposalId('behar_i_94', 133), 'approve');
        const operation = state.military.corps_command!.arbih_1st_corps.active_operations[0];
        const reversedOperation = reversed.military.corps_command!.arbih_1st_corps.active_operations[0];
        expect(operation).toEqual(reversedOperation);
        expect(operation).toMatchObject({
            name: 'Operation Behar-I',
            phase: 'planning',
            phase_started_turn: 133,
            planning_duration: 3,
            participating_brigades: BEHAR_I_BRIGADES,
            objectives: [BEHAR_I_TARGET],
        });
        expect(state.political.political_controllers![BEHAR_I_TARGET]).toBe('RS');
        expect(JSON.parse(JSON.stringify(operation))).toEqual(operation);

        const unavailable = buildBeharIState({ turn: 133 });
        unavailable.military.formations!.arbih_164th_mountain!.status = 'inactive';
        expect(preflightOpportunityAdmission(unavailable, BEHAR_I_94_OPPORTUNITY))
            .toMatchObject({ admitted: false, selected_participants: 1, required_participants: 2 });

        const committed = buildBeharIState({ turn: 133 });
        committed.military.corps_command!.arbih_1st_corps.active_operations.push({
            name: 'Existing operation', type: 'sector_attack', phase: 'execution', started_turn: 120,
            phase_started_turn: 120, participating_brigades: ['arbih_162nd_mountain'], objectives: ['op:test:other'],
        } as never);
        expect(preflightOpportunityAdmission(committed, BEHAR_I_94_OPPORTUNITY))
            .toMatchObject({ admitted: false, selected_participants: 1, required_participants: 2 });
    }));

    it('uses ordinary friendly routes to assemble both proxies within the three-turn assembly budget', () => {
        const state = buildBeharIState({ turn: 133 });
        for (const id of BEHAR_I_BRIGADES) {
            expect(canFormationReachAssemblyInTime(
                state,
                id,
                'arbih_1st_corps',
                'RBiH',
                BEHAR_I_TARGET,
                3,
                BEHAR_I_GRAPH,
                new Map(),
                { by_sid: {} },
            )).toBe(true);
        }
        const broken = new Map(BEHAR_I_GRAPH);
        // Ravne is already in the objective's assembly sector. Isolate the
        // 164th's actual approach instead of treating the staged 162nd as remote.
        for (const [osid, neighbours] of broken) {
            broken.set(osid, neighbours.filter((neighbour) => neighbour !== 'op:vares:gornja_borovica_2'));
        }
        broken.set('op:vares:gornja_borovica_2', []);
        expect(canFormationReachAssemblyInTime(
            state,
            'arbih_164th_mountain',
            'arbih_1st_corps',
            'RBiH',
            BEHAR_I_TARGET,
            3,
            broken,
            new Map(),
            { by_sid: {} },
        )).toBe(false);
    });

    it('uses the real planning clock, normal march, order emitter, and ordinary combat resolver (fixture roster)', () => withBeharIFixtureRoster(() => {
        const state = buildBeharIState({ turn: 133 });
        state.factions!.push({ id: 'RS' } as never);
        // Constructed thin defender: proves ordinary defended-combat capability only.
        // The retained n91 evidence does not identify a Toljenak-resident formation at t130-136.
        state.military.formations!.toljenak_defender = {
            id: 'toljenak_defender', name: 'Constructed Toljenak defender', kind: 'brigade', status: 'active',
            faction: 'RS', corps_id: 'vrs_sarajevo_romanija', personnel: 100, cohesion: 20, morale: 20,
            location_osid: BEHAR_I_TARGET, posture: 'defend',
            composition: {
                infantry: 100, tanks: 0, artillery: 0, aa_systems: 0,
                tank_condition: { operational: 0 }, artillery_condition: { operational: 0 },
            },
        } as never;
        state.military.casualty_ledger = initializeCasualtyLedger(['RBiH', 'RS']);
        runOpportunityEvaluationStep(state, 133);
        applyOpportunityDecision(state, 133, buildProposalId('behar_i_94', 133), 'approve');
        const operation = state.military.corps_command!.arbih_1st_corps.active_operations[0]!;
        const ctx = {
            edges: BEHAR_I_EDGES,
            adjacency: BEHAR_I_GRAPH,
            reverseMap: new Map(),
            supplyStateByOsid: {} as never,
            osidPopulationMap: new Map(),
        };

        // Match the production turn order: advance existing column movement before
        // generating this turn's bot orders. The 162nd is already on the real
        // Ravne-Toljenak contact; the 164th alone marches one hop to Budozelje.
        state.meta.turn = 133;
        processOsidColumnMovement(state, BEHAR_I_EDGES, new Map(), { by_sid: {} }, BEHAR_I_GRAPH);
        advanceSectorOffensives(state, undefined, undefined, BEHAR_I_GRAPH);
        expect(operation.phase).toBe('planning');
        generateAllBotOrdersOsid(state, ['RBiH'], ctx, {
            brigadeFilter: (formation) => BEHAR_I_BRIGADES.includes(formation.id),
        });
        expect(state.military.brigade_attack_orders).toEqual({});
        expect(state.military.formations!.arbih_162nd_mountain!.location_osid).toBe('op:vares:ravne');
        expect(state.military.brigade_movement_orders?.arbih_162nd_mountain).toBeUndefined();
        expect(state.military.formations!.arbih_164th_mountain!.location_osid).toBe('op:vares:gornja_borovica_2');
        expect(state.military.brigade_movement_orders?.arbih_164th_mountain?.destination_sids)
            .toEqual([BEHAR_I_STAGING]);

        state.meta.turn = 134;
        processOsidColumnMovement(state, BEHAR_I_EDGES, new Map(), { by_sid: {} }, BEHAR_I_GRAPH);
        advanceSectorOffensives(state, undefined, undefined, BEHAR_I_GRAPH);
        expect(operation.phase).toBe('planning');
        expect(state.political.political_controllers![BEHAR_I_TARGET]).toBe('RS');
        generateAllBotOrdersOsid(state, ['RBiH'], ctx, {
            brigadeFilter: (formation) => BEHAR_I_BRIGADES.includes(formation.id),
        });
        expect(state.military.brigade_attack_orders).toEqual({});
        expect(state.military.formations!.arbih_162nd_mountain!.location_osid).toBe('op:vares:ravne');
        expect(state.military.formations!.arbih_164th_mountain!.location_osid).toBe('op:vares:gornja_borovica_2');
        expect(state.military.brigade_movement_state?.arbih_164th_mountain).toMatchObject({
            status: 'in_transit',
            destination_sids: [BEHAR_I_STAGING],
            path: ['op:vares:gornja_borovica_2', BEHAR_I_STAGING],
            turns_remaining: 1,
        });

        state.meta.turn = 135;
        processOsidColumnMovement(state, BEHAR_I_EDGES, new Map(), { by_sid: {} }, BEHAR_I_GRAPH);
        expect(state.military.formations!.arbih_162nd_mountain!.location_osid).toBe('op:vares:ravne');
        expect(state.military.formations!.arbih_164th_mountain!.location_osid).toBe(BEHAR_I_STAGING);
        advanceSectorOffensives(state, undefined, undefined, BEHAR_I_GRAPH);
        expect(operation).toMatchObject({ phase: 'execution', phase_started_turn: 135 });

        const negative = structuredClone(state);
        const negativeReport = resolveAttackOrdersOsid(negative, BEHAR_I_EDGES, BEHAR_I_GRAPH);
        expect(negativeReport.flips_applied).toBe(0);
        expect(negative.political.political_controllers![BEHAR_I_TARGET]).toBe('RS');

        generateAllBotOrdersOsid(state, ['RBiH'], ctx, {
            brigadeFilter: (formation) => BEHAR_I_BRIGADES.includes(formation.id),
        });
        expect(state.military.brigade_attack_orders).toEqual(Object.fromEntries(
            BEHAR_I_BRIGADES.map((id) => [id, BEHAR_I_TARGET]),
        ));
        // Ordinary nongated operations do not synthesize a phase-gate owner receipt.
        // Resolver attribution below proves these emitted orders belong to the live operation.
        expect(BEHAR_I_BRIGADES.map((id) => buildAttackOrderOwner(state, id, BEHAR_I_TARGET, 135)))
            .toEqual([null, null]);
        const report = resolveAttackOrdersOsid(state, BEHAR_I_EDGES, BEHAR_I_GRAPH);

        expect(report.flips_applied).toBe(1);
        expect(state.political.political_controllers![BEHAR_I_TARGET]).toBe('RBiH');
        expect(report.battles).toHaveLength(1);
        expect(report.battles[0]).toMatchObject({
            target_osid: BEHAR_I_TARGET,
            attacker_faction: 'RBiH',
            attacker_won: true,
            operation_id: 'arbih_1st_corps:Operation Behar-I:t133',
            operation_name: 'Operation Behar-I',
        });
        expect(report.battles[0]!.attacker_brigades).toEqual(BEHAR_I_BRIGADES);
        expect(report.battles[0]!.contributing_operation_ids)
            .toEqual(['arbih_1st_corps:Operation Behar-I:t133']);
    }));

    it('exposes Central Bosnia opportunities through their family export and the canonical catalog', () => {
        expect(CENTRAL_BOSNIA_VLASIC_OPPORTUNITIES).toEqual([
            BEHAR_I_94_OPPORTUNITY,
            KUPRES_CINCAR_94_OPPORTUNITY,
            VLASIC_RIDGE_95_OPPORTUNITY,
            DONJI_VAKUF_95_OPPORTUNITY,
            OPERATION_OPPORTUNITY_CATALOG.find(d => d.opportunity_id === 'konjic_september_94')!,
            PAKLAREVO_LOCAL_94_MODEL_OPPORTUNITY,
            OPERATION_OPPORTUNITY_CATALOG.find(d => d.opportunity_id === 'treskavica_95')!,
        ]);
        expect(OPERATION_OPPORTUNITY_CATALOG.some(d => d.opportunity_id === 'kupres_cincar_94')).toBe(true);
        expect(OPERATION_OPPORTUNITY_CATALOG.some(d => d.opportunity_id === 'vlasic_ridge_95')).toBe(true);
        expect(OPERATION_OPPORTUNITY_CATALOG.some(d => d.opportunity_id === 'donji_vakuf_95')).toBe(true);
        expect(KUPRES_CINCAR_94_OPPORTUNITY.family).toBe('central_bosnia_vlasic');
        expect(KUPRES_CINCAR_94_OPPORTUNITY.tier).toBe('T1');
        expect(KUPRES_CINCAR_94_OPPORTUNITY.faction).toBe('HRHB');
        expect(KUPRES_CINCAR_94_OPPORTUNITY.primary_corps).toBe('hvo_tomislavgrad');
        expect(KUPRES_CINCAR_94_OPPORTUNITY.variants?.map(v => v.variant_id).sort())
            .toEqual(['glamoc_shoulder', 'kupres_line_only']);
        expect(VLASIC_RIDGE_95_OPPORTUNITY.family).toBe('central_bosnia_vlasic');
        expect(VLASIC_RIDGE_95_OPPORTUNITY.tier).toBe('T1');
        expect(VLASIC_RIDGE_95_OPPORTUNITY.faction).toBe('RBiH');
        // RF-1 Phase B: hosted on the 7th Corps from week 99
        expect(VLASIC_RIDGE_95_OPPORTUNITY.primary_corps).toBe('arbih_7th_corps');
        expect(VLASIC_RIDGE_95_OPPORTUNITY.variants?.map(v => v.variant_id).sort())
            .toEqual(['ridge_probe']);
        expect(DONJI_VAKUF_95_OPPORTUNITY.family).toBe('central_bosnia_vlasic');
        expect(DONJI_VAKUF_95_OPPORTUNITY.tier).toBe('T1');
        expect(DONJI_VAKUF_95_OPPORTUNITY.faction).toBe('RBiH');
        // RF-1 Phase B: hosted on the 7th Corps from week 99
        expect(DONJI_VAKUF_95_OPPORTUNITY.primary_corps).toBe('arbih_7th_corps');
    });

    it('uses only exact repository OOB IDs for the Paklarevo local trio', () => {
        const rows = oobBrigades as Array<{ id?: string }>;
        const ids = new Set(rows.map((row) => row.id).filter((id): id is string => typeof id === 'string'));
        const expected = [
            'arbih_712th_mountain',
            'arbih_727th_slavna',
            'arbih_770th_slavna_mountain',
        ];
        for (const id of expected) expect(ids.has(id), `${id} must exist in repository OOB`).toBe(true);
        expect(ids.has('arbih_770th_mountain')).toBe(false);
        expect(PAKLAREVO_LOCAL_94_MODEL_OPPORTUNITY.axes[0]!.brigades).toEqual(expected);
    });

    it('admits the modeled Paklarevo local trio at turn 139 with ordinary planning and no state side effects', () => {
        const def = PAKLAREVO_LOCAL_94_MODEL_OPPORTUNITY;
        expect(def.opportunity_id).toBe('paklarevo_local_94_model');
        expect(def.name).toBe('Paklarevo Local Concentration (Model)');
        expect(def.tier).toBe('T1');
        expect(def.family).toBe('central_bosnia_vlasic');
        expect(def.faction).toBe('RBiH');
        // RF-1 Phase B: hosted on the 7th Corps from week 99
        expect(def.primary_corps).toBe('arbih_7th_corps');
        expect(def.historical_exit_class).toBe('did_not_launch');
        expect(def.citations).toEqual([]);
        expect(def.variants).toBeUndefined();
        expect((def as any).min_attack_outcome).toBeUndefined();
        expect((def as any).targets_friendly_overrides).toBeUndefined();
        expect(def.axes).toHaveLength(1);
        expect([...def.axes[0]!.brigades].sort()).toEqual([...PAKLAREVO_TRIO].sort());
        expect(def.axes[0]!.objectives).toEqual(['op:travnik:paklarevo']);
        expect(def.axes[0]!.staging_osid).toBe('op:travnik:turbe_2');
        const state = buildPaklarevoState();
        const cmd = state.military.corps_command!.arbih_7th_corps;
        const planBefore = structuredClone((cmd.commander_state as any).current_plan);
        const controllersBefore = structuredClone(state.political.political_controllers);
        const locationsBefore = Object.fromEntries(PAKLAREVO_TRIO.map((id) => [
            id,
            state.military.formations![id]!.location_osid,
        ]));
        const attackBefore = structuredClone(state.military.brigade_attack_orders);
        const movementBefore = structuredClone(state.military.brigade_movement_orders);
        expect(preflightOpportunityAdmission(state, def, def.axes, 'standard', 139)).toEqual({
            admitted: true,
            selected_participants: 3,
            required_participants: 2,
            reason: null,
        });

        runOpportunityEvaluationStep(state, 139);
        const proposal = state.military.operation_opportunities
            ?.find((entry) => entry.opportunity_id === 'paklarevo_local_94_model');
        expect(proposal).toBeDefined();
        expect(proposal!.status).toBe('eligible_pending_review');
        const approved = applyOpportunityDecision(
            state,
            139,
            buildProposalId('paklarevo_local_94_model', 139),
            'approve',
        );
        expect(approved?.status).toBe('approved');

        const op = cmd.active_operations.find((entry) => entry.name === 'Paklarevo Local Concentration (Model)');
        expect(op).toBeDefined();
        expect(op!.phase).toBe('planning');
        expect(op!.planning_duration).toBe(2);
        expect([...op!.participating_brigades].sort()).toEqual([...PAKLAREVO_TRIO].sort());
        expect(op!.axes).toHaveLength(1);
        expect([...op!.axes![0]!.assigned_brigades].sort()).toEqual([...PAKLAREVO_TRIO].sort());
        expect(op!.axes![0]!.objectives).toEqual(['op:travnik:paklarevo']);
        expect(op!.axes![0]!.staging_osid).toBe('op:travnik:turbe_2');
        expect(new Set(op!.axes![0]!.assigned_brigades).size).toBe(3);
        expect((cmd.commander_state as any).current_plan).toEqual(planBefore);
        expect(state.political.political_controllers).toEqual(controllersBefore);
        expect(Object.fromEntries(PAKLAREVO_TRIO.map((id) => [
            id,
            state.military.formations![id]!.location_osid,
        ]))).toEqual(locationsBefore);
        expect(state.military.brigade_attack_orders).toEqual(attackBefore);
        expect(state.military.brigade_movement_orders).toEqual(movementBefore);
    });

    it('admits the exact Paklarevo trio through the normal synchronous bot decision path without side effects', () => {
        const expectedTrio = [
            'arbih_712th_mountain',
            'arbih_727th_slavna',
            'arbih_770th_slavna_mountain',
        ];
        const state = buildPaklarevoState();
        const cmd = state.military.corps_command!.arbih_7th_corps;
        const planBefore = structuredClone((cmd.commander_state as any).current_plan);
        const controllersBefore = structuredClone(state.political.political_controllers);
        const locationsBefore = Object.fromEntries(expectedTrio.map((id) => [
            id,
            state.military.formations![id]!.location_osid,
        ]));
        const attackBefore = structuredClone(state.military.brigade_attack_orders);
        const movementBefore = structuredClone(state.military.brigade_movement_orders);

        runOpportunityEvaluationStep(state, 139);
        const outcomes = applyBotOpportunityDecisions(
            state,
            139,
            null,
            [PAKLAREVO_LOCAL_94_MODEL_OPPORTUNITY],
        );
        expect(outcomes.some((outcome) => outcome.decision_applied && outcome.proposal?.status === 'approved')).toBe(true);
        const op = cmd.active_operations.find((entry) => entry.name === 'Paklarevo Local Concentration (Model)');
        expect(op).toBeDefined();
        expect(op!.phase).toBe('planning');
        expect(op!.planning_duration).toBe(2);
        expect([...op!.participating_brigades].sort()).toEqual([...expectedTrio].sort());
        expect(op!.axes).toHaveLength(1);
        expect([...op!.axes![0]!.assigned_brigades].sort()).toEqual([...expectedTrio].sort());
        expect(op!.axes![0]!.objectives).toEqual(['op:travnik:paklarevo']);
        expect(new Set(op!.axes![0]!.assigned_brigades).size).toBe(3);
        expect((cmd.commander_state as any).current_plan).toEqual(planBefore);
        expect(state.political.political_controllers).toEqual(controllersBefore);
        expect(Object.fromEntries(expectedTrio.map((id) => [
            id,
            state.military.formations![id]!.location_osid,
        ]))).toEqual(locationsBefore);
        expect(state.military.brigade_attack_orders).toEqual(attackBefore);
        expect(state.military.brigade_movement_orders).toEqual(movementBefore);
    });

    it('opens the Paklarevo model on turn 139 only (before Slap claims the 712th at 140)', () => {
        const def = PAKLAREVO_LOCAL_94_MODEL_OPPORTUNITY;
        for (const turn of [139]) {
            const state = buildPaklarevoState({ turn });
            expect(isOpportunityEligible(def, evaluateAxes(state, turn, def)), `turn ${turn}`).toBe(true);
        }
        // The old single turn 123 is now closed: it never fired in the measured
        // campaign because Operacija Ihlas held the 712th.
        expect(isOpportunityEligible(def, evaluateAxes(buildPaklarevoState({ turn: 123 }), 123, def))).toBe(false);
        // Calibration 2026-11-06: 133-138 closed. Opening at 137 attacked before the 770th
        // arrived and failed, which kept three brigades out of the Vlasic ridge operation.
        for (const turn of [133, 136, 138]) {
            expect(isOpportunityEligible(def, evaluateAxes(buildPaklarevoState({ turn }), turn, def)), `turn ${turn}`).toBe(false);
        }
    });

    it('rejects the Paklarevo model before and after its turn-139 window without reserving the trio', () => {
        for (const turn of [138, 140]) {
            const state = buildPaklarevoState({ turn });
            const def = PAKLAREVO_LOCAL_94_MODEL_OPPORTUNITY;
            expect(isOpportunityEligible(def, evaluateAxes(state, turn, def))).toBe(false);
            runOpportunityEvaluationStep(state, turn);
            expect(state.military.operation_opportunities ?? []).toEqual([]);
            expect(state.military.corps_command!.arbih_7th_corps.active_operations).toEqual([]);
            expect(state.military.brigade_movement_orders).toEqual(undefined);
            expect(PAKLAREVO_TRIO.map((id) => state.military.formations![id]!.location_osid))
                .toEqual(['op:travnik:turbe_2', 'op:travnik:ovcarevo', 'op:travnik:gluha_bukovica']);
        }
    });

    it('enforces exhaustion, readiness, logistics and ordinary slot gates for the Paklarevo model', () => {
        const def = PAKLAREVO_LOCAL_94_MODEL_OPPORTUNITY;
        expect(preflightOpportunityAdmission(buildPaklarevoState({ exhaustion: 28 }), def, def.axes, 'standard', 133).admitted)
            .toBe(true);
        for (const state of [
            buildPaklarevoState({ exhaustion: 31 }),
            buildPaklarevoState({ supplyPressure: 95 }),
            buildPaklarevoState({ activeOgs: ['held-og'] }),
            buildPaklarevoState({ lowReadiness: true }),
        ]) {
            runOpportunityEvaluationStep(state, 133);
            expect((state.military.operation_opportunities ?? [])
                .find((entry) => entry.opportunity_id === 'paklarevo_local_94_model')).toBeUndefined();
        }
    });

    it('blocks the Paklarevo model when any exact trio member is missing, inactive, moving or already committed', () => {
        const def = PAKLAREVO_LOCAL_94_MODEL_OPPORTUNITY;
        const cases: GameState[] = [];
        const missing = buildPaklarevoState();
        delete missing.military.formations!['arbih_712th_mountain'];
        cases.push(missing);
        const inactive = buildPaklarevoState();
        inactive.military.formations!['arbih_727th_slavna']!.status = 'inactive';
        cases.push(inactive);
        const moving = buildPaklarevoState();
        moving.military.brigade_movement_state = {
            'arbih_770th_slavna_mountain': { status: 'in_transit', destination_sids: ['op:travnik:paklarevo'] },
        } as any;
        cases.push(moving);
        const committed = buildPaklarevoState();
        committed.military.corps_command!.arbih_7th_corps.active_operations.push({
            name: 'Unrelated Live Ownership',
            type: 'sector_attack',
            phase: 'execution',
            started_turn: 120,
            phase_started_turn: 121,
            participating_brigades: ['arbih_770th_slavna_mountain'],
            objectives: ['op:travnik:paklarevo'],
            current_objective_index: 0,
        } as any);
        cases.push(committed);

        for (const state of cases) {
            expect(isOpportunityEligible(def, evaluateAxes(state, 133, def))).toBe(false);
            runOpportunityEvaluationStep(state, 133);
            expect((state.military.operation_opportunities ?? [])
                .find((entry) => entry.opportunity_id === 'paklarevo_local_94_model')).toBeUndefined();
        }
    });

    it('authors the March Vlašić ridge axis without Varošluk, retaining the two Domet-1 targets', () => {
        // 2026-09-28 owner-approved scope correction (PROJECT_LEDGER.md "Owner
        // approval for March Vlašić objective scope"; 2026-09-02 Historian ruling
        // docs/PROJECT_LEDGER_ARCHIVE_2026Q3.md:8714-8781): Varošluk/Komar is a
        // September 1995 Donji Vakuf objective, not a Domet-1 (20-24 Mar 1995) one.
        const ridgeAxis = VLASIC_RIDGE_95_OPPORTUNITY.axes[0];
        expect(ridgeAxis.objectives).toEqual([
            'op:travnik:paklarevo',
            'op:travnik:gornje_krcevine',
        ]);
        expect(ridgeAxis.objectives).not.toContain('op:travnik:varosluk');

        const probeAxis = VLASIC_RIDGE_95_OPPORTUNITY.variants
            ?.find(v => v.variant_id === 'ridge_probe')?.axes[0];
        expect(probeAxis?.objectives).toEqual([
            'op:travnik:paklarevo',
            'op:travnik:gornje_krcevine',
        ]);
    });

    it('authors the exact eleven-ID main Vlašić roster in priority order after the original six', () => {
        // RF-1 Phase B: hosted on the 7th Corps from week 99. The former single 11-ID axis is
        // split: the 7th Corps ridge axis keeps the original six, the Guards and the 717th; the
        // three Zenica brigades stay in the 3rd Corps on a support axis (same objectives/staging).
        expect(VLASIC_RIDGE_95_OPPORTUNITY.axes).toHaveLength(2);
        const ridgeAxis = VLASIC_RIDGE_95_OPPORTUNITY.axes[0];
        const supportAxis = VLASIC_RIDGE_95_OPPORTUNITY.axes[1];
        expect(ridgeAxis.axis_id).toBe('vlasic_travnik_ridge');
        expect(ridgeAxis.corps).toBe(VLASIC_HOST_CORPS);
        expect(ridgeAxis.brigades).toEqual(VLASIC_RIDGE_AXIS_BRIGADES);
        expect(supportAxis.axis_id).toBe('vlasic_zenica_support');
        expect(supportAxis.corps).toBe(VLASIC_SUPPORT_CORPS);
        expect(supportAxis.brigades).toEqual(VLASIC_ZENICA_SUPPORT_BRIGADES);
        expect(supportAxis.objectives).toEqual(ridgeAxis.objectives);
        expect(supportAxis.staging_osid).toBe(ridgeAxis.staging_osid);
        const authored = [...ridgeAxis.brigades, ...supportAxis.brigades];
        expect(authored).toEqual(VLASIC_BRIGADES);
        expect(ridgeAxis.brigades.slice(0, 6)).toEqual([
            'arbih_17th_vitezka_mountain',
            'arbih_706th_muslim_mountain',
            'arbih_727th_slavna',
            'arbih_712th_mountain',
            'arbih_737th_muslim_light',
            'arbih_705th_slavna_mountain',
        ]);
        expect(new Set(authored).size).toBe(11);
        expect(ridgeAxis.brigades).toContain('arbih_717th_slavna_mountain');
        expect(supportAxis.brigades).toContain('arbih_303rd_vitezka_mountain');

        const probeAxis = VLASIC_RIDGE_95_OPPORTUNITY.variants
            ?.find(v => v.variant_id === 'ridge_probe')?.axes[0];
        expect(probeAxis?.brigades).toEqual([
            'arbih_17th_vitezka_mountain',
            'arbih_706th_muslim_mountain',
            'arbih_727th_slavna',
        ]);
    });

    it('derives the five-brigade minimum from eleven authored IDs and keeps ten eligible fixture participants', () => {
        const state = buildVlasicState({ turn: 155 });
        const active = VLASIC_BRIGADES.filter(
            (id) => (state.military.formations![id] as { status?: string }).status === 'active',
        );
        expect(active).toHaveLength(10);
        expect(active).toContain('arbih_717th_slavna_mountain');
        expect(active).toContain('arbih_303rd_vitezka_mountain');
        expect(active).not.toContain('arbih_706th_muslim_mountain');

        const def = VLASIC_RIDGE_95_OPPORTUNITY;
        expect(preflightOpportunityAdmission(state, def, def.axes, 'minimum', 155)).toEqual({
            admitted: true,
            selected_participants: 5,
            required_participants: 2,
            reason: null,
        });
        expect(preflightOpportunityAdmission(state, def, def.axes, 'standard', 155)).toEqual({
            admitted: true,
            selected_participants: 10,
            required_participants: 2,
            reason: null,
        });
    });

    it('refuses a one-live roster below the ordinary operation floor', () => {
        const state = buildVlasicState({ turn: 155 });
        const keep = new Set(['arbih_17th_vitezka_mountain']);
        for (const id of VLASIC_BRIGADES) {
            if (!keep.has(id)) (state.military.formations![id] as { status?: string }).status = 'inactive';
        }
        const def = VLASIC_RIDGE_95_OPPORTUNITY;
        const result = preflightOpportunityAdmission(state, def, def.axes, 'minimum', 155);
        expect(result.admitted).toBe(false);
        expect(result.selected_participants).toBe(1);
        expect(result.required_participants).toBe(2);
    });

    it('admits 314 as a normal active same-corps participant', () => {
        const state = buildVlasicState({ turn: 155 });
        runOpportunityEvaluationStep(state, 155);

        const approved = applyOpportunityDecision(
            state,
            155,
            buildProposalId('vlasic_ridge_95', 155),
            'approve',
        );
        expect(approved?.status).toBe('approved');
        const op = state.military.corps_command!.arbih_7th_corps.active_operations[0]!;
        expect(op.participating_brigades).toContain('arbih_314th_slavna_liberation');
        expect(op.participating_brigades).toContain('arbih_7th_vitezka_muslim_liberation');
        expect(op.participating_brigades).toContain('arbih_guards_brigade');
        expect(op.participating_brigades).toContain('arbih_717th_slavna_mountain');
        expect(op.participating_brigades).toContain('arbih_303rd_vitezka_mountain');
        expect(op.participating_brigades).not.toContain('arbih_706th_muslim_mountain');
        expect(op.participating_brigades).toHaveLength(10);
    });

    it('refuses 314 when it is already committed to a live non-probe operation', () => {
        const state = buildVlasicState({ turn: 155 });
        // RF-1 Phase B: hosted on the 7th Corps from week 99; the 314th's live commitment
        // sits in its own (3rd) Corps, the Vlasic operation in the 7th.
        const cmd = state.military.corps_command!.arbih_7th_corps;
        const supportCmd = state.military.corps_command!.arbih_3rd_corps;
        supportCmd.active_operations.push({
            name: '314 Live Commitment',
            type: 'sector_attack',
            phase: 'execution',
            started_turn: 153,
            phase_started_turn: 154,
            participating_brigades: ['arbih_314th_slavna_liberation'],
            objectives: ['op:travnik:paklarevo'],
            current_objective_index: 0,
        } as (typeof cmd.active_operations)[number]);

        const def = VLASIC_RIDGE_95_OPPORTUNITY;
        expect(preflightOpportunityAdmission(state, def, def.axes, 'standard', 155)).toEqual({
            admitted: true,
            selected_participants: 9,
            required_participants: 2,
            reason: null,
        });

        runOpportunityEvaluationStep(state, 155);
        const approved = applyOpportunityDecision(
            state,
            155,
            buildProposalId('vlasic_ridge_95', 155),
            'approve',
        );
        expect(approved?.status).toBe('approved');
        const op = cmd.active_operations.find(
            (entry) => entry.name === 'Operation Vlasic Ridge',
        )!;
        expect(op.participating_brigades).not.toContain('arbih_314th_slavna_liberation');
        expect(op.participating_brigades).toContain('arbih_717th_slavna_mountain');
        expect(op.participating_brigades).toContain('arbih_303rd_vitezka_mountain');
        expect(op.participating_brigades).toHaveLength(9);
    });

    it('starts Donji Vakuf 95 on the live Travnik-Komar contact edge', () => {
        const openingAxis = DONJI_VAKUF_95_OPPORTUNITY.axes[0];

        expect(openingAxis.staging_osid).toBe('op:travnik:turbe_2');
        expect(openingAxis.objectives[0]).toBe('op:donji_vakuf:komar_2');
        expect(openingAxis.brigades).toContain('arbih_17th_vitezka_mountain');
        expect(openingAxis.brigades).toContain('arbih_706th_muslim_mountain');
    });

    it('surfaces Kupres/Cincar in autumn 1994 as a dependency opportunity', () => {
        const state = buildKupresCincarState({ turn: 138 });
        runOpportunityEvaluationStep(state, 138);

        const proposal = state.military.operation_opportunities
            ?.find(p => p.opportunity_id === 'kupres_cincar_94');

        expect(proposal).toBeDefined();
        expect(proposal!.proposal_id).toBe('OPP_138_kupres_cincar_94');
        expect(proposal!.status).toBe('eligible_pending_review');
        expect(proposal!.last_axis_evaluation).toHaveLength(10);
        expect(proposal!.redirect_variants?.map(v => v.variant_id).sort())
            .toEqual(['glamoc_shoulder', 'kupres_line_only']);
        expect(isOpportunityEligible(
            KUPRES_CINCAR_94_OPPORTUNITY,
            evaluateAxes(state, 138, KUPRES_CINCAR_94_OPPORTUNITY),
        )).toBe(true);
    });

    it('uses the canonical Duvno OSID for the Tomislavgrad staging anchor', () => {
        const state = buildKupresCincarState({ turn: 138 });
        const controllers = state.political.political_controllers!;
        controllers['op:tomislavgrad:tomislavgrad_2'] = 'RS';
        controllers['op:duvno:tomislavgrad_2'] = 'HRHB';

        runOpportunityEvaluationStep(state, 138);

        expect(state.military.operation_opportunities
            ?.find(p => p.opportunity_id === 'kupres_cincar_94')).toBeDefined();
    });

    it('blocks Kupres/Cincar outside window, broken alliance, lost staging, or no enemy-held objectives', () => {
        const missingStagingController = buildKupresCincarState({ turn: 138 });
        delete missingStagingController.political.political_controllers!['op:duvno:tomislavgrad_2'];
        const cases = [
            buildKupresCincarState({ turn: 131 }),
            buildKupresCincarState({ turn: 143 }),
            buildKupresCincarState({ turn: 138, alliance: 0.35 }),
            buildKupresCincarState({ turn: 138, stagingHeld: false }),
            missingStagingController,
            buildKupresCincarState({ turn: 138, objectivesHeldByRs: false }),
        ];

        for (const state of cases) {
            runOpportunityEvaluationStep(state, state.meta.turn);
            expect((state.military.operation_opportunities ?? [])
                .find(p => p.opportunity_id === 'kupres_cincar_94')).toBeUndefined();
        }
    });

    it('spawns Kupres/Cincar through the canonical opportunity decision path', () => {
        const state = buildKupresCincarState({ turn: 138 });
        runOpportunityEvaluationStep(state, 138);
        const proposalId = buildProposalId('kupres_cincar_94', 138);

        const approved = applyOpportunityDecision(state, 138, proposalId, 'approve');

        expect(approved?.status).toBe('approved');
        expect(state.military.corps_command!.hvo_tomislavgrad.active_operations[0].name)
            .toBe('Operation Cincar / Kupres');
        expect(state.military.corps_command!.hvo_tomislavgrad.active_operations[0].axes![0].objectives)
            .toEqual(KUPRES_OBJECTIVES);
    });

    it('surfaces inside the spring 1995 window when required axes and two optional axes are green', () => {
        const state = buildVlasicState({ turn: 156 });
        runOpportunityEvaluationStep(state, 156);

        const proposal = state.military.operation_opportunities
            ?.find(p => p.opportunity_id === 'vlasic_ridge_95');

        expect(proposal).toBeDefined();
        expect(proposal!.proposal_id).toBe('OPP_156_vlasic_ridge_95');
        expect(proposal!.status).toBe('eligible_pending_review');
        expect(proposal!.last_axis_evaluation).toHaveLength(10);
        expect(proposal!.redirect_variants?.map(v => v.variant_id).sort())
            .toEqual(['ridge_probe']);
        expect(isOpportunityEligible(VLASIC_RIDGE_95_OPPORTUNITY, evaluateAxes(state, 156, VLASIC_RIDGE_95_OPPORTUNITY)))
            .toBe(true);
    });

    it('surfaces at the February planning boundary turn 150', () => {
        const state = buildVlasicState({ turn: 150 });
        runOpportunityEvaluationStep(state, 150);

        const proposal = state.military.operation_opportunities
            ?.find(p => p.opportunity_id === 'vlasic_ridge_95');

        expect(proposal).toBeDefined();
        expect(proposal!.proposal_id).toBe('OPP_150_vlasic_ridge_95');
        expect(proposal!.status).toBe('eligible_pending_review');
        expect(isOpportunityEligible(VLASIC_RIDGE_95_OPPORTUNITY, evaluateAxes(state, 150, VLASIC_RIDGE_95_OPPORTUNITY)))
            .toBe(true);
    });

    it('does not surface before/after window, under broken alliance, lost staging, or no enemy-held objectives', () => {
        const cases = [
            buildVlasicState({ turn: 145 }),
            buildVlasicState({ turn: 167 }),
            buildVlasicState({ turn: 156, alliance: 0.35 }),
            buildVlasicState({ turn: 156, stagingHeld: false }),
            buildVlasicState({ turn: 156, objectivesHeldByRs: false }),
        ];

        for (const state of cases) {
            runOpportunityEvaluationStep(state, state.meta.turn);
            expect((state.military.operation_opportunities ?? [])
                .find(p => p.opportunity_id === 'vlasic_ridge_95')).toBeUndefined();
        }
    });

    it('requires at least two optional axes; supply-red still passes if commander and force-quality are green', () => {
        const supplyRed = buildVlasicState({ turn: 156, supplyPressure: 95 });
        runOpportunityEvaluationStep(supplyRed, 156);
        const proposal = supplyRed.military.operation_opportunities
            ?.find(p => p.opportunity_id === 'vlasic_ridge_95');
        expect(proposal).toBeDefined();
        expect(proposal!.last_axis_evaluation.find(a => a.axis === 'logistics')?.green).toBe(false);
        expect(proposal!.last_axis_evaluation.find(a => a.axis === 'commander_confidence')?.green).toBe(true);
        expect(proposal!.last_axis_evaluation.find(a => a.axis === 'force_quality')?.green).toBe(true);

        const twoOptionalRed = buildVlasicState({
            turn: 153,
            supplyPressure: 95,
            addCommanderState: false,
        });
        runOpportunityEvaluationStep(twoOptionalRed, 153);
        expect((twoOptionalRed.military.operation_opportunities ?? [])
            .find(p => p.opportunity_id === 'vlasic_ridge_95')).toBeUndefined();
    });

    it('decline records a resolution without spawning an operation; approve and redirect use canonical op spawn', () => {
        const declineState = buildVlasicState({ turn: 156 });
        runOpportunityEvaluationStep(declineState, 156);
        const proposalId = buildProposalId('vlasic_ridge_95', 156);
        const declined = applyOpportunityDecision(declineState, 156, proposalId, 'decline');
        expect(declined?.status).toBe('declined');
        expect(declineState.military.corps_command!.arbih_7th_corps.active_operations).toHaveLength(0);
        expect(declineState.military.operation_opportunity_resolutions)
            .toEqual([{ proposal_id: proposalId, opportunity_id: 'vlasic_ridge_95', response: 'decline', response_turn: 156 }]);

        const approveState = buildVlasicState({ turn: 156 });
        runOpportunityEvaluationStep(approveState, 156);
        const approved = applyOpportunityDecision(approveState, 156, proposalId, 'approve');
        expect(approved?.status).toBe('approved');
        expect(approveState.military.corps_command!.arbih_7th_corps.active_operations[0].name)
            .toBe('Operation Vlasic Ridge');

        const redirectState = buildVlasicState({ turn: 156 });
        runOpportunityEvaluationStep(redirectState, 156);
        const redirected = applyOpportunityDecision(
            redirectState,
            156,
            proposalId,
            'redirect',
            undefined,
            { redirect_variant_id: 'ridge_probe' },
        );
        expect(redirected?.status).toBe('redirected');
        expect(redirected?.redirect_variant_id).toBe('ridge_probe');
        expect(redirectState.military.corps_command!.arbih_7th_corps.active_operations[0].axes)
            .toHaveLength(1);
    });

    it('corrects Donji Vakuf earliest eligibility to 178 while preserving the 180 ceiling and ordinary readiness gates', () => {
        const dateWindow = (state: GameState, turn: number) => evaluateAxes(state, turn, DONJI_VAKUF_95_OPPORTUNITY)
            .find((axis) => axis.axis === 'date_window');

        const state177 = buildDonjiVakufState({ turn: 177 });
        const axes177 = evaluateAxes(state177, 177, DONJI_VAKUF_95_OPPORTUNITY);
        expect(dateWindow(state177, 177)).toMatchObject({
            green: false,
            reason: 'September 1995 Donji Vakuf window not yet open',
        });
        expect(isOpportunityEligible(DONJI_VAKUF_95_OPPORTUNITY, axes177)).toBe(false);
        runOpportunityEvaluationStep(state177, 177);
        expect((state177.military.operation_opportunities ?? [])
            .find((entry) => entry.opportunity_id === 'donji_vakuf_95')).toBeUndefined();

        for (const turn of [178, 180]) {
            const state = buildDonjiVakufState({ turn });
            const axes = evaluateAxes(state, turn, DONJI_VAKUF_95_OPPORTUNITY);
            expect(dateWindow(state, turn)).toMatchObject({
                green: true,
                reason: 'within September 1995 Donji Vakuf operation window',
            });
            expect(isOpportunityEligible(DONJI_VAKUF_95_OPPORTUNITY, axes)).toBe(true);
            runOpportunityEvaluationStep(state, turn);
            expect((state.military.operation_opportunities ?? [])
                .find((entry) => entry.opportunity_id === 'donji_vakuf_95')).toMatchObject({
                proposal_id: `OPP_${turn}_donji_vakuf_95`,
                status: 'eligible_pending_review',
            });
        }

        const state181 = buildDonjiVakufState({ turn: 181 });
        expect(dateWindow(state181, 181)).toMatchObject({
            green: false,
            reason: 'September 1995 Donji Vakuf window has closed',
        });
        expect(isOpportunityEligible(
            DONJI_VAKUF_95_OPPORTUNITY,
            evaluateAxes(state181, 181, DONJI_VAKUF_95_OPPORTUNITY),
        )).toBe(false);

        const blocked = buildDonjiVakufState({ turn: 178 });
        delete blocked.military.corps_command!.arbih_7th_corps;
        expect(dateWindow(blocked, 178)).toMatchObject({ green: true });
        expect(isOpportunityEligible(
            DONJI_VAKUF_95_OPPORTUNITY,
            evaluateAxes(blocked, 178, DONJI_VAKUF_95_OPPORTUNITY),
        )).toBe(false);
        runOpportunityEvaluationStep(blocked, 178);
        expect((blocked.military.operation_opportunities ?? [])
            .find((entry) => entry.opportunity_id === 'donji_vakuf_95')).toBeUndefined();
    });

    it('surfaces Donji Vakuf 95 after Storm rupture when 7th Corps staging and live RS objectives hold', () => {
        const state = buildDonjiVakufState({ turn: 178 });
        runOpportunityEvaluationStep(state, 178);

        const proposal = state.military.operation_opportunities
            ?.find(p => p.opportunity_id === 'donji_vakuf_95');

        expect(proposal).toBeDefined();
        expect(proposal!.proposal_id).toBe('OPP_178_donji_vakuf_95');
        expect(proposal!.status).toBe('eligible_pending_review');
        expect(proposal!.last_axis_evaluation).toHaveLength(10);
        expect(isOpportunityEligible(
            DONJI_VAKUF_95_OPPORTUNITY,
            evaluateAxes(state, 178, DONJI_VAKUF_95_OPPORTUNITY),
        )).toBe(true);
    });

    it('blocks Donji Vakuf 95 outside window, pre-Storm, lost staging, or no enemy-held objectives', () => {
        const cases = [
            buildDonjiVakufState({ turn: 176 }),
            buildDonjiVakufState({ turn: 181 }),
            buildDonjiVakufState({ turn: 178, stormRuptured: false }),
            buildDonjiVakufState({ turn: 178, stagingHeld: false }),
            buildDonjiVakufState({ turn: 178, objectivesHeldByRs: false }),
        ];

        for (const state of cases) {
            runOpportunityEvaluationStep(state, state.meta.turn);
            expect((state.military.operation_opportunities ?? [])
                .find(p => p.opportunity_id === 'donji_vakuf_95')).toBeUndefined();
        }
    });

    it('spawns Donji Vakuf 95 through the canonical opportunity decision path', () => {
        const state = buildDonjiVakufState({ turn: 178 });
        runOpportunityEvaluationStep(state, 178);
        const proposalId = buildProposalId('donji_vakuf_95', 178);

        const approved = applyOpportunityDecision(state, 178, proposalId, 'approve');

        expect(approved?.status).toBe('approved');
        expect(state.military.corps_command!.arbih_7th_corps.active_operations[0].name)
            .toBe('Operation Donji Vakuf 95');
        expect(state.military.corps_command!.arbih_7th_corps.active_operations[0].axes![0].objectives)
            .toEqual(DONJI_VAKUF_OBJECTIVES);
        // Calibration 2026-11-06: Korenici and Jemanlici are a 707th handoff gated on the town.
        expect(DONJI_VAKUF_95_OPPORTUNITY.axes.find((axis) => axis.axis_id === 'donji_vakuf_east_707th')).toMatchObject({
            brigades: [],
            objectives: ['op:donji_vakuf:korenici', 'op:donji_vakuf:jemanlici', 'op:donji_vakuf:pribraca_2'],
            staging_osid: 'op:donji_vakuf:donji_vakuf_2',
            phase_gate: {
                main_axis_id: 'donji_vakuf_komar_line',
                requires_operation_captures: ['op:donji_vakuf:donji_vakuf_2'],
                handoff: { brigade_id: 'arbih_707th_slavna_mountain', source_axis_id: 'donji_vakuf_komar_line' },
            },
        });
    });

    it('spawns Donji Vakuf 95 against the source-OOB 3rd Corps brigade owner after the week-99 7th Corps transfer', async () => {
        const state = await buildDonjiVakufSourceOobState(178);
        runOpportunityEvaluationStep(state, 178);
        const proposalId = buildProposalId('donji_vakuf_95', 178);

        const approved = applyOpportunityDecision(state, 178, proposalId, 'approve');

        expect(approved?.status).toBe('approved');
        const op = state.military.corps_command!.arbih_7th_corps.active_operations[0];
        expect(op.name).toBe('Operation Donji Vakuf 95');
        expect(op.participating_brigades).toEqual([...DONJI_VAKUF_BRIGADES].sort());
    });

    it('links partial AAR exit class deterministically for failed/partial outcomes', () => {
        const state = buildVlasicState({ turn: 156 });
        runOpportunityEvaluationStep(state, 156);
        const proposalId = buildProposalId('vlasic_ridge_95', 156);
        applyOpportunityDecision(state, 156, proposalId, 'approve');
        const aar: OperationAAR = {
            // RF-1 Phase B: hosted on the 7th Corps from week 99
            operation_id: 'arbih_7th_corps:vlasic:t156',
            operation_name: 'Operation Vlasic Ridge',
            corps_id: 'arbih_7th_corps',
            faction: 'RBiH',
            type: 'sector_attack',
            started_turn: 156,
            ended_turn: 161,
            outcome: 'partial',
            objectives_targeted: [...VLASIC_OBJECTIVES],
            objectives_captured: ['op:travnik:paklarevo'],
            duration_turns: 5,
            total_attacks: 4,
            casualties_suffered: { killed: 0, wounded: 0 },
            casualties_inflicted: { killed: 0, wounded: 0 },
            equipment_lost: { tanks: 0, artillery: 0 },
            equipment_destroyed: { tanks: 0, artillery: 0 },
            equipment_captured: { tanks: 0, artillery: 0 },
            participating_brigades: [...VLASIC_BRIGADES],
            initial_strength: 7000,
            final_strength: 6400,
            grade: {
                stars: 2,
                verdict: 'partial',
                factors: { objective_completion: 0.25, exchange_ratio: 1, tempo: 1, preservation: 0.9 },
            },
            weekly_log: [],
        };

        expect(linkOpportunityResolutionToAAR(state, aar)).toBe(true);
        expect(state.military.operation_opportunity_resolutions?.[0].exit_class).toBe('partial_success');
        expect(state.military.operation_opportunity_resolutions?.[0].executed_op_aar_id)
            // RF-1 Phase B: hosted on the 7th Corps from week 99
            .toBe('arbih_7th_corps:vlasic:t156');
    });

    it('spawns a t152 Vlašić operation with planning_duration 2 for t154 execution', () => {
        // 2026-09-28 timing candidate: planning_duration 4→2 must let a t152-approved
        // Vlašić operation begin executing by t154 (1995-03-20, the documented
        // Domet-1 start). This drives the real opportunity→spawn path and verifies
        // the operation inherits the shortened planning window.
        //
        // NOTE: The full planning→execution transition through advanceSectorOffensives
        // is NOT verified here. The opening-attack readiness gate
        // (axisHasExecutableOpeningAttack) depends on the combat predictor, which
        // returns 'catastrophic' with a null power ratio under this minimal fixture
        // (no terrain/supply/officer-lookup state). Configuring that state is not
        // cheap; see logs/vlasic-march-timing-20260928/opencode_result.md.
        const state = buildVlasicState({ turn: 152 });

        // The lifecycle owner derives the acting faction from the corps formation;
        // buildVlasicState only sets the six brigades, so add the RBiH corps.
        (state.military.formations as Record<string, unknown>)['arbih_7th_corps'] = {
            id: 'arbih_7th_corps',
            name: '7th Corps',
            kind: 'corps',
            status: 'active',
            faction: 'RBiH',
            personnel: 50,
            cohesion: 80,
            morale: 75,
        };

        // Spawn the operation through the canonical opportunity decision path.
        runOpportunityEvaluationStep(state, 152);
        const proposalId = buildProposalId('vlasic_ridge_95', 152);
        const approved = applyOpportunityDecision(state, 152, proposalId, 'approve');

        expect(approved?.status).toBe('approved');
        const op = state.military.corps_command!.arbih_7th_corps.active_operations[0];
        expect(op).toBeDefined();
        // The operation inherits the catalog's shortened planning window...
        expect(op.planning_duration).toBe(2);
        // ...starts in the planning phase at the approval turn...
        expect(op.phase).toBe('planning');
        expect(op.phase_started_turn).toBe(152);
        // ...and the 2-turn window means the earliest execution turn is t154
        // (t152 start + 2 planning turns), matching the documented Domet-1 start.
        expect(op.phase_started_turn + (op.planning_duration ?? 0)).toBe(154);
    });
});

describe('Konjic September 94 opportunity', () => {
    function konjicDef() {
        const def = OPERATION_OPPORTUNITY_CATALOG.find(
            (entry) => entry.opportunity_id === 'konjic_september_94',
        );
        expect(def).toBeDefined();
        return def!;
    }

    // Since calib2 apr1995 P4 the catalog leaves the 443rd off this axis. The three-unit and
    // minimum-two tests below keep the three-unit fixture roster they were written for.
    function withKonjicFixtureRoster(fn: () => void): void {
        const axis = konjicDef().axes[0] as unknown as { brigades: readonly string[] };
        const saved = axis.brigades;
        axis.brigades = ['arbih_443rd_mountain', 'arbih_450th_light', 'arbih_4th_muslim_light'];
        try {
            fn();
        } finally {
            axis.brigades = saved;
        }
    }

    it('registers the stable opportunity in the canonical catalog', () => {
        const def = konjicDef();
        expect(def).toMatchObject({
            opportunity_id: 'konjic_september_94',
            name: 'Konjic September Offensive',
            tier: 'T1',
            faction: 'RBiH',
            primary_corps: 'arbih_4th_corps',
            family: 'central_bosnia_vlasic',
            staging_osid: 'op:konjic:konjic_2',
            planning_duration: 2,
            historical_exit_class: 'partial_success',
            staff_recommendation: 'approve',
        });
        expect(def.min_attack_outcome).toBe('repulsed');
        expect(def.preparation_probe_delivery).toBeUndefined();
        expect(def.coordinated_advance).toBe(true);
        expect(def.axes).toEqual([expect.objectContaining({
            axis_id: 'bijela_glavaticevo',
            brigades: ['arbih_450th_light', 'arbih_4th_muslim_light', 'arbih_448th_liberation'],
            objectives: ['op:konjic:bijela_2', 'op:konjic:glavaticevo_2', 'op:konjic:ljuta'],
            staging_osid: 'op:konjic:konjic_2',
        })]);
        expect(CENTRAL_BOSNIA_VLASIC_OPPORTUNITIES).toContain(def);
        expect(OPERATION_OPPORTUNITY_CATALOG).toContain(def);
    });

    it('keeps 126 closed, admits 127 and 130, and closes 131', () => {
        for (const [turn, expected] of [
            [126, false],
            [127, true],
            [130, true],
            [131, false],
        ] as const) {
            const state = buildKonjicState({ turn });
            const def = konjicDef();
            const axes = evaluateAxes(state, turn, def);
            expect(axes.find((axis) => axis.axis === 'date_window')?.green).toBe(expected);
            expect(isOpportunityEligible(def, axes)).toBe(expected);

            runOpportunityEvaluationStep(state, turn);
            const proposal = (state.military.operation_opportunities ?? [])
                .find((entry) => entry.opportunity_id === 'konjic_september_94');
            if (expected) {
                expect(proposal).toMatchObject({
                    proposal_id: `OPP_${turn}_konjic_september_94`,
                    status: 'eligible_pending_review',
                });
            } else {
                expect(proposal).toBeUndefined();
            }
        }
    });

    it('rejects 127 when the required command, readiness, staging, alliance, or enemy gate fails', () => {
        const cases = [
            { state: buildKonjicState({ turn: 127, missingCommand: true }), axis: 'corps_readiness' },
            { state: buildKonjicState({ turn: 127, axisCoordinationLow: true }), axis: 'corps_readiness' },
            { state: buildKonjicState({ turn: 127, stagingHeld: false }), axis: 'staging_access' },
            { state: buildKonjicState({ turn: 127, alliance: 0.35 }), axis: 'alliance_context' },
            { state: buildKonjicState({ turn: 127, objectivesHeldByRs: false }), axis: 'enemy_weakness' },
        ] as const;

        for (const { state, axis } of cases) {
            const def = konjicDef();
            const axes = evaluateAxes(state, 127, def);
            expect(axes.find((entry) => entry.axis === axis)?.green).toBe(false);
            expect(isOpportunityEligible(def, axes)).toBe(false);

            runOpportunityEvaluationStep(state, 127);
            expect((state.military.operation_opportunities ?? [])
                .find((entry) => entry.opportunity_id === 'konjic_september_94')).toBeUndefined();
            if (state.military.corps_command?.arbih_4th_corps) {
                expect(state.military.corps_command.arbih_4th_corps.active_operations).toHaveLength(0);
            }
        }
    });

    it('keeps optional logistics and quality advisory while the actual 4th Corps owns readiness', () => {
        const state = buildKonjicState({ turn: 127, supplyPressure: 95, addCommanderState: false });
        const def = konjicDef();
        const axes = evaluateAxes(state, 127, def);
        expect(axes.find((entry) => entry.axis === 'logistics')?.green).toBe(false);
        expect(axes.find((entry) => entry.axis === 'commander_confidence')?.green).toBe(false);
        expect(axes.find((entry) => entry.axis === 'weather_season')?.green).toBe(true);
        expect(axes.find((entry) => entry.axis === 'force_quality')?.green).toBe(true);
        expect(isOpportunityEligible(def, axes)).toBe(true);
        expect(axes.find((entry) => entry.axis === 'corps_readiness')?.reason).toContain('4th Corps');
        expect(Object.keys(state.military.corps_command!)).toEqual(['arbih_4th_corps']);

        runOpportunityEvaluationStep(state, 127);
        expect((state.military.operation_opportunities ?? [])
            .find((entry) => entry.opportunity_id === 'konjic_september_94')).toBeDefined();

        const insufficient = buildKonjicState({
            turn: 127,
            supplyPressure: 95,
            addCommanderState: false,
            axisCoordinationLow: true,
        });
        const insufficientAxes = evaluateAxes(insufficient, 127, def);
        expect(isOpportunityEligible(def, insufficientAxes)).toBe(false);
        runOpportunityEvaluationStep(insufficient, 127);
        expect((insufficient.military.operation_opportunities ?? [])
            .find((entry) => entry.opportunity_id === 'konjic_september_94')).toBeUndefined();
    });

    it('approves the exact three-unit operation with the catalog repulsed floor and no preparation override (fixture roster)', () => withKonjicFixtureRoster(() => {
        const state = buildKonjicState({ turn: 127 });
        const def = konjicDef();
        runOpportunityEvaluationStep(state, 127);

        expect(preflightOpportunityAdmission(state, def, def.axes, 'standard', 127)).toEqual({
            admitted: true,
            selected_participants: 3,
            required_participants: 2,
            reason: null,
        });

        const approved = applyOpportunityDecision(
            state,
            127,
            buildProposalId('konjic_september_94', 127),
            'approve',
        );
        expect(approved?.status).toBe('approved');

        const op = state.military.corps_command!.arbih_4th_corps.active_operations[0]!;
        expect(op).toMatchObject({
            name: 'Konjic September Offensive',
            planning_duration: 2,
            staging_osid: 'op:konjic:konjic_2',
            participating_brigades: ['arbih_443rd_mountain', 'arbih_450th_light', 'arbih_4th_muslim_light'],
        });
        expect(op.axes).toHaveLength(1);
        expect(op.axes![0]).toMatchObject({
            axis_id: 'bijela_glavaticevo',
            assigned_brigades: ['arbih_443rd_mountain', 'arbih_450th_light', 'arbih_4th_muslim_light'],
            objectives: ['op:konjic:bijela_2', 'op:konjic:glavaticevo_2', 'op:konjic:ljuta'],
        });
        expect(op.min_attack_outcome).toBe('repulsed');
        expect(op.preparation_probe_delivery).toBeUndefined();
        expect(op.coordinated_advance).toBe(true);
    }));

    it('omits coordinated advance when the authored option is absent', () => {
        const { coordinated_advance: _ignored, ...unflagged } = konjicDef();
        const state = buildKonjicState({ turn: 127 });
        runOpportunityEvaluationStep(state, 127, [unflagged]);

        const approved = applyOpportunityDecision(
            state,
            127,
            buildProposalId('konjic_september_94', 127),
            'approve',
            [unflagged],
        );
        expect(approved?.status).toBe('approved');
        const op = state.military.corps_command!.arbih_4th_corps.active_operations[0]!;
        expect(op.coordinated_advance).toBeUndefined();
    });

    it('keeps the normal minimum two when the third brigade is unavailable (fixture roster)', () => withKonjicFixtureRoster(() => {
        const state = buildKonjicState({ turn: 127 });
        delete state.military.formations!['arbih_4th_muslim_light'];
        const def = konjicDef();
        runOpportunityEvaluationStep(state, 127);

        expect(preflightOpportunityAdmission(state, def, def.axes, 'standard', 127)).toEqual({
            admitted: true,
            selected_participants: 2,
            required_participants: 2,
            reason: null,
        });
        const approved = applyOpportunityDecision(
            state,
            127,
            buildProposalId('konjic_september_94', 127),
            'approve',
        );
        expect(approved?.status).toBe('approved');
        const op = state.military.corps_command!.arbih_4th_corps.active_operations[0]!;
        expect(op.participating_brigades).toEqual(['arbih_443rd_mountain', 'arbih_450th_light']);
    }));

    it('keeps the normal minimum two and existing owner when the third brigade is legitimately committed (fixture roster)', () => withKonjicFixtureRoster(() => {
        const state = buildKonjicState({ turn: 127 });
        const cmd = state.military.corps_command!.arbih_4th_corps;
        const existing = {
            name: 'Existing Third Brigade Commitment',
            type: 'sector_attack',
            phase: 'execution',
            started_turn: 125,
            phase_started_turn: 126,
            participating_brigades: ['arbih_4th_muslim_light'],
            objectives: ['op:konjic:bijela_2'],
            current_objective_index: 0,
        } as (typeof cmd.active_operations)[number];
        cmd.active_operations.push(existing);
        const def = konjicDef();
        runOpportunityEvaluationStep(state, 127);

        expect(preflightOpportunityAdmission(state, def, def.axes, 'standard', 127)).toEqual({
            admitted: true,
            selected_participants: 2,
            required_participants: 2,
            reason: null,
        });
        const approved = applyOpportunityDecision(
            state,
            127,
            buildProposalId('konjic_september_94', 127),
            'approve',
        );
        expect(approved?.status).toBe('approved');
        const op = cmd.active_operations.find(
            (entry) => entry.name === 'Konjic September Offensive',
        )!;
        expect(op.participating_brigades).toEqual(['arbih_443rd_mountain', 'arbih_450th_light']);
        expect(cmd.active_operations).toHaveLength(2);
        expect(cmd.active_operations[0]).toBe(existing);
        expect(existing.participating_brigades).toEqual(['arbih_4th_muslim_light']);
    }));

    it('manual decline creates no operation or claim', () => {
        const state = buildKonjicState({ turn: 127 });
        runOpportunityEvaluationStep(state, 127);

        const declined = applyOpportunityDecision(
            state,
            127,
            buildProposalId('konjic_september_94', 127),
            'decline',
        );
        expect(declined?.status).toBe('declined');
        expect(state.military.corps_command!.arbih_4th_corps.active_operations).toHaveLength(0);
        expect((state.military.operation_opportunity_resolutions ?? []).find(
            (entry) => entry.opportunity_id === 'konjic_september_94' && entry.response === 'decline',
        )).toBeDefined();
    });

    it('does not steal or force-release an incompatible existing operation ownership', () => {
        const state = buildKonjicState({ turn: 127 });
        const cmd = state.military.corps_command!.arbih_4th_corps;
        const existing = {
            name: 'Existing 4th Corps Commitment',
            type: 'sector_attack',
            phase: 'execution',
            started_turn: 124,
            phase_started_turn: 125,
            participating_brigades: ['arbih_443rd_mountain', 'arbih_450th_light'],
            objectives: ['op:konjic:bijela_2'],
            current_objective_index: 0,
        } as (typeof cmd.active_operations)[number];
        cmd.active_operations.push(existing);
        runOpportunityEvaluationStep(state, 127);

        const outcome = applyOpportunityDecisionDetailed(
            state,
            127,
            buildProposalId('konjic_september_94', 127),
            'approve',
        );
        expect(outcome.decision_applied).toBe(false);
        expect(outcome.reason).toBe('below_minimum_brigades (1/2)');
        expect(cmd.active_operations).toHaveLength(1);
        expect(cmd.active_operations[0]).toBe(existing);
        expect((state.military.operation_opportunities ?? [])
            .find((entry) => entry.opportunity_id === 'konjic_september_94')?.status)
            .toBe('eligible_pending_review');
    });
});

describe('Vlašić advance preparation window 146..149', () => {
    const EARLY_REASON = 'within calibrated advance-preparation window for spring Central Bosnia operation';
    const CLOSED_BEFORE_REASON = 'February 1995 planning window for spring Central Bosnia operation not yet open';
    const CLOSED_AFTER_REASON = 'spring 1995 Central Bosnia operation window has closed';
    const STANDARD_REASON = 'within February 1995 planning / spring Central Bosnia operation window';

    function dateWindowEvaluation(state: GameState, turn: number) {
        return evaluateAxes(state, turn, VLASIC_RIDGE_95_OPPORTUNITY)
            .find((axis) => axis.axis === 'date_window');
    }

    it('keeps 145 closed with the original pre-window reason and 167 closed', () => {
        for (const [turn, reason] of [
            [145, CLOSED_BEFORE_REASON],
            [167, CLOSED_AFTER_REASON],
        ] as const) {
            const state = buildVlasicState({ turn });
            const axes = evaluateAxes(state, turn, VLASIC_RIDGE_95_OPPORTUNITY);
            expect(dateWindowEvaluation(state, turn)).toMatchObject({ green: false, reason });
            expect(isOpportunityEligible(VLASIC_RIDGE_95_OPPORTUNITY, axes)).toBe(false);

            runOpportunityEvaluationStep(state, turn);
            expect((state.military.operation_opportunities ?? [])
                .find(p => p.opportunity_id === 'vlasic_ridge_95')).toBeUndefined();
        }
    });

    it('admits 146 and 149 early while preserving 150 and 166', () => {
        for (const turn of [146, 149, 150, 166]) {
            const state = buildVlasicState({ turn });
            const axes = evaluateAxes(state, turn, VLASIC_RIDGE_95_OPPORTUNITY);
            expect(isOpportunityEligible(VLASIC_RIDGE_95_OPPORTUNITY, axes)).toBe(true);
            expect(dateWindowEvaluation(state, turn)).toMatchObject({
                green: true,
                reason: turn < 150 ? EARLY_REASON : STANDARD_REASON,
            });

            runOpportunityEvaluationStep(state, turn);
            expect((state.military.operation_opportunities ?? [])
                .find(p => p.opportunity_id === 'vlasic_ridge_95')).toMatchObject({
                proposal_id: `OPP_${turn}_vlasic_ridge_95`,
                status: 'eligible_pending_review',
            });
        }
    });

    it('does not admit 146 when alliance, staging, or enemy-objective gates fail', () => {
        const cases = [
            buildVlasicState({ turn: 146, alliance: 0.35 }),
            buildVlasicState({ turn: 146, stagingHeld: false }),
            buildVlasicState({ turn: 146, objectivesHeldByRs: false }),
        ];

        for (const state of cases) {
            runOpportunityEvaluationStep(state, 146);
            expect((state.military.operation_opportunities ?? [])
                .find(p => p.opportunity_id === 'vlasic_ridge_95')).toBeUndefined();
            expect(state.military.corps_command!.arbih_7th_corps.active_operations).toHaveLength(0);
        }
    });
});
