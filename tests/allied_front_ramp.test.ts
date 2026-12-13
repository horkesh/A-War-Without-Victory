import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { OperationalToCanonicalReverseMap } from '../src/data/operational_data.js';
import type { FactionId, GameState } from '../src/state/game_state.js';
import {
    ALLIED_FRONT_RESERVE_WATCH,
    alliedFrontWeight,
    getWatchedAllyBorderOsids,
    getAlliedFrontRampHalf,
    isAlliedFrontRampActive,
    isAlliedFrontRampEnabled,
    setAlliedFrontRampHalfOverride,
    setAlliedFrontRampOverride,
} from '../src/sim/combat/allied_front_ramp.js';
import {
    analysisFacesEnemy,
    getAdjacentEnemyOsids,
    isMovementDestinationRisky,
} from '../src/sim/combat/bot_brigade_context.js';
import {
    computeHopsToFront,
    findAdjacentFrontGap,
    findFrontDestinationForColumnMarch,
    findNearestFrontOsid,
} from '../src/sim/combat/bot_brigade_movement_ai.js';
import { setGapFillHostileOnlyOverride } from '../src/sim/combat/gap_fill_hostile_only.js';
import type { FactionGraphAnalysis, OsidAnalysis } from '../src/sim/combat/osid_graph_analysis.js';

// ALLIED-FRONT-RAMP (engine audit 7, owner design §530, historian anchors §531).
// Tip meter (h saves): 0.75 t1-3, 0.58 t4, 0.47 t5, 0.40 t11-39 (pre-war floor), 0.377 t40,
// at war t41-67 (-1 from t54), 0.15 t68-90 (not allied), Washington t91 (0.8, then 1.0).
const REVERSE: OperationalToCanonicalReverseMap = new Map();
const ALLIED_HIGH = 0.75; // t1-3: weight 0
const ALLIED_FLOOR = 0.4; // t11-39: posts
const ALLIED_FALLING = 0.3; // between the floor and the war threshold
const AT_WAR = -1; // t54-67
const STRAINED = 0.15; // t68-90: not allied

function makeState(
    controllers: Record<string, FactionId>,
    alliance: number | undefined,
    turn = 20,
    washington: { signed: boolean; turn: number | null } | null = null,
): GameState {
    const political: any = { political_controllers: controllers, war_alliance_rbih_hrhb: alliance };
    if (washington) political.rbih_hrhb_state = { washington_signed: washington.signed, washington_turn: washington.turn };
    return {
        meta: { turn, phase: 'war', schema_version: 1, scenario_id: 'test' } as any,
        military: { formations: {} } as any,
        political,
    } as GameState;
}

function cell(
    osid: string,
    controller: FactionId,
    enemy: string[],
    friendly: string[],
    classification = 'undefended',
    extra: Partial<OsidAnalysis> = {},
): OsidAnalysis {
    return {
        osid,
        controller,
        enemy_neighbors: enemy,
        friendly_neighbors: friendly,
        brigade_id: null,
        brigade_power: 0,
        enemy_threat: 0,
        classification,
        civilian_weight: 0,
        is_chokepoint: false,
        advance_enemy_adjacency: enemy.length,
        ...extra,
    } as OsidAnalysis;
}

function graph(faction: FactionId, cells: OsidAnalysis[]): FactionGraphAnalysis {
    return { faction, osid_analysis: new Map(cells.map((c) => [c.osid, c])) } as unknown as FactionGraphAnalysis;
}

// The reader tests below cover both halves of the ramp, so they pin half = 'both'
// (the env default is 'post' since the §543 flip); the split tests set their own half.
beforeEach(() => {
    setAlliedFrontRampHalfOverride('both');
});

afterEach(() => {
    setAlliedFrontRampOverride(null);
    setAlliedFrontRampHalfOverride(null);
    setGapFillHostileOnlyOverride(null);
});

describe('§165 split: AWWV_ALLIED_FRONT_RAMP_HALF (engine audit 8, §538)', () => {
    const before = makeState({}, ALLIED_FLOOR, 20);
    const after = makeState({}, 1, 120, { signed: true, turn: 91 });

    it('half defaults to post (§543); env pre/both/post parse', () => {
        const old = process.env.AWWV_ALLIED_FRONT_RAMP_HALF;
        setAlliedFrontRampHalfOverride(null);
        try {
            delete process.env.AWWV_ALLIED_FRONT_RAMP_HALF;
            expect(getAlliedFrontRampHalf()).toBe('post');
            process.env.AWWV_ALLIED_FRONT_RAMP_HALF = ' PRE ';
            expect(getAlliedFrontRampHalf()).toBe('pre');
            process.env.AWWV_ALLIED_FRONT_RAMP_HALF = 'both';
            expect(getAlliedFrontRampHalf()).toBe('both');
            process.env.AWWV_ALLIED_FRONT_RAMP_HALF = 'x';
            expect(getAlliedFrontRampHalf()).toBe('post');
        } finally {
            if (old === undefined) delete process.env.AWWV_ALLIED_FRONT_RAMP_HALF;
            else process.env.AWWV_ALLIED_FRONT_RAMP_HALF = old;
        }
    });

    it('flag OFF: inactive whatever the half', () => {
        setAlliedFrontRampOverride(false);
        for (const h of ['both', 'pre', 'post'] as const) {
            setAlliedFrontRampHalfOverride(h);
            expect(isAlliedFrontRampActive(before)).toBe(false);
            expect(isAlliedFrontRampActive(after)).toBe(false);
        }
    });

    it('flag ON: both = always; pre = before Washington only; post = after Washington only', () => {
        setAlliedFrontRampOverride(true);
        setAlliedFrontRampHalfOverride('both');
        expect([isAlliedFrontRampActive(before), isAlliedFrontRampActive(after)]).toEqual([true, true]);
        setAlliedFrontRampHalfOverride('pre');
        expect([isAlliedFrontRampActive(before), isAlliedFrontRampActive(after)]).toEqual([true, false]);
        setAlliedFrontRampHalfOverride('post');
        expect([isAlliedFrontRampActive(before), isAlliedFrontRampActive(after)]).toEqual([false, true]);
    });

    it('post half, before Washington: the gate lists the ally as OFF does', () => {
        const controllers: Record<string, FactionId> = { P: 'RBiH', H: 'HRHB' };
        const g = graph('RBiH', [cell('P', 'RBiH', ['H'], [])]);
        const adj = new Map([['P', ['H']], ['H', ['P']]]);
        setAlliedFrontRampOverride(true);
        setAlliedFrontRampHalfOverride('post');
        const st = makeState(controllers, ALLIED_HIGH, 5);
        expect(getAdjacentEnemyOsids('P', 'RBiH', adj, st, REVERSE, g)).toEqual(['H']);
        setAlliedFrontRampHalfOverride('both');
        expect(getAdjacentEnemyOsids('P', 'RBiH', adj, st, REVERSE, g)).toEqual([]);
    });
});

describe('alliedFrontWeight', () => {
    const w = (a: number | undefined, turn = 20, wa: { signed: boolean; turn: number | null } | null = null) =>
        alliedFrontWeight(makeState({}, a, turn, wa));

    it('at war or not allied (meter <= 0.20): 1, a full enemy front', () => {
        for (const a of [AT_WAR, STRAINED, 0.2, 0]) expect(w(a)).toBe(1);
    });

    it('allied, high meter: about 0 (May 1992)', () => {
        expect(w(ALLIED_HIGH)).toBe(0);
        expect(w(0.9)).toBe(0);
        expect(w(undefined)).toBe(0); // absent meter = allied at the start value
        expect(w(0.58)).toBeCloseTo(0.0295, 3);
    });

    it('allied, at the pre-war floor: posts (~0.26); falling meter rises toward 1', () => {
        expect(w(ALLIED_FLOOR)).toBeCloseTo(0.2577, 3);
        expect(w(ALLIED_FALLING)).toBeCloseTo(0.5477, 3);
        const series = [0.75, 0.58, 0.47, 0.4, 0.377, 0.3, 0.25, 0.21].map((a) => w(a));
        for (let i = 1; i < series.length; i++) expect(series[i]!).toBeGreaterThan(series[i - 1]!);
        expect(series[series.length - 1]!).toBeLessThan(1);
    });

    it('after Washington: from 1 to the reserve watch over 4 turns, whatever the meter', () => {
        const wa = { signed: true, turn: 91 };
        expect(w(0.8, 91, wa)).toBe(1);
        expect(w(0.8, 92, wa)).toBeCloseTo(0.775, 6);
        expect(w(0.8, 93, wa)).toBeCloseTo(0.55, 6);
        expect(w(1, 95, wa)).toBeCloseTo(ALLIED_FRONT_RESERVE_WATCH, 9);
        expect(w(1, 150, wa)).toBeCloseTo(ALLIED_FRONT_RESERVE_WATCH, 9);
        expect(w(1, 150, { signed: true, turn: null })).toBe(ALLIED_FRONT_RESERVE_WATCH);
        expect(w(0.4, 20, { signed: false, turn: null })).toBeCloseTo(0.2577, 3);
    });
});

describe('risk (isMovementDestinationRisky): allied neighbours weigh w as threat, 1 - w as escape', () => {
    // D is an HRHB front cell: one RS neighbour, two RBiH neighbours, one own neighbour.
    const controllers: Record<string, FactionId> = { D: 'HRHB', O: 'HRHB', R: 'RS', A1: 'RBiH', A2: 'RBiH' };
    const g = graph('HRHB', [cell('D', 'HRHB', ['A1', 'A2', 'R'], ['O'])]);
    const risky = (a: number) => {
        const state = makeState(controllers, a);
        return isMovementDestinationRisky('D', g, { state, reverseMap: REVERSE });
    };

    it('OFF: allied neighbours count as enemies, so D is refused as a salient', () => {
        setAlliedFrontRampOverride(false);
        expect(risky(ALLIED_HIGH)).toBe(true);
    });

    it('ON, at war: as OFF (weight 1)', () => {
        setAlliedFrontRampOverride(true);
        expect(risky(AT_WAR)).toBe(true);
        expect(risky(STRAINED)).toBe(true);
    });

    it('ON, allied: D is no salient while 1 + 2w < 3', () => {
        setAlliedFrontRampOverride(true);
        expect(risky(ALLIED_HIGH)).toBe(false);
        expect(risky(ALLIED_FLOOR)).toBe(false);
        expect(risky(ALLIED_FALLING)).toBe(false);
    });

    it('ON: the cut-off rule ramps: two allied neighbours are escape routes while (1 - w) x 2 > 1', () => {
        setAlliedFrontRampOverride(true);
        const g2 = graph('RBiH', [cell('C', 'RBiH', ['H1', 'H2'], [])]);
        const st = (a: number, turn = 20, wa: { signed: boolean; turn: number | null } | null = null) =>
            makeState({ C: 'RBiH', H1: 'HRHB', H2: 'HRHB' }, a, turn, wa);
        const r = (s: GameState) => isMovementDestinationRisky('C', g2, { state: s, reverseMap: REVERSE });
        expect(r(st(ALLIED_HIGH))).toBe(false);
        expect(r(st(ALLIED_FLOOR))).toBe(false); // w 0.26: 1.48 escape routes
        expect(r(st(ALLIED_FALLING))).toBe(true); // w 0.55: 0.90 escape routes
        expect(r(st(AT_WAR))).toBe(true);
        expect(r(st(1, 92, { signed: true, turn: 91 }))).toBe(true); // lag: w 0.775
        expect(r(st(1, 95, { signed: true, turn: 91 }))).toBe(false); // reserve line: w 0.1
    });

    it('ON: RS is never affected (no ally)', () => {
        setAlliedFrontRampOverride(true);
        const g4 = graph('RS', [cell('S', 'RS', ['B1', 'B2', 'H1'], ['S2'])]);
        const state = makeState({ S: 'RS', S2: 'RS', B1: 'RBiH', B2: 'RBiH', H1: 'HRHB' }, ALLIED_HIGH);
        expect(isMovementDestinationRisky('S', g4, { state, reverseMap: REVERSE })).toBe(true);
    });
});

describe('watched ally-only border: round(w x N), chokepoints then civilian weight then id', () => {
    // Four HRHB ally-only border cells and one mixed cell (not a candidate).
    const controllers: Record<string, FactionId> = {
        P1: 'HRHB', P2: 'HRHB', P3: 'HRHB', P4: 'HRHB', M: 'HRHB', A: 'RBiH', R: 'RS',
    };
    const g = graph('HRHB', [
        cell('P1', 'HRHB', ['A'], ['P2'], 'undefended', { civilian_weight: 1 }),
        cell('P2', 'HRHB', ['A'], ['P1'], 'undefended', { civilian_weight: 5 }),
        cell('P3', 'HRHB', ['A'], ['P4'], 'undefended', { is_chokepoint: true }),
        cell('P4', 'HRHB', ['A'], ['P3'], 'undefended', { civilian_weight: 5 }),
        cell('M', 'HRHB', ['A', 'R'], ['P1'], 'threatened'),
    ]);
    const watched = (a: number, turn = 20, wa: { signed: boolean; turn: number | null } | null = null) =>
        [...getWatchedAllyBorderOsids(makeState(controllers, a, turn, wa), g, REVERSE)].sort();

    it('allied high: none; at the floor: 1 of 4 (the chokepoint); falling: 2; at war: all', () => {
        expect(watched(ALLIED_HIGH)).toEqual([]);
        expect(watched(ALLIED_FLOOR)).toEqual(['P3']);
        expect(watched(ALLIED_FALLING)).toEqual(['P2', 'P3']); // w 0.55 x 4 = 2.2 -> 2; P2 before P4 by id
        expect(watched(AT_WAR)).toEqual([]); // not allied: no ally-only cells, every RBiH cell is hostile
    });

    it('post-Washington lag: all four at signing, the top one at the reserve line', () => {
        expect(watched(1, 91, { signed: true, turn: 91 })).toEqual(['P1', 'P2', 'P3', 'P4']);
        expect(watched(1, 93, { signed: true, turn: 91 })).toEqual(['P2', 'P3']); // w 0.55
        expect(watched(1, 95, { signed: true, turn: 91 })).toEqual([]); // 0.1 x 4 = 0.4 -> 0
    });

    it('line holder vs reserve (analysisFacesEnemy): watched ally-only cells and mixed cells face an enemy', () => {
        setAlliedFrontRampOverride(true);
        const state = makeState(controllers, ALLIED_FLOOR);
        const faces = (o: string) => analysisFacesEnemy(g.osid_analysis.get(o), state, REVERSE, g);
        expect(['P1', 'P2', 'P3', 'P4', 'M'].map(faces)).toEqual([false, false, true, false, true]);
        setAlliedFrontRampOverride(false);
        expect(['P1', 'P2', 'P3', 'P4', 'M'].map(faces)).toEqual([true, true, true, true, true]);
    });
});

describe('front search: an unwatched ally-only border is searched through', () => {
    // Chain L - P - Q, all HRHB. P borders only RBiH (A); Q borders RS (R).
    const controllers: Record<string, FactionId> = { L: 'HRHB', P: 'HRHB', Q: 'HRHB', A: 'RBiH', R: 'RS', Q2: 'HRHB', Q3: 'HRHB' };
    const adjacency = new Map<string, string[]>([
        ['L', ['P']],
        ['P', ['A', 'L', 'Q']],
        ['Q', ['P', 'Q2', 'Q3', 'R']],
        ['Q2', ['Q']],
        ['Q3', ['Q']],
    ]);
    const g = graph('HRHB', [
        cell('L', 'HRHB', [], ['P'], 'interior'),
        cell('P', 'HRHB', ['A'], ['L', 'Q'], 'undefended'),
        cell('Q', 'HRHB', ['R'], ['P', 'Q2', 'Q3'], 'threatened'),
    ]);
    const run = (a: number, turn = 20, wa: { signed: boolean; turn: number | null } | null = null) => {
        const state = makeState(controllers, a, turn, wa);
        return {
            hops: computeHopsToFront('L', 'HRHB', adjacency, state, REVERSE, g),
            column: findFrontDestinationForColumnMarch(state, 'HRHB', 'L', adjacency, REVERSE, g),
            nearest: findNearestFrontOsid(state, 'HRHB', 'L', adjacency, REVERSE, g, ['undefended', 'threatened']),
        };
    };

    it('OFF: the ally-only border P is the front', () => {
        setAlliedFrontRampOverride(false);
        expect(run(ALLIED_HIGH)).toEqual({ hops: 1, column: 'P', nearest: 'P' });
    });

    it('ON, allied high (P unwatched, N = 1, w 0): the RS-facing Q is the front', () => {
        setAlliedFrontRampOverride(true);
        expect(run(ALLIED_HIGH)).toEqual({ hops: 2, column: 'Q', nearest: 'P' }); // nearest returns the first step
        expect(run(ALLIED_FLOOR).hops).toBe(2); // w 0.26 x 1 -> 0 watched
    });

    it('ON, allied falling (w 0.55 x 1 -> 1 watched) and at war: P is the front', () => {
        setAlliedFrontRampOverride(true);
        expect(run(ALLIED_FALLING)).toEqual({ hops: 1, column: 'P', nearest: 'P' });
        expect(run(AT_WAR)).toEqual({ hops: 1, column: 'P', nearest: 'P' });
        expect(run(STRAINED)).toEqual({ hops: 1, column: 'P', nearest: 'P' });
    });

    it('ON, post-Washington: P is the front at signing and a reserve line 4 turns later', () => {
        setAlliedFrontRampOverride(true);
        expect(run(1, 91, { signed: true, turn: 91 }).hops).toBe(1);
        expect(run(1, 95, { signed: true, turn: 91 }).hops).toBe(2);
    });
});

describe('gate (getAdjacentEnemyOsids)', () => {
    const adjacency = new Map<string, string[]>([['X', ['Y', 'Z']], ['V', ['Y']]]);
    const controllers: Record<string, FactionId> = { X: 'HRHB', V: 'HRHB', Y: 'RBiH', Z: 'RS' };
    const g = graph('HRHB', [
        cell('X', 'HRHB', ['Y', 'Z'], [], 'threatened'),
        cell('V', 'HRHB', ['Y'], [], 'undefended', { is_chokepoint: true }),
    ]);
    const adj = (loc: string, a: number, withGraph = true) =>
        getAdjacentEnemyOsids(loc, 'HRHB', adjacency, makeState(controllers, a), REVERSE, withGraph ? g : undefined);

    it('OFF: the ally is listed', () => {
        setAlliedFrontRampOverride(false);
        expect(adj('X', ALLIED_HIGH)).toEqual(['Y', 'Z']);
        expect(adj('V', ALLIED_HIGH)).toEqual(['Y']);
    });

    it('ON, allied: a mixed cell lists RS only; an ally-only cell lists the ally only while watched', () => {
        setAlliedFrontRampOverride(true);
        expect(adj('X', ALLIED_HIGH)).toEqual(['Z']);
        expect(adj('V', ALLIED_HIGH)).toEqual([]); // w 0: unwatched
        expect(adj('V', ALLIED_FALLING)).toEqual(['Y']); // w 0.55 x 1 -> watched
        expect(adj('V', ALLIED_HIGH, false)).toEqual(['Y']); // no graph analysis: unchanged
    });

    it('ON, at war: as OFF', () => {
        setAlliedFrontRampOverride(true);
        expect(adj('X', AT_WAR)).toEqual(['Y', 'Z']);
        expect(adj('V', STRAINED)).toEqual(['Y']);
    });
});

describe('gap fill (findAdjacentFrontGap): hostile gaps first, then watched ally-only gaps', () => {
    // From L: G1 (ally-only gap, sorts first) and G2 (RS-facing gap).
    const controllers: Record<string, FactionId> = {
        L: 'HRHB', G1: 'HRHB', G2: 'HRHB', F1: 'HRHB', F2: 'HRHB', A: 'RBiH', R: 'RS',
    };
    const adjacency = new Map<string, string[]>([['L', ['G1', 'G2']]]);
    const both = graph('HRHB', [
        cell('G1', 'HRHB', ['A'], ['L', 'F1']),
        cell('G2', 'HRHB', ['R'], ['L', 'F2']),
    ]);
    const allyOnly = graph('HRHB', [cell('G1', 'HRHB', ['A'], ['L', 'F1'])]);
    const gap = (g: FactionGraphAnalysis, a: number) =>
        findAdjacentFrontGap(makeState(controllers, a), 'L', 'HRHB', adjacency, REVERSE, g);

    it('OFF with F3 ON: the hostile gap; F3 OFF: the first sorted gap', () => {
        setAlliedFrontRampOverride(false);
        setGapFillHostileOnlyOverride(true);
        expect(gap(both, ALLIED_HIGH)).toBe('G2');
        expect(gap(allyOnly, ALLIED_HIGH)).toBeNull();
        setGapFillHostileOnlyOverride(false);
        expect(gap(both, ALLIED_HIGH)).toBe('G1');
    });

    it('ON: the hostile gap comes first even when the allied gap sorts first', () => {
        setAlliedFrontRampOverride(true);
        setGapFillHostileOnlyOverride(false); // the ramp replaces F3 while ON
        expect(gap(both, ALLIED_FALLING)).toBe('G2');
        expect(gap(both, AT_WAR)).toBe('G1'); // at war both are hostile: sorted order
    });

    it('ON: an ally-only gap is filled only while watched (F3 is the weight-0 case)', () => {
        setAlliedFrontRampOverride(true);
        expect(gap(allyOnly, ALLIED_HIGH)).toBeNull();
        expect(gap(allyOnly, ALLIED_FALLING)).toBe('G1');
        expect(gap(allyOnly, AT_WAR)).toBe('G1');
    });
});

describe('AWWV_ALLIED_FRONT_RAMP default ON (§543 flip)', () => {
    it("unset is ON; '0'/'false'/'off'/'no' are OFF; anything else is ON", () => {
        const env = 'AWWV_ALLIED_FRONT_RAMP';
        const prev = process.env[env];
        try {
            delete process.env[env];
            expect(isAlliedFrontRampEnabled()).toBe(true);
            for (const on of ['1', 'true', 'on', 'yes', ' ON ', 'banana']) {
                process.env[env] = on;
                expect(isAlliedFrontRampEnabled()).toBe(true);
            }
            for (const off of ['0', 'false', 'off', 'no', ' OFF ']) {
                process.env[env] = off;
                expect(isAlliedFrontRampEnabled()).toBe(false);
            }
        } finally {
            if (prev === undefined) delete process.env[env];
            else process.env[env] = prev;
        }
    });
});
