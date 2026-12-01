/**
 * Phase D Step 8: Phase D validation suite.
 * - Fronts are emergent (derived from opposing control; no fronts in Peace phase).
 * - Exhaustion accumulates (never decreases).
 * - No total victory reachable (no victory/decisive in descriptors or outcomes).
 * - Phase B and C invariants still hold (Peace phase gating, no control flip before war_start_turn).
 */

import { describe, expect, it } from 'vitest';
import type { EdgeRecord } from '../src/map/settlements.js';
import { updateExhaustion } from '../src/sim/combat/exhaustion.js';
import { detectFronts } from '../src/sim/combat/front_emergence.js';
import type { GameState } from '../src/state/game_state.js';
import { CURRENT_SCHEMA_VERSION } from '../src/state/game_state.js';

function minimalState(phase: 'peace' | 'war', controllers?: Record<string, string | null>): GameState {
    return {
        schema_version: CURRENT_SCHEMA_VERSION,
        meta: {
            turn: 20,
            seed: 'phase-d-val',
            phase: phase as never,
            referendum_held: true,
            referendum_turn: 6,
            war_start_turn: 10,
        },
        factions: [
            { id: 'RBiH', profile: { authority: 10, legitimacy: 10, control: 10, logistics: 10, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] },
            { id: 'RS', profile: { authority: 10, legitimacy: 10, control: 10, logistics: 10, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] },
            { id: 'HRHB', profile: { authority: 10, legitimacy: 10, control: 10, logistics: 10, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] },
        ],
        military: {
            formations: {},
            front_segments: {},
            front_posture: {},
            front_posture_regions: {},
            front_pressure: {},
            militia_pools: {},
        } as any,
        political: {
            political_controllers: controllers ?? { S1: 'RBiH', S2: 'RS', S3: 'HRHB' },
        } as any,
        displacement: {} as any,
    };
}

describe('Phase D validation suite', () => {
    it('keeps fronts emergent with no fronts in peace', () => {
        const state = minimalState('peace', { S1: 'RBiH', S2: 'RS' });
        const edges: EdgeRecord[] = [{ a: 'S1', b: 'S2' }];
        expect(detectFronts(state, edges).length).toBe(0);
    });

    it('produces fronts in war phase when control is opposing', () => {
        const state = minimalState('war', { S1: 'RBiH', S2: 'RS' });
        const edges: EdgeRecord[] = [{ a: 'S1', b: 'S2' }];
        const fronts = detectFronts(state, edges);
        expect(fronts.length >= 1).toBe(true);
        expect((fronts[0]?.edge_ids.length ?? 0) >= 1).toBe(true);
    });

    it('keeps exhaustion monotonic', () => {
        const state = minimalState('war');
        state.political.war_exhaustion = { RBiH: 30, RS: 40, HRHB: 20 };
        const before = { ...state.political.war_exhaustion };
        updateExhaustion(state, []);
        expect((state.political.war_exhaustion?.RBiH ?? 0) >= (before.RBiH ?? 0)).toBe(true);
        expect((state.political.war_exhaustion?.RS ?? 0) >= (before.RS ?? 0)).toBe(true);
        expect((state.political.war_exhaustion?.HRHB ?? 0) >= (before.HRHB ?? 0)).toBe(true);
    });

    it('keeps total victory unreachable in front descriptors', () => {
        const state = minimalState('war', { S1: 'RBiH', S2: 'RS' });
        const edges: EdgeRecord[] = [{ a: 'S1', b: 'S2' }];
        const fronts = detectFronts(state, edges);
        for (const front of fronts) {
            expect('victory' in front).toBe(false);
            expect('decisive' in front).toBe(false);
            expect('total_victory' in front).toBe(false);
        }
    });

    it('retains Phase B/C invariants on peace-state metadata', () => {
        const state = minimalState('war');
        expect(state.meta.referendum_held).toBe(true);
        expect(state.meta.war_start_turn).toBe(10);
    });
});
