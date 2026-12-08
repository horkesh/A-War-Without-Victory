/**
 * TRIGGERED-ROSTER-IGNORES-CANCELLED-TRANSIT (calib2 apr1994, rulings §433.2, §205.4 flag,
 * default off).
 *
 * check-triggered-operations (ph63) runs between osid-column-movement (ph34) and
 * commander-correct-march-orders (ph80). A brigade standing on its own front with an in_transit
 * state that ph80 cancels later the same turn never leaves its cell, yet the roster gate read
 * that ghost transit and dropped it (part 44: the 1st Milići, Cerska-Kamenica, t40).
 *
 * `classifyTransitCorrection` is the per-brigade decision of `correctTransitStates`, extracted
 * and shared. With the flag on, `buildOperation` admits a candidate whose transit ph80 cancels
 * and lists it in `cancelledTransitClears`; a transit ph80 keeps (in scope, or an exempt owner,
 * or an operation-authorized destination) still drops the candidate. With the flag off, nothing
 * changes. The last block pins that the refactor left `correctTransitStates` itself unchanged.
 */
import { describe, expect, it } from 'vitest';

import { createColumnMovementOrder } from '../src/sim/combat/brigade_movement_order_helpers.js';
import { TRIGGERED_ROSTER_IGNORES_CANCELLED_TRANSIT } from '../src/sim/combat/bot_constants.js';
import {
    classifyTransitCorrection,
    correctTransitStates,
} from '../src/sim/combat/commander_march_correction.js';
import { buildOperation, type TriggeredOpDef } from '../src/sim/combat/triggered_operations.js';
import type { CorpsOperation, GameState } from '../src/state/game_state.js';

const CORPS = 'test_drina_corps';
const SUBSEG = 'subseg:sector:test_drina_corps:0:0';
const OTHER_SUBSEG = 'subseg:sector:test_drina_corps:0:1';

const FRONT_A = 'op:t:front_a'; // ghost brigade stands here (in scope)
const FRONT_B = 'op:t:front_b'; // peer stands here; an in-scope, reachable destination
const REAR = 'op:t:rear'; // friendly, another sub-segment: outside the ghost's correction scope
const DEPOT = 'op:t:depot'; // friendly rear cell, in no sub-segment: an off-front location
const ENEMY = 'op:t:enemy'; // RBiH-held objective

const GHOST = 'rs_ghost_brigade';
const PEER = 'rs_peer_brigade';
const PEER2 = 'rs_peer_brigade_2';

// DEPOT - REAR - FRONT_A - FRONT_B, both front cells touch ENEMY.
const adjacency = new Map<string, string[]>([
    [FRONT_A, [FRONT_B, ENEMY, REAR]],
    [FRONT_B, [FRONT_A, ENEMY]],
    [ENEMY, [FRONT_A, FRONT_B]],
    [REAR, [FRONT_A, DEPOT]],
    [DEPOT, [REAR]],
]);

function brigade(id: string, location: string) {
    return {
        id, name: id, faction: 'RS', kind: 'brigade', status: 'active', readiness: 'active',
        corps_id: CORPS, location_osid: location, assigned_sub_segment_id: SUBSEG,
        personnel: 1500, max_personnel: 1500, cohesion: 70, morale: 80, posture: 'defend',
        disrupted_turns: 0,
    };
}

type Transit = { destination: string; owner?: string };

/** GHOST in transit (per `transit`), PEER idle on FRONT_B, optional PEER2 idle on FRONT_B. */
function fixture(transit: Transit | null, opts: { ghostAt?: string; withPeer2?: boolean } = {}): GameState {
    const ghostAt = opts.ghostAt ?? FRONT_A;
    const formations: Record<string, unknown> = {
        [GHOST]: brigade(GHOST, ghostAt),
        [PEER]: brigade(PEER, FRONT_B),
    };
    if (opts.withPeer2) formations[PEER2] = brigade(PEER2, FRONT_B);
    const movementState: Record<string, unknown> = {};
    const movementOrders: Record<string, unknown> = {};
    if (transit) {
        const owner = transit.owner ?? 'bot_discretionary';
        movementState[GHOST] = {
            status: 'in_transit', destination_sids: [transit.destination], path: [ghostAt, transit.destination],
            turns_remaining: 1, stance: 'column', owner,
        };
        movementOrders[GHOST] = { destination_sids: [transit.destination], stance: 'column', owner };
    }
    return {
        meta: { turn: 40, phase: 'war', seed: 'triggered-roster-cancelled-transit' },
        factions: [{ id: 'RS' }, { id: 'RBiH' }],
        political: {
            political_controllers: { [FRONT_A]: 'RS', [FRONT_B]: 'RS', [REAR]: 'RS', [DEPOT]: 'RS', [ENEMY]: 'RBiH' },
            control_events: [],
        },
        displacement: { settlement_displacement: {}, municipality_displacement: {}, displacement_state: {} },
        military: {
            formations,
            corps_command: {
                [CORPS]: {
                    command_span: 5, subordinate_count: 5, og_slots: 0, active_ogs: [], stance: 'balanced',
                    corps_exhaustion: 0, active_operations: [],
                },
            },
            corps_front_sectors: {
                'sector:test_drina_corps:0': {
                    sector_id: 'sector:test_drina_corps:0', corps_id: CORPS, faction: 'RS', opposing_factions: ['RBiH'],
                    edge_ids: [`${FRONT_A}__${ENEMY}`, `${FRONT_B}__${ENEMY}`], length_edges: 2,
                    territory_osids: [FRONT_A, FRONT_B, REAR],
                    assigned_brigade_ids: Object.keys(formations), reserve_brigade_ids: [], rear_brigade_ids: [],
                    density: 1, threat_ratio: 1, defensive_power: 3000, sector_stance: 'attack', stance_source: 'bot',
                    sub_segments: [
                        {
                            sub_segment_id: SUBSEG, edge_ids: [`${FRONT_A}__${ENEMY}`, `${FRONT_B}__${ENEMY}`],
                            friendly_osids: [FRONT_A, FRONT_B], enemy_osids: [ENEMY],
                            primary_brigade_ids: Object.keys(formations), length_edges: 2,
                        },
                        {
                            sub_segment_id: OTHER_SUBSEG, edge_ids: [], friendly_osids: [REAR], enemy_osids: [],
                            primary_brigade_ids: [], length_edges: 1,
                        },
                    ],
                },
            },
            brigade_attack_orders: {}, brigade_posture_orders: [],
            brigade_movement_orders: movementOrders,
            brigade_movement_state: movementState,
        },
    } as unknown as GameState;
}

function opDef(brigades: string[] = [GHOST, PEER]): TriggeredOpDef {
    return {
        name: 'Operation Test Ghost Transit',
        faction: 'RS',
        primary_corps: CORPS,
        axes: [{ axis_id: 'test_axis', name: 'Test Axis', corps: CORPS, brigades, objectives: [ENEMY], staging_osid: FRONT_A }],
        staging_osid: FRONT_A,
        trigger: () => true,
        planning_duration: 2,
    } as TriggeredOpDef;
}

/** Run buildOperation; return the axis brigade ids and clears, or the failure. */
function build(state: GameState, ignoreCancelledTransit: boolean, def = opDef()) {
    const result = buildOperation(def, state, 40, adjacency, ignoreCancelledTransit);
    if ('failure' in result) return { failure: result.failure };
    return {
        brigades: result.op.axes?.find((axis) => axis.axis_id === 'test_axis')?.assigned_brigades ?? [],
        participating: [...result.op.participating_brigades],
        clears: result.cancelledTransitClears,
    };
}

function liveOperation(staging: string, participants: string[]): CorpsOperation {
    return {
        name: 'Operation Live Authority', type: 'sector_attack', phase: 'planning',
        started_turn: 39, phase_started_turn: 39, planning_duration: 3,
        participating_brigades: participants, objectives: [ENEMY], current_objective_index: 0,
        staging_osid: staging,
        axes: [{
            axis_id: 'live_axis', name: 'Live Axis', assigned_brigades: participants, objectives: [ENEMY],
            current_objective_index: 0, staging_osid: staging, status: 'staging', failure_count: 0,
            consecutive_failures_on_current: 0, momentum: 0, attack_attempt_count: 0, objective_capture_count: 0,
            movement_only_execution_turns: 0, idle_execution_turn_streak: 0,
        }],
        momentum: 0, failure_count: 0, consecutive_failures_on_current: 0, attack_attempt_count: 0,
        objective_capture_count: 0, movement_only_execution_turns: 0, idle_execution_turn_streak: 0,
    } as unknown as CorpsOperation;
}

describe('TRIGGERED-ROSTER-IGNORES-CANCELLED-TRANSIT (rulings §433.2)', () => {
    it('is OFF by default', () => {
        expect(TRIGGERED_ROSTER_IGNORES_CANCELLED_TRANSIT).toBe(false);
    });

    it('control: an idle GHOST and PEER build the axis with no clears under either setting', () => {
        for (const flag of [true, false]) {
            expect(build(fixture(null), flag)).toEqual({ brigades: [GHOST, PEER], participating: [GHOST, PEER], clears: [] });
        }
    });

    describe('off-scope ghost transit from a valid front cell', () => {
        it('classifyTransitCorrection says cancel_hold (ph80 stops it; the brigade never leaves FRONT_A)', () => {
            const state = fixture({ destination: REAR });
            const { verdict, frontOsids } = classifyTransitCorrection(state, GHOST, adjacency);
            expect(verdict).toBe('cancel_hold');
            expect([...frontOsids].sort()).toEqual([FRONT_A, FRONT_B]);
        });

        it('ON: admitted to the axis and listed in cancelledTransitClears; buildOperation writes no state', () => {
            const state = fixture({ destination: REAR });
            const before = structuredClone(state);
            expect(build(state, true)).toEqual({ brigades: [GHOST, PEER], participating: [GHOST, PEER], clears: [GHOST] });
            expect(state).toEqual(before);
        });

        it('OFF: dropped; with PEER the only other brigade the build fails on participants', () => {
            expect(build(fixture({ destination: REAR }), false)).toEqual({ failure: 'build_insufficient_participants' });
        });

        it('OFF: dropped from a three-brigade axis, which still builds without it', () => {
            const state = fixture({ destination: REAR }, { withPeer2: true });
            expect(build(state, false, opDef([GHOST, PEER, PEER2]))).toEqual({
                brigades: [PEER, PEER2], participating: [PEER, PEER2], clears: [],
            });
            expect(build(state, true, opDef([GHOST, PEER, PEER2]))).toEqual({
                brigades: [GHOST, PEER, PEER2], participating: [GHOST, PEER, PEER2], clears: [GHOST],
            });
        });

        it('ON without adjacency: the gate cannot classify, so the candidate is dropped as before', () => {
            const result = buildOperation(opDef(), fixture({ destination: REAR }), 40, undefined, true);
            expect(result).toEqual({ failure: 'build_insufficient_participants' });
        });

        it('the default argument follows the flag (OFF: dropped)', () => {
            const result = buildOperation(opDef(), fixture({ destination: REAR }), 40, adjacency);
            expect(result).toEqual({ failure: 'build_insufficient_participants' });
        });
    });

    describe('genuine in-scope transit', () => {
        it('classifyTransitCorrection says keep for a reachable in-scope destination', () => {
            expect(classifyTransitCorrection(fixture({ destination: FRONT_B }), GHOST, adjacency).verdict).toBe('keep');
        });

        it('buildOperation drops it with the flag ON and OFF', () => {
            for (const flag of [true, false]) {
                expect(build(fixture({ destination: FRONT_B }), flag)).toEqual({ failure: 'build_insufficient_participants' });
            }
            const state = fixture({ destination: FRONT_B }, { withPeer2: true });
            for (const flag of [true, false]) {
                expect(build(state, flag, opDef([GHOST, PEER, PEER2]))).toEqual({
                    brigades: [PEER, PEER2], participating: [PEER, PEER2], clears: [],
                });
            }
        });
    });

    describe('exempt transits are kept, not treated as cancelled', () => {
        it.each(['authored_preplanned', 'sole_defender_return'])('owner %s with an off-scope destination: keep, and dropped with the flag ON', (owner) => {
            const state = fixture({ destination: REAR, owner });
            expect(classifyTransitCorrection(state, GHOST, adjacency).verdict).toBe('keep');
            expect(build(state, true)).toEqual({ failure: 'build_insufficient_participants' });

            // ph80 leaves it alone too.
            const before = structuredClone(state.military.brigade_movement_state);
            correctTransitStates(state, adjacency);
            expect(state.military.brigade_movement_state).toEqual(before);
        });

        it('an operation-authorized destination (staging of a live operation the brigade is in): keep, and dropped with the flag ON', () => {
            const state = fixture({ destination: REAR });
            state.military.corps_command![CORPS]!.active_operations = [liveOperation(REAR, [GHOST])];
            expect(classifyTransitCorrection(state, GHOST, adjacency).verdict).toBe('keep');
            expect(build(state, true)).toEqual({ failure: 'build_insufficient_participants' });
        });
    });

    describe('refactor neutrality: correctTransitStates behaves as before', () => {
        it('cancel_hold: deletes the transit state and its order, issues no new order', () => {
            const state = fixture({ destination: REAR });
            correctTransitStates(state, adjacency);
            expect(state.military.brigade_movement_state?.[GHOST]).toBeUndefined();
            expect(state.military.brigade_movement_orders?.[GHOST]).toBeUndefined();
            expect(state.military.formations?.[GHOST]?.location_osid).toBe(FRONT_A);
        });

        it('cancel_reroute: off-front brigade with an off-scope destination is cancelled and sent to the nearest front cell', () => {
            const state = fixture({ destination: REAR }, { ghostAt: DEPOT });
            expect(classifyTransitCorrection(state, GHOST, adjacency).verdict).toBe('cancel_reroute');
            correctTransitStates(state, adjacency);
            expect(state.military.brigade_movement_state?.[GHOST]).toBeUndefined();
            // DEPOT -> REAR -> FRONT_A (2 hops) beats FRONT_B (3 hops).
            expect(state.military.brigade_movement_orders?.[GHOST]).toEqual(createColumnMovementOrder(FRONT_A));
        });

        it('keep: an in-scope reachable transit and its order are left untouched', () => {
            const state = fixture({ destination: FRONT_B });
            const before = structuredClone(state.military);
            correctTransitStates(state, adjacency);
            expect(state.military).toEqual(before);
        });

        it('isolated in-scope destination on a valid front: cancel_hold, deleted', () => {
            const state = fixture({ destination: FRONT_B });
            state.political.political_controllers![FRONT_A] = 'RBiH';
            // GHOST now stands on FRONT_A (still in its sub-segment's friendly list); FRONT_B has no RS neighbour.
            expect(classifyTransitCorrection(state, GHOST, adjacency).verdict).toBe('cancel_hold');
            correctTransitStates(state, adjacency);
            expect(state.military.brigade_movement_state?.[GHOST]).toBeUndefined();
            expect(state.military.brigade_movement_orders?.[GHOST]).toBeUndefined();
        });

        it('the ON build clears exactly what ph80 would delete in the hold case', () => {
            const viaBuild = fixture({ destination: REAR });
            const built = buildOperation(opDef(), viaBuild, 40, adjacency, true);
            expect('failure' in built).toBe(false);
            const viaPh80 = fixture({ destination: REAR });
            correctTransitStates(viaPh80, adjacency);
            // Mirror clearCancelledTransits (private) on the build's list.
            for (const id of (built as { cancelledTransitClears: string[] }).cancelledTransitClears) {
                delete viaBuild.military.brigade_movement_state?.[id];
                delete viaBuild.military.brigade_movement_orders?.[id];
            }
            expect(viaBuild.military.brigade_movement_state).toEqual(viaPh80.military.brigade_movement_state);
            expect(viaBuild.military.brigade_movement_orders).toEqual(viaPh80.military.brigade_movement_orders);
        });
    });
});
