/**
 * HVO-1993-INITIATIVE D1 (rulings §122-§123): E3's at-war defensive rule yields to a live
 * full army HQ offensive override naming the corps THIS turn. The override forces no stance:
 * the stance stays where the layers above E3 put it. The Herzegovina cap (D4) stays.
 *
 * Deterministic: no randomness, no timestamps.
 */

import { describe, it, expect } from 'vitest';
import { generateCorpsStanceOrders } from '../src/sim/combat/bot_corps_stance.js';
import { corpsHasLiveHqOffensiveOverride } from '../src/sim/combat/army_hq_overrides.js';
import type { ArmyHQOverride, CorpsCommandState, FactionId, FormationState, GameState } from '../src/state/game_state.js';
import { CURRENT_SCHEMA_VERSION } from '../src/state/game_state.js';

const TURN = 50;
const CB = 'hvo_central_bosnia';

function brigade(id: string, corpsId: string, faction: FactionId): FormationState {
    return {
        id, faction, kind: 'brigade', status: 'active', corps: corpsId, corps_id: corpsId,
        personnel: 2000, max_personnel: 3000, cohesion: 60, morale: 60, fatigue: 0, entrenchment: 0,
        equipment: { tanks: 0, artillery: 0, apcs: 0, aa: 0 },
        location_osid: 'op:vitez:vitez_1', home_osid: 'op:vitez:vitez_1',
    } as unknown as FormationState;
}

function command(): CorpsCommandState {
    return {
        command_span: 5, subordinate_count: 1, og_slots: 1, active_ogs: [], active_operations: [],
        corps_exhaustion: 0, stance: 'balanced',
    } as unknown as CorpsCommandState;
}

function override(partial: Partial<ArmyHQOverride> = {}): ArmyHQOverride {
    return {
        corps_id: CB,
        operation_name: 'HQ: Lasva Valley Offensive',
        min_brigades: 3,
        target_osids: ['op:travnik:x'],
        reason: 'Army HQ directive: Lasva Valley Offensive (weight 85)',
        issued_turn: TURN,
        type: 'offensive',
        ...partial,
    };
}

/** HRHB at open war with RBiH (alliance at or below HOSTILE_THRESHOLD), war started at t42. */
function atWarState(corpsId: string, homeMun: string, overrides?: ArmyHQOverride[]): GameState {
    return {
        schema_version: CURRENT_SCHEMA_VERSION,
        meta: { turn: TURN, seed: 'hvo-1993-d1', phase: 'war', referendum_held: true, war_start_turn: 1 },
        factions: [],
        political: {
            war_alliance_rbih_hrhb: -0.5,
            rbih_hrhb_state: {
                war_started_turn: 42, mobilization_started_turn: 38, ceasefire_active: false,
                ceasefire_since_turn: null, washington_signed: false, washington_turn: null,
                stalemate_turns: 0, bilateral_flips_this_turn: 0, total_bilateral_flips: 0,
                allied_mixed_municipalities: [],
            },
            political_controllers: {},
        },
        military: {
            formations: {
                [corpsId]: { id: corpsId, faction: 'HRHB', kind: 'corps', status: 'active', corps: null, tags: [`mun:${homeMun}`] },
                [`${corpsId}_b1`]: brigade(`${corpsId}_b1`, corpsId, 'HRHB'),
            },
            corps_command: { [corpsId]: command() },
            corps_front_sectors: {},
            army_hq_overrides: overrides,
            front_segments: {}, front_posture: {}, front_posture_regions: {}, front_pressure: {}, militia_pools: {},
        },
    } as unknown as GameState;
}

function stanceAfter(state: GameState, corpsId: string): string {
    generateCorpsStanceOrders(state, 'HRHB', [], new Map());
    return state.military.corps_command![corpsId].stance as string;
}

describe('HVO-1993-INITIATIVE D1: the at-war defensive rule yields to a live HQ offensive override', () => {
    it('without an override, a non-Herzegovina HVO corps at war is held defensive (unchanged)', () => {
        expect(stanceAfter(atWarState(CB, 'vitez'), CB)).toBe('defensive');
    });

    it('a live HQ offensive override naming the corps this turn lifts the forced defensive', () => {
        const lifted = stanceAfter(atWarState(CB, 'vitez', [override()]), CB);
        expect(lifted).not.toBe('defensive');
        // The override never forces offensive: an offensive stance needs an operation (P2.4), and
        // this corps has none.
        expect(lifted).not.toBe('offensive');
    });

    it('a probe override does not lift it', () => {
        const probe = override({ type: 'probe', operation_name: 'Probe: Lasva Valley Offensive' });
        expect(stanceAfter(atWarState(CB, 'vitez', [probe]), CB)).toBe('defensive');
    });

    it('an override issued on an earlier turn does not lift it', () => {
        expect(stanceAfter(atWarState(CB, 'vitez', [override({ issued_turn: TURN - 1 })]), CB)).toBe('defensive');
    });

    it('an override naming another corps does not lift it', () => {
        expect(stanceAfter(atWarState(CB, 'vitez', [override({ corps_id: 'hvo_other' })]), CB)).toBe('defensive');
    });

    it('a synchronized campaign-plan offensive (no HQ prefix) does not lift it', () => {
        const sync = override({ operation_name: 'Lasva Pincer', reason: 'Synchronized operation: Lasva Pincer (primary)' });
        expect(stanceAfter(atWarState(CB, 'vitez', [sync]), CB)).toBe('defensive');
    });

    it('D4: a Herzegovina corps stays capped defensive even with a live HQ offensive override', () => {
        const id = 'hvo_southeast_herzegovina';
        expect(stanceAfter(atWarState(id, 'mostar', [override({ corps_id: id })]), id)).toBe('defensive');
    });
});

describe('corpsHasLiveHqOffensiveOverride is faction-blind', () => {
    it('reads only the corps id, the type, the issue turn and the HQ prefix', () => {
        const state = atWarState(CB, 'vitez', [override({ corps_id: 'arbih_3rd_corps' })]);
        expect(corpsHasLiveHqOffensiveOverride(state, 'arbih_3rd_corps', TURN)).toBe(true);
        expect(corpsHasLiveHqOffensiveOverride(state, CB, TURN)).toBe(false);
        expect(corpsHasLiveHqOffensiveOverride(state, 'arbih_3rd_corps', TURN + 1)).toBe(false);
        expect(corpsHasLiveHqOffensiveOverride(atWarState(CB, 'vitez'), CB, TURN)).toBe(false);
    });
});
