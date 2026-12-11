import { afterEach, describe, expect, it } from 'vitest';
import {
    catalogExecutionMultFields,
    isCatalogExecutionMultEnabled,
    setCatalogExecutionMultOverride,
} from '../src/sim/combat/catalog_execution_mult.js';
import { buildCorpsOperation, clampExecutionAttackPowerMult } from '../src/sim/combat/corps_operation_helpers.js';
import {
    PAKLAREVO_LOCAL_94_MODEL_OPPORTUNITY,
    VLASIC_RIDGE_95_OPPORTUNITY,
} from '../src/sim/combat/operation_opportunity_catalog_central_bosnia.js';
import {
    isCatalogForecastExecutionMultOperation,
    OPERATION_OPPORTUNITY_CATALOG,
} from '../src/sim/combat/operation_opportunities.js';
import { getForecastAttackMult } from '../src/sim/combat/sector_offensive_launch_helpers.js';

// CATALOG-EXECUTION-MULT (§638, §205.4): default OFF. A catalog definition's authored execution
// multiplier reaches the live operation only while the flag is ON, through the same
// buildCorpsOperation seam (and clamp) a pre-planned definition uses.
describe('CATALOG-EXECUTION-MULT flag', () => {
    const saved = process.env.AWWV_CATALOG_EXECUTION_MULT;
    afterEach(() => {
        setCatalogExecutionMultOverride(null);
        if (saved === undefined) delete process.env.AWWV_CATALOG_EXECUTION_MULT;
        else process.env.AWWV_CATALOG_EXECUTION_MULT = saved;
    });

    it('is OFF when the env is unset or not an ON word', () => {
        delete process.env.AWWV_CATALOG_EXECUTION_MULT;
        expect(isCatalogExecutionMultEnabled()).toBe(false);
        for (const v of ['0', 'false', 'off', 'no', '', 'maybe']) {
            process.env.AWWV_CATALOG_EXECUTION_MULT = v;
            expect(isCatalogExecutionMultEnabled()).toBe(false);
        }
    });

    it('is ON for 1 / true / on / yes (any case, trimmed)', () => {
        for (const v of ['1', 'true', 'ON', ' yes ']) {
            process.env.AWWV_CATALOG_EXECUTION_MULT = v;
            expect(isCatalogExecutionMultEnabled()).toBe(true);
        }
    });

    it('OFF: an authored value adds no field, so the built operation is unchanged', () => {
        setCatalogExecutionMultOverride(false);
        expect(catalogExecutionMultFields({ execution_attack_power_mult: 3 })).toEqual({});
        const op = buildCorpsOperation(
            { name: 'Operation Vlasic Ridge', staging_osid: 'a', ...catalogExecutionMultFields(VLASIC_RIDGE_95_OPPORTUNITY) },
            [],
            [],
            146,
            false,
        );
        expect('execution_attack_power_mult' in op).toBe(false);
        expect(clampExecutionAttackPowerMult(op.execution_attack_power_mult)).toBe(1);
    });

    it('ON: the authored value reaches the operation, clamped as for a pre-planned plan', () => {
        setCatalogExecutionMultOverride(true);
        expect(catalogExecutionMultFields({})).toEqual({});
        expect(catalogExecutionMultFields({ execution_attack_power_mult: 2.2 })).toEqual({ execution_attack_power_mult: 2.2 });
        const high = buildCorpsOperation(
            { name: 'x', staging_osid: 'a', ...catalogExecutionMultFields({ execution_attack_power_mult: 4.5 }) },
            [],
            [],
            146,
            false,
        );
        expect(high.execution_attack_power_mult).toBe(3);
        expect(high.is_pre_planned).toBeUndefined();
        const vlasic = buildCorpsOperation(
            { name: VLASIC_RIDGE_95_OPPORTUNITY.name, staging_osid: 'a', ...catalogExecutionMultFields(VLASIC_RIDGE_95_OPPORTUNITY) },
            [],
            [],
            146,
            false,
        );
        expect(vlasic.execution_attack_power_mult).toBe(3);
    });

    it('authored catalog execution multipliers: Vlasic Ridge and the Paklarevo model (3.0 each)', () => {
        expect(VLASIC_RIDGE_95_OPPORTUNITY.execution_attack_power_mult).toBe(3.0);
        expect(PAKLAREVO_LOCAL_94_MODEL_OPPORTUNITY.execution_attack_power_mult).toBe(3.0);
        const authored = OPERATION_OPPORTUNITY_CATALOG
            .filter((def) => def.execution_attack_power_mult != null)
            .map((def) => def.opportunity_id)
            .sort();
        expect(authored).toEqual(['paklarevo_local_94_model', 'vlasic_ridge_95']);
    });

    // §640: catalog parity for forecast_uses_execution_mult, inside the same flag.
    it('only Operation Vlasic Ridge opts its launch forecast into the multiplier', () => {
        const optedIn = OPERATION_OPPORTUNITY_CATALOG
            .filter((def) => def.forecast_uses_execution_mult === true)
            .map((def) => def.opportunity_id);
        expect(optedIn).toEqual(['vlasic_ridge_95']);
        const corps = VLASIC_RIDGE_95_OPPORTUNITY.primary_corps;
        const name = VLASIC_RIDGE_95_OPPORTUNITY.name;
        expect(isCatalogForecastExecutionMultOperation(corps, { name })).toBe(true);
        expect(isCatalogForecastExecutionMultOperation(corps, { name, is_pre_planned: true })).toBe(false);
        expect(isCatalogForecastExecutionMultOperation('not_a_corps', { name })).toBe(false);
        expect(isCatalogForecastExecutionMultOperation(corps, { name: PAKLAREVO_LOCAL_94_MODEL_OPPORTUNITY.name })).toBe(false);
    });

    it('OFF: a catalog operation forecasts at 1 even when it opts in and carries a multiplier', () => {
        setCatalogExecutionMultOverride(false);
        const corps = VLASIC_RIDGE_95_OPPORTUNITY.primary_corps;
        const name = VLASIC_RIDGE_95_OPPORTUNITY.name;
        expect(getForecastAttackMult(corps, { name, execution_attack_power_mult: 3 })).toBe(1);
    });

    it('ON: an opted-in catalog operation forecasts at its clamped multiplier; others stay at 1', () => {
        setCatalogExecutionMultOverride(true);
        const corps = VLASIC_RIDGE_95_OPPORTUNITY.primary_corps;
        const name = VLASIC_RIDGE_95_OPPORTUNITY.name;
        expect(getForecastAttackMult(corps, { name, execution_attack_power_mult: 3 })).toBe(3);
        expect(getForecastAttackMult(corps, { name })).toBe(1);
        const paklarevo = PAKLAREVO_LOCAL_94_MODEL_OPPORTUNITY.name;
        expect(getForecastAttackMult(corps, { name: paklarevo, execution_attack_power_mult: 3 })).toBe(1);
    });
});
