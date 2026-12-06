import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
    OPERATION_OPPORTUNITY_CATALOG,
    applyOpportunityDecision,
    buildProposalId,
    evaluateAxes,
    isOpportunityEligible,
    runOpportunityEvaluationStep,
} from '../src/sim/combat/operation_opportunities.js';
import {
    FEDERATION_WESTERN_BOSNIA_OPPORTUNITIES,
    MISTRAL_1_95_OPPORTUNITY,
    MISTRAL_2_95_OPPORTUNITY,
    SOUTHERN_MOVE_95_OPPORTUNITY,
} from '../src/sim/combat/operation_opportunity_catalog_federation_western_bosnia.js';
import { OPERATION_STORM_EVENT_ID } from '../src/sim/combat/operation_storm_theater.js';
import { getSectorOffensiveCurrentObjective } from '../src/sim/combat/bot_brigade_ai_osid.js';
import { getCurrentLaunchObjectives } from '../src/sim/combat/sector_offensive_axis_helpers.js';
import { updateSectorOffensiveResults } from '../src/sim/combat/sector_offensive.js';
import { advanceLatePhaseGates, operationInstanceId } from '../src/sim/combat/operation_phase_gate.js';
import { getPreparationObjectiveView } from '../src/sim/combat/sector_offensive_axis_helpers.js';
import { effectiveOperationMinimum } from '../src/sim/combat/operation_minimum_policy.js';
import { _TRIGGERED_OPS } from '../src/sim/combat/triggered_operations.js';
import type { CorpsCommandState, FactionId, GameState } from '../src/state/game_state.js';

const MISTRAL_STAGING_ANCHORS = [
    'op:livno:misi_2',
    'op:livno:livno_2',
];

const MISTRAL_CINCAR_DEPENDENCY_ANCHORS = [
    'op:kupres:bucovaca',
    'op:glamoc:glamoc_2',
];

const MISTRAL_OBJECTIVES = [
    'op:glamoc:halapic',
    'op:glamoc:stekerovci_2',
    'op:titov_drvar:prekaja_2',
    'op:titov_drvar:drvar_2',
    'op:titov_drvar:sipovljani_2',
    'op:bosansko_grahovo:crni_lug',
    'op:bosansko_grahovo:bosansko_grahovo_2',
    'op:bosansko_grahovo:malesevci',
    'op:bosansko_grahovo:ugarci',
    'op:sipovo:brdjani',
    'op:sipovo:gornji_mujdzici_2',
    'op:sipovo:sipovo_2',
    'op:sipovo:volari_2',
    'op:sipovo:pribeljci_2',
];

const MISTRAL_BRIGADES = [
    'hvo_1st_guard_abb',
    'hv_4th_guards_split',
    'hvo_2nd_guard_mechanized',
    'hv_112th_infantry_1995',
    'hv_1st_hgz_1995',
    'hvo_3rd_guard_jastrebovi',
    'hvo_rama_brigade',
    // calib2 oct1995 A (§291 A): the Ante Starčević brigade on the Jajce axis.
    'F_HRHB_0002',
];

const SOUTHERN_MOVE_STAGING_ANCHORS = [
    'op:sipovo:sipovo_2',
    'op:sipovo:pribeljci_2',
];

const SOUTHERN_MOVE_OBJECTIVES = [
    'op:mrkonjic_grad:gerzovo_2',
    'op:mrkonjic_grad:majdan_2',
    'op:mrkonjic_grad:podrasnica_2',
    'op:mrkonjic_grad:mrkonjic_grad_2',
    'op:mrkonjic_grad:bjelajce_2',
    'op:mrkonjic_grad:baljvine_2',
];
const DONJI_VRBLJANI = 'op:kljuc:donji_vrbljani_2';

const SOUTHERN_MOVE_BRIGADES = [
    'hrhb_kralj_petar_kreimir_iv_brigade',
    'hrhb_kralj_tomislav_brigade',
    'hvo_rama_brigade',
    'hv_1st_hgz_1995',
    'hv_4th_guards_split',
    'hv_1st_guards_tigers',
    'hv_5th_guards_karlovac',
];

const JAJCE_CONTINUATION_OBJECTIVES = [
    'op:jajce:bravnice',
    'op:jajce:jajce_3',
    'op:jajce:lupnica',
    'op:jajce:barevo_2',
    'op:jajce:jezero_2',
    'op:jajce:prisoje',
    'op:jajce:vinac_2',
];

const OCTOBER_PAINTED_CONTROL = JSON.parse(readFileSync(resolve(
    'data/source/calibration/painted_control_oct1995.json',
), 'utf8')).by_settlement_id as Record<string, FactionId>;

const OPERATIONAL_CONTACT_GRAPH = JSON.parse(readFileSync(resolve(
    'data/derived/operational/operational_contact_graph.json',
), 'utf8')).edges as Array<{ a: string; b: string }>;

function makeCommand(opts: { addCommanderState?: boolean; axisCoordinationLow?: boolean } = {}): CorpsCommandState {
    return {
        command_span: 7,
        subordinate_count: 7,
        og_slots: 1,
        active_ogs: [],
        corps_exhaustion: 9,
        stance: 'offensive',
        active_operations: [],
        commander_state: (opts.addCommanderState ?? true)
            ? { current_plan: null, decision_trace: null, operation_history: [] } as unknown as CorpsCommandState['commander_state']
            : undefined,
    };
}

function buildMistralState(opts: {
    turn: number;
    alliance?: number;
    stormFired?: boolean;
    stagingHeld?: boolean;
    dependencyHeld?: boolean;
    objectivesHeldByRs?: boolean;
    addCommanderState?: boolean;
    supplyPressure?: number;
    supplyCondition?: number;
    axisCoordinationLow?: boolean;
}): GameState {
    const controllers: Record<string, FactionId> = {};
    for (const osid of MISTRAL_STAGING_ANCHORS) {
        controllers[osid] = (opts.stagingHeld ?? true) ? 'HRHB' : 'RS';
    }
    for (const osid of MISTRAL_CINCAR_DEPENDENCY_ANCHORS) {
        controllers[osid] = (opts.dependencyHeld ?? true) ? 'HRHB' : 'RS';
    }
    for (const osid of MISTRAL_OBJECTIVES) {
        controllers[osid] = (opts.objectivesHeldByRs ?? true) ? 'RS' : 'HRHB';
    }

    const formations: Record<string, unknown> = {};
    for (const id of MISTRAL_BRIGADES) {
        formations[id] = {
            id,
            name: id,
            kind: id === 'hv_112th_infantry_1995' || id === 'hv_1st_hgz_1995' ? 'hv_phantom' : 'brigade',
            status: 'active',
            faction: 'HRHB',
            corps_id: 'hvo_tomislavgrad',
            personnel: 1500,
            strength: 1500,
            officer_quality: opts.axisCoordinationLow ? 0.25 : 0.72,
            cohesion: opts.axisCoordinationLow ? 34 : 70,
            morale: opts.axisCoordinationLow ? 40 : 72,
            composition: {
                tanks: 1,
                artillery: 2,
                tank_condition: { operational: 1 },
                artillery_condition: { operational: 2 },
            },
            tags: id.startsWith('hv_') ? ['hv_origin'] : [],
        };
    }

    const stormFired = opts.stormFired ?? true;
    return {
        schema_version: 0,
        meta: {
            turn: opts.turn,
            seed: 'mistral-test',
            phase: 'war',
            hv_brigades_spawned: true,
            ...(stormFired ? { operation_storm_turn: 172 } : {}),
        },
        factions: [{
            id: 'HRHB',
            capability_profile: {
                training_quality: opts.axisCoordinationLow ? 0.3 : 0.7,
                organizational_maturity: opts.axisCoordinationLow ? 0.3 : 0.7,
                equipment_access: 0.7,
                equipment_operational: 0.7,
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
            fired_event_ids: stormFired ? [OPERATION_STORM_EVENT_ID] : [],
            event_last_fired_turn: stormFired ? { [OPERATION_STORM_EVENT_ID]: 172 } : {},
            corps_command: {
                hvo_main_staff: makeCommand({
                    addCommanderState: opts.addCommanderState,
                    axisCoordinationLow: opts.axisCoordinationLow,
                }),
                hvo_tomislavgrad: makeCommand({
                    addCommanderState: opts.addCommanderState,
                    axisCoordinationLow: opts.axisCoordinationLow,
                }),
            },
            faction_officer_maturity: { HRHB: opts.axisCoordinationLow ? 1.5 : 3.5 },
        },
        political: {
            political_controllers: controllers,
            war_alliance_rbih_hrhb: opts.alliance ?? 0.7,
            war_supply_pressure: { HRHB: opts.supplyPressure ?? 55 },
            ...(typeof opts.supplyCondition === 'number' ? { war_supply_condition: { HRHB: opts.supplyCondition } } : {}),
            rbih_hrhb_state: { washington_signed: true, washington_turn: 85 },
        } as unknown as GameState['political'],
        displacement: {} as GameState['displacement'],
    } as unknown as GameState;
}

function buildSouthernMoveState(opts: {
    turn: number;
    stagingHeld?: boolean;
    objectivesHeldByRs?: boolean;
    addCommanderState?: boolean;
    axisCoordinationLow?: boolean;
}): GameState {
    const state = buildMistralState({
        turn: opts.turn,
        addCommanderState: opts.addCommanderState,
        axisCoordinationLow: opts.axisCoordinationLow,
    });
    const controllers = state.political!.political_controllers as Record<string, FactionId>;
    for (const osid of SOUTHERN_MOVE_STAGING_ANCHORS) {
        controllers[osid] = (opts.stagingHeld ?? true) ? 'HRHB' : 'RS';
    }
    for (const osid of SOUTHERN_MOVE_OBJECTIVES) {
        controllers[osid] = (opts.objectivesHeldByRs ?? true) ? 'RS' : 'HRHB';
    }
    for (const id of SOUTHERN_MOVE_BRIGADES) {
        state.military.formations[id] ??= {
            id,
            name: id,
            kind: 'brigade',
            status: 'active',
            faction: 'HRHB',
            corps_id: 'hvo_tomislavgrad',
            personnel: 1500,
            strength: 1500,
            officer_quality: opts.axisCoordinationLow ? 0.25 : 0.72,
            cohesion: opts.axisCoordinationLow ? 34 : 70,
            morale: opts.axisCoordinationLow ? 40 : 72,
            composition: {
                tanks: 1,
                artillery: 2,
                tank_condition: { operational: 1 },
                artillery_condition: { operational: 2 },
            },
            tags: id.startsWith('hv_') ? ['hv_origin'] : [],
        } as unknown as GameState['military']['formations'][string];
    }
    return state;
}

function addVrsKrajinaDefenderCorps(
    state: GameState,
    opts: { degraded?: boolean; equipmentMultiplier?: number } = {},
): void {
    const degraded = opts.degraded ?? false;
    state.factions.push({
        id: 'RS',
        capability_profile: {
            training_quality: degraded ? 0.25 : 0.75,
            organizational_maturity: degraded ? 0.25 : 0.75,
            equipment_access: degraded ? 0.35 : 0.8,
            equipment_operational: degraded ? 0.35 : 0.8,
            doctrine_effectiveness: { ATTACK: degraded ? 0.3 : 0.75 },
        },
    } as unknown as GameState['factions'][number]);
    state.military.corps_command ??= {};
    state.military.corps_command.vrs_2nd_krajina = {
        command_span: 7,
        subordinate_count: 3,
        og_slots: 0,
        active_ogs: [],
        corps_exhaustion: degraded ? 70 : 5,
        stance: 'defensive',
        active_operations: [],
        commander_state: {
            current_plan: null,
            decision_trace: null,
            operation_history: degraded
                ? [
                    { operation_name: 'Krajina Line', ended_turn: 170, outcome: 'failure' },
                    { operation_name: 'Storm Spillover', ended_turn: 172, outcome: 'failure' },
                ]
                : [],
        } as unknown as CorpsCommandState['commander_state'],
    };
    state.military.faction_officer_maturity = {
        ...(state.military.faction_officer_maturity ?? {}),
        RS: degraded ? 1.4 : 4.2,
    };
    if (typeof opts.equipmentMultiplier === 'number') {
        state.military.equipment_quality_modifiers = [{
            faction: 'RS',
            multiplier: opts.equipmentMultiplier,
            expires_turn: 999,
        }];
    }
    for (let i = 0; i < 3; i++) {
        state.military.formations[`rs_krajina_test_${i}`] = {
            id: `rs_krajina_test_${i}`,
            name: `RS Krajina test ${i}`,
            kind: 'brigade',
            status: 'active',
            faction: 'RS',
            corps_id: 'vrs_2nd_krajina',
            strength: degraded ? 650 : 1800,
            officer_quality: degraded ? 0.28 : 0.78,
            cohesion: degraded ? 22 : 78,
            morale: degraded ? 18 : 76,
            composition: {
                tanks: degraded ? 0 : 2,
                artillery: degraded ? 1 : 4,
                tank_condition: { operational: degraded ? 0 : 2 },
                artillery_condition: { operational: degraded ? 1 : 4 },
            },
        } as unknown as GameState['military']['formations'][string];
    }
}

describe('Federation / Western Bosnia operation opportunity catalog', () => {
    it('red fixture: admits the exact t160 Mistral 1 reserved roster while preserving transit', () => {
        const state = buildMistralState({ turn: 160, stormFired: false });
        state.military.formations.hrhb_kralj_petar_kreimir_iv_brigade = {
            id: 'hrhb_kralj_petar_kreimir_iv_brigade',
            name: 'Kralj Petar Krešimir IV Brigade',
            kind: 'brigade',
            status: 'active',
            faction: 'HRHB',
            corps_id: 'hvo_tomislavgrad',
            personnel: 1500,
            strength: 1500,
        } as any;
        state.military.brigade_movement_state = {
            hrhb_kralj_petar_kreimir_iv_brigade: {
                status: 'in_transit',
                stance: 'column',
                destination_sids: ['op:glamoc:vidimlije_2'],
                path: ['op:duvno:tomislavgrad_2', 'op:glamoc:vidimlije_2'],
                turns_remaining: 1,
            },
            hv_4th_guards_split: {
                status: 'in_transit',
                stance: 'column',
                destination_sids: ['op:livno:priluka_2'],
                path: ['op:duvno:tomislavgrad_2', 'op:livno:priluka_2'],
                turns_remaining: 1,
            },
        } as any;
        const transitBefore = JSON.parse(JSON.stringify(state.military.brigade_movement_state));

        runOpportunityEvaluationStep(state, 160);
        const proposalId = buildProposalId('mistral_1_95', 160);
        expect(state.military.operation_opportunities?.some(p => p.proposal_id === proposalId)).toBe(true);

        const approved = applyOpportunityDecision(state, 160, proposalId, 'approve');

        expect(approved?.status).toBe('approved');
        const op = state.military.corps_command!.hvo_tomislavgrad.active_operations
            .find(activeOp => activeOp.name === 'Operation Mistral 1');
        expect(op).toBeDefined();
        expect(op!.axes!.find(axis => axis.axis_id === 'mistral_1_grahovo')!.assigned_brigades)
            .toEqual(['hvo_1st_guard_abb', 'hv_4th_guards_split']);
        expect(op!.axes!.find(axis => axis.axis_id === 'mistral_1_glamoc')!.assigned_brigades)
            .toEqual(['hrhb_kralj_petar_kreimir_iv_brigade']);
        expect(state.military.brigade_movement_state).toEqual(transitBefore);
    });

    it('starts Grahovo at Gubin while preserving all former goals and shared-objective progression', () => {
        const grahovoExpected = [
            'op:livno:gubin_2',
            'op:bosansko_grahovo:crni_lug',
            'op:bosansko_grahovo:malesevci',
            'op:bosansko_grahovo:bosansko_grahovo_2',
            'op:bosansko_grahovo:ugarci',
        ];
        const glamocExpected = [
            'op:glamoc:vidimlije_2',
            'op:glamoc:glamoc_2',
            'op:glamoc:pribelja',
            'op:glamoc:kovacevci_2',
            'op:glamoc:halapic',
            'op:livno:gubin_2',
            'op:glamoc:stekerovci_2',
        ];
        const grahovoAxis = MISTRAL_1_95_OPPORTUNITY.axes[0];
        const glamocAxis = MISTRAL_1_95_OPPORTUNITY.axes[1];
        expect(grahovoAxis.objectives).toEqual(grahovoExpected);
        expect(glamocAxis.objectives).toEqual(glamocExpected);
        expect(grahovoAxis.staging_osid).toBe('op:livno:misi_2');

        const adjacent = (a: string, b: string) => OPERATIONAL_CONTACT_GRAPH.some(edge =>
            (edge.a === a && edge.b === b) || (edge.a === b && edge.b === a));
        expect(adjacent('op:livno:gubin_2', 'op:livno:priluka_2')).toBe(true);
        expect(adjacent('op:livno:misi_2', 'op:livno:prolog_2')).toBe(true);
        expect(adjacent('op:livno:prolog_2', 'op:livno:priluka_2')).toBe(true);
        expect(grahovoExpected.slice(0, -1).every((from, index) => adjacent(from, grahovoExpected[index + 1]))).toBe(true);

        const state = buildMistralState({ turn: 160, stormFired: false });
        state.military.formations.hrhb_kralj_petar_kreimir_iv_brigade = {
            id: 'hrhb_kralj_petar_kreimir_iv_brigade',
            name: 'Kralj Petar Krešimir IV Brigade',
            kind: 'brigade',
            status: 'active',
            faction: 'HRHB',
            corps_id: 'hvo_tomislavgrad',
            personnel: 1500,
            strength: 1500,
        } as any;
        runOpportunityEvaluationStep(state, 160);
        applyOpportunityDecision(state, 160, buildProposalId('mistral_1_95', 160), 'approve');
        const op = state.military.corps_command!.hvo_tomislavgrad.active_operations
            .find(activeOp => activeOp.name === 'Operation Mistral 1')!;
        const grahovo = op.axes!.find(axis => axis.axis_id === 'mistral_1_grahovo')!;
        const glamoc = op.axes!.find(axis => axis.axis_id === 'mistral_1_glamoc')!;
        expect(op.axes!.map(axis => axis.axis_id).sort()).toEqual(['mistral_1_glamoc', 'mistral_1_grahovo']);
        expect(grahovo.assigned_brigades).toEqual(['hvo_1st_guard_abb', 'hv_4th_guards_split']);
        expect(glamoc.assigned_brigades).toEqual(['hrhb_kralj_petar_kreimir_iv_brigade']);

        // Valid synthetic execution preconditions only; these are not expectations.
        state.military.formations.hvo_tomislavgrad = {
            id: 'hvo_tomislavgrad',
            name: 'HVO Tomislavgrad Corps',
            kind: 'corps',
            status: 'active',
            faction: 'HRHB',
            personnel: 0,
            cohesion: 70,
            morale: 70,
        } as any;
        grahovo.objectives = [...MISTRAL_1_95_OPPORTUNITY.axes[0]!.objectives];
        glamoc.objectives = [...MISTRAL_1_95_OPPORTUNITY.axes[1]!.objectives];
        op.phase = 'execution';
        grahovo.status = 'executing';
        glamoc.status = 'executing';
        grahovo.current_objective_index = 0;
        glamoc.current_objective_index = 5;
        grahovo.attack_attempt_count = 1;
        glamoc.attack_attempt_count = 1;
        state.political.political_controllers!['op:livno:gubin_2'] = 'RS';
        expect(getCurrentLaunchObjectives(op).filter(target => target === 'op:livno:gubin_2')).toHaveLength(1);
        const hostileCaptureCounts = [grahovo.objective_capture_count, glamoc.objective_capture_count];
        updateSectorOffensiveResults(state);
        expect([grahovo.current_objective_index, glamoc.current_objective_index]).toEqual([0, 5]);
        expect([grahovo.objective_capture_count, glamoc.objective_capture_count]).toEqual(hostileCaptureCounts);

        state.political.political_controllers!['op:livno:gubin_2'] = 'HRHB';
        grahovo.status = 'executing';
        glamoc.status = 'executing';
        grahovo.current_objective_index = 0;
        glamoc.current_objective_index = 5;
        updateSectorOffensiveResults(state);
        expect([grahovo.current_objective_index, glamoc.current_objective_index]).toEqual([1, 6]);
        expect([grahovo.objective_capture_count, glamoc.objective_capture_count]).toEqual([
            hostileCaptureCounts[0]! + 1,
            hostileCaptureCounts[1]! + 1,
        ]);
        expect(getSectorOffensiveCurrentObjective(op, grahovo.assigned_brigades[0]!))
            .toBe('op:bosansko_grahovo:crni_lug');
        expect(getSectorOffensiveCurrentObjective(op, glamoc.assigned_brigades[0]!))
            .toBe('op:glamoc:stekerovci_2');
        updateSectorOffensiveResults(state);
        expect([grahovo.objective_capture_count, glamoc.objective_capture_count]).toEqual([
            hostileCaptureCounts[0]! + 1,
            hostileCaptureCounts[1]! + 1,
        ]);
    });

    it('rejects an unreserved in-transit opportunity participant', () => {
        const state = buildMistralState({ turn: 180 });
        state.military.brigade_movement_state = {
            hvo_1st_guard_abb: {
                status: 'in_transit',
                stance: 'column',
                destination_sids: ['op:glamoc:vidimlije_2'],
                path: ['op:duvno:tomislavgrad_2', 'op:glamoc:vidimlije_2'],
                turns_remaining: 1,
            },
        } as any;
        runOpportunityEvaluationStep(state, 180);
        applyOpportunityDecision(state, 180, buildProposalId('mistral_2_95', 180), 'approve');

        const op = state.military.corps_command!.hvo_tomislavgrad.active_operations[0];
        expect(op.participating_brigades).not.toContain('hvo_1st_guard_abb');
    });

    it('rejects an exact reserved in-transit participant with a conflicting live commitment', () => {
        const state = buildMistralState({ turn: 160, stormFired: false });
        state.military.brigade_movement_state = {
            hv_4th_guards_split: {
                status: 'in_transit',
                stance: 'column',
                destination_sids: ['op:livno:priluka_2'],
                path: ['op:duvno:tomislavgrad_2', 'op:livno:priluka_2'],
                turns_remaining: 1,
            },
        } as any;
        state.military.corps_command!.hvo_tomislavgrad.active_operations.push({
            name: 'Conflicting live operation',
            type: 'sector_offensive',
            phase: 'execution',
            corps_id: 'hvo_tomislavgrad',
            participating_brigades: ['hv_4th_guards_split'],
            axes: [],
        } as any);

        runOpportunityEvaluationStep(state, 160);
        applyOpportunityDecision(state, 160, buildProposalId('mistral_1_95', 160), 'approve');

        const op = state.military.corps_command!.hvo_tomislavgrad.active_operations
            .find(activeOp => activeOp.name === 'Operation Mistral 1');
        expect(op?.participating_brigades ?? []).not.toContain('hv_4th_guards_split');
    });

    it('exposes Mistral 2 through its family export and the canonical catalog', () => {
        expect(FEDERATION_WESTERN_BOSNIA_OPPORTUNITIES.map(op => op.opportunity_id))
            .toEqual(['mistral_1_95', 'mistral_2_95', 'southern_move_95', 'jajce_95']);
        expect(OPERATION_OPPORTUNITY_CATALOG.some(d => d.opportunity_id === 'mistral_2_95')).toBe(true);
        expect(OPERATION_OPPORTUNITY_CATALOG.some(d => d.opportunity_id === 'southern_move_95')).toBe(true);
        expect(_TRIGGERED_OPS.some(def => def.name === 'Operation Mistral 2')).toBe(false);
        expect(MISTRAL_2_95_OPPORTUNITY.family).toBe('federation_western_bosnia');
        expect(MISTRAL_2_95_OPPORTUNITY.tier).toBe('T1');
        expect(MISTRAL_2_95_OPPORTUNITY.faction).toBe('HRHB');
        expect(MISTRAL_2_95_OPPORTUNITY.primary_corps).toBe('hvo_tomislavgrad');
        expect(MISTRAL_2_95_OPPORTUNITY.variants?.map(v => v.variant_id).sort())
            .toEqual(['drvar_grahovo_axis', 'sipovo_axis']);
        expect(SOUTHERN_MOVE_95_OPPORTUNITY.primary_corps).toBe('hvo_tomislavgrad');
    });

    it('surfaces Mistral 2 after Storm rupture and Cincar/Kupres dependency anchors are live', () => {
        const state = buildMistralState({ turn: 180 });
        runOpportunityEvaluationStep(state, 180);

        const proposal = state.military.operation_opportunities
            ?.find(p => p.opportunity_id === 'mistral_2_95');

        expect(proposal).toBeDefined();
        expect(proposal!.proposal_id).toBe('OPP_180_mistral_2_95');
        expect(proposal!.status).toBe('eligible_pending_review');
        expect(proposal!.last_axis_evaluation).toHaveLength(10);
        expect(proposal!.redirect_variants?.map(v => v.variant_id).sort())
            .toEqual(['drvar_grahovo_axis', 'sipovo_axis']);
        expect(isOpportunityEligible(
            MISTRAL_2_95_OPPORTUNITY,
            evaluateAxes(state, 180, MISTRAL_2_95_OPPORTUNITY),
        )).toBe(true);
    });

    it('uses live supply condition instead of saturated cumulative pressure for logistics gates', () => {
        const state = buildMistralState({ turn: 180, supplyPressure: 100, supplyCondition: 100 });
        runOpportunityEvaluationStep(state, 180);

        const proposal = state.military.operation_opportunities
            ?.find(p => p.opportunity_id === 'mistral_2_95');
        const logistics = proposal?.last_axis_evaluation.find(axis => axis.axis === 'logistics');

        expect(logistics).toMatchObject({
            axis: 'logistics',
            green: true,
        });
    });

    it('blocks Mistral 2 before/after window, before Storm, without Cincar dependency, or without enemy targets', () => {
        const cases = [
            // calib2 oct1995 A (§291 A): the window opens at t174, the Storm turn.
            buildMistralState({ turn: 173 }),
            buildMistralState({ turn: 191 }),
            buildMistralState({ turn: 180, stormFired: false }),
            buildMistralState({ turn: 180, dependencyHeld: false }),
            buildMistralState({ turn: 180, objectivesHeldByRs: false }),
        ];

        for (const state of cases) {
            runOpportunityEvaluationStep(state, state.meta.turn);
            expect((state.military.operation_opportunities ?? [])
                .find(p => p.opportunity_id === 'mistral_2_95')).toBeUndefined();
        }
    });

    it('requires VRS Krajina trajectory weakness when defender-corps evidence is available', () => {
        const healthyDefender = buildMistralState({ turn: 180 });
        addVrsKrajinaDefenderCorps(healthyDefender);
        runOpportunityEvaluationStep(healthyDefender, 180);
        expect((healthyDefender.military.operation_opportunities ?? [])
            .find(p => p.opportunity_id === 'mistral_2_95')).toBeUndefined();

        const degradedDefender = buildMistralState({ turn: 180 });
        addVrsKrajinaDefenderCorps(degradedDefender, { degraded: true, equipmentMultiplier: 0.70 });
        runOpportunityEvaluationStep(degradedDefender, 180);
        const proposal = (degradedDefender.military.operation_opportunities ?? [])
            .find(p => p.opportunity_id === 'mistral_2_95');
        expect(proposal).toBeDefined();
        expect(proposal!.last_axis_evaluation.find(a => a.axis === 'enemy_weakness')?.green)
            .toBe(true);
    });

    it('spawns Mistral 2 as a multi-axis opportunity through the canonical path', () => {
        const state = buildMistralState({ turn: 180 });
        runOpportunityEvaluationStep(state, 180);
        const proposalId = buildProposalId('mistral_2_95', 180);

        const approved = applyOpportunityDecision(state, 180, proposalId, 'approve');

        expect(approved?.status).toBe('approved');
        const op = state.military.corps_command!.hvo_tomislavgrad.active_operations[0];
        expect(op.name).toBe('Operation Mistral 2');
        // calib2 oct1995 A (§291 A): the dedicated Jajce axis is the third.
        expect(op.axes).toHaveLength(3);
        expect(op.axes!.map(axis => axis.axis_id).sort())
            .toEqual(['mistral_drvar_grahovo', 'mistral_jajce', 'mistral_sipovo']);
        expect(op.axes!.find(axis => axis.axis_id === 'mistral_sipovo')!.assigned_brigades)
            .toContain('hv_1st_hgz_1995');
        expect(MISTRAL_2_95_OPPORTUNITY.variants
            ?.find(variant => variant.variant_id === 'sipovo_axis')?.axes[0]?.brigades)
            .toContain('hv_1st_hgz_1995');
        expect(op.axes!.flatMap(axis => axis.objectives))
            .not.toContain('op:mrkonjic_grad:mrkonjic_grad_2');
    });

    it('inventories exactly the reviewed coordinated-advance opt-ins and covers Mistral 2 factory paths', () => {
        expect(OPERATION_OPPORTUNITY_CATALOG
            .filter(def => def.coordinated_advance === true)
            .map(def => def.opportunity_id))
            .toEqual(['sana_95', 'konjic_september_94', 'mistral_2_95']);

        const cases = [
            { decision: 'approve' as const, expectedAxes: MISTRAL_2_95_OPPORTUNITY.axes },
            {
                decision: 'redirect' as const,
                redirect_variant_id: 'drvar_grahovo_axis',
                expectedAxes: MISTRAL_2_95_OPPORTUNITY.variants![0]!.axes,
            },
            {
                decision: 'redirect' as const,
                redirect_variant_id: 'sipovo_axis',
                expectedAxes: MISTRAL_2_95_OPPORTUNITY.variants![1]!.axes,
            },
            { decision: 'under_resource' as const, expectedAxes: MISTRAL_2_95_OPPORTUNITY.axes },
        ];

        for (const testCase of cases) {
            const state = buildMistralState({ turn: 180 });
            runOpportunityEvaluationStep(state, 180);
            const proposalId = buildProposalId('mistral_2_95', 180);
            const decided = applyOpportunityDecision(
                state,
                180,
                proposalId,
                testCase.decision,
                OPERATION_OPPORTUNITY_CATALOG,
                testCase.redirect_variant_id
                    ? { redirect_variant_id: testCase.redirect_variant_id }
                    : {},
            );

            expect(decided?.executed_op_id).toBe('Operation Mistral 2');
            const op = state.military.corps_command!.hvo_tomislavgrad.active_operations[0]!;
            expect(op.coordinated_advance).toBe(true);
            expect(op.name).toBe('Operation Mistral 2');
            expect(op.axes!.map(axis => ({
                axis_id: axis.axis_id,
                objectives: axis.objectives,
            }))).toEqual(testCase.expectedAxes.map(axis => ({
                axis_id: axis.axis_id,
                objectives: [...axis.objectives],
            })));
        }
    });

    it('omits coordinated advance for false and absent opportunity definitions with identical serialization', () => {
        const spawn = (coordinated_advance: boolean | undefined) => {
            const state = buildMistralState({ turn: 180 });
            runOpportunityEvaluationStep(state, 180);
            const { coordinated_advance: _ignored, ...baseDef } = MISTRAL_2_95_OPPORTUNITY;
            const def = {
                ...baseDef,
                ...(coordinated_advance === undefined ? {} : { coordinated_advance }),
            };
            applyOpportunityDecision(
                state,
                180,
                buildProposalId('mistral_2_95', 180),
                'approve',
                [def],
            );
            return state.military.corps_command!.hvo_tomislavgrad.active_operations[0]!;
        };

        const absent = spawn(undefined);
        const explicitFalse = spawn(false);
        expect(Object.prototype.hasOwnProperty.call(absent, 'coordinated_advance')).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(explicitFalse, 'coordinated_advance')).toBe(false);
        expect(JSON.stringify(explicitFalse)).toBe(JSON.stringify(absent));
    });

    it('reconciles Mistral 2 participants against the attack floor without changing authored order or identity', () => {
        const state = buildMistralState({ turn: 180 });
        state.military.formations.hvo_rama_brigade!.personnel = 313;
        runOpportunityEvaluationStep(state, 180);
        const proposalId = buildProposalId('mistral_2_95', 180);

        const approved = applyOpportunityDecision(state, 180, proposalId, 'approve');

        expect(approved?.executed_op_id).toBe('Operation Mistral 2');
        const op = state.military.corps_command!.hvo_tomislavgrad.active_operations[0];
        expect(op.name).toBe('Operation Mistral 2');
        expect(op.participating_brigades).not.toContain('hvo_rama_brigade');
        expect(op.axes!.find(axis => axis.axis_id === 'mistral_drvar_grahovo')!.assigned_brigades)
            .toEqual([
                'hvo_1st_guard_abb',
                'hv_4th_guards_split',
                'hvo_2nd_guard_mechanized',
                'hv_112th_infantry_1995',
            ]);
        expect(op.axes!.find(axis => axis.axis_id === 'mistral_sipovo')!.assigned_brigades)
            .toEqual(['hvo_3rd_guard_jastrebovi', 'hv_1st_hgz_1995']);
        const serializedBefore = JSON.stringify(op);
        const fullObjectives = op.axes!.flatMap(axis => axis.objectives);
        expect(getPreparationObjectiveView(op, fullObjectives)).toEqual(fullObjectives);
        expect(JSON.stringify(op)).toBe(serializedBefore);
    });

    it('uses later eligible authored participants as deterministic minimum-commitment reserves', () => {
        const state = buildMistralState({ turn: 180 });
        state.military.formations.hvo_1st_guard_abb!.personnel = 313;
        runOpportunityEvaluationStep(state, 180);
        const proposalId = buildProposalId('mistral_2_95', 180);

        applyOpportunityDecision(state, 180, proposalId, 'under_resource');

        const op = state.military.corps_command!.hvo_tomislavgrad.active_operations[0];
        expect(op.axes!.find(axis => axis.axis_id === 'mistral_drvar_grahovo')!.assigned_brigades)
            .toEqual([
                'hv_4th_guards_split',
                'hvo_2nd_guard_mechanized',
            ]);
    });

    it('continues the admitted Sipovo axis from captured Volari into the painted Jajce walk', () => {
        expect(JAJCE_CONTINUATION_OBJECTIVES.every(osid => OCTOBER_PAINTED_CONTROL[osid] === 'HRHB')).toBe(true);
        // Frontier walk: every objective touches Volari or an objective taken before it.
        const sipovoAndJajce = ['op:sipovo:volari_2', ...JAJCE_CONTINUATION_OBJECTIVES, 'op:sipovo:pribeljci_2'];
        expect(sipovoAndJajce.slice(1).every((to, index) => sipovoAndJajce.slice(0, index + 1).some(from =>
            OPERATIONAL_CONTACT_GRAPH.some(edge =>
                (edge.a === from && edge.b === to) || (edge.a === to && edge.b === from))))).toBe(true);

        const state = buildMistralState({ turn: 180 });
        const controllers = state.political!.political_controllers as Record<string, FactionId>;
        for (const osid of JAJCE_CONTINUATION_OBJECTIVES) controllers[osid] = 'RS';
        runOpportunityEvaluationStep(state, 180);
        const approved = applyOpportunityDecision(
            state,
            180,
            buildProposalId('mistral_2_95', 180),
            'approve',
        );
        expect(approved?.status).toBe('approved');

        const op = state.military.corps_command!.hvo_tomislavgrad.active_operations[0];
        const sipovoAxis = op.axes!.find(axis => axis.axis_id === 'mistral_sipovo')!;
        expect(sipovoAxis.assigned_brigades).toEqual([
            'hvo_3rd_guard_jastrebovi',
            'hvo_rama_brigade',
            'hv_1st_hgz_1995',
        ]);
        expect(new Set(op.axes!.flatMap(axis => axis.assigned_brigades)).size)
            .toBe(op.axes!.flatMap(axis => axis.assigned_brigades).length);

        controllers['op:sipovo:volari_2'] = 'HRHB';
        sipovoAxis.current_objective_index = sipovoAxis.objectives.indexOf('op:sipovo:volari_2') + 1;
        expect(getSectorOffensiveCurrentObjective(op, 'hvo_3rd_guard_jastrebovi'))
            .toBe('op:jajce:bravnice');
    });

    it('surfaces Southern Move after Sipovo staging anchors are held', () => {
        const state = buildSouthernMoveState({ turn: 182 });
        runOpportunityEvaluationStep(state, 182);

        const proposal = state.military.operation_opportunities
            ?.find(p => p.opportunity_id === 'southern_move_95');

        expect(proposal).toBeDefined();
        expect(proposal!.proposal_id).toBe('OPP_182_southern_move_95');
        expect(proposal!.status).toBe('eligible_pending_review');
        expect(isOpportunityEligible(
            SOUTHERN_MOVE_95_OPPORTUNITY,
            evaluateAxes(state, 182, SOUTHERN_MOVE_95_OPPORTUNITY),
        )).toBe(true);
    });

    it('blocks Southern Move before window, without Sipovo staging, or without enemy targets', () => {
        const cases = [
            buildSouthernMoveState({ turn: 179 }),
            buildSouthernMoveState({ turn: 189 }),
            buildSouthernMoveState({ turn: 182, stagingHeld: false }),
            buildSouthernMoveState({ turn: 182, objectivesHeldByRs: false }),
        ];

        for (const state of cases) {
            runOpportunityEvaluationStep(state, state.meta.turn);
            expect((state.military.operation_opportunities ?? [])
                .find(p => p.opportunity_id === 'southern_move_95')).toBeUndefined();
        }
    });

    it('spawns Southern Move with its original source axis and both empty handoff tails', () => {
        const state = buildSouthernMoveState({ turn: 182 });
        runOpportunityEvaluationStep(state, 182);
        const proposalId = buildProposalId('southern_move_95', 182);

        const approved = applyOpportunityDecision(state, 182, proposalId, 'approve');

        expect(approved?.status).toBe('approved');
        const op = state.military.corps_command!.hvo_tomislavgrad.active_operations
            .find(activeOp => activeOp.name === 'Operation Southern Move');
        expect(op).toBeDefined();
        expect(op!.name).toBe('Operation Southern Move');
        expect(op!.axes).toHaveLength(3);
        const main = op!.axes!.find(axis => axis.axis_id === 'southern_move_mrkonjic')!;
        const tail = op!.axes!.find(axis => axis.axis_id === 'southern_move_bjelajce_baljvine')!;
        const donji = op!.axes!.find(axis => axis.axis_id === 'southern_move_donji_vrbljani')!;
        expect(main).toMatchObject({
            objectives: SOUTHERN_MOVE_OBJECTIVES.slice(0, 4),
            assigned_brigades: SOUTHERN_MOVE_BRIGADES,
            staging_osid: 'op:sipovo:sipovo_2',
        });
        expect(tail).toMatchObject({
            objectives: SOUTHERN_MOVE_OBJECTIVES.slice(4),
            assigned_brigades: [],
            late_phase: {
                phase: 'holding',
                main_axis_id: 'southern_move_mrkonjic',
                requires: ['op:mrkonjic_grad:majdan_2'],
                gated_objectives: SOUTHERN_MOVE_OBJECTIVES.slice(4),
                receipts: [],
                handoff: {
                    brigade_id: 'hrhb_kralj_tomislav_brigade',
                    source_axis_id: 'southern_move_mrkonjic',
                },
            },
        });
        expect(donji).toMatchObject({
            objectives: [DONJI_VRBLJANI],
            assigned_brigades: [],
            late_phase: {
                phase: 'holding',
                main_axis_id: 'southern_move_mrkonjic',
                requires: ['op:mrkonjic_grad:majdan_2'],
                gated_objectives: [DONJI_VRBLJANI],
                receipts: [],
                handoff: {
                    brigade_id: 'hrhb_kralj_petar_kreimir_iv_brigade',
                    source_axis_id: 'southern_move_mrkonjic',
                },
            },
        });
        expect((op as unknown as Record<string, unknown>).minimum_viable_participants).toBeUndefined();
        expect((op as unknown as Record<string, unknown>).minimum_assembled_participants).toBeUndefined();
        expect(effectiveOperationMinimum(op!.type, op!.minimum_viable_participants)).toBe(2);
        expect(getPreparationObjectiveView(op!, op!.objectives!)).toEqual(SOUTHERN_MOVE_OBJECTIVES.slice(0, 4));
        expect(state.political.political_controllers!['op:mrkonjic_grad:majdan_2']).toBe('RS');
        expect(Object.prototype.hasOwnProperty.call(tail, 'staging_osid')).toBe(false);
        expect(main.assigned_brigades).toContain('hrhb_kralj_tomislav_brigade');
        expect(main.assigned_brigades).toContain('hvo_rama_brigade');
        expect(tail.late_phase?.activated_turn).toBeUndefined();
        expect(donji.late_phase?.activated_turn).toBeUndefined();
        const beforeAdvance = structuredClone(op!.axes);
        advanceLatePhaseGates(state, op!, 'hvo_tomislavgrad', 'HRHB', 182);
        expect(op!.axes).toEqual(beforeAdvance);
        expect(tail.late_phase).toMatchObject({ phase: 'holding', receipts: [] });
        expect(donji.late_phase).toMatchObject({ phase: 'holding', receipts: [] });
        expect(main.assigned_brigades).toContain('hrhb_kralj_tomislav_brigade');
        expect(main.assigned_brigades).toContain('hvo_rama_brigade');
    });

    it('hands Kralj Petar Kresimir IV to Donji exactly once after the owned Majdan capture remains held', () => {
        const state = buildSouthernMoveState({ turn: 182 });
        runOpportunityEvaluationStep(state, 182);
        applyOpportunityDecision(state, 182, buildProposalId('southern_move_95', 182), 'approve');
        const op = state.military.corps_command!.hvo_tomislavgrad.active_operations
            .find(activeOp => activeOp.name === 'Operation Southern Move')!;
        const main = op.axes!.find(axis => axis.axis_id === 'southern_move_mrkonjic')!;
        const tail = op.axes!.find(axis => axis.axis_id === 'southern_move_bjelajce_baljvine')!;
        const donji = op.axes!.find(axis => axis.axis_id === 'southern_move_donji_vrbljani')!;
        const podrasnica = 'op:mrkonjic_grad:majdan_2';
        const opId = operationInstanceId('hvo_tomislavgrad', op);
        (state.political!.political_controllers as Record<string, FactionId>)[podrasnica] = 'HRHB';
        donji.late_phase!.receipts = [{
            osid: podrasnica,
            turn: 183,
            battle_id: 'battle:podrasnica',
            attacker_brigade: 'hrhb_kralj_petar_kreimir_iv_brigade',
            operation_id: opId,
            axis_id: 'southern_move_mrkonjic',
        }];
        const participantsBefore = [...op.participating_brigades];
        const tailBefore = structuredClone(tail);
        const officerBefore = op.commander_officer_id;

        advanceLatePhaseGates(state, op, 'hvo_tomislavgrad', 'HRHB', 183);
        const afterFirst = structuredClone(op.axes);
        advanceLatePhaseGates(state, op, 'hvo_tomislavgrad', 'HRHB', 184);

        expect(donji.late_phase).toMatchObject({ phase: 'capture', activated_turn: 183 });
        expect(donji.assigned_brigades).toEqual(['hrhb_kralj_petar_kreimir_iv_brigade']);
        expect(main.assigned_brigades).not.toContain('hrhb_kralj_petar_kreimir_iv_brigade');
        expect(op.axes!.flatMap(axis => axis.assigned_brigades)
            .filter(id => id === 'hrhb_kralj_petar_kreimir_iv_brigade')).toHaveLength(1);
        expect(op.axes).toEqual(afterFirst);
        expect(tail).toEqual(tailBefore);
        expect(op.participating_brigades).toEqual(participantsBefore);
        expect(op.commander_officer_id).toBe(officerBefore);
        expect((op as unknown as Record<string, unknown>).minimum_viable_participants).toBeUndefined();
        expect((op as unknown as Record<string, unknown>).minimum_assembled_participants).toBeUndefined();
        expect(state.military.brigade_movement_state?.hrhb_kralj_petar_kreimir_iv_brigade).toBeUndefined();
        expect(state.military.brigade_attack_orders?.hrhb_kralj_petar_kreimir_iv_brigade).toBeUndefined();
    });

    it('keeps Donji holding when Kralj Petar Kresimir IV acquires a conflicting live commitment', () => {
        const state = buildSouthernMoveState({ turn: 182 });
        runOpportunityEvaluationStep(state, 182);
        applyOpportunityDecision(state, 182, buildProposalId('southern_move_95', 182), 'approve');
        const command = state.military.corps_command!.hvo_tomislavgrad;
        const op = command.active_operations.find(activeOp => activeOp.name === 'Operation Southern Move')!;
        const main = op.axes!.find(axis => axis.axis_id === 'southern_move_mrkonjic')!;
        const donji = op.axes!.find(axis => axis.axis_id === 'southern_move_donji_vrbljani')!;
        const podrasnica = 'op:mrkonjic_grad:majdan_2';
        (state.political!.political_controllers as Record<string, FactionId>)[podrasnica] = 'HRHB';
        donji.late_phase!.receipts = [{
            osid: podrasnica, turn: 183, battle_id: 'battle:podrasnica',
            attacker_brigade: 'hrhb_kralj_petar_kreimir_iv_brigade',
            operation_id: operationInstanceId('hvo_tomislavgrad', op),
            axis_id: 'southern_move_mrkonjic',
        }];
        command.active_operations.push({
            name: 'Conflicting Commitment', type: 'sector_attack', phase: 'planning',
            started_turn: 183, phase_started_turn: 183,
            participating_brigades: ['hrhb_kralj_petar_kreimir_iv_brigade'], objectives: ['op:test:conflict'],
        } as never);

        advanceLatePhaseGates(state, op, 'hvo_tomislavgrad', 'HRHB', 183);

        expect(donji.late_phase!.phase).toBe('holding');
        expect(donji.assigned_brigades).toEqual([]);
        expect(main.assigned_brigades).toContain('hrhb_kralj_petar_kreimir_iv_brigade');
    });
});
