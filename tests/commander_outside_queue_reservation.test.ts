/**
 * COMMANDER-OQ-RESERVATION (ruling §610; defect fix; default ON since §612).
 *
 * The commander's plan and probe pools read `getHeadQueuedPrePlannedBrigadeIds`. An
 * `outside_authored_queue` op is never the queue head, so its §453-reserved roster was free to
 * commander plans and probes (part 74: Jelen 2 took Brka Counterattack's 213th and 221st at t129).
 * ON, the roster is held from min(prestage_from, enqueue_from) until the op can inject.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'vitest';

import {
    _ALL_PRE_PLANNED,
    getHeadQueuedPrePlannedBrigadeIds,
    getOutsideQueueCommanderReservedBrigadeIds,
} from '../src/sim/combat/pre_planned_operations.js';
import {
    isCommanderOutsideQueueReservationEnabled,
    setCommanderOutsideQueueReservationOverride,
} from '../src/sim/combat/commander_outside_queue_reservation.js';
import type { CorpsCommandState, CorpsOperation, GameState } from '../src/state/game_state.js';

const BRKA = 'Brka Counterattack (Model)';
const CORPS = 'arbih_2nd_corps';

function command(): CorpsCommandState {
    return {
        command_span: 5, subordinate_count: 10, og_slots: 0, active_ogs: [],
        active_operations: [], corps_exhaustion: 0, stance: 'balanced',
    } as unknown as CorpsCommandState;
}

function state(turn: number): GameState {
    return {
        meta: { turn, phase: 'war', seed: 'commander-oq-reservation' },
        factions: [{ id: 'HRHB' }, { id: 'RBiH' }, { id: 'RS' }],
        military: { formations: {}, corps_command: { [CORPS]: command() } },
        political: { political_controllers: {} },
    } as unknown as GameState;
}

const brka = _ALL_PRE_PLANNED.find((def) => def.corps === CORPS && def.name === BRKA)!;
const brkaRoster = brka.axes.flatMap((axis) => axis.brigades);

afterEach(() => setCommanderOutsideQueueReservationOverride(null));

describe('COMMANDER-OQ-RESERVATION (§610)', () => {
    it('is ON by default (§612); 0/false/off/no turn it off', () => {
        const saved = process.env.AWWV_COMMANDER_OUTSIDE_QUEUE_RESERVATION;
        try {
            delete process.env.AWWV_COMMANDER_OUTSIDE_QUEUE_RESERVATION;
            assert.equal(isCommanderOutsideQueueReservationEnabled(), true);
            for (const v of ['1', 'true', 'ON', ' yes ', '']) {
                process.env.AWWV_COMMANDER_OUTSIDE_QUEUE_RESERVATION = v;
                assert.equal(isCommanderOutsideQueueReservationEnabled(), true);
            }
            for (const v of ['0', 'false', 'OFF', ' no ']) {
                process.env.AWWV_COMMANDER_OUTSIDE_QUEUE_RESERVATION = v;
                assert.equal(isCommanderOutsideQueueReservationEnabled(), false);
            }
        } finally {
            if (saved !== undefined) process.env.AWWV_COMMANDER_OUTSIDE_QUEUE_RESERVATION = saved;
            else delete process.env.AWWV_COMMANDER_OUTSIDE_QUEUE_RESERVATION;
        }
    });

    // §619 re-close A95 bundle A: available 133 (was 136).
    it('pins the Brka fixture: outside-queue, dated 128, available 133, four brigades', () => {
        assert.equal(brka.outside_authored_queue, true);
        assert.equal(brka.prestage_from, 128);
        assert.equal(brka.enqueue_from, 128);
        assert.equal(brka.available_from, 133);
        assert.deepEqual([...brkaRoster].sort(), [
            'arbih_213th_vitezka_mountain',
            'arbih_215th_vitezka_mountain',
            'arbih_221st_mountain',
            'arbih_223rd_mountain',
        ]);
    });

    it('OFF: the gap is open (the queue-head set misses the outside-queue roster at t129)', () => {
        setCommanderOutsideQueueReservationOverride(false);
        const held = getHeadQueuedPrePlannedBrigadeIds(state(129));
        for (const brigadeId of brkaRoster) assert.ok(!held.has(brigadeId), brigadeId);
    });

    it('ON: the queue-head set holds the outside-queue roster at t129', () => {
        setCommanderOutsideQueueReservationOverride(true);
        const held = getHeadQueuedPrePlannedBrigadeIds(state(129));
        for (const brigadeId of brkaRoster) assert.ok(held.has(brigadeId), brigadeId);
    });

    it('window bounds: held for lo <= t < available_from, free before and from injection', () => {
        setCommanderOutsideQueueReservationOverride(true);
        const heldAt = (turn: number) => getHeadQueuedPrePlannedBrigadeIds(state(turn)).has('arbih_213th_vitezka_mountain');
        assert.equal(heldAt(127), false);
        assert.equal(heldAt(128), true);
        assert.equal(heldAt(132), true);
        assert.equal(heldAt(133), false);
    });

    it('never from turn 0: nothing is held at t0, and every non-empty window starts after t0', () => {
        let firstStart = Number.POSITIVE_INFINITY;
        for (const def of _ALL_PRE_PLANNED) {
            if (def.outside_authored_queue !== true) continue;
            const starts = [def.prestage_from, def.enqueue_from].filter((t): t is number => t != null);
            if (starts.length === 0) continue;
            firstStart = Math.min(firstStart, ...starts);
        }
        assert.ok(firstStart > 0);
        assert.equal(getOutsideQueueCommanderReservedBrigadeIds(state(0)).size, 0);
    });

    it('a definition with no available_from is held from prestage_from until enqueue_from', () => {
        const def = _ALL_PRE_PLANNED.find((candidate) => (
            candidate.outside_authored_queue === true
            && candidate.available_from == null
            && candidate.prestage_from != null
            && candidate.enqueue_from != null
            && candidate.prestage_from < candidate.enqueue_from
        ));
        assert.ok(def, 'fixture: an outside-queue hold with prestage_from < enqueue_from');
        const brigadeId = def.axes[0]!.brigades[0]!;
        const s = (turn: number) => {
            const base = state(turn);
            base.military.corps_command![def.corps] = command();
            return base;
        };
        // Other definitions may hold the same brigade in other windows: assert only inside this one.
        assert.ok(getOutsideQueueCommanderReservedBrigadeIds(s(def.prestage_from!)).has(brigadeId));
        assert.ok(getOutsideQueueCommanderReservedBrigadeIds(s(def.enqueue_from! - 1)).has(brigadeId));
    });

    it('closes once the op is live, or resolved', () => {
        const live = state(130);
        live.military.corps_command![CORPS]!.active_operations = [
            { name: BRKA, phase: 'planning', participating_brigades: [] } as unknown as CorpsOperation,
        ];
        assert.ok(!getOutsideQueueCommanderReservedBrigadeIds(live).has('arbih_213th_vitezka_mountain'));

        const resolved = state(130);
        (resolved as unknown as { operation_history: unknown[] }).operation_history = [
            { corps_id: CORPS, operation_name: BRKA },
        ];
        assert.ok(!getOutsideQueueCommanderReservedBrigadeIds(resolved).has('arbih_213th_vitezka_mountain'));
    });

    it('a partial snapshot with no military block holds nothing', () => {
        setCommanderOutsideQueueReservationOverride(true);
        const partial = { meta: { turn: 130 } } as unknown as GameState;
        assert.equal(getHeadQueuedPrePlannedBrigadeIds(partial).size, 0);
    });
});
