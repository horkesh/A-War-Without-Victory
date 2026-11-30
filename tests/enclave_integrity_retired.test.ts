/**
 * F1i-1 / F1i-2 (rulings §6, §134.2a): the generic supply-critical enclave detector
 * (`updateEnclaveIntegrity`, the `update-enclave-integrity` step, `political.enclaves`)
 * is retired.
 *
 * - F1i-1: its enclave identity keyed on `settlement_ids[0]`, so a component that
 *   gained or lost its first OSID lost its history.
 * - F1i-2: `supplyScore` was hard-coded to 0.
 * - Its only reader was itself (the previous turn's record). IVP's enclave term has one
 *   source, the hand-curated `enclave_resilience` map (§6 F1i, 2026-11-16).
 *
 * Hash-moving only through the no-longer-written `political.enclaves`; no battle or
 * control reads it. `political.enclaves` stays an optional save field until the
 * RETIRED-FIELD SWEEP strips it (schema 45).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as enclaveIntegrity from '../src/state/enclave_integrity.js';
import { warPhases } from '../src/sim/turn_phases/war_phases.js';

describe('F1i-1/2: the generic enclave integrity detector is retired', () => {
    it('the pipeline no longer registers update-enclave-integrity', () => {
        expect(warPhases.map((step) => step.name)).not.toContain('update-enclave-integrity');
    });

    it('updateEnclaveIntegrity is gone; the kept Sarajevo exports and the resilience fallback remain', () => {
        const mod = enclaveIntegrity as Record<string, unknown>;
        expect(mod.updateEnclaveIntegrity).toBeUndefined();
        expect(typeof mod.computeEnclaveResilienceFallbackPressure).toBe('function');
        expect(Array.isArray(mod.SARAJEVO_CITY_CORE_MUN_IDS)).toBe(true);
        expect(typeof mod.SARAJEVO_PRESSURE_MULTIPLIER).toBe('number');
    });

    it('no src file writes political.enclaves', () => {
        const source = readFileSync(resolve('src/state/enclave_integrity.ts'), 'utf8');
        expect(source).not.toMatch(/political\.enclaves\s*=/);
    });
});
