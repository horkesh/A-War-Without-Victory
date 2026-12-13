/**
 * OQ-PRESTAGE-GATE-SYNC (calib part 62; defect fix, default ON since §492).
 *
 * `prestageDeferredPrePlannedElites` marshals an outside-queue hold from `prestage_from` with no
 * enqueue gate. Its readers (`getOutsideQueueHoldPrestageReservedBrigadeIds`, read by both sector
 * writers, and `getDatedPrestageHeldBrigadeIds`) gated on `enqueue_from`, so between the two dates
 * the roster brigade standing on its staging cell was unreserved and the front distribution moved
 * it off (the 1st Milići at Gojčin, t133). With the flag ON the readers open with the caller.
 *
 * Fixture: part 64 KL (§497, 306aa359a) set the Kalesija Line Hold 1995 to prestage = enqueue = 130,
 * and the §619 re-close (10cd56d7e) dated it 122/122,
 * so it no longer has the gap this test needs. The Vranjevići Line Hold (prestage 128, enqueue 135)
 * is used instead; the readers are the same.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'vitest';

import {
    _ALL_PRE_PLANNED,
    getDatedPrestageHeldBrigadeIds,
    getOutsideQueueHoldPrestageReservedBrigadeIds,
} from '../src/sim/combat/pre_planned_operations.js';
import {
    isOutsideQueuePrestageGateSyncEnabled,
    setOutsideQueuePrestageGateSyncOverride,
} from '../src/sim/combat/outside_queue_prestage_gate_sync.js';
import type { CorpsCommandState, FactionId, FormationState, GameState } from '../src/state/game_state.js';

const HOLD = 'Vranjevići Line Hold (Model)';
const CORPS = 'vrs_herzegovina';
const STAGING = 'op:mostar:vranjevici_2';
const OBJECTIVE = 'op:mostar:blagaj_2';
const ROSTER = 'rs_ajnie_brigade';

function command(): CorpsCommandState {
    return {
        command_span: 5, subordinate_count: 10, og_slots: 0, active_ogs: [],
        active_operations: [], corps_exhaustion: 0, stance: 'balanced',
    } as unknown as CorpsCommandState;
}

function state(turn: number): GameState {
    const roster = {
        id: ROSTER, name: ROSTER, faction: 'RS', corps_id: CORPS, kind: 'brigade', status: 'active',
        personnel: 1600, cohesion: 70, morale: 80, location_osid: STAGING,
    } as FormationState;
    return {
        meta: { turn, phase: 'war', seed: 'oq-prestage-gate-sync' },
        factions: [{ id: 'HRHB' }, { id: 'RBiH' }, { id: 'RS' }],
        military: { formations: { [ROSTER]: roster }, corps_command: { [CORPS]: command() } },
        political: {
            political_controllers: { [STAGING]: 'RS' as FactionId, [OBJECTIVE]: 'RBiH' as FactionId },
        },
    } as unknown as GameState;
}

afterEach(() => setOutsideQueuePrestageGateSyncOverride(null));

describe('OQ-PRESTAGE-GATE-SYNC (part 62)', () => {
    it('is ON by default (§492); 0/false/off/no turn it off', () => {
        const saved = process.env.AWWV_OQ_PRESTAGE_GATE_SYNC;
        try {
            delete process.env.AWWV_OQ_PRESTAGE_GATE_SYNC;
            assert.equal(isOutsideQueuePrestageGateSyncEnabled(), true);
            for (const v of ['1', 'true', 'ON', ' yes ', '']) {
                process.env.AWWV_OQ_PRESTAGE_GATE_SYNC = v;
                assert.equal(isOutsideQueuePrestageGateSyncEnabled(), true);
            }
            for (const v of ['0', 'false', 'OFF', ' no ']) {
                process.env.AWWV_OQ_PRESTAGE_GATE_SYNC = v;
                assert.equal(isOutsideQueuePrestageGateSyncEnabled(), false);
            }
        } finally {
            if (saved !== undefined) process.env.AWWV_OQ_PRESTAGE_GATE_SYNC = saved;
            else delete process.env.AWWV_OQ_PRESTAGE_GATE_SYNC;
        }
    });

    it('the fixture is the outside-queue Vranjevići Line Hold, prestaged before it enqueues', () => {
        const def = _ALL_PRE_PLANNED.find((d) => d.name === HOLD);
        assert.equal(def?.outside_authored_queue, true);
        assert.equal(def?.corps, CORPS);
        assert.equal(def?.prestage_from, 128);
        assert.equal(def?.enqueue_from, 135);
        assert.equal(def?.stand_down_from, 189);
        assert.ok(def?.axes.some((a) => a.staging_osid === STAGING && a.brigades.includes(ROSTER)));
    });

    it('OFF: between prestage_from and enqueue_from the brigade on its staging cell is not reserved', () => {
        setOutsideQueuePrestageGateSyncOverride(false);
        assert.equal(getOutsideQueueHoldPrestageReservedBrigadeIds(state(130)).has(ROSTER), false);
        assert.equal(getDatedPrestageHeldBrigadeIds(state(130)).has(ROSTER), false);
        // From enqueue_from both readers hold it.
        assert.ok(getOutsideQueueHoldPrestageReservedBrigadeIds(state(135)).has(ROSTER));
    });

    it('ON: the readers hold it from prestage_from, as the prestage marshals it; not before', () => {
        setOutsideQueuePrestageGateSyncOverride(true);
        assert.ok(getOutsideQueueHoldPrestageReservedBrigadeIds(state(130)).has(ROSTER));
        assert.ok(getDatedPrestageHeldBrigadeIds(state(130)).has(ROSTER));
        assert.ok(getOutsideQueueHoldPrestageReservedBrigadeIds(state(135)).has(ROSTER));
        assert.equal(getOutsideQueueHoldPrestageReservedBrigadeIds(state(127)).has(ROSTER), false, 'before prestage_from');
        assert.equal(getOutsideQueueHoldPrestageReservedBrigadeIds(state(189)).has(ROSTER), false, 'from stand_down');
    });
});
