/**
 * SOLE-DEFENDER-STRIP, ruling §90 (Fable 15 appendix C): the §82 return sends a drawn sole defender
 * back to the cell it left. When that cell lies in another sub-segment from the one the brigade now
 * stands on the front of, the routine march correction (T3 `correctMarchOrders`, T6
 * `correctTransitStates`) must not delete or redirect the return.
 */
import { describe, expect, it } from 'vitest';

import { correctMarchOrders, correctTransitStates } from '../src/sim/combat/commander_march_correction.js';
import { createSoleDefenderReturnOrder } from '../src/sim/combat/sole_defender_gate.js';
import type { GameState } from '../src/state/game_state.js';

const HERE = 'op:x:here';
const NEXT = 'op:x:next';
const LEFT = 'op:x:left'; // the remembered cell, in the other sub-segment

function stateWith(extra: Partial<GameState['military']> = {}): GameState {
    return {
        meta: { turn: 120, phase: 'war', scenario_id: 'test' },
        military: {
            formations: {
                b1: {
                    id: 'b1', faction: 'RBiH', kind: 'brigade', status: 'active', corps_id: 'arbih_7th_corps',
                    location_osid: HERE, assigned_sub_segment_id: 'subseg:s:0', personnel: 1000,
                },
            },
            corps_front_sectors: {
                's': {
                    sector_id: 's', corps_id: 'arbih_7th_corps', faction: 'RBiH', edge_ids: [],
                    sub_segments: [
                        { sub_segment_id: 'subseg:s:0', edge_ids: [], friendly_osids: [HERE, NEXT], enemy_osids: [], primary_brigade_ids: ['b1'], length_edges: 1 },
                        { sub_segment_id: 'subseg:s:1', edge_ids: [], friendly_osids: [LEFT], enemy_osids: [], primary_brigade_ids: [], length_edges: 1 },
                    ],
                    territory_osids: [HERE, NEXT, LEFT], assigned_brigade_ids: ['b1'], reserve_brigade_ids: [],
                },
            },
            corps_command: { arbih_7th_corps: { active_operations: [] } },
            brigade_movement_orders: {},
            brigade_movement_state: {},
            ...extra,
        },
        political: { political_controllers: { [HERE]: 'RBiH', [NEXT]: 'RBiH', [LEFT]: 'RBiH' } },
    } as unknown as GameState;
}

const adjacency = new Map<string, string[]>([[HERE, [NEXT]], [NEXT, [HERE, LEFT]], [LEFT, [NEXT]]]);

describe('§90: the sole-defender return survives the routine march correction', () => {
    it('T3: a pending return to a cell in another sub-segment is kept, standing on the assigned front', () => {
        const state = stateWith({ brigade_movement_orders: { b1: createSoleDefenderReturnOrder(LEFT) } as never });
        correctMarchOrders(state, adjacency);
        expect(state.military.brigade_movement_orders?.b1?.destination_sids).toEqual([LEFT]);
    });

    it('T3: kept when standing off the assigned front too (no redirect to the nearest front cell)', () => {
        const state = stateWith({ brigade_movement_orders: { b1: createSoleDefenderReturnOrder(LEFT) } as never });
        (state.military.formations as Record<string, { location_osid: string }>).b1!.location_osid = 'op:x:away';
        correctMarchOrders(state, adjacency);
        expect(state.military.brigade_movement_orders?.b1?.destination_sids).toEqual([LEFT]);
    });

    it('T6: a return already in transit is kept', () => {
        const order = createSoleDefenderReturnOrder(LEFT);
        const state = stateWith({
            brigade_movement_orders: { b1: order } as never,
            brigade_movement_state: { b1: { status: 'in_transit', destination_sids: [LEFT], owner: order.owner } } as never,
        });
        correctTransitStates(state, adjacency);
        expect(state.military.brigade_movement_state?.b1?.status).toBe('in_transit');
        expect(state.military.brigade_movement_orders?.b1?.destination_sids).toEqual([LEFT]);
    });

    it('control: an untagged column order to the same cell is still corrected (main behaviour unchanged)', () => {
        const state = stateWith({ brigade_movement_orders: { b1: { destination_sids: [LEFT], stance: 'column' } } as never });
        correctMarchOrders(state, adjacency);
        expect(state.military.brigade_movement_orders?.b1).toBeUndefined();
    });
});
