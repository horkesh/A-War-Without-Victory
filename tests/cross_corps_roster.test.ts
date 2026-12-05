/**
 * CROSS-CORPS-ROSTER (rulings §240; register 2026-12-05).
 *
 * A brigade on another corps' operation or authored plan belongs to that plan until it
 * ends. Two failures were measured on calib2/jan1993 (p3):
 *  - V-B2, the double-commit crash: the 3rd Corps' bot Operacija Odbrana took the 314th
 *    while it was a participant of the 1st Corps' Breza Line Hold, and every run aborted
 *    at t22 on `operation.participant_double_committed`.
 *  - V-B1, the pull-away: the 303rd (3rd Corps), prestaging to Podgora for the same hold,
 *    was sent to a 3rd Corps front gap (t18-t20), never admitted (a same-corps admission
 *    check), and taken by the 3rd Corps' bot Operacija Biser at t27.
 * The tests cover the general case (any faction, any live operation, every authored plan
 * that borrows a brigade), not only Breza.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';

import {
    admitAuthoredPrePlannedReinforcements,
    getCrossCorpsAuthoredHeldBrigadeIds,
    isPrePlannedOperationPastStandDown,
    _ALL_PRE_PLANNED,
} from '../src/sim/combat/pre_planned_operations.js';
import { allocateBrigades } from '../src/sim/combat/commander/allocate.js';
import { buildOperationParticipantSet } from '../src/sim/combat/brigade_assignment.js';
import { assertOperationLifecycle } from '../src/sim/combat/assert_operation_lifecycle.js';
import type { ZoneId } from '../src/sim/combat/commander/commander_state.js';
import type {
    CorpsCommandState,
    CorpsOperation,
    FactionId,
    FormationId,
    FormationState,
    GameState,
} from '../src/state/game_state.js';
import {
    DEFAULT_COMMANDER_PERSONALITY,
    makeCommanderEval,
    makeCommanderForces,
    makeCommanderZone,
} from './_helpers/commander.js';

const HOLD = 'Breza Line Hold (Model)';
const PODGORA = 'op:breza:podgora';

function command(operations: CorpsOperation[] = [], queued: string[] = []): CorpsCommandState {
    return {
        command_span: 5,
        subordinate_count: 10,
        og_slots: 0,
        active_ogs: [],
        active_operations: operations,
        queued_operations: queued,
        corps_exhaustion: 0,
        stance: 'balanced',
    } as unknown as CorpsCommandState;
}

function brigade(id: string, faction: FactionId, corpsId: string, location: string): FormationState {
    return {
        id, name: id, faction, corps_id: corpsId, kind: 'brigade', status: 'active',
        personnel: 1500, cohesion: 70, morale: 80, location_osid: location,
    } as FormationState;
}

function operation(
    name: string,
    participants: string[],
    phase: CorpsOperation['phase'],
    extra: Partial<CorpsOperation> = {},
): CorpsOperation {
    return {
        name,
        type: 'sector_attack',
        phase,
        started_turn: 21,
        phase_started_turn: 21,
        participating_brigades: [...participants],
        objectives: ['op:ilijas:podlugovi'],
        current_objective_index: 0,
        momentum: 0,
        failure_count: 0,
        consecutive_failures_on_current: 0,
        attack_attempt_count: 0,
        objective_capture_count: 0,
        movement_only_execution_turns: 0,
        idle_execution_turn_streak: 0,
        ...extra,
    } as unknown as CorpsOperation;
}

function state(
    turn: number,
    formations: FormationState[],
    commands: Record<string, CorpsCommandState>,
    controllers: Record<string, FactionId> = {},
): GameState {
    return {
        meta: { turn, phase: 'war', seed: 'cross-corps-roster' },
        factions: [{ id: 'HRHB' }, { id: 'RBiH' }, { id: 'RS' }],
        military: {
            formations: Object.fromEntries(formations.map((f) => [f.id, f])),
            corps_command: commands,
        },
        political: { political_controllers: controllers },
    } as unknown as GameState;
}

/** The home corps' commander pool: what every bot op builder draws on (surplus) or garrisons. */
function homeCorpsPool(held: ReadonlySet<FormationId>, brigadeIds: string[]) {
    const zone = makeCommanderZone({
        zone_id: 'zone:home:0' as ZoneId,
        posture: 'projecting',
        front_edge_count: 20,
        assigned_brigades: brigadeIds as FormationId[],
    });
    const evals = brigadeIds.map((id) => makeCommanderEval({ brigade_id: id as FormationId, current_zone: zone.zone_id }));
    return allocateBrigades([zone], makeCommanderForces(evals, [zone]), DEFAULT_COMMANDER_PERSONALITY, held);
}

describe('CROSS-CORPS-ROSTER: the double-commit (p3 V-B2)', () => {
    it("keeps another corps' live participant out of its home corps' pool, so no bot op can double-commit it", () => {
        const s = state(22, [
            brigade('arbih_131st_light', 'RBiH', 'arbih_1st_corps', PODGORA),
            brigade('arbih_314th_slavna_liberation', 'RBiH', 'arbih_3rd_corps', PODGORA),
            brigade('arbih_333rd_mountain', 'RBiH', 'arbih_3rd_corps', 'op:kakanj:sopotnica'),
        ], {
            arbih_1st_corps: command([operation(HOLD, ['arbih_131st_light', 'arbih_314th_slavna_liberation'], 'planning', { is_pre_planned: true })]),
            arbih_3rd_corps: command(),
        });

        const held = getCrossCorpsAuthoredHeldBrigadeIds(s);
        assert.ok(held.has('arbih_314th_slavna_liberation'));
        assert.equal(held.has('arbih_131st_light'), false, "the hold's own corps brigade is not cross-corps");

        const pool = homeCorpsPool(held, ['arbih_314th_slavna_liberation', 'arbih_333rd_mountain']);
        const surplus = pool.surplus_pool.map((ev) => ev.brigade_id);
        assert.equal(surplus.includes('arbih_314th_slavna_liberation'), false);
        assert.equal(pool.garrison_locks.some((lock) => lock.brigade_id === 'arbih_314th_slavna_liberation'), false);
        assert.ok(surplus.includes('arbih_333rd_mountain') || pool.garrison_locks.length > 0);

        // The crash it prevents: the same brigade in a home-corps op is a lifecycle error.
        s.military.corps_command!.arbih_3rd_corps!.active_operations.push(
            operation('Operacija Odbrana', ['arbih_314th_slavna_liberation', 'arbih_333rd_mountain'], 'planning'),
        );
        assert.ok(assertOperationLifecycle(s).some((issue) => issue.code === 'operation.participant_double_committed'));
    });

    it('is faction-blind and reads any live operation, not only authored ones; recovery releases the brigade', () => {
        const s = state(30, [
            brigade('rs_visegrad_brigade', 'RS', 'vrs_drina', 'op:visegrad:dobrun'),
            brigade('hvo_test_brigade', 'HRHB', 'hvo_operative_zone_a', 'op:mostar:x'),
        ], {
            vrs_herzegovina: command([operation('Any bot op', ['rs_visegrad_brigade'], 'execution')]),
            hvo_operative_zone_b: command([operation('Recovering op', ['hvo_test_brigade'], 'recovery')]),
            vrs_drina: command(),
        });
        const held = getCrossCorpsAuthoredHeldBrigadeIds(s);
        assert.ok(held.has('rs_visegrad_brigade'));
        assert.equal(held.has('hvo_test_brigade'), false);
    });

    it('holds every brigade an authored plan borrows from another corps while that plan is live', () => {
        const oob = JSON.parse(readFileSync('data/source/oob_brigades.json', 'utf8'));
        const rows: Array<{ id: string; corps?: string; faction?: string }> = Array.isArray(oob) ? oob : (oob.brigades ?? Object.values(oob));
        const homeCorps = new Map(rows.map((row) => [row.id, row.corps]));
        let borrowedCount = 0;
        for (const def of _ALL_PRE_PLANNED) {
            const borrowed = def.axes.flatMap((axis) => axis.brigades)
                .filter((id) => homeCorps.get(id) != null && homeCorps.get(id) !== def.corps);
            if (borrowed.length === 0) continue;
            borrowedCount += borrowed.length;
            const s = state(
                def.available_from ?? 0,
                borrowed.map((id) => brigade(id, def.faction, homeCorps.get(id)!, def.staging_osid)),
                { [def.corps]: command([operation(def.name, borrowed, 'planning', { is_pre_planned: true })]) },
            );
            const held = getCrossCorpsAuthoredHeldBrigadeIds(s);
            for (const id of borrowed) assert.ok(held.has(id), `${def.name}: ${id} (home ${homeCorps.get(id)})`);
        }
        // Op Visegrad, Jajce vrbas_west, Visoko–Breza (Guards), the Main Staff elite plans, Breza Line Hold.
        assert.ok(borrowedCount >= 5);
    });
});

describe('CROSS-CORPS-ROSTER: the pull-away and the admission (p3 V-B1)', () => {
    const controllers: Record<string, FactionId> = { 'op:ilijas:podlugovi': 'RS', [PODGORA]: 'RBiH' };
    const garrison = () => [
        brigade('arbih_131st_light', 'RBiH', 'arbih_1st_corps', PODGORA),
        brigade('arbih_147th_light', 'RBiH', 'arbih_1st_corps', PODGORA),
    ];

    it("holds a borrowed brigade the queued plan's prestage is marshaling, and the front fill leaves it alone", () => {
        const hold = _ALL_PRE_PLANNED.find((def) => def.name === HOLD);
        assert.ok(hold?.prestage_from === 14);
        const make = (turn: number) => state(turn, [
            ...garrison(),
            brigade('arbih_303rd_vitezka_mountain', 'RBiH', 'arbih_3rd_corps', 'op:kakanj:donja_papratnica'),
        ], {
            arbih_1st_corps: command([], ['Operation Circle', HOLD]),
            arbih_3rd_corps: command(),
        }, controllers);

        assert.equal(getCrossCorpsAuthoredHeldBrigadeIds(make(13)).has('arbih_303rd_vitezka_mountain'), false, 'before prestage_from');
        const marching = make(18);
        assert.ok(getCrossCorpsAuthoredHeldBrigadeIds(marching).has('arbih_303rd_vitezka_mountain'));
        assert.ok(buildOperationParticipantSet(marching as never).has('arbih_303rd_vitezka_mountain'));
        assert.equal(
            homeCorpsPool(getCrossCorpsAuthoredHeldBrigadeIds(marching), ['arbih_303rd_vitezka_mountain'])
                .surplus_pool.some((ev) => ev.brigade_id === 'arbih_303rd_vitezka_mountain'),
            false,
        );

        // Already committed to its own corps' live operation: the prestage skips it, so it is not held.
        const committed = make(18);
        committed.military.corps_command!.arbih_3rd_corps!.active_operations.push(
            operation('Operacija Biser', ['arbih_303rd_vitezka_mountain'], 'planning'),
        );
        assert.equal(getCrossCorpsAuthoredHeldBrigadeIds(committed).has('arbih_303rd_vitezka_mountain'), false);
    });

    it('admits a borrowed authored brigade that reaches the staging cell while the plan is live', () => {
        const live = operation(HOLD, ['arbih_131st_light', 'arbih_147th_light'], 'planning', {
            is_pre_planned: true,
            axes: [{
                axis_id: 'breza_podgora_hold',
                name: 'Breza Podgora',
                assigned_brigades: ['arbih_131st_light', 'arbih_147th_light'],
                main_brigade: 'arbih_131st_light',
                support_brigades: ['arbih_147th_light'],
                objectives: ['op:ilijas:podlugovi'],
                current_objective_index: 0,
                status: 'executing',
            }] as unknown as CorpsOperation['axes'],
        });
        const s = state(23, [
            ...garrison(),
            brigade('arbih_303rd_vitezka_mountain', 'RBiH', 'arbih_3rd_corps', PODGORA),
        ], {
            arbih_1st_corps: command([live]),
            arbih_3rd_corps: command(),
        }, controllers);

        assert.equal(admitAuthoredPrePlannedReinforcements(s), 1);
        assert.ok(live.participating_brigades.includes('arbih_303rd_vitezka_mountain'));
        assert.ok(live.axes![0]!.assigned_brigades.includes('arbih_303rd_vitezka_mountain'));
        assert.ok(getCrossCorpsAuthoredHeldBrigadeIds(s).has('arbih_303rd_vitezka_mountain'));
        assert.equal(assertOperationLifecycle(s).some((issue) => issue.code === 'operation.participant_double_committed'), false);
    });

    it("stands the hold down at its authored turn, so the borrowed brigade goes home", () => {
        const hold = _ALL_PRE_PLANNED.find((def) => def.name === HOLD);
        assert.equal(hold?.stand_down_from, 33);
        const live = { name: HOLD, is_pre_planned: true } as Pick<CorpsOperation, 'name' | 'is_pre_planned'>;
        assert.equal(isPrePlannedOperationPastStandDown('arbih_1st_corps', live, 32), false);
        assert.equal(isPrePlannedOperationPastStandDown('arbih_1st_corps', live, 33), true);
        assert.equal(isPrePlannedOperationPastStandDown('arbih_3rd_corps', live, 40), false, 'identity is corps + name');
        assert.equal(isPrePlannedOperationPastStandDown('arbih_1st_corps', { ...live, is_pre_planned: false }, 40), false);
    });
});
