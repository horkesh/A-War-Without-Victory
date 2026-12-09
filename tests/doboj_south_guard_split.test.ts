/**
 * §477 / §482 Doboj guard split (§205.4 flag, default ON since §489): `mapOsidsToCorps` reads the
 * Doboj-south cells as a 3rd Corps guard key when ON; OFF keeps the pre-war Doboj guard.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mapOsidsToCorps } from '../src/sim/combat/sector_territory.js';
import {
    DOBOJ_SOUTH_GUARD_KEY,
    DOBOJ_SOUTH_OSIDS,
    guardMunicipalityKey,
    isDobojSouthGuardSplitEnabled,
    setDobojSouthGuardSplitOverride,
} from '../src/sim/combat/doboj_south_guard_split.js';
import type { Osid } from '../src/sim/combat/osid_adjacency.js';
import type { FormationId, FormationState, GameState } from '../src/state/game_state.js';
import { makeAdjacency as makeAdjacencyShared } from './_helpers/adjacency.js';

const makeAdjacency = (connections: [string, string][]): Map<Osid, Osid[]> =>
    makeAdjacencyShared(connections) as unknown as Map<Osid, Osid[]>;

const LEPENICA = 'op:tesanj:lepenica' as Osid;
const MATUZICI = 'op:doboj:matuzici_2' as Osid;
const KLOKOTNICA = 'op:doboj:klokotnica_2' as Osid;
const BRIJESNICA = 'op:doboj:brijesnica_velika' as Osid;

function fixture() {
    const adjacency = makeAdjacency([
        [LEPENICA, MATUZICI],
        [MATUZICI, KLOKOTNICA],
        [KLOKOTNICA, BRIJESNICA],
    ]);
    const state = {
        political: {
            political_controllers: {
                [LEPENICA]: 'RBiH', [MATUZICI]: 'RBiH', [KLOKOTNICA]: 'RBiH', [BRIJESNICA]: 'RBiH',
            },
        },
        military: { formations: {} },
    } as unknown as GameState;
    const brigade = (corps: string, home: Osid, loc: Osid) => ({
        kind: 'brigade', faction: 'RBiH', status: 'active', corps_id: corps, home_osid: home, location_osid: loc,
    } as unknown as FormationState);
    const formations: Record<FormationId, FormationState> = {
        arbih_373rd_slavna_mountain: brigade('arbih_3rd_corps', LEPENICA, LEPENICA),
        arbih_224th_mountain: brigade('arbih_2nd_corps', BRIJESNICA, BRIJESNICA),
        // The 2nd Corps's 1st Olovo standing on Matuzići (§476): a location seed.
        arbih_1st_olovo: brigade('arbih_2nd_corps', 'op:olovo:kamensko_2' as Osid, MATUZICI),
    };
    return { state, adjacency, formations };
}

function run() {
    const { state, adjacency, formations } = fixture();
    return mapOsidsToCorps(
        state, 'RBiH', ['arbih_2nd_corps', 'arbih_3rd_corps'] as FormationId[], adjacency,
        formations as never, null,
    );
}

afterEach(() => setDobojSouthGuardSplitOverride(null));

describe('Doboj guard split flag (§477/§482)', () => {
    it('is ON by default (§489); 0/false/off/no turn it off', () => {
        const saved = process.env.AWWV_DOBOJ_SOUTH_GUARD_SPLIT;
        try {
            delete process.env.AWWV_DOBOJ_SOUTH_GUARD_SPLIT;
            expect(isDobojSouthGuardSplitEnabled()).toBe(true);
            for (const v of ['1', 'true', 'on', '']) {
                process.env.AWWV_DOBOJ_SOUTH_GUARD_SPLIT = v;
                expect(isDobojSouthGuardSplitEnabled()).toBe(true);
            }
            for (const v of ['0', 'false', 'OFF', ' no ']) {
                process.env.AWWV_DOBOJ_SOUTH_GUARD_SPLIT = v;
                expect(isDobojSouthGuardSplitEnabled()).toBe(false);
            }
        } finally {
            if (saved !== undefined) process.env.AWWV_DOBOJ_SOUTH_GUARD_SPLIT = saved;
            else delete process.env.AWWV_DOBOJ_SOUTH_GUARD_SPLIT;
        }
    });

    it('OFF: pre-war Doboj is 2nd Corps ground for the guard; Matuzići goes to the 2nd Corps', () => {
        setDobojSouthGuardSplitOverride(false);
        const result = run();
        expect(result.get(MATUZICI)).toBe('arbih_2nd_corps');
        expect(result.get(KLOKOTNICA)).toBe('arbih_2nd_corps');
        expect(result.get(LEPENICA)).toBe('arbih_3rd_corps');
    });

    it('ON: Doboj south goes to the 3rd Corps; Doboj east stays with the 2nd Corps', () => {
        setDobojSouthGuardSplitOverride(true);
        const result = run();
        expect(result.get(MATUZICI)).toBe('arbih_3rd_corps');
        expect(result.get(KLOKOTNICA)).toBe('arbih_2nd_corps');
        expect(result.get(BRIJESNICA)).toBe('arbih_2nd_corps');
        expect(result.get(LEPENICA)).toBe('arbih_3rd_corps');
    });

    it('guard key: only RBiH Doboj-south cells, only when ON', () => {
        for (const osid of DOBOJ_SOUTH_OSIDS) {
            expect(guardMunicipalityKey(osid, 'doboj', 'RBiH', true)).toBe(DOBOJ_SOUTH_GUARD_KEY);
            expect(guardMunicipalityKey(osid, 'doboj', 'RBiH', false)).toBe('doboj');
            expect(guardMunicipalityKey(osid, 'doboj', 'RS', true)).toBe('doboj');
        }
        expect(guardMunicipalityKey(KLOKOTNICA, 'doboj', 'RBiH', true)).toBe('doboj');
        expect([...DOBOJ_SOUTH_OSIDS].sort()).toEqual(['op:doboj:makljenovac', 'op:doboj:matuzici_2']);
    });
});
