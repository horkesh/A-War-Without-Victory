import { afterEach, describe, expect, it } from 'vitest';
import { isCohaExceptionPreparationEnabled, setCohaExceptionPreparationOverride } from '../src/sim/combat/coha_exception_preparation.js';

import { resolveAttackOrdersOsid } from '../src/sim/combat/attack_resolution_osid.js';
import {
    advanceSectorOffensives,
    updateSectorOffensiveResults,
} from '../src/sim/combat/sector_offensive.js';
import type { CorpsOperation, FactionId, FormationState, GameState } from '../src/state/game_state.js';
import {
    isVlasicCohaExceptionAttackOrder,
    isVlasicCohaExceptionOperation,
    isVlasicCohaWindow,
    isCohaExceptionPreparationWeek,
} from '../src/sim/combat/coha_operation_exception.js';
import { initializeCasualtyLedger } from '../src/state/casualty_ledger.js';
import { buildCombatCausalitySummary, buildOperationCombatDiagnostics } from '../src/scenario/combat_causality.js';
import { turnToCompletedWeekRange } from '../src/ui/map/utils/formatters.js';

function makeState(): GameState {
    const operation: CorpsOperation = {
        name: 'Operacija Kalem',
        type: 'sector_attack',
        phase: 'execution',
        started_turn: 145,
        phase_started_turn: 148,
        participating_brigades: ['b1'] as any,
        objectives: ['op:enemy:objective'],
        current_objective_index: 0,
        failure_count: 0,
        consecutive_failures_on_current: 0,
        attack_attempt_count: 0,
        objective_capture_count: 0,
        movement_only_execution_turns: 0,
        idle_execution_turn_streak: 0,
    } as CorpsOperation;

    const formations: Record<string, FormationState> = {
        corps_1: {
            id: 'corps_1',
            name: 'Corps 1',
            faction: 'RBiH' as FactionId,
            kind: 'corps',
            status: 'active',
            personnel: 0,
        } as FormationState,
        b1: {
            id: 'b1',
            name: 'Brigade 1',
            faction: 'RBiH' as FactionId,
            corps_id: 'corps_1',
            kind: 'brigade',
            status: 'active',
            personnel: 1800,
            cohesion: 70,
            posture: 'attack',
            location_osid: 'op:friendly:staging',
        } as FormationState,
    };

    return {
        schema_version: 1,
        meta: {
            turn: 150,
            phase: 'war',
            seed: 'coha-test',
            scenario_start_date: { year: 1992, month: 4, day: 6 },
        } as GameState['meta'],
        factions: [{ id: 'RBiH' as FactionId }] as GameState['factions'],
        military: {
            formations,
            event_flags: { coha_active: true },
            brigade_attack_orders: { b1: 'op:enemy:objective' },
            corps_command: {
                corps_1: {
                    command_span: 0,
                    subordinate_count: 1,
                    og_slots: 0,
                    active_ogs: [],
                    corps_exhaustion: 0,
                    stance: 'offensive',
                    active_operations: [operation],
                },
            },
            corps_front_sectors: {
                sector_1: {
                    sector_id: 'sector_1',
                    corps_id: 'corps_1',
                    faction: 'RBiH',
                    opposing_factions: ['RS'],
                    edge_ids: ['edge_1'],
                    sub_segments: [{
                        sub_segment_id: 'subsegment_1',
                        edge_ids: ['edge_1'],
                        friendly_osids: ['op:friendly:staging'],
                        enemy_osids: ['op:enemy:objective'],
                        primary_brigade_ids: ['b1'],
                        length_edges: 1,
                    }],
                    length_edges: 1,
                    territory_osids: ['op:friendly:staging'],
                    assigned_brigade_ids: ['b1'],
                    reserve_brigade_ids: [],
                    density: 1,
                    threat_ratio: 1,
                    defensive_power: 100,
                    sector_stance: 'attack',
                    stance_source: 'bot',
                },
            },
        } as any,
        political: {
            political_controllers: {
                'op:friendly:staging': 'RBiH',
                'op:enemy:objective': 'RS',
            },
        } as any,
        displacement: {} as any,
    } as GameState;
}

function makeVlasicState(turn = 155): GameState {
    const state = makeState();
    state.meta.turn = turn;
    const operation = state.military.corps_command!.corps_1!.active_operations[0]!;
    operation.name = 'Operation Vlasic Ridge';
    operation.phase = 'execution';
    operation.phase_started_turn = turn - 1;
    operation.staging_osid = 'op:travnik:travnik_2';
    operation.objectives = [
        'op:travnik:paklarevo',
        'op:travnik:varosluk',
        'op:travnik:gornje_krcevine',
    ];
    operation.participating_brigades = [
        'arbih_17th_vitezka_mountain',
        'arbih_705th_slavna_mountain',
        'arbih_712th_mountain',
        'arbih_727th_slavna',
        'arbih_737th_muslim_light',
        'arbih_717th_slavna_mountain',
        'arbih_303rd_vitezka_mountain',
    ] as any;
    operation.axes = [{
        axis_id: 'vlasic_travnik_ridge',
        name: 'Travnik Ridge Line',
        assigned_brigades: ['arbih_17th_vitezka_mountain'],
        objectives: [
            'op:travnik:paklarevo',
            'op:travnik:varosluk',
            'op:travnik:gornje_krcevine',
        ],
        staging_osid: 'op:travnik:turbe_2',
        current_objective_index: 0,
        status: 'executing',
    }] as any;
    const brigade = state.military.formations!.b1!;
    delete state.military.formations!.b1;
    brigade.id = 'arbih_17th_vitezka_mountain';
    brigade.name = '17th Vitezka';
    // RF-1 Phase B: hosted on the 7th Corps from week 99
    brigade.corps_id = 'arbih_7th_corps';
    brigade.location_osid = 'op:travnik:turbe_2';
    state.military.formations![brigade.id] = brigade;
    const corps = state.military.formations!.corps_1!;
    delete state.military.formations!.corps_1;
    corps.id = 'arbih_7th_corps';
    state.military.formations![corps.id] = corps;
    const command = state.military.corps_command!.corps_1!;
    delete state.military.corps_command!.corps_1;
    command.active_operations = [operation];
    state.military.corps_command!.arbih_7th_corps = command;
    state.military.brigade_attack_orders = {
        [brigade.id]: 'op:travnik:paklarevo',
    };
    state.political.political_controllers!['op:travnik:turbe_2'] = 'RBiH';
    state.political.political_controllers!['op:travnik:paklarevo'] = 'RS';
    state.military.casualty_ledger = initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']);
    return state;
}

// COHA-EXCEPTION-PREPARATION (engine audit 17c, rulings §626/§627; §205.4 flag, default ON since §629).
function makeVlasicPlanningState(turn: number): GameState {
    const state = makeVlasicState(turn);
    const op = state.military.corps_command!.arbih_7th_corps!.active_operations[0]!;
    op.phase = 'planning';
    op.phase_started_turn = turn - 1;
    op.planning_duration = 2;
    state.military.brigade_attack_orders = {};
    return state;
}

describe('COHA-EXCEPTION-PREPARATION flag', () => {
    afterEach(() => setCohaExceptionPreparationOverride(null));

    it('is ON by default (§629); 0/false/off/no turn it off', () => {
        setCohaExceptionPreparationOverride(null);
        const saved = process.env.AWWV_COHA_EXCEPTION_PREPARATION;
        try {
            delete process.env.AWWV_COHA_EXCEPTION_PREPARATION;
            expect(isCohaExceptionPreparationEnabled()).toBe(true);
            for (const v of ['1', 'true', 'ON', ' yes ', '']) {
                process.env.AWWV_COHA_EXCEPTION_PREPARATION = v;
                expect(isCohaExceptionPreparationEnabled()).toBe(true);
            }
            for (const v of ['0', 'false', 'OFF', ' no ']) {
                process.env.AWWV_COHA_EXCEPTION_PREPARATION = v;
                expect(isCohaExceptionPreparationEnabled()).toBe(false);
            }
        } finally {
            if (saved === undefined) delete process.env.AWWV_COHA_EXCEPTION_PREPARATION;
            else process.env.AWWV_COHA_EXCEPTION_PREPARATION = saved;
        }
    });

    it('OFF: no preparation week at any turn', () => {
        setCohaExceptionPreparationOverride(false);
        for (const turn of [146, 150, 154, 155]) {
            const state = makeVlasicPlanningState(turn);
            const op = state.military.corps_command!.arbih_7th_corps!.active_operations[0]!;
            expect(isCohaExceptionPreparationWeek(state, 'arbih_7th_corps', op)).toBe(false);
        }
    });

    it('ON: a preparation week only for the authored operation, in planning, under the COHA, before 155', () => {
        setCohaExceptionPreparationOverride(true);
        const state = makeVlasicPlanningState(150);
        const op = state.military.corps_command!.arbih_7th_corps!.active_operations[0]!;
        expect(isCohaExceptionPreparationWeek(state, 'arbih_7th_corps', op)).toBe(true);

        expect(isCohaExceptionPreparationWeek(makeVlasicPlanningState(155), 'arbih_7th_corps',
            makeVlasicPlanningState(155).military.corps_command!.arbih_7th_corps!.active_operations[0]!)).toBe(false);

        const executing = makeVlasicState(150);
        expect(isCohaExceptionPreparationWeek(executing, 'arbih_7th_corps',
            executing.military.corps_command!.arbih_7th_corps!.active_operations[0]!)).toBe(false);

        const noCoha = makeVlasicPlanningState(150);
        noCoha.military.event_flags = { coha_active: false } as any;
        expect(isCohaExceptionPreparationWeek(noCoha, 'arbih_7th_corps',
            noCoha.military.corps_command!.arbih_7th_corps!.active_operations[0]!)).toBe(false);

        const wrongStaging = makeVlasicPlanningState(150);
        const wrongOp = wrongStaging.military.corps_command!.arbih_7th_corps!.active_operations[0]!;
        wrongOp.staging_osid = 'op:travnik:turbe_2';
        expect(isCohaExceptionPreparationWeek(wrongStaging, 'arbih_7th_corps', wrongOp)).toBe(false);
    });

    it('ON: a COHA week before 155 keeps the operation in planning and issues no attack order', () => {
        setCohaExceptionPreparationOverride(true);
        for (const turn of [147, 150, 154]) {
            const state = makeVlasicPlanningState(turn);
            const op = state.military.corps_command!.arbih_7th_corps!.active_operations[0]!;
            advanceSectorOffensives(state);
            expect(op.phase).toBe('planning');
            expect(Object.keys(state.military.brigade_attack_orders ?? {})).toEqual([]);
        }
    });

    it('OFF: a COHA week before 155 leaves preparation untouched (pre-fix path)', () => {
        setCohaExceptionPreparationOverride(false);
        const state = makeVlasicPlanningState(150);
        const op = state.military.corps_command!.arbih_7th_corps!.active_operations[0]!;
        const before = op.preparation_turns_elapsed;
        advanceSectorOffensives(state);
        expect(op.phase).toBe('planning');
        expect(op.preparation_turns_elapsed).toBe(before);
        expect(op.phase_started_turn).toBe(150);
    });

    it('ON: the COHA week before 155 runs the preparation tick', () => {
        setCohaExceptionPreparationOverride(true);
        const state = makeVlasicPlanningState(150);
        const op = state.military.corps_command!.arbih_7th_corps!.active_operations[0]!;
        const before = op.preparation_turns_elapsed ?? 0;
        advanceSectorOffensives(state);
        expect(op.phase).toBe('planning');
        expect(op.preparation_turns_elapsed ?? 0).toBeGreaterThan(before);
    });
});
