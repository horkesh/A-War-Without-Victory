/**
 * LEAD-AXIS-SUPPORT-ON-COSTLY (calib2 oct1995 part 6, §205.4 opt-in flag; ruling §315).
 * selectCostlyLeadAxisSupporter picks, after a COSTLY capture, the one supporting brigade on the lead's
 * flagged axis. Decisive captures stay with the existing resolver rule; a failed attack moves nothing.
 * Guards: same faction, executing axis whose current objective is the cell, not in transit, cohesion at
 * least COUNTER_ATTACK_MIN_COHESION, not the sole defender of an enemy-adjacent own cell.
 */
import { describe, expect, it } from 'vitest';

import { COUNTER_ATTACK_MIN_COHESION, LEAD_AXIS_SUPPORT_ON_COSTLY } from '../src/sim/combat/bot_constants.js';
import { selectCostlyLeadAxisSupporter, type LeadAxisSupportArgs } from '../src/sim/combat/lead_axis_support_on_costly.js';
import type { CorpsOperation, FormationState, GameState, OperationAxis } from '../src/state/game_state.js';

const BEHIND = 'op:x:behind'; // where the supporter stands, enemy-adjacent
const TARGET = 'op:x:target'; // the captured cell
const NEXT = 'op:x:next'; // enemy

function brigade(id: string, faction: string, location: string, cohesion = 44): FormationState {
    return { id, faction, kind: 'brigade', status: 'active', location_osid: location, personnel: 1500, cohesion } as FormationState;
}

interface Options {
    axisOver?: Partial<OperationAxis>;
    opOver?: Partial<CorpsOperation>;
    support?: FormationState;
    garrison?: boolean;
    movementState?: Record<string, unknown>;
    movementOrders?: Record<string, unknown>;
}

function args(o: Options = {}, over: Partial<LeadAxisSupportArgs> = {}): LeadAxisSupportArgs {
    const lead = brigade('a_lead', 'RBiH', BEHIND);
    const support = o.support ?? brigade('b_support', 'RBiH', BEHIND);
    const formations: Record<string, FormationState> = { [lead.id]: lead, [support.id]: support };
    // A non-attacking brigade that keeps BEHIND held, so the supporter is not its sole defender.
    if (o.garrison !== false) formations.z_garrison = brigade('z_garrison', 'RBiH', BEHIND);
    const axis = {
        axis_id: 'lead_axis', name: 'lead', assigned_brigades: [lead.id, support.id], objectives: [TARGET, NEXT],
        current_objective_index: 0, status: 'executing', support_moves_on_costly: true, ...o.axisOver,
    } as OperationAxis;
    const operation = {
        name: 'Op', type: 'sector_attack', phase: 'execution', coordinated_advance: true, axes: [axis], ...o.opOver,
    } as CorpsOperation;
    const state = {
        meta: { turn: 179, phase: 'war', scenario_id: 'test' },
        military: { formations, brigade_movement_state: o.movementState ?? {}, brigade_movement_orders: o.movementOrders ?? {} },
        political: { political_controllers: { [BEHIND]: 'RBiH', [TARGET]: 'RBiH', [NEXT]: 'RS' } },
    } as unknown as GameState;
    const adjacency = new Map<string, string[]>([
        [BEHIND, [TARGET, NEXT]], [TARGET, [BEHIND, NEXT]], [NEXT, [TARGET, BEHIND]],
    ]);
    return {
        state,
        attackerFormations: [lead, support],
        attackerFaction: 'RBiH',
        targetOsid: TARGET,
        outcome: 'costly_victory',
        op: operation,
        alreadyMoved: new Set(['a_lead']),
        adjacency: adjacency as never,
        enabled: true,
        ...over,
    };
}

const picked = (a: LeadAxisSupportArgs) => selectCostlyLeadAxisSupporter(a)?.id;

describe('LEAD-AXIS-SUPPORT-ON-COSTLY: selectCostlyLeadAxisSupporter', () => {
    it('the flag ships on (§316), and off selects nothing', () => {
        expect(LEAD_AXIS_SUPPORT_ON_COSTLY).toBe(true);
        expect(picked(args({}, { enabled: false }))).toBeUndefined();
    });

    it('a costly capture on a flagged lead axis moves its one supporter', () => {
        expect(picked(args())).toBe('b_support');
    });

    it('a costly capture on an axis without the data moves nobody', () => {
        expect(picked(args({ axisOver: { support_moves_on_costly: undefined } }))).toBeUndefined();
    });

    it('a decisive capture is left to the existing resolver rule, and a failed attack moves nothing', () => {
        expect(picked(args({}, { outcome: 'decisive_victory' }))).toBeUndefined();
        expect(picked(args({}, { outcome: 'repulsed' }))).toBeUndefined();
        expect(picked(args({}, { outcome: 'attacker_defeated' }))).toBeUndefined();
    });

    it('needs a coordinated operation in execution and an executing axis on this objective', () => {
        expect(picked(args({ opOver: { phase: 'recovery' } }))).toBeUndefined();
        expect(picked(args({ opOver: { coordinated_advance: false } }))).toBeUndefined();
        expect(picked(args({ axisOver: { status: 'stalled' } }))).toBeUndefined();
        expect(picked(args({ axisOver: { current_objective_index: 1 } }))).toBeUndefined();
    });

    it('an allied supporter does not move', () => {
        expect(picked(args({ support: brigade('b_support', 'HRHB', BEHIND) }))).toBeUndefined();
    });

    it('the sole defender of an enemy-adjacent own cell stays', () => {
        expect(picked(args({ garrison: false }))).toBeUndefined();
    });

    it('a supporter below the counter-attack cohesion floor stays; at the floor it moves', () => {
        expect(picked(args({ support: brigade('b_support', 'RBiH', BEHIND, COUNTER_ATTACK_MIN_COHESION - 1) }))).toBeUndefined();
        expect(picked(args({ support: brigade('b_support', 'RBiH', BEHIND, COUNTER_ATTACK_MIN_COHESION) }))).toBe('b_support');
    });

    it('a supporter in transit or under a movement order stays', () => {
        expect(picked(args({ movementState: { b_support: { status: 'in_transit' } } }))).toBeUndefined();
        expect(picked(args({ movementOrders: { b_support: { destination_sids: [NEXT] } } }))).toBeUndefined();
    });

    it('a supporter already moved is not picked twice', () => {
        expect(picked(args({}, { alreadyMoved: new Set(['a_lead', 'b_support']) }))).toBeUndefined();
    });
});
