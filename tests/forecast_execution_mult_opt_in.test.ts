/**
 * FORECAST-IGNORES-EXECUTION-MULT (§258, opt-in): the planning readiness forecast scales a
 * flagged plan's predicted power ratio by its clamped `execution_attack_power_mult`.
 * Unflagged plans, and every call that omits the multiplier, keep today's forecast exactly.
 * The flag is read from the catalog only and never written to state.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import {
    axisHasExecutableOpeningAttack,
    buildOsidAdjacencyFromFrontEdges,
    getForecastAttackMult,
} from '../src/sim/combat/sector_offensive_launch_helpers.js';
import {
    _ALL_PRE_PLANNED,
    isForecastExecutionMultOperation,
} from '../src/sim/combat/pre_planned_operations.js';
import { classifyOutcome } from '../src/sim/combat/combat_math.js';
import { clampExecutionAttackPowerMult } from '../src/sim/combat/corps_operation_helpers.js';
import { predictCombatOutcome } from '../src/sim/combat/combat_predictor.js';
import type { BrigadePredictionFact } from '../src/sim/combat/axis_readiness_debug.js';
import type { FormationId, GameState } from '../src/state/game_state.js';

// The plans that opt in. Pin it so a new flag is a deliberate, measured change.
// calib2 apr1995 (P40) added five ARBiH plans with an authored execution quality.
const FLAGGED_PLANS: readonly string[] = [
    // calib2 oct1995 item 3: the Brka Attack 1995 reads the 1994 Brka Attack's authored quality.
    'vrs_east_bosnian / Brka Attack 1995 (Model)',
    // calib2 oct1995 part 6 (§230, §312): the Maglaj Jablanica Attack keeps the flag with no
    // multiplier, so its forecast reads the default 1.
    'arbih_3rd_corps / Maglaj Jablanica Attack (Model)',
    'arbih_1st_corps / Podgora Counterattack (Model)',
    'arbih_1st_corps / Toljenak Attack (Model)',
    // calib2 apr1995-d/e (§270.4): the Toljenak Raid, Brčko Town Attack, Bijela Attack and Bijela
    // Raid 1994 read a low-odds forecast that would otherwise sit below REPULSED_FLOOR; Zvezda 94's
    // flag came with an earlier calibration step.
    'arbih_1st_corps / Toljenak Raid (Model)',
    'arbih_2nd_corps / Brka Counterattack (Model)',
    'arbih_2nd_corps / Brčko Town Attack (Model)',
    'arbih_4th_corps / Bijela Attack (Model)',
    'arbih_4th_corps / Bijela Raid 1994 (Model)',
    // o95-levers-1x X2 (§688): the Bijela re-raid reads the same low-odds forecast.
    'arbih_4th_corps / Bijela Raid 1994 B (Model)',
    // calib-oct95az K′ (§462): quality 1.5 at most, forecast reads what it executes.
    'arbih_4th_corps / Glavatičevo Attack (Model)',
    // p71 K1a (§230): the Glavatičevo Raid 1994 forecasts what it executes (line debt, §629).
    'arbih_4th_corps / Glavatičevo Raid 1994 (Model)',
    'arbih_4th_corps / Kružanj Attack (Model)',
    // calib-oct95ay KR′ (§457): quality 1.5 at most.
    'arbih_4th_corps / Kružanj Support (Model)',
    'arbih_7th_corps / Paklarevo Attack (Model)',
    'vrs_drina / Operation Zvezda 94',
    'vrs_east_bosnian / Brka Attack (Model)',
    // calib-oct95ai bundle 1 (§414.4, §416): Majevica x2.25 and Jajce x1.3 forecast what they execute.
    'vrs_east_bosnian / Operation Majevica',
    'vrs_1st_krajina / Operation Jajce',
];

function buildState(): GameState {
    const brigade = (id: string, osid: string, faction: string, corps: string, personnel: number) => ({
        id,
        kind: 'brigade',
        status: 'active',
        location_osid: osid,
        personnel,
        disrupted_turns: 0,
        faction,
        corps_id: corps,
    });
    return {
        meta: { turn: 100 },
        military: {
            formations: {
                synth_alpha: brigade('synth_alpha', 'op:test:staging_a', 'TEST_FACTION', 'synth_corps', 1500),
                synth_enemy: brigade('synth_enemy', 'op:test:objective_a', 'RIVAL_FACTION', 'rival_corps', 3500),
            },
            brigade_movement_state: {},
            corps_front_sectors: {},
            war_front_edges_osid: [{
                edge_id: 'op:test:staging_a__op:test:objective_a',
                a: 'op:test:staging_a',
                b: 'op:test:objective_a',
                side_a: 'TEST_FACTION',
                side_b: 'RIVAL_FACTION',
            }],
        },
        political: {
            political_controllers: {
                'op:test:staging_a': 'TEST_FACTION',
                'op:test:objective_a': 'RIVAL_FACTION',
            },
        },
        operation_history: [],
    } as unknown as GameState;
}

function readinessFact(state: GameState, forecastAttackMult?: number): BrigadePredictionFact {
    const adjacency = buildOsidAdjacencyFromFrontEdges(state);
    const facts = { gate_adjacent: 0, staged_adjacent: 0, brigades: [] as BrigadePredictionFact[] };
    axisHasExecutableOpeningAttack(
        state,
        'TEST_FACTION' as never,
        'op:test:objective_a',
        ['synth_alpha' as FormationId],
        adjacency,
        'decisive_victory',
        undefined,
        facts,
        { adjacency, reverseMap: new Map(), terrainMultByOsid: {} },
        forecastAttackMult,
    );
    const fact = facts.brigades[0];
    assert.ok(fact?.found_in_predictor, 'fixture must reach the predictor');
    return fact;
}

function directRatio(state: GameState): number {
    const adjacency = buildOsidAdjacencyFromFrontEdges(state);
    const direct = predictCombatOutcome(
        'by_mass',
        state,
        'synth_alpha' as FormationId,
        'op:test:objective_a',
        adjacency,
        new Map(),
        {},
        'attack',
    );
    assert.ok(direct);
    return direct.power_ratio;
}

describe('§258 forecast_uses_execution_mult (opt-in)', () => {
    it('an omitted or unit multiplier leaves the readiness ratio and outcome unchanged', () => {
        const state = buildState();
        const base = directRatio(state);
        const omitted = readinessFact(state);
        const unit = readinessFact(state, 1);
        assert.equal(omitted.power_ratio, base);
        assert.equal(unit.power_ratio, base);
        assert.equal(unit.predicted_outcome, omitted.predicted_outcome);
    });

    it('a flagged multiplier scales the readiness ratio and re-classifies its outcome', () => {
        const state = buildState();
        const base = directRatio(state);
        const fact = readinessFact(state, 2.4);
        assert.equal(fact.power_ratio, base * 2.4);
        assert.equal(fact.predicted_outcome, classifyOutcome(base * 2.4));
    });

    it('only the pinned catalog plans opt in', () => {
        const flagged = _ALL_PRE_PLANNED
            .filter((def) => def.forecast_uses_execution_mult === true)
            .map((def) => `${def.corps} / ${def.name}`)
            .sort();
        assert.deepEqual(flagged, [...FLAGGED_PLANS].sort());
    });

    it('a flagged plan forecasts at its clamped execution multiplier; an unflagged plan at 1', () => {
        for (const def of _ALL_PRE_PLANNED) {
            const op = { name: def.name, is_pre_planned: true, execution_attack_power_mult: def.execution_attack_power_mult };
            if (def.forecast_uses_execution_mult === true) {
                assert.equal(getForecastAttackMult(def.corps, op), clampExecutionAttackPowerMult(def.execution_attack_power_mult));
                assert.equal(getForecastAttackMult(def.corps, { ...op, execution_attack_power_mult: 5 }), 3);
                assert.equal(getForecastAttackMult(def.corps, { ...op, execution_attack_power_mult: 0.1 }), 0.5);
                // A live operation that is not pre-planned never borrows a plan's flag.
                assert.equal(getForecastAttackMult(def.corps, { ...op, is_pre_planned: false }), 1);
            } else {
                assert.equal(isForecastExecutionMultOperation(def.corps, op), false);
                assert.equal(getForecastAttackMult(def.corps, { ...op, execution_attack_power_mult: 2.4 }), 1);
            }
        }
    });
});
