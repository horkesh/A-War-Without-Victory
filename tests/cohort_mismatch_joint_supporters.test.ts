/**
 * COHORT-MISMATCH (calib-p2, 2026-12-05; orchestrator ruling after the Ostra Luka ops read).
 * The issue-time joint forecast must count the same supporters the final consistency veto
 * counts (bot_brigade_ai_osid.ts, collectCommittedSameTargetSupporters): a peer already
 * evaluated in this pass supports only if it holds an attack order on the same target. A peer
 * that declined is never counted, so it can no longer license orders the veto then drops.
 * Peers not yet evaluated still count (the veto reads the final order set).
 */
import { describe, expect, it } from 'vitest';
import { collectActualJointDirectObjectiveAttackers } from '../src/sim/combat/bot_brigade_eval_attack.js';
import type { FormationId, GameState } from '../src/state/game_state.js';
import type { Osid } from '../src/sim/combat/osid_adjacency.js';

const T = 'op:test:target' as Osid;
const A = 'op:test:approach' as Osid;
const adjacency = new Map<Osid, Osid[]>([[A, [T]], [T, [A]]]);
const ids = ['rs_a', 'rs_b', 'rs_c', 'rs_d'] as FormationId[];

function state(): GameState {
    const formations: Record<string, unknown> = {};
    for (const id of ids) {
        formations[id] = { id, faction: 'RS', status: 'active', personnel: 900, location_osid: A };
    }
    return { military: { formations, brigade_movement_state: {}, war_front_edges_osid: [] } } as unknown as GameState;
}

describe('COHORT-MISMATCH: joint supporters match the consistency veto', () => {
    it('drops a peer that was already evaluated and declined', () => {
        const decided = new Set<FormationId>(['rs_a' as FormationId]);
        const supporters = collectActualJointDirectObjectiveAttackers(
            state(), 'RS', T, 'rs_b' as FormationId, ids, ids, undefined, adjacency, decided, {},
        );
        expect(supporters).toEqual(['rs_c', 'rs_d']);
    });

    it('keeps a decided peer that holds an order on the same target', () => {
        const decided = new Set<FormationId>(['rs_a' as FormationId]);
        const supporters = collectActualJointDirectObjectiveAttackers(
            state(), 'RS', T, 'rs_b' as FormationId, ids, ids, undefined, adjacency, decided, { rs_a: T },
        );
        expect(supporters).toEqual(['rs_a', 'rs_c', 'rs_d']);
    });

    it('drops a decided peer whose order is on another target', () => {
        const decided = new Set<FormationId>(['rs_a' as FormationId]);
        const supporters = collectActualJointDirectObjectiveAttackers(
            state(), 'RS', T, 'rs_b' as FormationId, ids, ids, undefined, adjacency, decided, { rs_a: 'op:test:other' },
        );
        expect(supporters).toEqual(['rs_c', 'rs_d']);
    });

    it('counts undecided peers (direct evaluator use without a pass context is unchanged)', () => {
        const supporters = collectActualJointDirectObjectiveAttackers(
            state(), 'RS', T, 'rs_b' as FormationId, ids, ids, undefined, adjacency,
        );
        expect(supporters).toEqual(['rs_a', 'rs_c', 'rs_d']);
    });
});
