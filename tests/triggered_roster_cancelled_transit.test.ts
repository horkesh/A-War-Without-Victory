/**
 * TRIGGERED-ROSTER-ADMITS-CANCELLED-TRANSIT (calib2 apr1994, rulings §433.2, §434, §436; §205.4
 * flag, default off).
 *
 * check-triggered-operations (ph63) runs between osid-column-movement (ph34) and
 * commander-correct-march-orders (ph80). A brigade with an in_transit state that ph80 cancels
 * later the same turn never marched, yet the ph63 roster gate read that ghost transit and dropped
 * it (part 44: the 1st Milići, Operation Cerska-Kamenica, t40). ph63 cannot predict ph80's
 * verdict (the corps directive is rewritten between them), so the fix runs at ph80:
 * `correctTransitStates` returns the ids it cancelled and `admitCancelledTransitsToTriggeredOps`
 * admits the authored members among them to a triggered operation built this turn.
 *
 * The fixture uses the real catalog def (Operation Cerska-Kamenica, axis cerska_pocket, authored
 * rs_1st_birac + rs_1st_milii) because admission looks the def up by name. `ph80` below mirrors
 * the war-phase step: correctTransitStates, then admission only when the flag is on.
 */
import { describe, expect, it } from 'vitest';

import { createColumnMovementOrder } from '../src/sim/combat/brigade_movement_order_helpers.js';
import { TRIGGERED_ROSTER_ADMITS_CANCELLED_TRANSIT } from '../src/sim/combat/bot_constants.js';
import {
    classifyTransitCorrection,
    correctTransitStates,
} from '../src/sim/combat/commander_march_correction.js';
import { admitCancelledTransitsToTriggeredOps } from '../src/sim/combat/triggered_operations.js';
import type { CorpsOperation, FormationId, GameState } from '../src/state/game_state.js';

const TURN = 40;
const OP_NAME = 'Operation Cerska-Kamenica';
const AXIS_ID = 'cerska_pocket';
const CORPS = 'vrs_drina';
const SECTOR = 'sector:vrs_drina:0';
const OTHER_SECTOR = 'sector:vrs_drina:1';
const SUBSEG = 'subseg:sector:vrs_drina:0:0';
const OTHER_SUBSEG = 'subseg:sector:vrs_drina:0:1';
const DEPOT_SUBSEG = 'subseg:sector:vrs_drina:1:0';

const FRONT_A = 'op:t:front_a'; // GHOST stands here (in scope)
const FRONT_B = 'op:t:front_b'; // PEER stands here; an in-scope, reachable destination
const REAR = 'op:t:rear'; // friendly, another sub-segment: outside GHOST's correction scope
const DEPOT = 'op:t:depot'; // friendly rear cell, in no sub-segment of GHOST's: off-front
const STAGING = 'op:vlasenica:grabovica'; // the cerska_pocket axis staging OSID (catalog)
const ENEMY = 'op:t:enemy'; // RBiH-held objective

const GHOST = 'rs_1st_milii' as FormationId; // authored on cerska_pocket
const PEER = 'rs_1st_birac' as FormationId; // authored on cerska_pocket, already rostered (sorts first)
const OUTSIDER = 'rs_outsider_brigade' as FormationId; // not authored on the op

// STAGING - DEPOT - REAR - FRONT_A - FRONT_B, both front cells touch ENEMY.
const adjacency = new Map<string, string[]>([
    [FRONT_A, [FRONT_B, ENEMY, REAR]],
    [FRONT_B, [FRONT_A, ENEMY]],
    [ENEMY, [FRONT_A, FRONT_B]],
    [REAR, [FRONT_A, DEPOT]],
    [DEPOT, [REAR, STAGING]],
    [STAGING, [DEPOT]],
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

function axis(id: string, brigades: FormationId[], staging: string, extra: Record<string, unknown> = {}) {
    return {
        axis_id: id, name: id, assigned_brigades: [...brigades], main_brigade: brigades[0],
        support_brigades: brigades.slice(1), objectives: [ENEMY], current_objective_index: 0,
        staging_osid: staging, status: 'staging', failure_count: 0, consecutive_failures_on_current: 0,
        momentum: 0, attack_attempt_count: 0, objective_capture_count: 0,
        movement_only_execution_turns: 0, idle_execution_turn_streak: 0, ...extra,
    };
}

function operation(name: string, participants: FormationId[], opts: {
    startedTurn?: number; phase?: string; axisId?: string; staging?: string; prePlanned?: boolean;
    axisExtra?: Record<string, unknown>; objectives?: string[];
} = {}): CorpsOperation {
    const staging = opts.staging ?? STAGING;
    const startedTurn = opts.startedTurn ?? TURN;
    const objectives = opts.objectives ?? [ENEMY];
    return {
        name, type: 'sector_attack', phase: opts.phase ?? 'planning',
        started_turn: startedTurn, phase_started_turn: startedTurn, planning_duration: 20,
        participating_brigades: [...participants], objectives, current_objective_index: 0,
        staging_osid: staging,
        axes: [{ ...axis(opts.axisId ?? AXIS_ID, participants, staging, opts.axisExtra), objectives }],
        momentum: 0, failure_count: 0, consecutive_failures_on_current: 0, attack_attempt_count: 0,
        objective_capture_count: 0, movement_only_execution_turns: 0, idle_execution_turn_streak: 0,
        ...(opts.prePlanned ? { is_pre_planned: true } : {}),
    } as unknown as CorpsOperation;
}

/**
 * GHOST in transit (per `transit`), PEER idle on FRONT_B. Unless `noOp`, the corps holds the
 * triggered Cerska-Kamenica op built at ph63 this turn with PEER only (GHOST was dropped).
 */
function fixture(transit: Transit | null, opts: {
    ghostAt?: string; noOp?: boolean; acceptedTurn?: number; withOutsider?: boolean;
} = {}): GameState {
    const ghostAt = opts.ghostAt ?? FRONT_A;
    const formations: Record<string, unknown> = {
        [GHOST]: brigade(GHOST, ghostAt),
        [PEER]: brigade(PEER, FRONT_B),
    };
    if (opts.withOutsider) formations[OUTSIDER] = brigade(OUTSIDER, FRONT_A);
    const movementState: Record<string, unknown> = {};
    const movementOrders: Record<string, unknown> = {};
    const transitIds = transit ? [GHOST, ...(opts.withOutsider ? [OUTSIDER] : [])] : [];
    for (const id of transitIds) {
        const owner = transit!.owner ?? 'bot_discretionary';
        const at = (formations[id] as { location_osid: string }).location_osid;
        movementState[id] = {
            status: 'in_transit', destination_sids: [transit!.destination], path: [at, transit!.destination],
            turns_remaining: 1, stance: 'column', owner,
        };
        movementOrders[id] = { destination_sids: [transit!.destination], stance: 'column', owner };
    }
    return {
        meta: { turn: TURN, phase: 'war', seed: 'triggered-roster-cancelled-transit' },
        factions: [{ id: 'RS' }, { id: 'RBiH' }],
        political: {
            political_controllers: {
                [FRONT_A]: 'RS', [FRONT_B]: 'RS', [REAR]: 'RS', [DEPOT]: 'RS', [STAGING]: 'RS', [ENEMY]: 'RBiH',
            },
            control_events: [],
        },
        displacement: { settlement_displacement: {}, municipality_displacement: {}, displacement_state: {} },
        military: {
            formations,
            corps_command: {
                [CORPS]: {
                    command_span: 5, subordinate_count: 5, og_slots: 0, active_ogs: [], stance: 'offensive',
                    corps_exhaustion: 0, active_operations: opts.noOp ? [] : [operation(OP_NAME, [PEER])],
                },
            },
            triggered_operations_accepted: opts.noOp ? {} : { [OP_NAME]: opts.acceptedTurn ?? TURN },
            corps_front_sectors: {
                [SECTOR]: {
                    sector_id: SECTOR, corps_id: CORPS, faction: 'RS', opposing_factions: ['RBiH'],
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
                [OTHER_SECTOR]: {
                    sector_id: OTHER_SECTOR, corps_id: CORPS, faction: 'RS', opposing_factions: ['RBiH'],
                    edge_ids: [], length_edges: 0, territory_osids: [DEPOT, STAGING],
                    assigned_brigade_ids: [], reserve_brigade_ids: [], rear_brigade_ids: [],
                    density: 0, threat_ratio: 1, defensive_power: 0, sector_stance: 'defend', stance_source: 'bot',
                    sub_segments: [{
                        sub_segment_id: DEPOT_SUBSEG, edge_ids: [], friendly_osids: [DEPOT], enemy_osids: [],
                        primary_brigade_ids: [], length_edges: 1,
                    }],
                },
            },
            brigade_attack_orders: {}, brigade_posture_orders: [],
            brigade_movement_orders: movementOrders,
            brigade_movement_state: movementState,
        },
    } as unknown as GameState;
}

/** Mirror of the commander-correct-march-orders step after correctMarchOrders. */
function ph80(state: GameState, flagOn: boolean): { cancelled: FormationId[]; admitted: FormationId[] } {
    const cancelled = correctTransitStates(state, adjacency);
    const admitted = flagOn && cancelled.length > 0 ? admitCancelledTransitsToTriggeredOps(state, cancelled) : [];
    return { cancelled, admitted };
}

function cerskaOp(state: GameState): CorpsOperation {
    return state.military.corps_command![CORPS]!.active_operations.find((op) => op.name === OP_NAME)!;
}

function roster(state: GameState) {
    const op = cerskaOp(state);
    const ax = op.axes!.find((a) => a.axis_id === AXIS_ID)!;
    return {
        participating: [...op.participating_brigades],
        assigned: [...ax.assigned_brigades],
        support: [...(ax.support_brigades ?? [])],
        initial_strength: op.initial_strength,
    };
}

const UNCHANGED_ROSTER = { participating: [PEER], assigned: [PEER], support: [], initial_strength: undefined };

/** Simulate ph80 having cancelled GHOST's transit, then call the admission directly. */
function admitAfterCancel(state: GameState, ids: FormationId[] = [GHOST]): FormationId[] {
    for (const id of ids) {
        delete state.military.brigade_movement_state?.[id];
        delete state.military.brigade_movement_orders?.[id];
    }
    return admitCancelledTransitsToTriggeredOps(state, ids);
}

describe('TRIGGERED-ROSTER-ADMITS-CANCELLED-TRANSIT (rulings §433.2, §434, §436)', () => {
    it('is OFF by default', () => {
        expect(TRIGGERED_ROSTER_ADMITS_CANCELLED_TRANSIT).toBe(false);
    });

    describe('ON: a ghost transit ph80 cancels is admitted with a staging march', () => {
        it('cancel_hold (on its front, off-scope destination): admitted; state gone; staging march issued', () => {
            const state = fixture({ destination: REAR });
            expect(classifyTransitCorrection(state, GHOST, adjacency).verdict).toBe('cancel_hold');
            expect(ph80(state, true)).toEqual({ cancelled: [GHOST], admitted: [GHOST] });
            expect(roster(state)).toEqual({
                participating: [PEER, GHOST], assigned: [PEER, GHOST], support: [GHOST], initial_strength: 3000,
            });
            expect(state.military.brigade_movement_state?.[GHOST]).toBeUndefined();
            expect(state.military.brigade_movement_orders?.[GHOST]).toEqual({ destination_sids: [STAGING], stance: 'column' });
        });

        it('cancel_reroute (off its front): the reroute order ph80 wrote is replaced by the staging march', () => {
            const state = fixture({ destination: REAR }, { ghostAt: DEPOT });
            expect(classifyTransitCorrection(state, GHOST, adjacency).verdict).toBe('cancel_reroute');
            expect(ph80(state, true)).toEqual({ cancelled: [GHOST], admitted: [GHOST] });
            expect(roster(state).participating).toEqual([PEER, GHOST]);
            expect(state.military.brigade_movement_state?.[GHOST]).toBeUndefined();
            expect(state.military.brigade_movement_orders?.[GHOST]).toEqual({ destination_sids: [STAGING], stance: 'column' });
        });

        it('a ghost already standing on the staging cell is admitted with no order at all', () => {
            const state = fixture({ destination: REAR }, { ghostAt: STAGING });
            expect(ph80(state, true)).toEqual({ cancelled: [GHOST], admitted: [GHOST] });
            expect(roster(state).participating).toEqual([PEER, GHOST]);
            expect(state.military.brigade_movement_orders?.[GHOST]).toBeUndefined();
        });

        it('an existing initial_strength is extended by the admitted personnel', () => {
            const state = fixture({ destination: REAR });
            cerskaOp(state).initial_strength = 1400;
            ph80(state, true);
            expect(cerskaOp(state).initial_strength).toBe(2900);
        });

        it('isolated in-scope destination is not exempt: ph80 cancels it, so it is admitted', () => {
            const state = fixture({ destination: FRONT_B });
            state.political.political_controllers![FRONT_A] = 'RBiH';
            expect(classifyTransitCorrection(state, GHOST, adjacency).verdict).not.toBe('keep');
            expect(ph80(state, true)).toEqual({ cancelled: [GHOST], admitted: [GHOST] });
        });
    });

    describe('OFF: the admission is not called', () => {
        it('the roster is unchanged; ph80 cancels exactly as before', () => {
            const state = fixture({ destination: REAR });
            expect(ph80(state, false)).toEqual({ cancelled: [GHOST], admitted: [] });
            expect(roster(state)).toEqual(UNCHANGED_ROSTER);
            expect(state.military.brigade_movement_state?.[GHOST]).toBeUndefined();
            expect(state.military.brigade_movement_orders?.[GHOST]).toBeUndefined();
        });

        it('OFF and ON differ only by the admission writes', () => {
            const off = fixture({ destination: REAR });
            const on = fixture({ destination: REAR });
            ph80(off, false);
            ph80(on, true);
            delete on.military.brigade_movement_orders![GHOST];
            const onOp = cerskaOp(on);
            onOp.participating_brigades = [PEER];
            onOp.axes![0]!.assigned_brigades = [PEER];
            onOp.axes![0]!.support_brigades = [];
            delete onOp.initial_strength;
            expect(on).toEqual(off);
        });
    });

    describe('a transit ph80 keeps is not admitted in either mode', () => {
        const keptCases: Array<[string, () => GameState]> = [
            ['genuine in-scope reachable transit', () => fixture({ destination: FRONT_B })],
            ['owner authored_preplanned', () => fixture({ destination: REAR, owner: 'authored_preplanned' })],
            ['owner sole_defender_return', () => fixture({ destination: REAR, owner: 'sole_defender_return' })],
            ['corps-reassignment authorized march (the ph63 view of the directive)', () => {
                const state = fixture({ destination: REAR });
                (state.military.corps_command![CORPS] as unknown as Record<string, unknown>).directive = {
                    sector_reassignment_orders: [{ brigade_id: GHOST, to_sector_id: OTHER_SECTOR }],
                };
                return state;
            }],
            ['operation-authorized destination (staging of a live op GHOST is in)', () => {
                const state = fixture({ destination: REAR });
                state.military.corps_command![CORPS]!.active_operations.push(
                    operation('Operation Live Authority', [GHOST], { startedTurn: 39, axisId: 'live_axis', staging: REAR }),
                );
                return state;
            }],
            ['completed-prefix transit of an executing loaned elite', () => {
                const state = fixture({ destination: REAR });
                const ghost = state.military.formations![GHOST] as unknown as Record<string, unknown>;
                ghost.elite_loan_state = { on_loan: true, loaned_to_corps: CORPS };
                state.military.corps_command![CORPS]!.active_operations.push(operation('Operation Prefix', [GHOST], {
                    startedTurn: 38, phase: 'execution', axisId: 'prefix_axis', staging: FRONT_A,
                    objectives: [REAR, ENEMY],
                    axisExtra: { status: 'executing', current_objective_index: 1, objective_capture_count: 1 },
                }));
                return state;
            }],
        ];

        it.each(keptCases)('%s: classify keeps it; ph80 leaves it; not admitted ON or OFF', (_label, make) => {
            for (const flagOn of [true, false]) {
                const state = make();
                expect(classifyTransitCorrection(state, GHOST, adjacency).verdict).toBe('keep');
                const transitBefore = structuredClone(state.military.brigade_movement_state?.[GHOST]);
                expect(ph80(state, flagOn)).toEqual({ cancelled: [], admitted: [] });
                expect(state.military.brigade_movement_state?.[GHOST]).toEqual(transitBefore);
                expect(roster(state)).toEqual(UNCHANGED_ROSTER);
                // Even named as cancelled, a brigade still in transit is not admitted.
                expect(admitCancelledTransitsToTriggeredOps(state, [GHOST])).toEqual([]);
                expect(roster(state)).toEqual(UNCHANGED_ROSTER);
            }
        });
    });

    describe('admission gates (admission called directly with the cancelled id)', () => {
        it('control: the bare fixture admits GHOST', () => {
            const state = fixture(null);
            expect(admitAfterCancel(state)).toEqual([GHOST]);
        });

        it('not in the cancelled list: not admitted', () => {
            const state = fixture(null);
            expect(admitCancelledTransitsToTriggeredOps(state, [])).toEqual([]);
            expect(admitCancelledTransitsToTriggeredOps(state, [OUTSIDER])).toEqual([]);
            expect(roster(state)).toEqual(UNCHANGED_ROSTER);
        });

        it('committed to another active operation: not admitted', () => {
            const state = fixture(null);
            state.military.corps_command![CORPS]!.active_operations.push(
                operation('Operation Elsewhere', [GHOST], { startedTurn: 39, axisId: 'elsewhere', staging: FRONT_B }),
            );
            expect(admitAfterCancel(state)).toEqual([]);
            expect(roster(state)).toEqual(UNCHANGED_ROSTER);
        });

        it.each<[string, Record<string, unknown>]>([
            ['below MIN_ATTACK_PERSONNEL', { personnel: 499 }],
            ['disrupted', { disrupted_turns: 1 }],
            ['an Army-HQ elite', { corps_id: 'vrs_main_staff' }],
            ['of another corps than the axis', { corps_id: 'vrs_east_bosnian' }],
            ['not an eligible formation (inactive)', { status: 'inactive' }],
        ])('%s: not admitted', (_label, patch) => {
            const state = fixture(null);
            Object.assign(state.military.formations![GHOST] as object, patch);
            expect(admitAfterCancel(state)).toEqual([]);
            expect(roster(state)).toEqual(UNCHANGED_ROSTER);
            expect(state.military.brigade_movement_orders?.[GHOST]).toBeUndefined();
        });

        it('a non-authored brigade whose transit ph80 cancelled: not admitted', () => {
            const state = fixture({ destination: REAR }, { withOutsider: true });
            expect(ph80(state, true)).toEqual({ cancelled: [GHOST, OUTSIDER], admitted: [GHOST] });
            expect(roster(state).participating).toEqual([PEER, GHOST]);
            expect(state.military.brigade_movement_orders?.[OUTSIDER]).toBeUndefined();
        });

        it('an op built on an earlier turn: not admitted', () => {
            const state = fixture(null, { acceptedTurn: 39 });
            const op = cerskaOp(state);
            op.started_turn = 39;
            op.phase_started_turn = 39;
            expect(admitAfterCancel(state)).toEqual([]);
            expect(roster(state)).toEqual(UNCHANGED_ROSTER);
        });

        it('an op not accepted by check-triggered-operations this turn: not admitted', () => {
            const state = fixture(null, { acceptedTurn: 39 });
            expect(admitAfterCancel(state)).toEqual([]);
        });

        it('an op not in planning: not admitted', () => {
            const state = fixture(null);
            cerskaOp(state).phase = 'execution';
            expect(admitAfterCancel(state)).toEqual([]);
            expect(roster(state)).toEqual(UNCHANGED_ROSTER);
        });

        it('an op that is not in the triggered catalog under this corps: not admitted', () => {
            const renamed = fixture(null);
            cerskaOp(renamed).name = 'Operation Not In Catalog';
            renamed.military.triggered_operations_accepted = { 'Operation Not In Catalog': TURN };
            expect(admitAfterCancel(renamed)).toEqual([]);

            const otherCorps = fixture(null);
            const cc = otherCorps.military.corps_command!;
            cc.vrs_east_bosnian = { ...cc[CORPS]!, active_operations: cc[CORPS]!.active_operations };
            cc[CORPS]!.active_operations = [];
            expect(admitAfterCancel(otherCorps)).toEqual([]);
        });

        it('the authored axis was not built: not admitted', () => {
            const state = fixture(null);
            cerskaOp(state).axes![0]!.axis_id = 'kamenica_only';
            expect(admitAfterCancel(state)).toEqual([]);
        });

        it('pre-planned operations are untouched', () => {
            const state = fixture(null);
            (cerskaOp(state) as { is_pre_planned?: boolean }).is_pre_planned = true;
            const before = structuredClone(state.military.corps_command);
            expect(admitAfterCancel(state)).toEqual([]);
            expect(state.military.corps_command).toEqual(before);
        });
    });

    describe('correctTransitStates: returns the cancelled ids; writes as before', () => {
        it('returns every cancelled id (hold and reroute), sorted', () => {
            const state = fixture({ destination: REAR }, { withOutsider: true });
            (state.military.formations![GHOST] as unknown as { location_osid: string }).location_osid = DEPOT;
            expect(classifyTransitCorrection(state, GHOST, adjacency).verdict).toBe('cancel_reroute');
            expect(classifyTransitCorrection(state, OUTSIDER, adjacency).verdict).toBe('cancel_hold');
            expect(correctTransitStates(state, adjacency)).toEqual([GHOST, OUTSIDER].sort());
        });

        it('returns [] when nothing is cancelled', () => {
            expect(correctTransitStates(fixture(null), adjacency)).toEqual([]);
            expect(correctTransitStates(fixture({ destination: FRONT_B }), adjacency)).toEqual([]);
        });

        it('cancel_hold: deletes the transit state and its order, issues no new order', () => {
            const state = fixture({ destination: REAR });
            correctTransitStates(state, adjacency);
            expect(state.military.brigade_movement_state?.[GHOST]).toBeUndefined();
            expect(state.military.brigade_movement_orders?.[GHOST]).toBeUndefined();
            expect(state.military.formations?.[GHOST]?.location_osid).toBe(FRONT_A);
        });

        it('cancel_reroute: off-front brigade is cancelled and sent to the nearest front cell', () => {
            const state = fixture({ destination: REAR }, { ghostAt: DEPOT });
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

        it('classifyTransitCorrection reports the front cells it reroutes to', () => {
            const { verdict, frontOsids } = classifyTransitCorrection(fixture({ destination: REAR }), GHOST, adjacency);
            expect(verdict).toBe('cancel_hold');
            expect([...frontOsids].sort()).toEqual([FRONT_A, FRONT_B]);
        });
    });
});
