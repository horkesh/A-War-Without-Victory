/**
 * OUTSIDE-QUEUE-PRESTAGE-RESERVE (calib2 jan93, rulings §430.4, §205.4 flag, default off).
 *
 * An outside-queue hold is never written to `queued_operations`, so the queued-head reader
 * (`getQueuedDatedPrestageBrigadeIds`) never reserves its same-corps roster brigade, and the two
 * sector writers (brigade_assignment, phase 37; brigade_front_distribution, phase 41) moved it
 * off the staging cell in the turn it arrived (part 42: the 286th at Gurdići). With the flag on,
 * both writers' participant sets hold it while the prestage marshals it and it is not yet
 * admitted: at its staging cell, or moving there. With the flag off, nothing changes.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { buildOperationParticipantSet as assignmentParticipants } from '../src/sim/combat/brigade_assignment.js';
import { buildOperationParticipantSet as distributionParticipants } from '../src/sim/combat/brigade_front_distribution.js';
import { OUTSIDE_QUEUE_PRESTAGE_RESERVE } from '../src/sim/combat/bot_constants.js';
import {
    _ALL_PRE_PLANNED,
    getOutsideQueueHoldPrestageReservedBrigadeIds,
    getQueuedDatedPrestageBrigadeIds,
} from '../src/sim/combat/pre_planned_operations.js';
import type {
    CorpsCommandState,
    CorpsOperation,
    FactionId,
    FormationState,
    GameState,
} from '../src/state/game_state.js';

const HOLD = 'Olovo Gurdići Hold (Model)';
const CORPS = 'arbih_2nd_corps';
const STAGING = 'op:olovo:gurdici_2';
const OFF_STAGING = 'op:olovo:olovo_2';
const ROSTER = 'arbih_287th_mountain';
const ADMITTED = 'arbih_1st_olovo';

function command(operations: CorpsOperation[] = []): CorpsCommandState {
    return {
        command_span: 5,
        subordinate_count: 10,
        og_slots: 0,
        active_ogs: [],
        active_operations: operations,
        corps_exhaustion: 0,
        stance: 'balanced',
    } as unknown as CorpsCommandState;
}

function brigade(id: string, corpsId: string, location: string): FormationState {
    return {
        id, name: id, faction: 'RBiH', corps_id: corpsId, kind: 'brigade', status: 'active',
        personnel: 1500, cohesion: 70, morale: 80, location_osid: location,
    } as FormationState;
}

function hold(participants: string[], phase: CorpsOperation['phase'] = 'planning'): CorpsOperation {
    return {
        name: HOLD,
        type: 'sector_attack',
        phase,
        started_turn: 21,
        phase_started_turn: 21,
        is_pre_planned: true,
        participating_brigades: [...participants],
        objectives: [STAGING],
        current_objective_index: 0,
        momentum: 0,
        failure_count: 0,
        consecutive_failures_on_current: 0,
        attack_attempt_count: 0,
        objective_capture_count: 0,
        movement_only_execution_turns: 0,
        idle_execution_turn_streak: 0,
    } as unknown as CorpsOperation;
}

function state(turn: number, formations: FormationState[], operations: CorpsOperation[] = [hold([ADMITTED])]): GameState {
    return {
        meta: { turn, phase: 'war', seed: 'outside-queue-prestage-reserve' },
        factions: [{ id: 'HRHB' }, { id: 'RBiH' }, { id: 'RS' }],
        military: {
            formations: Object.fromEntries(formations.map((f) => [f.id, f])),
            corps_command: { [CORPS]: command(operations) },
        },
        political: { political_controllers: { [STAGING]: 'RBiH' as FactionId, [OFF_STAGING]: 'RBiH' as FactionId } },
    } as unknown as GameState;
}

const arrived = (turn = 22) => state(turn, [
    brigade(ADMITTED, CORPS, STAGING),
    brigade(ROSTER, CORPS, STAGING),
]);

describe('OUTSIDE-QUEUE-PRESTAGE-RESERVE (rulings §430.4)', () => {
    it('is ON for measurement (default off on its own commit), and the fixture is the outside-queue Olovo Gurdići Hold', () => {
        assert.equal(OUTSIDE_QUEUE_PRESTAGE_RESERVE, true); // ON for measurement (rulings §430.4)
        const def = _ALL_PRE_PLANNED.find((d) => d.name === HOLD);
        assert.equal(def?.outside_authored_queue, true);
        assert.equal(def?.corps, CORPS);
        assert.equal(def?.prestage_from, 20);
        assert.equal(def?.stand_down_from, 46);
        assert.ok(def?.axes.some((a) => a.staging_osid === STAGING && a.brigades.includes(ROSTER)));
    });

    it('a roster brigade that arrives at staging stays there with ON (both writers reserve it); with OFF it is free to be moved', () => {
        const s = arrived();
        // The defect: the queued-head reader never sees an outside-queue hold.
        assert.equal(getQueuedDatedPrestageBrigadeIds(s).has(ROSTER), false);
        assert.ok(getOutsideQueueHoldPrestageReservedBrigadeIds(s).has(ROSTER));

        assert.ok(assignmentParticipants(s as never, true).has(ROSTER), 'phase 37 writer, ON');
        assert.ok(distributionParticipants(s, true).has(ROSTER), 'phase 41 writer, ON');
        assert.equal(assignmentParticipants(s as never, false).has(ROSTER), false, 'phase 37 writer, OFF');
        assert.equal(distributionParticipants(s, false).has(ROSTER), false, 'phase 41 writer, OFF');
        // The default follows the flag (ON here).
        assert.equal(assignmentParticipants(s as never).has(ROSTER), true);
        assert.equal(distributionParticipants(s).has(ROSTER), true);
    });

    it('reserves a roster brigade moving to staging (order or transit), not one moving elsewhere', () => {
        const ordered = state(21, [brigade(ADMITTED, CORPS, STAGING), brigade(ROSTER, CORPS, OFF_STAGING)]);
        ordered.military.brigade_movement_orders = {
            [ROSTER]: { destination_sids: [STAGING], stance: 'column', owner: 'authored_preplanned' },
        } as never;
        assert.ok(getOutsideQueueHoldPrestageReservedBrigadeIds(ordered).has(ROSTER));

        const transit = state(21, [brigade(ADMITTED, CORPS, STAGING), brigade(ROSTER, CORPS, OFF_STAGING)]);
        transit.military.brigade_movement_state = {
            [ROSTER]: { status: 'in_transit', destination_sids: [STAGING], owner: 'authored_preplanned' },
        } as never;
        assert.ok(getOutsideQueueHoldPrestageReservedBrigadeIds(transit).has(ROSTER));

        const idle = state(21, [brigade(ADMITTED, CORPS, STAGING), brigade(ROSTER, CORPS, OFF_STAGING)]);
        assert.equal(getOutsideQueueHoldPrestageReservedBrigadeIds(idle).has(ROSTER), false, 'off staging, no movement');
        idle.military.brigade_movement_orders = {
            [ROSTER]: { destination_sids: ['op:olovo:solun'], stance: 'column', owner: 'bot_discretionary' },
        } as never;
        assert.equal(getOutsideQueueHoldPrestageReservedBrigadeIds(idle).has(ROSTER), false, 'moving elsewhere');
    });

    it('holds nothing more: not an admitted brigade, not outside the prestage window, not another corps', () => {
        const s = arrived();
        assert.equal(getOutsideQueueHoldPrestageReservedBrigadeIds(s).has(ADMITTED), false, 'admitted');

        assert.equal(getOutsideQueueHoldPrestageReservedBrigadeIds(arrived(19)).size, 0, 'before prestage_from');
        assert.equal(getOutsideQueueHoldPrestageReservedBrigadeIds(arrived(46)).size, 0, 'stand_down_from');

        const executing = state(25, [brigade(ADMITTED, CORPS, STAGING), brigade(ROSTER, CORPS, STAGING)], [hold([ADMITTED], 'execution')]);
        assert.equal(getOutsideQueueHoldPrestageReservedBrigadeIds(executing).size, 0, 'live op past planning');

        const otherCorps = state(22, [brigade(ADMITTED, CORPS, STAGING), brigade(ROSTER, 'arbih_1st_corps', STAGING)]);
        assert.equal(getOutsideQueueHoldPrestageReservedBrigadeIds(otherCorps).has(ROSTER), false, 'other corps');

        const committed = arrived();
        committed.military.corps_command![CORPS]!.active_operations.push({
            ...hold([ROSTER]), name: 'Operacija Druga', is_pre_planned: false,
        } as CorpsOperation);
        assert.equal(getOutsideQueueHoldPrestageReservedBrigadeIds(committed).has(ROSTER), false, 'committed to another op');
    });
});
