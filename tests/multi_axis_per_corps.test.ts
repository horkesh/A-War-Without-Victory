/**
 * MULTI-AXIS-SCOPE, pair A (ruling §119.2; §117.7; Fable consult 17 register 1; the
 * corps-army-commander seat's definition, lane B s50).
 *
 * The multi-axis penalty (E-A3, combat_math.ts) says a defending CORPS facing several enemy
 * offensives at once cannot shift its reserves between them. The count was per FACTION, so a
 * stalled VRS operation near Trnovo put every ARBiH defender in Bosnia at 0.9 (it decided the
 * 1992 Donji Vakuf cells). The count is now per corps, by one faction-blind rule:
 *   - an enemy operation in `execution`, not a probe, reorganization or strategic_defense,
 *   - counts once against each defending corps whose sector territory (`corps_front_sectors`,
 *     `territory_osids`) holds one of its CURRENT objectives: each axis's
 *     `objectives[current_objective_index]` (axes with status 'complete' have none), or the flat
 *     `objectives[current_objective_index]` when the operation has no axes;
 *   - an objective outside every sector counts for no corps (no faction-wide fallback).
 * Stalled axes still count here; excluding them is a separate row (§119.2, row B).
 * These tests fail on main 33dde2986 (per-faction count over every listed objective).
 */
import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/state/game_state.js';
import { countActiveOffensivesAgainstCorps } from '../src/sim/combat/active_offensives_count.js';

type Axis = { objectives: string[]; current_objective_index: number; status: 'executing' | 'stalled' | 'complete' };
type Op = { id: string; phase: string; type: string; objectives?: string[]; current_objective_index?: number; axes?: Axis[] };

// RBiH corps_a holds op:a1/op:a2, RBiH corps_b holds op:b1; RS corps_r holds op:r1/op:r2.
// op:none is RBiH-held but in no sector.
function fixture(rsOps: Op[], rbihOps: Op[] = []): GameState {
    const sector = (corps: string, i: number, territory: string[]) => ({ sector_id: `sector:${corps}:${i}`, corps_id: corps, territory_osids: territory });
    return {
        meta: { phase: 'war', turn: 30 },
        political: { political_controllers: { 'op:a1': 'RBiH', 'op:a2': 'RBiH', 'op:b1': 'RBiH', 'op:none': 'RBiH', 'op:r1': 'RS', 'op:r2': 'RS' } },
        military: {
            formations: {
                corps_a: { id: 'corps_a', faction: 'RBiH' },
                corps_b: { id: 'corps_b', faction: 'RBiH' },
                corps_r: { id: 'corps_r', faction: 'RS' },
            },
            corps_command: {
                corps_a: { active_operations: rbihOps },
                corps_b: { active_operations: [] },
                corps_r: { active_operations: rsOps },
            },
            corps_front_sectors: {
                'sector:corps_a:0': sector('corps_a', 0, ['op:a1']),
                'sector:corps_a:1': sector('corps_a', 1, ['op:a2']),
                'sector:corps_b:0': sector('corps_b', 0, ['op:b1']),
                'sector:corps_r:0': sector('corps_r', 0, ['op:r1', 'op:r2']),
            },
        },
    } as unknown as GameState;
}
const flat = (id: string, objectives: string[], idx = 0, over: Partial<Op> = {}): Op => ({ id, phase: 'execution', type: 'sector_attack', objectives, current_objective_index: idx, ...over });
const axis = (objectives: string[], idx = 0, status: Axis['status'] = 'executing'): Axis => ({ objectives, current_objective_index: idx, status });

describe('MULTI-AXIS-SCOPE pair A: the multi-axis count is per defending corps', () => {
    it('an enemy operation counts against the corps whose sector holds its objective, not the whole faction', () => {
        // Main counts both RBiH corps here (per faction); per corps, only corps_a is pressed.
        expect(countActiveOffensivesAgainstCorps(fixture([flat('u1', ['op:a1']), flat('u2', ['op:a2'])])))
            .toEqual({ corps_a: 2 });
        expect(countActiveOffensivesAgainstCorps(fixture([flat('u1', ['op:a1']), flat('u2', ['op:b1'])])))
            .toEqual({ corps_a: 1, corps_b: 1 });
    });

    it('reads only the current objective, not the whole objective list', () => {
        // op:b1 is later in the chain; only op:a1 is being pressed now.
        expect(countActiveOffensivesAgainstCorps(fixture([flat('u1', ['op:a1', 'op:b1'], 0)]))).toEqual({ corps_a: 1 });
        expect(countActiveOffensivesAgainstCorps(fixture([flat('u1', ['op:a1', 'op:b1'], 1)]))).toEqual({ corps_b: 1 });
        const axes = { id: 'g1', phase: 'execution', type: 'general_offensive', axes: [axis(['op:a1', 'op:b1'], 1)] };
        expect(countActiveOffensivesAgainstCorps(fixture([axes]))).toEqual({ corps_b: 1 });
    });

    it('one operation counts once per corps: two axes into one corps add 1, two corps add 1 each', () => {
        const same = { id: 'g1', phase: 'execution', type: 'general_offensive', axes: [axis(['op:a1']), axis(['op:a2'])] };
        expect(countActiveOffensivesAgainstCorps(fixture([same]))).toEqual({ corps_a: 1 });
        const split = { id: 'g2', phase: 'execution', type: 'general_offensive', axes: [axis(['op:a1']), axis(['op:b1'])] };
        expect(countActiveOffensivesAgainstCorps(fixture([split]))).toEqual({ corps_a: 1, corps_b: 1 });
    });

    it('a complete axis presses nothing; a stalled axis still counts in pair A (row B is separate)', () => {
        const done = { id: 'g1', phase: 'execution', type: 'general_offensive', axes: [axis(['op:a1'], 0, 'complete')] };
        expect(countActiveOffensivesAgainstCorps(fixture([done]))).toEqual({});
        const stalled = { id: 'g2', phase: 'execution', type: 'general_offensive', axes: [axis(['op:a1'], 0, 'stalled')] };
        expect(countActiveOffensivesAgainstCorps(fixture([stalled]))).toEqual({ corps_a: 1 });
    });

    it('an objective outside every sector counts for no corps: no faction-wide fallback', () => {
        expect(countActiveOffensivesAgainstCorps(fixture([flat('u1', ['op:none'])]))).toEqual({});
    });

    it('keeps the exclusions: planning, probes, reorganization and strategic defense never count; own-faction sectors never count', () => {
        const ops = [
            flat('p1', ['op:a1'], 0, { phase: 'planning' }),
            flat('p2', ['op:a1'], 0, { type: 'probe' }),
            flat('p3', ['op:a1'], 0, { type: 'reorganization' }),
            flat('p4', ['op:a1'], 0, { type: 'strategic_defense' }),
        ];
        expect(countActiveOffensivesAgainstCorps(fixture(ops))).toEqual({});
        // An RBiH operation whose objective lies in its own corps' sector counts for nobody.
        expect(countActiveOffensivesAgainstCorps(fixture([], [flat('own', ['op:a1'])]))).toEqual({});
        // Faction-blind: RBiH against an RS corps counts the same way.
        expect(countActiveOffensivesAgainstCorps(fixture([], [flat('x1', ['op:r1']), flat('x2', ['op:r2'])]))).toEqual({ corps_r: 2 });
    });

    it('is pure and deterministic: it does not mutate state, and sector order does not matter', () => {
        const state = fixture([flat('u1', ['op:a1']), flat('u2', ['op:b1'])]);
        const before = JSON.stringify(state);
        const once = countActiveOffensivesAgainstCorps(state);
        expect(JSON.stringify(state)).toBe(before);
        const reordered = fixture([flat('u1', ['op:a1']), flat('u2', ['op:b1'])]);
        const s = reordered.military.corps_front_sectors as Record<string, unknown>;
        const entries = Object.entries(s).reverse();
        (reordered.military as { corps_front_sectors: Record<string, unknown> }).corps_front_sectors = Object.fromEntries(entries);
        expect(countActiveOffensivesAgainstCorps(reordered)).toEqual(once);
    });
});
