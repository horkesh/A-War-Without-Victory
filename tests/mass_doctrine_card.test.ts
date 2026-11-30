/**
 * MASS-DOCTRINE-CARD (rulings §75, Fable consult 14 appendix B, player-facing site).
 *
 * The forecast the President is shown prices the attacker's firepower deficit, as the
 * launch estimate and the battle do. The commander's go/no-go stays on the unpriced
 * ("by mass") forecast, his doctrine, so `forced_over_objection` is set in exactly the
 * same cases as before and no played state moves.
 * Memo: AWWV-coordination/fable_consults/14_forecast_gap.md (appendix B).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    computeOperationPrediction,
    generateCommanderAssessment,
    predictAxisOutcome,
} from '../src/sim/combat/operation_prediction.js';

// vi.mock is hoisted above the imports, so the factory may only read hoisted values.
const { calls } = vi.hoisted(() => ({ calls: [] as string[] }));

vi.mock('../src/sim/combat/combat_predictor.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/sim/combat/combat_predictor.js')>();
    return {
        ...actual,
        predictCombatOutcome: (pricing: 'by_mass' | 'priced') => {
            calls.push(pricing);
            const priced = pricing === 'priced';
            return {
                predicted_outcome: priced ? 'repulsed' : 'victory',
                power_ratio: priced ? 0.3 : 5,
                expected_attacker_casualties: priced ? 900 : 120,
                defender_power: 1000,
                defender_terrain_mult: 1,
                defender_entrenchment: 0,
                firepower_deficit_mult: 0.35,
            };
        },
    };
});


const AXIS = { axisId: 'a1', brigadeIds: ['b1', 'b2'], objectiveOsids: ['op:foo:bar'] };
const STATE = {
    military: {
        formations: {},
        named_officer_data: [{ id: 'officer_cautious', competence: 3, aggressiveness: 2 }],
        named_officers: {},
    },
} as any;

function predict() {
    return computeOperationPrediction(
        STATE,
        { corpsId: 'corps_1', axes: [AXIS], tempo: 'standard', artilleryPreparation: false, commanderOfficerId: 'officer_cautious' },
        new Map(), new Map(), {},
    );
}

describe('MASS-DOCTRINE-CARD: the shown forecast is priced, the recommendation is by mass', () => {
    beforeEach(() => {
        calls.length = 0;
    });

    it('asks the predictor for both forecasts on every axis', () => {
        predict();
        expect([...new Set(calls)].sort()).toEqual(['by_mass', 'priced']);
    });

    it('shows the priced force ratio, losses and outcome, and keeps the by-mass ratio beside them', () => {
        const result = predict();
        expect(result.axes).toHaveLength(1);
        const axis = result.axes[0]!;
        expect(axis.forceRatio).toBe(0.3);
        expect(axis.estimatedCasualties).toBe(900);
        expect(axis.predictedOutcome).toBe('repulsed');
        expect(axis.forceRatioByMass).toBe(5);
        expect(axis.firepowerDeficitMult).toBe(0.35);
        expect(result.overall.forceRatio).toBe(0.3);
        expect(result.overall.forceRatioByMass).toBe(5);
        expect(result.overall.totalEstimatedCasualties).toBe(900);
    });

    it('derives the commander recommendation from the by-mass forecast (forced_over_objection unchanged)', () => {
        const result = predict();
        const officer = { competence: 3, aggressiveness: 2 };
        const byMass = generateCommanderAssessment(
            officer,
            { forceRatio: 5, intelConfidence: 0, supplyReadiness: 0, totalCasualties: 120 },
            [],
        );
        const priced = generateCommanderAssessment(
            officer,
            { forceRatio: 0.3, intelConfidence: 0, supplyReadiness: 0, totalCasualties: 900 },
            [],
        );
        // The fixture separates the two: pricing the deficit would turn the objection from
        // "delay" into "abort" for this cautious commander.
        expect(byMass.recommendation).not.toBe(priced.recommendation);
        expect(result.commanderAssessment.recommendation).toBe(byMass.recommendation);
    });

    it('predictAxisOutcome takes an explicit pricing argument', () => {
        const pricedAxis = predictAxisOutcome(STATE, AXIS, new Map(), new Map(), {}, 'priced');
        const massAxis = predictAxisOutcome(STATE, AXIS, new Map(), new Map(), {}, 'by_mass');
        expect(pricedAxis?.forceRatio).toBe(0.3);
        expect(massAxis?.forceRatio).toBe(5);
    });
});
