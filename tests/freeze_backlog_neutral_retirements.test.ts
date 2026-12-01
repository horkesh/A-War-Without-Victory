/**
 * Freeze backlog, lane A: hash-neutral retirements (rulings §1, §6, §134.2).
 *
 * - F1i-5: the IVP Sarajevo visibility no longer reads `sarajevo_tunnel_operational`.
 *   Nothing in src writes that flag, so the x0.7 branch never ran on a new game.
 *   Wiring `isTunnelActive()` instead was refused (§134.2b): it would switch on an
 *   unmeasured effect before the freeze.
 * - S4: the three early-war steps the turn pipeline never runs are retired
 *   (`minority-militia-decay`, `early-war-bot-posture`, `minority-erosion`). The
 *   pipeline runs only the six bottom-up steps of `earlyWarPhases`
 *   (turn_pipeline.ts), and no shipped scenario sets `bottom_up`.
 * - `jan1993_start.json`, `jan_93/control.json` and their two generators are
 *   retired: 1.0 has one start, April 1992 (§1). No src or test reader.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GameState, SarajevoState } from '../src/state/game_state.js';
import {
    SARAJEVO_VISIBILITY_RATE,
    ensureInternationalVisibilityPressure,
    updateInternationalVisibilityPressure,
} from '../src/state/patron_pressure.js';
import { earlyWarPhases } from '../src/sim/turn_phases/early_war_phases.js';

function makeIvpState(tunnelFlag: boolean | undefined): GameState {
    const military: Record<string, unknown> = { formations: {}, militia_pools: {} };
    if (tunnelFlag !== undefined) military.sarajevo_tunnel_operational = tunnelFlag;
    return {
        schema_version: 1,
        meta: { turn: 60, seed: 'f1i5' },
        factions: [],
        military,
        political: {},
        displacement: {},
    } as unknown as GameState;
}

const SARAJEVO: SarajevoState = {
    mun_id: '10529',
    settlement_ids: [],
    siege_status: 'BESIEGED',
    siege_duration: 40,
    external_supply: 0,
    internal_supply: 0,
    siege_intensity: 0.8,
    international_focus: 1,
    humanitarian_pressure: 0.2,
    last_updated_turn: 60,
};

describe('F1i-5: the dead tunnel read in the IVP is retired', () => {
    it('Sarajevo siege visibility is the same with the tunnel flag true, false or absent', () => {
        const readings = [true, false, undefined].map((flag) => {
            const state = makeIvpState(flag);
            ensureInternationalVisibilityPressure(state);
            return updateInternationalVisibilityPressure(state, SARAJEVO, 0).sarajevo_siege_visibility;
        });
        expect(readings[0]).toBe(readings[1]);
        expect(readings[1]).toBe(readings[2]);
        expect(readings[0]).toBeCloseTo(0.8 * SARAJEVO_VISIBILITY_RATE, 12);
    });
});

describe('S4: the three early-war steps the pipeline never runs are retired', () => {
    it('earlyWarPhases no longer registers them', () => {
        const names = earlyWarPhases.map((step) => step.name);
        expect(names).not.toContain('minority-militia-decay');
        expect(names).not.toContain('early-war-bot-posture');
        expect(names).not.toContain('minority-erosion');
    });

    it('their modules are gone', () => {
        for (const file of [
            'src/sim/early_war/minority_militia_decay.ts',
            'src/sim/early_war/bot_early_war.ts',
            'src/sim/early_war/minority_erosion.ts',
        ]) {
            expect(existsSync(resolve(file)), file).toBe(false);
        }
    });
});

describe('jan1993 start data and its generators are retired (one start at 1.0)', () => {
    it('the files are gone', () => {
        for (const file of [
            'data/scenarios/jan1993_start.json',
            'data/scenarios/jan_93/control.json',
            'tools/generate_jan93_scenario_full.ts',
            'tools/generate_control_json.ts',
        ]) {
            expect(existsSync(resolve(file)), file).toBe(false);
        }
    });
});
