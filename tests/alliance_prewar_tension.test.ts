/**
 * O1 AWWV_ALLIANCE_PREWAR_TENSION (engine audit 14, rulings §564): the pre-war tension store.
 * Design: AWWV-coordination evidence/engine_audit_12/onset_design.md §2, §7.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
    ALLIANCE_FLOOR_BEFORE_WAR,
    ALLIED_THRESHOLD,
    ensureRbihHrhbState,
    updateAllianceValue,
} from '../src/sim/early_war/alliance_update.js';
import {
    isAlliancePrewarTensionEnabled,
    PREWAR_RELEASE_METER_FLOOR,
    setAlliancePrewarTensionOverride,
    stepPrewarTension,
} from '../src/sim/early_war/alliance_prewar_tension.js';
import { applyEventEffects } from '../src/sim/events/apply_effects.js';
import { evaluateCondition } from '../src/sim/events/event_types.js';
import type { GameState } from '../src/state/game_state.js';
import { CURRENT_SCHEMA_VERSION } from '../src/state/game_state.js';
import { validateGameStateShape } from '../src/state/validateGameState.js';

function shapeErrors(state: unknown): string[] {
    const r = validateGameStateShape(state);
    return r.ok ? [] : r.errors;
}

/** Minimal state; earliest war turn 40 (the default). patron 0.6 => drag 0.0108, appeasement 0.003. */
function makeState(allianceValue: number, turn: number, patronCommitment = 0.6): GameState {
    const state = {
        schema_version: CURRENT_SCHEMA_VERSION,
        meta: { turn, seed: 'prewar-tension-test', phase: 'war', referendum_held: true, war_start_turn: 1 },
        factions: [
            { id: 'RBiH', profile: { authority: 50, legitimacy: 50, control: 50, logistics: 50, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [], declared: false, declaration_turn: null },
            { id: 'RS', profile: { authority: 50, legitimacy: 50, control: 50, logistics: 50, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [], declared: true, declaration_turn: 1 },
            {
                id: 'HRHB', profile: { authority: 50, legitimacy: 50, control: 50, logistics: 50, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [], declared: true, declaration_turn: 2,
                patron_state: { material_support_level: 0.5, diplomatic_isolation: 0.2, constraint_severity: 0.3, patron_commitment: patronCommitment, last_updated: 5 },
            },
        ],
        political: { war_alliance_rbih_hrhb: allianceValue } as any,
        military: { formations: {}, front_segments: {}, front_posture: {}, front_posture_regions: {}, front_pressure: {}, militia_pools: {} } as any,
    } as unknown as GameState;
    ensureRbihHrhbState(state);
    return state;
}

function runTurns(state: GameState, fromTurn: number, toTurn: number, perTurn?: (t: number) => void): number[] {
    const deltas: number[] = [];
    for (let t = fromTurn; t <= toTurn; t++) {
        state.meta.turn = t;
        perTurn?.(t);
        deltas.push(updateAllianceValue(state).delta);
    }
    return deltas;
}

afterEach(() => setAlliancePrewarTensionOverride(null));

describe('O1 flag', () => {
    it('is default ON (§566 flip) and reads the env', () => {
        const prev = process.env.AWWV_ALLIANCE_PREWAR_TENSION;
        delete process.env.AWWV_ALLIANCE_PREWAR_TENSION;
        expect(isAlliancePrewarTensionEnabled()).toBe(true);
        process.env.AWWV_ALLIANCE_PREWAR_TENSION = '0';
        expect(isAlliancePrewarTensionEnabled()).toBe(false);
        process.env.AWWV_ALLIANCE_PREWAR_TENSION = 'off';
        expect(isAlliancePrewarTensionEnabled()).toBe(false);
        process.env.AWWV_ALLIANCE_PREWAR_TENSION = '1';
        expect(isAlliancePrewarTensionEnabled()).toBe(true);
        if (prev === undefined) delete process.env.AWWV_ALLIANCE_PREWAR_TENSION;
        else process.env.AWWV_ALLIANCE_PREWAR_TENSION = prev;
    });

    it('the release floor is ALLIED_THRESHOLD + 0.02', () => {
        expect(PREWAR_RELEASE_METER_FLOOR).toBeCloseTo(ALLIED_THRESHOLD + 0.02, 12);
    });
});

describe('O1 OFF is the pre-fix clamp, byte-equal', () => {
    it('re-clamps an event drop to 0.40 and never writes the store', () => {
        setAlliancePrewarTensionOverride(false);
        const off = makeState(0.40, 11);
        runTurns(off, 11, 22);
        off.political.war_alliance_rbih_hrhb = 0.30; // an event drop (Prozor -0.10)
        runTurns(off, 23, 30);
        expect(off.political.war_alliance_rbih_hrhb).toBe(ALLIANCE_FLOOR_BEFORE_WAR);
        expect('prewar_tension' in off.political.rbih_hrhb_state!).toBe(false);
    });

    it('ON equals OFF while the meter stays above the force floor (store aside)', () => {
        setAlliancePrewarTensionOverride(false);
        const off = makeState(0.75, 1, 0.1);
        runTurns(off, 1, 10);
        setAlliancePrewarTensionOverride(true);
        const on = makeState(0.75, 1, 0.1);
        runTurns(on, 1, 10);
        expect(on.political.war_alliance_rbih_hrhb).toBe(off.political.war_alliance_rbih_hrhb);
        expect('prewar_tension' in on.political.rbih_hrhb_state!).toBe(false);
    });
});

describe('O1 ON', () => {
    it('conservation: the store holds exactly what the OFF clamp discards', () => {
        setAlliancePrewarTensionOverride(false);
        const off = makeState(0.42, 11);
        let discarded = 0;
        for (let t = 11; t <= 39; t++) {
            off.meta.turn = t;
            const prev = off.political.war_alliance_rbih_hrhb!;
            const r = updateAllianceValue(off);
            discarded += r.new_value - (prev + r.delta);
        }
        setAlliancePrewarTensionOverride(true);
        const on = makeState(0.42, 11);
        runTurns(on, 11, 39);
        expect(on.political.war_alliance_rbih_hrhb).toBe(off.political.war_alliance_rbih_hrhb);
        expect(discarded).toBeGreaterThan(0.1);
        expect(on.political.rbih_hrhb_state!.prewar_tension!).toBeCloseTo(discarded, 12);
    });

    it('conservation: meter - store moves by exactly the structural delta, with drops and releases', () => {
        setAlliancePrewarTensionOverride(true);
        const s = makeState(0.45, 11);
        const effective = () => s.political.war_alliance_rbih_hrhb! - (s.political.rbih_hrhb_state!.prewar_tension ?? 0);
        let expected = effective();
        for (let t = 11; t <= 39; t++) {
            s.meta.turn = t;
            if (t === 23) { s.political.war_alliance_rbih_hrhb! -= 0.10; expected -= 0.10; }
            if (t === 30) {
                const before = effective();
                applyEventEffects(s, [{ kind: 'alliance_tension_release', share: 0.5, max: 0.05 }]);
                expect(effective()).toBeCloseTo(before, 12);
            }
            const r = updateAllianceValue(s);
            expected += r.delta;
            expect(effective()).toBeCloseTo(expected, 12);
        }
    });

    it('an event drop below 0.40 sticks (the forces cannot lower it further)', () => {
        setAlliancePrewarTensionOverride(true);
        const s = makeState(0.40, 22);
        runTurns(s, 11, 22);
        const storeBefore = s.political.rbih_hrhb_state!.prewar_tension!;
        s.political.war_alliance_rbih_hrhb = 0.30;
        runTurns(s, 23, 30);
        expect(s.political.war_alliance_rbih_hrhb).toBe(0.30);
        expect(s.political.rbih_hrhb_state!.prewar_tension!).toBeGreaterThan(storeBefore);
    });

    it('a positive structural delta drains the store first, then raises the meter', () => {
        const d = stepPrewarTension(0.40, 0.01, 0.025, 0.40);
        expect(d.value).toBe(0.40);
        expect(d.tension).toBeCloseTo(0.015, 12);
        expect(d.stored).toBe(0);
        expect(d.drained).toBe(0.01);
        const r = stepPrewarTension(0.30, 0.03, 0.02, 0.40);
        expect(r.value).toBeCloseTo(0.31, 12);
        expect(r.tension).toBe(0);
        expect(r.drained).toBe(0.02);
        setAlliancePrewarTensionOverride(true);
        const s = makeState(0.40, 15, 0); // patron 0 => net +0.003 per turn
        s.political.rbih_hrhb_state!.prewar_tension = 0.004;
        runTurns(s, 15, 15);
        expect(s.political.war_alliance_rbih_hrhb).toBe(0.40);
        expect(s.political.rbih_hrhb_state!.prewar_tension).toBeCloseTo(0.001, 12);
        runTurns(s, 16, 16);
        expect(s.political.rbih_hrhb_state!.prewar_tension).toBe(0);
        expect(s.political.war_alliance_rbih_hrhb).toBeCloseTo(0.402, 12);
    });

    it('the release is min(max, share x store) and bounded at 0.22 before the earliest turn', () => {
        setAlliancePrewarTensionOverride(true);
        const s = makeState(0.40, 29);
        s.political.rbih_hrhb_state!.prewar_tension = 0.40;
        applyEventEffects(s, [{ kind: 'alliance_tension_release', share: 0.10, max: 0.03 }]);
        expect(s.political.war_alliance_rbih_hrhb).toBeCloseTo(0.37, 12);
        expect(s.political.rbih_hrhb_state!.prewar_tension).toBeCloseTo(0.37, 12);
        applyEventEffects(s, [{ kind: 'alliance_tension_release', share: 1.0, max: 0.5 }]);
        expect(s.political.war_alliance_rbih_hrhb).toBeCloseTo(PREWAR_RELEASE_METER_FLOOR, 12);
        expect(s.political.rbih_hrhb_state!.prewar_tension).toBeCloseTo(0.22, 12);
        // From the earliest turn the pre-war bound no longer applies.
        s.meta.turn = 41;
        applyEventEffects(s, [{ kind: 'alliance_tension_release', share: 1.0, max: 0.08 }]);
        expect(s.political.war_alliance_rbih_hrhb).toBeCloseTo(0.14, 12);
        expect(s.political.rbih_hrhb_state!.prewar_tension).toBeCloseTo(0.14, 12);
    });

    it('a release with an empty store is a no-op', () => {
        setAlliancePrewarTensionOverride(false);
        const s = makeState(0.40, 29);
        applyEventEffects(s, [{ kind: 'alliance_tension_release', share: 1, max: 0.1 }]);
        expect(s.political.war_alliance_rbih_hrhb).toBe(0.40);
        expect('prewar_tension' in s.political.rbih_hrhb_state!).toBe(false);
    });

    it('the condition alliance_tension_above reads the store (absent = 0)', () => {
        const s = makeState(0.40, 29);
        expect(evaluateCondition({ type: 'alliance_tension_above', value: 0 }, s)).toBe(false);
        s.political.rbih_hrhb_state!.prewar_tension = 0.2;
        expect(evaluateCondition({ type: 'alliance_tension_above', value: 0.15 }, s)).toBe(true);
        expect(evaluateCondition({ type: 'alliance_tension_above', value: 0.2 }, s)).toBe(false);
    });

    it('from the earliest turn the forces act on the meter directly and the store is kept', () => {
        setAlliancePrewarTensionOverride(true);
        const s = makeState(0.40, 39);
        s.political.rbih_hrhb_state!.prewar_tension = 0.3;
        runTurns(s, 40, 40);
        expect(s.political.war_alliance_rbih_hrhb!).toBeLessThan(0.40);
        expect(s.political.rbih_hrhb_state!.prewar_tension).toBe(0.3);
    });

    it('the store is cleared when the war starts', () => {
        setAlliancePrewarTensionOverride(true);
        const s = makeState(0.005, 41);
        s.political.rbih_hrhb_state!.prewar_tension = 0.3;
        runTurns(s, 41, 41);
        expect(s.political.rbih_hrhb_state!.war_started_turn).toBe(41);
        expect('prewar_tension' in s.political.rbih_hrhb_state!).toBe(false);
    });
});

describe('O1 saves', () => {
    it('an old save without the field validates and updates (absent = 0)', () => {
        setAlliancePrewarTensionOverride(true);
        const s = makeState(0.40, 20);
        expect('prewar_tension' in s.political.rbih_hrhb_state!).toBe(false);
        const errs = shapeErrors(s).filter((e) => e.includes('prewar_tension'));
        expect(errs).toEqual([]);
        runTurns(s, 20, 20);
        expect(s.political.rbih_hrhb_state!.prewar_tension!).toBeGreaterThan(0);
    });

    it('the validator rejects a negative or non-finite store', () => {
        const s = makeState(0.40, 20);
        s.political.rbih_hrhb_state!.prewar_tension = -0.1;
        expect(shapeErrors(s).some((e) => e.includes('prewar_tension'))).toBe(true);
        s.political.rbih_hrhb_state!.prewar_tension = Number.NaN;
        expect(shapeErrors(s).some((e) => e.includes('prewar_tension'))).toBe(true);
    });
});
