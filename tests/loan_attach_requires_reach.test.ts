/**
 * LOAN_ATTACH_REQUIRES_REACH (§342, §205.4 flag): a loaned Army HQ elite joins only an operation it
 * can reach through its own faction's cells. Ships ON (§343); the flag is switched per test here.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const flag = vi.hoisted(() => ({ on: true }));
vi.mock('../src/sim/combat/bot_constants.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/sim/combat/bot_constants.js')>();
    return {
        ...actual,
        get LOAN_ATTACH_REQUIRES_REACH() {
            return flag.on;
        },
    };
});

import {
    deployEliteLoan,
    eliteCanReachOperation,
    generateArmyReserveRequests,
    resolveEliteDeploymentTarget,
} from '../src/sim/combat/army_reserve_system.js';
import { createEliteLoanState } from '../src/state/elite_loan_types.js';
import type { CorpsFrontSector, CorpsOperation, FormationState, GameState, OperationAxis } from '../src/state/game_state.js';
import type { Osid } from '../src/sim/combat/osid_adjacency.js';

const CORPS = 'arbih_2nd_corps';
const ELITE = 'arbih_120th_test';

// Friendly chain o0-o1-o2-o3-o4-o5; o5 touches the enemy cell e1. A cut-off friendly pocket p0-p1
// touches the enemy cell e9. The elite stands at o0.
function makeAdjacency(): Map<Osid, Osid[]> {
    const edges: Array<[string, string]> = [
        ['op:mun:o0', 'op:mun:o1'], ['op:mun:o1', 'op:mun:o2'], ['op:mun:o2', 'op:mun:o3'],
        ['op:mun:o3', 'op:mun:o4'], ['op:mun:o4', 'op:mun:o5'], ['op:mun:o5', 'op:enemy:e1'],
        ['op:enemy:e1', 'op:enemy:e2'], ['op:enemy:e2', 'op:pocket:p0'],
        ['op:pocket:p0', 'op:pocket:p1'], ['op:pocket:p1', 'op:enemy:e9'],
    ];
    const adjacency = new Map<Osid, Osid[]>();
    for (const [a, b] of edges) {
        adjacency.set(a as Osid, [...(adjacency.get(a as Osid) ?? []), b as Osid]);
        adjacency.set(b as Osid, [...(adjacency.get(b as Osid) ?? []), a as Osid]);
    }
    return adjacency;
}

function axis(id: string, staging: string, objective: string, assigned: string[] = []): OperationAxis {
    return {
        axis_id: id,
        staging_osid: staging,
        assigned_brigades: [...assigned],
        objectives: [objective],
        current_objective_index: 0,
        status: 'executing',
        failure_count: 0,
        consecutive_failures_on_current: 0,
        momentum: 0,
        attack_attempt_count: 0,
        objective_capture_count: 0,
        movement_only_execution_turns: 0,
        idle_execution_turn_streak: 0,
    } as unknown as OperationAxis;
}

function operation(name: string, axes: OperationAxis[], overrides: Partial<CorpsOperation> = {}): CorpsOperation {
    return {
        name,
        phase: 'execution',
        participating_brigades: axes.flatMap((entry) => entry.assigned_brigades),
        axes,
        ...overrides,
    } as unknown as CorpsOperation;
}

// Column in the pocket: staging p0, objective e9 (approach cells p1), no friendly route from o0.
const pocketOp = (name = 'Operation Pocket Column') =>
    operation(name, [axis('axis:pocket', 'op:pocket:p0', 'op:enemy:e9', ['arbih_pocket_1'])]);
// Op on the main front: staging o4, objective e1.
const mainOp = (name = 'Operation Main Front') =>
    operation(name, [axis('axis:main', 'op:mun:o4', 'op:enemy:e1', ['arbih_line_1'])]);

function makeState(operations: CorpsOperation[]): GameState {
    const elite = {
        id: ELITE,
        faction: 'RBiH',
        name: ELITE,
        created_turn: 0,
        status: 'active',
        kind: 'brigade',
        assignment: null,
        personnel: 2000,
        morale: 70,
        cohesion: 60,
        corps_id: 'arbih_main_staff',
        location_osid: 'op:mun:o0',
        home_osid: 'op:mun:o0',
        elite_loan_state: createEliteLoanState(),
    } as unknown as FormationState;
    const sector = {
        sector_id: `sector:${CORPS}:0`,
        corps_id: CORPS,
        faction: 'RBiH',
        opposing_factions: ['RS'],
        edge_ids: ['op:mun:o3__op:enemy:e1'],
        sub_segments: [{
            sub_segment_id: `subseg:${CORPS}:0`,
            edge_ids: ['op:mun:o3__op:enemy:e1'],
            friendly_osids: ['op:mun:o3'],
            enemy_osids: ['op:enemy:e1'],
            primary_brigade_ids: [],
            length_edges: 1,
        }],
        length_edges: 1,
        territory_osids: ['op:mun:o0', 'op:mun:o3'],
        assigned_brigade_ids: [],
        reserve_brigade_ids: [],
        density: 0,
        threat_ratio: 2.5,
        defensive_power: 100,
        sector_stance: 'defend',
        stance_source: 'bot',
    } as unknown as CorpsFrontSector;
    const controllers: Record<string, string> = {};
    for (const cell of ['o0', 'o1', 'o2', 'o3', 'o4', 'o5']) controllers[`op:mun:${cell}`] = 'RBiH';
    controllers['op:pocket:p0'] = 'RBiH';
    controllers['op:pocket:p1'] = 'RBiH';
    controllers['op:enemy:e1'] = 'RS';
    controllers['op:enemy:e2'] = 'RS';
    controllers['op:enemy:e9'] = 'RS';
    return {
        meta: { turn: 10, phase: 'war', player_faction: null },
        military: {
            formations: { [ELITE]: elite },
            brigade_movement_orders: {},
            brigade_movement_state: {},
            corps_command: { [CORPS]: { active_operations: operations } },
            corps_front_sectors: { [sector.sector_id]: sector },
            pending_reserve_requests: [],
            reserve_request_history: [],
            elite_brigade_tracker: {},
        },
        factions: [],
        political: { political_controllers: controllers },
    } as unknown as GameState;
}

function putOnLoan(state: GameState): void {
    const loan = state.military.formations![ELITE]!.elite_loan_state!;
    loan.on_loan = true;
    loan.loaned_to_corps = CORPS;
    loan.loan_start_turn = 9;
}

const ops = (state: GameState): CorpsOperation[] => state.military.corps_command![CORPS]!.active_operations;

beforeEach(() => {
    flag.on = true;
});

describe('LOAN_ATTACH_REQUIRES_REACH', () => {
    it('ships on (§343)', async () => {
        const actual = await vi.importActual<typeof import('../src/sim/combat/bot_constants.js')>('../src/sim/combat/bot_constants.js');
        expect(actual.LOAN_ATTACH_REQUIRES_REACH).toBe(true);
    });

    describe('eliteCanReachOperation', () => {
        it('reaches an axis whose staging cell is on a friendly path', () => {
            const state = makeState([mainOp()]);
            expect(eliteCanReachOperation(state, CORPS, ELITE, ops(state)[0]!, makeAdjacency()))
                .toEqual({ reachable: true, axisIds: ['axis:main'] });
        });

        it('reaches an axis through an approach cell of its current objective when its staging is cut off', () => {
            const op = operation('Operation Approach', [axis('axis:approach', 'op:pocket:p0', 'op:enemy:e1')]);
            const state = makeState([op]);
            expect(eliteCanReachOperation(state, CORPS, ELITE, op, makeAdjacency()))
                .toEqual({ reachable: true, axisIds: ['axis:approach'] });
        });

        it('does not reach a column inside a pocket with no friendly route', () => {
            const state = makeState([pocketOp()]);
            expect(eliteCanReachOperation(state, CORPS, ELITE, ops(state)[0]!, makeAdjacency()))
                .toEqual({ reachable: false, axisIds: [] });
        });

        it('passes an operation whose roster already lists the elite', () => {
            const op = operation('Operation Authored Pocket', [axis('axis:pocket', 'op:pocket:p0', 'op:enemy:e9', [ELITE])]);
            const state = makeState([op]);
            expect(eliteCanReachOperation(state, CORPS, ELITE, op, makeAdjacency()).reachable).toBe(true);
        });

        it('ignores complete and stalled axes', () => {
            const done = axis('axis:main', 'op:mun:o4', 'op:enemy:e1');
            (done as { status: string }).status = 'stalled';
            const op = operation('Operation Stalled', [done, axis('axis:pocket', 'op:pocket:p0', 'op:enemy:e9')]);
            const state = makeState([op]);
            expect(eliteCanReachOperation(state, CORPS, ELITE, op, makeAdjacency()))
                .toEqual({ reachable: false, axisIds: [] });
        });
    });

    describe('per-turn reconcile', () => {
        it('OFF: attaches the first executing operation in array order, reachable or not', () => {
            flag.on = false;
            const state = makeState([pocketOp(), mainOp()]);
            putOnLoan(state);
            generateArmyReserveRequests(state, makeAdjacency());
            expect(ops(state)[0]!.participating_brigades).toContain(ELITE);
            expect(ops(state)[1]!.participating_brigades).not.toContain(ELITE);
        });

        it('ON: skips the unreachable pocket column and attaches the reachable operation', () => {
            const state = makeState([pocketOp(), mainOp()]);
            putOnLoan(state);
            generateArmyReserveRequests(state, makeAdjacency());
            expect(ops(state)[0]!.participating_brigades).not.toContain(ELITE);
            expect(ops(state)[0]!.axes![0]!.assigned_brigades).not.toContain(ELITE);
            expect(ops(state)[1]!.participating_brigades).toContain(ELITE);
            expect(ops(state)[1]!.axes![0]!.assigned_brigades).toContain(ELITE);
        });

        it('ON: with no reachable operation the loan stays unattached', () => {
            const state = makeState([pocketOp()]);
            putOnLoan(state);
            generateArmyReserveRequests(state, makeAdjacency());
            expect(ops(state)[0]!.participating_brigades).not.toContain(ELITE);
            expect(state.military.formations![ELITE]!.elite_loan_state!.on_loan).toBe(true);
        });

        it('ON: joins the axis it can reach, not the least-loaded one', () => {
            const op = operation('Operation Two Axes', [
                axis('axis:a_pocket', 'op:pocket:p0', 'op:enemy:e9'),
                axis('axis:b_main', 'op:mun:o4', 'op:enemy:e1', ['arbih_line_1', 'arbih_line_2']),
            ]);
            const state = makeState([op]);
            putOnLoan(state);
            generateArmyReserveRequests(state, makeAdjacency());
            expect(op.axes![0]!.assigned_brigades).not.toContain(ELITE);
            expect(op.axes![1]!.assigned_brigades).toContain(ELITE);
        });
    });

    describe('loan start', () => {
        it('ON: records the requested operation and prefers it over an earlier reachable one', () => {
            const state = makeState([mainOp('Operation A'), mainOp('Operation B')]);
            deployEliteLoan(state, ELITE, CORPS, 'offensive_support', 3, 10, undefined, undefined, 'army_ai', makeAdjacency(),
                { request_operation_name: 'Operation B' });
            const episode = state.military.elite_brigade_tracker![ELITE]!.episodes[0]!;
            expect(episode.request_operation_name).toBe('Operation B');
            expect(ops(state)[0]!.participating_brigades).not.toContain(ELITE);
            expect(ops(state)[1]!.participating_brigades).toContain(ELITE);
        });

        it('OFF: records nothing and keeps the shipped choice', () => {
            flag.on = false;
            const state = makeState([mainOp('Operation A'), mainOp('Operation B')]);
            deployEliteLoan(state, ELITE, CORPS, 'offensive_support', 3, 10, undefined, undefined, 'army_ai', makeAdjacency(),
                { request_operation_name: 'Operation B' });
            const episode = state.military.elite_brigade_tracker![ELITE]!.episodes[0]!;
            expect('request_operation_name' in episode).toBe(false);
            expect(ops(state)[0]!.participating_brigades).toContain(ELITE);
        });

        it('ON: does not auto-join an unreachable column', () => {
            const state = makeState([pocketOp()]);
            deployEliteLoan(state, ELITE, CORPS, 'offensive_support', 3, 10, undefined, undefined, 'army_ai', makeAdjacency());
            expect(ops(state)[0]!.participating_brigades).not.toContain(ELITE);
        });

        it('ON without adjacency: the test cannot run and the shipped auto-join stands', () => {
            const state = makeState([pocketOp()]);
            deployEliteLoan(state, ELITE, CORPS, 'offensive_support', 3, 10);
            expect(ops(state)[0]!.participating_brigades).toContain(ELITE);
        });
    });

    describe('deployment march', () => {
        it('OFF: marches the unattached loan to the pocket column staging', () => {
            flag.on = false;
            const state = makeState([pocketOp()]);
            putOnLoan(state);
            const elite = state.military.formations![ELITE]!;
            expect(resolveEliteDeploymentTarget(state, elite, ELITE, CORPS, makeAdjacency())).toBe('op:pocket:p0');
        });

        it('ON: falls through to the threatened task group when no operation is reachable', () => {
            const state = makeState([pocketOp()]);
            putOnLoan(state);
            const elite = state.military.formations![ELITE]!;
            expect(resolveEliteDeploymentTarget(state, elite, ELITE, CORPS, makeAdjacency())).toBe('op:mun:o3');
        });

        it('ON: marches to the staging of the axis it can reach, not the least-loaded one', () => {
            const twoAxes = operation('Operation Two Axes', [
                axis('axis:a_pocket', 'op:pocket:p0', 'op:enemy:e9'),
                axis('axis:b_main', 'op:mun:o4', 'op:enemy:e1', ['arbih_line_1', 'arbih_line_2']),
            ]);
            const state = makeState([twoAxes]);
            putOnLoan(state);
            const elite = state.military.formations![ELITE]!;
            expect(resolveEliteDeploymentTarget(state, elite, ELITE, CORPS, makeAdjacency())).toBe('op:mun:o4');
        });
    });
});
