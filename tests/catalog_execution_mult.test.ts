import { afterEach, describe, expect, it } from 'vitest';
import {
    catalogExecutionMultFields,
    isCatalogExecutionMultEnabled,
    setCatalogExecutionMultOverride,
} from '../src/sim/combat/catalog_execution_mult.js';
import { buildCorpsOperation, clampExecutionAttackPowerMult } from '../src/sim/combat/corps_operation_helpers.js';
import { VLASIC_RIDGE_95_OPPORTUNITY } from '../src/sim/combat/operation_opportunity_catalog_central_bosnia.js';
import { OPERATION_OPPORTUNITY_CATALOG } from '../src/sim/combat/operation_opportunities.js';

// CATALOG-EXECUTION-MULT (§638, §205.4): default ON since §642. A catalog definition's authored execution
// multiplier reaches the live operation only while the flag is ON, through the same
// buildCorpsOperation seam (and clamp) a pre-planned definition uses.
describe('CATALOG-EXECUTION-MULT flag', () => {
    const saved = process.env.AWWV_CATALOG_EXECUTION_MULT;
    afterEach(() => {
        setCatalogExecutionMultOverride(null);
        if (saved === undefined) delete process.env.AWWV_CATALOG_EXECUTION_MULT;
        else process.env.AWWV_CATALOG_EXECUTION_MULT = saved;
    });

    it('is ON when the env is unset or not an OFF word (default ON since §642)', () => {
        delete process.env.AWWV_CATALOG_EXECUTION_MULT;
        expect(isCatalogExecutionMultEnabled()).toBe(true);
        for (const v of ['1', 'true', 'ON', ' yes ', '', 'maybe']) {
            process.env.AWWV_CATALOG_EXECUTION_MULT = v;
            expect(isCatalogExecutionMultEnabled()).toBe(true);
        }
    });

    it('is OFF for 0 / false / off / no (any case, trimmed)', () => {
        for (const v of ['0', 'false', 'OFF', ' no ']) {
            process.env.AWWV_CATALOG_EXECUTION_MULT = v;
            expect(isCatalogExecutionMultEnabled()).toBe(false);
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

    it('only Operation Vlasic Ridge authors a catalog execution multiplier (3.0)', () => {
        expect(VLASIC_RIDGE_95_OPPORTUNITY.execution_attack_power_mult).toBe(3.0);
        const authored = OPERATION_OPPORTUNITY_CATALOG
            .filter((def) => def.execution_attack_power_mult != null)
            .map((def) => def.opportunity_id);
        expect(authored).toEqual(['vlasic_ridge_95']);
    });
});
