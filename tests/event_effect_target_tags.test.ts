import { describe, expect, it } from 'vitest';
import { applyEventEffects } from '../src/sim/events/apply_effects.js';
import type { GameState } from '../src/state/game_state.js';

// Rulings §415 (B′): optional `target_tags` on morale_change and cohesion_change. The delta lands
// only on that faction's active formations whose `tags` include ALL the listed tags. Absent or
// empty: the legacy faction-wide (or affected_corps) path, unchanged. No match: nothing changes,
// nothing throws.

function stateWithFormations(): GameState {
    const mk = (id: string, faction: string, corps: string, tags: string[] | undefined, status = 'active') => ({
        id, faction, name: id, status, kind: 'brigade',
        corps_id: corps, morale: 50, cohesion: 60, personnel: 1500,
        ...(tags ? { tags } : {}),
    });
    return {
        military: {
            formations: {
                rs_romanija: mk('rs_romanija', 'RS', 'vrs_drina', ['kind:brigade', 'mun:sokolac', 'oob:rs_2nd_romanija_brigade']),
                rs_podrinje: mk('rs_podrinje', 'RS', 'vrs_drina', ['kind:brigade', 'mun:rogatica']),
                rs_untagged: mk('rs_untagged', 'RS', 'vrs_sarajevo_romanija', undefined),
                rs_inactive: mk('rs_inactive', 'RS', 'vrs_drina', ['oob:rs_2nd_romanija_brigade'], 'inactive'),
                rbih_285: mk('rbih_285', 'RBiH', 'arbih_2nd_corps', ['corps:arbih_2nd_corps', 'enclave', 'mun:rogatica']),
                rbih_other_enclave: mk('rbih_other_enclave', 'RBiH', 'arbih_2nd_corps', ['enclave', 'mun:srebrenica']),
                rbih_rogatica: mk('rbih_rogatica', 'RBiH', 'arbih_1st_corps', ['mun:rogatica']),
            },
        },
    } as unknown as GameState;
}

const f = (state: GameState) => state.military.formations as any;

describe('event effect target_tags (rulings §415)', () => {
    it('morale_change with target_tags hits only the formation carrying the tag', () => {
        const state = stateWithFormations();
        applyEventEffects(state, [
            { kind: 'morale_change', faction: 'RS', delta: -6, target_tags: ['oob:rs_2nd_romanija_brigade'] },
        ]);
        expect(f(state).rs_romanija.morale).toBe(44);
        expect(f(state).rs_podrinje.morale).toBe(50);
        expect(f(state).rs_untagged.morale).toBe(50);
        expect(f(state).rs_inactive.morale).toBe(50); // inactive formations are never touched
        expect(f(state).rbih_285.morale).toBe(50); // other faction untouched
    });

    it('requires ALL listed tags (enclave AND mun:rogatica matches only the 285th)', () => {
        const state = stateWithFormations();
        applyEventEffects(state, [
            { kind: 'morale_change', faction: 'RBiH', delta: 5, target_tags: ['enclave', 'mun:rogatica'] },
        ]);
        expect(f(state).rbih_285.morale).toBe(55);
        expect(f(state).rbih_other_enclave.morale).toBe(50);
        expect(f(state).rbih_rogatica.morale).toBe(50);
    });

    it('cohesion_change with target_tags hits only the tagged formation', () => {
        const state = stateWithFormations();
        applyEventEffects(state, [
            { kind: 'cohesion_change', faction: 'RS', delta: -4, target_tags: ['oob:rs_2nd_romanija_brigade'] },
        ]);
        expect(f(state).rs_romanija.cohesion).toBe(56);
        expect(f(state).rs_podrinje.cohesion).toBe(60);
        expect(f(state).rs_untagged.cohesion).toBe(60);
    });

    it('no matching formation: nothing changes and nothing throws', () => {
        const state = stateWithFormations();
        const before = JSON.stringify(state);
        expect(() => applyEventEffects(state, [
            { kind: 'morale_change', faction: 'RS', delta: -6, target_tags: ['oob:no_such_brigade'] },
            { kind: 'cohesion_change', faction: 'RS', delta: -6, target_tags: ['oob:no_such_brigade'] },
        ])).not.toThrow();
        expect(JSON.stringify(state)).toBe(before);
    });

    it('absent or empty target_tags is the legacy faction-wide path, byte-identical', () => {
        const legacy = stateWithFormations();
        applyEventEffects(legacy, [
            { kind: 'morale_change', faction: 'RS', delta: -6 },
            { kind: 'cohesion_change', faction: 'RS', delta: -3 },
        ]);
        const empty = stateWithFormations();
        applyEventEffects(empty, [
            { kind: 'morale_change', faction: 'RS', delta: -6, target_tags: [] },
            { kind: 'cohesion_change', faction: 'RS', delta: -3, target_tags: [] },
        ]);
        expect(JSON.stringify(empty)).toBe(JSON.stringify(legacy));
        expect(f(legacy).rs_untagged.morale).toBe(44);
        expect(f(legacy).rs_romanija.cohesion).toBe(57);
    });

    it('composes with affected_corps: both scopes must hold', () => {
        const state = stateWithFormations();
        applyEventEffects(state, [
            { kind: 'morale_change', faction: 'RBiH', delta: 5, affected_corps: ['arbih_1st_corps'], target_tags: ['mun:rogatica'] },
        ]);
        expect(f(state).rbih_rogatica.morale).toBe(55);
        expect(f(state).rbih_285.morale).toBe(50); // tag matches, corps does not
    });
});
