/**
 * TRAILING-AXIS-MOVE-IN (calib2 oct1995 part 6, §205.4 opt-in flag; registered behaviour §300.4).
 * selectTrailingAxisMovers picks, after a capture, the brigades of OTHER flagged axes whose own current
 * objective the captured cell was: the first attacker, plus one follower on a decisive victory with
 * coordinated_advance. Same faction only; a sole defender of an enemy-adjacent own cell stays.
 */
import { describe, expect, it } from 'vitest';

import { TRAILING_AXIS_MOVE_IN } from '../src/sim/combat/bot_constants.js';
import { selectTrailingAxisMovers, type TrailingAxisMoveInArgs } from '../src/sim/combat/trailing_axis_move_in.js';
import type { CorpsOperation, FormationState, GameState, OperationAxis } from '../src/state/game_state.js';

const BEHIND = 'op:x:behind'; // the trailing axis's cell, enemy-adjacent
const LEAD_CELL = 'op:x:lead_cell';
const TARGET = 'op:x:target'; // the captured cell
const NEXT = 'op:x:next'; // the trailing axis's next objective (enemy)

function axis(id: string, brigades: string[], over: Partial<OperationAxis> = {}): OperationAxis {
    return {
        axis_id: id, name: id, assigned_brigades: brigades, objectives: [TARGET, NEXT],
        current_objective_index: 0, status: 'executing', ...over,
    } as OperationAxis;
}

function op(axes: OperationAxis[], over: Partial<CorpsOperation> = {}): CorpsOperation {
    return { name: 'Op', type: 'sector_attack', phase: 'execution', coordinated_advance: true, axes, ...over } as CorpsOperation;
}

function brigade(id: string, faction: string, location: string): FormationState {
    return { id, faction, kind: 'brigade', status: 'active', location_osid: location, personnel: 1500 } as FormationState;
}

interface Setup {
    attackers: FormationState[];
    operation: CorpsOperation;
    garrison?: boolean;
}

function args({ attackers, operation, garrison = true }: Setup, over: Partial<TrailingAxisMoveInArgs> = {}): TrailingAxisMoveInArgs {
    const formations: Record<string, FormationState> = {};
    for (const a of attackers) formations[a.id] = a;
    // A non-attacking brigade that keeps BEHIND held, so the movers are not its sole defenders.
    if (garrison) formations.z_garrison = brigade('z_garrison', 'RBiH', BEHIND);
    const state = {
        meta: { turn: 177, phase: 'war', scenario_id: 'test' },
        military: { formations, brigade_movement_state: {}, brigade_movement_orders: {} },
        political: { political_controllers: { [BEHIND]: 'RBiH', [LEAD_CELL]: 'RBiH', [TARGET]: 'RBiH', [NEXT]: 'RS' } },
    } as unknown as GameState;
    const adjacency = new Map<string, string[]>([
        [BEHIND, [TARGET, NEXT]], [LEAD_CELL, [TARGET]], [TARGET, [BEHIND, LEAD_CELL, NEXT]], [NEXT, [TARGET, BEHIND]],
    ]);
    return {
        state,
        attackerFormations: [...attackers].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
        attackerFaction: 'RBiH',
        targetOsid: TARGET,
        outcome: 'decisive_victory',
        operationMatches: new Map(attackers.map((a) => [a.id, { op: operation }])),
        alreadyMoved: new Set(['a_lead']),
        adjacency: adjacency as never,
        enabled: true,
        ...over,
    };
}

function sanaLike(trailingOver: Partial<OperationAxis> = {}, opOver: Partial<CorpsOperation> = {}, extra: FormationState[] = []): Setup {
    const attackers = [
        brigade('a_lead', 'RBiH', LEAD_CELL),
        brigade('a_lead2', 'RBiH', LEAD_CELL),
        brigade('t_one', 'RBiH', BEHIND),
        brigade('t_two', 'RBiH', BEHIND),
        ...extra,
    ];
    const operation = op([
        axis('lead_axis', ['a_lead', 'a_lead2']),
        axis('trailing_axis', ['t_one', 't_two', ...extra.map((e) => e.id)], { move_in_on_shared_capture: true, ...trailingOver }),
    ], opOver);
    return { attackers, operation };
}

const ids = (fs: FormationState[]) => fs.map((f) => f.id);

describe('TRAILING-AXIS-MOVE-IN: selectTrailingAxisMovers', () => {
    it('the flag ships on (§311), and off selects nothing', () => {
        expect(TRAILING_AXIS_MOVE_IN).toBe(true);
        expect(selectTrailingAxisMovers(args(sanaLike(), { enabled: false }))).toEqual([]);
    });

    it('a flagged axis whose current objective was captured moves its first attacker and a decisive coordinated follower', () => {
        expect(ids(selectTrailingAxisMovers(args(sanaLike())))).toEqual(['t_one', 't_two']);
    });

    it('without a decisive victory only the first attacker moves', () => {
        expect(ids(selectTrailingAxisMovers(args(sanaLike(), { outcome: 'victory' })))).toEqual(['t_one']);
    });

    it('without coordinated_advance only the first attacker moves', () => {
        expect(ids(selectTrailingAxisMovers(args(sanaLike({}, { coordinated_advance: false }))))).toEqual(['t_one']);
    });

    it('an axis without the data opt-in stays behind', () => {
        expect(selectTrailingAxisMovers(args(sanaLike({ move_in_on_shared_capture: undefined })))).toEqual([]);
    });

    it('a captured cell that is not the axis current objective (index already advanced) moves nothing', () => {
        expect(selectTrailingAxisMovers(args(sanaLike({ current_objective_index: 1 })))).toEqual([]);
    });

    it('a non-executing axis or a non-executing operation moves nothing', () => {
        expect(selectTrailingAxisMovers(args(sanaLike({ status: 'stalled' })))).toEqual([]);
        expect(selectTrailingAxisMovers(args(sanaLike({}, { phase: 'recovery' })))).toEqual([]);
    });

    it("the lead's own axis is never advanced here, even when flagged", () => {
        const setup = sanaLike();
        setup.operation.axes![0]!.move_in_on_shared_capture = true;
        expect(ids(selectTrailingAxisMovers(args(setup)))).toEqual(['t_one', 't_two']);
    });

    it('an allied (other-faction) follower does not move; the same-faction attacker does', () => {
        const setup = sanaLike({}, {}, []);
        setup.attackers[3] = brigade('t_two', 'HRHB', BEHIND); // e.g. hvo_101st on the approach axis
        expect(ids(selectTrailingAxisMovers(args(setup)))).toEqual(['t_one']);
    });

    it('a sole defender of its enemy-adjacent cell stays; the next attacker of the axis may move instead', () => {
        const setup = sanaLike();
        // No garrison: t_one may leave (t_two still holds BEHIND), then t_two would be the sole defender.
        expect(ids(selectTrailingAxisMovers(args({ ...setup, garrison: false })))).toEqual(['t_one']);
        // A lone trailing brigade that is the only defender of BEHIND does not move.
        const lone = sanaLike();
        lone.attackers.splice(3, 1);
        lone.operation.axes![1]!.assigned_brigades = ['t_one'];
        expect(selectTrailingAxisMovers(args({ ...lone, garrison: false }))).toEqual([]);
    });

    it('is deterministic: the same input gives the same movers in id order', () => {
        const a = ids(selectTrailingAxisMovers(args(sanaLike())));
        const b = ids(selectTrailingAxisMovers(args(sanaLike())));
        expect(a).toEqual(b);
        expect(a).toEqual([...a].sort());
    });
});
