/**
 * OFF-CELL-ABSORPTION in the forecast (calib2 s10, 4beb565f6; expert panel §214, rider R1).
 *
 * Absorption is retreat resistance by the unit standing in the village (Engine Invariants §14.3a,
 * Systems Manual §6.7). The resolver lets only a defender standing ON the target absorb a
 * costly_victory or victory (attack_morale_absorption.ts). The forecast mirrors it: its morale
 * downgrade (costly_victory -> stalemate at the defender's resist floor) applies only when the
 * primary defender stands on the target. A task group still defends an empty village with power
 * (reactive contributors, distance weights, cap, floor), which this test leaves unchanged.
 */
import { describe, expect, it } from 'vitest';

import { predictCombatOutcome } from '../src/sim/combat/combat_predictor.js';
import { classifyOutcome, getMoraleResistFloor } from '../src/sim/combat/combat_math.js';
import type { FactionId, FormationId, FormationState, GameState } from '../src/state/game_state.js';
import type { Osid } from '../src/sim/combat/osid_adjacency.js';

const brigade = (id: string, faction: FactionId, loc: string, extra: Partial<FormationState> = {}): FormationState => ({
    id, faction, name: id, created_turn: 0, status: 'active', assignment: null, kind: 'brigade',
    personnel: 1500, cohesion: 60, tags: [], location_osid: loc, home_osid: loc, hq_sid: 'S1',
    ...extra,
} as FormationState);

// Line E (RBiH attacker) - D (target, RS) - C1 (RS). Sector s_a fronts D and holds `def`,
// which stands either on D (on-cell) or one hop back on C1 (off-cell, a task-group defender).
const state = (defLoc: 'D' | 'C1', defMorale: number, attackerPersonnel: number): GameState => ({
    meta: { turn: 9, phase: 'war' },
    factions: [{ id: 'RS' }, { id: 'RBiH' }],
    military: {
        formations: {
            def: brigade('def', 'RS', defLoc, { corps_id: 'corps_1', personnel: 1500, morale: defMorale } as any),
            attacker: brigade('attacker', 'RBiH', 'E', { corps_id: 'corps_x', personnel: attackerPersonnel, morale: 70 } as any),
        },
        corps_front_sectors: {
            s_a: {
                sector_id: 's_a', corps_id: 'corps_1', faction: 'RS',
                sub_segments: [{ sub_segment_id: 's_a:0', friendly_osids: ['D'], enemy_osids: ['E'], primary_brigade_ids: ['def'] }],
                assigned_brigade_ids: ['def'], reserve_brigade_ids: [], territory_osids: ['D', 'C1'],
            },
        },
    },
    political: { political_controllers: { D: 'RS', C1: 'RS', E: 'RBiH' } },
} as unknown as GameState);

const adjacency = (): Map<Osid, Osid[]> => new Map<Osid, Osid[]>([
    ['E' as Osid, ['D' as Osid]],
    ['D' as Osid, ['C1' as Osid, 'E' as Osid]],
    ['C1' as Osid, ['D' as Osid]],
]);

const predict = (defLoc: 'D' | 'C1', defMorale: number, attackerPersonnel: number) => {
    const p = predictCombatOutcome('by_mass', state(defLoc, defMorale, attackerPersonnel), 'attacker' as FormationId, 'D' as Osid, adjacency(), new Map(), {}, 'attack');
    expect(p).not.toBeNull();
    return p!;
};

const highMorale = Math.max(90, getMoraleResistFloor('RS') + 10);

/** Smallest attacker size whose power ratio, against a high-morale defender at `defLoc`, is in the costly_victory band. */
const costlyBand = (defLoc: 'D' | 'C1'): number => {
    for (let personnel = 200; personnel <= 40000; personnel += 100) {
        if (classifyOutcome(predict(defLoc, highMorale, personnel).power_ratio) === 'costly_victory') return personnel;
    }
    throw new Error(`no costly_victory band found for a defender at ${defLoc}`);
};

describe('OFF-CELL-ABSORPTION: the forecast morale downgrade needs a defender standing on the target', () => {
    it('on-cell: a defender at its resist floor turns a forecast costly_victory into stalemate', () => {
        const p = predict('D', highMorale, costlyBand('D'));
        expect(classifyOutcome(p.power_ratio)).toBe('costly_victory');
        expect(p.predicted_outcome).toBe('stalemate');
    });

    it('off-cell: a task-group defender one hop away never downgrades a forecast costly_victory', () => {
        const p = predict('C1', highMorale, costlyBand('C1'));
        expect(classifyOutcome(p.power_ratio)).toBe('costly_victory');
        expect(p.predicted_outcome).toBe('costly_victory');
        // The task group still defends the empty cell with power: the off-cell brigade is a
        // contributing organized defender, not militia.
        expect(p.defender_has_brigade).toBe(true);
        expect(p.defender_power).toBeGreaterThan(0);
    });
});
