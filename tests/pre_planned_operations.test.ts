import assert from 'node:assert/strict';
import { afterEach, describe, it, vi } from 'vitest';

import { deferUnauthorizedHistoricalOperationsForPlayer } from '../src/sim/combat/historical_operation_authorization.js';
import { isEliteAuthoredForHistoricalOperation } from '../src/sim/combat/historical_elite_reservations.js';
import {
    admitAuthoredPrePlannedReinforcements,
    getHeadQueuedPrePlannedBrigadeIds,
    getQueuedDatedPrestageBrigadeIds,
    injectPrePlannedOperations,
    injectQueuedOperation,
    prestageDeferredPrePlannedElites,
    _ALL_PRE_PLANNED,
} from '../src/sim/combat/pre_planned_operations.js';
import { warPhases } from '../src/sim/turn_phases/war_phases.js';
import { createInitialGameState } from '../src/scenario/scenario_runner.js';
import { getSectorOffensiveApproachOsids } from '../src/sim/combat/bot_brigade_ai_osid.js';
import { advanceSectorOffensives, updateSectorOffensiveResults } from '../src/sim/combat/sector_offensive.js';
import { getConvergingOperationBrigades, getOperationBrigadesAtCurrentObjective } from '../src/sim/combat/corps_operation_helpers.js';
import { hasMinimumAssembledParticipants } from '../src/sim/combat/sector_offensive_launch_helpers.js';
import { collectOpInjectionWarnings } from '../src/sim/combat/operation_validation.js';
import type { OpInjectionWarning } from '../src/sim/combat/operation_validation.js';
import type {
    CorpsCommandState,
    CorpsFrontSector,
    CorpsOperation,
    FactionId,
    FormationId,
    FormationState,
    GameState,
} from '../src/state/game_state.js';
import { deserializeState, serializeState } from '../src/state/serialize.js';
import { stableStringify } from '../src/utils/stable_json.js';
import { resetReasonCodeTopicCacheForTests } from '../src/sim/combat/reason_code_debug.js';

async function applyAutonomyTransition(state: GameState): Promise<void> {
    const step = warPhases.find((phase) => phase.name === 'apply-autonomy-transition');
    assert.ok(step);
    await step.run({ state, input: {}, report: {} } as any);
}

function makeMinimalState(): GameState {
    const formations: Record<string, FormationState> = {};
    const corpsCommand: Record<string, CorpsCommandState> = {};
    const corpsFrontSectors: Record<string, CorpsFrontSector> = {};

    for (const def of _ALL_PRE_PLANNED) {
        if (!corpsCommand[def.corps]) {
            corpsCommand[def.corps] = {
                command_span: 5,
                subordinate_count: 10,
                og_slots: 0,
                active_ogs: [],
                active_operations: [],
                corps_exhaustion: 0,
                stance: 'balanced',
            };
        }

        if (!corpsFrontSectors[`sector:${def.corps}:0`]) {
            corpsFrontSectors[`sector:${def.corps}:0`] = {
                sector_id: `sector:${def.corps}:0`,
                corps_id: def.corps,
                assigned_brigade_ids: [],
                reserve_brigade_ids: [],
                length_edges: 1,
                territory_osids: [],
            } as unknown as CorpsFrontSector;
        }

        for (const axisDef of def.axes) {
            for (const brigadeId of axisDef.brigades) {
                if (!formations[brigadeId]) {
                    formations[brigadeId] = {
                        id: brigadeId,
                        name: brigadeId,
                        faction: def.faction,
                        kind: brigadeId.startsWith('jna_') ? 'jna_phantom' : 'brigade',
                        status: 'active',
                        personnel: 1000,
                        corps_id: def.corps,
                        location_osid: axisDef.staging_osid ?? def.staging_osid,
                    } as FormationState;
                    corpsFrontSectors[`sector:${def.corps}:0`]!.assigned_brigade_ids.push(brigadeId);
                }
            }
        }
    }

    const politicalControllers: Record<string, string> = {};
    const enemyFaction: Record<string, string> = { RS: 'RBiH', RBiH: 'RS', HRHB: 'RBiH' };
    // An outside-queue plan's staging cell does not overwrite a cell an earlier plan already set,
    // so a late hold staged on an early plan's objective (calib2 oct1995 B: the Vranjevići Line
    // Hold on Operation Herzegovina's vranjevici_2) does not make that objective look owned at t0.
    const setStaging = (def: (typeof _ALL_PRE_PLANNED)[number], osid: string): void => {
        if (def.outside_authored_queue && politicalControllers[osid] !== undefined) return;
        politicalControllers[osid] = def.faction;
    };
    for (const def of _ALL_PRE_PLANNED) {
        setStaging(def, def.staging_osid);
        for (const axisDef of def.axes) {
            if (axisDef.staging_osid) setStaging(def, axisDef.staging_osid);
            for (const osid of axisDef.objectives) {
                // Same rule for a late outside-queue attack's objective (calib2 oct1995 part 6: the
                // Krivajevići Attack on Operation Kijevo's krivajevici).
                if (def.outside_authored_queue && politicalControllers[osid] !== undefined) continue;
                politicalControllers[osid] = enemyFaction[def.faction] ?? 'RBiH';
            }
        }
    }

    return {
        meta: {
            turn: 0,
            phase: 'war',
            scenario_start_date: { year: 1992, month: 4, day: 6 },
            seed: 'test',
        } as unknown as GameState['meta'],
        factions: [{ id: 'RS' as FactionId }, { id: 'RBiH' as FactionId }, { id: 'HRHB' as FactionId }] as GameState['factions'],
        military: {
            formations,
            corps_command: corpsCommand,
            corps_front_sectors: corpsFrontSectors,
        } as any,
        political: {
            political_controllers: politicalControllers,
        } as any,
    } as unknown as GameState;
}

async function makeSerializableQueuedCircleState(): Promise<GameState> {
    const state = await createInitialGameState('circle-duration-save-contract');
    const fixture = makeMinimalState();
    const circle = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Circle');
    assert.ok(circle);
    const circleBrigades = new Set(circle.axes.flatMap((axis) => axis.brigades));
    state.meta.turn = 18;
    state.military.formations = Object.fromEntries(
        Object.entries(fixture.military.formations ?? {})
            .filter(([brigadeId]) => circleBrigades.has(brigadeId)),
    );
    state.military.corps_command = {
        arbih_1st_corps: fixture.military.corps_command!.arbih_1st_corps!,
        arbih_2nd_corps: fixture.military.corps_command!.arbih_2nd_corps!,
    };
    Object.assign(
        state.political.political_controllers ??= {},
        fixture.political.political_controllers,
    );
    const command = state.military.corps_command!.arbih_1st_corps!;
    command.active_operations = [];
    command.queued_operations = ['Operation Circle'];
    return state;
}

/**
 * Build the real queued `Operation Donji Vakuf` in a minimal state with its authored
 * 16th Krajina Motorized Brigade absent (not yet at the assembly OSID), then advance
 * the operation into execution. Mirrors the measured n12 t28→t29 late-arrival window
 * (`rs_16th_krajina_motorized` reaches `op:sipovo:pribeljci_2` on the op's first
 * attack turn).
 */
function injectExecutingDonjiVakufMissing16th(state: GameState): {
    operation: CorpsOperation;
    sweepAxis: NonNullable<CorpsOperation['axes']>[number];
} {
    state.meta.turn = 28;
    delete state.military.formations!.rs_16th_krajina_motorized;
    const command = state.military.corps_command!.vrs_1st_krajina!;
    command.queued_operations = ['Operation Donji Vakuf'];

    assert.equal(injectQueuedOperation(state, 'vrs_1st_krajina'), true);
    const operation = command.active_operations
        .find((candidate) => candidate.name === 'Operation Donji Vakuf');
    assert.ok(operation);
    const sweepAxis = operation.axes!.find((axis) => axis.axis_id === 'donji_vakuf_sweep');
    assert.ok(sweepAxis);
    assert.equal(operation.participating_brigades.includes('rs_16th_krajina_motorized'), false);

    operation.phase = 'execution';
    state.meta.turn = 29;
    return { operation, sweepAxis };
}

function place16thAt(state: GameState, osid: string): void {
    state.military.formations!.rs_16th_krajina_motorized = {
        id: 'rs_16th_krajina_motorized',
        name: '16th Krajina Motorized Brigade',
        faction: 'RS',
        corps_id: 'vrs_1st_krajina',
        kind: 'brigade',
        status: 'active',
        personnel: 2200,
        cohesion: 50,
        morale: 50,
        location_osid: osid,
    } as FormationState;
}

describe('pre-planned operations', () => {
    it('assigns the former Foča start-override cells to Operation Foca combat', () => {
        const operation = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Foca');
        assert.ok(operation);
        assert.equal(operation.prestage_from, 0);
        const valleyAxis = operation.axes.find((candidate) => candidate.axis_id === 'foca_valley');
        assert.ok(valleyAxis);
        assert.equal(valleyAxis.staging_osid, 'op:foca:foca_3');
        assert.deepEqual(valleyAxis.brigades, ['rs_foa_brigade']);
        assert.deepEqual(valleyAxis.objectives, [
            'op:foca:patkovina',
            'op:foca:prevrac',
            'op:foca:ustikolina',
            'op:gorazde:kolovarice',
        ]);

        const southernAxis = operation.axes.find((candidate) => candidate.axis_id === 'foca_south');
        assert.ok(southernAxis);
        assert.equal(southernAxis.staging_osid, 'op:gacko:izgori');
        assert.deepEqual(southernAxis.brigades, ['rs_bilea_brigade']);
        assert.deepEqual(southernAxis.objectives, [
            'op:foca:tjentiste_2',
            'op:foca:miljevina_2',
            'op:foca:izbisno',
            'op:foca:kosman',
        ]);

        const kalinovikAxis = operation.axes.find((candidate) => candidate.axis_id === 'kalinovik');
        assert.ok(kalinovikAxis);
        assert.equal(kalinovikAxis.staging_osid, 'op:kalinovik:kalinovik_2');
        assert.deepEqual(kalinovikAxis.brigades, [
            'rs_gacko_brigade',
            'rs_kalinovik_brigade',
            'jna_kalinovik_to_tg',
        ]);
        assert.deepEqual(kalinovikAxis.objectives, [
            'op:kalinovik:vlaholje',
            'op:kalinovik:golubici_2',
            'op:kalinovik:sela_2',
            'op:konjic:glavaticevo_2',
        ]);
    });

    it('authors Lukavac 93 as the Main Staff operation that severs the Trnovo–Goražde corridor', () => {
        const operation = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Lukavac 93');
        assert.ok(operation);
        assert.equal(operation.corps, 'vrs_sarajevo_romanija');
        assert.equal(operation.available_from, 69);
        assert.equal(operation.prestage_from, 62);
        assert.equal(operation.minimum_viable_participants, 3);
        assert.equal(operation.minimum_assembled_participants, 3);
        assert.equal(operation.execution_attack_power_mult, 3);
        assert.equal(operation.sync_operation_name, 'sync_lukavac_93');

        const town = operation.axes.find((axis) => axis.axis_id === 'trnovo_town');
        const corridor = operation.axes.find((axis) => axis.axis_id === 'trnovo_corridor');
        assert.ok(town);
        assert.ok(corridor);
        assert.ok(!town.brigades.includes('rs_1st_guards_motorized'));
        // calib-oct95af §398.2: the 2nd Romanija is not a sourced Lukavac force; it goes to the Drina Corps.
        assert.deepEqual(town.brigades, ['rs_1st_romanija_infantry']);
        assert.ok(corridor.brigades.includes('rs_1st_sarajevo_mechanized'));
        assert.ok(corridor.brigades.includes('rs_2nd_sarajevo_light_infantry'));
        assert.ok(corridor.brigades.includes('rs_65th_protection_motorized_regiment'));
        assert.deepEqual(town.objectives, ['op:trnovo:trnovo']);
        assert.deepEqual(corridor.objectives, [
            'op:trnovo:kijevo_2',
            'op:trnovo:delijas',
            'op:foca:mazlina',
            'op:foca:donje_zesce',
            'op:pale:podgrab',
        ]);
    });

    it('registers the southern Lukavac command only when its assembly window opens', () => {
        const state = makeMinimalState();
        const operation = _ALL_PRE_PLANNED.find((def) => def.name === 'Lukavac 93 — TG Kalinovik');
        assert.ok(operation);
        assert.equal(operation.corps, 'vrs_herzegovina');
        assert.equal(operation.enqueue_from, 58);
        assert.equal(operation.available_from, 69);
        assert.equal(operation.sync_operation_name, 'sync_lukavac_93');
        assert.deepEqual(operation.axes[0]?.brigades, [
            'rs_1st_guards_motorized',
            'rs_bilea_brigade',
            'rs_kalinovik_brigade',
            'rs_gacko_brigade',
            'rs_foa_brigade',
        ]);

        injectPrePlannedOperations(state);
        const command = state.military.corps_command!.vrs_herzegovina!;
        assert.deepEqual(command.queued_operations, ['Operation Foca']);
        state.meta.turn = 57;
        prestageDeferredPrePlannedElites(state);
        assert.deepEqual(command.queued_operations, ['Operation Foca']);
        state.meta.turn = 58;
        prestageDeferredPrePlannedElites(state);
        assert.deepEqual(command.queued_operations, ['Operation Foca', operation.name]);
        prestageDeferredPrePlannedElites(state);
        assert.deepEqual(command.queued_operations, ['Operation Foca', operation.name]);
    });

    it('keeps the northern Drina home brigades off the 1994 Foča side (§79: BB2 p0478-0480 gives it to the Herzegovina Corps)', () => {
        const operation = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Zvezda 94');
        assert.ok(operation);
        assert.equal(operation.prestage_from, 79);
        assert.equal(operation.available_from, 93);
        assert.equal(operation.axes.find((axis) => axis.axis_id === 'foca_southern_flank'), undefined);
        const roster = operation.axes.flatMap((axis) => axis.brigades);
        for (const homeBrigade of ['rs_1st_birac', 'rs_1st_zvornik', 'rs_1st_milii']) {
            assert.ok(!roster.includes(homeBrigade), homeBrigade);
        }
        assert.ok(!operation.axes.some((axis) => axis.staging_osid === 'op:foca:izbisno'));
        const northern = operation.axes.find((axis) => axis.axis_id === 'gorazde_encirclement');
        assert.ok(northern);
        assert.ok(northern.brigades.includes('rs_1st_guards_motorized'));
    });

    it('concentrates the Main Staff Guards for the May 1993 Prača assault', () => {
        const operation = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Pracha River');
        assert.ok(operation);
        assert.equal(operation.prestage_from, 56);
        const pressure = operation.axes.find((axis) => axis.axis_id === 'sopotnica_pressure');
        assert.ok(pressure);
        assert.ok(pressure.brigades.includes('rs_1st_guards_motorized'));
        assert.equal(isEliteAuthoredForHistoricalOperation('rs_1st_guards_motorized', operation.name), true);
    });

    it('can march an existing Main Staff loan into the next operation of the same corps', () => {
        const state = makeMinimalState();
        const guard = state.military.formations.rs_1st_guards_motorized!;
        guard.corps_id = 'vrs_main_staff';
        guard.location_osid = 'op:srebrenica:ljeskovik_2';
        guard.elite_loan_state = {
            on_loan: true,
            loaned_to_corps: 'vrs_drina',
            loan_start_turn: 40,
            last_recall_turn: null,
        } as FormationState['elite_loan_state'];
        state.meta.turn = 57;
        prestageDeferredPrePlannedElites(state);
        assert.deepEqual(state.military.brigade_movement_orders?.rs_1st_guards_motorized, {
            destination_sids: ['op:rogatica:varosiste_2'],
            stance: 'column',
            owner: 'authored_preplanned',
        });

        state.military.brigade_movement_orders = {};
        guard.elite_loan_state!.loaned_to_corps = 'vrs_herzegovina';
        prestageDeferredPrePlannedElites(state);
        assert.equal(state.military.brigade_movement_orders.rs_1st_guards_motorized, undefined);
    });

    it('does not requeue or restage a southern plan removed because its objectives are held', () => {
        const state = makeMinimalState();
        const command = state.military.corps_command!.vrs_herzegovina!;
        const name = 'Lukavac 93 — TG Kalinovik';
        state.meta.turn = 69;
        command.queued_operations = [name];
        state.political.political_controllers!['op:trnovo:trnovo'] = 'RS';
        state.political.political_controllers!['op:trnovo:tosici'] = 'RS';
        assert.equal(injectQueuedOperation(state, 'vrs_herzegovina'), false);
        assert.equal(command.queued_operations, undefined);

        state.meta.turn = 70;
        state.military.brigade_movement_orders = {};
        prestageDeferredPrePlannedElites(state);
        assert.equal(command.queued_operations, undefined);
        assert.deepEqual(state.military.brigade_movement_orders.rs_foa_brigade?.destination_sids,
            ['op:foca:foca_3']);
    });

    it('does not requeue a southern plan declined by the player', () => {
        const state = makeMinimalState();
        const command = state.military.corps_command!.vrs_herzegovina!;
        const name = 'Lukavac 93 — TG Kalinovik';
        state.meta.turn = 69;
        state.meta.player_faction = 'RS';
        command.queued_operations = [name];
        state.meta.pending_proposal_reviews = [{
            id: 'declined_southern_lukavac',
            turn: 69,
            faction: 'RS',
            domain: 'ops',
            description: 'Declined southern Lukavac plan',
            proposed_action: `HISTORICAL_OP:preplanned:vrs_herzegovina:${name}`,
            current_value: 'awaiting_authorization',
            proposed_value: 'authorize',
            accepted: false,
            resolved_turn: 69,
        } as never];
        assert.equal(injectQueuedOperation(state, 'vrs_herzegovina'), false);
        assert.equal(command.queued_operations, undefined);

        state.meta.turn = 70;
        prestageDeferredPrePlannedElites(state);
        assert.equal(command.queued_operations, undefined);
    });

    it('registers a missing southern queue entry after loading a turn-59 save', () => {
        const state = makeMinimalState();
        const command = state.military.corps_command!.vrs_herzegovina!;
        state.meta.turn = 59;
        assert.equal(command.queued_operations, undefined);
        prestageDeferredPrePlannedElites(state);
        assert.deepEqual(command.queued_operations, ['Lukavac 93 — TG Kalinovik']);
    });

    it('pre-stages a generated Romanija brigade through its authored OOB identity', () => {
        const state = makeMinimalState();
        state.meta.turn = 62;
        state.meta.player_faction = 'RBiH';
        delete state.military.formations.rs_1st_romanija_infantry;
        state.military.formations.F_RS_0099 = {
            id: 'F_RS_0099',
            name: '1st Romanija Infantry Brigade',
            faction: 'RS',
            kind: 'brigade',
            status: 'active',
            personnel: 1200,
            corps_id: 'vrs_sarajevo_romanija',
            location_osid: 'op:pale:hotocina',
            tags: ['oob:rs_1st_romanija_infantry'],
        } as FormationState;
        // The minimal state paints Dragoradi RBiH (Operation Prsten's objective). RS holds the
        // hold's staging cell by t62, as the prestage requires (PRESTAGE-STAGING-ENEMY-HELD, §684).
        state.political.political_controllers!['op:ilijas:dragoradi'] = 'RS';
        prestageDeferredPrePlannedElites(state);
        // calib-oct95af §398.2: the 2nd Romanija left the Lukavac roster, so the alias case uses
        // the 1st Romanija; its first authored pre-stage at t62 is the Ilijaš Dragoradi hold.
        assert.deepEqual(state.military.brigade_movement_orders?.F_RS_0099, {
            destination_sids: ['op:ilijas:dragoradi'],
            stance: 'column',
            owner: 'authored_preplanned',
        });
    });

    it('lets an authored concentration reclaim bot-discretionary transit before injection', () => {
        const state = makeMinimalState();
        state.meta.turn = 0;
        const brigadeId = 'rs_bilea_brigade';
        state.military.formations[brigadeId]!.location_osid = 'op:bileca:bileca_2';
        state.military.brigade_movement_state = {
            [brigadeId]: {
                status: 'in_transit',
                stance: 'column',
                destination_sids: ['op:ljubinje:bancici'],
                turns_remaining: 3,
                owner: 'bot_discretionary',
            },
        };
        state.military.brigade_movement_orders = {
            [brigadeId]: {
                stance: 'column',
                destination_sids: ['op:ljubinje:bancici'],
                owner: 'bot_discretionary',
            },
        };

        prestageDeferredPrePlannedElites(state);

        assert.equal(state.military.brigade_movement_state[brigadeId], undefined);
        assert.deepEqual(state.military.brigade_movement_orders[brigadeId], {
            destination_sids: ['op:gacko:izgori'],
            stance: 'column',
            owner: 'authored_preplanned',
        }, 'a dated authored concentration must outrank discretionary sector routing');

        const concentrationTransit = {
            status: 'in_transit' as const,
            stance: 'column' as const,
            destination_sids: ['op:gacko:izgori'],
            turns_remaining: 2,
            owner: 'authored_preplanned' as const,
        };
        state.military.brigade_movement_state[brigadeId] = structuredClone(concentrationTransit);
        prestageDeferredPrePlannedElites(state);
        assert.deepEqual(
            state.military.brigade_movement_state[brigadeId],
            concentrationTransit,
            'an in-progress march to the authored staging area must not restart',
        );

        state.military.corps_command!.vrs_herzegovina!.active_operations = [{
            name: 'Operation Foca',
            type: 'sector_attack',
            phase: 'planning',
            started_turn: 1,
            phase_started_turn: 1,
            participating_brigades: [brigadeId],
            objectives: ['op:foca:tjentiste_2'],
            is_pre_planned: true,
        }];
        state.meta.turn = 1;
        state.military.formations[brigadeId]!.location_osid = 'op:gacko:izgori';
        delete state.military.brigade_movement_state[brigadeId];
        state.military.brigade_movement_orders[brigadeId] = {
            stance: 'column',
            destination_sids: ['op:ljubinje:bancici'],
            owner: 'bot_discretionary',
        };

        prestageDeferredPrePlannedElites(state);

        assert.equal(
            state.military.brigade_movement_orders[brigadeId],
            undefined,
            'planning must hold an assembled formation at authored staging',
        );

        state.military.formations[brigadeId]!.location_osid = 'op:bileca:bileca_2';
        prestageDeferredPrePlannedElites(state);
        assert.deepEqual(
            state.military.brigade_movement_orders[brigadeId],
            { destination_sids: ['op:gacko:izgori'], stance: 'column', owner: 'authored_preplanned' },
            'a launched planning phase must own its march over discretionary bot routing',
        );

        state.military.corps_command!.vrs_herzegovina!.active_operations[0]!.phase = 'execution';
        delete state.military.brigade_movement_orders[brigadeId];

        prestageDeferredPrePlannedElites(state);

        assert.equal(
            state.military.brigade_movement_orders[brigadeId],
            undefined,
            'the executing operation owns movement after the concentration phase',
        );
    });

    it('reclaims a historical elite return march before its next operation opens', () => {
        const state = makeMinimalState();
        const brigadeId = 'rs_1st_guards_motorized';
        state.meta.turn = 84;
        state.military.corps_command!.vrs_drina!.active_operations = [];
        state.operation_history = [
            { corps_id: 'vrs_drina', operation_name: 'Operation Cerska-Kamenica', ended_turn: 53, outcome: 'success' } as any,
            { corps_id: 'vrs_sarajevo_romanija', operation_name: 'Operation Lukavac 93', ended_turn: 79, outcome: 'partial' } as any,
            { corps_id: 'vrs_herzegovina', operation_name: 'Lukavac 93 — TG Kalinovik', ended_turn: 79, outcome: 'partial' } as any,
        ];
        const formation = state.military.formations[brigadeId]!;
        formation.corps_id = 'vrs_main_staff';
        formation.location_osid = 'op:vlasenica:sebiocina';
        formation.elite_loan_state = {
            on_loan: false,
            loaned_to_corps: null,
            loan_start_turn: null,
            last_recall_turn: 74,
            loan_start_personnel: formation.personnel ?? null,
            permanently_degraded: false,
            current_episode_id: 1,
        };
        state.military.brigade_movement_state = { [brigadeId]: {
            status: 'in_transit',
            stance: 'column',
            destination_sids: ['op:vlasenica:bacici'],
            turns_remaining: 1,
        } };
        state.military.brigade_movement_orders = { [brigadeId]: {
            stance: 'column',
            destination_sids: ['op:vlasenica:bacici'],
        } };

        prestageDeferredPrePlannedElites(state);

        assert.equal(state.military.brigade_movement_state[brigadeId], undefined);
        assert.deepEqual(state.military.brigade_movement_orders[brigadeId], {
            destination_sids: ['op:gorazde:sopotnica'],
            stance: 'column',
            owner: 'authored_preplanned',
        });
    });

    it('defines staggered local ARBiH operations for Visoko-Breza and Maglaj', () => {
        const visoko = _ALL_PRE_PLANNED.find((def) => def.name === 'Visoko–Breza Line Clearing');
        assert.ok(visoko);
        assert.equal(visoko.corps, 'arbih_1st_corps');
        assert.equal(visoko.faction, 'RBiH');
        assert.equal(visoko.available_from, 8);
        assert.equal(visoko.staging_osid, 'op:visoko:visoko_2');
        assert.equal(visoko.min_attack_outcome, 'victory');
        assert.equal(visoko.planning_duration, 8);
        // Calibration assumption 2026-11-05: Vareš 147th/185th join and march from turn 4.
        assert.equal(visoko.prestage_from, 4);
        assert.deepEqual(visoko.axes, [
            {
                axis_id: 'visoko_breza_perimeter',
                name: 'Visoko–Breza Perimeter',
                brigades: [
                    'arbih_165th_mountain',
                    'arbih_146th_light',
                    'arbih_164th_mountain',
                    'arbih_guards_brigade',
                    'arbih_147th_light',
                    'arbih_185th_light',
                ],
                objectives: ['op:visoko:gornja_vratnica_2'],
                staging_osid: 'op:visoko:visoko_2',
            },
        ]);

        const maglaj = _ALL_PRE_PLANNED.find((def) => def.name === 'Maglaj Local Counterattack');
        assert.ok(maglaj);
        assert.equal(maglaj.corps, 'arbih_3rd_corps');
        assert.equal(maglaj.faction, 'RBiH');
        assert.equal(maglaj.available_from, 14);
        assert.equal(maglaj.staging_osid, 'op:maglaj:maglaj_2');
        assert.equal(maglaj.min_attack_outcome, 'victory');
        assert.equal(maglaj.planning_duration, 8);
        assert.deepEqual(maglaj.axes, [
            {
                axis_id: 'maglaj_ozren_perimeter',
                name: 'Maglaj–Ozren Perimeter',
                brigades: [
                    'arbih_327th_vitezka_mountain',
                    'arbih_372nd_vitezka_mountain',
                    'arbih_328th_mountain',
                ],
                objectives: ['op:maglaj:jablanica'],
                staging_osid: 'op:maglaj:maglaj_2',
            },
        ]);
    });

    it('defines the five ARBiH combat operations for the 1993 HVO war', () => {
        const centralBosnia = _ALL_PRE_PLANNED.find((def) => def.name === 'Central Bosnia Counteroffensive');
        assert.ok(centralBosnia);
        assert.equal(centralBosnia.corps, 'arbih_3rd_corps');
        assert.equal(centralBosnia.faction, 'RBiH');
        assert.equal(centralBosnia.available_from, 60);
        assert.equal(centralBosnia.planning_duration, 12);
        assert.deepEqual(centralBosnia.axes.flatMap((axis) => axis.objectives), [
            'op:fojnica:bakovici_2',
            'op:kakanj:slapnica_2',
            'op:kakanj:poljani_2',
            'op:kakanj:bukovlje_2',
            'op:kakanj:seoce_2',
            'op:gornji_vakuf:zdrimci',
            'op:novi_travnik:rat_2',
            'op:novi_travnik:ruda_2',
            'op:zavidovici:cardak_2',
        ]);

        const slapnicaPoljani = centralBosnia.axes.find((axis) => axis.axis_id === 'kakanj_slapnica_poljani');
        const bukovljeSeoce = centralBosnia.axes.find((axis) => axis.axis_id === 'kakanj_bukovlje_seoce');
        assert.ok(slapnicaPoljani);
        assert.ok(bukovljeSeoce);
        assert.deepEqual(slapnicaPoljani.brigades, [
            'arbih_303rd_vitezka_mountain',
            'arbih_319th_liberation',
        ]);
        assert.deepEqual(slapnicaPoljani.objectives, [
            'op:kakanj:slapnica_2',
            'op:kakanj:poljani_2',
        ]);
        assert.deepEqual(bukovljeSeoce.brigades, ['arbih_329th_mountain']);
        assert.deepEqual(bukovljeSeoce.objectives, [
            'op:kakanj:bukovlje_2',
            'op:kakanj:seoce_2',
        ]);

        const zavidovici = centralBosnia.axes.find((axis) => axis.axis_id === 'zavidovici_position');
        assert.ok(zavidovici);
        assert.equal(zavidovici.staging_osid, 'op:zavidovici:hajderovici_2');
        assert.deepEqual(zavidovici.brigades, ['arbih_7th_vitezka_muslim_liberation']);

        const bugojno = _ALL_PRE_PLANNED.find((def) => def.name === 'Battle of Bugojno');
        assert.ok(bugojno);
        assert.equal(bugojno.corps, 'arbih_3rd_corps');
        assert.equal(bugojno.available_from, 66);
        assert.deepEqual(bugojno.axes.flatMap((axis) => axis.objectives), [
            'op:bugojno:vucipolje_3',
            'op:bugojno:udurlije',
            'op:gornji_vakuf:pajic_polje_2',
            'op:bugojno:medini',
        ]);

        const vares = _ALL_PRE_PLANNED.find((def) => def.name === 'Vareš November Offensive');
        assert.ok(vares);
        assert.equal(vares.corps, 'arbih_3rd_corps');
        assert.equal(vares.faction, 'RBiH');
        assert.equal(vares.available_from, 81);
        assert.equal(vares.enqueue_from, 74);
        assert.equal(vares.prestage_from, 74);
        assert.equal(vares.planning_duration, 6);
        assert.deepEqual(vares.axes.flatMap((axis) => axis.objectives), [
            'op:vares:gornja_borovica_2',
            'op:vares:vares_2',
        ]);
        assert.equal(
            _ALL_PRE_PLANNED.indexOf(vares) > _ALL_PRE_PLANNED.indexOf(bugojno),
            true,
        );

        const neretva = _ALL_PRE_PLANNED.find((def) => def.name === "Operation Neretva '93");
        assert.ok(neretva);
        assert.equal(neretva.corps, 'arbih_4th_corps');
        assert.equal(neretva.available_from, 70);
        assert.deepEqual(neretva.axes.flatMap((axis) => axis.objectives), [
            'op:konjic:turija',
            'op:konjic:buturovic_polje_2',
            'op:jablanica:doljani_2',
        ]);
        assert.equal(neretva.army_hq_op_id, 'ahq:RBiH:1993:neretva_93');
    });

    it('authors the local Jablanica-Doljani attack ahead of Neretva with no artificial advantage', () => {
        const local = _ALL_PRE_PLANNED.find((def) => def.name === 'Jablanica–Doljani Local Attack');
        assert.ok(local);
        const neretva = _ALL_PRE_PLANNED.find((def) => def.name === "Operation Neretva '93");
        assert.ok(neretva);

        assert.equal(local.corps, 'arbih_4th_corps');
        assert.equal(local.faction, 'RBiH');
        assert.equal(local.available_from, 66);
        assert.equal(local.planning_duration, 3);
        assert.equal(local.staging_osid, 'op:jablanica:jablanica_2');
        assert.equal(local.minimum_viable_participants, 1);
        assert.equal(local.minimum_assembled_participants, 1);
        assert.equal(local.min_attack_outcome, 'repulsed');
        // An unnamed local action: no Army-HQ identity, no authored attack
        // multiplier, no timed ownership change, no guaranteed result.
        assert.equal(local.army_hq_op_id, undefined);
        assert.equal(local.execution_attack_power_mult, undefined);
        assert.equal(local.enqueue_from, undefined);
        // Calibration assumption (apr1994 711): the 444th returns home to Jablanica
        // from t58 so the queue head can build at t66 instead of blocking Neretva '93.
        assert.equal(local.prestage_from, 58);
        assert.equal(local.axes.length, 1);
        assert.deepEqual(local.axes[0]?.brigades, ['arbih_444th_mountain']);
        assert.deepEqual(local.axes[0]?.objectives, ['op:jablanica:doljani_2']);
        assert.equal(local.axes[0]?.staging_osid, 'op:jablanica:jablanica_2');
        assert.equal(local.axes[0]?.minimum_staged_brigades, undefined);
        assert.equal(local.axes[0]?.minimum_forward_brigades, undefined);
        // Slot-0 queue order at scenario load follows catalog order, so the t66
        // launch only reaches the t69 Doljani window ahead of the t70 Neretva plan.
        assert.equal(
            _ALL_PRE_PLANNED.indexOf(local) < _ALL_PRE_PLANNED.indexOf(neretva),
            true,
        );
    });

    it('keeps the January 1993 RBiH Višegrad bridgehead outside Operation Višegrad', () => {
        const operation = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Visegrad');
        assert.ok(operation);
        const objectives = operation.axes.flatMap((axis) => axis.objectives);
        assert.equal(objectives.includes('op:visegrad:medjedja_2'), false);
        assert.equal(objectives.includes('op:visegrad:drinsko'), false);
    });

    it('uses a unique live OOB alias for an authored pre-planned participant', () => {
        const state = makeMinimalState();
        const authoredId = 'rs_1st_semberija_light_infantry';
        const authored = state.military.formations![authoredId]!;
        delete state.military.formations![authoredId];
        state.military.formations!.F_RS_0001 = {
            ...authored,
            id: 'F_RS_0001',
            tags: [...(authored.tags ?? []), `oob:${authoredId}`],
        };

        injectPrePlannedOperations(state);

        const operation = state.military.corps_command!.vrs_east_bosnian!.active_operations[0]!;
        assert.ok(operation.participating_brigades.includes('F_RS_0001'));
        assert.equal(
            (state.military.op_injection_warnings ?? []).some((warning) =>
                warning.op_name === 'Operation Koridor'
                && warning.check === 'brigade_missing'
                && warning.detail.includes(authoredId)),
            false,
        );
    });

    it('does not admit a permanently degraded main-staff elite to a pre-planned operation', () => {
        const state = makeMinimalState();
        const brigade = state.military.formations!.rs_1st_semberija_light_infantry!;
        brigade.corps_id = 'vrs_main_staff';
        brigade.elite_loan_state = {
            on_loan: false,
            loaned_to_corps: null,
            loan_start_turn: null,
            last_recall_turn: null,
            loan_start_personnel: null,
            permanently_degraded: true,
            current_episode_id: null,
        };

        injectPrePlannedOperations(state);

        const operation = state.military.corps_command!.vrs_east_bosnian!.active_operations[0]!;
        assert.ok(!operation.participating_brigades.includes(brigade.id));
        assert.equal(brigade.elite_loan_state.on_loan, false);
    });

    it('does not admit a cooldown-bound main-staff elite to a pre-planned operation', () => {
        const state = makeMinimalState();
        const brigade = state.military.formations!.rs_1st_semberija_light_infantry!;
        brigade.corps_id = 'vrs_main_staff';
        brigade.elite_loan_state = {
            on_loan: false,
            loaned_to_corps: null,
            loan_start_turn: null,
            last_recall_turn: -1,
            loan_start_personnel: null,
            permanently_degraded: false,
            current_episode_id: null,
        };

        injectPrePlannedOperations(state);

        const operation = state.military.corps_command!.vrs_east_bosnian!.active_operations[0]!;
        assert.ok(!operation.participating_brigades.includes(brigade.id));
        assert.equal(brigade.elite_loan_state.on_loan, false);
    });

    it('does not admit a main-staff elite already loaned to another corps', () => {
        const state = makeMinimalState();
        const brigade = state.military.formations!.rs_1st_semberija_light_infantry!;
        brigade.corps_id = 'vrs_main_staff';
        brigade.elite_loan_state = {
            on_loan: true,
            loaned_to_corps: 'vrs_drina',
            loan_start_turn: -2,
            last_recall_turn: null,
            loan_start_personnel: 1000,
            permanently_degraded: false,
            current_episode_id: null,
        };

        injectPrePlannedOperations(state);

        const operation = state.military.corps_command!.vrs_east_bosnian!.active_operations[0]!;
        assert.ok(!operation.participating_brigades.includes(brigade.id));
        assert.equal(brigade.elite_loan_state.loaned_to_corps, 'vrs_drina');
    });

    it('does not double-roster a main-staff elite already loaned to the host corps', () => {
        const state = makeMinimalState();
        const brigade = state.military.formations!.rs_1st_semberija_light_infantry!;
        brigade.corps_id = 'vrs_main_staff';
        brigade.elite_loan_state = {
            on_loan: true,
            loaned_to_corps: 'vrs_east_bosnian',
            loan_start_turn: -2,
            last_recall_turn: null,
            loan_start_personnel: 1000,
            permanently_degraded: false,
            current_episode_id: null,
        };

        injectPrePlannedOperations(state);

        const operation = state.military.corps_command!.vrs_east_bosnian!.active_operations[0]!;
        assert.ok(!operation.participating_brigades.includes(brigade.id));
        assert.equal(brigade.elite_loan_state.loaned_to_corps, 'vrs_east_bosnian');
        assert.equal(brigade.elite_loan_state.loan_start_turn, -2);
    });

    it('defines the current pre-planned operation catalog', () => {
        // calib2 p2b (a0b79aeec) added the Bukvik Operation (Model): 34 -> 35.
        // calib2 p2b/p4 (be00ff913) added the Breza Line Hold (Model): 35 -> 36.
        // calib2 apr1994 (c332d6bac) added the Preočica Counterattack (Model): 36 -> 37.
        // calib2 apr1994 (6009cae10) added the Brka Attack (Model) and Gojčin Line Hold (Model): 37 -> 39.
        // calib2 apr1994 (432367e03) added the Konjic Line Hold (Model) and Osječani Counterattack (Model): 39 -> 41.
        // calib2 apr1994 Ilidža step added the Ilidža Line Hold (Model) and Kalesija Line Hold (Model),
        // both outside the authored queue: 41 -> 43.
        // calib2 apr1995 (P40) added the Ozren, Ripac, Brekovica Line Holds (outside the authored queue),
        // the Bučovača, Toljenak, Kružanj, Brčko Town, Srednje, Paklarevo and Komar Attacks, the Brka and
        // Podgora Counterattacks and the Gradačac Reserve Hold (Model): 43 -> 56.
        // calib2 apr1995-c/d/e (§270.4, §271, §272) added the Donji Vakuf, Kula, Breza 1993, Lopare and
        // Šekovići Line Holds, the Bijela Raid 1994, Bijela Attack and Toljenak Raid (Model): 56 -> 64.
        // calib2 oct1995 item 2 added the Ilidža Line Hold 1995 and Nevesinje Line Hold (Model),
        // both outside the authored queue: 64 -> 66. Item 3 added the Brka Attack 1995 (Model),
        // outside the authored queue: 66 -> 67. Ruling §290.1 dropped the Ilidža Line Hold 1995: 67 -> 66.
        // calib2 oct1995 B (§291) added the Kalinovik Sela and Vranjevići Line Holds (Model), both
        // outside the authored queue: 66 -> 68.
        // calib2 oct1995 part 6 (§230) added the Krivajevići and Maglaj Jablanica Attacks (Model), both
        // outside the authored queue: 68 -> 70.
        // calib-oct95j G1R (§339) added the Olovo Gurdići Hold (Model), outside the authored queue: 70 -> 71.
        // calib-oct95s P+K1+GA+J (§360) added the Krupa Line Hold, the Gojčin–Šeher Hold 1993 and the
        // Jablanica Line Hold (Model), all outside the authored queue: 71 -> 74.
        // calib-oct95t I1+B1 (§362) added the Ilijaš Line Hold 1993 (Model), outside the authored
        // queue: 74 -> 75.
        // calib-oct95am H1 (§425.5 A) added the Binježevo Line Hold 1992 (Model), outside the authored
        // queue: 75 -> 76.
        // calib-oct95ao L (§428.2) added the Lukavica Barracks Hold (Model), outside the authored
        // queue: 76 -> 77.
        // calib-oct95at L1 (§442) added the Lukavica Line Hold 1993 (Model), outside the queue: 77 -> 78.
        // calib-oct95at E2′ (§444) added the Bijela Line Hold 1993 (Model), outside the queue: 78 -> 79
        // (combined L1+E2′, calib-oct95au §446.3).
        // calib-oct95au G1 (§446.3) added the Gluha Bukovica Hold 1993 (Model), outside the queue: 79 -> 80.
        // calib-oct95au M1′ (§447) added the Matuzići Line Hold 1993 (Model), outside the queue: 80 -> 81.
        // calib-oct95az KR′ (§458, §453) added the Kružanj Support (Model), outside the queue: 81 -> 82.
        // calib-oct95az R (§458, §453) added the Rudnik Line Hold 1994 (Model), outside the queue: 82 -> 83.
        // calib-oct95az K′ (§462, §453) added the Glavatičevo Attack (Model), outside the queue: 83 -> 84.
        // calib-oct95ba GH (§463, §453) added the Kalesija Line Hold 1995 (Model), outside the queue: 84 -> 85.
        // engine audit 17c (§628) line-debt pin: parts 62-74 added 13 holds/raids, all outside
        // the authored queue (names in the deepEqual below; commits in the pin commit message).
        // The list already held 86 names (Neretva '93) while this count said 85: 86 + 13 -> 99.
        // engine audit 17c §633 C1b: the Cincar Guards Assembly 1994 (Model) prestage, outside the queue: 99 -> 100.
        // a10 A95 re-close (§636): Briješnica Krnjin Hold 1994 and Lopare Line Hold 1994 (Model), outside the queue: 100 -> 102.
        // a10 A95 re-close (§638) R2: Donja Trnova Line Hold 1994 (Model), outside the queue: 102 -> 103.
        // a10 late guards (§644): Vozuća Attack (Model), outside the queue: 103 -> 104.
        // o95-levers-1n A95 re-close: Jemanlići Line Hold 1994 (Model), outside the queue: 104 -> 105.
        // lane 1v S1 (§686): Skakava Donja Hold 1995 (Model), outside the queue: 105 -> 106.
        // lanes 1x-1z (§688, §693): Bijela Raid 1994 B (Model) (X2), Gojčin Romanija Hold 1995 (Model)
        // (E2) and Vlašić Line Hold 1994 (Model) (M1), all outside the queue: 106 -> 109.
        assert.equal(_ALL_PRE_PLANNED.length, 109);
        assert.deepEqual(
            _ALL_PRE_PLANNED.map((def) => def.name),
            [
                'Operation Koridor',
                // Second vrs_east_bosnian op. It runs ONLY because the corps has a
                // queued_operations entry: for a headless calibration run
                // injectPrePlannedOperations executes once, at scenario load, so a corps'
                // second op is otherwise skipped by the injectedCorps guard and never
                // reconsidered -- silently, with no validation warning.
                'Operation Majevica',
                'Operation Drina',
                'Operation Podrinje Sweep',
                'Operation Pracha River',
                'Operation Zvezda 94',
                'Operation Visegrad',
                'Operation Prsten',
                'Operation Kijevo',
                'Operation Lukavac 93',
                'Operation Herzegovina',
                'Operation Foca',
                'Lukavac 93 — TG Kalinovik',
                'Bosanska Krupa Takeover',
                'Operation Prijedor',
                'Operation Corridor',
                'Operation Jajce',
                'Operation Donji Vakuf',
                'Operation Bosanski Novi',
                'Brcko Corridor Counterpressure (Model)',
                'Brka Attack (Model)',
                'Brka Attack 1995 (Model)',
                'Krupa Line Hold (Model)',
                'Gojčin–Šeher Hold 1993 (Model)',
                'Lukavica Line Hold 1993 (Model)',
                'Rudnik Line Hold 1994 (Model)',
                'Gluha Bukovica Hold 1993 (Model)',
                'Gluha Bukovica Second Hold 1993 (Model)',
                'Vlašić Line Hold 1994 (Model)',
                'Kreševo Line Hold 1993 (Model)',
                'Kiseljak Line Hold 1993 (Model)',
                'Sutina Line Hold 1993 (Model)',
                'Lise Line Hold 1993 (Model)',
                'Kongora Line Hold 1993 (Model)',
                'Srednje Line Hold 1995 (Model)',
                'Seher Line Hold 1995 (Model)',
                'Matuzići Line Hold 1993 (Model)',
                'Jablanica Line Hold (Model)',
                'Škugrić Line Hold 1994 (Model)',
                'Ilidža Line Hold (Model)',
                'Ilijaš Line Hold 1993 (Model)',
                'Binježevo Line Hold 1992 (Model)',
                'Lukavica Barracks Hold (Model)',
                'Nevesinje Line Hold (Model)',
                'Kalinovik Sela Line Hold (Model)',
                'Vranjevići Line Hold (Model)',
                'Gojčin Line Hold (Model)',
                'Bijela Line Hold 1993 (Model)',
                'Konjic Line Hold (Model)',
                'Kalesija Line Hold (Model)',
                'Kalesija Line Hold 1995 (Model)',
                'Gojčin Stack Hold 1995 (Model)',
                'Gojčin Romanija Hold 1995 (Model)',
                'Lopare Line Hold (Model)',
                'Šekovići Line Hold (Model)',
                'Skakava Donja Hold 1995 (Model)',
                'Donji Vakuf Line Hold (Model)',
                'Jemanlići Line Hold 1994 (Model)',
                'Ozren Line Hold (Model)',
                'Briješnica Krnjin Hold 1993 (Model)',
                'Briješnica Ozren Hold 1994 (Model)',
                'Briješnica Krnjin Hold 1994 (Model)',
                'Lopare Line Hold 1994 (Model)',
                'Donja Trnova Line Hold 1994 (Model)',
                'Ripac Line Hold (Model)',
                'Operation Jackal',
                'Prozor–Rama Line Counterattack',
                'Bučovača Attack (Model)',
                'Osječani Counterattack (Model)',
                'Preočica Counterattack (Model)',
                'Brekovica Line Hold (Model)',
                'Toljenak Attack (Model)',
                'Toljenak Raid (Model)',
                'Krivajevići Attack (Model)',
                'Maglaj Jablanica Attack (Model)',
                'Vozuća Attack (Model)',
                'Kružanj Attack (Model)',
                'Gradačac Reserve Hold (Model)',
                'Brka Counterattack (Model)',
                'Bijela Raid 1994 (Model)',
                'Bijela Raid 1994 B (Model)',
                'Bijela Attack (Model)',
                'Glavatičevo Attack (Model)',
                'Kružanj Support (Model)',
                'Glavatičevo Raid 1994 (Model)',
                'Mostar Istok Hold 1994 (Model)',
                'Cincar Guards Assembly 1994 (Model)',
                'Brčko Town Attack (Model)',
                'Srednje Attack (Model)',
                'Podgora Counterattack (Model)',
                'Paklarevo Attack (Model)',
                'Komar Attack (Model)',
                'Visoko–Breza Line Clearing',
                'Trnovo Eastern Counterattack (Model)',
                'Operation Circle',
                'Breza Line Hold (Model)',
                'Breza Line Hold 1993 (Model)',
                'Olovo Gurdići Hold (Model)',
                'Gorazde Local Counterattack (Model)',
                'Bukvik Operation (Model)',
                'Srebrenica–Cerska Link-Up',
                'Maglaj Local Counterattack',
                'Central Bosnia Counteroffensive',
                'Battle of Bugojno',
                'Kula Line Hold (Model)',
                'Vareš November Offensive',
                // Catalog order is the 4th Corps' slot-0 queue order at scenario
                // load, so the local Jablanica-Doljani plan must precede Neretva.
                'Jablanica–Doljani Local Attack',
                "Operation Neretva '93",
                'Operation Uragan 95',
            ],
        );

        const zvezda = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Zvezda 94')!;
        const roster = zvezda.axes.flatMap((axis) => axis.brigades);
        assert.equal(zvezda.available_from, 93);
        assert.equal(zvezda.prestage_from, 79);
        assert.equal(zvezda.execution_attack_power_mult, 3);
        assert.equal(zvezda.minimum_viable_participants, 2);
        // calib2 apr1994 (6009cae10): assembled minimum 3 -> 2, planning 10 -> 5.
        assert.equal(zvezda.minimum_assembled_participants, 2);
        assert.equal(zvezda.planning_duration, 5);
        assert.ok(roster.includes('rs_1st_guards_motorized'));
        assert.ok(roster.includes('rs_65th_protection_motorized_regiment'));
        assert.equal(zvezda.axes[0]?.minimum_staged_brigades, 1);
        assert.equal(zvezda.axes[0]?.minimum_forward_brigades, 1);
        // calib2 apr1994 (6009cae10): encirclement staging Varošište -> Sopotnica.
        assert.equal(zvezda.axes[0]?.staging_osid, 'op:gorazde:sopotnica');
        assert.deepEqual(zvezda.axes[0]?.objectives, [
            'op:gorazde:sopotnica',
            'op:rogatica:brcigovo',
            'op:gorazde:ustipraca_2',
            'op:gorazde:slatina_2',
            'op:visegrad:medjedja_2',
            'op:visegrad:drinsko',
        ]);
        // calib2 apr1994 (a8b37e53e): the Visegrad Bridgehead axis merged into the encirclement axis.
        assert.equal(zvezda.axes.length, 1);
        assert.equal(zvezda.axes[0]?.axis_id, 'gorazde_encirclement');
        assert.deepEqual(zvezda.axes[0]?.brigades, [
            'rs_65th_protection_motorized_regiment',
            'rs_5th_podrinje',
            'rs_1st_guards_motorized',
            'rs_1st_podrinje',
            'rs_visegrad_brigade',
            'rs_1st_bratunac',
        ]);
        const brka = _ALL_PRE_PLANNED.find((def) => def.name === 'Brka Attack (Model)')!;
        // calib2 apr1994 Ilidža step: 2.8 with the §258 forecast flag (at 2.4 Brka fell at exactly 1.00).
        assert.equal(brka.execution_attack_power_mult, 2.8);
        assert.equal(brka.forecast_uses_execution_mult, true);
        assert.equal(new Set(roster).size, 6);
        assert.equal(
            roster.filter((brigadeId) => brigadeId === 'rs_1st_guards_motorized').length,
            1,
        );
    });

    it('queues Zvezda at the friendly Sopotnica staging and admits the merged encirclement axis without moving anyone', () => {
        const state = makeMinimalState();
        state.meta.turn = 93;
        delete state.meta.player_faction;
        const command = state.military.corps_command!.vrs_drina!;
        command.active_operations = [];
        command.queued_operations = ['Operation Zvezda 94'];

        // calib2 apr1994 (6009cae10): the encirclement axis stages at friendly Sopotnica.
        const sopotnica = 'op:gorazde:sopotnica';
        const brcigovo = 'op:rogatica:brcigovo';
        const staraGora = 'op:rogatica:stara_gora';
        const izbisno = 'op:foca:izbisno';
        for (const [osid, controller] of [
            [sopotnica, 'RS'],
            ['op:rogatica:rogatica_2', 'RS'],
            [staraGora, 'RS'],
            [izbisno, 'RS'],
            [brcigovo, 'RBiH'],
            ['op:gorazde:slatina_2', 'RBiH'],
            ['op:gorazde:ustipraca_2', 'RBiH'],
            ['op:gorazde:kolovarice', 'RBiH'],
            ['op:visegrad:medjedja_2', 'RBiH'],
            ['op:visegrad:drinsko', 'RBiH'],
            ['op:foca:donje_zesce', 'RBiH'],
        ] as const) {
            state.political.political_controllers![osid] = controller;
        }

        const sopotnicaBrigades = [
            'rs_65th_protection_motorized_regiment',
            'rs_5th_podrinje',
            'rs_1st_guards_motorized',
            'rs_1st_podrinje',
        ];
        const staraGoraBrigades = [
            'rs_1st_bratunac',
            'rs_visegrad_brigade',
        ];
        const southernBrigades = [
            'rs_1st_birac',
            'rs_1st_zvornik',
            'rs_1st_milii',
        ];
        for (const brigadeId of sopotnicaBrigades) {
            state.military.formations![brigadeId]!.location_osid = sopotnica;
        }
        for (const brigadeId of staraGoraBrigades) {
            state.military.formations![brigadeId]!.location_osid = staraGora;
        }
        for (const brigadeId of southernBrigades) {
            state.military.formations![brigadeId]!.location_osid = izbisno;
        }
        for (const brigadeId of ['rs_5th_podrinje', 'rs_1st_podrinje']) {
            const formation = state.military.formations![brigadeId]!;
            formation.personnel = brigadeId === 'rs_5th_podrinje' ? 585 : 2000;
            assert.equal(formation.corps_id, 'vrs_drina');
            assert.ok((formation.personnel ?? 0) >= 500);
            assert.equal(formation.location_osid, sopotnica);
        }

        const positionsBefore = Object.fromEntries(
            Object.entries(state.military.formations ?? {})
                .map(([brigadeId, formation]) => [brigadeId, formation.location_osid]),
        );
        const controllersBefore = structuredClone(state.political.political_controllers);

        const adjacency = new Map<string, string[]>([
            [sopotnica, ['op:gorazde:ustipraca_2', 'op:gorazde:slatina_2', brcigovo]],
            ['op:gorazde:slatina_2', [sopotnica]],
            ['op:gorazde:ustipraca_2', [sopotnica]],
            [brcigovo, [sopotnica]],
            [staraGora, ['op:visegrad:medjedja_2', 'op:visegrad:drinsko']],
            ['op:visegrad:medjedja_2', [staraGora, 'op:visegrad:drinsko']],
            ['op:visegrad:drinsko', [staraGora, 'op:visegrad:medjedja_2']],
            [izbisno, ['op:foca:donje_zesce']],
            ['op:foca:donje_zesce', [izbisno]],
        ]);

        assert.equal(
            injectQueuedOperation(state, 'vrs_drina', adjacency as Map<any, any>),
            true,
        );

        assert.equal(command.active_operations.length, 1);
        const operation = command.active_operations.find((active) => active.name === 'Operation Zvezda 94');
        assert.ok(operation);
        const encirclement = operation!.axes?.find((axis) => axis.axis_id === 'gorazde_encirclement');
        assert.ok(encirclement);
        assert.equal(operation!.axes?.find((axis) => axis.axis_id === 'ustipraca_cutoff'), undefined);
        assert.equal(operation!.axes?.length, 1);
        assert.equal(operation!.axes?.find((axis) => axis.axis_id === 'foca_southern_flank'), undefined);
        assert.equal(encirclement!.staging_osid, sopotnica);
        // Sopotnica is the staging and the first objective; the fixture holds it as RS,
        // so the already-owned objective is skipped.
        assert.deepEqual(encirclement!.objectives, [
            'op:rogatica:brcigovo',
            'op:gorazde:ustipraca_2',
            'op:gorazde:slatina_2',
            'op:visegrad:medjedja_2',
            'op:visegrad:drinsko',
        ]);
        assert.deepEqual(encirclement!.assigned_brigades, [
            'rs_65th_protection_motorized_regiment',
            'rs_5th_podrinje',
            'rs_1st_guards_motorized',
            'rs_1st_podrinje',
            'rs_visegrad_brigade',
            'rs_1st_bratunac',
        ]);
        for (const homeBrigade of southernBrigades) {
            assert.ok(!operation!.axes!.some((axis) => axis.assigned_brigades.includes(homeBrigade)), homeBrigade);
        }

        assert.equal(state.political.political_controllers![brcigovo], 'RBiH');
        assert.deepEqual(state.political.political_controllers, controllersBefore);
        assert.deepEqual(
            Object.fromEntries(
                Object.entries(state.military.formations ?? {})
                    .map(([brigadeId, formation]) => [brigadeId, formation.location_osid]),
            ),
            positionsBefore,
        );
    });

    it('does not reserve a distant head operation roster against new commander operations', () => {
        // The existing queue is the case: Kijevo (available_from 24) is head from the
        // start, with Lukavac 93 (69) behind it. At turn 0 neither plan is preparing, so
        // command selection must not be excluded from either roster. The old helper
        // reserved the whole head roster unconditionally, which is the defect.
        const state = makeMinimalState();
        state.military.corps_command!.vrs_sarajevo_romanija!.queued_operations = [
            'Operation Kijevo',
            'Operation Lukavac 93',
        ];

        const reserved = getHeadQueuedPrePlannedBrigadeIds(state);

        assert.ok(!reserved.has('rs_4th_sarajevo_light_infantry'));
        assert.ok(!reserved.has('rs_trnovo_brigade'));
    });

    it('reserves the head operation roster once its available_from is due', () => {
        const state = makeMinimalState();
        state.military.corps_command!.vrs_sarajevo_romanija!.queued_operations = [
            'Operation Kijevo',
            'Operation Lukavac 93',
        ];
        state.meta.turn = 24;

        const reserved = getHeadQueuedPrePlannedBrigadeIds(state);

        assert.ok(reserved.has('rs_4th_sarajevo_light_infantry'));
        // Still only the head plan, not the later one.
        assert.ok(!reserved.has('rs_trnovo_brigade'));
    });

    it('protects an authored head roster from probes from its queue date', () => {
        const state = makeMinimalState();
        state.military.corps_command!.vrs_herzegovina!.queued_operations = ['Lukavac 93 — TG Kalinovik'];
        state.meta.turn = 57;
        assert.ok(!getHeadQueuedPrePlannedBrigadeIds(state).has('rs_gacko_brigade'));
        state.meta.turn = 58;
        assert.ok(getHeadQueuedPrePlannedBrigadeIds(state).has('rs_gacko_brigade'));
    });

    it('keeps routine front repair free for undated queues', () => {
        const state = makeMinimalState();
        state.meta.turn = 24;
        state.military.corps_command!.vrs_sarajevo_romanija!.queued_operations = ['Operation Kijevo'];
        assert.equal(getQueuedDatedPrestageBrigadeIds(state).size, 0);
        state.meta.turn = 58;
        state.military.corps_command!.vrs_herzegovina!.queued_operations = ['Lukavac 93 — TG Kalinovik'];
        assert.ok(getQueuedDatedPrestageBrigadeIds(state).has('rs_gacko_brigade'));
    });

    it('keeps Pjesivac-Kula as the last Jackal objective and Hatelji excluded', () => {
        const operation = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Jackal');
        assert.ok(operation);
        const axis = operation.axes.find((candidate) => candidate.axis_id === 'stolac_sweep');
        assert.ok(axis);
        // Ordering is load-bearing: the sweep reaches the inland Stolac cell only after
        // Stolac town is taken, from which it is contact-adjacent.
        assert.deepEqual(axis.objectives, [
            'op:capljina:tasovcici_2',
            'op:mostar:hodbina_2',
            'op:stolac:rotimlja_2',
            'op:stolac:stolac_2',
            'op:stolac:pjesivac_kula_2',
        ]);
        // Hatelji is painted RS at every checkpoint and must not be swept into.
        assert.ok(!axis.objectives.includes('op:stolac:hatelji_2'));
        assert.equal(axis.staging_osid, 'op:capljina:capljina_2');
    });

    it('treats a head operation with no available_from as due from the start', () => {
        const state = makeMinimalState();
        state.military.corps_command!.vrs_east_bosnian!.queued_operations = ['Operation Koridor'];

        const reserved = getHeadQueuedPrePlannedBrigadeIds(state);

        assert.ok(reserved.has('rs_1st_semberija_light_infantry'));
    });

    it('authors the April Bosanska Krupa takeover as a narrow 2KK operation', () => {
        const operation = _ALL_PRE_PLANNED.find((def) => def.name === 'Bosanska Krupa Takeover');
        assert.ok(operation);
        assert.equal(operation.corps, 'vrs_2nd_krajina');
        assert.equal(operation.faction, 'RS');
        assert.equal(operation.available_from, 0);
        assert.equal(operation.minimum_viable_participants, 1);
        assert.equal(operation.planning_duration, 2);
        assert.equal(operation.execution_attack_power_mult, 1.1);
        assert.equal(operation.staging_osid, 'op:bosanska_krupa:ivanjska_2');
        assert.deepEqual(operation.axes, [
            {
                axis_id: 'krupa_town',
                name: 'Bosanska Krupa',
                brigades: ['rs_11th_krupa_light_infantry'],
                objectives: ['op:bosanska_krupa:veliki_badic'],
                staging_osid: 'op:bosanska_krupa:ivanjska_2',
            },
            {
                axis_id: 'orasac',
                name: 'Orašac',
                brigades: ['rs_1st_drvar_light_infantry'],
                objectives: ['op:bihac:orasac_2'],
                staging_osid: 'op:bihac:trubar',
            },
        ]);
    });

    it('defines the summer 1992 Srebrenica-Cerska link-up as ordinary combat', () => {
        const operation = _ALL_PRE_PLANNED.find((def) => def.name === 'Srebrenica–Cerska Link-Up');
        assert.ok(operation);
        assert.equal(operation.corps, 'arbih_2nd_corps');
        assert.equal(operation.faction, 'RBiH');
        assert.equal(operation.staging_osid, 'op:vlasenica:cerska_2');
        assert.equal(operation.planning_duration, 14);
        // The historical link-up was a costly breakthrough, not a low-loss assault.
        // Requiring the stricter `victory` grade leaves two eastern pockets split
        // even after both authored columns have assembled beside Ježestica.
        assert.equal(operation.min_attack_outcome, 'costly_victory');
        assert.equal(operation.minimum_viable_participants, 1);
        assert.equal(operation.minimum_assembled_participants, 6);
        assert.equal(operation.execution_attack_power_mult, 1.55);
        assert.equal(operation.available_from, 4);
        assert.deepEqual(operation.axes, [
            {
                axis_id: 'srebrenica_cerska_link',
                name: 'Cerska Column',
                brigades: [
                    'arbih_1st_cerska',
                    'arbih_1st_kamenica',
                ],
                objectives: [
                    'op:bratunac:pobudje_2',
                    'op:bratunac:jezestica_2',
                ],
                staging_osid: 'op:vlasenica:cerska_2',
            },
            {
                axis_id: 'srebrenica_convergence',
                name: 'Srebrenica Column',
                brigades: [
                    'arbih_280th_east_bosnian_light',
                    'arbih_281st_east_bosnian_light',
                    'arbih_282nd_east_bosnian_light',
                    'arbih_283rd_east_bosnian_light',
                    'arbih_284th_east_bosnian_light',
                ],
                objectives: [
                    'op:bratunac:jezestica_2',
                    'op:vlasenica:sebiocina',
                ],
                staging_osid: 'op:srebrenica:bostahovine_2',
            },
        ]);
    });

    it('keeps KRUG on ordinary operation readiness and combat strength', () => {
        const operation = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Circle');
        assert.ok(operation);
        assert.equal(operation.min_attack_outcome, undefined);
        assert.equal(operation.execution_attack_power_mult, undefined);
    });

    it('owns the approved KRUG lineage roster under 1st Corps without rejected participants', () => {
        const circle = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Circle');
        assert.ok(circle);
        assert.equal(circle!.prestage_from, 14);
        assert.equal(circle!.enqueue_from, undefined);
        assert.equal(circle!.axes[0]?.minimum_forward_brigades, undefined);
        const state = makeMinimalState();
        state.meta.turn = 18;
        const command = state.military.corps_command!.arbih_1st_corps!;
        command.active_operations = [];
        command.queued_operations = ['Operation Circle'];
        assert.equal(injectQueuedOperation(state, 'arbih_1st_corps'), true);
        const operation = state.military.corps_command!.arbih_1st_corps!
            .active_operations.find((active) => active.name === 'Operation Circle');
        assert.ok(operation);
        assert.equal(operation!.axes?.[0]?.minimum_forward_brigades, undefined);
        assert.deepEqual(
            operation!.participating_brigades,
            ['arbih_801st_light', 'arbih_802nd_light', 'arbih_831st_drina_lineage'],
        );
        assert.equal(operation!.planning_duration, 4);
        for (const brigadeId of operation!.participating_brigades) {
            assert.equal(state.military.formations![brigadeId]!.corps_id, 'arbih_1st_corps');
        }
        const rejected = new Set([
            'arbih_843rd_light',
            'arbih_808th_liberation',
            'arbih_851st_vitezka_liberation',
            'arbih_102nd_motorized',
            'arbih_109th_mountain',
        ]);
        assert.equal(operation!.participating_brigades.some((brigadeId) => rejected.has(brigadeId)), false);
    });

    it('keeps an active legacy Circle roster across save/load while a queued name consumes the current KRUG definition deterministically', async () => {
        const circle = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Circle');
        assert.ok(circle);
        const sourceDuration = circle.planning_duration;
        const queuedPayload = serializeState(await makeSerializableQueuedCircleState());

        const legacy = deserializeState(queuedPayload);
        assert.equal(injectQueuedOperation(legacy, 'arbih_1st_corps'), true);
        const serializedLegacy = legacy.military.corps_command!.arbih_1st_corps!.active_operations
            .find((operation) => operation.name === 'Operation Circle');
        assert.ok(serializedLegacy);
        serializedLegacy!.planning_duration = 7;
        serializedLegacy!.min_attack_outcome = 'repulsed';
        serializedLegacy!.execution_attack_power_mult = 1.35;
        serializedLegacy!.participating_brigades = [
            'arbih_102nd_motorized',
            'arbih_109th_mountain',
            'arbih_801st_light',
            'arbih_802nd_light',
            'arbih_808th_liberation',
            'arbih_843rd_light',
            'arbih_851st_vitezka_liberation',
        ];
        serializedLegacy!.objectives = [
            'op:gorazde:glamoc',
            'op:gorazde:kamen',
            'op:gorazde:sopotnica',
            'op:foca:donje_zesce',
            'op:trnovo:tosici',
        ];
        const activeAxisTemplate = structuredClone(serializedLegacy!.axes![0]!);
        const legacyAxis = (
            axis_id: string,
            name: string,
            assigned_brigades: string[],
            objectives: string[],
            staging_osid: string,
        ) => ({
            ...structuredClone(activeAxisTemplate),
            axis_id,
            name,
            assigned_brigades,
            main_brigade: assigned_brigades[0],
            support_brigades: assigned_brigades.slice(1),
            objectives,
            staging_osid,
            current_objective_index: 0,
        });
        serializedLegacy!.axes = [
            legacyAxis(
                'gorazde_perimeter',
                'Goražde Perimeter',
                ['arbih_801st_light', 'arbih_802nd_light', 'arbih_851st_vitezka_liberation'],
                ['op:gorazde:glamoc', 'op:gorazde:kamen', 'op:gorazde:sopotnica'],
                'op:gorazde:gorazde_2',
            ),
            legacyAxis(
                'foca_corridor',
                'Foča Corridor',
                ['arbih_843rd_light', 'arbih_808th_liberation'],
                ['op:foca:donje_zesce'],
                'op:gorazde:faocici_2',
            ),
            legacyAxis(
                'trnovo_corridor',
                'Trnovo Corridor',
                ['arbih_102nd_motorized', 'arbih_109th_mountain'],
                ['op:trnovo:tosici'],
                'op:trnovo:delijas',
            ),
        ];
        const legacyPayload = serializeState(legacy);

        const loadedLegacy = deserializeState(legacyPayload!);
        const legacyCircle = loadedLegacy.military.corps_command!.arbih_1st_corps!.active_operations
            .find((operation) => operation.name === 'Operation Circle');
        assert.equal(legacyCircle?.planning_duration, 7);
        assert.equal(legacyCircle?.min_attack_outcome, 'repulsed');
        assert.equal(legacyCircle?.execution_attack_power_mult, 1.35);
        assert.deepEqual(legacyCircle?.axes?.map((axis) => axis.axis_id), [
            'gorazde_perimeter',
            'foca_corridor',
            'trnovo_corridor',
        ]);
        assert.deepEqual(legacyCircle?.participating_brigades, [
            'arbih_102nd_motorized',
            'arbih_109th_mountain',
            'arbih_801st_light',
            'arbih_802nd_light',
            'arbih_808th_liberation',
            'arbih_843rd_light',
            'arbih_851st_vitezka_liberation',
        ]);

        const first = deserializeState(queuedPayload);
        const second = deserializeState(queuedPayload);
        assert.equal(injectQueuedOperation(first, 'arbih_1st_corps'), true);
        assert.equal(injectQueuedOperation(second, 'arbih_1st_corps'), true);
        const firstCircle = first.military.corps_command!.arbih_1st_corps!.active_operations
            .find((operation) => operation.name === 'Operation Circle');
        assert.equal(sourceDuration, 4);
        assert.equal(firstCircle?.planning_duration, 4);
        assert.equal(firstCircle?.min_attack_outcome, undefined);
        assert.equal(firstCircle?.execution_attack_power_mult, undefined);
        assert.deepEqual(firstCircle?.participating_brigades, [
            'arbih_801st_light',
            'arbih_802nd_light',
            'arbih_831st_drina_lineage',
        ]);
        assert.deepEqual(firstCircle?.objectives, ['op:gorazde:sopotnica', 'op:gorazde:glamoc']);
        assert.equal(serializeState(first), serializeState(second));
        assert.equal(serializeState(deserializeState(serializeState(first))), serializeState(first));
        assert.equal(circle.planning_duration, sourceDuration, 'the shared catalogue definition is restored');
    });

    it('lets the link-up claim its assembly area with one viable participant', () => {
        const state = makeMinimalState();
        state.meta.turn = 4;
        const definition = _ALL_PRE_PLANNED.find((def) => def.name === 'Srebrenica–Cerska Link-Up');
        assert.ok(definition);
        const authoredIds = definition.axes.flatMap((axis) => axis.brigades);
        for (const brigadeId of authoredIds) {
            state.military.formations![brigadeId]!.personnel = 100;
        }
        state.military.formations!.arbih_1st_cerska!.personnel = 1000;
        // calib2 p2b (a0b79aeec): the Bukvik op queues ahead of the link-up in the 2nd Corps; mark it done.
        state.operation_history = [{ corps_id: 'arbih_2nd_corps', operation_name: 'Bukvik Operation (Model)', ended_turn: 3, outcome: 'success' } as any];

        injectPrePlannedOperations(state);

        const operation = state.military.corps_command!.arbih_2nd_corps!.active_operations
            .find((candidate) => candidate.name === definition.name);
        assert.ok(operation);
        assert.deepEqual([...operation.participating_brigades].sort(), [...authoredIds].sort());
        assert.equal(operation.minimum_assembled_participants, 6);
        assert.equal(operation.participating_brigades.includes('arbih_246th_vitezka_mountain'), false);
        assert.ok(operation.axes && operation.axes.length === definition.axes.length);
        const participatingAcrossAxes = operation.axes.flatMap((axis) => axis.assigned_brigades);
        assert.deepEqual([...participatingAcrossAxes].sort(), [...authoredIds].sort());
        assert.equal(participatingAcrossAxes.includes('arbih_246th_vitezka_mountain'), false);
    });

    it('admits an authored mandatory brigade that forms at the staging area during planning', () => {
        const state = makeMinimalState();
        state.meta.turn = 4;
        delete state.military.formations!.arbih_1st_cerska;
        // calib2 p2b (a0b79aeec): the Bukvik op queues ahead of the link-up in the 2nd Corps; mark it done.
        state.operation_history = [{ corps_id: 'arbih_2nd_corps', operation_name: 'Bukvik Operation (Model)', ended_turn: 3, outcome: 'success' } as any];
        injectPrePlannedOperations(state);

        const operation = state.military.corps_command!.arbih_2nd_corps!.active_operations
            .find((candidate) => candidate.name === 'Srebrenica–Cerska Link-Up');
        assert.ok(operation);
        assert.equal(operation.participating_brigades.includes('arbih_1st_cerska'), false);
        const initialStrengthBeforeAdmission = operation.participating_brigades.reduce(
            (sum, brigadeId) => sum + (state.military.formations?.[brigadeId]?.personnel ?? 0),
            0,
        );

        state.meta.turn = 4;
        state.military.formations!.arbih_1st_cerska = {
            id: 'arbih_1st_cerska', name: '1st Cerska Brigade', faction: 'RBiH',
            corps_id: 'arbih_2nd_corps', kind: 'brigade', status: 'active',
            personnel: 600, cohesion: 48, morale: 50,
            location_osid: 'op:vlasenica:cerska_2',
        } as FormationState;

        assert.equal(admitAuthoredPrePlannedReinforcements(state), 1);
        assert.ok(operation.participating_brigades.includes('arbih_1st_cerska'));
        assert.ok(operation.axes![0]!.assigned_brigades.includes('arbih_1st_cerska'));
        assert.equal(operation.initial_strength, initialStrengthBeforeAdmission + 600);
    });

    it('admits an authored brigade that reaches its assembly OSID while the pre-planned operation is executing', async () => {
        const state = makeMinimalState();
        const { operation, sweepAxis } = injectExecutingDonjiVakufMissing16th(state);
        place16thAt(state, 'op:sipovo:pribeljci_2');
        const strengthBeforeAdmission = operation.participating_brigades.reduce(
            (sum, brigadeId) => sum + (state.military.formations?.[brigadeId]?.personnel ?? 0),
            0,
        );

        const step = warPhases.find((phase) => phase.name === 'admit-authored-pre-planned-reinforcements');
        assert.ok(step);
        await step.run({ state, input: {}, report: {} } as any);

        assert.ok(operation.participating_brigades.includes('rs_16th_krajina_motorized'));
        assert.ok(sweepAxis.assigned_brigades.includes('rs_16th_krajina_motorized'));
        assert.equal(operation.initial_strength, strengthBeforeAdmission + 2200);
    });

    it('does not admit an authored brigade that is not at the exact assembly OSID', () => {
        const state = makeMinimalState();
        const { operation } = injectExecutingDonjiVakufMissing16th(state);
        place16thAt(state, 'op:teslic:blatnica_2');

        assert.equal(admitAuthoredPrePlannedReinforcements(state), 0);
        assert.equal(operation.participating_brigades.includes('rs_16th_krajina_motorized'), false);
    });

    it('does not admit an authored brigade already committed to another operation', () => {
        const state = makeMinimalState();
        const { operation } = injectExecutingDonjiVakufMissing16th(state);
        place16thAt(state, 'op:sipovo:pribeljci_2');
        state.military.corps_command!.vrs_1st_krajina!.active_operations.push({
            name: 'Operacija Bedem',
            type: 'sector_attack',
            phase: 'execution',
            started_turn: 30,
            phase_started_turn: 30,
            participating_brigades: ['rs_16th_krajina_motorized'],
            objectives: ['op:donji_vakuf:oborci_2'],
            current_objective_index: 0,
            momentum: 0,
            failure_count: 0,
            consecutive_failures_on_current: 0,
            attack_attempt_count: 0,
            objective_capture_count: 0,
            movement_only_execution_turns: 0,
            idle_execution_turn_streak: 0,
        } as unknown as CorpsOperation);

        assert.equal(admitAuthoredPrePlannedReinforcements(state), 0);
        assert.equal(operation.participating_brigades.includes('rs_16th_krajina_motorized'), false);
    });

    it('does not admit a brigade to a non-pre-planned operation', () => {
        const state = makeMinimalState();
        const { operation } = injectExecutingDonjiVakufMissing16th(state);
        operation.is_pre_planned = false;
        place16thAt(state, 'op:sipovo:pribeljci_2');

        assert.equal(admitAuthoredPrePlannedReinforcements(state), 0);
        assert.equal(operation.participating_brigades.includes('rs_16th_krajina_motorized'), false);
    });

    it('admits and loans an authored Army-HQ elite that reaches Zvezda staging during planning', () => {
        const state = makeMinimalState();
        state.meta.turn = 97;
        const operation = {
            name: 'Operation Zvezda 94',
            phase: 'planning',
            is_pre_planned: true,
            participating_brigades: ['rs_1st_guards_motorized'],
            axes: [{
                axis_id: 'gorazde_encirclement',
                assigned_brigades: ['rs_1st_guards_motorized'],
                support_brigades: [],
                objectives: ['op:gorazde:sopotnica'],
            }],
            initial_strength: 1000,
        } as unknown as CorpsOperation;
        state.military.corps_command!.vrs_drina!.active_operations = [operation];
        state.military.formations!.rs_65th_protection_motorized_regiment = {
            id: 'rs_65th_protection_motorized_regiment',
            name: '65th Protection Motorized Regiment',
            faction: 'RS',
            corps_id: 'vrs_main_staff',
            kind: 'brigade',
            status: 'active',
            personnel: 800,
            location_osid: 'op:gorazde:sopotnica',
            elite_loan_state: {
                on_loan: false,
                loaned_to_corps: null,
                loan_start_turn: null,
                last_recall_turn: 88,
                loan_start_personnel: null,
                permanently_degraded: false,
                current_episode_id: null,
            },
        } as FormationState;

        assert.equal(admitAuthoredPrePlannedReinforcements(state), 1);
        assert.ok(operation.participating_brigades.includes('rs_65th_protection_motorized_regiment'));
        assert.equal(
            state.military.formations!.rs_65th_protection_motorized_regiment!.elite_loan_state?.loaned_to_corps,
            'vrs_drina',
        );
    });

    it('loans Zvezda elites already assembled at authored staging even when detached from current corps sectors', () => {
        const state = makeMinimalState();
        state.meta.turn = 95;
        const command = state.military.corps_command!.vrs_drina!;
        command.active_operations = [];
        command.queued_operations = ['Operation Zvezda 94'];
        state.political.political_controllers!['op:rogatica:varosiste_2'] = 'RS';
        for (const brigadeId of ['rs_5th_podrinje', 'rs_visegrad_brigade']) {
            delete state.military.formations[brigadeId];
        }
        state.military.formations.rs_1st_podrinje!.location_osid = 'op:gorazde:podkozara_donja_2';
        state.military.formations.rs_1st_podrinje!.personnel = 1000;
        state.military.formations.rs_1st_bratunac!.location_osid = 'op:rogatica:brcigovo';
        for (const brigadeId of ['rs_1st_guards_motorized', 'rs_65th_protection_motorized_regiment']) {
            const formation = state.military.formations[brigadeId]!;
            formation.corps_id = 'vrs_main_staff';
            formation.location_osid = brigadeId === 'rs_1st_guards_motorized'
                ? 'op:rogatica:varosiste_2'
                : 'op:rogatica:brcigovo';
            formation.personnel = 1000;
            formation.status = 'active';
            formation.elite_loan_state = {
                on_loan: false,
                loaned_to_corps: null,
                loan_start_turn: null,
                last_recall_turn: 74,
                loan_start_personnel: null,
                permanently_degraded: false,
                current_episode_id: null,
            };
        }

        assert.equal(injectQueuedOperation(state, 'vrs_drina'), true);
        const operation = command.active_operations.find((candidate) => candidate.name === 'Operation Zvezda 94');
        assert.ok(operation);
        assert.ok(operation.participating_brigades.includes('rs_1st_bratunac'));
        assert.ok(!operation.participating_brigades.includes('rs_1st_birac'));
        assert.equal(state.military.formations.rs_1st_guards_motorized!.elite_loan_state?.loaned_to_corps, 'vrs_drina');
        assert.equal(
            state.military.formations.rs_65th_protection_motorized_regiment!.elite_loan_state?.loaned_to_corps,
            'vrs_drina',
        );
    });

    it('claims an idle elite loan already held by the historical operation corps', () => {
        const state = makeMinimalState();
        state.meta.turn = 95;
        const command = state.military.corps_command!.vrs_drina!;
        command.active_operations = [];
        command.queued_operations = ['Operation Zvezda 94'];
        state.political.political_controllers!['op:foca:donje_zesce'] = 'RBiH';
        state.political.political_controllers!['op:foca:izbisno'] = 'RS';
        const elite = state.military.formations.rs_1st_guards_motorized!;
        elite.corps_id = 'vrs_main_staff';
        elite.location_osid = 'op:rogatica:varosiste_2';
        elite.personnel = 1000;
        elite.status = 'active';
        elite.elite_loan_state = {
            on_loan: true,
            loaned_to_corps: 'vrs_drina',
            loan_start_turn: 90,
            last_recall_turn: 82,
            loan_start_personnel: 1000,
            permanently_degraded: false,
            current_episode_id: 1,
        };
        const local = state.military.formations.rs_1st_podrinje!;
        local.location_osid = 'op:gorazde:podkozara_donja_2';
        local.personnel = 1000;
        local.status = 'active';

        assert.equal(injectQueuedOperation(state, 'vrs_drina', new Map()), true);
        const operation = command.active_operations.find((candidate) => candidate.name === 'Operation Zvezda 94');
        assert.ok(operation);
        assert.ok(operation.participating_brigades.includes('rs_1st_guards_motorized'));
        assert.equal(elite.elite_loan_state?.loaned_to_corps, 'vrs_drina');
    });

    it('keeps the link-up in planning until its authored columns are assembled', () => {
        const state = makeMinimalState();
        state.meta.turn = 4;
        const definition = _ALL_PRE_PLANNED.find((def) => def.name === 'Srebrenica–Cerska Link-Up');
        assert.ok(definition);
        const authoredIds = definition.axes.flatMap((axis) => axis.brigades);
        for (const brigadeId of authoredIds) {
            state.military.formations![brigadeId]!.personnel = 600;
        }
        state.military.formations!.arbih_1st_kamenica!.personnel = 0;
        state.military.formations!.arbih_283rd_east_bosnian_light!.status = 'destroyed' as any;
        state.military.formations!.arbih_284th_east_bosnian_light!.disrupted_turns = 1;
        // calib2 p2b (a0b79aeec): the Bukvik op queues ahead of the link-up in the 2nd Corps; mark it done.
        state.operation_history = [{ corps_id: 'arbih_2nd_corps', operation_name: 'Bukvik Operation (Model)', ended_turn: 3, outcome: 'success' } as any];

        injectPrePlannedOperations(state);
        const operation = state.military.corps_command!.arbih_2nd_corps!.active_operations
            .find((candidate) => candidate.name === 'Srebrenica–Cerska Link-Up');
        assert.ok(operation);
        assert.equal(hasMinimumAssembledParticipants(state, operation), false);

        // Assembly is formation presence, not six applications of the generic
        // 500-man attack floor. Early-war enclave brigades are authored at 400;
        // opening-attack readiness separately judges their combined combat power.
        state.military.formations!.arbih_1st_kamenica!.personnel = 400;
        state.military.formations!.arbih_283rd_east_bosnian_light!.status = 'active';
        state.military.formations!.arbih_284th_east_bosnian_light!.disrupted_turns = 0;
        assert.equal(hasMinimumAssembledParticipants(state, operation), false, 'recovered formations must be admitted before counting toward assembly');
        assert.ok(admitAuthoredPrePlannedReinforcements(state) > 0);
        assert.deepEqual([...operation.participating_brigades].sort(), [...authoredIds].sort());
        assert.equal(hasMinimumAssembledParticipants(state, operation), true);
    });

    it('retains both Bosanski Brod targets in the canonical Corridor east-axis order', () => {
        const corridor = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Corridor');
        assert.ok(corridor);
        const eastAxis = corridor.axes.find((axis) => axis.axis_id === 'corridor_east');
        assert.ok(eastAxis);

        assert.deepEqual(
            eastAxis.objectives.filter((objective) => objective.startsWith('op:bosanski_brod:')),
            ['op:bosanski_brod:novo_selo_2', 'op:bosanski_brod:brod'],
        );
    });

    it('clears the residual Derventa pocket on a parallel Corridor axis without delaying Bosanski Brod', () => {
        const corridor = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Corridor');
        assert.ok(corridor);
        const eastAxis = corridor.axes.find((axis) => axis.axis_id === 'corridor_east');
        const pocketAxis = corridor.axes.find((axis) => axis.axis_id === 'derventa_pocket');
        assert.ok(eastAxis);
        assert.ok(pocketAxis);

        assert.deepEqual(
            eastAxis.objectives.slice(2),
            [
                'op:derventa:derventa_2',
                'op:derventa:misinci_2',
                'op:bosanski_brod:novo_selo_2',
                'op:bosanski_brod:brod',
            ],
        );
        assert.deepEqual(eastAxis.brigades, [
            'rs_16th_krajina_motorized',
            'rs_1st_trebava_infantry',
            'rs_1st_krnjin_light_infantry',
            // calib2 p3 (§230): the 3rd Ozren stays on its Maglaj-face home ground (Donja Bočinja).
            'rs_1st_prnjavor_light_infantry',
        ]);
        assert.deepEqual(pocketAxis.brigades, ['rs_27th_derventa_motorized']);
        assert.deepEqual(pocketAxis.objectives, ['op:derventa:zivinice']);
        assert.equal(pocketAxis.staging_osid, 'op:derventa:cerani_2');
    });

    it('bounds the post-January Prozor counterattack to one brigade and objective per axis', () => {
        const operation = _ALL_PRE_PLANNED.find((def) => def.name === 'Prozor–Rama Line Counterattack');
        assert.ok(operation);
        assert.equal(operation.corps, 'hvo_tomislavgrad');
        assert.equal(operation.faction, 'HRHB');
        assert.equal(operation.staging_osid, 'op:prozor:prozor_2');
        assert.equal(operation.available_from, 71);
        assert.equal(operation.prestage_from, 59);
        assert.equal(operation.minimum_viable_participants, 1);
        assert.equal(operation.minimum_assembled_participants, 1);
        assert.equal(operation.execution_attack_power_mult, 1.8);
        assert.equal(operation.planning_duration, 4);
        assert.equal(operation.min_attack_outcome, 'repulsed');
        // The Tomislavgrad reinforcement is resolved through its OOB alias. The
        // northern shoulder is split so the 3,000-man generated brigade does not
        // end the operation on the Jablanica shoulder next to Doljani.
        assert.deepEqual(operation.axes.map((axis) => ({
            axis_id: axis.axis_id,
            brigades: axis.brigades,
            objectives: axis.objectives,
            staging_osid: axis.staging_osid,
        })), [
            {
                axis_id: 'prozor_lug',
                brigades: ['hrhb_kralj_tomislav_brigade'],
                objectives: ['op:prozor:lug_2', 'op:prozor:paros'],
                staging_osid: 'op:prozor:ljubunci_2',
            },
            {
                axis_id: 'prozor_paros',
                brigades: ['hvo_rama_brigade'],
                objectives: ['op:prozor:paros'],
                staging_osid: 'op:prozor:ljubunci_2',
            },
        ]);
    });

    it('queues the Prozor counterattack at scenario start and injects it after the January checkpoint', () => {
        const state = makeMinimalState();
        injectPrePlannedOperations(state);

        const command = state.military.corps_command!.hvo_tomislavgrad!;
        assert.deepEqual(command.queued_operations, ['Prozor–Rama Line Counterattack']);

        // In a campaign the Tomislavgrad brigade is a generated formation that only
        // carries its OOB alias; the Lug axis must still resolve it.
        const kralj = state.military.formations.hrhb_kralj_tomislav_brigade!;
        delete state.military.formations.hrhb_kralj_tomislav_brigade;
        state.military.formations.F_HRHB_0001 = {
            ...kralj,
            id: 'F_HRHB_0001',
            tags: ['oob:hrhb_kralj_tomislav_brigade'],
        };

        state.meta.turn = 71;
        state.political.war_alliance_rbih_hrhb = -1;
        assert.equal(injectQueuedOperation(state, 'hvo_tomislavgrad'), true);
        const op = command.active_operations[0];
        assert.equal(op?.name, 'Prozor–Rama Line Counterattack');
        assert.equal(op?.is_pre_planned, true);
        assert.deepEqual(op?.axes?.map((axis) => [axis.axis_id, axis.assigned_brigades, axis.staging_osid]), [
            ['prozor_lug', ['F_HRHB_0001'], 'op:prozor:ljubunci_2'],
            ['prozor_paros', ['hvo_rama_brigade'], 'op:prozor:ljubunci_2'],
        ]);
    });

    it('advances Kralj from Lug to a shared Paros follow-on without double-assigning or double-counting convergence', () => {
        const state = makeMinimalState();
        injectPrePlannedOperations(state);
        const command = state.military.corps_command!.hvo_tomislavgrad!;
        const kralj = state.military.formations.hrhb_kralj_tomislav_brigade!;
        delete state.military.formations.hrhb_kralj_tomislav_brigade;
        state.military.formations.F_HRHB_0001 = {
            ...kralj,
            id: 'F_HRHB_0001',
            tags: ['oob:hrhb_kralj_tomislav_brigade'],
        };
        state.meta.turn = 71;
        state.political.war_alliance_rbih_hrhb = -1;
        assert.equal(injectQueuedOperation(state, 'hvo_tomislavgrad'), true);

        const op = command.active_operations[0]!;
        const lug = op.axes!.find((axis) => axis.axis_id === 'prozor_lug')!;
        const paros = op.axes!.find((axis) => axis.axis_id === 'prozor_paros')!;
        assert.deepEqual(op.axes!.map((axis) => axis.assigned_brigades), [
            ['F_HRHB_0001'],
            ['hvo_rama_brigade'],
        ]);
        assert.deepEqual(lug.objectives, ['op:prozor:lug_2', 'op:prozor:paros']);
        assert.deepEqual(paros.objectives, ['op:prozor:paros']);
        const assigned = op.axes!.flatMap((axis) => axis.assigned_brigades);
        assert.equal(new Set(assigned).size, assigned.length);
        assert.equal(assigned.filter((id) => id === 'F_HRHB_0001').length, 1);
        assert.equal(assigned.filter((id) => id === 'hvo_rama_brigade').length, 1);

        op.phase = 'execution';
        op.phase_started_turn = 71;
        for (const axis of op.axes!) axis.status = 'executing';
        state.military.formations!.hvo_tomislavgrad = {
            ...structuredClone(kralj),
            id: 'hvo_tomislavgrad',
            name: 'HVO Tomislavgrad Corps',
            kind: 'corps',
            corps_id: 'hvo_tomislavgrad',
            location_osid: 'op:prozor:prozor_2',
        } as FormationState;
        (state.military.corps_front_sectors!['sector:hvo_tomislavgrad:0'] as any).sub_segments = [];
        state.political.political_controllers!['op:prozor:lug_2'] = 'HRHB';
        state.political.political_controllers!['op:prozor:paros'] = 'RS';
        state.meta.turn = 75;
        updateSectorOffensiveResults(state);

        assert.equal(lug.current_objective_index, 1, 'Kralj must advance from Lug');
        assert.equal(lug.objectives[lug.current_objective_index], 'op:prozor:paros', 'Kralj current objective must be Paros');
        assert.equal(lug.objective_capture_count, 1, 'Kralj must credit Lug once');
        assert.equal(paros.current_objective_index, 0, 'Rama must stay on Paros independently');
        assert.equal(paros.objectives[paros.current_objective_index], 'op:prozor:paros', 'Rama current objective must remain Paros');
        assert.equal(paros.objective_capture_count, 0, 'Rama must not inherit Kralj Lug credit');

        const converged = getOperationBrigadesAtCurrentObjective(op, 'op:prozor:paros');
        assert.deepEqual([...converged].sort(), ['F_HRHB_0001', 'hvo_rama_brigade'].sort());
        assert.equal(new Set(converged).size, converged.length);
        const kraljConvergence = getConvergingOperationBrigades(op, 'F_HRHB_0001' as FormationId);
        assert.deepEqual([...kraljConvergence].sort(), [...converged].sort());
        assert.equal(new Set(kraljConvergence).size, kraljConvergence.length);

        state.political.political_controllers!['op:prozor:paros'] = 'HRHB';
        state.meta.turn = 76;
        updateSectorOffensiveResults(state);

        assert.equal(lug.current_objective_index, 2);
        assert.equal(lug.status, 'complete');
        assert.equal(paros.current_objective_index, 1);
        assert.equal(paros.status, 'complete');
        // The operation field is the SUM of per-axis capture credits, not a
        // unique-territory count: Paros is credited once to Kralj and once to Rama.
        assert.equal(lug.objective_capture_count, 2);
        assert.equal(paros.objective_capture_count, 1);
        assert.equal(op.objective_capture_count, 3, 'operation aggregate must equal per-axis credits');

        // A normal repeat reconciliation with no new control changes must not
        // re-credit or disturb the completed axes.
        updateSectorOffensiveResults(state);
        assert.equal(lug.current_objective_index, 2);
        assert.equal(paros.current_objective_index, 1);
        assert.equal(lug.status, 'complete');
        assert.equal(paros.status, 'complete');
        assert.equal(lug.objective_capture_count, 2);
        assert.equal(paros.objective_capture_count, 1);
        assert.equal(op.objective_capture_count, 3);
    });

    it('prestages both Kralj and Rama toward Ljubunci at turn 59 without moving either physically', () => {
        // CALIBRATION ASSUMPTION (UNADOPTED): ordinary concentration may begin at
        // turn 59, but injection still waits for turn 71 and its four planning
        // turns. This second assumption brings the existing heavy Kralj force
        // alongside Rama; no historical movement or date is attested. Physical
        // locations and controls stay unchanged, and ordinary authority, route,
        // retreat, and donor-front preservation rules must still be measured.
        const state = makeMinimalState();
        const kralj = state.military.formations.hrhb_kralj_tomislav_brigade!;
        const rama = state.military.formations.hvo_rama_brigade!;
        kralj.location_osid = 'op:duvno:tomislavgrad_2';
        rama.location_osid = 'op:prozor:rumboci_2';
        state.political.political_controllers!['op:duvno:tomislavgrad_2'] = 'HRHB';
        state.political.political_controllers!['op:prozor:rumboci_2'] = 'HRHB';
        state.political.political_controllers!['op:prozor:jaklici'] = 'HRHB';
        state.political.political_controllers!['op:prozor:prozor_2'] = 'HRHB';

        injectPrePlannedOperations(state);

        const command = state.military.corps_command!.hvo_tomislavgrad!;
        assert.deepEqual(command.queued_operations, ['Prozor–Rama Line Counterattack']);
        assert.equal(state.political.political_controllers!['op:duvno:tomislavgrad_2'], 'HRHB');
        assert.equal(state.political.political_controllers!['op:prozor:ljubunci_2'], 'HRHB');
        assert.equal(kralj.location_osid, 'op:duvno:tomislavgrad_2');
        assert.equal(rama.location_osid, 'op:prozor:rumboci_2');

        state.meta.turn = 58;
        prestageDeferredPrePlannedElites(state);

        assert.deepEqual(command.queued_operations, ['Prozor–Rama Line Counterattack']);
        assert.equal(state.military.brigade_movement_orders?.hrhb_kralj_tomislav_brigade, undefined);
        assert.equal(state.military.brigade_movement_orders?.hvo_rama_brigade, undefined);
        assert.equal(kralj.location_osid, 'op:duvno:tomislavgrad_2');
        assert.equal(rama.location_osid, 'op:prozor:rumboci_2');

        state.meta.turn = 59;
        prestageDeferredPrePlannedElites(state);

        assert.deepEqual(command.queued_operations, ['Prozor–Rama Line Counterattack']);
        assert.deepEqual(state.military.brigade_movement_orders?.hrhb_kralj_tomislav_brigade, {
            destination_sids: ['op:prozor:ljubunci_2'],
            stance: 'column',
            owner: 'authored_preplanned',
        });
        assert.deepEqual(state.military.brigade_movement_orders?.hvo_rama_brigade, {
            destination_sids: ['op:prozor:ljubunci_2'],
            stance: 'column',
            owner: 'authored_preplanned',
        });
        assert.equal(kralj.location_osid, 'op:duvno:tomislavgrad_2');
        assert.equal(rama.location_osid, 'op:prozor:rumboci_2');
        assert.equal(state.political.political_controllers!['op:duvno:tomislavgrad_2'], 'HRHB');
        assert.equal(state.political.political_controllers!['op:prozor:ljubunci_2'], 'HRHB');
    });

    it('extends the Donji Vakuf sweep to Jemanlići and authors no Prusac objective', () => {
        const operation = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Donji Vakuf');
        assert.ok(operation);
        const sweep = operation.axes.find((axis) => axis.axis_id === 'donji_vakuf_sweep');
        assert.ok(sweep);

        // Jemanlići follows Korenići as the final sweep objective (contact edge verified).
        assert.equal(sweep.objectives.at(-1), 'op:donji_vakuf:jemanlici');
        assert.equal(sweep.objectives.at(-2), 'op:donji_vakuf:korenici');
        // calib2 p1 (59dc6fae7) moved the 22nd Krajina to the vlasic_pocket axis.
        assert.deepEqual(sweep.brigades, [
            'rs_5th_kozara_light_infantry',
            'rs_16th_krajina_motorized',
        ]);
        assert.equal(operation.execution_attack_power_mult, 1.65);

        // Focused guard: Prusac is absent from ALL authored objectives (2026-09-29 hypothesis).
        const allObjectives = operation.axes.flatMap((axis) => axis.objectives);
        assert.ok(!allObjectives.includes('op:donji_vakuf:prusac_2'),
            'Prusac must not be an authored objective');

        // The prusac_local axis is removed entirely.
        assert.equal(operation.axes.find((axis) => axis.axis_id === 'prusac_local'), undefined);
    });

    it('uses a separate Pracha River axis to reduce the Visegrad bridgehead', () => {
        const operation = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Pracha River');
        assert.ok(operation);
        assert.equal(operation.execution_attack_power_mult, 2.75);
        assert.equal(operation.planning_duration, 10);
        const axis = operation.axes.find((candidate) => candidate.axis_id === 'visegrad_bridgehead');
        assert.ok(axis);
        assert.equal(axis.staging_osid, 'op:rogatica:stara_gora');
        assert.deepEqual(axis.objectives, [
            'op:visegrad:medjedja_2',
            'op:visegrad:drinsko',
        ]);
        assert.deepEqual(axis.brigades, ['rs_visegrad_brigade', 'rs_1st_bratunac']);
    });

    it('uses a full-operation Vlasic axis to clear the isolated Gornje Krcevine pocket', () => {
        const operation = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Donji Vakuf');
        assert.ok(operation);
        const axis = operation.axes.find((candidate) => candidate.axis_id === 'vlasic_pocket');
        assert.ok(axis);

        assert.deepEqual(axis.objectives, ['op:travnik:gornje_krcevine']);
        assert.equal(axis.staging_osid, 'op:travnik:varosluk');
        // calib2 p1 (59dc6fae7) moved the 22nd Krajina here from the donji_vakuf_sweep axis.
        assert.deepEqual(axis.brigades, [
            'rs_1st_banja_luka_light_infantry',
            'rs_43rd_prijedor_motorized',
            'rs_22nd_krajina_infantry',
        ]);
        assert.equal(axis.minimum_forward_brigades, 2);

        const state = makeMinimalState();
        state.meta.turn = 30;
        const command = state.military.corps_command!.vrs_1st_krajina!;
        command.active_operations = [];
        command.queued_operations = ['Operation Donji Vakuf'];
        assert.equal(injectQueuedOperation(state, 'vrs_1st_krajina'), true);

        const injected = command.active_operations
            .find((candidate) => candidate.name === 'Operation Donji Vakuf');
        assert.ok(injected);
        const injectedAxis = injected.axes!.find((candidate) => candidate.axis_id === 'vlasic_pocket');
        assert.ok(injectedAxis);
        assert.equal(injectedAxis.minimum_forward_brigades, 2);
    });

    it('does not spend the 1992 Podrinje Sweep on the January Srebrenica high-water cell at Obadi', () => {
        const sweep = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Podrinje Sweep');
        assert.ok(sweep);
        const enclaveAxis = sweep.axes.find((axis) => axis.axis_id === 'srebrenica_ring');
        assert.ok(enclaveAxis);

        assert.ok(!enclaveAxis.objectives.includes('op:srebrenica:obadi'));
    });

    it('injects one active operation per corps and preserves current queue chains', () => {
        const state = makeMinimalState();
        injectPrePlannedOperations(state);

        assert.equal(state.military.corps_command?.vrs_herzegovina?.active_operations[0]?.name, 'Operation Visegrad');
        assert.deepEqual(state.military.corps_command?.vrs_herzegovina?.queued_operations, ['Operation Foca']);

        assert.equal(state.military.corps_command?.vrs_1st_krajina?.active_operations[0]?.name, 'Operation Prijedor');
        assert.deepEqual(
            state.military.corps_command?.vrs_1st_krajina?.queued_operations,
            ['Operation Corridor', 'Operation Jajce', 'Operation Donji Vakuf', 'Operation Bosanski Novi'],
        );

        assert.equal(
            state.military.corps_command?.vrs_2nd_krajina?.active_operations[0]?.name,
            'Bosanska Krupa Takeover',
        );
        assert.equal(
            state.military.corps_command?.vrs_2nd_krajina?.active_operations[0]?.minimum_viable_participants,
            1,
        );

        assert.equal(state.military.corps_command?.vrs_drina?.active_operations[0]?.name, 'Operation Drina');
        assert.deepEqual(state.military.corps_command?.vrs_drina?.queued_operations, ['Operation Podrinje Sweep', 'Operation Pracha River', 'Operation Zvezda 94']);

        assert.equal(state.military.corps_command?.hvo_southeast_herzegovina?.queued_operations?.[0], 'Operation Jackal');
    });

    // CONTRACT INVERTED 2026-08-31 (owner: "Auto-authorize. It should be the same as headless
    // calibration runs, which do run those ops."). This previously asserted that a player-faction
    // pre-planned operation is WITHHELD until the player authorizes it. Nothing in a headless or
    // LLM playthrough ever answers a review, so those operations never launched: measured as RS
    // over 40 turns, 9 authorizations unresolved and RS 50 OSIDs short of the calibration line.
    // The review is now born accepted and staff proceed under standing authorization.
    //
    // The mechanism keeps its teeth — see the decline test below. Only the DEFAULT moved.
    it('auto-authorizes player-faction pre-planned operations and records the receipt', () => {
        const state = makeMinimalState();
        state.meta.player_faction = 'RS' as FactionId;

        injectPrePlannedOperations(state);

        assert.equal(state.military.corps_command?.vrs_drina?.active_operations[0]?.name, 'Operation Drina');
        const review = state.meta.pending_proposal_reviews?.find((proposal) =>
            proposal.proposed_action === 'HISTORICAL_OP:preplanned:vrs_drina:Operation Drina'
        );
        assert.ok(review, 'the authorization receipt is still recorded for the president');
        assert.equal(review.faction, 'RS');
        assert.equal(review.domain, 'ops');
        assert.equal(review.accepted, true, 'standing authorization: born accepted');
        assert.equal(review.resolved_turn, state.meta.turn);
    });

    it('still honours an explicit decline and withholds the operation', () => {
        const state = makeMinimalState();
        state.meta.player_faction = 'RS' as FactionId;

        // A president who countermands BEFORE the operation is offered: pre-seed a declined
        // review. `ensureHistoricalOperationAuthorizationReview` returns 'declined' for it, and
        // pre_planned_operations defers on 'declined' exactly as it did on 'pending'.
        state.meta.pending_proposal_reviews = [{
            id: 'PROP_0_historical_op_preplanned_vrs_drina_operation_drina',
            turn: state.meta.turn,
            faction: 'RS' as FactionId,
            domain: 'ops',
            description: 'Operation Drina - declined by the president.',
            proposed_action: 'HISTORICAL_OP:preplanned:vrs_drina:Operation Drina',
            current_value: 'awaiting_authorization',
            proposed_value: 'authorize',
            accepted: false,
            resolved_turn: state.meta.turn,
        } as never];

        injectPrePlannedOperations(state);

        assert.equal(
            state.military.corps_command?.vrs_drina?.active_operations.length,
            0,
            'a declined operation must not launch',
        );
    });

    it('retains accepted authorization through temporary corps work and retries without reauthorization', async () => {
        const state = makeMinimalState();
        state.meta.player_faction = 'RS' as FactionId;
        const command = state.military.corps_command!.vrs_drina!;
        command.queued_operations = ['Operation Drina'];
        // Standing authorization: the operation injects immediately and the receipt is accepted.
        assert.equal(injectQueuedOperation(state, 'vrs_drina'), true);
        const review = state.meta.pending_proposal_reviews?.find((proposal) =>
            proposal.proposed_action === 'HISTORICAL_OP:preplanned:vrs_drina:Operation Drina'
        );
        assert.ok(review);
        assert.equal(review.accepted, true);

        // The first inject consumed the queue under standing authorization. Re-queue so the
        // retry sequence still exercises what this test protects: a RESOLVED authorization is
        // not revoked or re-prompted when a transient corps task blocks the injection.
        command.queued_operations = ['Operation Drina'];
        command.active_operations = [{
            name: 'Temporary Corps Task',
            type: 'sector_attack',
            phase: 'planning',
            is_pre_planned: true,
        } as any];
        state.meta.turn += 1;
        assert.equal(injectQueuedOperation(state, 'vrs_drina'), false);
        await applyAutonomyTransition(state);
        assert.equal(
            state.meta.pending_proposal_reviews?.find((proposal) => proposal.id === review.id)?.accepted,
            true,
        );

        command.active_operations = [];
        state.meta.turn += 1;
        assert.equal(injectQueuedOperation(state, 'vrs_drina'), true);
        assert.equal(command.active_operations[0]?.name, 'Operation Drina');

        state.meta.turn += 1;
        await applyAutonomyTransition(state);
        assert.equal(
            state.meta.pending_proposal_reviews?.find((proposal) => proposal.id === review.id)?.accepted,
            true,
            'resolved historical authorization remains a durable no-reprompt record',
        );
    });

    it('retains accepted authorization when a queued operation is permanently moot', async () => {
        const state = makeMinimalState();
        state.meta.player_faction = 'RS' as FactionId;
        const command = state.military.corps_command!.vrs_drina!;
        command.queued_operations = ['Operation Drina'];
        // Standing authorization: the operation injects immediately and the receipt is accepted.
        assert.equal(injectQueuedOperation(state, 'vrs_drina'), true);
        const review = state.meta.pending_proposal_reviews?.find((proposal) =>
            proposal.proposed_action === 'HISTORICAL_OP:preplanned:vrs_drina:Operation Drina'
        );
        assert.ok(review);
        assert.equal(review.accepted, true);

        const drina = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Drina')!;
        for (const objective of drina.axes.flatMap((axis) => axis.objectives)) {
            state.political.political_controllers![objective] = 'RS';
        }
        state.meta.turn += 1;
        assert.equal(injectQueuedOperation(state, 'vrs_drina'), false);
        assert.equal(command.queued_operations, undefined);

        await applyAutonomyTransition(state);
        assert.equal(
            state.meta.pending_proposal_reviews?.find((proposal) => proposal.id === review.id)?.accepted,
            true,
        );
    });

    it('normalizes baked startup snapshots into ACCEPTED authorization receipts and keeps the operations live', () => {
        const state = makeMinimalState();
        injectPrePlannedOperations(state);
        state.meta.player_faction = 'RS' as FactionId;

        deferUnauthorizedHistoricalOperationsForPlayer(state);

        // Under standing authorization the normalization records the receipt and RETAINS the
        // operation, so a selected player faction opens the war with the same slate the
        // calibration line runs. Previously both corps were emptied and the queue deleted.
        assert.ok((state.military.corps_command?.vrs_drina?.active_operations.length ?? 0) > 0);
        assert.ok((state.military.corps_command?.vrs_herzegovina?.active_operations.length ?? 0) > 0);
        assert.ok(
            state.meta.pending_proposal_reviews?.some((proposal) =>
                proposal.proposed_action === 'HISTORICAL_OP:preplanned:vrs_drina:Operation Drina'
            ),
            'startup Drina operation should be converted into a presidential authorization review'
        );
        assert.ok(
            !state.meta.pending_proposal_reviews?.some((proposal) =>
                proposal.proposed_action === 'HISTORICAL_OP:preplanned:vrs_herzegovina:Operation Foca'
            ),
            'normalization must not expose the future same-corps queued operation'
        );
    });

    it('skips scenario-start completed pre-planned operations and asks the player for the next live operation', () => {
        const state = makeMinimalState();
        state.meta.player_faction = 'RS' as FactionId;
        const visegrad = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Visegrad');
        assert.ok(visegrad);
        for (const objective of visegrad!.axes.flatMap((axis) => axis.objectives)) {
            state.political.political_controllers![objective] = 'RS';
        }

        injectPrePlannedOperations(state);

        const command = state.military.corps_command!.vrs_herzegovina!;
        assert.equal(command.active_operations.some((op) => op.name === 'Operation Visegrad'), false);
        assert.ok(
            state.meta.pending_proposal_reviews?.some((proposal) =>
                proposal.proposed_action === 'HISTORICAL_OP:preplanned:vrs_herzegovina:Operation Foca'
            ),
            'the first live Herzegovina operation should require authorization'
        );
        assert.ok(
            !state.meta.pending_proposal_reviews?.some((proposal) =>
                proposal.proposed_action === 'HISTORICAL_OP:preplanned:vrs_herzegovina:Operation Visegrad'
            ),
            'already-achieved setup operations must not be offered for player authorization'
        );
        assert.ok(
            !(state.military.op_injection_warnings ?? []).some((warning) =>
                warning.op_name === 'Operation Visegrad' && warning.severity === 'error'
            ),
            'already-achieved setup operations must not produce an op_empty injection error'
        );
        assert.ok(
            state.military.preplanned_operations_satisfied_by_start?.some((entry) =>
                entry.corps_id === 'vrs_herzegovina' && entry.operation_name === 'Operation Visegrad'
            ),
            'scenario-start completed operations should be available to later chain triggers without fake AARs'
        );
    });

    it('anchors injected operations to the primary sector of their participating brigades', () => {
        const state = makeMinimalState();
        injectPrePlannedOperations(state);

        const koridor = state.military.corps_command?.vrs_east_bosnian?.active_operations[0];
        const drina = state.military.corps_command?.vrs_drina?.active_operations[0];
        const prijedor = state.military.corps_command?.vrs_1st_krajina?.active_operations[0];

        assert.equal(koridor?.sector_id, 'sector:vrs_east_bosnian:0');
        assert.equal(drina?.sector_id, 'sector:vrs_drina:0');
        assert.equal(prijedor?.sector_id, 'sector:vrs_1st_krajina:0');
    });

    it('keeps multi-axis structure and phantom participation intact', () => {
        const state = makeMinimalState();
        injectPrePlannedOperations(state);

        const koridor = state.military.corps_command?.vrs_east_bosnian?.active_operations[0];
        assert.ok(koridor?.axes);
        assert.equal(koridor!.axes!.length, 2);
        assert.equal(koridor!.axes![0]!.axis_id, 'brcko_corridor');
        assert.equal(koridor!.axes![1]!.axis_id, 'posavina_flank');
        assert.ok(koridor!.participating_brigades.includes('jna_17th_corps_tg'));

        const prsten = state.military.corps_command?.vrs_sarajevo_romanija?.active_operations[0];
        assert.ok(prsten?.participating_brigades.includes('jna_4th_corps_tg'));
    });

    it('keeps Operation Koridor on an explicit corridor-breaking contract', () => {
        const koridor = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Koridor');
        assert.ok(koridor);
        assert.equal(koridor!.min_attack_outcome, 'repulsed');
        assert.equal(koridor!.planning_duration, 9);
    });

    it('lists the contested brcko_corridor objectives in stable alphabetical order (n140 dropped op:brcko:brcko)', () => {
        const koridor = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Koridor');
        assert.ok(koridor);
        const brckoAxis = koridor!.axes.find((axis) => axis.axis_id === 'brcko_corridor');
        assert.ok(brckoAxis, 'brcko_corridor axis must exist');
        // n140 (commit 7ce01a9e) deliberately removed op:brcko:brcko: Brčko-city is RS-held
        // at scenario start, so as a capture objective it was a friendly-skipped no-op.
        // The axis now drives the two contested targets only.
        assert.deepEqual(
            brckoAxis!.objectives,
            ['op:brcko:krepsic', 'op:brcko:skakava_donja'],
            'brcko_corridor must target only the two contested OSIDs (no op:brcko:brcko)',
        );
        assert.ok(
            !brckoAxis!.objectives.includes('op:brcko:brcko'),
            'op:brcko:brcko must remain dropped (RS-held at start, no-op as a capture objective)',
        );
        // Stable alphabetical ordering — ensures deterministic axis-objective iteration
        const sorted = [...brckoAxis!.objectives].sort();
        assert.deepEqual(
            brckoAxis!.objectives,
            sorted,
            'brcko_corridor objectives must remain in stable alphabetical order',
        );
    });

    it('filters already-controlled objectives without dropping viable axes', () => {
        const state = makeMinimalState();
        state.political.political_controllers!['op:zvornik:zvornik'] = 'RS';
        state.political.political_controllers!['op:zvornik:novo_selo'] = 'RS';

        injectPrePlannedOperations(state);

        const drina = state.military.corps_command?.vrs_drina?.active_operations[0];
        const zvornikAxis = drina?.axes?.find((axis) => axis.axis_id === 'zvornik_sweep');
        assert.ok(zvornikAxis);
        assert.ok(!zvornikAxis!.objectives.includes('op:zvornik:zvornik'));
        assert.ok(!zvornikAxis!.objectives.includes('op:zvornik:novo_selo'));
        assert.ok(zvornikAxis!.objectives.length > 0);
    });

    it('does not emit brigade-missing warnings for deferred operations before available_from', () => {
        const state = makeMinimalState();
        delete state.military.formations['hvo_stola_brigade'];

        injectPrePlannedOperations(state);

        const warnings = state.military.op_injection_warnings ?? [];
        assert.ok(
            !warnings.some((warning) => warning.op_name === 'Operation Jackal'),
            'deferred Operation Jackal warnings should not be emitted before available_from'
        );
    });

    it('skips pre-planned injection entirely when the state has no active brigades', () => {
        const state = makeMinimalState();
        state.military.formations = {};

        injectPrePlannedOperations(state);

        const commands = Object.values(state.military.corps_command ?? {});
        assert.ok(commands.every((cmd) => (cmd.active_operations?.length ?? 0) === 0));
        assert.equal(state.military.op_injection_warnings?.length ?? 0, 0);
    });

    it('still validates queued operations at runtime when brigades are truly missing', () => {
        const state = makeMinimalState();
        state.meta.turn = 8;
        delete state.military.formations['rs_gacko_brigade'];
        state.military.corps_command!.vrs_herzegovina!.queued_operations = ['Operation Foca'];

        const injected = injectQueuedOperation(state, 'vrs_herzegovina');

        assert.equal(injected, true);
        const warnings = state.military.op_injection_warnings ?? [];
        assert.ok(
            warnings.some((warning) =>
                warning.op_name === 'Operation Foca' &&
                warning.check === 'brigade_missing' &&
                warning.detail.includes('rs_gacko_brigade')
            ),
            'queued Foca injection should still warn about truly missing brigades'
        );
    });

    it('does not let a concurrent probe erase an objective from a queued historical operation', () => {
        const state = makeMinimalState();
        state.meta.turn = 16;
        state.political.political_controllers!['op:derventa:derventa_2'] = 'HRHB';
        const command = state.military.corps_command!.vrs_1st_krajina!;
        command.active_operations = [{
            name: 'probe_vrs_1st_krajina_t14',
            type: 'probe',
            phase: 'execution',
            started_turn: 14,
            phase_started_turn: 15,
            participating_brigades: ['rs_5th_kozara_light_infantry'],
            objectives: ['op:derventa:derventa_2'],
            current_objective_index: 0,
            momentum: 0,
            failure_count: 0,
            consecutive_failures_on_current: 0,
        } as any];
        command.queued_operations = ['Operation Corridor'];

        const firstAttempt = injectQueuedOperation(state, 'vrs_1st_krajina');

        assert.equal(firstAttempt, false);
        assert.deepEqual(command.queued_operations, ['Operation Corridor']);
        command.active_operations = [];

        const injected = injectQueuedOperation(state, 'vrs_1st_krajina');
        assert.equal(injected, true);
        const corridor = command.active_operations.find((op) => op.name === 'Operation Corridor');
        assert.ok(corridor);
        assert.ok(
            corridor!.axes?.some((axis) => axis.objectives.includes('op:derventa:derventa_2')),
            'a non-capturing probe must not permanently strip Derventa from Operation Corridor',
        );
    });

    it('injects a queued player-faction operation under standing authorization', () => {
        const state = makeMinimalState();
        state.meta.turn = 8;
        state.meta.player_faction = 'RS' as FactionId;
        const command = state.military.corps_command!.vrs_herzegovina!;
        command.queued_operations = ['Operation Foca'];

        const first = injectQueuedOperation(state, 'vrs_herzegovina');

        // Standing authorization: injects on the first attempt, receipt recorded as accepted.
        assert.equal(first, true);
        const review = state.meta.pending_proposal_reviews?.find((proposal) =>
            proposal.proposed_action === 'HISTORICAL_OP:preplanned:vrs_herzegovina:Operation Foca'
        );
        assert.ok(review);
        assert.equal(review.accepted, true);
        assert.equal(command.active_operations[0]?.name, 'Operation Foca');
        assert.deepEqual(command.queued_operations, undefined);
    });

    it('does not bypass queued follow-ons or re-offer completed player pre-planned operations', () => {
        const state = makeMinimalState();
        state.meta.player_faction = 'RS' as FactionId;

        injectPrePlannedOperations(state, undefined, { faction: 'RS' });
        const prijedorReview = state.meta.pending_proposal_reviews?.find((proposal) =>
            proposal.proposed_action === 'HISTORICAL_OP:preplanned:vrs_1st_krajina:Operation Prijedor'
        );
        assert.ok(prijedorReview);
        prijedorReview!.accepted = true;
        prijedorReview!.resolved_turn = state.meta.turn;
        injectPrePlannedOperations(state, undefined, { faction: 'RS' });

        const command = state.military.corps_command!.vrs_1st_krajina!;
        assert.equal(command.active_operations[0]?.name, 'Operation Prijedor');
        assert.deepEqual(command.queued_operations, ['Operation Corridor', 'Operation Jajce', 'Operation Donji Vakuf', 'Operation Bosanski Novi']);

        command.active_operations = [];
        state.operation_history = [{
            corps_id: 'vrs_1st_krajina',
            operation_name: 'Operation Prijedor',
            ended_turn: 7,
            outcome: 'success',
        } as any];
        state.meta.pending_proposal_reviews = [];

        injectPrePlannedOperations(state, undefined, { faction: 'RS' });

        assert.equal(
            command.active_operations.some((op) => op.name === 'Operation Corridor'),
            false,
            'scenario-start injector must not bypass the queued-operation owner',
        );
        assert.ok(
            !state.meta.pending_proposal_reviews?.some((proposal) =>
                proposal.proposed_action === 'HISTORICAL_OP:preplanned:vrs_1st_krajina:Operation Prijedor'
            ),
            'completed Prijedor must not be re-offered',
        );

        // The queued-operation OWNER still owns the injection — that is what the assertion above
        // protects, and it is unchanged. What moved is the authorization default: the follow-on
        // now injects under standing authorization instead of waiting on a prompt, so the queue
        // advances by exactly one and Corridor's receipt is recorded accepted.
        const queuedAttempt = injectQueuedOperation(state, 'vrs_1st_krajina');
        assert.equal(queuedAttempt, true);
        const corridorReview = state.meta.pending_proposal_reviews?.find((proposal) =>
            proposal.proposed_action === 'HISTORICAL_OP:preplanned:vrs_1st_krajina:Operation Corridor'
        );
        assert.ok(corridorReview);
        assert.equal(corridorReview.accepted, true);
        assert.deepEqual(command.queued_operations, ['Operation Jajce', 'Operation Donji Vakuf', 'Operation Bosanski Novi']);
    });

    it('keeps a queued operation queued when live operations already claim every objective', () => {
        const state = makeMinimalState();
        state.meta.turn = 8;
        state.military.corps_command!.vrs_herzegovina!.queued_operations = ['Operation Foca'];
        state.military.corps_command!.vrs_herzegovina!.active_operations = [{
            name: 'Blocking Op',
            type: 'sector_attack',
            phase: 'planning',
            participating_brigades: ['rs_foa_brigade'],
            objectives: [
                'op:foca:patkovina',
                'op:foca:prevrac',
                'op:gorazde:kolovarice',
                'op:cajnice:batotici',
                'op:foca:brusna_2',
                'op:cajnice:miljeno_2',
                'op:cajnice:todorovici',
                'op:gorazde:podkozara_donja_2',
                'op:kalinovik:vlaholje',
                'op:kalinovik:golubici_2',
                'op:kalinovik:sela_2',
                'op:konjic:glavaticevo_2',
            ],
            current_objective_index: 0,
        } as any];

        const injected = injectQueuedOperation(state, 'vrs_herzegovina');

        assert.equal(injected, false);
        assert.deepEqual(state.military.corps_command!.vrs_herzegovina!.queued_operations, ['Operation Foca']);
        assert.equal(
            state.military.corps_command!.vrs_herzegovina!.active_operations.filter((op) => op.name === 'Operation Foca').length,
            0,
        );
    });

    it('does not inject a queued operation when fewer than two viable participants remain', () => {
        const state = makeMinimalState();
        state.meta.turn = 8;
        state.military.corps_command!.vrs_herzegovina!.queued_operations = ['Operation Foca'];
        state.military.formations['rs_bilea_brigade']!.personnel = 300;
        state.military.formations['rs_gacko_brigade']!.personnel = 300;
        state.military.formations['rs_kalinovik_brigade']!.personnel = 300;
        state.military.formations['rs_ajnie_brigade']!.personnel = 300;
        state.military.formations['rs_visegrad_brigade']!.personnel = 300;
        state.military.formations['jna_kalinovik_to_tg']!.status = 'inactive';

        const injected = injectQueuedOperation(state, 'vrs_herzegovina');

        assert.equal(injected, false);
        assert.deepEqual(state.military.corps_command!.vrs_herzegovina!.queued_operations, ['Operation Foca']);
        assert.ok(
            (state.military.op_injection_warnings ?? []).some((warning) =>
                warning.op_name === 'Operation Foca' &&
                warning.check === 'participants_below_attack_floor'
            ),
            'queued operation should leave a typed non-consuming blocker when viable participants are below launch floor'
        );
        assert.equal(
            state.military.corps_command!.vrs_herzegovina!.active_operations.filter((op) => op.name === 'Operation Foca').length,
            0,
        );
    });

    describe('PK5 bounded queue skip', () => {
        const brigadesOf = (name: string) =>
            new Set(_ALL_PRE_PLANNED.find((def) => def.name === name)!.axes.flatMap((axis) => axis.brigades));
        const weaken = (state: ReturnType<typeof makeMinimalState>, ids: Set<string>) => {
            for (const id of ids) {
                const formation = state.military.formations[id];
                if (formation) formation.personnel = 300;
            }
        };
        const skipWarnings = (state: ReturnType<typeof makeMinimalState>) =>
            (state.military.op_injection_warnings ?? []).filter((w) => w.check === 'queue_head_skipped');

        it('steps past a short head for a dated op behind it with its own roster, and keeps the head queued', () => {
            const state = makeMinimalState();
            state.meta.turn = 85;
            const command = state.military.corps_command!.arbih_3rd_corps!;
            command.active_operations = [];
            command.queued_operations = ['Central Bosnia Counteroffensive', 'Vareš November Offensive'];
            const head = brigadesOf('Central Bosnia Counteroffensive');
            const behind = brigadesOf('Vareš November Offensive');
            assert.equal([...head].filter((id) => behind.has(id)).length, 0, 'fixture: the two ops share no brigade');
            weaken(state, head);

            const injected = injectQueuedOperation(state, 'arbih_3rd_corps');

            assert.equal(injected, true);
            assert.equal(command.active_operations[0]?.name, 'Vareš November Offensive');
            assert.deepEqual(command.queued_operations, ['Central Bosnia Counteroffensive']);
            const skips = skipWarnings(state);
            assert.equal(skips.length, 1);
            assert.equal(skips[0]!.op_name, 'Central Bosnia Counteroffensive');
            assert.match(skips[0]!.detail, /viable participant/);
            assert.match(skips[0]!.detail, /Vareš November Offensive/);
        });

        it('never lets an undated chain member jump the 1KK queue (n1145 regression)', () => {
            const state = makeMinimalState();
            state.meta.turn = 10;
            const command = state.military.corps_command!.vrs_1st_krajina!;
            command.active_operations = [];
            command.queued_operations = ['Operation Corridor', 'Operation Jajce', 'Operation Donji Vakuf', 'Operation Bosanski Novi'];
            weaken(state, brigadesOf('Operation Corridor'));

            const injected = injectQueuedOperation(state, 'vrs_1st_krajina');

            assert.equal(injected, false);
            assert.equal(command.active_operations.length, 0);
            assert.deepEqual(command.queued_operations, ['Operation Corridor', 'Operation Jajce', 'Operation Donji Vakuf', 'Operation Bosanski Novi']);
            assert.equal(skipWarnings(state).length, 0);
        });

        it('does not promote a dated op that draws on the short head\'s roster', () => {
            const state = makeMinimalState();
            state.meta.turn = 70;
            const command = state.military.corps_command!.vrs_sarajevo_romanija!;
            command.active_operations = [];
            command.queued_operations = ['Operation Kijevo', 'Operation Lukavac 93'];
            const kijevo = brigadesOf('Operation Kijevo');
            const lukavac = brigadesOf('Operation Lukavac 93');
            const shared = [...kijevo].filter((id) => lukavac.has(id));
            assert.ok(shared.length > 0, 'fixture: the two ops share a brigade');
            // Kijevo short: all but one of its brigades understrength. Lukavac keeps enough of its own.
            weaken(state, new Set([...kijevo].slice(1)));

            const injected = injectQueuedOperation(state, 'vrs_sarajevo_romanija');

            assert.equal(injected, false);
            assert.equal(command.active_operations.length, 0);
            assert.deepEqual(command.queued_operations, ['Operation Kijevo', 'Operation Lukavac 93']);
            assert.equal(skipWarnings(state).length, 0);
        });

        it('does not skip when nothing behind the short head is admissible', () => {
            const state = makeMinimalState();
            state.meta.turn = 18;
            state.meta.turn = 85;
            const command = state.military.corps_command!.arbih_3rd_corps!;
            command.active_operations = [];
            command.queued_operations = ['Central Bosnia Counteroffensive', 'Vareš November Offensive'];
            weaken(state, brigadesOf('Central Bosnia Counteroffensive'));
            weaken(state, brigadesOf('Vareš November Offensive'));

            const injected = injectQueuedOperation(state, 'arbih_3rd_corps');

            assert.equal(injected, false);
            assert.deepEqual(command.queued_operations, ['Central Bosnia Counteroffensive', 'Vareš November Offensive']);
            assert.equal(command.active_operations.length, 0);
            assert.equal(skipWarnings(state).length, 0);
        });

        it('does not skip to an op the player has not authorized', () => {
            const state = makeMinimalState();
            state.meta.turn = 85;
            state.meta.player_faction = 'RBiH';
            state.meta.pending_proposal_reviews = [{
                id: 'PROP_84_historical_op_preplanned_arbih_3rd_corps_vares_november_offensive',
                turn: 84,
                faction: 'RBiH',
                domain: 'ops',
                description: 'Vareš November Offensive - declined.',
                proposed_action: 'HISTORICAL_OP:preplanned:arbih_3rd_corps:Vareš November Offensive',
                current_value: 'awaiting_authorization',
                proposed_value: 'authorize',
                accepted: false,
                resolved_turn: 84,
            } as any];
            const command = state.military.corps_command!.arbih_3rd_corps!;
            command.active_operations = [];
            command.queued_operations = ['Central Bosnia Counteroffensive', 'Vareš November Offensive'];
            weaken(state, brigadesOf('Central Bosnia Counteroffensive'));

            injectQueuedOperation(state, 'arbih_3rd_corps');

            assert.equal(command.active_operations.filter((op) => op.name === 'Vareš November Offensive').length, 0);
            assert.equal(skipWarnings(state).length, 0);
        });
    });

    it('injects Operation Corridor after Operation Prijedor leaves slot 0 and preserves the remaining 1KK queue', () => {
        const state = makeMinimalState();
        state.meta.turn = 10;
        const command = state.military.corps_command!.vrs_1st_krajina!;
        command.active_operations = [];
        command.queued_operations = ['Operation Corridor', 'Operation Jajce', 'Operation Donji Vakuf', 'Operation Bosanski Novi'];

        const injected = injectQueuedOperation(state, 'vrs_1st_krajina');

        assert.equal(injected, true);
        assert.equal(command.active_operations[0]?.name, 'Operation Corridor');
        assert.deepEqual(command.queued_operations, ['Operation Jajce', 'Operation Donji Vakuf', 'Operation Bosanski Novi']);
    });

    it('preserves unrelated transit while injecting the remaining viable operation axes', () => {
        const state = makeMinimalState();
        state.meta.turn = 18;
        const command = state.military.corps_command!.vrs_1st_krajina!;
        command.active_operations = [];
        command.queued_operations = ['Operation Jajce'];
        const jajce = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Jajce')!;
        const southBrigade = jajce.axes.find((axis) => axis.axis_id === 'vrbas_south')!.brigades[0]!;
        const transit = {
            status: 'in_transit' as const,
            stance: 'column' as const,
            destination_sids: ['op:test:unrelated'],
            turns_remaining: 4,
        };
        const order = {
            stance: 'column' as const,
            destination_sids: ['op:test:unrelated'],
        };
        state.military.brigade_movement_state = { [southBrigade]: structuredClone(transit) };
        state.military.brigade_movement_orders = { [southBrigade]: structuredClone(order) };

        const injected = injectQueuedOperation(state, 'vrs_1st_krajina');

        assert.equal(injected, true);
        const operation = command.active_operations.find((op) => op.name === 'Operation Jajce');
        assert.ok(operation);
        assert.equal(
            operation!.planning_duration,
            4,
            'an unauthored pre-planned duration must persist the longest-axis march buffer',
        );
        assert.deepEqual(
            [...operation!.participating_brigades].sort(),
            // calib2 p1 (a94c6b412) added the 17th Kljuc; the authored order is no longer sorted.
            [...jajce.axes.find((axis) => axis.axis_id === 'vrbas_west')!.brigades].sort(),
        );
        assert.deepEqual(state.military.brigade_movement_state?.[southBrigade], transit);
        assert.deepEqual(state.military.brigade_movement_orders?.[southBrigade], order);

        for (const brigadeId of operation!.participating_brigades) {
            state.military.formations[brigadeId]!.location_osid = 'op:test:far_from_jajce';
        }
        state.political.political_controllers!['op:test:far_from_jajce'] = 'RS';
        state.meta.turn = 22;
        advanceSectorOffensives(state, null);
        assert.equal(
            operation!.phase,
            'planning',
            'the persisted four-turn window must prevent former one-turn early invalidation',
        );
    });

    it('reclaims bot-discretionary transit when its queued historical operation injects', () => {
        const state = makeMinimalState();
        state.meta.turn = 18;
        const command = state.military.corps_command!.vrs_1st_krajina!;
        command.active_operations = [];
        command.queued_operations = ['Operation Jajce'];
        const jajce = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Jajce')!;
        const southBrigade = jajce.axes.find((axis) => axis.axis_id === 'vrbas_south')!.brigades[0]!;
        state.military.brigade_movement_state = {
            [southBrigade]: {
                status: 'in_transit',
                stance: 'column',
                destination_sids: ['op:test:unrelated'],
                turns_remaining: 4,
                owner: 'bot_discretionary',
            },
        };
        state.military.brigade_movement_orders = {
            [southBrigade]: {
                stance: 'column',
                destination_sids: ['op:test:unrelated'],
                owner: 'bot_discretionary',
            },
        };

        assert.equal(injectQueuedOperation(state, 'vrs_1st_krajina'), true);

        const operation = command.active_operations.find((op) => op.name === 'Operation Jajce');
        assert.ok(operation);
        assert.equal(operation.participating_brigades.includes(southBrigade), true);
        assert.equal(operation.axes?.some((axis) => axis.axis_id === 'vrbas_south'), true);
        assert.equal(state.military.brigade_movement_state?.[southBrigade], undefined);
        assert.equal(state.military.brigade_movement_orders?.[southBrigade], undefined);
    });

    it('does not reclaim bot transit still committed to another active operation', () => {
        const state = makeMinimalState();
        state.meta.turn = 18;
        const command = state.military.corps_command!.vrs_1st_krajina!;
        const jajce = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Jajce')!;
        const southBrigade = jajce.axes.find((axis) => axis.axis_id === 'vrbas_south')!.brigades[0]!;
        const existingOperation: CorpsOperation = {
            name: 'Existing bot operation',
            type: 'probe',
            phase: 'execution',
            started_turn: 17,
            phase_started_turn: 17,
            participating_brigades: [southBrigade],
            objectives: ['op:test:other'],
        };
        command.active_operations = [existingOperation];
        command.queued_operations = ['Operation Jajce'];
        const transit = {
            status: 'in_transit' as const,
            stance: 'column' as const,
            destination_sids: ['op:test:other'],
            turns_remaining: 2,
            owner: 'bot_discretionary' as const,
        };
        state.military.brigade_movement_state = { [southBrigade]: structuredClone(transit) };

        assert.equal(injectQueuedOperation(state, 'vrs_1st_krajina'), true);
        assert.deepEqual(state.military.brigade_movement_state?.[southBrigade], transit);
        assert.equal(
            command.active_operations.find((op) => op.name === 'Operation Jajce')
                ?.participating_brigades.includes(southBrigade),
            false,
        );
    });

    it('does not mutate movement records when queued injection has no uncommitted participants', () => {
        const state = makeMinimalState();
        state.meta.turn = 18;
        const command = state.military.corps_command!.vrs_1st_krajina!;
        command.active_operations = [];
        command.queued_operations = ['Operation Jajce'];
        const jajce = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Jajce')!;
        const participantIds = jajce.axes.flatMap((axis) => axis.brigades);
        state.military.brigade_movement_state = Object.fromEntries(participantIds.map((brigadeId) => [brigadeId, {
            status: 'in_transit',
            stance: 'column',
            destination_sids: [`op:test:${brigadeId}`],
            turns_remaining: 4,
        }]));
        state.military.brigade_movement_orders = Object.fromEntries(participantIds.map((brigadeId) => [brigadeId, {
            stance: 'column',
            destination_sids: [`op:test:${brigadeId}`],
        }]));
        const movementBefore = structuredClone(state.military.brigade_movement_state);
        const ordersBefore = structuredClone(state.military.brigade_movement_orders);

        assert.equal(injectQueuedOperation(state, 'vrs_1st_krajina'), false);
        assert.deepEqual(state.military.brigade_movement_state, movementBefore);
        assert.deepEqual(state.military.brigade_movement_orders, ordersBefore);
        assert.deepEqual(command.queued_operations, ['Operation Jajce']);
    });

    it('keeps understrength authored Corridor formations in planning without counting them toward injection viability', () => {
        const state = makeMinimalState();
        state.meta.turn = 10;
        const command = state.military.corps_command!.vrs_1st_krajina!;
        command.active_operations = [];
        command.queued_operations = ['Operation Corridor'];
        const forwardIds = new Set(['rs_27th_derventa_motorized', 'rs_16th_krajina_motorized']);
        const corridor = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Corridor')!;
        for (const brigadeId of corridor.axes.flatMap((axis) => axis.brigades)) {
            const formation = state.military.formations[brigadeId]!;
            formation.personnel = forwardIds.has(brigadeId) ? 1000 : 300;
        }
        state.military.formations['rs_27th_derventa_motorized']!.location_osid = 'op:derventa:cerani_2';
        state.military.formations['rs_16th_krajina_motorized']!.location_osid = 'op:derventa:lug';

        const injected = injectQueuedOperation(state, 'vrs_1st_krajina', new Map());

        assert.equal(injected, true);
        const operation = command.active_operations.find((op) => op.name === 'Operation Corridor');
        assert.ok(operation);
        assert.deepEqual(
            [...operation!.participating_brigades].sort(),
            corridor.axes.flatMap((axis) => axis.brigades).sort(),
        );
    });

    it('gives Operation Corridor eight turns to stage its east-axis brigades', () => {
        const corridor = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Corridor');

        assert.ok(corridor);
        assert.equal(corridor!.planning_duration, 8);
    });

    it('stages all six Corridor east-axis brigades across the duration-minus-one movement budget', () => {
        const state = makeMinimalState();
        state.meta.turn = 10;
        const command = state.military.corps_command!.vrs_1st_krajina!;
        command.active_operations = [];
        command.queued_operations = ['Operation Corridor'];

        const corridor = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Corridor')!;
        const eastAxis = corridor.axes.find((axis) => axis.axis_id === 'corridor_east')!;
        const staging = eastAxis.staging_osid ?? corridor.staging_osid;
        const route = [
            'op:test:corridor_east_start',
            'op:test:corridor_route_1',
            'op:test:corridor_route_2',
            'op:test:corridor_route_3',
            'op:test:corridor_route_4',
            'op:test:corridor_route_5',
            'op:test:corridor_route_6',
            staging,
        ];
        const adjacency = new Map<string, string[]>();
        for (let i = 0; i < route.length; i++) {
            adjacency.set(route[i]!, [route[i - 1], route[i + 1]].filter((osid): osid is string => osid !== undefined));
            state.political.political_controllers![route[i]!] = 'RS';
        }
        for (const brigadeId of eastAxis.brigades) {
            state.military.formations[brigadeId]!.location_osid = route[0];
        }

        const injected = injectQueuedOperation(state, 'vrs_1st_krajina', adjacency as any);

        assert.equal(injected, true);
        const operation = command.active_operations.find((op) => op.name === 'Operation Corridor');
        assert.ok(operation);
        const injectedEastAxis = operation!.axes?.find((axis) => axis.axis_id === 'corridor_east');
        assert.deepEqual(injectedEastAxis?.assigned_brigades, eastAxis.brigades);
    });

    it('injects Operation Donji Vakuf without the removed prusac_local axis', () => {
        const state = makeMinimalState();
        state.meta.turn = 27;
        const command = state.military.corps_command!.vrs_1st_krajina!;
        command.active_operations = [];
        command.queued_operations = ['Operation Donji Vakuf'];

        const donjiVakuf = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Donji Vakuf')!;
        const sweep = donjiVakuf.axes.find((axis) => axis.axis_id === 'donji_vakuf_sweep')!;
        const staging = sweep.staging_osid ?? donjiVakuf.staging_osid;
        const route = [
            'op:test:displaced_31st_start',
            'op:test:displaced_31st_route_1',
            'op:test:displaced_31st_route_2',
            'op:test:displaced_31st_route_3',
            'op:test:displaced_31st_route_4',
            'op:test:displaced_31st_route_5',
            staging,
        ];
        const adjacency = new Map<string, string[]>();
        for (let i = 0; i < route.length; i++) {
            adjacency.set(route[i]!, [route[i - 1], route[i + 1]].filter((osid): osid is string => osid !== undefined));
            state.political.political_controllers![route[i]!] = 'RS';
        }
        state.military.formations.rs_16th_krajina_motorized!.location_osid = route[0];

        const injected = injectQueuedOperation(state, 'vrs_1st_krajina', adjacency as any);

        assert.equal(injected, true);
        const operation = command.active_operations.find((op) => op.name === 'Operation Donji Vakuf');
        assert.ok(operation);
        const injectedSweep = operation!.axes?.find((axis) => axis.axis_id === 'donji_vakuf_sweep');
        assert.ok(injectedSweep);
        assert.ok(injectedSweep!.assigned_brigades.includes('rs_16th_krajina_motorized'));
        // The 19th and 31st are no longer authored participants.
        assert.ok(!operation!.participating_brigades.includes('rs_19th_krajina_light_infantry'));
        assert.ok(!operation!.participating_brigades.includes('rs_31st_light_infantry'));
    });

    it('pre-stages the Donji Vakuf follow-through force before its queued slot opens', () => {
        const state = makeMinimalState();
        state.meta.turn = 21;
        state.meta.player_faction = 'RBiH';
        state.military.formations.rs_16th_krajina_motorized!.location_osid = 'op:test:remote_16th';

        prestageDeferredPrePlannedElites(state);

        const definition = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Donji Vakuf');
        assert.equal(definition?.prestage_from, 21);
        assert.equal(
            state.military.formations.rs_16th_krajina_motorized!.location_osid,
            'op:test:remote_16th',
            'pre-staging must issue a march rather than teleporting the formation',
        );
        assert.deepEqual(
            state.military.brigade_movement_orders?.rs_16th_krajina_motorized,
            {
                destination_sids: ['op:sipovo:pribeljci_2'],
                stance: 'column',
                owner: 'authored_preplanned',
            },
        );
        // The 19th and 31st are no longer authored participants; no march orders for them.
        assert.equal(state.military.brigade_movement_orders?.rs_19th_krajina_light_infantry, undefined);
        assert.equal(state.military.brigade_movement_orders?.rs_31st_light_infantry, undefined);

        state.military.brigade_movement_state = {
            ...(state.military.brigade_movement_state ?? {}),
            rs_16th_krajina_motorized: {
                status: 'in_transit',
                destination_sids: ['op:test:other_authored_commitment'],
                owner: 'authored_preplanned',
            } as any,
        };
        prestageDeferredPrePlannedElites(state);
        assert.deepEqual(
            state.military.brigade_movement_state!.rs_16th_krajina_motorized.destination_sids,
            ['op:test:other_authored_commitment'],
            'a live non-discretionary movement commitment must not be stolen',
        );
    });

    it('pre-stages the existing KRUG roster only from turn 14 without teleporting', () => {
        const state = makeMinimalState();
        state.meta.player_faction = 'RS';
        state.meta.turn = 13;
        const command = state.military.corps_command!.arbih_1st_corps!;
        command.active_operations = [];
        command.queued_operations = ['Operation Circle'];
        // The Trnovo concentration experiment now queues from turn 7 and shares
        // the 831st. Mark it resolved so this KRUG timing test isolates Circle's
        // own prestage window instead of testing two overlapping plans.
        state.operation_history = [{
            corps_id: 'arbih_1st_corps',
            operation_name: 'Trnovo Eastern Counterattack (Model)',
            ended_turn: 0,
            outcome: 'success',
        } as any];
        const remoteLocations: Record<string, string> = {
            arbih_801st_light: 'op:test:circle_remote_801',
            arbih_802nd_light: 'op:test:circle_remote_802',
            arbih_831st_drina_lineage: 'op:test:circle_remote_831',
        };
        state.military.formations!.arbih_801st_light!.location_osid = 'op:test:circle_remote_801';
        state.military.formations!.arbih_802nd_light!.location_osid = 'op:test:circle_remote_802';
        state.military.formations!.arbih_831st_drina_lineage!.location_osid = 'op:test:circle_remote_831';

        prestageDeferredPrePlannedElites(state);
        for (const brigadeId of Object.keys(remoteLocations).sort()) {
            assert.equal(state.military.brigade_movement_orders?.[brigadeId], undefined);
            assert.equal(state.military.formations![brigadeId]!.location_osid, remoteLocations[brigadeId]);
        }

        state.meta.turn = 14;
        prestageDeferredPrePlannedElites(state);

        const definition = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Circle');
        assert.equal(definition?.prestage_from, 14);
        for (const brigadeId of Object.keys(remoteLocations).sort()) {
            assert.equal(
                state.military.formations![brigadeId]!.location_osid,
                remoteLocations[brigadeId],
                'pre-staging must issue a march rather than teleporting the formation',
            );
            assert.deepEqual(
                state.military.brigade_movement_orders?.[brigadeId],
                {
                    destination_sids: ['op:gorazde:osjecani_2'],
                    stance: 'column',
                    owner: 'authored_preplanned',
                },
            );
        }
        assert.equal(command.active_operations.some((active) => active.name === 'Operation Circle'), false);
        assert.equal(definition?.available_from, 18);
    });

    it('retains a bot-prestaged arrived roster while its unchanged queue waits', () => {
        const state = makeMinimalState();
        state.meta.player_faction = 'RS';
        for (const corpsId of Object.keys(state.military.corps_command ?? {})) {
            state.military.corps_command![corpsId]!.queued_operations = [];
        }
        const command = state.military.corps_command!.arbih_1st_corps!;
        command.queued_operations = ['Operation Circle'];
        const arrived = ['arbih_801st_light', 'arbih_802nd_light', 'arbih_831st_drina_lineage'];
        for (const brigadeId of arrived) {
            state.military.formations![brigadeId]!.location_osid = 'op:gorazde:osjecani_2';
        }
        state.military.brigade_movement_orders = {};
        state.military.brigade_movement_state = {};

        // The hold must work without changing startup queue chronology.
        const definition = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Circle');
        assert.equal(definition?.enqueue_from, undefined);
        assert.equal(definition?.prestage_from, 14);

        state.meta.turn = 13;
        assert.deepEqual([...getQueuedDatedPrestageBrigadeIds(state)].sort(), []);

        state.meta.turn = 14;
        const reserved = [...getQueuedDatedPrestageBrigadeIds(state)].sort();
        assert.deepEqual(reserved, [...arrived].sort());
        for (const brigadeId of arrived) {
            assert.equal(state.military.formations![brigadeId]!.location_osid, 'op:gorazde:osjecani_2');
            assert.equal(state.military.brigade_movement_orders?.[brigadeId], undefined);
        }

        // Player-override model (§14.10a, 2026-11-25): the staff run the player faction at every
        // autonomy level, so a Full Control player's queue is reserved exactly as a bot's.
        state.meta.player_faction = 'RBiH';
        assert.deepEqual([...getQueuedDatedPrestageBrigadeIds(state)].sort(), [...arrived].sort());
        state.meta.player_faction = 'RS';
        assert.deepEqual([...getQueuedDatedPrestageBrigadeIds(state)].sort(), [...arrived].sort());

        // Releasing the queue releases the reservation with it.
        command.queued_operations = [];
        assert.deepEqual([...getQueuedDatedPrestageBrigadeIds(state)].sort(), []);
    });

    it('does not pre-stage a Donji Vakuf brigade away from another active operation', () => {
        const state = makeMinimalState();
        state.meta.turn = 21;
        state.meta.player_faction = 'RBiH';
        const command = state.military.corps_command!.vrs_1st_krajina!;
        command.active_operations = [{
            name: 'Operation Jajce',
            type: 'sector_attack',
            phase: 'recovery',
            started_turn: 19,
            phase_started_turn: 21,
            participating_brigades: ['rs_22nd_krajina_infantry'],
            objectives: ['op:jajce:jajce_2'],
        } as any];
        state.military.formations.rs_22nd_krajina_infantry!.location_osid = 'op:jajce:jajce_2';

        prestageDeferredPrePlannedElites(state);

        assert.equal(state.military.brigade_movement_orders?.rs_22nd_krajina_infantry, undefined);
    });

    it('continues a Donji Vakuf concentration while that operation is planning', () => {
        const state = makeMinimalState();
        state.meta.turn = 30;
        state.meta.player_faction = 'RBiH';
        const command = state.military.corps_command!.vrs_1st_krajina!;
        command.active_operations = [{
            name: 'Operation Donji Vakuf',
            type: 'sector_attack',
            phase: 'planning',
            started_turn: 30,
            phase_started_turn: 30,
            participating_brigades: ['rs_16th_krajina_motorized'],
            objectives: ['op:donji_vakuf:torlakovac_2'],
        } as any];
        state.military.formations.rs_16th_krajina_motorized!.location_osid = 'op:test:remote_16th';

        prestageDeferredPrePlannedElites(state);

        assert.deepEqual(
            state.military.brigade_movement_orders?.rs_16th_krajina_motorized?.destination_sids,
            ['op:sipovo:pribeljci_2'],
        );
    });

    it('keeps Trnovo kijevo_2 as a friendly approach waypoint after stripping it as a capture objective', () => {
        const state = makeMinimalState();
        state.meta.turn = 69;
        const command = state.military.corps_command!.vrs_sarajevo_romanija!;
        command.active_operations = [];
        command.queued_operations = ['Operation Lukavac 93'];
        state.political.political_controllers!['op:trnovo:gornja_presjenica'] = 'RS';
        state.political.political_controllers!['op:trnovo:kijevo_2'] = 'RS';
        state.political.political_controllers!['op:trnovo:delijas'] = 'RBiH';
        state.political.political_controllers!['op:trnovo:trnovo'] = 'RBiH';
        const adjacency = new Map([
            ['op:trnovo:gornja_presjenica', ['op:trnovo:kijevo_2', 'op:trnovo:trnovo']],
            ['op:trnovo:kijevo_2', ['op:trnovo:gornja_presjenica', 'op:trnovo:delijas']],
            ['op:trnovo:delijas', ['op:trnovo:kijevo_2']],
            ['op:trnovo:trnovo', ['op:trnovo:gornja_presjenica']],
        ]);

        const injected = injectQueuedOperation(state, 'vrs_sarajevo_romanija', adjacency as any);

        assert.equal(injected, true);
        const trnovo = command.active_operations.find((op) => op.name === 'Operation Lukavac 93');
        assert.ok(trnovo);
        const eastAxis = trnovo!.axes?.find((axis) => axis.axis_id === 'trnovo_corridor');
        assert.ok(eastAxis);
        assert.deepEqual(eastAxis!.objectives, [
            'op:trnovo:delijas',
            'op:foca:mazlina',
            'op:pale:podgrab',
        ]);
        const approaches = getSectorOffensiveApproachOsids(
            state,
            trnovo!,
            'RS' as FactionId,
            adjacency as any,
            new Map(),
            'rs_trnovo_brigade',
        );
        assert.deepEqual([...approaches], ['op:trnovo:kijevo_2']);
    });

    it('records a typed Corridor status when the queued operation is moot because all objectives are already held', () => {
        const state = makeMinimalState();
        state.meta.turn = 10;
        const command = state.military.corps_command!.vrs_1st_krajina!;
        command.active_operations = [];
        command.queued_operations = ['Operation Corridor', 'Operation Jajce'];
        const corridor = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Corridor');
        assert.ok(corridor);
        for (const objective of corridor!.axes.flatMap((axis) => axis.objectives)) {
            state.political.political_controllers![objective] = 'RS';
        }

        const injected = injectQueuedOperation(state, 'vrs_1st_krajina');

        assert.equal(injected, false);
        assert.deepEqual(command.queued_operations, ['Operation Jajce']);
        assert.ok(
            (state.military.op_injection_warnings ?? []).some((warning) =>
                warning.op_name === 'Operation Corridor' &&
                warning.check === 'all_objectives_owned'
            ),
            'moot Corridor queue skip should leave a typed all_objectives_owned status'
        );
    });

    it('keeps deferred Operation Jackal queued until its available_from turn', () => {
        const state = makeMinimalState();
        const jackal = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Jackal');
        assert.ok(jackal, 'Operation Jackal must exist in the pre-planned catalog');

        state.meta.turn = (jackal!.available_from ?? 8) - 1;
        injectPrePlannedOperations(state);

        const command = state.military.corps_command!.hvo_southeast_herzegovina!;
        assert.equal(command.active_operations.length, 0);
        assert.deepEqual(command.queued_operations ?? [], ['Operation Jackal']);
    });

    it('does not pin queued Operation Foca to a phantom that predictably withdraws before queue time', () => {
        const foca = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Foca');
        assert.ok(foca, 'Operation Foca must exist in the pre-planned catalog');

        const brigades = foca!.axes.flatMap((axis) => axis.brigades);
        assert.ok(!brigades.includes('jna_mostar_garrison_tg'));
    });

    it('assigns queued Operation Foca brigades to their reachable authored axes', () => {
        const state = makeMinimalState();
        state.meta.turn = 8;
        const command = state.military.corps_command!.vrs_herzegovina!;
        command.active_operations = [];
        command.queued_operations = ['Operation Foca'];
        // Explicit hostile precondition for all four Kalinovik-axis objectives.
        // makeMinimalState's later authored staging paints golubici_2 RS, which would
        // (correctly) strip it at injection; pin the trial's four hostile cells here.
        Object.assign(state.political.political_controllers ??= {}, {
            'op:kalinovik:vlaholje': 'RBiH',
            'op:kalinovik:golubici_2': 'RBiH',
            'op:kalinovik:sela_2': 'RBiH',
            'op:konjic:glavaticevo_2': 'RBiH',
        });

        const injected = injectQueuedOperation(state, 'vrs_herzegovina');

        assert.equal(injected, true);
        const foca = command.active_operations.find((op) => op.name === 'Operation Foca');
        assert.ok(foca);
        const focaValley = foca!.axes?.find((axis) => axis.axis_id === 'foca_valley');
        assert.ok(focaValley);
        assert.deepEqual(focaValley!.assigned_brigades, ['rs_foa_brigade']);
        assert.equal(focaValley!.main_brigade, 'rs_foa_brigade');
        assert.equal(focaValley!.support_brigades, undefined);
        const focaSouth = foca!.axes?.find((axis) => axis.axis_id === 'foca_south');
        assert.ok(focaSouth);
        assert.deepEqual(focaSouth!.assigned_brigades, ['rs_bilea_brigade']);
        assert.equal(focaSouth!.main_brigade, 'rs_bilea_brigade');
        const focaKalinovik = foca!.axes?.find((axis) => axis.axis_id === 'kalinovik');
        assert.ok(focaKalinovik);
        assert.deepEqual(focaKalinovik!.objectives, [
            'op:kalinovik:vlaholje',
            'op:kalinovik:golubici_2',
            'op:kalinovik:sela_2',
            'op:konjic:glavaticevo_2',
        ]);
    });

    it('excludes queued Operation Foca brigades that cannot reach the authored axis staging area', () => {
        const state = makeMinimalState();
        state.meta.turn = 8;
        const command = state.military.corps_command!.vrs_herzegovina!;
        command.active_operations = [];
        command.queued_operations = ['Operation Foca'];
        state.military.formations['rs_foa_brigade']!.location_osid = 'op:foca:patkovina';
        state.military.formations['rs_bilea_brigade']!.location_osid = 'op:nevesinje:zovi_do';
        state.political.political_controllers!['op:foca:patkovina'] = 'RS';
        state.political.political_controllers!['op:foca:foca_3'] = 'RS';
        state.political.political_controllers!['op:nevesinje:zovi_do'] = 'RS';
        for (let hop = 1; hop <= 5; hop++) {
            state.political.political_controllers![`op:test:bileca_route_${hop}`] = 'RS';
        }
        const adjacency = new Map([
            ['op:foca:patkovina', ['op:foca:foca_3']],
            ['op:foca:foca_3', ['op:foca:patkovina', 'op:test:bileca_route_5']],
            ['op:nevesinje:zovi_do', ['op:test:bileca_route_1']],
            ['op:test:bileca_route_1', ['op:nevesinje:zovi_do', 'op:test:bileca_route_2']],
            ['op:test:bileca_route_2', ['op:test:bileca_route_1', 'op:test:bileca_route_3']],
            ['op:test:bileca_route_3', ['op:test:bileca_route_2', 'op:test:bileca_route_4']],
            ['op:test:bileca_route_4', ['op:test:bileca_route_3', 'op:test:bileca_route_5']],
            ['op:test:bileca_route_5', ['op:test:bileca_route_4', 'op:foca:foca_3']],
        ]);

        const injected = injectQueuedOperation(state, 'vrs_herzegovina', adjacency as any);

        assert.equal(injected, true);
        const foca = command.active_operations.find((op) => op.name === 'Operation Foca');
        assert.ok(foca);
        const focaValley = foca!.axes?.find((axis) => axis.axis_id === 'foca_valley');
        assert.ok(focaValley);
        assert.deepEqual(focaValley!.assigned_brigades, ['rs_foa_brigade']);
        assert.equal(focaValley!.main_brigade, 'rs_foa_brigade');
        assert.ok(!foca!.participating_brigades.includes('rs_bilea_brigade'));
    });

    it('preserves brigade-level warning detail when collecting multiple missing brigades on one axis', () => {
        const state = makeMinimalState();
        const warnings: OpInjectionWarning[] = [
            {
                op_name: 'Operation Test',
                axis_id: 'axis_1',
                check: 'brigade_missing',
                detail: 'Brigade "a" not found in formations',
                severity: 'warning',
                turn: 0,
            },
            {
                op_name: 'Operation Test',
                axis_id: 'axis_1',
                check: 'brigade_missing',
                detail: 'Brigade "b" not found in formations',
                severity: 'warning',
                turn: 0,
            },
        ];

        collectOpInjectionWarnings(state, warnings);

        assert.equal(state.military.op_injection_warnings?.length, 2);
    });

    it('defers queued historical work until a live probe releases the objective', () => {
        const state = makeMinimalState();
        state.meta.turn = 19;

        const command = state.military.corps_command!.vrs_1st_krajina!;
        command.active_operations = [{
            id: 'probe_vrs_1st_krajina_t18',
            name: 'probe_vrs_1st_krajina_t18',
            type: 'probe',
            phase: 'execution',
            status: 'active',
            is_pre_planned: false,
            participating_brigades: ['rs_1st_armored'],
            axes: [{
                axis_id: 'probe',
                name: 'Probe',
                staging_osid: 'op:donji_vakuf:komar_2',
                objectives: ['op:donji_vakuf:oborci_2'],
                current_objective_index: 0,
                completed_objectives: [],
            }],
            objectives: ['op:donji_vakuf:oborci_2'],
            turns_elapsed: 0,
        } as any];
        command.queued_operations = ['Operation Donji Vakuf'];

        const firstAttempt = injectQueuedOperation(state, 'vrs_1st_krajina');

        assert.equal(firstAttempt, false);
        assert.deepEqual(command.queued_operations, ['Operation Donji Vakuf']);
        command.active_operations = [];

        const injected = injectQueuedOperation(state, 'vrs_1st_krajina');
        assert.equal(injected, true);
        const donjiVakuf = command.active_operations.find((op) => op.name === 'Operation Donji Vakuf');
        assert.ok(donjiVakuf);
        const objectives = donjiVakuf!.axes!.flatMap((axis) => axis.objectives);
        assert.ok(objectives.includes('op:donji_vakuf:oborci_2'));
        assert.ok(objectives.includes('op:donji_vakuf:torlakovac_2'));
        assert.ok(
            !(state.military.op_injection_warnings ?? []).some((warning) => warning.check === 'objective_overlap'),
        );
    });

    it('authors KRUG as the reviewed two-lineage model allocation with an ordinary Glamoc follow-on', () => {
        const circle = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Circle');
        assert.ok(circle);
        assert.equal(circle!.faction, 'RBiH');
        assert.equal(circle!.corps, 'arbih_1st_corps');
        assert.equal(circle!.available_from, 18);
        assert.equal(circle!.planning_duration, 4);
        assert.equal(circle!.staging_osid, 'op:gorazde:gorazde_2');
        assert.deepEqual(
            circle!.axes.map((axis) => ({
                id: axis.axis_id,
                staging: axis.staging_osid,
                objectives: axis.objectives,
                brigades: axis.brigades,
            })),
            [
                {
                    id: 'krug_gorazde_jabuka',
                    staging: 'op:gorazde:osjecani_2',
                    objectives: ['op:gorazde:sopotnica', 'op:gorazde:glamoc'],
                    brigades: ['arbih_801st_light', 'arbih_802nd_light', 'arbih_831st_drina_lineage'],
                },
            ],
        );
    });

    it('injects Circle with the exact Sopotnica-then-Glamoc sequence, keeping the roster in place and control unchanged', () => {
        const circle = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Circle');
        assert.ok(circle);
        assert.equal(circle!.available_from, 18);
        assert.equal(circle!.prestage_from, 14);
        assert.equal(circle!.planning_duration, 4);
        assert.deepEqual(circle!.axes[0]?.objectives, [
            'op:gorazde:sopotnica',
            'op:gorazde:glamoc',
        ]);

        const participantIds = [
            'arbih_801st_light',
            'arbih_802nd_light',
            'arbih_831st_drina_lineage',
        ];
        const staging = 'op:gorazde:osjecani_2';
        const firstObjective = 'op:gorazde:sopotnica';
        const followOnObjective = 'op:gorazde:glamoc';
        const state = makeMinimalState();
        state.meta.turn = 18;
        const command = state.military.corps_command!.arbih_1st_corps!;
        command.active_operations = [];
        command.queued_operations = ['Operation Circle'];
        state.political.political_controllers![staging] = 'RBiH';
        state.political.political_controllers![firstObjective] = 'RS';
        state.political.political_controllers![followOnObjective] = 'RS';
        const positionsBefore = new Map(
            participantIds.map((brigadeId) => [
                brigadeId,
                state.military.formations![brigadeId]!.location_osid,
            ]),
        );

        assert.equal(injectQueuedOperation(state, 'arbih_1st_corps'), true);
        const operation = command.active_operations.find((active) => active.name === 'Operation Circle');
        assert.ok(operation);
        assert.deepEqual(operation!.axes?.[0]?.objectives, [
            firstObjective,
            followOnObjective,
        ]);
        assert.deepEqual(operation!.participating_brigades, participantIds);
        assert.equal(operation!.planning_duration, 4);
        assert.equal(operation!.min_attack_outcome, undefined);
        assert.equal(operation!.execution_attack_power_mult, undefined);
        for (const brigadeId of participantIds) {
            assert.equal(state.military.formations![brigadeId]!.location_osid, positionsBefore.get(brigadeId));
        }
        assert.equal(state.political.political_controllers![staging], 'RBiH');
        assert.equal(state.political.political_controllers![firstObjective], 'RS');
        assert.equal(state.political.political_controllers![followOnObjective], 'RS');
    });

    it('authors the ordinary-combat VRS approach seizures around Goražde', () => {
        const prsten = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Prsten');
        const foca = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Foca');
        assert.ok(prsten);
        assert.ok(foca);
        const kijevo = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Kijevo');
        assert.ok(kijevo);
        assert.deepEqual(
            kijevo!.axes.map((axis) => ({ id: axis.axis_id, objectives: axis.objectives })),
            [
                { id: 'kijevo_shoulder', objectives: ['op:trnovo:kijevo_2'] },
                { id: 'praca_approach', objectives: ['op:pale:praca'] },
                { id: 'ilijas_krivajevici', objectives: ['op:ilijas:krivajevici'] },
            ],
        );
        assert.deepEqual(
            foca!.axes
                .filter((axis) => axis.axis_id.startsWith('cajnice_'))
                .map((axis) => ({ id: axis.axis_id, staging: axis.staging_osid, objectives: axis.objectives })),
            [
                {
                    id: 'cajnice_south',
                    staging: 'op:cajnice:cajnice_2',
                    objectives: [
                        'op:cajnice:batotici',
                        'op:cajnice:miljeno_2',
                        'op:cajnice:todorovici',
                        'op:foca:brusna_2',
                        'op:gorazde:kolovarice',
                    ],
                },
            ],
        );
        const drina = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Drina');
        assert.ok(drina);
        // §217 (2026-12-05): the unsourced Višegrad Brigade axis on Miljeno is
        // dropped; Miljeno stays only on Operation Foca's cajnice_south.
        assert.equal(
            drina!.axes.find((axis) => axis.axis_id === 'upper_drina_approaches'),
            undefined,
        );
        assert.deepEqual(
            drina!.axes.map((axis) => axis.axis_id),
            ['zvornik_sweep', 'bratunac_vlasenica'],
        );
        assert.deepEqual(
            _ALL_PRE_PLANNED.flatMap((def) => def.axes)
                .filter((axis) => axis.objectives.includes('op:cajnice:miljeno_2'))
                .map((axis) => axis.axis_id),
            ['cajnice_south'],
        );
    });
});

describe('pre-planned eligibility observer', () => {
    const originalTopics = process.env.AWWV_DEBUG_REASON_CODES;

    afterEach(() => {
        if (originalTopics === undefined) delete process.env.AWWV_DEBUG_REASON_CODES;
        else process.env.AWWV_DEBUG_REASON_CODES = originalTopics;
        resetReasonCodeTopicCacheForTests();
        vi.restoreAllMocks();
    });

    function rows(log: ReturnType<typeof vi.spyOn>): Array<Record<string, any>> {
        return log.mock.calls
            .map(([line]) => String(line))
            .filter((line) => line.startsWith('[preplanned_eligibility] '))
            .map((line) => JSON.parse(line.slice('[preplanned_eligibility] '.length)));
    }

    function queuedKijevo(): GameState {
        const state = makeMinimalState();
        state.meta.turn = 24;
        const command = state.military.corps_command!.vrs_sarajevo_romanija!;
        command.active_operations = [];
        command.queued_operations = ['Operation Kijevo'];
        return state;
    }

    it('is absent when off and preserves the queued public return, state, and serialized bytes', () => {
        delete process.env.AWWV_DEBUG_REASON_CODES;
        resetReasonCodeTopicCacheForTests();
        const observed = queuedKijevo();
        const control = structuredClone(observed);
        const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

        const observedReturn = injectQueuedOperation(observed, 'vrs_sarajevo_romanija');
        const controlReturn = injectQueuedOperation(control, 'vrs_sarajevo_romanija');

        assert.equal(observedReturn, controlReturn);
        assert.deepEqual(observed, control);
        assert.equal(stableStringify(observed), stableStringify(control));
        assert.deepEqual(rows(log), []);
    });

    it('links queued Kijevo caller, build, candidate, axes, and admitted terminal records', () => {
        process.env.AWWV_DEBUG_REASON_CODES = 'preplanned_eligibility';
        resetReasonCodeTopicCacheForTests();
        const observed = queuedKijevo();
        const control = structuredClone(observed);
        const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

        const observedReturn = injectQueuedOperation(observed, 'vrs_sarajevo_romanija');
        const observedBytes = stableStringify(observed);
        delete process.env.AWWV_DEBUG_REASON_CODES;
        resetReasonCodeTopicCacheForTests();
        const controlReturn = injectQueuedOperation(control, 'vrs_sarajevo_romanija');

        assert.equal(observedReturn, controlReturn);
        assert.deepEqual(observed, control);
        assert.equal(observedBytes, stableStringify(control));
        const records = rows(log);
        assert.ok(records.some((row) => row.kind === 'caller_start'
            && row.caller === 'queued_injection' && row.operation_name === 'Operation Kijevo'));
        assert.ok(records.some((row) => row.kind === 'build_start' && row.caller === 'queued_injection'));
        assert.ok(records.some((row) => row.kind === 'candidate_terminal'
            && row.authored_formation_id === 'rs_4th_sarajevo_light_infantry'
            && row.actual_exit === 'selected'
            && row.guards.committed_elsewhere === false));
        assert.ok(records.some((row) => row.kind === 'axis_terminal'
            && row.axis_id === 'praca_approach' && row.actual_exit === 'built'));
        assert.ok(records.some((row) => row.kind === 'caller_terminal'
            && row.actual_exit === 'admitted' && row.ordinary_return === true));
    });

    it('names the exact recovery operation that rejects a Kijevo candidate without confusing build and admission', () => {
        process.env.AWWV_DEBUG_REASON_CODES = 'preplanned_eligibility';
        resetReasonCodeTopicCacheForTests();
        const state = queuedKijevo();
        state.military.corps_command!.vrs_east_bosnian!.active_operations.push({
            name: 'Recovery Probe', type: 'probe', phase: 'recovery', started_turn: 23,
            phase_started_turn: 24, participating_brigades: ['rs_4th_sarajevo_light_infantry'],
            objectives: ['op:test:objective'], current_objective_index: 0, momentum: 0,
            failure_count: 0, consecutive_failures_on_current: 0, attack_attempt_count: 0,
            objective_capture_count: 0, movement_only_execution_turns: 0,
        } as CorpsOperation);
        const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

        const admitted = injectQueuedOperation(state, 'vrs_sarajevo_romanija');

        assert.equal(admitted, true);
        const candidate = rows(log).find((row) => row.kind === 'candidate_terminal'
            && row.authored_formation_id === 'rs_4th_sarajevo_light_infantry');
        assert.ok(candidate);
        assert.equal(candidate.actual_exit, 'committed_elsewhere');
        assert.equal(candidate.commitment_operations.length, 1);
        assert.deepEqual(candidate.commitment_operations[0], {
            corps_id: 'vrs_east_bosnian', name: 'Recovery Probe', phase: 'recovery',
            started_turn: 23, type: 'probe',
        });
        assert.equal(candidate.guards.reachability, 'NOT_REACHED');
        assert.ok(rows(log).some((row) => row.kind === 'axis_terminal'
            && row.axis_id === 'praca_approach' && row.actual_exit === 'no_eligible_formations'));
        assert.ok(rows(log).some((row) => row.kind === 'caller_terminal' && row.actual_exit === 'admitted'));
    });

    it('covers direct construction and caller-before-build exits, and isolates a failed sink', () => {
        process.env.AWWV_DEBUG_REASON_CODES = 'preplanned_eligibility';
        resetReasonCodeTopicCacheForTests();
        const direct = makeMinimalState();
        direct.meta.turn = 0;
        const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        assert.doesNotThrow(() => injectPrePlannedOperations(direct, undefined, { faction: 'RS' }));
        assert.ok(rows(log).some((row) => row.kind === 'build_start' && row.caller === 'direct_preplanned'));
        assert.ok(rows(log).some((row) => row.kind === 'caller_terminal'
            && row.caller === 'direct_preplanned' && row.actual_exit === 'admitted'));

        const blocked = queuedKijevo();
        blocked.military.corps_command!.vrs_sarajevo_romanija!.active_operations.push({
            name: 'Existing authored operation', type: 'sector_attack', phase: 'planning', is_pre_planned: true,
            started_turn: 20, phase_started_turn: 20, participating_brigades: [], objectives: [],
            current_objective_index: 0, momentum: 0, failure_count: 0,
            consecutive_failures_on_current: 0, attack_attempt_count: 0,
            objective_capture_count: 0, movement_only_execution_turns: 0,
        } as CorpsOperation);
        assert.equal(injectQueuedOperation(blocked, 'vrs_sarajevo_romanija'), false);
        assert.ok(rows(log).some((row) => row.kind === 'caller_terminal'
            && row.caller === 'queued_injection' && row.actual_exit === 'slot_unavailable'
            && row.build_reached === false));

        log.mockRestore();
        vi.spyOn(console, 'log').mockImplementation(() => { throw new Error('sink failed'); });
        assert.doesNotThrow(() => injectQueuedOperation(queuedKijevo(), 'vrs_sarajevo_romanija'));
    });

    it('preserves the direct public entry full state, stable bytes, void return, and contains a failed sink', () => {
        const disabled = makeMinimalState();
        disabled.meta.turn = 0;
        const enabled = structuredClone(disabled);

        delete process.env.AWWV_DEBUG_REASON_CODES;
        resetReasonCodeTopicCacheForTests();
        const disabledReturn = injectPrePlannedOperations(disabled, undefined, { faction: 'RS' });
        const disabledBytes = stableStringify(disabled);

        process.env.AWWV_DEBUG_REASON_CODES = 'preplanned_eligibility';
        resetReasonCodeTopicCacheForTests();
        const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        const enabledReturn = injectPrePlannedOperations(enabled, undefined, { faction: 'RS' });

        assert.equal(disabledReturn, undefined);
        assert.equal(enabledReturn, disabledReturn);
        assert.deepEqual(enabled, disabled);
        assert.equal(stableStringify(enabled), disabledBytes);
        assert.ok(rows(log).some((row) => row.kind === 'caller_terminal'
            && row.caller === 'direct_preplanned'));

        log.mockRestore();
        vi.spyOn(console, 'log').mockImplementation(() => { throw new Error('sink failed'); });
        const sinkState = makeMinimalState();
        sinkState.meta.turn = 0;
        assert.doesNotThrow(() => injectPrePlannedOperations(sinkState, undefined, { faction: 'RS' }));
    });

    it.each([
        ['formation_unresolved', (state: GameState) => { delete state.military.formations!.rs_4th_sarajevo_light_infantry; }, undefined],
        ['disrupted', (state: GameState) => { state.military.formations!.rs_4th_sarajevo_light_infantry!.disrupted_turns = 1; }, undefined],
        ['transit_owned_elsewhere', (state: GameState) => {
            state.military.brigade_movement_state = {
                rs_4th_sarajevo_light_infantry: {
                    status: 'in_transit', owner: 'authored_preplanned', stance: 'column',
                    destination_sids: ['op:test:destination'], path: [], turns_remaining: 1,
                },
            } as any;
        }, undefined],
        ['staging_unreachable', (state: GameState) => {
            state.military.formations!.rs_4th_sarajevo_light_infantry!.location_osid = 'op:test:isolated';
            state.political.political_controllers!['op:test:isolated'] = 'RS';
        }, new Map([['op:test:isolated', []]])],
    ])('reports the first actual candidate rejection %s and leaves later guards NOT_REACHED', (actualExit, mutate, adjacency) => {
        process.env.AWWV_DEBUG_REASON_CODES = 'preplanned_eligibility';
        resetReasonCodeTopicCacheForTests();
        const state = queuedKijevo();
        mutate(state);
        const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);

        injectQueuedOperation(state, 'vrs_sarajevo_romanija', adjacency as Map<any, any> | undefined);

        const candidate = rows(log).find((row) => row.kind === 'candidate_terminal'
            && row.authored_formation_id === 'rs_4th_sarajevo_light_infantry');
        assert.ok(candidate);
        assert.equal(candidate.actual_exit, actualExit);
        if (actualExit !== 'staging_unreachable') assert.equal(candidate.guards.reachability, 'NOT_REACHED');
        assert.equal(candidate.guards.elite_loan_state_present, 'NOT_REACHED');
    });

    it('distinguishes a returned build from viable-floor deferral and emits stable repeated receipts', () => {
        process.env.AWWV_DEBUG_REASON_CODES = 'preplanned_eligibility';
        resetReasonCodeTopicCacheForTests();
        const first = queuedKijevo();
        for (const brigadeId of [
            'rs_1st_romanija_infantry',
            'rs_2nd_sarajevo_light_infantry',
            'rs_4th_sarajevo_light_infantry',
            'rs_ilijas_brigade',
            'F_RS_0001',
        ]) {
            const formation = first.military.formations![brigadeId];
            if (formation) formation.personnel = 1;
        }
        const second = structuredClone(first);
        const firstLines: string[] = [];
        const log = vi.spyOn(console, 'log').mockImplementation((line) => { firstLines.push(String(line)); });

        assert.equal(injectQueuedOperation(first, 'vrs_sarajevo_romanija'), false);
        const terminal = rows(log).find((row) => row.kind === 'caller_terminal');
        assert.ok(terminal);
        assert.equal(terminal.actual_exit, 'viable_floor');
        assert.equal(terminal.build_reached, true);
        assert.equal(terminal.build_returned, true);
        assert.equal(terminal.admitted, false);
        assert.equal(terminal.ordinary_return, false);
        assert.equal(terminal.viable_participating, 0);

        log.mockRestore();
        const secondLines: string[] = [];
        vi.spyOn(console, 'log').mockImplementation((line) => { secondLines.push(String(line)); });
        assert.equal(injectQueuedOperation(second, 'vrs_sarajevo_romanija'), false);
        assert.deepEqual(secondLines, firstLines);
        assert.deepEqual(second, first);
        assert.equal(stableStringify(second), stableStringify(first));
    });
});

describe('Gorazde Local Counterattack (Model)', () => {
    const name = 'Gorazde Local Counterattack (Model)';
    const brigadeId = 'arbih_851st_vitezka_liberation';

    it('authors the exact unadopted 851st model definition without overrides', () => {
        const operation = _ALL_PRE_PLANNED.find((def) => def.name === name);
        assert.ok(operation);
        assert.equal(operation.corps, 'arbih_1st_corps');
        assert.equal(operation.faction, 'RBiH');
        assert.equal(operation.staging_osid, 'op:gorazde:bacci');
        assert.equal(operation.available_from, 23);
        assert.equal(operation.enqueue_from, 23);
        assert.equal(operation.minimum_viable_participants, 1);
        assert.equal(operation.minimum_assembled_participants, 1);
        assert.equal(operation.axes.length, 1);
        assert.equal(operation.axes[0]?.axis_id, 'gorazde_local_counterattack');
        assert.equal(operation.axes[0]?.name, 'Local Gorazde Counterattack');
        // Calibration assumption (jan1993 711): the 802nd, adjacent at Čitluk, joins the
        // 851st so the counterattack survives the 851st being bled under the attack floor.
        assert.deepEqual(operation.axes[0]?.brigades, [brigadeId, 'arbih_802nd_light']);
        assert.deepEqual(operation.axes[0]?.objectives, ['op:gorazde:kamen']);
        assert.equal(operation.axes[0]?.staging_osid, 'op:gorazde:bacci');
        for (const excluded of [
            'prestage_from',
            'planning_duration',
            'min_attack_outcome',
            'execution_attack_power_mult',
            'coordinated_advance',
        ]) {
            assert.equal((operation as any)[excluded], undefined);
        }
        assert.equal(operation.axes[0]?.minimum_forward_brigades, undefined);
        assert.equal(operation.axes[0]?.minimum_staged_brigades, undefined);
    });

    it('stays unqueued and unmoved at turn 22, then injects the 851st/802nd axis at turn 23', () => {
        const state = makeMinimalState();
        state.meta.turn = 22;
        const command = state.military.corps_command!.arbih_1st_corps!;
        command.active_operations = [];
        delete command.queued_operations;
        const formation = state.military.formations![brigadeId]!;
        formation.personnel = 684;
        formation.location_osid = 'op:gorazde:bacci';
        state.political.political_controllers!['op:gorazde:bacci'] = 'RBiH';
        state.political.political_controllers!['op:gorazde:kamen'] = 'RS';

        prestageDeferredPrePlannedElites(state);

        assert.ok(!state.military.corps_command?.arbih_1st_corps?.queued_operations?.includes(name));
        assert.ok(!getHeadQueuedPrePlannedBrigadeIds(state).has(brigadeId));
        assert.ok(!getQueuedDatedPrestageBrigadeIds(state).has(brigadeId));
        assert.equal(formation.location_osid, 'op:gorazde:bacci');

        state.meta.turn = 23;
        prestageDeferredPrePlannedElites(state);
        assert.ok(state.military.corps_command?.arbih_1st_corps?.queued_operations?.includes(name));
        // The earlier-dated Trnovo concentration is a separate authored queue
        // entry; isolate this describe's Gorazde injection contract.
        command.queued_operations = [name];
        const positionBeforeInjection = formation.location_osid;

        assert.equal(injectQueuedOperation(state, 'arbih_1st_corps'), true);
        const operation = command.active_operations.find((active) => active.name === name);
        assert.ok(operation);
        assert.deepEqual(operation!.participating_brigades, ['arbih_802nd_light', brigadeId]);
        assert.equal(operation!.axes?.length, 1);
        assert.deepEqual([...operation!.axes![0]!.assigned_brigades].sort(), ['arbih_802nd_light', brigadeId]);
        assert.deepEqual(operation!.axes?.[0]?.objectives, ['op:gorazde:kamen']);
        assert.equal(operation!.axes?.[0]?.staging_osid, 'op:gorazde:bacci');
        for (const circleBrigade of [
            'arbih_801st_light',
            'arbih_831st_drina_lineage',
        ]) {
            assert.ok(!operation!.participating_brigades.includes(circleBrigade));
        }
        assert.equal(formation.location_osid, positionBeforeInjection);
    });

    it('refuses a fresh turn-23 queue when both rostered brigades are below the 500-man attack floor', () => {
        const state = makeMinimalState();
        state.meta.turn = 23;
        const command = state.military.corps_command!.arbih_1st_corps!;
        command.active_operations = [];
        command.queued_operations = [name];
        const formation = state.military.formations![brigadeId]!;
        formation.personnel = 499;
        state.military.formations!.arbih_802nd_light!.personnel = 499;
        formation.location_osid = 'op:gorazde:bacci';
        state.political.political_controllers!['op:gorazde:bacci'] = 'RBiH';
        state.political.political_controllers!['op:gorazde:kamen'] = 'RS';

        assert.equal(injectQueuedOperation(state, 'arbih_1st_corps'), false);
        assert.equal(command.active_operations.length, 0);
        assert.equal(state.political.political_controllers!['op:gorazde:kamen'], 'RS');
    });

    it('still honours an explicit RBiH decline and withholds the model operation', () => {
        const state = makeMinimalState();
        state.meta.player_faction = 'RBiH' as FactionId;
        state.meta.turn = 23;
        const command = state.military.corps_command!.arbih_1st_corps!;
        command.active_operations = [];
        command.queued_operations = [name];
        state.political.political_controllers!['op:gorazde:bacci'] = 'RBiH';
        state.political.political_controllers!['op:gorazde:kamen'] = 'RS';
        state.meta.pending_proposal_reviews = [{
            id: 'PROP_0_historical_op_preplanned_arbih_1st_corps_gorazde_local_counterattack',
            turn: state.meta.turn,
            faction: 'RBiH' as FactionId,
            domain: 'ops',
            description: 'Gorazde Local Counterattack (Model) - declined by the president.',
            proposed_action: 'HISTORICAL_OP:preplanned:arbih_1st_corps:Gorazde Local Counterattack (Model)',
            current_value: 'awaiting_authorization',
            proposed_value: 'authorize',
            accepted: false,
            resolved_turn: state.meta.turn,
        } as never];

        assert.equal(injectQueuedOperation(state, 'arbih_1st_corps'), false);
        assert.equal(command.active_operations.length, 0);
        assert.equal(state.political.political_controllers!['op:gorazde:kamen'], 'RS');
    });
});

describe('Operation Uragan 95 model', () => {
    const name = 'Operation Uragan 95';
    const corps = 'arbih_2nd_corps';
    const staging = 'op:banovici:seona';
    const objective = 'op:zavidovici:vozuca_2';
    // Calibration stage 2 row 15: Briješnica follows Vozuća on the 2nd Corps axis.
    const objectives = [objective, 'op:lukavac:brijesnica_donja_2'];
    const roster = [
        'arbih_9th_muslim_liberation',
        'arbih_211th_liberation',
        'arbih_222nd_liberation',
        'arbih_250th_liberation',
    ];

    it('authors the bounded Uragan model entry without launch or control bypasses', () => {
        const def = _ALL_PRE_PLANNED.find((candidate) => candidate.name === name);
        assert.ok(def);
        assert.equal(def!.corps, corps);
        assert.equal(def!.faction, 'RBiH');
        assert.equal(def!.enqueue_from, 177);
        assert.equal(def!.prestage_from, 177);
        assert.equal(def!.available_from, 179);
        assert.equal(def!.planning_duration, 7);
        assert.equal(def!.staging_osid, staging);
        assert.equal(def!.axes.length, 1);
        assert.equal(def!.axes[0]!.staging_osid, staging);
        assert.deepEqual(def!.axes[0]!.objectives, objectives);
        assert.deepEqual(def!.axes[0]!.brigades, roster);
        assert.equal(def!.sync_operation_name, undefined);
        assert.equal((def as any).force_launch, undefined);
        assert.equal((def as any).army_hq_op_id, undefined);
        assert.equal(def!.execution_attack_power_mult, undefined);
        assert.equal(def!.min_attack_outcome, undefined);
        assert.equal(def!.minimum_viable_participants, undefined);
    });

    it('queues at177, refuses at178, and injects at179 without seizing the probe-owned 9th', () => {
        const state = makeMinimalState();
        const command = state.military.corps_command![corps]!;
        command.active_operations = [];
        command.queued_operations = [];

        state.meta.turn = 176;
        prestageDeferredPrePlannedElites(state);
        assert.ok(!command.queued_operations.includes(name));
        state.meta.turn = 177;
        prestageDeferredPrePlannedElites(state);
        assert.equal(command.queued_operations.includes(name), true);

        const ninth = state.military.formations![roster[0]]!;
        ninth.location_osid = 'op:lukavac:bikodze';
        command.active_operations = [{
            name: 'probe_2nd_corps_uragan_window',
            type: 'probe',
            phase: 'execution',
            started_turn: 177,
            phase_started_turn: 177,
            participating_brigades: [roster[0]],
            objectives: ['op:zavidovici:cardak_2'],
            current_objective_index: 0,
        } as CorpsOperation];
        command.queued_operations = [name];

        state.meta.turn = 178;
        assert.equal(injectQueuedOperation(state, corps), false);
        assert.deepEqual(command.queued_operations, [name]);
        assert.equal(command.active_operations.some((operation) => operation.name === name), false);

        state.meta.turn = 179;
        assert.equal(injectQueuedOperation(state, corps), true);
        const operation = command.active_operations.find((candidate) => candidate.name === name);
        assert.ok(operation);
        assert.equal(operation!.phase, 'planning');
        assert.equal(operation!.planning_duration, 7);
        assert.equal(ninth.location_osid, 'op:lukavac:bikodze');
        assert.deepEqual([...operation!.participating_brigades].sort(), roster.slice(1).sort());
        assert.equal(operation!.participating_brigades.includes(roster[0]), false);
        assert.ok(command.active_operations.some((candidate) =>
            candidate.name === 'probe_2nd_corps_uragan_window'
            && candidate.participating_brigades.includes(roster[0])));
        assert.deepEqual(operation!.axes![0]!.objectives, objectives);
        assert.equal(operation!.axes![0]!.staging_osid, staging);
    });

    it('honours an explicit RBiH decline and does not launch or move the roster', () => {
        const state = makeMinimalState();
        state.meta.turn = 179;
        state.meta.player_faction = 'RBiH' as FactionId;
        const command = state.military.corps_command![corps]!;
        command.active_operations = [];
        command.queued_operations = [name];
        state.meta.pending_proposal_reviews = [{
            id: 'PROP_0_historical_op_preplanned_arbih_2nd_corps_operation_uragan_95',
            turn: state.meta.turn,
            faction: 'RBiH' as FactionId,
            domain: 'ops',
            description: 'Operation Uragan 95 - declined by the president.',
            proposed_action: 'HISTORICAL_OP:preplanned:arbih_2nd_corps:Operation Uragan 95',
            current_value: 'awaiting_authorization',
            proposed_value: 'authorize',
            accepted: false,
            resolved_turn: state.meta.turn,
        } as never];
        const before = Object.fromEntries(roster.map((id) => [id, state.military.formations![id]!.location_osid]));

        assert.equal(injectQueuedOperation(state, corps), false);
        assert.equal(command.active_operations.length, 0);
        assert.equal(state.political.political_controllers![staging], 'RBiH');
        assert.equal(state.political.political_controllers![objective], 'RS');
        for (const id of roster) assert.equal(state.military.formations![id]!.location_osid, before[id]);
    });
});

describe('Trnovo Eastern Counterattack (Model)', () => {
    const name = 'Trnovo Eastern Counterattack (Model)';
    const brigadeId = 'arbih_102nd_motorized';
    const supportBrigadeId = 'arbih_831st_drina_lineage';
    const stagingOsid = 'op:trnovo:delijas';
    const objectiveOsid = 'op:trnovo:tosici';
    const supportStagingOsid = 'op:pale:podgrab';
    const supportObjectiveOsid = 'op:foca:donje_zesce';
    const mainApproachOsid = 'op:trnovo:gornja_presjenica';
    const supportApproachOsid = 'op:trnovo:kijevo_2';

    /**
     * makeMinimalState derives formations from the authored catalog. The support
     * axis brigade (the 31st Drina lineage since the calib2 s6 axis swap) is
     * positioned explicitly here. This is test setup for an existing in-game
     * unit, not a new production formation.
     */
    function positionExisting102nd(state: GameState): FormationState {
        const formation = {
            id: supportBrigadeId,
            name: '31st Drina Lineage',
            faction: 'RBiH' as FactionId,
            kind: 'brigade',
            status: 'active',
            personnel: 778,
            corps_id: 'arbih_1st_corps',
            location_osid: supportApproachOsid,
        } as FormationState;
        state.military.formations![supportBrigadeId] = formation;
        state.political.political_controllers![supportStagingOsid] = 'RBiH';
        const sector = state.military.corps_front_sectors?.['sector:arbih_1st_corps:0'];
        if (sector && !sector.assigned_brigade_ids.includes(supportBrigadeId)) {
            sector.assigned_brigade_ids.push(supportBrigadeId);
        }
        return formation;
    }

    it('authors the exact unadopted 831st model concentration without overrides', () => {
        const operation = _ALL_PRE_PLANNED.find((def) => def.name === name);
        assert.ok(operation);
        assert.equal(operation.corps, 'arbih_1st_corps');
        assert.equal(operation.faction, 'RBiH');
        assert.equal(operation.staging_osid, stagingOsid);
        assert.equal(operation.available_from, 13);
        assert.equal(operation.enqueue_from, undefined);
        assert.equal(operation.prestage_from, 7);
        assert.equal(operation.planning_duration, 1);
        assert.equal(operation.minimum_viable_participants, 2);
        assert.equal(operation.minimum_assembled_participants, 2);
        assert.equal(operation.axes.length, 2);
        const [mainAxis, supportAxis] = operation.axes;
        assert.equal(mainAxis?.axis_id, 'trnovo_eastern_counterattack');
        assert.equal(mainAxis?.name, 'Eastern Trnovo Counterattack');
        assert.deepEqual(mainAxis?.brigades, [brigadeId]);
        assert.deepEqual(mainAxis?.objectives, [objectiveOsid]);
        assert.equal(mainAxis?.staging_osid, stagingOsid);
        assert.equal(supportAxis?.axis_id, 'trnovo_donje_concentration');
        assert.equal(supportAxis?.name, 'Donje Zesce Concentration');
        assert.deepEqual(supportAxis?.brigades, [supportBrigadeId]);
        assert.deepEqual(supportAxis?.objectives, [supportObjectiveOsid]);
        assert.equal(supportAxis?.staging_osid, supportStagingOsid);
        for (const excluded of [
            'min_attack_outcome',
            'execution_attack_power_mult',
            'coordinated_advance',
            'sync_operation_name',
        ]) {
            assert.equal((operation as any)[excluded], undefined);
        }
        for (const axis of operation.axes) {
            assert.equal(axis.minimum_forward_brigades, undefined);
            assert.equal(axis.minimum_staged_brigades, undefined);
        }
    });

    it('marshals the undated startup roster at turn 7 without injecting', () => {
        const state = makeMinimalState();
        state.meta.turn = 6;
        const command = state.military.corps_command!.arbih_1st_corps!;
        command.active_operations = [];
        command.queued_operations = [name, 'Operation Circle'];
        const main = state.military.formations![brigadeId]!;
        main.personnel = 2000;
        main.location_osid = mainApproachOsid;
        const support = positionExisting102nd(state);
        state.political.political_controllers![stagingOsid] = 'RBiH';
        state.political.political_controllers![objectiveOsid] = 'RS';

        prestageDeferredPrePlannedElites(state);

        assert.deepEqual(
            (command as CorpsCommandState).queued_operations,
            [name, 'Operation Circle'],
        );
        assert.ok(!getHeadQueuedPrePlannedBrigadeIds(state).has(brigadeId));
        assert.ok(!getQueuedDatedPrestageBrigadeIds(state).has(brigadeId));
        assert.equal(main.location_osid, mainApproachOsid);
        assert.equal(support.location_osid, supportApproachOsid);
        assert.equal(state.military.brigade_movement_orders?.[brigadeId], undefined);
        assert.equal(state.military.brigade_movement_orders?.[supportBrigadeId], undefined);

        state.meta.turn = 7;
        prestageDeferredPrePlannedElites(state);

        assert.deepEqual(
            (command as CorpsCommandState).queued_operations,
            [name, 'Operation Circle'],
        );
        assert.ok(!getHeadQueuedPrePlannedBrigadeIds(state).has(brigadeId));
        assert.ok(!getHeadQueuedPrePlannedBrigadeIds(state).has(supportBrigadeId));
        assert.ok(getQueuedDatedPrestageBrigadeIds(state).has(brigadeId));
        assert.ok(getQueuedDatedPrestageBrigadeIds(state).has(supportBrigadeId));
        for (const [authoredId, location, destination] of [
            [brigadeId, mainApproachOsid, stagingOsid],
            [supportBrigadeId, supportApproachOsid, supportStagingOsid],
        ] as const) {
            assert.equal(state.military.formations![authoredId]!.location_osid, location);
            assert.deepEqual(
                state.military.brigade_movement_orders?.[authoredId],
                {
                    destination_sids: [destination],
                    stance: 'column',
                    owner: 'authored_preplanned',
                },
            );
        }

        // The queue date starts the march; available_from still forbids injection.
        assert.equal(injectQueuedOperation(state, 'arbih_1st_corps'), false);
        assert.equal(command.active_operations.length, 0);
        assert.ok((command as CorpsCommandState).queued_operations?.includes(name));
        assert.equal(main.location_osid, mainApproachOsid);
        assert.equal(support.location_osid, supportApproachOsid);
        assert.equal(state.political.political_controllers![objectiveOsid], 'RS');

        // Player-override model (§14.10a, 2026-11-25): a Full Control RBiH player's queue is
        // reserved as the staff reserve it with no player (it was skipped for a manual player).
        state.meta.player_faction = 'RBiH';
        assert.ok(getQueuedDatedPrestageBrigadeIds(state).has(brigadeId));
        assert.ok(getQueuedDatedPrestageBrigadeIds(state).has(supportBrigadeId));

        state.meta.player_faction = 'RS';
        assert.ok(getQueuedDatedPrestageBrigadeIds(state).has(brigadeId));
        assert.ok(getQueuedDatedPrestageBrigadeIds(state).has(supportBrigadeId));

        delete state.meta.player_faction;
        assert.ok(getQueuedDatedPrestageBrigadeIds(state).has(brigadeId));
        assert.ok(getQueuedDatedPrestageBrigadeIds(state).has(supportBrigadeId));
    });

    it('injects at turn 13 only with the exact two independent axes, no teleport or control flip', () => {
        const state = makeMinimalState();
        state.meta.turn = 12;
        const command = state.military.corps_command!.arbih_1st_corps!;
        command.active_operations = [];
        command.queued_operations = [name];
        const main = state.military.formations![brigadeId]!;
        main.personnel = 2000;
        main.location_osid = mainApproachOsid;
        const support = positionExisting102nd(state);
        state.political.political_controllers![stagingOsid] = 'RBiH';
        state.political.political_controllers![supportStagingOsid] = 'RBiH';
        state.political.political_controllers![objectiveOsid] = 'RS';
        state.political.political_controllers![supportObjectiveOsid] = 'RS';
        const mainPosition = main.location_osid;
        const supportPosition = support.location_osid;

        // Turn 12 is still before the authored availability boundary.
        assert.equal(injectQueuedOperation(state, 'arbih_1st_corps'), false);
        assert.equal(command.active_operations.length, 0);
        assert.ok((command as CorpsCommandState).queued_operations?.includes(name));

        state.meta.turn = 13;

        assert.equal(injectQueuedOperation(state, 'arbih_1st_corps'), true);
        const operation = command.active_operations.find((active) => active.name === name);
        assert.ok(operation);
        assert.equal(operation!.phase, 'planning');
        assert.deepEqual(
            [...operation!.participating_brigades].sort(),
            [brigadeId, supportBrigadeId].sort(),
        );
        assert.equal(operation!.axes?.length, 2);
        const runtimeMainAxis = operation!.axes?.find(
            (axis) => axis.axis_id === 'trnovo_eastern_counterattack',
        );
        const runtimeSupportAxis = operation!.axes?.find(
            (axis) => axis.axis_id === 'trnovo_donje_concentration',
        );
        assert.ok(runtimeMainAxis);
        assert.ok(runtimeSupportAxis);
        assert.deepEqual(runtimeMainAxis!.assigned_brigades, [brigadeId]);
        assert.equal(runtimeMainAxis!.main_brigade, brigadeId);
        assert.equal(runtimeMainAxis!.support_brigades, undefined);
        assert.deepEqual(runtimeMainAxis!.objectives, [objectiveOsid]);
        assert.equal(runtimeMainAxis!.staging_osid, stagingOsid);
        assert.deepEqual(runtimeSupportAxis!.assigned_brigades, [supportBrigadeId]);
        assert.equal(runtimeSupportAxis!.main_brigade, supportBrigadeId);
        assert.equal(runtimeSupportAxis!.support_brigades, undefined);
        assert.deepEqual(runtimeSupportAxis!.objectives, [supportObjectiveOsid]);
        assert.equal(runtimeSupportAxis!.staging_osid, supportStagingOsid);
        assert.equal(operation!.planning_duration, 1);
        assert.equal(main.location_osid, mainPosition);
        assert.equal(support.location_osid, supportPosition);
        assert.notEqual(main.location_osid, stagingOsid);
        assert.notEqual(support.location_osid, supportStagingOsid);
        assert.equal(state.political.political_controllers![objectiveOsid], 'RS');
        assert.equal(state.political.political_controllers![supportObjectiveOsid], 'RS');
        assert.equal(state.political.political_controllers![stagingOsid], 'RBiH');
        assert.equal(state.political.political_controllers![supportStagingOsid], 'RBiH');
        assert.equal(hasMinimumAssembledParticipants(state, operation!), true);
    });

    it('refuses admission when either actual brigade is below the 500-man attack floor', () => {
        for (const depletedBrigadeId of [brigadeId, supportBrigadeId]) {
            const state = makeMinimalState();
            state.meta.turn = 20;
            const command = state.military.corps_command!.arbih_1st_corps!;
            command.active_operations = [];
            command.queued_operations = [name];
            const main = state.military.formations![brigadeId]!;
            main.personnel = 2000;
            main.location_osid = stagingOsid;
            const support = positionExisting102nd(state);
            support.location_osid = supportStagingOsid;
            state.military.formations![depletedBrigadeId]!.personnel = 499;
            state.political.political_controllers![stagingOsid] = 'RBiH';
            state.political.political_controllers![objectiveOsid] = 'RS';

            assert.equal(
                injectQueuedOperation(state, 'arbih_1st_corps'),
                false,
                `${depletedBrigadeId} below floor must not admit the operation`,
            );
            assert.equal(command.active_operations.length, 0);
            assert.equal(state.political.political_controllers![objectiveOsid], 'RS');
        }
    });

    it('withholds admission when either brigade is disrupted or unavailable', () => {
        const controls: Array<{
            label: string;
            target: string;
            mutate: (formation: FormationState) => void;
        }> = [
            {
                label: '831st disrupted',
                target: brigadeId,
                mutate: (formation) => { formation.disrupted_turns = 1; },
            },
            {
                label: '831st unavailable',
                target: brigadeId,
                mutate: (formation) => { formation.status = 'destroyed' as FormationState['status']; },
            },
            {
                label: '102nd disrupted',
                target: supportBrigadeId,
                mutate: (formation) => { formation.disrupted_turns = 1; },
            },
            {
                label: '102nd unavailable',
                target: supportBrigadeId,
                mutate: (formation) => { formation.status = 'destroyed' as FormationState['status']; },
            },
        ];
        for (const control of controls) {
            const state = makeMinimalState();
            state.meta.turn = 20;
            const command = state.military.corps_command!.arbih_1st_corps!;
            command.active_operations = [];
            command.queued_operations = [name];
            const main = state.military.formations![brigadeId]!;
            main.personnel = 2000;
            main.location_osid = stagingOsid;
            const support = positionExisting102nd(state);
            support.location_osid = supportStagingOsid;
            state.political.political_controllers![stagingOsid] = 'RBiH';
            state.political.political_controllers![objectiveOsid] = 'RS';
            control.mutate(state.military.formations![control.target]!);

            assert.equal(injectQueuedOperation(state, 'arbih_1st_corps'), false, control.label);
            assert.equal(command.active_operations.length, 0, control.label);
            assert.equal(state.political.political_controllers![objectiveOsid], 'RS', control.label);
        }
    });

    it('still honours an explicit RBiH decline and withholds the model operation', () => {
        const state = makeMinimalState();
        state.meta.player_faction = 'RBiH' as FactionId;
        state.meta.turn = 20;
        const command = state.military.corps_command!.arbih_1st_corps!;
        command.active_operations = [];
        command.queued_operations = [name];
        state.political.political_controllers![stagingOsid] = 'RBiH';
        state.political.political_controllers![objectiveOsid] = 'RS';
        state.meta.pending_proposal_reviews = [{
            id: 'PROP_0_historical_op_preplanned_arbih_1st_corps_trnovo_eastern_counterattack',
            turn: state.meta.turn,
            faction: 'RBiH' as FactionId,
            domain: 'ops',
            description: 'Trnovo Eastern Counterattack (Model) - declined by the president.',
            proposed_action: 'HISTORICAL_OP:preplanned:arbih_1st_corps:Trnovo Eastern Counterattack (Model)',
            current_value: 'awaiting_authorization',
            proposed_value: 'authorize',
            accepted: false,
            resolved_turn: state.meta.turn,
        } as never];

        assert.equal(injectQueuedOperation(state, 'arbih_1st_corps'), false);
        assert.equal(command.active_operations.length, 0);
        assert.equal(state.political.political_controllers![objectiveOsid], 'RS');
    });

    it('does not steal the 831st from an already active Operation Circle', () => {
        const state = makeMinimalState();
        state.meta.turn = 20;
        const command = state.military.corps_command!.arbih_1st_corps!;
        command.active_operations = [];
        command.queued_operations = ['Operation Circle'];
        for (const circleBrigade of [
            'arbih_801st_light',
            'arbih_802nd_light',
            supportBrigadeId,
        ]) {
            state.military.formations![circleBrigade]!.location_osid = 'op:gorazde:osjecani_2';
        }
        state.political.political_controllers!['op:gorazde:osjecani_2'] = 'RBiH';

        assert.equal(injectQueuedOperation(state, 'arbih_1st_corps'), true);
        const circle = command.active_operations.find((active) => active.name === 'Operation Circle');
        assert.ok(circle);
        assert.ok(circle!.participating_brigades.includes(supportBrigadeId));

        command.queued_operations = [name];
        assert.equal(injectQueuedOperation(state, 'arbih_1st_corps'), false);
        assert.equal(command.active_operations.some((active) => active.name === name), false);
        assert.ok(
            command.active_operations
                .find((active) => active.name === 'Operation Circle')!
                .participating_brigades
                .includes(supportBrigadeId),
            'Operation Circle must retain the 831st',
        );
    });

    const osjecaniOsid = 'op:gorazde:osjecani_2';
    const gorazdeOsid = 'op:gorazde:gorazde_2';
    const circleBrigadeIds = ['arbih_801st_light', 'arbih_802nd_light'];

    /**
     * Small local fixture for the direct writer. Only existing authored units are
     * used: the 831st main and 102nd support plus Circle's nonshared 801st/802nd.
     * Clearing every corps keeps unrelated startup queues from masking the writer
     * contract under test.
     */
    function makeQueuedHeadFixture(queue: readonly string[], mainLocation: string) {
        const state = makeMinimalState();
        state.meta.turn = 14;
        delete state.meta.player_faction;
        for (const corps of Object.values(state.military.corps_command!)) {
            corps.active_operations = [];
            corps.queued_operations = [];
        }
        const command = state.military.corps_command!.arbih_1st_corps!;
        command.queued_operations = [...queue];
        state.military.brigade_movement_orders = {};
        state.military.brigade_movement_state = {};
        const main = state.military.formations![brigadeId]!;
        main.personnel = 2000;
        main.location_osid = mainLocation as any;
        const support = positionExisting102nd(state);
        support.location_osid = supportStagingOsid as any;
        for (const circleBrigade of circleBrigadeIds) {
            state.military.formations![circleBrigade]!.location_osid = gorazdeOsid as any;
        }
        state.political.political_controllers![stagingOsid] = 'RBiH';
        state.political.political_controllers![osjecaniOsid] = 'RBiH';
        state.political.political_controllers![objectiveOsid] = 'RS';
        return { state, command, main, support };
    }

    it('holds an already-arrived queued head at its authored staging areas instead of letting lower Operation Circle retask the shared 831st', () => {
        const { state, main, support } = makeQueuedHeadFixture([name, 'Operation Circle'], stagingOsid);

        assert.ok(
            getQueuedDatedPrestageBrigadeIds(state).has(brigadeId),
            'the already-arrived head owns the shared 831st before the writer runs',
        );
        assert.ok(getQueuedDatedPrestageBrigadeIds(state).has(supportBrigadeId));

        prestageDeferredPrePlannedElites(state);

        assert.equal(main.location_osid, stagingOsid, 'the arrived head must not teleport');
        assert.equal(
            state.military.brigade_movement_orders?.[brigadeId],
            undefined,
            'lower Operation Circle must not order the queued head 831st away from Delijas',
        );
        assert.equal(support.location_osid, supportStagingOsid, 'the arrived 102nd must not teleport');
        assert.equal(
            state.military.brigade_movement_orders?.[supportBrigadeId],
            undefined,
            'the 102nd is already at its authored head staging area',
        );

        for (const circleBrigade of circleBrigadeIds) {
            assert.equal(
                state.military.formations![circleBrigade]!.location_osid,
                gorazdeOsid,
                `${circleBrigade} must not teleport when ordered forward`,
            );
            assert.deepEqual(
                state.military.brigade_movement_orders?.[circleBrigade],
                {
                    destination_sids: [osjecaniOsid],
                    stance: 'column',
                    owner: 'authored_preplanned',
                },
                `${circleBrigade} is not shared with the queued head and must still march`,
            );
        }
        assert.equal(state.political.political_controllers![stagingOsid], 'RBiH');
        assert.equal(state.political.political_controllers![osjecaniOsid], 'RBiH');
        assert.equal(state.political.political_controllers![objectiveOsid], 'RS');
    });

    it('lets the queued head march its own 831st to Delijas and keeps lower Operation Circle from replacing that order', () => {
        const { state, main, support } = makeQueuedHeadFixture([name, 'Operation Circle'], mainApproachOsid);

        prestageDeferredPrePlannedElites(state);

        assert.equal(main.location_osid, mainApproachOsid, 'authored march must not teleport');
        assert.deepEqual(
            state.military.brigade_movement_orders?.[brigadeId],
            {
                destination_sids: [stagingOsid],
                stance: 'column',
                owner: 'authored_preplanned',
            },
            'the queued head must keep its own Delijas march against lower Circle',
        );
        assert.equal(support.location_osid, supportStagingOsid);
        assert.equal(state.military.brigade_movement_orders?.[supportBrigadeId], undefined);
        for (const circleBrigade of circleBrigadeIds) {
            assert.deepEqual(state.military.brigade_movement_orders?.[circleBrigade], {
                destination_sids: [osjecaniOsid],
                stance: 'column',
                owner: 'authored_preplanned',
            });
        }
    });

    it('does not freeze the 831st for a future-dated queued head before Operation Circle prestages', () => {
        const { state, main } = makeQueuedHeadFixture(['Operation Circle', name], mainApproachOsid);
        state.meta.turn = 7;

        assert.equal(
            getQueuedDatedPrestageBrigadeIds(state).has(brigadeId),
            false,
            'the future-dated head does not reserve the 831st at turn 7',
        );

        prestageDeferredPrePlannedElites(state);

        assert.equal(main.location_osid, mainApproachOsid);
        assert.deepEqual(
            state.military.brigade_movement_orders?.[brigadeId],
            {
                destination_sids: [stagingOsid],
                stance: 'column',
                owner: 'authored_preplanned',
            },
            'the lower dated Trnovo plan may still start its own march before head prestage',
        );
        for (const circleBrigade of circleBrigadeIds) {
            assert.equal(
                state.military.brigade_movement_orders?.[circleBrigade],
                undefined,
                'Operation Circle has not reached its prestage date',
            );
        }
    });

    it('lets an active queued head Operation Circle order its own 831st to Osjecani at its prestage date', () => {
        const { state, main } = makeQueuedHeadFixture(['Operation Circle', name], stagingOsid);

        assert.ok(getQueuedDatedPrestageBrigadeIds(state).has(supportBrigadeId));

        prestageDeferredPrePlannedElites(state);

        assert.equal(main.location_osid, stagingOsid);
        assert.deepEqual(
            state.military.brigade_movement_orders?.[supportBrigadeId],
            {
                destination_sids: [osjecaniOsid],
                stance: 'column',
                owner: 'authored_preplanned',
            },
            'the active queued head may still march its own 831st to Osjecani',
        );
    });

    // Amended 2026-11-25, player-override model (§14.10a, ruling Q2): prestage has no 1.0 surface,
    // so a selected Full Control RBiH player's staff prestage exactly as with no player.
    it('generates the same queued prestage orders for a selected RBiH player as with no player', () => {
        const { state, main, support } = makeQueuedHeadFixture([name, 'Operation Circle'], mainApproachOsid);
        const { state: bot, main: botMain, support: botSupport } = makeQueuedHeadFixture([name, 'Operation Circle'], mainApproachOsid);
        state.meta.player_faction = 'RBiH' as FactionId;

        assert.deepEqual(
            [...getQueuedDatedPrestageBrigadeIds(state)].sort(),
            [...getQueuedDatedPrestageBrigadeIds(bot)].sort(),
        );

        prestageDeferredPrePlannedElites(state);
        prestageDeferredPrePlannedElites(bot);

        for (const authoredId of [brigadeId, supportBrigadeId, ...circleBrigadeIds]) {
            assert.deepEqual(
                state.military.brigade_movement_orders?.[authoredId],
                bot.military.brigade_movement_orders?.[authoredId],
                `${authoredId} is ordered for a selected player as for the staff with no player`,
            );
        }
        assert.equal(main.location_osid, botMain.location_osid);
        assert.equal(support.location_osid, botSupport.location_osid);
    });

    it('releases the 831st to the normal Osjecani march when the head leaves the queue', () => {
        const { state, main } = makeQueuedHeadFixture(['Operation Circle'], stagingOsid);

        prestageDeferredPrePlannedElites(state);

        assert.equal(main.location_osid, stagingOsid);
        assert.deepEqual(
            state.military.brigade_movement_orders?.[supportBrigadeId],
            {
                destination_sids: [osjecaniOsid],
                stance: 'column',
                owner: 'authored_preplanned',
            },
            'without the queued head hold, the 831st joins the normal Circle march',
        );
        for (const circleBrigade of circleBrigadeIds) {
            assert.deepEqual(state.military.brigade_movement_orders?.[circleBrigade], {
                destination_sids: [osjecaniOsid],
                stance: 'column',
                owner: 'authored_preplanned',
            });
        }
    });

    it('does not retask the 831st owned by another active operation while nonshared Circle brigades still march', () => {
        const { state, command, main } = makeQueuedHeadFixture(['Operation Circle'], stagingOsid);
        command.active_operations.push({
            name: 'Other Held Operation',
            type: 'sector_attack',
            phase: 'execution',
            started_turn: 10,
            phase_started_turn: 10,
            participating_brigades: [brigadeId],
            objectives: [objectiveOsid],
            current_objective_index: 0,
            momentum: 0,
            failure_count: 0,
            consecutive_failures_on_current: 0,
            attack_attempt_count: 0,
            objective_capture_count: 0,
            movement_only_execution_turns: 0,
            idle_execution_turn_streak: 0,
        } as unknown as CorpsOperation);
        const manualOrder = {
            destination_sids: [stagingOsid],
            stance: 'column' as const,
        };
        state.military.brigade_movement_orders![brigadeId] = manualOrder;
        const supportTransit = {
            status: 'in_transit' as const,
            stance: 'column' as const,
            destination_sids: [supportStagingOsid],
            path: [supportStagingOsid],
            turns_remaining: 1,
        };
        state.military.brigade_movement_state![supportBrigadeId] = supportTransit as any;

        prestageDeferredPrePlannedElites(state);

        assert.deepEqual(
            state.military.brigade_movement_orders?.[brigadeId],
            manualOrder,
            'an active operation owns the 831st; the queued writer must not retask it',
        );
        assert.deepEqual(
            state.military.brigade_movement_state?.[supportBrigadeId],
            supportTransit,
            'existing in-transit movement must be preserved',
        );
        for (const circleBrigade of circleBrigadeIds) {
            assert.deepEqual(
                state.military.brigade_movement_orders?.[circleBrigade],
                {
                    destination_sids: [osjecaniOsid],
                    stance: 'column',
                    owner: 'authored_preplanned',
                },
                `${circleBrigade} is not owned by the other operation and must still march`,
            );
        }
        assert.equal(main.location_osid, stagingOsid);
    });
});

describe('Brcko Corridor Counterpressure (Model)', () => {
    const name = 'Brcko Corridor Counterpressure (Model)';
    const brigadeId = 'rs_2nd_posavina_light_infantry';
    const stagingOsid = 'op:brcko:donji_rahic';
    const objectiveOsid = 'op:brcko:potocari_2';

    function makeCounterpressureFixture(turn: number): {
        state: GameState;
        command: CorpsCommandState;
        formation: FormationState;
    } {
        const state = makeMinimalState();
        state.meta.turn = turn;
        delete state.meta.player_faction;
        const command = state.military.corps_command!.vrs_east_bosnian!;
        command.active_operations = [];
        delete command.queued_operations;
        state.military.brigade_movement_orders = {};
        state.military.brigade_movement_state = {};
        const formation = state.military.formations![brigadeId]!;
        formation.personnel = 750;
        formation.location_osid = stagingOsid;
        state.political.political_controllers![stagingOsid] = 'RS';
        state.political.political_controllers![objectiveOsid] = 'RBiH';
        return { state, command, formation };
    }

    it('authors the exact unadopted local counterpressure model without overrides', () => {
        const operation = _ALL_PRE_PLANNED.find((def) => def.name === name);
        assert.ok(operation);
        assert.equal(operation.corps, 'vrs_east_bosnian');
        assert.equal(operation.faction, 'RS');
        assert.equal(operation.staging_osid, stagingOsid);
        assert.equal(operation.enqueue_from, 82);
        assert.equal(operation.prestage_from, 82);
        assert.equal(operation.available_from, 91);
        assert.equal(operation.planning_duration, 2);
        assert.equal(operation.minimum_viable_participants, 1);
        assert.equal(operation.minimum_assembled_participants, 1);
        assert.equal(operation.axes.length, 1);
        assert.equal(operation.axes[0]?.axis_id, 'brcko_local_counterpressure');
        assert.equal(operation.axes[0]?.name, 'Local Brcko Counterpressure');
        assert.deepEqual(operation.axes[0]?.brigades, [brigadeId]);
        assert.deepEqual(operation.axes[0]?.objectives, [objectiveOsid]);
        assert.equal(operation.axes[0]?.staging_osid, stagingOsid);
        for (const excluded of [
            'min_attack_outcome',
            'execution_attack_power_mult',
            'coordinated_advance',
            'sync_operation_name',
            'army_hq_op_id',
            'force_launch',
        ]) {
            assert.equal((operation as any)[excluded], undefined);
        }
        for (const axis of operation.axes) {
            assert.equal(axis.minimum_forward_brigades, undefined);
            assert.equal(axis.minimum_staged_brigades, undefined);
            assert.equal((axis as any).force_launch, undefined);
        }
    });

    it('stays unqueued at turn 81 and takes dated DonjiRahic ownership at turn 82 without moving the formation', () => {
        const { state, command, formation } = makeCounterpressureFixture(81);
        const controllersBefore = structuredClone(state.political.political_controllers);
        const positionBefore = formation.location_osid;
        assert.equal(positionBefore, stagingOsid);

        prestageDeferredPrePlannedElites(state);

        assert.ok(
            !command.queued_operations?.includes(name),
            'turn 81 is before the authored enqueue date',
        );
        assert.ok(
            !getQueuedDatedPrestageBrigadeIds(state).has(brigadeId),
            'the future-dated plan must not reserve the 2nd Posavina at turn 81',
        );
        assert.equal(formation.location_osid, positionBefore);
        assert.equal(state.military.brigade_movement_orders?.[brigadeId], undefined);
        assert.equal(command.active_operations.some((operation) => operation.name === name), false);
        assert.deepEqual(state.political.political_controllers, controllersBefore);

        state.meta.turn = 82;
        prestageDeferredPrePlannedElites(state);

        assert.ok(command.queued_operations?.includes(name));
        // Isolate this dated queue head so the reservation assertions cannot pass
        // because some other plan happens to hold the slot.
        command.queued_operations = [name];
        assert.ok(
            getQueuedDatedPrestageBrigadeIds(state).has(brigadeId),
            'the dated queue head reserves the 2nd Posavina from turn 82',
        );
        assert.ok(getHeadQueuedPrePlannedBrigadeIds(state).has(brigadeId));
        assert.equal(formation.location_osid, positionBefore, 'dated ownership must not teleport');
        assert.equal(stagingOsid, positionBefore);
        assert.equal(state.military.brigade_movement_orders?.[brigadeId], undefined);
        assert.equal(command.active_operations.length, 0);
        assert.deepEqual(state.political.political_controllers, controllersBefore);
        assert.equal(state.political.political_controllers![stagingOsid], 'RS');
        assert.equal(state.political.political_controllers![objectiveOsid], 'RBiH');

        state.meta.turn = 90;
        assert.equal(injectQueuedOperation(state, 'vrs_east_bosnian'), false);
        assert.equal(command.active_operations.length, 0);
        assert.ok(command.queued_operations?.includes(name));
        assert.equal(state.political.political_controllers![objectiveOsid], 'RBiH');
    });

    it('injects at turn 91 the exact sole roster and axis through the normal builder without moving or flipping control', () => {
        const { state, command, formation } = makeCounterpressureFixture(91);
        command.queued_operations = [name];
        const controllersBefore = structuredClone(state.political.political_controllers);
        const positionBefore = formation.location_osid;

        assert.equal(injectQueuedOperation(state, 'vrs_east_bosnian'), true);

        const operation = command.active_operations.find((active) => active.name === name);
        assert.ok(operation);
        assert.equal(operation!.is_pre_planned, true);
        assert.equal(operation!.phase, 'planning');
        assert.equal(operation!.planning_duration, 2);
        assert.deepEqual(operation!.participating_brigades, [brigadeId]);
        assert.equal(operation!.axes?.length, 1);
        const axis = operation!.axes?.[0];
        assert.ok(axis);
        assert.equal(axis!.axis_id, 'brcko_local_counterpressure');
        assert.equal(axis!.name, 'Local Brcko Counterpressure');
        assert.deepEqual(axis!.assigned_brigades, [brigadeId]);
        assert.equal(axis!.main_brigade, brigadeId);
        assert.equal(axis!.support_brigades, undefined);
        assert.deepEqual(axis!.objectives, [objectiveOsid]);
        assert.equal(axis!.staging_osid, stagingOsid);
        assert.equal(command.queued_operations, undefined);
        assert.equal(formation.location_osid, positionBefore);
        assert.equal(formation.location_osid, stagingOsid);
        assert.deepEqual(state.political.political_controllers, controllersBefore);
        assert.equal(state.political.political_controllers![stagingOsid], 'RS');
        assert.equal(state.political.political_controllers![objectiveOsid], 'RBiH');
    });

    it('refuses a fresh turn-91 queue when the 2nd Posavina is below the 500-man attack floor', () => {
        const { state, command, formation } = makeCounterpressureFixture(91);
        command.queued_operations = [name];
        formation.personnel = 499;

        assert.equal(injectQueuedOperation(state, 'vrs_east_bosnian'), false);
        assert.equal(command.active_operations.length, 0);
        assert.ok(command.queued_operations?.includes(name));
        assert.equal(formation.location_osid, stagingOsid);
        assert.equal(state.political.political_controllers![objectiveOsid], 'RBiH');
    });

    it('honours an explicit RS decline and withholds the model counterpressure', () => {
        const { state, command } = makeCounterpressureFixture(91);
        state.meta.player_faction = 'RS' as FactionId;
        command.queued_operations = [name];
        state.meta.pending_proposal_reviews = [{
            id: 'PROP_91_historical_op_preplanned_vrs_east_bosnian_brcko_corridor_counterpressure_model',
            turn: state.meta.turn,
            faction: 'RS' as FactionId,
            domain: 'ops',
            description: 'Brcko Corridor Counterpressure (Model) - declined by the president.',
            proposed_action: 'HISTORICAL_OP:preplanned:vrs_east_bosnian:Brcko Corridor Counterpressure (Model)',
            current_value: 'awaiting_authorization',
            proposed_value: 'authorize',
            accepted: false,
            resolved_turn: state.meta.turn,
        } as never];

        assert.equal(injectQueuedOperation(state, 'vrs_east_bosnian'), false);
        assert.equal(command.active_operations.length, 0);
        assert.equal(state.political.political_controllers![objectiveOsid], 'RBiH');
    });

    it('releases a friendly objective without re-queueing, reserving, or moving the brigade', () => {
        const { state, command, formation } = makeCounterpressureFixture(91);
        command.queued_operations = [name];
        state.political.political_controllers![objectiveOsid] = 'RS';
        const controllersBefore = structuredClone(state.political.political_controllers);
        const positionBefore = formation.location_osid;

        assert.ok(
            getQueuedDatedPrestageBrigadeIds(state).has(brigadeId),
            'the dated queue head initially reserves the brigade',
        );

        assert.equal(injectQueuedOperation(state, 'vrs_east_bosnian'), false);
        assert.equal(command.active_operations.some((active) => active.name === name), false);
        assert.equal(command.queued_operations, undefined);
        assert.ok(!getQueuedDatedPrestageBrigadeIds(state).has(brigadeId));
        assert.ok(!getHeadQueuedPrePlannedBrigadeIds(state).has(brigadeId));
        assert.equal(formation.location_osid, positionBefore);
        assert.equal(formation.location_osid, stagingOsid);
        assert.deepEqual(state.political.political_controllers, controllersBefore);
        assert.equal(state.political.political_controllers![objectiveOsid], 'RS');
        assert.deepEqual(
            state.military.preplanned_operations_satisfied_by_start,
            [{
                corps_id: 'vrs_east_bosnian',
                operation_name: name,
                faction: 'RS',
                turn: 91,
                objective_count: 1,
            }],
        );

        state.meta.turn = 92;
        prestageDeferredPrePlannedElites(state);

        assert.ok(!(command as CorpsCommandState).queued_operations?.includes(name));
        assert.ok(!getQueuedDatedPrestageBrigadeIds(state).has(brigadeId));
        assert.ok(!getHeadQueuedPrePlannedBrigadeIds(state).has(brigadeId));
        assert.equal(formation.location_osid, positionBefore);
        assert.equal(state.military.brigade_movement_orders?.[brigadeId], undefined);
        assert.equal(command.active_operations.some((active) => active.name === name), false);
        assert.deepEqual(state.political.political_controllers, controllersBefore);
    });
});
