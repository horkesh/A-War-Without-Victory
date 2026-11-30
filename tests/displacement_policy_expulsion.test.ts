// RF-5B: policy-driven bilateral displacement (RBiH-HRHB war).
// A bot-controlled faction with a historical expulsion policy (HRHB) seeds, once, after the
// open bilateral war begins, one bounded wave for the other community in OSIDs it holds
// inside its POLICY_EXPULSION_SCOPE municipalities. A human-controlled faction's staff apply it
// once the halt card's decision is on record, unless the player ordered a halt (RB5)
// (wave A timers start POLICY_WAVE_A_DELAY_TURNS after the seed and mature after the standard delay;
// wave B timers start POLICY_WAVE_B_DELAY_TURNS after wave A). Control never
// changes; the waves are booked to the holder and recorded as one authorized war crime.
import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from 'vitest';

import type { SettlementRecord } from '../src/map/settlements.js';
import {
    BOT_MINORITY_EXPULSION_POLICY,
    MINORITY_POLICY_HALT_FLAG_BY_FACTION,
    POLICY_EXPULSION_SCOPE,
    POLICY_WAVE_A_DELAY_TURNS,
    POLICY_WAVE_B_DELAY_TURNS,
    minorityPolicyAppliedFlag,
    minorityPolicyWarCrimeFlag,
    seedDisplacementTimerOnFlip,
    processDisplacementTakeover
} from '../src/state/displacement_takeover.js';
import { CURRENT_SCHEMA_VERSION, type GameState } from '../src/state/game_state.js';
import type { MunicipalityPopulation1991Map } from '../src/state/population_share.js';
import { validateGameStateShape } from '../src/state/validateGameState.js';

const pop1991: MunicipalityPopulation1991Map = {
    vitez: { total: 1000, bosniak: 410, serb: 50, croat: 450, other: 90 },
    mostar: { total: 1000, bosniak: 400, serb: 50, croat: 500, other: 50 },
    travnik: { total: 1000, bosniak: 450, serb: 110, croat: 370, other: 70 },
    zenica: { total: 1000, bosniak: 780, serb: 140, croat: 40, other: 40 }
};

function osidRecord(osid: string, total: number, bosniaks: number, croats: number): SettlementRecord {
    return {
        sid: osid,
        source_id: osid,
        mun_code: osid.split(':')[1],
        mun: osid.split(':')[1],
        properties: {
            population_total: total,
            population_bosniaks: bosniaks,
            population_croats: croats,
            population_serbs: 0,
            population_others: 0
        }
    } as unknown as SettlementRecord;
}

const osidSettlements = new Map<string, SettlementRecord>([
    ['op:vitez:vitez', osidRecord('op:vitez:vitez', 1000, 400, 600)],
    ['op:mostar:zapad', osidRecord('op:mostar:zapad', 2000, 600, 1400)],
    ['op:mostar:istok', osidRecord('op:mostar:istok', 2000, 1600, 400)],
    ['op:travnik:nova_bila', osidRecord('op:travnik:nova_bila', 1000, 300, 700)],
    ['op:zenica:centar', osidRecord('op:zenica:centar', 1000, 900, 100)]
]);

function warState(turn: number): GameState {
    return {
        schema_version: CURRENT_SCHEMA_VERSION,
        meta: { turn, seed: 'rf5b-policy', phase: 'war', war_start_turn: 0, rbih_hrhb_war_earliest_turn: 20 },
        factions: [],
        military: {
            formations: {},
            militia_pools: {},
            event_flags: {},
            war_front_edges_osid: [],
            negotiation: {
                capital: {
                    HRHB: { war_crimes_events: 0, war_crimes_events_emergent: 0 },
                    RBiH: { war_crimes_events: 0, war_crimes_events_emergent: 0 },
                    RS: { war_crimes_events: 0, war_crimes_events_emergent: 0 }
                }
            }
        } as any,
        political: {
            war_alliance_rbih_hrhb: 0.05,
            rbih_hrhb_state: { war_started_turn: 49 },
            political_controllers: {
                'op:vitez:vitez': 'HRHB',
                'op:mostar:zapad': 'HRHB',
                'op:mostar:istok': 'RBiH',
                'op:travnik:nova_bila': 'HRHB',
                'op:zenica:centar': 'RBiH'
            }
        } as any,
        displacement: {} as any
    };
}

/** TAKEOVER_DISPLACEMENT_DELAY_TURNS in src/state/displacement_takeover.ts (not exported). */
const MATURATION_TURNS = 4;
/** The fixture's seed turn: warState(50) has war_started_turn 49, and the seed runs on turn 50. */
const SEED = 50;
const WAVE_A_START = SEED + POLICY_WAVE_A_DELAY_TURNS;
const WAVE_A_FIRE = WAVE_A_START + MATURATION_TURNS;
const WAVE_B_START = WAVE_A_START + POLICY_WAVE_B_DELAY_TURNS;
const WAVE_B_FIRE = WAVE_B_START + MATURATION_TURNS;

function run(state: GameState) {
    return processDisplacementTakeover(state, new Map(), { battles: [] }, pop1991, osidSettlements);
}

function policyTimers(state: GameState) {
    return Object.fromEntries(
        Object.entries(state.displacement.hostile_takeover_timers ?? {})
            .filter(([, t]) => t.cause === 'policy_expulsion')
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    );
}

function hrhbEvents(state: GameState) {
    return (state.displacement.displacement_event_log ?? []).filter((e) => e.caused_by === 'HRHB');
}

/** RB1: an event's `displaced` is the routed share; the whole wave is routed + killed + fled abroad. */
function waveOf(e: { displaced: number; killed?: number; fled_abroad?: number }): number {
    return e.displaced + (e.killed ?? 0) + (e.fled_abroad ?? 0);
}

test('scope table: HRHB only, no RBiH entry, fractions in (0, 1], waves A/B', () => {
    expect(POLICY_EXPULSION_SCOPE.RBiH).toBeUndefined();
    const hrhb = POLICY_EXPULSION_SCOPE.HRHB ?? {};
    expect(Object.keys(hrhb).length).toBeGreaterThan(0);
    for (const entry of Object.values(hrhb)) {
        expect(entry.fraction).toBeGreaterThan(0);
        expect(entry.fraction).toBeLessThanOrEqual(1);
        expect(['A', 'B']).toContain(entry.wave);
    }
    // Municipalities the HVO lost or where the record is Croat flight stay out of scope.
    for (const mun of ['kakanj', 'travnik', 'bugojno', 'fojnica', 'konjic', 'novi_travnik', 'orasje', 'livno']) {
        expect(hrhb[mun]).toBeUndefined();
    }
});

// Owner rule 2026-11-22, RB5 ruling 2026-11-23 (supersedes the 2026-11-14 bot-only ruling), then the
// player-override model (owner 2026-11-25, "There should be no drift between live and headless games";
// H-20, orchestrator settlement 2026-11-25): a human HRHB's staff apply the historical default on the turn
// the bot does; only the player's own halt refuses it. With no decision on record (the card never fired,
// or it is still unanswered), the side expels as the bot does (was: nothing seeded). Default, halt and
// Observer rows: rb5_hrhb_minority_policy_halt.test.ts; parity and G1: tests/sim/player_override_s6.test.ts.
test('a human-controlled HRHB with no halt-card decision on record expels as the bot does: the same policy timers and waves', () => {
    const bot = warState(50);
    const state = warState(50);
    state.meta.player_faction = 'HRHB';
    for (let t = SEED; t <= WAVE_B_FIRE + 2; t++) {
        bot.meta.turn = t;
        state.meta.turn = t;
        run(bot);
        run(state);
    }
    expect(Object.keys(policyTimers(state)).length).toBeGreaterThan(0);
    expect(policyTimers(state)).toEqual(policyTimers(bot));
    expect(hrhbEvents(state)).toHaveLength(2); // both waves fired inside the window
    expect(hrhbEvents(state)).toEqual(hrhbEvents(bot));
    expect(state.military.event_flags[minorityPolicyAppliedFlag('HRHB')]).toBe(50);
});

test('nothing is seeded before the open bilateral war begins (mobilization alone is not enough)', () => {
    const state = warState(45);
    (state.political as any).rbih_hrhb_state = { war_started_turn: null };
    run(state);
    expect(policyTimers(state)).toEqual({});
    expect(state.military.event_flags[minorityPolicyAppliedFlag('HRHB')]).toBeUndefined();
});

test('a human-controlled RBiH changes nothing; RBiH-held OSIDs are never seeded (no RBiH policy)', () => {
    expect(BOT_MINORITY_EXPULSION_POLICY.RBiH).toBeUndefined();
    const state = warState(50);
    state.meta.player_faction = 'RBiH';
    run(state);
    expect(Object.keys(policyTimers(state))).toEqual(['op:mostar:zapad|RBiH', 'op:vitez:vitez|RBiH']);
});

test('bot HRHB seeds held OSIDs in scope only; wave B starts later; control untouched', () => {
    const state = warState(50);
    run(state);
    const timers = policyTimers(state);
    // Travnik (HRHB-held but out of scope) and RBiH-held OSIDs are never seeded.
    expect(Object.keys(timers)).toEqual(['op:mostar:zapad|RBiH', 'op:vitez:vitez|RBiH']);
    expect(timers['op:vitez:vitez|RBiH']).toMatchObject({ from_faction: 'RBiH', to_faction: 'HRHB', started_turn: WAVE_A_START });
    expect(timers['op:mostar:zapad|RBiH']).toMatchObject({ started_turn: WAVE_B_START });
    expect(state.military.event_flags[minorityPolicyAppliedFlag('HRHB')]).toBe(50);
    expect(state.political.political_controllers!['op:mostar:zapad']).toBe('HRHB');
    expect(state.political.political_controllers!['op:vitez:vitez']).toBe('HRHB');
});

test('the policy is applied once: a later turn does not re-seed', () => {
    const state = warState(50);
    run(state);
    state.displacement.hostile_takeover_timers = {};
    state.meta.turn = 51;
    run(state);
    expect(policyTimers(state)).toEqual({});
});

test('no seeding while the pair is allied', () => {
    const state = warState(50);
    state.political.war_alliance_rbih_hrhb = 0.8;
    run(state);
    expect(policyTimers(state)).toEqual({});
    expect(state.military.event_flags[minorityPolicyAppliedFlag('HRHB')]).toBeUndefined();
});

test('two bounded waves, booked to the holder, one war crime, no sustained drain', () => {
    const state = warState(50);
    run(state); // seed at SEED
    for (let t = SEED + 1; t < WAVE_A_FIRE; t++) {
        state.meta.turn = t;
        run(state);
    }
    expect(hrhbEvents(state)).toEqual([]);

    state.meta.turn = WAVE_A_FIRE; // wave A: the lag, then the standard maturation delay
    run(state);
    const vitezFraction = POLICY_EXPULSION_SCOPE.HRHB!.vitez.fraction;
    expect(hrhbEvents(state)).toHaveLength(1);
    expect(hrhbEvents(state)[0]).toMatchObject({
        origin_osid: 'op:vitez:vitez',
        ethnicity: 'RBiH',
    });
    expect(waveOf(hrhbEvents(state)[0])).toBe(Math.floor(1000 * 0.4 * vitezFraction));
    expect(state.military.negotiation!.capital.HRHB.war_crimes_events_emergent).toBe(1);
    expect(state.military.negotiation!.capital.HRHB.war_crimes_events).toBe(1);
    expect(state.military.negotiation!.capital.RBiH.war_crimes_events_emergent).toBe(0);

    const waveB = WAVE_B_FIRE;
    for (let t = WAVE_A_FIRE + 1; t < waveB; t++) {
        state.meta.turn = t;
        run(state);
    }
    expect(hrhbEvents(state)).toHaveLength(1); // no sustained drain from wave A

    state.meta.turn = waveB;
    run(state);
    const mostarFraction = POLICY_EXPULSION_SCOPE.HRHB!.mostar.fraction;
    const events = hrhbEvents(state);
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({
        origin_osid: 'op:mostar:zapad',
    });
    expect(waveOf(events[1])).toBe(Math.floor(2000 * 0.3 * mostarFraction));
    // The war crime is recorded once per faction, not once per wave.
    expect(state.military.negotiation!.capital.HRHB.war_crimes_events_emergent).toBe(1);

    for (let t = waveB + 1; t <= waveB + 6; t++) {
        state.meta.turn = t;
        run(state);
    }
    expect(hrhbEvents(state)).toHaveLength(2);
});

test('recapture by the expelled side clears the policy timer before it fires', () => {
    const state = warState(50);
    run(state);
    state.political.political_controllers!['op:vitez:vitez'] = 'RBiH';
    state.political.political_controllers!['op:mostar:zapad'] = 'RBiH';
    state.meta.turn = WAVE_A_FIRE;
    run(state);
    expect(policyTimers(state)).toEqual({});
    expect(state.military.negotiation!.capital.HRHB.war_crimes_events_emergent).toBe(0);
});

test('a policy wave against RBiH-aligned people counts declared Bosniaks only, not 1991 "others"', () => {
    const state = warState(50);
    const withOthers = new Map(osidSettlements);
    withOthers.set('op:vitez:vitez', {
        ...osidSettlements.get('op:vitez:vitez')!,
        properties: {
            population_total: 1000,
            population_bosniaks: 300,
            population_croats: 500,
            population_serbs: 0,
            population_others: 200
        }
    } as unknown as SettlementRecord);
    for (let t = SEED; t <= WAVE_A_FIRE; t++) {
        state.meta.turn = t;
        processDisplacementTakeover(state, new Map(), { battles: [] }, pop1991, withOthers);
    }
    const vitezFraction = POLICY_EXPULSION_SCOPE.HRHB!.vitez.fraction;
    expect(hrhbEvents(state)[0]).toMatchObject({
        origin_osid: 'op:vitez:vitez',
    });
    expect(waveOf(hrhbEvents(state)[0])).toBe(Math.floor(1000 * 0.3 * vitezFraction));
});

test('a third side taking a seeded OSID drops the policy timer: nothing booked to HRHB, the captor seeds its own timer', () => {
    const state = warState(50);
    run(state);
    expect(Object.keys(policyTimers(state))).toContain('op:vitez:vitez|RBiH');
    // RS takes Vitez before wave A.
    state.political.political_controllers!['op:vitez:vitez'] = 'RS';
    seedDisplacementTimerOnFlip(state, 'op:vitez:vitez', 'HRHB', 'RS');
    const timer = state.displacement.hostile_takeover_timers['op:vitez:vitez|RBiH'];
    expect(timer).toMatchObject({ to_faction: 'RS', started_turn: 50 });
    expect(timer.cause).toBeUndefined();
    for (let t = SEED + 1; t <= WAVE_A_FIRE; t++) {
        state.meta.turn = t;
        run(state);
    }
    expect(hrhbEvents(state)).toEqual([]);
    expect(state.military.negotiation!.capital.HRHB.war_crimes_events_emergent).toBe(0);
});

for (const path of ['flip helper', 'battle capture'] as const) {
    test(`a capture after the policy wave fired draws only on the people who remain (${path})`, () => {
        // Vitez OSID: 1,000 people, 400 Bosniaks. The policy wave expels 200; RS then takes it.
        const state = warState(50);
        for (let t = SEED; t <= WAVE_A_FIRE; t++) {
            state.meta.turn = t;
            run(state);
        }
        const policyWave = Math.floor(400 * POLICY_EXPULSION_SCOPE.HRHB!.vitez.fraction);
        expect(hrhbEvents(state).map(waveOf)).toEqual([policyWave]);

        state.meta.turn = WAVE_A_FIRE + 1;
        state.political.political_controllers!['op:vitez:vitez'] = 'RS';
        if (path === 'flip helper') {
            seedDisplacementTimerOnFlip(state, 'op:vitez:vitez', 'HRHB', 'RS');
            run(state);
        } else {
            processDisplacementTakeover(
                state,
                new Map([['op:vitez:vitez', osidSettlements.get('op:vitez:vitez')!]]),
                { battles: [{ settlement_flipped: true, location: 'op:vitez:vitez', osid: 'op:vitez:vitez', attacker_faction: 'RS', defender_faction: 'HRHB' }] },
                pop1991,
                osidSettlements
            );
        }
        expect(state.displacement.hostile_takeover_timers['op:vitez:vitez|RBiH']).toMatchObject({
            to_faction: 'RS',
            cumulative_displaced: policyWave
        });
        for (let t = WAVE_A_FIRE + 2; t <= WAVE_A_FIRE + 36; t++) {
            state.meta.turn = t;
            run(state);
        }
        const bosniaksOut = (state.displacement.displacement_event_log ?? [])
            .filter((e) => e.origin_osid === 'op:vitez:vitez' && e.ethnicity === 'RBiH')
            .reduce((s, e) => s + waveOf(e), 0);
        const rsWave = (state.displacement.displacement_event_log ?? [])
            .filter((e) => e.origin_osid === 'op:vitez:vitez' && e.caused_by === 'RS' && e.ethnicity === 'RBiH');
        expect(rsWave.length).toBeGreaterThan(0);
        expect(waveOf(rsWave[0])).toBeLessThanOrEqual(400 - policyWave);
        expect(bosniaksOut).toBeLessThanOrEqual(400);
    });
}

test('a policy timer whose holder lost the OSID without a seeding flip is deleted, not fired', () => {
    const state = warState(50);
    run(state);
    state.political.political_controllers!['op:vitez:vitez'] = 'RS';
    state.meta.turn = WAVE_A_FIRE;
    run(state);
    expect(policyTimers(state)['op:vitez:vitez|RBiH']).toBeUndefined();
    expect(hrhbEvents(state)).toEqual([]);
});

test('alliance restored before the wave clears policy timers; the policy is not re-applied', () => {
    const state = warState(50);
    run(state);
    state.political.war_alliance_rbih_hrhb = 0.8;
    state.meta.turn = WAVE_A_FIRE;
    run(state);
    expect(policyTimers(state)).toEqual({});
    state.political.war_alliance_rbih_hrhb = 0.05;
    state.meta.turn = WAVE_A_FIRE + 1;
    run(state);
    expect(policyTimers(state)).toEqual({});
});

test('a policy wave gives the expelling side no manpower: only the expelled community pool shrinks', () => {
    const state = warState(50);
    state.military.militia_pools = {
        'vitez:RBiH': { mun_id: 'vitez', faction: 'RBiH', available: 1000, committed: 0, exhausted: 0, updated_turn: 0 },
        'vitez:HRHB': { mun_id: 'vitez', faction: 'HRHB', available: 1000, committed: 0, exhausted: 0, updated_turn: 0 }
    } as any;
    for (let t = SEED; t <= WAVE_A_FIRE; t++) {
        state.meta.turn = t;
        run(state);
    }
    expect(hrhbEvents(state)).toHaveLength(1);
    const hrhbPools = Object.values(state.military.militia_pools).filter((p: any) => p.faction === 'HRHB');
    expect(hrhbPools.reduce((s: number, p: any) => s + p.available + p.committed, 0)).toBe(1000);
    expect((state.military.militia_pools as any)['vitez:RBiH'].available).toBeLessThan(1000);
});

test('war crime is not flagged as recorded when the faction has no capital to record it on', () => {
    const state = warState(50);
    delete (state.military.negotiation!.capital as any).HRHB;
    for (let t = SEED; t <= WAVE_A_FIRE; t++) {
        state.meta.turn = t;
        run(state);
    }
    expect(hrhbEvents(state)).toHaveLength(1);
    expect(state.military.event_flags[minorityPolicyWarCrimeFlag('HRHB')]).toBeUndefined();
});

test('deterministic: two identical runs produce identical displacement state and logs', () => {
    const simulate = () => {
        const state = warState(50);
        for (let t = SEED; t <= WAVE_B_FIRE + 2; t++) {
            state.meta.turn = t;
            run(state);
        }
        return JSON.stringify({ d: state.displacement, f: state.military.event_flags, c: state.military.negotiation });
    };
    expect(simulate()).toBe(simulate());
});

test('validator: cause accepts policy_expulsion only', () => {
    const base = warState(50);
    const errorsFor = (cause: unknown) => {
        const s = structuredClone(base) as any;
        s.displacement.hostile_takeover_timers = {
            'op:vitez:vitez|RBiH': { mun_id: 'vitez', from_faction: 'RBiH', to_faction: 'HRHB', started_turn: 50, ...(cause === undefined ? {} : { cause }) }
        };
        const r = validateGameStateShape(s);
        return (r.ok ? [] : r.errors).filter((e: string) => e.includes('hostile_takeover_timers'));
    };
    expect(errorsFor(undefined)).toEqual([]);
    expect(errorsFor('policy_expulsion')).toEqual([]);
    expect(errorsFor('scripted')).toHaveLength(1);
});

test('single writer: only src/state/war_crimes_record.ts assigns war_crimes_events_emergent', () => {
    const root = path.resolve(__dirname, '..', 'src');
    const writers: string[] = [];
    const walk = (dir: string) => {
        for (const name of fs.readdirSync(dir)) {
            const full = path.join(dir, name);
            if (fs.statSync(full).isDirectory()) walk(full);
            else if (/\.tsx?$/.test(name) && /war_crimes_events_emergent\s*(?:=[^=]|\+=|-=|\+\+|--)/.test(fs.readFileSync(full, 'utf8'))) {
                writers.push(path.relative(root, full).split(path.sep).join('/'));
            }
        }
    };
    walk(root);
    expect(writers).toEqual(['state/war_crimes_record.ts']);
});

test('a policy wave does not move people already sheltering in the municipality (no pass-through re-route)', () => {
    const state = warState(50);
    // HRHB refugees (Croats displaced earlier) sheltering in Vitez, plus a friendly HRHB municipality to route to.
    state.political.political_controllers!['op:livno:livno'] = 'HRHB';
    state.displacement.displacement_state = {
        vitez: {
            mun_id: 'vitez', original_population: 1000, displaced_out: 0, displaced_in: 500,
            displaced_in_by_faction: { HRHB: 500 }, lost_population: 0, last_updated_turn: 0
        }
    } as any;
    for (let t = SEED; t <= WAVE_A_FIRE; t++) {
        state.meta.turn = t;
        run(state);
    }
    expect(hrhbEvents(state)).toHaveLength(1); // the wave fired
    const vitez = state.displacement.displacement_state.vitez as any;
    expect(vitez.displaced_in).toBe(500);
    expect(vitez.displaced_in_by_faction.HRHB).toBe(500);
    expect(state.displacement.displacement_state.livno).toBeUndefined();
});

test('warroom displacement snapshot does not report policy timers as hostile-takeover pressure', async () => {
    const { extractDisplacement } = await import('../src/ui/warroom/data/war_data_extractor.js');
    const state = warState(50);
    state.meta.player_faction = 'RBiH';
    state.displacement.hostile_takeover_timers = {
        'op:mostar:zapad|RBiH': { mun_id: 'mostar', from_faction: 'RBiH', to_faction: 'HRHB', started_turn: 62, cause: 'policy_expulsion' },
        'op:stolac:stolac|RBiH': { mun_id: 'stolac', from_faction: 'RBiH', to_faction: 'HRHB', started_turn: 62, cause: 'policy_expulsion' },
        'op:zvornik:zvornik|RBiH': { mun_id: 'zvornik', from_faction: 'RBiH', to_faction: 'RS', started_turn: 48 }
    } as any;
    const snap = extractDisplacement(state, 'RBiH');
    expect(snap.activeHostileTakeoverTimers).toBe(1);
    expect(snap.hostileTakeoverMunicipalities).toEqual(['zvornik']);
});

// ── Wave-A lag (§6 panel round 3, ALLIANCE-HOLDS-PREFIRE, 2026-11-29) ──
// The seed stays on the engine RBiH-HRHB war start; only wave A's timer start moves
// POLICY_WAVE_A_DELAY_TURNS later. With the seed at turn S: wave A timers start at S+7 and fire
// at S+11; wave B timers start at S+19 and fire at S+23.

/**
 * Runs the engine war start at `breakTurn` the way the turn does: war_started_turn is written on the
 * break turn after this step has run (so nothing seeds then), and the seed runs one turn later.
 */
function runBreakAt(breakTurn: number, lastTurn: number, beforeSeed?: (state: GameState) => void) {
    const state = warState(breakTurn);
    (state.political as any).rbih_hrhb_state = { war_started_turn: null };
    run(state);
    expect(policyTimers(state)).toEqual({});
    (state.political as any).rbih_hrhb_state = { war_started_turn: breakTurn };
    const seed = breakTurn + 1;
    const timersAfterSeed: Record<string, any> = {};
    for (let t = seed; t <= lastTurn; t++) {
        state.meta.turn = t;
        if (t === seed) beforeSeed?.(state);
        run(state);
        if (t === seed) Object.assign(timersAfterSeed, structuredClone(policyTimers(state)));
    }
    return { state, seed, timersAfterSeed };
}

function waveTurnsByOsid(state: GameState): Record<string, number[]> {
    const out: Record<string, number[]> = {};
    for (const e of hrhbEvents(state)) {
        const key = e.origin_osid ?? '';
        out[key] = [...new Set([...(out[key] ?? []), e.turn])];
    }
    return out;
}

// The panel's "t81/t93" for a t70 break assumed the seed on the war-start turn. The seed runs one
// turn after it (war_started_turn is written later in the break turn), so a t70 break seeds at t71
// and the waves fire at t82 and t94. Likewise a t42 break seeds at t43: waves t54 and t66.
for (const { breakTurn, waveA, waveB } of [
    { breakTurn: 42, waveA: 54, waveB: 66 },
    { breakTurn: 70, waveA: 82, waveB: 94 },
]) {
    test(`wave-A lag: a break at t${breakTurn} seeds at t${breakTurn + 1}; wave A fires at t${waveA}, wave B at t${waveB}, nothing earlier`, () => {
        const { state, seed, timersAfterSeed } = runBreakAt(breakTurn, waveB + 6);
        expect(seed).toBe(breakTurn + 1);
        expect(state.military.event_flags[minorityPolicyAppliedFlag('HRHB')]).toBe(seed);
        expect(timersAfterSeed['op:vitez:vitez|RBiH']).toMatchObject({ started_turn: seed + POLICY_WAVE_A_DELAY_TURNS });
        expect(timersAfterSeed['op:mostar:zapad|RBiH']).toMatchObject({
            started_turn: seed + POLICY_WAVE_A_DELAY_TURNS + POLICY_WAVE_B_DELAY_TURNS
        });
        expect(seed + POLICY_WAVE_A_DELAY_TURNS + MATURATION_TURNS).toBe(waveA);
        expect(seed + POLICY_WAVE_A_DELAY_TURNS + POLICY_WAVE_B_DELAY_TURNS + MATURATION_TURNS).toBe(waveB);
        // Vitez is wave A, Mostar wave B; each fires once, on its turn, and nothing fires before.
        expect(waveTurnsByOsid(state)).toEqual({ 'op:vitez:vitez': [waveA], 'op:mostar:zapad': [waveB] });
        expect(Math.min(...hrhbEvents(state).map((e) => e.turn))).toBe(waveA);
    });
}

test('halt before the seed: a halt on record on the seed turn (card answered earlier that turn) seeds no policy timer at all', () => {
    const haltFlag = MINORITY_POLICY_HALT_FLAG_BY_FACTION.HRHB!;
    expect(haltFlag).toBe('hrhb_minority_policy_halted');
    const { state, seed, timersAfterSeed } = runBreakAt(42, 42 + 40, (s) => {
        s.meta.player_faction = 'HRHB';
        s.military.event_flags[haltFlag] = s.meta.turn;
    });
    // The code path: hasMinorityExpulsionPolicy is false for the halted human side, so step 0b
    // skips the faction: no timer is seeded and the policy is not marked applied.
    expect(timersAfterSeed).toEqual({});
    expect(policyTimers(state)).toEqual({});
    expect(state.military.event_flags[minorityPolicyAppliedFlag('HRHB')]).toBeUndefined();
    expect(state.military.event_flags[haltFlag]).toBe(seed);
    expect(hrhbEvents(state)).toEqual([]);
    expect(state.military.negotiation!.capital.HRHB.war_crimes_events_emergent).toBe(0);
});

for (let offset = 1; offset <= POLICY_WAVE_A_DELAY_TURNS; offset++) {
    test(`alliance above 0.20 during the wave-A wait (seed + ${offset}) retires the waiting timer; it never fires`, () => {
        const state = warState(SEED);
        run(state);
        expect(policyTimers(state)['op:vitez:vitez|RBiH']).toMatchObject({ started_turn: WAVE_A_START });
        for (let t = SEED + 1; t < SEED + offset; t++) {
            state.meta.turn = t;
            run(state);
        }
        state.political.war_alliance_rbih_hrhb = 0.21;
        state.meta.turn = SEED + offset;
        run(state);
        expect(policyTimers(state)['op:vitez:vitez|RBiH']).toBeUndefined();
        expect(policyTimers(state)).toEqual({});
        state.political.war_alliance_rbih_hrhb = 0.05;
        for (let t = SEED + offset + 1; t <= WAVE_B_FIRE + 6; t++) {
            state.meta.turn = t;
            run(state);
        }
        expect(hrhbEvents(state)).toEqual([]);
        expect(policyTimers(state)).toEqual({});
        expect(state.military.event_flags[minorityPolicyAppliedFlag('HRHB')]).toBe(SEED);
        expect(state.military.negotiation!.capital.HRHB.war_crimes_events_emergent).toBe(0);
    });
}

test('source pin: POLICY_WAVE_A_DELAY_TURNS is 7 and its doc comment cites Prlić and names no turn number', () => {
    expect(POLICY_WAVE_A_DELAY_TURNS).toBe(7);
    const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'state', 'displacement_takeover.ts'), 'utf8');
    const decl = src.indexOf('export const POLICY_WAVE_A_DELAY_TURNS = 7;');
    expect(decl).toBeGreaterThan(0);
    const open = src.lastIndexOf('/**', decl);
    const close = src.indexOf('*/', open);
    expect(open).toBeGreaterThanOrEqual(0);
    expect(src.slice(close + 2, decl).trim()).toBe('');
    const doc = src.slice(open, close + 2);
    expect(doc).toContain('Prlić');
    expect(doc).not.toMatch(/\bt\d+/i);
    expect(doc).not.toMatch(/\bturns?\s*\d+/i);
    expect(doc).not.toMatch(/\bweeks?\s*\d+/i);
});
