/**
 * ALLIANCE-PREWAR-FLOOR (engine audit 12, rulings §534 / §559; defect fix, default OFF).
 * ON: before the earliest war turn the meter is floored at 0.21 instead of 0.40; the pair stays
 * allied and no mobilization or war can start before that turn.
 */
import { afterEach, describe, expect, test } from 'vitest';
import {
    ALLIANCE_FLOOR_BEFORE_WAR,
    ALLIED_THRESHOLD,
    areRbihHrhbAllied,
    ensureRbihHrhbState,
    isRbihHrhbCombatBlocked,
    updateAllianceValue,
} from '../src/sim/early_war/alliance_update.js';
import {
    ALLIANCE_PREWAR_FLOOR_LOWERED,
    isAlliancePrewarFloorEnabled,
    setAlliancePrewarFloorOverride,
} from '../src/sim/early_war/alliance_prewar_floor.js';
import type { DisplacementState, GameState } from '../src/state/game_state.js';
import { CURRENT_SCHEMA_VERSION } from '../src/state/game_state.js';

function makeState(turn: number, alliance: number): GameState {
    const profile = { authority: 50, legitimacy: 50, control: 50, logistics: 50, exhaustion: 0 };
    return {
        schema_version: CURRENT_SCHEMA_VERSION,
        meta: { turn, seed: 'prewar-floor', phase: 'war', referendum_held: true, war_start_turn: 1 },
        factions: [
            { id: 'RBiH', profile, areasOfResponsibility: [], supply_sources: [], declared: false, declaration_turn: null },
            { id: 'RS', profile, areasOfResponsibility: [], supply_sources: [], declared: true, declaration_turn: 1 },
            {
                id: 'HRHB', profile, areasOfResponsibility: [], supply_sources: [], declared: true, declaration_turn: 2,
                patron_state: { material_support_level: 0.5, diplomatic_isolation: 0.2, constraint_severity: 0.3, patron_commitment: 0.5, last_updated: 5 },
            },
        ],
        military: { formations: {}, front_segments: {}, front_posture: {}, front_posture_regions: {}, front_pressure: {}, militia_pools: {} },
        political: { political_controllers: {}, municipalities: {}, settlements: {}, war_alliance_rbih_hrhb: alliance },
        displacement: {} as DisplacementState,
    } as unknown as GameState;
}

function step(turn: number, alliance: number): { state: GameState; value: number } {
    const state = makeState(turn, alliance);
    ensureRbihHrhbState(state);
    const report = updateAllianceValue(state);
    return { state, value: report.new_value };
}

afterEach(() => setAlliancePrewarFloorOverride(null));

describe('AWWV_ALLIANCE_PREWAR_FLOOR', () => {
    test('is ON by default (audit 12 flip); the lowered floor sits just above the allied line', () => {
        const saved = process.env.AWWV_ALLIANCE_PREWAR_FLOOR;
        delete process.env.AWWV_ALLIANCE_PREWAR_FLOOR;
        try {
            expect(isAlliancePrewarFloorEnabled()).toBe(true);
            process.env.AWWV_ALLIANCE_PREWAR_FLOOR = '0';
            expect(isAlliancePrewarFloorEnabled()).toBe(false);
        } finally {
            if (saved !== undefined) process.env.AWWV_ALLIANCE_PREWAR_FLOOR = saved;
            else delete process.env.AWWV_ALLIANCE_PREWAR_FLOOR;
        }
        expect(ALLIANCE_PREWAR_FLOOR_LOWERED).toBe(0.21);
        expect(ALLIANCE_PREWAR_FLOOR_LOWERED).toBeGreaterThan(ALLIED_THRESHOLD);
        expect(ALLIANCE_PREWAR_FLOOR_LOWERED).toBeLessThan(ALLIANCE_FLOOR_BEFORE_WAR);
    });

    test('OFF: before t40 the meter is lifted to 0.40 (legacy clamp)', () => {
        setAlliancePrewarFloorOverride(false);
        expect(step(30, 0.25).value).toBe(ALLIANCE_FLOOR_BEFORE_WAR);
    });

    test('ON: before t40 the weekly pressure keeps moving the meter below 0.40', () => {
        setAlliancePrewarFloorOverride(true);
        const v = step(30, 0.30).value;
        expect(v).toBeLessThan(0.30);
        expect(v).toBeGreaterThanOrEqual(ALLIANCE_PREWAR_FLOOR_LOWERED);
    });

    test('ON: the meter stops at 0.21; still allied, no mobilization, combat blocked', () => {
        setAlliancePrewarFloorOverride(true);
        const { state, value } = step(30, 0.212);
        expect(value).toBe(ALLIANCE_PREWAR_FLOOR_LOWERED);
        expect(areRbihHrhbAllied(state)).toBe(true);
        expect(state.political.rbih_hrhb_state!.mobilization_started_turn).toBe(null);
        expect(state.political.rbih_hrhb_state!.war_started_turn).toBe(null);
        expect(isRbihHrhbCombatBlocked(state, 'RBiH', 'HRHB')).toBe(true);
    });

    test('ON and OFF agree from the earliest war turn on (no floor)', () => {
        setAlliancePrewarFloorOverride(false);
        const off = step(40, 0.21).value;
        setAlliancePrewarFloorOverride(true);
        const on = step(40, 0.21).value;
        expect(on).toBe(off);
        expect(on).toBeLessThan(ALLIANCE_PREWAR_FLOOR_LOWERED);
    });
});
