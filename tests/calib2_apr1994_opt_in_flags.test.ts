/**
 * calib2 apr1994 (rulings §205.4, §251.3): the two opt-in calibration flags.
 *
 * - `strict_available_from` (OOB catalog row): an unspawned strict row is no pool demand before
 *   its `available_from` and counts from it on; a row without the flag counts as it always did
 *   (registered defect AVAILABLE-FROM-POOL-DEMAND).
 * - `outside_authored_queue` (pre-planned op): a flagged hold runs while another authored plan
 *   holds the corps' slot and does not occupy that slot; an unflagged plan still waits
 *   (registered defect HOLD-OCCUPIES-AUTHORED-SLOT).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { countsAsUnspawnedPoolDemand } from '../src/scenario/oob_loader.js';
import {
    _ALL_PRE_PLANNED,
    injectOutsideAuthoredQueueHolds,
    injectQueuedOperation,
    isAuthoredQueueSlotAvailable,
    isOutsideAuthoredQueueOperation,
} from '../src/sim/combat/pre_planned_operations.js';
import type {
    CorpsCommandState,
    CorpsOperation,
    FactionId,
    FormationState,
    GameState,
} from '../src/state/game_state.js';

const SRK = 'vrs_sarajevo_romanija';
const HOLD = 'Ilidža Line Hold (Model)';

describe('strict_available_from (catalog opt-in)', () => {
    const none = new Set<string>();

    it('skips a strict row before its available_from and counts it from that turn on', () => {
        const row = { id: 'rs_strict', available_from: 60, strict_available_from: true };
        assert.equal(countsAsUnspawnedPoolDemand(row, none, 1), false);
        assert.equal(countsAsUnspawnedPoolDemand(row, none, 59), false);
        assert.equal(countsAsUnspawnedPoolDemand(row, none, 60), true);
        assert.equal(countsAsUnspawnedPoolDemand(row, none, 61), true);
    });

    it('counts a non-strict row before its available_from, as before', () => {
        const row = { id: 'rs_legacy', available_from: 60 };
        assert.equal(countsAsUnspawnedPoolDemand(row, none, 1), true);
        assert.equal(countsAsUnspawnedPoolDemand(row, none, 60), true);
    });

    it('never counts a row that is already on the map', () => {
        const active = new Set(['rs_strict', 'rs_legacy']);
        assert.equal(countsAsUnspawnedPoolDemand(
            { id: 'rs_strict', available_from: 60, strict_available_from: true }, active, 70), false);
        assert.equal(countsAsUnspawnedPoolDemand({ id: 'rs_legacy', available_from: 60 }, active, 1), false);
    });
});

function command(): CorpsCommandState {
    return {
        command_span: 5,
        subordinate_count: 10,
        og_slots: 0,
        active_ogs: [],
        active_operations: [],
        corps_exhaustion: 0,
        stance: 'balanced',
    } as CorpsCommandState;
}

/** The authored Lukavac 93 holding the SRK's slot 0 (only the fields the slot test reads). */
function liveAuthoredOp(name: string): CorpsOperation {
    return { name, is_pre_planned: true, phase: 'execution', participating_brigades: [], axes: [] } as unknown as CorpsOperation;
}

/** Minimal SRK state with the hold's roster on its staging cell and its objective hostile. */
function srkState(turn: number): GameState {
    const hold = _ALL_PRE_PLANNED.find((def) => def.name === HOLD && def.corps === SRK);
    assert.ok(hold, 'the Ilidža Line Hold is authored');
    const formations: Record<string, FormationState> = {};
    const controllers: Record<string, string> = { [hold.staging_osid]: 'RS' };
    for (const axis of hold.axes) {
        if (axis.staging_osid) controllers[axis.staging_osid] = 'RS';
        for (const objective of axis.objectives) controllers[objective] = 'RBiH';
        for (const id of axis.brigades) {
            formations[id] = {
                id, name: id, faction: 'RS', kind: 'brigade', status: 'active', personnel: 1000,
                corps_id: SRK, location_osid: axis.staging_osid ?? hold.staging_osid,
            } as FormationState;
        }
    }
    return {
        meta: { turn, phase: 'war', scenario_start_date: { year: 1992, month: 4, day: 6 }, seed: 'test' },
        factions: [{ id: 'RS' as FactionId }, { id: 'RBiH' as FactionId }, { id: 'HRHB' as FactionId }],
        military: {
            formations,
            corps_command: { [SRK]: command() },
            corps_front_sectors: {
                [`sector:${SRK}:0`]: {
                    sector_id: `sector:${SRK}:0`, corps_id: SRK, assigned_brigade_ids: Object.keys(formations),
                    reserve_brigade_ids: [], length_edges: 1, territory_osids: [],
                },
            },
        },
        political: { political_controllers: controllers },
    } as unknown as GameState;
}

describe('outside_authored_queue (operation opt-in)', () => {
    it('flags only the plans that opt in; the Breza Line Hold stays in its queue', () => {
        const flagged = _ALL_PRE_PLANNED.filter((def) => def.outside_authored_queue === true)
            .map((def) => def.name);
        // calib2 apr1995 (P40) added the Ozren, Ripac and Brekovica Line Holds; apr1995-c/d/e (§270.4,
        // §271, §272) the Lopare, Šekovići, Donji Vakuf, Breza 1993 and Kula Line Holds and four
        // outside-queue attacks dated by enqueue_from (OUTSIDE_QUEUE_ATTACKS below); calib2 oct1995
        // item 2 the Nevesinje Line Hold, item 3 the Brka Attack 1995 (Model); B (§291) the
        // Kalinovik Sela and Vranjevići Line Holds; calib-oct95j G1R (§339) the Olovo Gurdići Hold;
        // calib-oct95s P+K1+GA+J (§360) the Krupa Line Hold, the Gojčin–Šeher Hold 1993, the
        // Jablanica Line Hold and the Preočica Counterattack (Model); calib-oct95t I1+B1 (§362) the
        // Ilijaš Line Hold 1993 (Model).
        assert.deepEqual(flagged, [
            'Brka Attack (Model)',
            'Brka Attack 1995 (Model)',
            'Krupa Line Hold (Model)',
            'Gojčin–Šeher Hold 1993 (Model)',
            'Lukavica Line Hold 1993 (Model)',
            'Rudnik Line Hold 1994 (Model)',
            'Gluha Bukovica Hold 1993 (Model)',
            // engine audit 17c §629 line debt: the 13 outside-queue plans parts 62-74 added.
            'Gluha Bukovica Second Hold 1993 (Model)',
            // o95-levers-1y/1z M1 (§691, §693): the 7th Muslim at Gluha Bukovica t120-137, outside the queue.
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
            HOLD,
            'Ilijaš Line Hold 1993 (Model)',
            'Binježevo Line Hold 1992 (Model)',
            'Lukavica Barracks Hold (Model)',
            'Nevesinje Line Hold (Model)',
            'Kalinovik Sela Line Hold (Model)',
            'Vranjevići Line Hold (Model)',
            'Bijela Line Hold 1993 (Model)',
            'Kalesija Line Hold (Model)',
            'Kalesija Line Hold 1995 (Model)',
            'Gojčin Stack Hold 1995 (Model)',
            // o95-levers-1y E2 (§693): the 2nd Romanija on Gojčin t150-188, outside the queue.
            'Gojčin Romanija Hold 1995 (Model)',
            'Lopare Line Hold (Model)',
            'Šekovići Line Hold (Model)',
            'Skakava Donja Hold 1995 (Model)',
            'Donji Vakuf Line Hold (Model)',
            // o95-levers-1n A95 re-close: the 22nd Krajina on Jemanlići t105-157, outside the queue.
            'Jemanlići Line Hold 1994 (Model)',
            'Ozren Line Hold (Model)',
            'Briješnica Krnjin Hold 1993 (Model)',
            'Briješnica Ozren Hold 1994 (Model)',
            'Briješnica Krnjin Hold 1994 (Model)',
            'Lopare Line Hold 1994 (Model)',
            'Donja Trnova Line Hold 1994 (Model)',
            'Ripac Line Hold (Model)',
            'Preočica Counterattack (Model)',
            'Brekovica Line Hold (Model)',
            'Toljenak Raid (Model)',
            'Krivajevići Attack (Model)',
            'Maglaj Jablanica Attack (Model)',
            // a10 late guards (§644): Vozuća Attack (Model), outside the queue.
            'Vozuća Attack (Model)',
            'Brka Counterattack (Model)',
            'Bijela Raid 1994 (Model)',
            // o95-levers-1x X2 (§688): the Bijela re-raid from t106, outside the queue.
            'Bijela Raid 1994 B (Model)',
            'Bijela Attack (Model)',
            'Glavatičevo Attack (Model)',
            'Kružanj Support (Model)',
            'Glavatičevo Raid 1994 (Model)',
            'Mostar Istok Hold 1994 (Model)',
            'Cincar Guards Assembly 1994 (Model)',
            'Breza Line Hold 1993 (Model)',
            'Olovo Gurdići Hold (Model)',
            'Kula Line Hold (Model)',
        ]);
        assert.equal(isOutsideAuthoredQueueOperation(SRK, HOLD), true);
        assert.equal(isOutsideAuthoredQueueOperation('arbih_1st_corps', 'Breza Line Hold (Model)'), false);
        // An outside-queue attack injects on its own date instead of waiting for the corps' queue
        // (calib2 apr1995-d/e). Pinned so a new one is a deliberate, measured change; every other
        // outside-queue plan is a hold.
        const OUTSIDE_QUEUE_ATTACKS = new Set([
            // §619 re-close A94 bundle 3: dated by enqueue_from 84 outside the queue.
            'Brka Attack (Model)',
            'Brka Attack 1995 (Model)',
            'Toljenak Raid (Model)',
            'Krivajevići Attack (Model)',
            'Maglaj Jablanica Attack (Model)',
            // a10 late guards (§644): dated by enqueue_from/prestage_from outside the queue.
            'Vozuća Attack (Model)',
            'Brka Counterattack (Model)',
            'Bijela Raid 1994 (Model)',
            // o95-levers-1x X2 (§688): dated by enqueue_from 106 outside the queue.
            'Bijela Raid 1994 B (Model)',
            'Bijela Attack (Model)',
            'Glavatičevo Attack (Model)',
            // calib-oct95az KR′ (§457, §458): dated by enqueue_from/prestage_from outside the queue.
            'Kružanj Support (Model)',
            // p71 K1a (§230): the Glavatičevo Raid 1994, dated outside the queue (line debt, §629).
            'Glavatičevo Raid 1994 (Model)',
            // calib-oct95s (§349, §360): P-real, dated t74 outside the queue so it is not recorded
            // "satisfied" before Grom's battle in the same turn.
            'Preočica Counterattack (Model)',
        ]);
        for (const def of _ALL_PRE_PLANNED.filter((d) => d.outside_authored_queue === true)) {
            if (OUTSIDE_QUEUE_ATTACKS.has(def.name)) continue;
            assert.equal(def.min_attack_outcome, 'decisive_victory', `${def.name} is a hold`);
            assert.ok(def.stand_down_from != null, `${def.name} has a stand-down turn`);
        }
    });

    it('runs the flagged hold while Lukavac 93 holds the slot, leaving the authored queue untouched', () => {
        const hold = _ALL_PRE_PLANNED.find((def) => def.name === HOLD)!;
        const state = srkState(hold.available_from!);
        const cmd = state.military.corps_command![SRK]!;
        cmd.active_operations.push(liveAuthoredOp('Operation Lukavac 93'));
        cmd.queued_operations = ['Operation Lukavac 93 follow-on (test)'];

        injectOutsideAuthoredQueueHolds(state);

        assert.ok(cmd.active_operations.some((op) => op.name === HOLD), 'the hold is live');
        assert.deepEqual(cmd.queued_operations, ['Operation Lukavac 93 follow-on (test)']);
        // Lukavac still owns the slot; the hold does not.
        assert.equal(isAuthoredQueueSlotAvailable(cmd, SRK), false);
        cmd.active_operations = cmd.active_operations.filter((op) => op.name !== 'Operation Lukavac 93');
        assert.equal(isAuthoredQueueSlotAvailable(cmd, SRK), true);
    });

    it('does not inject the hold before its date, after its stand-down, or twice', () => {
        const hold = _ALL_PRE_PLANNED.find((def) => def.name === HOLD)!;
        const early = srkState(hold.available_from! - 1);
        injectOutsideAuthoredQueueHolds(early);
        assert.equal(early.military.corps_command![SRK]!.active_operations.length, 0);
        assert.equal(early.military.corps_command![SRK]!.queued_operations, undefined);

        const late = srkState(hold.stand_down_from!);
        injectOutsideAuthoredQueueHolds(late);
        assert.equal(late.military.corps_command![SRK]!.active_operations.length, 0);

        const twice = srkState(hold.available_from!);
        injectOutsideAuthoredQueueHolds(twice);
        injectOutsideAuthoredQueueHolds(twice);
        assert.equal(
            twice.military.corps_command![SRK]!.active_operations.filter((op) => op.name === HOLD).length, 1);
    });

    it('keeps an unflagged queued plan waiting while another authored plan holds the slot', () => {
        const state = srkState(80);
        const cmd = state.military.corps_command![SRK]!;
        cmd.active_operations.push(liveAuthoredOp('Operation Kijevo'));
        cmd.queued_operations = ['Operation Lukavac 93'];
        assert.equal(injectQueuedOperation(state, SRK), false);
        assert.deepEqual(cmd.queued_operations, ['Operation Lukavac 93']);
        assert.equal(cmd.active_operations.length, 1);
    });
});
