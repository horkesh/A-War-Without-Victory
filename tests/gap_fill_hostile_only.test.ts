import { afterEach, describe, expect, it } from 'vitest';

import type { OperationalToCanonicalReverseMap } from '../src/data/operational_data.js';
import type { FactionId, GameState } from '../src/state/game_state.js';
import { findAdjacentFrontGap } from '../src/sim/combat/bot_brigade_movement_ai.js';
import type { FactionGraphAnalysis, OsidAnalysis } from '../src/sim/combat/osid_graph_analysis.js';
import {
    isGapFillHostileOnlyEnabled,
    setGapFillHostileOnlyOverride,
} from '../src/sim/combat/gap_fill_hostile_only.js';

// GAP-FILL-HOSTILE-ONLY (§526): a gap must face at least one hostile neighbour by the live alliance.
// Shape: the brigade stands on L; G is the own-faction candidate gap (neighbours L, F own; X, Y non-own).
const REVERSE: OperationalToCanonicalReverseMap = new Map();

function makeState(
    faction: FactionId,
    nonOwn: Record<string, FactionId>,
    alliance: number | undefined,
): GameState {
    const own = { L: faction, G: faction, F: faction };
    return {
        meta: { turn: 120, phase: 'war', schema_version: 1, scenario_id: 'test' } as any,
        military: {
            formations: {
                b1: { id: 'b1', faction, kind: 'brigade', status: 'active', location_osid: 'L' },
            },
        } as any,
        political: {
            political_controllers: { ...own, ...nonOwn },
            war_alliance_rbih_hrhb: alliance,
        } as any,
    } as GameState;
}

function makeGraph(faction: FactionId, nonOwnCells: string[]): FactionGraphAnalysis {
    const g: OsidAnalysis = {
        osid: 'G',
        controller: faction,
        enemy_neighbors: nonOwnCells,
        friendly_neighbors: ['F', 'L'],
        brigade_id: null,
        brigade_power: 0,
        enemy_threat: 0,
        classification: 'undefended',
        civilian_weight: 0,
        is_chokepoint: false,
        advance_enemy_adjacency: nonOwnCells.length,
    };
    return { faction, osid_analysis: new Map([['G', g]]) } as unknown as FactionGraphAnalysis;
}

function gap(faction: FactionId, nonOwn: Record<string, FactionId>, alliance: number | undefined) {
    const cells = Object.keys(nonOwn).sort();
    const adjacency = new Map<string, string[]>([
        ['L', ['G']],
        ['G', ['F', 'L', ...cells]],
    ]);
    return findAdjacentFrontGap(
        makeState(faction, nonOwn, alliance),
        'L',
        faction,
        adjacency,
        REVERSE,
        makeGraph(faction, cells),
    );
}

describe('GAP-FILL-HOSTILE-ONLY', () => {
    afterEach(() => setGapFillHostileOnlyOverride(null));

    it('OFF: the Knez Domagoj shape (HRHB gap facing only allied RBiH) is still filled (pre-fix)', () => {
        setGapFillHostileOnlyOverride(false);
        expect(gap('HRHB', { X: 'RBiH' }, 1)).toBe('G');
    });

    it('ON, allied: an HRHB gap facing only RBiH is refused', () => {
        setGapFillHostileOnlyOverride(true);
        expect(gap('HRHB', { X: 'RBiH' }, 1)).toBeNull();
        // absent alliance value = allied
        expect(gap('HRHB', { X: 'RBiH' }, undefined)).toBeNull();
    });

    it('ON, allied: an RBiH gap facing only HRHB is refused (symmetric)', () => {
        setGapFillHostileOnlyOverride(true);
        expect(gap('RBiH', { X: 'HRHB' }, 1)).toBeNull();
    });

    it('ON, at war (live alliance at or below 0.20): an RBiH-only gap is accepted for HRHB', () => {
        setGapFillHostileOnlyOverride(true);
        expect(gap('HRHB', { X: 'RBiH' }, 0.2)).toBe('G');
        expect(gap('HRHB', { X: 'RBiH' }, 0)).toBe('G');
        expect(gap('HRHB', { X: 'RBiH' }, -0.6)).toBe('G');
        expect(gap('RBiH', { X: 'HRHB' }, -0.6)).toBe('G');
    });

    it('ON: the same cell flips with the live alliance value (no cached alliance)', () => {
        setGapFillHostileOnlyOverride(true);
        expect(gap('HRHB', { X: 'RBiH' }, 0.21)).toBeNull();
        expect(gap('HRHB', { X: 'RBiH' }, 0.19)).toBe('G');
    });

    it('ON: a gap facing hostile RS is unchanged', () => {
        setGapFillHostileOnlyOverride(true);
        expect(gap('HRHB', { X: 'RS' }, 1)).toBe('G');
        expect(gap('RBiH', { X: 'RS' }, 1)).toBe('G');
        expect(gap('RS', { X: 'RBiH' }, 1)).toBe('G');
    });

    it('ON, allied: a gap facing the ally and RS is accepted (one hostile neighbour is enough)', () => {
        setGapFillHostileOnlyOverride(true);
        expect(gap('HRHB', { X: 'RBiH', Y: 'RS' }, 1)).toBe('G');
    });

    it('default (env unset) is ON (§526); explicit off values turn it OFF; any other value is ON', () => {
        setGapFillHostileOnlyOverride(null);
        const prev = process.env.AWWV_GAP_FILL_HOSTILE_ONLY;
        try {
            delete process.env.AWWV_GAP_FILL_HOSTILE_ONLY;
            expect(isGapFillHostileOnlyEnabled()).toBe(true);
            for (const off of ['0', 'false', 'off', 'no', ' OFF ']) {
                process.env.AWWV_GAP_FILL_HOSTILE_ONLY = off;
                expect(isGapFillHostileOnlyEnabled()).toBe(false);
            }
            for (const on of ['1', 'true', 'on', 'yes', '', 'banana']) {
                process.env.AWWV_GAP_FILL_HOSTILE_ONLY = on;
                expect(isGapFillHostileOnlyEnabled()).toBe(true);
            }
        } finally {
            if (prev === undefined) delete process.env.AWWV_GAP_FILL_HOSTILE_ONLY;
            else process.env.AWWV_GAP_FILL_HOSTILE_ONLY = prev;
        }
    });
});
