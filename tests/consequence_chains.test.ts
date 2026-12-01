/**
 * v0.9.0 Consequence System — integration tests for authored divergence chains.
 *
 * Verifies:
 *   - consequences.json loads via event_loader.
 *   - Each chain is gated by its ahistorical flag (NO csq_* event fires on
 *     the historical path).
 *   - Each chain event fires within its declared turn window when the flag
 *     is set and downstream effects land on MilitaryState.
 *
 * Writers and engine consumers are covered by sibling files:
 *   tests/consequence_effects.test.ts (writer contracts)
 *   tests/consequence_consumers.test.ts (reader / pipeline contracts)
 */
import { describe, it, expect } from 'vitest';
import { loadEventDefinitions } from '../src/sim/events/event_loader.js';
import { evaluateEvents } from '../src/sim/events/evaluate_events.js';
import { applyEventEffects } from '../src/sim/events/apply_effects.js';
import { HOSTILE_THRESHOLD, isRbihHrhbAtWar, isRbihHrhbCombatEnabled, updateAllianceValue } from '../src/sim/early_war/alliance_update.js';
import type { EventDefinition, Rng } from '../src/sim/events/event_types.js';
import type { GameState } from '../src/state/game_state.js';

/** Deterministic RNG for probabilistic events (consequence chains are
 *  flag-gated, not probabilistic, but evaluateEvents requires an rng). */
function rng(): number { return 0.5; }

function makeRBiHState(turn: number, flags: Record<string, string | number | boolean> = {}): GameState {
    return {
        schema_version: 1,
        meta: { turn, phase: 'war', scenario_id: 'test', player_faction: 'RBiH', seed: 'csq' } as GameState['meta'],
        factions: [
            { id: 'RBiH', profile: {} as any, areasOfResponsibility: [], supply_sources: [] },
            { id: 'RS', profile: {} as any, areasOfResponsibility: [], supply_sources: [] },
            { id: 'HRHB', profile: {} as any, areasOfResponsibility: [], supply_sources: [] },
        ],
        military: {
            formations: {
                rbih_brig_1: {
                    id: 'rbih_brig_1', faction: 'RBiH', name: 'B1',
                    kind: 'brigade', status: 'active', assignment: null,
                    created_turn: 0, morale: 60, cohesion: 70,
                } as any,
            },
            front_segments: {},
            front_posture: {},
            front_posture_regions: {},
            front_pressure: {},
            militia_pools: {},
            general_supply_reserve: { RBiH: 50, RS: 70, HRHB: 40 },
            heavy_munitions_reserve: { RBiH: 30, RS: 50, HRHB: 20 },
            fired_event_ids: [],
            event_flags: { ...flags },
            event_fire_counts: {},
            event_readiness: {},
            event_last_fired_turn: {},
        } as unknown as GameState['military'],
        political: {
            war_alliance_rbih_hrhb: 0.5,
            political_controllers: {},
        } as unknown as GameState['political'],
    } as unknown as GameState;
}

// Load the real consequences.json through the event loader to prove the
// loader wiring works end to end.
const ALL_EVENTS: EventDefinition[] = loadEventDefinitions(0);
const CSQ_EVENTS = ALL_EVENTS.filter(e => e.id.startsWith('csq_'));
const EVENT_BY_ID = new Map(ALL_EVENTS.map(e => [e.id, e]));

describe('consequences.json loads via event_loader', () => {
    it('loader returns at least one csq_ event', () => {
        expect(CSQ_EVENTS.length).toBeGreaterThan(0);
    });

    it('Chain 6 events are all present in the registry', () => {
        const ids = new Set(CSQ_EVENTS.map(e => e.id));
        expect(ids.has('csq_minority_defections_1992')).toBe(true);
        expect(ids.has('csq_bosniak_unity_1993')).toBe(true);
        expect(ids.has('csq_international_disillusionment_1993')).toBe(true);
    });
});

describe('Chain 6 — RBiH Identity: historical path fires nothing', () => {
    it('no csq_ event fires when rbih_state_identity is unset', () => {
        const state = makeRBiHState(15);
        const result = evaluateEvents(state, rng, 15, ALL_EVENTS);
        const firedCsq = result.fired.filter(f => f.id.startsWith('csq_'));
        expect(firedCsq).toHaveLength(0);
    });

    it('no csq_ event fires when rbih_state_identity = civic (historical)', () => {
        const state = makeRBiHState(15, { rbih_state_identity: 'civic' });
        const result = evaluateEvents(state, rng, 15, ALL_EVENTS);
        const firedCsq = result.fired.filter(f => f.id.startsWith('csq_'));
        expect(firedCsq).toHaveLength(0);
    });

    it('no csq_ event fires when rbih_state_identity = pragmatic', () => {
        // pragmatic is a weaker variant; MVP only gates on bosniak_national.
        const state = makeRBiHState(15, { rbih_state_identity: 'pragmatic' });
        const result = evaluateEvents(state, rng, 15, ALL_EVENTS);
        const firedCsq = result.fired.filter(f => f.id.startsWith('csq_'));
        expect(firedCsq).toHaveLength(0);
    });
});

describe('Chain 6 — RBiH Identity: ahistorical path fires chain', () => {
    it('csq_minority_defections_1992 fires in w8-w20 when flag = bosniak_national', () => {
        const state = makeRBiHState(15, { rbih_state_identity: 'bosniak_national' });
        evaluateEvents(state, rng, 15, ALL_EVENTS);
        expect(state.military.fired_event_ids).toContain('csq_minority_defections_1992');
    });

    it('csq_minority_defections_1992 does NOT fire before w8', () => {
        const state = makeRBiHState(6, { rbih_state_identity: 'bosniak_national' });
        evaluateEvents(state, rng, 6, ALL_EVENTS);
        expect(state.military.fired_event_ids ?? []).not.toContain('csq_minority_defections_1992');
    });

    it('csq_minority_defections_1992 does NOT fire after w20', () => {
        const state = makeRBiHState(25, { rbih_state_identity: 'bosniak_national' });
        evaluateEvents(state, rng, 25, ALL_EVENTS);
        expect(state.military.fired_event_ids ?? []).not.toContain('csq_minority_defections_1992');
    });

    it('csq_minority_defections_1992 lands a recruitment_modifier and morale drop', () => {
        const state = makeRBiHState(15, { rbih_state_identity: 'bosniak_national' });
        const moraleBefore = (state.military.formations as any).rbih_brig_1.morale;
        evaluateEvents(state, rng, 15, ALL_EVENTS);
        const mods = state.military.recruitment_modifiers ?? [];
        const rbihMods = mods.filter(m => m.faction === 'RBiH');
        expect(rbihMods).toHaveLength(1);
        expect(rbihMods[0].pool_multiplier).toBeCloseTo(0.80);
        const moraleAfter = (state.military.formations as any).rbih_brig_1.morale;
        expect(moraleAfter).toBeLessThan(moraleBefore);
    });

    it('csq_bosniak_unity_1993 fires in w30-w55 with +1.15 recruitment modifier', () => {
        const state = makeRBiHState(40, { rbih_state_identity: 'bosniak_national' });
        evaluateEvents(state, rng, 40, ALL_EVENTS);
        expect(state.military.fired_event_ids).toContain('csq_bosniak_unity_1993');
        const mods = state.military.recruitment_modifiers ?? [];
        const unityMod = mods.find(m => m.pool_multiplier > 1);
        expect(unityMod).toBeDefined();
        expect(unityMod!.pool_multiplier).toBeCloseTo(1.15);
    });

    it('csq_international_disillusionment_1993 requires low international_standing', () => {
        // With no strategic_dimensions configured, dimension_below defaults to 50
        // → NOT below 40 → event should NOT fire.
        const stateHigh = makeRBiHState(50, { rbih_state_identity: 'bosniak_national' });
        evaluateEvents(stateHigh, rng, 50, ALL_EVENTS);
        expect(stateHigh.military.fired_event_ids ?? []).not.toContain('csq_international_disillusionment_1993');
    });

    it('csq_international_disillusionment_1993 fires when both gates are met', () => {
        const state = makeRBiHState(50, { rbih_state_identity: 'bosniak_national' });
        state.military.negotiation = {
            strategic_dimensions: {
                RBiH: {
                    international_standing: { base_value: 30, event_modifier: 0, effective_value: 30 },
                } as any,
            } as any,
        } as any;
        evaluateEvents(state, rng, 50, ALL_EVENTS);
        expect(state.military.fired_event_ids).toContain('csq_international_disillusionment_1993');
    });
});

// ─── Chain 4 — Bihac Collapses ───────────────────────────────────────────

function makeBihacChainState(turn: number, opts: {
    abdicPactFired?: boolean;
    bihacCollapseFired?: boolean;
    rbihMorale?: number;
    bihacSupply?: 'adequate' | 'strained' | 'critical';
} = {}): GameState {
    const fired: string[] = [];
    if (opts.abdicPactFired) fired.push('abdic_karadzic_pact_1993');
    if (opts.bihacCollapseFired) fired.push('csq_bihac_pocket_collapses_1994');
    const morale = opts.rbihMorale ?? 40;
    const bihacSupply = opts.bihacSupply ?? 'adequate';
    return {
        schema_version: 1,
        meta: { turn, phase: 'war', scenario_id: 'test', player_faction: 'RBiH', seed: 'csq4' } as GameState['meta'],
        factions: [
            { id: 'RBiH', profile: {} as any, areasOfResponsibility: [], supply_sources: [] },
            { id: 'RS', profile: {} as any, areasOfResponsibility: [], supply_sources: [] },
            { id: 'HRHB', profile: {} as any, areasOfResponsibility: [], supply_sources: [] },
        ],
        military: {
            formations: {
                rbih_brig_1: {
                    id: 'rbih_brig_1', faction: 'RBiH', name: 'B1',
                    kind: 'brigade', status: 'active', assignment: null,
                    created_turn: 0, morale,
                } as any,
                rbih_brig_2: {
                    id: 'rbih_brig_2', faction: 'RBiH', name: 'B2',
                    kind: 'brigade', status: 'active', assignment: null,
                    created_turn: 0, morale,
                } as any,
            },
            front_segments: {},
            front_posture: {},
            front_posture_regions: {},
            front_pressure: {},
            militia_pools: {},
            general_supply_reserve: { RBiH: 50, RS: 70, HRHB: 40 },
            heavy_munitions_reserve: { RBiH: 30, RS: 50, HRHB: 20 },
            fired_event_ids: fired,
            event_flags: {},
            event_fire_counts: {},
            event_readiness: {},
            event_last_fired_turn: {},
        } as unknown as GameState['military'],
        political: {
            war_alliance_rbih_hrhb: 0.5,
            political_controllers: {},
            last_supply_state_by_osid: {
                'op:bihac:bihac_1': bihacSupply,
                'op:bihac:bihac_2': bihacSupply,
            },
        } as unknown as GameState['political'],
    } as unknown as GameState;
}

describe('Chain 4 — Bihac Collapses: historical path (no Abdic pact) fires nothing', () => {
    it('no Chain 4 csq_ event fires when abdic_karadzic_pact_1993 is absent', () => {
        const state = makeBihacChainState(140, {
            abdicPactFired: false,
            rbihMorale: 25,
            bihacSupply: 'critical',
        });
        evaluateEvents(state, rng, 140, ALL_EVENTS);
        expect(state.military.fired_event_ids ?? []).not.toContain('csq_bihac_pocket_collapses_1994');
    });
});

describe('Chain 4 — Bihac Collapses: gated collapse', () => {
    it('fires only when morale is below 30 AND bihac supply is critical', () => {
        const moraleHigh = makeBihacChainState(140, {
            abdicPactFired: true,
            rbihMorale: 60,
            bihacSupply: 'critical',
        });
        evaluateEvents(moraleHigh, rng, 140, ALL_EVENTS);
        expect(moraleHigh.military.fired_event_ids ?? []).not.toContain('csq_bihac_pocket_collapses_1994');

        const supplyOk = makeBihacChainState(140, {
            abdicPactFired: true,
            rbihMorale: 25,
            bihacSupply: 'adequate',
        });
        evaluateEvents(supplyOk, rng, 140, ALL_EVENTS);
        expect(supplyOk.military.fired_event_ids ?? []).not.toContain('csq_bihac_pocket_collapses_1994');

        const bothMet = makeBihacChainState(140, {
            abdicPactFired: true,
            rbihMorale: 25,
            bihacSupply: 'critical',
        });
        evaluateEvents(bothMet, rng, 140, ALL_EVENTS);
        expect(bothMet.military.fired_event_ids).toContain('csq_bihac_pocket_collapses_1994');
        expect(bothMet.military.event_flags?.bihac_pocket_fell).toBe(true);
    });

    it('csq_northwest_rs_consolidation_1995 fires after Bihac collapse', () => {
        const state = makeBihacChainState(125, { bihacCollapseFired: true });
        evaluateEvents(state, rng, 125, ALL_EVENTS);
        expect(state.military.fired_event_ids).toContain('csq_northwest_rs_consolidation_1995');
        // aggression_modifier landed for RS
        const mods = state.military.event_aggression_modifiers ?? [];
        expect(mods.some(m => m.faction === 'RS' && m.delta === 0.10)).toBe(true);
        // bot_priority_shift landed
        const shifts = state.military.bot_priority_shifts ?? [];
        expect(shifts.some(s => s.faction === 'RS' && s.add_objectives?.includes('zenica'))).toBe(true);
    });

    // Supply reserve stock retired 2026-11-17 (supply is connection, not stock): the refugee crisis lands
    // as a cost-ledger annotation (and a patron-pressure shift), not as a reserve drain.
    it('csq_bihac_refugee_crisis_1994 fires after Bihac collapse and lands its cost-ledger annotation', () => {
        const state = makeBihacChainState(125, { bihacCollapseFired: true });
        evaluateEvents(state, rng, 125, ALL_EVENTS);
        expect(state.military.fired_event_ids).toContain('csq_bihac_refugee_crisis_1994');
        const notes = state.military.cost_ledger_annotations ?? [];
        expect(notes.some(n => n.tag === 'bihac_refugee_crisis_1994' && n.faction === 'RBiH')).toBe(true);
    });

    it('all three Chain 4 events present in registry', () => {
        const ids = new Set(CSQ_EVENTS.map(e => e.id));
        expect(ids.has('csq_bihac_pocket_collapses_1994')).toBe(true);
        expect(ids.has('csq_northwest_rs_consolidation_1995')).toBe(true);
        expect(ids.has('csq_bihac_refugee_crisis_1994')).toBe(true);
    });
});

// ─── Chain 5 — RS Maximum Aggression → Accelerated Response ──────────────
//
// Chain 5's gate flag (`rs_strategic_goals = aggressive`) lives in the same
// turn windows as unrelated historical RS-patron events (e.g. the
// `turajlic_assassination_1993` burst at w40-w42). To keep these tests
// asserting ONLY Chain 5 behavior we pass `CSQ_EVENTS` (the csq_* subset)
// rather than `ALL_EVENTS`. The loader-integration test above already proves
// Chain 5 is in the full registry.

/** RS-focused chain state: aggression flag, optional pre-fired events, optional
 *  RS war_crimes_events counter on negotiation.capital. */
function makeRSChainState(
    turn: number,
    opts: {
        flags?: Record<string, string | number | boolean>;
        firedEvents?: string[];
        rsWarCrimes?: number;
    } = {},
): GameState {
    return {
        schema_version: 1,
        meta: { turn, phase: 'war', scenario_id: 'test', player_faction: 'RS', seed: 'csq5' } as GameState['meta'],
        factions: [
            { id: 'RBiH', profile: {} as any, areasOfResponsibility: [], supply_sources: [] },
            { id: 'RS', profile: {} as any, areasOfResponsibility: [], supply_sources: [] },
            { id: 'HRHB', profile: {} as any, areasOfResponsibility: [], supply_sources: [] },
        ],
        military: {
            formations: {},
            front_segments: {},
            front_posture: {},
            front_posture_regions: {},
            front_pressure: {},
            militia_pools: {},
            general_supply_reserve: { RBiH: 50, RS: 70, HRHB: 40 },
            heavy_munitions_reserve: { RBiH: 30, RS: 50, HRHB: 20 },
            fired_event_ids: [...(opts.firedEvents ?? [])],
            event_flags: { ...(opts.flags ?? {}) },
            event_fire_counts: {},
            event_readiness: {},
            event_last_fired_turn: {},
            negotiation: {
                capital: {
                    RBiH: { war_crimes_events: 0 } as any,
                    RS: { war_crimes_events: opts.rsWarCrimes ?? 0 } as any,
                    HRHB: { war_crimes_events: 0 } as any,
                },
                patron_relationships: {
                    RS: { support_level: 70, override_authority: 0 } as any,
                    RBiH: { support_level: 50, override_authority: 0 } as any,
                    HRHB: { support_level: 60, override_authority: 0 } as any,
                },
                strategic_dimensions: {
                    RS: {} as any, RBiH: {} as any, HRHB: {} as any,
                },
            } as any,
        } as unknown as GameState['military'],
        political: {
            war_alliance_rbih_hrhb: 0.5,
            political_controllers: {},
        } as unknown as GameState['political'],
    } as unknown as GameState;
}

describe('Chain 5 — RS Max Aggression: historical path fires nothing', () => {
    it('no Chain 5 csq_ event fires when rs_strategic_goals = all_six (historical)', () => {
        const state = makeRSChainState(8, { flags: { rs_strategic_goals: 'all_six' } });
        evaluateEvents(state, rng, 8, CSQ_EVENTS);
        const fired = state.military.fired_event_ids ?? [];
        expect(fired).not.toContain('csq_accelerated_camps_discovery_1992');
        expect(fired).not.toContain('csq_early_war_crimes_tribunal_1993');
    });

    it('no Chain 5 csq_ event fires when rs_strategic_goals = selective', () => {
        const state = makeRSChainState(40, {
            flags: { rs_strategic_goals: 'selective' },
            rsWarCrimes: 20, // even with high war crimes, wrong flag value → no fire
        });
        evaluateEvents(state, rng, 40, CSQ_EVENTS);
        expect(state.military.fired_event_ids).not.toContain('csq_early_war_crimes_tribunal_1993');
    });
});

describe('Chain 5 — RS Max Aggression: ahistorical path fires chain', () => {
    it('csq_accelerated_camps_discovery_1992 fires w6-w12 and bumps RS war_crimes_events', () => {
        const state = makeRSChainState(8, { flags: { rs_strategic_goals: 'aggressive' } });
        evaluateEvents(state, rng, 8, CSQ_EVENTS);
        expect(state.military.fired_event_ids).toContain('csq_accelerated_camps_discovery_1992');
        expect((state.military.negotiation as any).capital.RS.war_crimes_events).toBe(2);
        expect(state.military.event_flags?.camps_revealed_early).toBe(true);
    });

    it('csq_early_war_crimes_tribunal_1993 requires war_crimes_above RS 5', () => {
        // War crimes = 3 → tribunal does NOT fire
        const below = makeRSChainState(40, {
            flags: { rs_strategic_goals: 'aggressive' },
            rsWarCrimes: 3,
        });
        evaluateEvents(below, rng, 40, CSQ_EVENTS);
        expect(below.military.fired_event_ids).not.toContain('csq_early_war_crimes_tribunal_1993');

        // War crimes = 7 → tribunal fires; patron_pressure RS applies
        const above = makeRSChainState(40, {
            flags: { rs_strategic_goals: 'aggressive' },
            rsWarCrimes: 7,
        });
        evaluateEvents(above, rng, 40, CSQ_EVENTS);
        expect(above.military.fired_event_ids).toContain('csq_early_war_crimes_tribunal_1993');
        expect((above.military.negotiation as any).patron_relationships.RS.support_level).toBe(60);
        expect(above.military.event_flags?.icty_mandate_expanded).toBe(true);
    });

    it('csq_accelerated_safe_areas_1993 requires prior tribunal event and pushes scope_restriction', () => {
        // Without prior tribunal → does NOT fire
        const noPrior = makeRSChainState(40, { flags: { rs_strategic_goals: 'aggressive' } });
        evaluateEvents(noPrior, rng, 40, CSQ_EVENTS);
        expect(noPrior.military.fired_event_ids).not.toContain('csq_accelerated_safe_areas_1993');

        // With prior tribunal fired (and in the calendar-correct w61-w80 window)
        // → fires and blocks RS ops in enclave munis.
        const withPrior = makeRSChainState(61, {
            flags: { rs_strategic_goals: 'aggressive' },
            firedEvents: ['csq_early_war_crimes_tribunal_1993'],
        });
        evaluateEvents(withPrior, rng, 61, CSQ_EVENTS);
        expect(withPrior.military.fired_event_ids).toContain('csq_accelerated_safe_areas_1993');
        const restrictions = withPrior.military.event_constraints?.scope_restrictions ?? [];
        const rsBlock = restrictions.find(r =>
            r.faction === 'RS' && r.reason === 'accelerated_un_safe_areas_with_defence_mandate',
        );
        expect(rsBlock).toBeDefined();
        expect(rsBlock?.blocked_municipalities).toEqual(['bihac', 'srebrenica', 'gorazde', 'zepa']);
        // expires_turn stamped as currentTurn + duration_turns = 61 + 40 = 101
        expect(rsBlock?.expires_turn).toBe(101);
    });

    it('csq_early_nato_threshold_1994 requires war_crimes_above RS 10 and pushes aggression_modifier', () => {
        // War crimes = 8 → does NOT fire
        const below = makeRSChainState(90, {
            flags: { rs_strategic_goals: 'aggressive' },
            rsWarCrimes: 8,
        });
        evaluateEvents(below, rng, 90, CSQ_EVENTS);
        expect(below.military.fired_event_ids).not.toContain('csq_early_nato_threshold_1994');

        // War crimes = 12 → fires; aggression_modifier -0.15 for RS lands
        const above = makeRSChainState(90, {
            flags: { rs_strategic_goals: 'aggressive' },
            rsWarCrimes: 12,
        });
        evaluateEvents(above, rng, 90, CSQ_EVENTS);
        expect(above.military.fired_event_ids).toContain('csq_early_nato_threshold_1994');
        const mods = above.military.event_aggression_modifiers ?? [];
        const rsMod = mods.find(m => m.faction === 'RS' && m.delta === -0.15);
        expect(rsMod).toBeDefined();
        expect(rsMod?.expires_turn).toBe(120); // turn 90 + duration 30
        expect(above.military.event_flags?.early_nato_threshold_lowered).toBe(true);
    });

    it('all four Chain 5 events are present in the loaded registry', () => {
        const ids = new Set(CSQ_EVENTS.map(e => e.id));
        expect(ids.has('csq_accelerated_camps_discovery_1992')).toBe(true);
        expect(ids.has('csq_early_war_crimes_tribunal_1993')).toBe(true);
        expect(ids.has('csq_accelerated_safe_areas_1993')).toBe(true);
        expect(ids.has('csq_early_nato_threshold_1994')).toBe(true);
    });
});

// ─── Chain 1 — No Drina Cleansing → Partisan Rear ────────────────────────
//
// Chain 1 gates on `rs_strategic_goals = selective`. Historical path uses
// `all_six`, so all four csq_drina_* events are calibration-safe-by-construction.
// The partisan_resistance anchor also requires `territory_percentage: RS above
// 0.40`; we populate political_controllers with a 60/40 RS split.

function makeChain1State(
    turn: number,
    opts: {
        flags?: Record<string, string | number | boolean>;
        firedEvents?: string[];
        rsTerritoryShare?: number; // 0..1 fraction of OSIDs assigned to RS
        controllers?: Record<string, string>; // named OSIDs added to the synthetic map
    } = {},
): GameState {
    const share = opts.rsTerritoryShare ?? 0.60;
    // Build a 10-OSID synthetic political map; RS controls `share * 10` of them.
    const pc: Record<string, string> = {};
    for (let i = 0; i < 10; i++) {
        pc[`op:syn:${i}`] = i < Math.round(share * 10) ? 'RS' : 'RBiH';
    }
    Object.assign(pc, opts.controllers ?? {});
    return {
        schema_version: 1,
        meta: { turn, phase: 'war', scenario_id: 'test', player_faction: 'RS', seed: 'csq1' } as GameState['meta'],
        factions: [
            { id: 'RBiH', profile: {} as any, areasOfResponsibility: [], supply_sources: [] },
            { id: 'RS', profile: {} as any, areasOfResponsibility: [], supply_sources: [] },
            { id: 'HRHB', profile: {} as any, areasOfResponsibility: [], supply_sources: [] },
        ],
        military: {
            formations: {},
            front_segments: {},
            front_posture: {},
            front_posture_regions: {},
            front_pressure: {},
            militia_pools: {},
            general_supply_reserve: { RBiH: 50, RS: 70, HRHB: 40 },
            heavy_munitions_reserve: { RBiH: 30, RS: 50, HRHB: 20 },
            fired_event_ids: [...(opts.firedEvents ?? [])],
            event_flags: { ...(opts.flags ?? {}) },
            event_fire_counts: {},
            event_readiness: {},
            event_last_fired_turn: {},
            negotiation: {
                capital: {
                    RBiH: { war_crimes_events: 0 } as any,
                    RS: { war_crimes_events: 0 } as any,
                    HRHB: { war_crimes_events: 0 } as any,
                },
                patron_relationships: {
                    RS: { support_level: 70, override_authority: 0 } as any,
                    RBiH: { support_level: 50, override_authority: 0 } as any,
                    HRHB: { support_level: 60, override_authority: 0 } as any,
                },
                strategic_dimensions: { RS: {} as any, RBiH: {} as any, HRHB: {} as any },
            } as any,
        } as unknown as GameState['military'],
        political: {
            war_alliance_rbih_hrhb: 0.5,
            political_controllers: pc,
        } as unknown as GameState['political'],
    } as unknown as GameState;
}

describe('Chain 1 — No Drina Cleansing: historical path fires nothing', () => {
    it('no Chain 1 csq_ event fires when rs_strategic_goals = all_six (historical)', () => {
        const state = makeChain1State(12, { flags: { rs_strategic_goals: 'all_six' } });
        evaluateEvents(state, rng, 12, CSQ_EVENTS);
        const fired = state.military.fired_event_ids ?? [];
        expect(fired).not.toContain('csq_drina_partisan_resistance_1992');
    });

    it('no Chain 1 csq_ event fires when rs_strategic_goals = aggressive', () => {
        const state = makeChain1State(12, { flags: { rs_strategic_goals: 'aggressive' } });
        evaluateEvents(state, rng, 12, CSQ_EVENTS);
        expect(state.military.fired_event_ids).not.toContain('csq_drina_partisan_resistance_1992');
    });
});

describe('Chain 1 — No Drina Cleansing: ahistorical path fires chain', () => {
    it('csq_drina_partisan_resistance_1992 fires w8-w20 with selective flag and RS territory >40%', () => {
        const state = makeChain1State(12, {
            flags: { rs_strategic_goals: 'selective' },
            rsTerritoryShare: 0.60,
        });
        evaluateEvents(state, rng, 12, CSQ_EVENTS);
        expect(state.military.fired_event_ids).toContain('csq_drina_partisan_resistance_1992');
        const threats = state.military.guerrilla_threats ?? [];
        expect(threats.some(t => t.faction === 'RS')).toBe(true);
        expect(state.military.event_flags?.drina_partisan_resistance_active).toBe(true);
    });

    it('csq_drina_partisan_resistance_1992 does NOT fire when RS territory is below 40%', () => {
        const state = makeChain1State(12, {
            flags: { rs_strategic_goals: 'selective' },
            rsTerritoryShare: 0.30,
        });
        evaluateEvents(state, rng, 12, CSQ_EVENTS);
        expect(state.military.fired_event_ids).not.toContain('csq_drina_partisan_resistance_1992');
    });

    it('csq_drina_corps_pinned_1993 requires prior partisan_resistance and pushes a scope_restriction', () => {
        const noPrior = makeChain1State(50, {
            flags: { rs_strategic_goals: 'selective' },
            rsTerritoryShare: 0.60,
        });
        evaluateEvents(noPrior, rng, 50, CSQ_EVENTS);
        expect(noPrior.military.fired_event_ids).not.toContain('csq_drina_corps_pinned_1993');

        const withPrior = makeChain1State(50, {
            flags: { rs_strategic_goals: 'selective' },
            rsTerritoryShare: 0.60,
            firedEvents: ['csq_drina_partisan_resistance_1992'],
        });
        evaluateEvents(withPrior, rng, 50, CSQ_EVENTS);
        expect(withPrior.military.fired_event_ids).toContain('csq_drina_corps_pinned_1993');
        const restrictions = withPrior.military.event_constraints?.scope_restrictions ?? [];
        const rsBlock = restrictions.find(r =>
            r.faction === 'RS' && r.reason === 'drina_corps_fixed_rear_security',
        );
        expect(rsBlock).toBeDefined();
        expect(rsBlock?.blocked_municipalities).toEqual(['srebrenica', 'zepa', 'gorazde']);
    });

    it('csq_drina_population_resilience_1993 sets the drina_refugee_wave_suppressed flag', () => {
        const state = makeChain1State(45, {
            flags: { rs_strategic_goals: 'selective' },
            rsTerritoryShare: 0.60,
            firedEvents: ['csq_drina_partisan_resistance_1992'],
        });
        evaluateEvents(state, rng, 45, CSQ_EVENTS);
        expect(state.military.fired_event_ids).toContain('csq_drina_population_resilience_1993');
        expect(state.military.event_flags?.drina_refugee_wave_suppressed).toBe(true);
        const mods = state.military.recruitment_modifiers ?? [];
        const rbihMod = mods.find(m => m.faction === 'RBiH' && m.pool_multiplier === 1.08);
        expect(rbihMod).toBeDefined();
    });

    it('all four Chain 1 events are present in the loaded registry', () => {
        const ids = new Set(CSQ_EVENTS.map(e => e.id));
        expect(ids.has('csq_drina_partisan_resistance_1992')).toBe(true);
        expect(ids.has('csq_drina_supply_disruption_1993')).toBe(true);
        expect(ids.has('csq_drina_corps_pinned_1993')).toBe(true);
        expect(ids.has('csq_drina_population_resilience_1993')).toBe(true);
    });
});

// ─── Chain 3 — Srebrenica Survives → No Deliberate Force ─────────────────
//
// Chain 3 gates on `srebrenica_enclave_formed = true` AND `flag_not_set:
// srebrenica_fell`. Historical path: enclave forms AND falls, so
// flag_not_set is false → no Chain 3 event fires. Ahistorical path: enclave
// survives.
//
// Canon review note (2026-04-22): `csq_srebrenica_stalemate_1995` must NOT
// grant RBiH +5 international_standing. The only canon-legal upside is the
// non-firing of `srebrenica_genocide_1995`. See
// docs/10_canon/SENSITIVE_HISTORY_DESIGN_GATE.md §L60.

describe('Chain 3 — Srebrenica Survives: historical path fires nothing', () => {
    it('historical source events write the flags consumed by Chain 3 predicates', () => {
        const srebrenicaFalls = EVENT_BY_ID.get('srebrenica_falls_1995');
        const deliberateForce = EVENT_BY_ID.get('nato_deliberate_force_1995');

        expect(srebrenicaFalls?.sets_flags?.srebrenica_fell).toBe(true);
        expect(deliberateForce?.sets_flags?.nato_deliberate_force_occurred).toBe(true);
    });

    it('no Chain 3 csq_ event fires when srebrenica_fell is set (historical)', () => {
        const state = makeChain1State(175, {
            flags: { srebrenica_enclave_formed: true, srebrenica_fell: true },
        });
        evaluateEvents(state, rng, 175, CSQ_EVENTS);
        const fired = state.military.fired_event_ids ?? [];
        expect(fired).not.toContain('csq_srebrenica_stalemate_1995');
        expect(fired).not.toContain('csq_enclave_drain_continues_1995');
        expect(fired).not.toContain('csq_prolonged_war_exhaustion_1995');
    });

    it('csq_prolonged_war_exhaustion_1995 does not fire when Deliberate Force occurred', () => {
        const state = makeChain1State(185, {
            flags: { srebrenica_enclave_formed: true, nato_deliberate_force_occurred: true },
        });
        evaluateEvents(state, rng, 185, CSQ_EVENTS);
        expect(state.military.fired_event_ids).not.toContain('csq_prolonged_war_exhaustion_1995');
    });
});

// SREB-STALEMATE-PREFIRE (ruling §51, §6 panel 2026-11-27): the stalemate chain opens only
// once the scripted fall can no longer fire, the turn after `srebrenica_falls_1995`'s
// window closes, and only while RBiH still holds the enclave town. Before the fix it opened
// at t170 and fired the week before the scripted fall in every hands-off game.
const SREB_HELD = { 'op:srebrenica:srebrenica_2': 'RBiH' };

describe('Chain 3 — SREB-STALEMATE-PREFIRE: the chain waits for the fall\'s window to close', () => {
    it('the stalemate and drain windows open the turn after the scripted fall\'s window closes', () => {
        const fall = EVENT_BY_ID.get('srebrenica_falls_1995')!;
        const stalemate = EVENT_BY_ID.get('csq_srebrenica_stalemate_1995')!;
        const drain = EVENT_BY_ID.get('csq_enclave_drain_continues_1995')!;
        expect(typeof fall.trigger.turn_max).toBe('number');
        expect(stalemate.trigger.turn_min).toBe(fall.trigger.turn_max! + 1);
        expect(drain.trigger.turn_min).toBe(stalemate.trigger.turn_min);
    });

    // Ruling §56: every Chain 3 event that reads "Srebrenica has not fallen" opens only once
    // the scripted fall can no longer fire, and only while RBiH holds the enclave town.
    it('every csq_ event reading flag_not_set srebrenica_fell opens after the fall\'s window and checks srebrenica_2', () => {
        const fall = EVENT_BY_ID.get('srebrenica_falls_1995')!;
        const conds = (c: any): any[] => (c ? [c, ...(c.conditions ?? []).flatMap(conds), ...conds(c.condition)] : []);
        const readers = CSQ_EVENTS.filter(e => conds(e.trigger.condition)
            .some(c => c.type === 'flag_not_set' && c.flag === 'srebrenica_fell'));
        expect(readers.map(e => e.id).sort()).toEqual([
            'csq_alternative_nato_trigger_1995',
            'csq_enclave_held_alt_intervention',
            'csq_prolonged_war_exhaustion_1995',
            'csq_srebrenica_stalemate_1995',
        ]);
        for (const e of readers) {
            // csq_enclave_held_alt_intervention meets the same rule since ZEPA-ALT-PREFIRE (#909).
            expect(e.trigger.turn_min).toBe(fall.trigger.turn_max! + 1);
            expect(conds(e.trigger.condition)).toContainEqual({
                type: 'territory_control', osid: 'op:srebrenica:srebrenica_2', faction: 'RBiH',
            });
        }
    });

    it('inside the fall\'s window neither alternative-path event fires', () => {
        const fall = EVENT_BY_ID.get('srebrenica_falls_1995')!;
        for (const turn of [175, 180, fall.trigger.turn_max!]) {
            const state = makeChain1State(turn, {
                flags: { srebrenica_enclave_formed: true, rrf_deployed: true },
                controllers: SREB_HELD,
            });
            evaluateEvents(state, rng, turn, CSQ_EVENTS);
            expect(state.military.fired_event_ids).not.toContain('csq_prolonged_war_exhaustion_1995');
            expect(state.military.fired_event_ids).not.toContain('csq_alternative_nato_trigger_1995');
        }
    });

    it('inside the fall\'s window the stalemate does not fire, although the enclave has not fallen yet', () => {
        const fall = EVENT_BY_ID.get('srebrenica_falls_1995')!;
        for (const turn of [170, fall.trigger.turn_max!]) {
            const state = makeChain1State(turn, {
                flags: { srebrenica_enclave_formed: true },
                controllers: SREB_HELD,
            });
            evaluateEvents(state, rng, turn, CSQ_EVENTS);
            expect(state.military.fired_event_ids).not.toContain('csq_srebrenica_stalemate_1995');
        }
    });

    it('after the scripted fall (t171) neither chain event fires at t186', () => {
        const state = makeChain1State(186, {
            flags: { srebrenica_enclave_formed: true, srebrenica_fell: true },
            firedEvents: ['srebrenica_falls_1995'],
            controllers: { 'op:srebrenica:srebrenica_2': 'RS' },
        });
        evaluateEvents(state, rng, 186, CSQ_EVENTS);
        expect(state.military.fired_event_ids).not.toContain('csq_srebrenica_stalemate_1995');
        expect(state.military.fired_event_ids).not.toContain('csq_enclave_drain_continues_1995');
    });

    it('an enclave town lost in combat (no scripted fall) does not read as "The Enclave Holds"', () => {
        const state = makeChain1State(186, {
            flags: { srebrenica_enclave_formed: true },
            controllers: { 'op:srebrenica:srebrenica_2': 'RS' },
        });
        evaluateEvents(state, rng, 186, CSQ_EVENTS);
        expect(state.military.fired_event_ids).not.toContain('csq_srebrenica_stalemate_1995');
    });
});

// ZEPA-ALT-PREFIRE + GORAZDE-FELL-NO-WRITER (ruling §60, §6 panel 2026-11-27): "Safe Areas Still
// Standing" is the counterfactual partner of the Žepa fall. Before the fix it fired at t145 in
// every hands-off game, before either scripted fall, and its three fall-flag guards could not be
// set by then (gorazde_fell had no writer at all). It now opens after Srebrenica's fall window
// closes and reads control of the three eastern enclave towns.
const ENCLAVE_TOWNS = ['op:srebrenica:srebrenica_2', 'op:rogatica:zepa_2', 'op:gorazde:gorazde_2'] as const;
const ENCLAVES_HELD = Object.fromEntries(ENCLAVE_TOWNS.map(osid => [osid, 'RBiH']));
const ALT_ID = 'csq_enclave_held_alt_intervention';

function makeEnclaveAltState(turn: number, opts: { controllers?: Record<string, string>; flags?: Record<string, boolean | undefined>; resilience?: number } = {}): GameState {
    // The Srebrenica chain formed in 1992 (srebrenica_enclave_forms_1992), as in every intact run.
    const flags = { srebrenica_enclave_formed: true, ...(opts.flags ?? {}) };
    const state = makeChain1State(turn, { flags, controllers: { ...ENCLAVES_HELD, ...(opts.controllers ?? {}) } });
    const r = opts.resilience ?? 0.5;
    (state.political as any).enclave_resilience = {
        srebrenica: { resilience: r, isolation_turns: 0, hardening_active: false },
        zepa: { resilience: r, isolation_turns: 0, hardening_active: false },
        gorazde: { resilience: r, isolation_turns: 0, hardening_active: false },
    };
    return state;
}

describe('ZEPA-ALT-PREFIRE: "Safe Areas Still Standing" waits for the falls\' windows and reads control', () => {
    const conds = (c: any): any[] => (c ? [c, ...(c.conditions ?? []).flatMap(conds), ...conds(c.condition)] : []);

    it('opens the turn after the Srebrenica fall\'s window closes, once', () => {
        const fall = EVENT_BY_ID.get('srebrenica_falls_1995')!;
        const zepa = EVENT_BY_ID.get('zepa_falls_1995')!;
        const alt = EVENT_BY_ID.get(ALT_ID)!;
        expect(alt.trigger.turn_min).toBe(fall.trigger.turn_max! + 1);
        expect(alt.trigger.turn_min!).toBeGreaterThan(zepa.trigger.turn_min!);
        expect(alt.trigger.turn_max).toBe(188);
        expect(alt.once).toBe(true);
    });

    it('checks RBiH control of all three enclave towns, the OSIDs the falls and anchors use', () => {
        const alt = EVENT_BY_ID.get(ALT_ID)!;
        const all = conds(alt.trigger.condition);
        for (const osid of ENCLAVE_TOWNS) {
            expect(all).toContainEqual({ type: 'territory_control', osid, faction: 'RBiH' });
        }
        expect(conds(EVENT_BY_ID.get('srebrenica_falls_1995')!.trigger.condition))
            .toContainEqual({ type: 'territory_control', osid: ENCLAVE_TOWNS[0], faction: 'RBiH' });
        expect(conds(EVENT_BY_ID.get('zepa_falls_1995')!.trigger.condition))
            .toContainEqual({ type: 'territory_control', osid: ENCLAVE_TOWNS[1], faction: 'RBiH' });
    });

    it('keeps the srebrenica_fell and zepa_fell guards; gorazde_fell is not read (no writer exists)', () => {
        const all = conds(EVENT_BY_ID.get(ALT_ID)!.trigger.condition);
        expect(all).toContainEqual({ type: 'flag_not_set', flag: 'srebrenica_fell' });
        expect(all).toContainEqual({ type: 'flag_not_set', flag: 'zepa_fell' });
        // Red-team round 1: a run whose 1992 enclave chain never formed has no scripted falls;
        // the counterfactual must not fire there (same guard as csq_srebrenica_stalemate_1995).
        expect(all).toContainEqual({ type: 'flag_equals', flag: 'srebrenica_enclave_formed', value: true });
        const readers = ALL_EVENTS.filter(e => JSON.stringify(e.trigger).includes('"gorazde_fell"'));
        expect(readers.map(e => e.id)).toEqual([]);
    });

    it('does not fire at t145 or anywhere inside the falls\' windows, with all three towns held', () => {
        const fall = EVENT_BY_ID.get('srebrenica_falls_1995')!;
        for (const turn of [145, 170, 172, fall.trigger.turn_max!]) {
            const state = makeEnclaveAltState(turn);
            evaluateEvents(state, rng, turn, CSQ_EVENTS);
            expect(state.military.fired_event_ids, `turn ${turn}`).not.toContain(ALT_ID);
        }
    });

    it('fires at t186 when all three towns are held and resilience is above the floor', () => {
        const state = makeEnclaveAltState(186);
        evaluateEvents(state, rng, 186, CSQ_EVENTS);
        expect(state.military.fired_event_ids).toContain(ALT_ID);
        expect(state.military.event_flags?.un_safe_areas_intact).toBe(true);
        expect(state.military.cost_ledger_annotations?.map((a: any) => a.tag)).toContain('un_safe_areas_intact');
    });

    it.each(ENCLAVE_TOWNS)('does not fire at t186 when %s is lost, with no fall flag set', (osid) => {
        const state = makeEnclaveAltState(186, { controllers: { [osid]: 'RS' } });
        evaluateEvents(state, rng, 186, CSQ_EVENTS);
        expect(state.military.fired_event_ids).not.toContain(ALT_ID);
    });

    it('does not fire at t186 after the scripted falls (hands-off path)', () => {
        const state = makeEnclaveAltState(186, {
            flags: { srebrenica_fell: true, zepa_fell: true },
            controllers: { [ENCLAVE_TOWNS[0]]: 'RS', [ENCLAVE_TOWNS[1]]: 'RS' },
        });
        evaluateEvents(state, rng, 186, CSQ_EVENTS);
        expect(state.military.fired_event_ids).not.toContain(ALT_ID);
    });

    it('fires at the window end t188 and not at t189', () => {
        const at188 = makeEnclaveAltState(188);
        evaluateEvents(at188, rng, 188, CSQ_EVENTS);
        expect(at188.military.fired_event_ids).toContain(ALT_ID);
        const at189 = makeEnclaveAltState(189);
        evaluateEvents(at189, rng, 189, CSQ_EVENTS);
        expect(at189.military.fired_event_ids).not.toContain(ALT_ID);
    });

    it.each(['srebrenica_fell', 'zepa_fell'])('does not fire at t186 with all three towns held but %s set', (flag) => {
        const state = makeEnclaveAltState(186, { flags: { [flag]: true } });
        evaluateEvents(state, rng, 186, CSQ_EVENTS);
        expect(state.military.fired_event_ids).not.toContain(ALT_ID);
    });

    it('does not fire at t186 when the Srebrenica enclave chain never formed (no scripted falls possible)', () => {
        const state = makeEnclaveAltState(186, { flags: { srebrenica_enclave_formed: undefined } });
        delete (state.military.event_flags as any).srebrenica_enclave_formed;
        evaluateEvents(state, rng, 186, CSQ_EVENTS);
        expect(state.military.fired_event_ids).not.toContain(ALT_ID);
    });

    it('does not fire at t186 when the resilience mean is at or below the floor', () => {
        const state = makeEnclaveAltState(186, { resilience: 0.2 });
        evaluateEvents(state, rng, 186, CSQ_EVENTS);
        expect(state.military.fired_event_ids).not.toContain(ALT_ID);
    });
});

describe('Chain 3 — Srebrenica Survives: ahistorical path fires chain', () => {
    it('csq_srebrenica_stalemate_1995 fires from w186 when the enclave outlived its scripted fall', () => {
        const state = makeChain1State(186, {
            flags: { srebrenica_enclave_formed: true },
            controllers: SREB_HELD,
        });
        evaluateEvents(state, rng, 186, CSQ_EVENTS);
        expect(state.military.fired_event_ids).toContain('csq_srebrenica_stalemate_1995');
        expect(state.military.event_flags?.srebrenica_stalemate).toBe(true);
    });

    it('csq_srebrenica_stalemate_1995 does NOT grant RBiH +5 international_standing (canon gate)', () => {
        const state = makeChain1State(186, {
            flags: { srebrenica_enclave_formed: true },
            controllers: SREB_HELD,
        });
        evaluateEvents(state, rng, 186, CSQ_EVENTS);
        // Dimension_shift side channel reflects in military.dimension_shifts_log
        // (applyEventEffects pathway). Alternative: inspect CSQ_EVENTS registry.
        const stalemate = CSQ_EVENTS.find(e => e.id === 'csq_srebrenica_stalemate_1995')!;
        const shifts = stalemate.dimension_shifts ?? [];
        const rbihStanding = shifts.find(
            s => s.faction === 'RBiH' && s.dimension === 'international_standing',
        );
        expect(rbihStanding).toBeUndefined();
        // The ONLY dimension shift on stalemate is RS military_credibility -5.
        expect(shifts).toEqual([
            { faction: 'RS', dimension: 'military_credibility', delta: -5 },
        ]);
    });

    it('csq_enclave_drain_continues_1995 requires prior stalemate and pins Drina Corps', () => {
        const withPrior = makeChain1State(187, {
            flags: { srebrenica_enclave_formed: true },
            firedEvents: ['csq_srebrenica_stalemate_1995'],
            controllers: SREB_HELD,
        });
        evaluateEvents(withPrior, rng, 187, CSQ_EVENTS);
        expect(withPrior.military.fired_event_ids).toContain('csq_enclave_drain_continues_1995');
        const restrictions = withPrior.military.event_constraints?.scope_restrictions ?? [];
        const rsBlock = restrictions.find(r =>
            r.faction === 'RS' && r.reason === 'drina_corps_fixed_on_srebrenica_siege',
        );
        expect(rsBlock).toBeDefined();
    });

    it('csq_prolonged_war_exhaustion_1995 fires when both srebrenica_fell and nato_deliberate_force_occurred are unset', () => {
        const state = makeChain1State(186, {
            flags: { srebrenica_enclave_formed: true },
            controllers: SREB_HELD,
        });
        evaluateEvents(state, rng, 186, CSQ_EVENTS);
        expect(state.military.fired_event_ids).toContain('csq_prolonged_war_exhaustion_1995');
        // Three-faction exhaustion: recruitment_modifier 0.80 for each faction
        const mods = state.military.recruitment_modifiers ?? [];
        const rbihMod = mods.find(m => m.faction === 'RBiH' && m.pool_multiplier === 0.80);
        const rsMod = mods.find(m => m.faction === 'RS' && m.pool_multiplier === 0.80);
        const hrhbMod = mods.find(m => m.faction === 'HRHB' && m.pool_multiplier === 0.80);
        expect(rbihMod).toBeDefined();
        expect(rsMod).toBeDefined();
        expect(hrhbMod).toBeDefined();
    });

    it('all four Chain 3 events are present in the loaded registry', () => {
        const ids = new Set(CSQ_EVENTS.map(e => e.id));
        expect(ids.has('csq_srebrenica_stalemate_1995')).toBe(true);
        expect(ids.has('csq_enclave_drain_continues_1995')).toBe(true);
        expect(ids.has('csq_alternative_nato_trigger_1995')).toBe(true);
        expect(ids.has('csq_prolonged_war_exhaustion_1995')).toBe(true);
    });
});

// ─── Chain 2 — Alliance Holds → No Croat-Bosniak War ─────────────────────
//
// Chain 2 gates on `hrhb_political_goal = united_front`. Historical response
// ordering for `hrhb_political_goal` was fixed in the same commit that lands
// this chain: `croat_republic` is now the first response option so the
// `bot_response_logic: 'historical'` path (which picks option A) sets the
// flag to `croat_republic` — the historically-accurate HRHB trajectory —
// and Chain 2 does NOT fire on the historical baseline.

describe('Chain 2 — Alliance Holds: historical path fires nothing', () => {
    it('no Chain 2 csq_ event fires when hrhb_political_goal = croat_republic (historical)', () => {
        const state = makeChain1State(8, { flags: { hrhb_political_goal: 'croat_republic' } });
        evaluateEvents(state, rng, 8, CSQ_EVENTS);
        const fired = state.military.fired_event_ids ?? [];
        expect(fired).not.toContain('csq_joint_operations_agreement_1992');
    });

    it('no Chain 2 csq_ event fires when hrhb_political_goal = strategic_ambiguity', () => {
        const state = makeChain1State(8, { flags: { hrhb_political_goal: 'strategic_ambiguity' } });
        evaluateEvents(state, rng, 8, CSQ_EVENTS);
        expect(state.military.fired_event_ids).not.toContain('csq_joint_operations_agreement_1992');
    });
});

describe('Chain 2 — Alliance Holds: ahistorical path fires chain', () => {
    it('csq_joint_operations_agreement_1992 fires w6-w12 under united_front and locks alliance at 0.50', () => {
        const state = makeChain1State(8, { flags: { hrhb_political_goal: 'united_front' } });
        evaluateEvents(state, rng, 8, CSQ_EVENTS);
        expect(state.military.fired_event_ids).toContain('csq_joint_operations_agreement_1992');
        const locks = state.military.alliance_locks ?? [];
        const floorLock = locks.find(l => l.mode === 'floor' && l.value === 0.50);
        expect(floorLock).toBeDefined();
        expect(state.military.event_flags?.joint_operations_agreement_active).toBe(true);
    });

    it('csq_zagreb_displeasure_1993 fires w30-w50 and reduces HRHB supply + patron', () => {
        const state = makeChain1State(40, {
            flags: { hrhb_political_goal: 'united_front' },
            firedEvents: ['csq_joint_operations_agreement_1992'],
        });
        evaluateEvents(state, rng, 40, CSQ_EVENTS);
        expect(state.military.fired_event_ids).toContain('csq_zagreb_displeasure_1993');
    });

    it('csq_territorial_friction_1993 requires prior joint_ops AND RBiH territory > 30%', () => {
        const belowTerritory = makeChain1State(50, {
            flags: { hrhb_political_goal: 'united_front' },
            firedEvents: ['csq_joint_operations_agreement_1992'],
            rsTerritoryShare: 0.80, // → RBiH share ≈ 20%, below threshold
        });
        evaluateEvents(belowTerritory, rng, 50, CSQ_EVENTS);
        expect(belowTerritory.military.fired_event_ids).not.toContain('csq_territorial_friction_1993');

        const aboveTerritory = makeChain1State(50, {
            flags: { hrhb_political_goal: 'united_front' },
            firedEvents: ['csq_joint_operations_agreement_1992'],
            rsTerritoryShare: 0.50, // → RBiH share = 50%, above threshold
        });
        evaluateEvents(aboveTerritory, rng, 50, CSQ_EVENTS);
        expect(aboveTerritory.military.fired_event_ids).toContain('csq_territorial_friction_1993');
    });

    it('csq_federation_early_1994 requires prior joint_ops AND alliance > 0.40', () => {
        const state = makeChain1State(80, {
            flags: { hrhb_political_goal: 'united_front' },
            firedEvents: ['csq_joint_operations_agreement_1992'],
        });
        // Bump alliance above 0.40 for the condition gate
        (state.political as any).war_alliance_rbih_hrhb = 0.60;
        evaluateEvents(state, rng, 80, CSQ_EVENTS);
        expect(state.military.fired_event_ids).toContain('csq_federation_early_1994');
        expect(state.military.event_flags?.federation_formed_early).toBe(true);
    });

    it('csq_joint_offensive_1994 requires prior csq_federation_early_1994', () => {
        const noPrior = makeChain1State(90, { flags: { hrhb_political_goal: 'united_front' } });
        evaluateEvents(noPrior, rng, 90, CSQ_EVENTS);
        expect(noPrior.military.fired_event_ids).not.toContain('csq_joint_offensive_1994');

        const withPrior = makeChain1State(90, {
            flags: { hrhb_political_goal: 'united_front' },
            firedEvents: ['csq_joint_operations_agreement_1992', 'csq_federation_early_1994'],
        });
        evaluateEvents(withPrior, rng, 90, CSQ_EVENTS);
        expect(withPrior.military.fired_event_ids).toContain('csq_joint_offensive_1994');
        const mods = withPrior.military.event_aggression_modifiers ?? [];
        const rbihMod = mods.find(m => m.faction === 'RBiH' && m.delta === 0.10);
        const hrhbMod = mods.find(m => m.faction === 'HRHB' && m.delta === 0.10);
        expect(rbihMod).toBeDefined();
        expect(hrhbMod).toBeDefined();
    });

    it('all five Chain 2 events are present in the loaded registry', () => {
        const ids = new Set(CSQ_EVENTS.map(e => e.id));
        expect(ids.has('csq_joint_operations_agreement_1992')).toBe(true);
        expect(ids.has('csq_zagreb_displeasure_1993')).toBe(true);
        expect(ids.has('csq_territorial_friction_1993')).toBe(true);
        expect(ids.has('csq_federation_early_1994')).toBe(true);
        expect(ids.has('csq_joint_offensive_1994')).toBe(true);
    });
});

describe('hrhb_political_goal historical ordering fix', () => {
    it('croat_republic is the FIRST response option (so bot_response_logic: historical picks it)', () => {
        // The base event lives in war_1992.json, not consequences.json. Pull it
        // out of the full loader registry to assert the fix landed.
        const event = ALL_EVENTS.find(e => e.id === 'hrhb_political_goal');
        expect(event).toBeDefined();
        expect(event?.response_options?.[0]?.id).toBe('croat_republic');
    });
});

// ─── Issue #9 — csq_hvo_central_bosnia_offensive_1993 (the Ahmići massacre card) ──────
//
// History of this block: a 2026-04-23 design consult gave the massacre card HRHB morale +15,
// cohesion +10, aggression +0.25 and the central-Bosnia objective shift to "un-stick HVO
// brigades idle at morale 0". The P2 bright-line panel (2026-11-16; eight seats, unanimous)
// found that premise stale (no HRHB brigade was below morale 15 at any turn t40-80; the
// aggression modifier has no reader) and the buffs a reward for an atrocity (Ring 3 #4; the
// dimension shifts netted HRHB +1.75 on its own score). Now the massacre card carries only
// costs: the alliance rupture (-1, ceiling 0.0 for 60 turns), the record flags and HRHB
// international standing -15. The objective shift moved, unchanged, to the separate
// non-atrocity consequence csq_hvo_april_1993_offensive_orders (t53, "Mostar's Orders").

/**
 * Lane C s45 (8-seat sitting, 8/8 GO): the massacre card shares the Ahmići card's window from
 * the war's onset and its map and flag gates (HRHB holds op:vitez:vitez_2; hvo_arbih_tensions_rising).
 * This arms those for a war recorded at `onset`.
 */
function armAhmiciCard(state: GameState, onset: number): void {
    state.military.event_last_fired_turn = { ...(state.military.event_last_fired_turn ?? {}), croat_bosniak_war_begins_1993: onset };
    state.military.event_flags = { ...(state.military.event_flags ?? {}), hvo_arbih_tensions_rising: true };
    (state.political.political_controllers as Record<string, string>)['op:vitez:vitez_2'] = 'HRHB';
}

describe('Issue #9 — csq_hvo_central_bosnia_offensive_1993', () => {
    it('does NOT fire before w54', () => {
        const state = makeChain1State(53, { flags: { hrhb_political_goal: 'croat_republic' } });
        evaluateEvents(state, rng, 53, CSQ_EVENTS);
        expect(state.military.fired_event_ids).not.toContain('csq_hvo_central_bosnia_offensive_1993');
    });

    it('does NOT fire when hrhb_political_goal is united_front', () => {
        const state = makeChain1State(52, { flags: { hrhb_political_goal: 'united_front' } });
        evaluateEvents(state, rng, 52, CSQ_EVENTS);
        expect(state.military.fired_event_ids).not.toContain('csq_hvo_central_bosnia_offensive_1993');
    });

    // B5 Ahmići gate (2026-11-16): the consequence fires only once the 1993 Croat-Bosniak war has
    // begun and the alliance is below ALLIED_THRESHOLD (0.2), as ahmici_massacre_1993 already
    // requires. A President who kept the alliance is no longer railroaded into it by a week-3 flag.
    it('does NOT fire while the alliance holds (no 1993 war, alliance above 0.2)', () => {
        const state = makeChain1State(54, { flags: { hrhb_political_goal: 'croat_republic' } });
        state.political.war_alliance_rbih_hrhb = 0.4;
        evaluateEvents(state, rng, 54, CSQ_EVENTS);
        expect(state.military.fired_event_ids).not.toContain('csq_hvo_central_bosnia_offensive_1993');
    });

    it('does NOT fire before the 1993 war event, even with a broken alliance', () => {
        const state = makeChain1State(54, { flags: { hrhb_political_goal: 'croat_republic' } });
        state.political.war_alliance_rbih_hrhb = -0.5;
        evaluateEvents(state, rng, 54, CSQ_EVENTS);
        expect(state.military.fired_event_ids).not.toContain('csq_hvo_central_bosnia_offensive_1993');
    });

    it('fires at w54 under croat_republic and carries only costs (P2)', () => {
        const state = makeChain1State(54, {
            flags: { hrhb_political_goal: 'croat_republic' },
            firedEvents: ['croat_bosniak_war_begins_1993'],
        });
        armAhmiciCard(state, 43);
        state.political.war_alliance_rbih_hrhb = -0.5;
        evaluateEvents(state, rng, 54, CSQ_EVENTS);
        expect(state.military.fired_event_ids).toContain('csq_hvo_central_bosnia_offensive_1993');
        expect(state.military.fired_event_ids).not.toContain('csq_alliance_holds_past_w35');
        expect(state.military.event_flags?.hvo_arbih_war_active).toBe(true);
        expect(state.military.event_flags?.ahmici_1993).toBe(true);
        expect(state.political.war_alliance_rbih_hrhb).toBeLessThanOrEqual(HOSTILE_THRESHOLD);
        expect(isRbihHrhbAtWar(state)).toBe(true);
        expect(isRbihHrhbCombatEnabled(state)).toBe(true);

        // alliance_lock ceiling 0.0 at duration 60
        const locks = state.military.alliance_locks ?? [];
        const ceilingLock = locks.find(l => l.mode === 'ceiling' && l.value === 0.0);
        expect(ceilingLock).toBeDefined();
        expect(ceilingLock?.expires_turn).toBe(114);

        // No perpetrator buff and no objective shift on the massacre turn.
        expect(state.military.event_aggression_modifiers ?? []).toEqual([]);
        expect(state.military.bot_priority_shifts ?? []).toEqual([]);
    });

    it('the massacre card gives no faction a positive delta (atrocity is never rewarded)', () => {
        const def = CSQ_EVENTS.find(e => e.id === 'csq_hvo_central_bosnia_offensive_1993')!;
        // Allowlist (engine seat, P2 round 2): only the rupture itself and narrative may appear.
        const allowedKinds = new Set(['alliance_change', 'alliance_lock', 'narrative']);
        for (const effect of def.effects ?? []) {
            expect(allowedKinds.has(effect.kind), effect.kind).toBe(true);
        }
        for (const shift of def.dimension_shifts ?? []) {
            expect(shift.delta, `${shift.faction}.${shift.dimension}`).toBeLessThan(0);
        }
    });
});

describe('P2 — csq_hvo_april_1993_offensive_orders (Mostar\'s orders, no atrocity)', () => {
    const ORDERS = 'csq_hvo_april_1993_offensive_orders';
    const AHMICI = 'csq_hvo_central_bosnia_offensive_1993';

    it('fires at t53 in the war under croat_republic and carries the central-Bosnia objective shift', () => {
        const state = makeChain1State(53, {
            flags: { hrhb_political_goal: 'croat_republic' },
            firedEvents: ['croat_bosniak_war_begins_1993'],
        });
        state.political.war_alliance_rbih_hrhb = -0.5;
        evaluateEvents(state, rng, 53, CSQ_EVENTS);
        expect(state.military.fired_event_ids).toContain(ORDERS);
        expect(state.military.fired_event_ids).not.toContain(AHMICI);
        expect(state.military.event_flags?.hvo_arbih_war_active).toBe(true);
        expect(state.military.event_flags?.ahmici_1993).toBeUndefined();
        const shift = (state.military.bot_priority_shifts ?? []).find(s => s.faction === 'HRHB');
        expect(shift?.add_objectives).toEqual(
            expect.arrayContaining(['vitez', 'busovaca', 'novi_travnik', 'gornji_vakuf', 'prozor', 'kiseljak', 'travnik', 'kakanj', 'fojnica', 'mostar']),
        );
        expect(shift?.expires_turn).toBe(68); // 53 + 15, the same expiry as before
        // The readiness lift of Mostar's April orders (B2-minus, P2 round 2).
        const orders = CSQ_EVENTS.find(e => e.id === ORDERS)!;
        expect(orders.effects).toEqual(expect.arrayContaining([
            expect.objectContaining({ kind: 'morale_change', faction: 'HRHB', delta: 15 }),
            expect.objectContaining({ kind: 'cohesion_change', faction: 'HRHB', delta: 10 }),
        ]));
    });

    it('does not fire when the HVO leadership chose to evacuate or federate (H6)', () => {
        for (const choice of ['evacuate', 'federate_early']) {
            const state = makeChain1State(53, {
                flags: { hrhb_political_goal: 'croat_republic', hrhb_central_bosnia_defense: choice },
                firedEvents: ['croat_bosniak_war_begins_1993'],
            });
            state.political.war_alliance_rbih_hrhb = -0.5;
            evaluateEvents(state, rng, 53, CSQ_EVENTS);
            expect(state.military.fired_event_ids, choice).not.toContain(ORDERS);
        }
    });

    it('is independent of the massacre: neither trigger reads the other, and they never share a turn or mutex', () => {
        const orders = CSQ_EVENTS.find(e => e.id === ORDERS)!;
        const ahmici = CSQ_EVENTS.find(e => e.id === AHMICI)!;
        const text = (d: unknown) => JSON.stringify((d as { trigger: unknown }).trigger);
        expect(text(orders)).not.toMatch(/ahmici/);
        expect(text(ahmici)).not.toContain(ORDERS);
        expect(orders.mutex_group).toBeUndefined();
        expect(orders.trigger.turn_max).toBeLessThan(ahmici.trigger.turn_min!);
    });
});

describe('Issue #9 (cont.) — rupture stays combat-enabled', () => {
    it('keeps the rupture combat-enabled after the same-turn alliance update', () => {
        const state = makeChain1State(54, {
            flags: { hrhb_political_goal: 'croat_republic' },
            firedEvents: ['croat_bosniak_war_begins_1993'],
        });
        armAhmiciCard(state, 43);
        state.political.war_alliance_rbih_hrhb = 0.1;
        evaluateEvents(state, rng, 54, CSQ_EVENTS);
        const report = updateAllianceValue(state);

        expect(state.military.fired_event_ids).not.toContain('csq_alliance_holds_past_w35');
        expect(report.new_value).toBeLessThanOrEqual(HOSTILE_THRESHOLD);
        expect(state.political.war_alliance_rbih_hrhb).toBeLessThanOrEqual(HOSTILE_THRESHOLD);
        expect(isRbihHrhbCombatEnabled(state)).toBe(true);
    });

    it('is present in the loaded registry', () => {
        const ids = new Set(CSQ_EVENTS.map(e => e.id));
        expect(ids.has('csq_hvo_central_bosnia_offensive_1993')).toBe(true);
    });
});

// ─── Ahmići windows and H6 (§6 panel, 2026-11-16) ─────────────────────────────
// The massacre card fires from t54 (Ahmići week) inside the Ahmići card's onset window (lane C
// s45: [max(54, onset+1), onset+16]), never after H6 evacuate/federate_early;
// Mostar's orders reach a war recorded the same week (same_turn_requires_events). Neither
// trigger reads the other (the cross-reference was rejected).
describe('Ahmići windows and the H6 exclusions', () => {
    const ORDERS = 'csq_hvo_april_1993_offensive_orders';
    const AHMICI = 'csq_hvo_central_bosnia_offensive_1993';
    const WAR = 'croat_bosniak_war_begins_1993';
    const registry = ALL_EVENTS.filter(e => e.id === ORDERS || e.id === AHMICI || e.id === WAR);

    /** Runs turns 53..56 from a state where the war was recorded at `warTurn` (or fires at 53). */
    function play(warTurn: number, h6?: string): { orders?: number; ahmici?: number } {
        const flags: Record<string, string> = { hrhb_political_goal: 'croat_republic' };
        if (h6) flags.hrhb_central_bosnia_defense = h6;
        const preFired = warTurn < 53;
        const state = makeChain1State(53, { flags, firedEvents: preFired ? [WAR] : [] });
        state.military.event_fire_counts = preFired ? { [WAR]: 1 } : {};
        armAhmiciCard(state, warTurn);
        if (!preFired) state.military.event_last_fired_turn = {};
        // The war event is pressure-gated; seed readiness so it fires on its recorded turn.
        state.military.event_readiness = { [WAR]: 10 };
        // A war recorded at 53 fires in the primary pass (alliance below 0.1); a later war is not yet due.
        state.political.war_alliance_rbih_hrhb = warTurn <= 53 ? 0.05 : 0.15;
        if (preFired) state.political.war_alliance_rbih_hrhb = -0.5;
        const firedAt: { orders?: number; ahmici?: number } = {};
        for (let turn = 53; turn <= 56; turn++) {
            state.meta.turn = turn;
            if (turn === warTurn && warTurn > 53) state.political.war_alliance_rbih_hrhb = 0.05;
            evaluateEvents(state, rng, turn, registry);
            const ids = state.military.fired_event_ids ?? [];
            if (firedAt.orders == null && ids.includes(ORDERS)) firedAt.orders = turn;
            if (firedAt.ahmici == null && ids.includes(AHMICI)) firedAt.ahmici = turn;
        }
        return firedAt;
    }

    it('a war recorded before t53: orders at t53, massacre at t54', () => {
        for (const h6 of [undefined, 'defend', 'breakout']) {
            expect(play(49, h6), String(h6)).toEqual({ orders: 53, ahmici: 54 });
        }
    });

    it('a war recorded at t53: the orders reach it the same week, massacre at t54', () => {
        expect(play(53)).toEqual({ orders: 53, ahmici: 54 });
    });

    it('a war recorded at t54 or later gets the massacre card the week after its onset, not the dated orders', () => {
        // Lane C s45: the card's text is date-free (the date is in the record register), so it
        // follows the onset like the Ahmići card. Mostar's t53 orders keep their dated window
        // (registered as the same class, not built here).
        expect(play(54)).toEqual({ ahmici: 55 });
        expect(play(55)).toEqual({ ahmici: 56 });
    });

    it('H6 evacuate or federate_early withholds both cards', () => {
        for (const h6 of ['evacuate', 'federate_early']) expect(play(49, h6), h6).toEqual({});
    });

    it('ahmici_massacre_1993 is withheld after H6 evacuate or federate_early, kept otherwise', () => {
        const card = ALL_EVENTS.find(e => e.id === 'ahmici_massacre_1993')!;
        const base = (h6?: string) => {
            const s = makeChain1State(60, {
                flags: { hvo_arbih_tensions_rising: true, ...(h6 ? { hrhb_central_bosnia_defense: h6 } : {}) },
                firedEvents: [WAR],
            });
            // AH-1: the Ahmići window runs from the war's onset; this war was recorded at t55.
            s.military.event_last_fired_turn = { [WAR]: 55 };
            (s.political.political_controllers as Record<string, string>)['op:vitez:vitez_2'] = 'HRHB';
            return s;
        };
        const fires = (h6?: string) => {
            const s = base(h6);
            evaluateEvents(s, rng, 60, [card]);
            return (s.military.fired_event_ids ?? []).includes(card.id);
        };
        expect(fires()).toBe(true);
        expect(fires('breakout')).toBe(true);
        expect(fires('evacuate')).toBe(false);
        expect(fires('federate_early')).toBe(false);
    });

    it('a late war (recorded after t54) books the Ahmići war crimes and its consequence card in the same week', () => {
        // Red-team condition (§6 panel): narrowing the consequence window must not let a later war
        // escape the record. ahmici_massacre_1993 keeps its war_crimes_delta 3; since AH-1 its window
        // runs from the war's onset, [max(54, onset+1), onset+16] (this war was recorded at t60).
        const card = ALL_EVENTS.find(e => e.id === 'ahmici_massacre_1993')!;
        const consequence = ALL_EVENTS.find(e => e.id === AHMICI)!;
        const s = makeChain1State(68, {
            flags: { hvo_arbih_tensions_rising: true, hrhb_political_goal: 'croat_republic' },
            firedEvents: [WAR],
        });
        s.military.event_fire_counts = { [WAR]: 1 };
        s.military.event_last_fired_turn = { [WAR]: 60 };
        s.political.war_alliance_rbih_hrhb = -0.5;
        (s.political.political_controllers as Record<string, string>)['op:vitez:vitez_2'] = 'HRHB';
        evaluateEvents(s, rng, 68, [card, consequence]);
        const fired = s.military.fired_event_ids ?? [];
        expect(fired).toContain('ahmici_massacre_1993');
        expect(fired).toContain(AHMICI);
        expect((s.military.negotiation as any).capital.HRHB.war_crimes_events).toBe(3);
    });
});