import { clamp01 } from '../utils/math.js';
import type { GameState, MunicipalityId } from './game_state.js';
import { strictCompare } from './validateGameState.js';

/**
 * F1i-1 / F1i-2 (rulings §6, §134.2a; 2026-11-30): the generic supply-critical enclave
 * detector (`updateEnclaveIntegrity`, pipeline step `update-enclave-integrity`) is retired.
 * Its enclave identity keyed on `settlement_ids[0]` (F1i-1), its supply score was a
 * constant 0 (F1i-2), and its only reader was itself (the previous turn's record in
 * `political.enclaves`). IVP's enclave term has ONE source, the hand-curated
 * `enclave_resilience` map below (§6 F1i, 2026-11-16). `political.enclaves` stays an
 * optional, compatibility-only save field until the RETIRED-FIELD SWEEP; nothing writes it.
 */

export const HUMANITARIAN_PRESSURE_MULTIPLIER = 1.0;
export const CAPITAL_ENCLAVE_VISIBILITY = 3.0;
/**
 * SARAJEVO_ID_SET_ENGINE_GEOMETRY_CANON
 *
 * docs/plans/2026-05-17-sarajevo-special-casing-canon-plan.md;
 * docs/10_canon/SENSITIVE_HISTORY_DESIGN_GATE.md Section 1.
 *
 * ID-set membership is engine geometry. Not scenario-author tunable.
 * Numeric siege parameters are tunable via `scenario.sarajevo_overrides`;
 * ID-sets are not.
 */
export const SARAJEVO_CITY_CORE_MUN_IDS: MunicipalityId[] = [
    'centar_sarajevo',
    'novi_grad_sarajevo',
    'novo_sarajevo',
    'stari_grad_sarajevo'
];
export const SARAJEVO_PRESSURE_MULTIPLIER = 3.0;

/**
 * Issue #23 phase 2 — humanitarian pressure derived from
 * `state.political.enclave_resilience` (the hand-curated named-enclave map:
 * sarajevo, gorazde, srebrenica, zepa, bihac_pocket, kiseljak, lasva_valley,
 * zepce). Since F1i (2026-11-16) this is the IVP enclave term's only source; the
 * generic supply-critical detector that populated `state.political.enclaves` is
 * retired (F1i-1/2, 2026-11-30).
 *
 * Pressure shape: (1 - resilience_norm) * pressureMult * visibilityMult, with
 * Sarajevo getting CAPITAL_ENCLAVE_VISIBILITY and SARAJEVO_PRESSURE_MULTIPLIER.
 *
 * Returns the mean pressure across active hardening enclaves; the IVP layer
 * clamps at 1.0 via clamp01.
 */
export function computeEnclaveResilienceFallbackPressure(state: GameState): number {
    const map = state.political?.enclave_resilience;
    if (!map) return 0;
    const ids = Object.keys(map).sort(strictCompare);
    let total = 0;
    let activeCount = 0;
    for (const id of ids) {
        const entry = map[id];
        if (typeof entry !== 'object' || entry == null) continue;
        if (entry.hardening_active !== true) continue;
        if ((entry.isolation_turns ?? 0) <= 0) continue;
        const resilience = entry.resilience ?? 0;
        const inverseResilience = clamp01(1 - resilience / 100);
        const isCapital = id === 'sarajevo';
        const pressureMult = isCapital ? SARAJEVO_PRESSURE_MULTIPLIER : HUMANITARIAN_PRESSURE_MULTIPLIER;
        const visibilityMult = isCapital ? CAPITAL_ENCLAVE_VISIBILITY : 1.0;
        // Per-enclave clamp01: each enclave's pressure is clamped before being summed.
        // Without this, Sarajevo's amplified contribution (0.55 × 9 = 4.95) saturates the
        // mean even after dividing by N.
        total += clamp01(inverseResilience * pressureMult * visibilityMult);
        activeCount++;
    }
    // #29 sub-issue 4: mean across active enclaves rather than sum.
    // Sum saturated IVP at 1.0 in n11 (raw 9.3 from 7 enclaves), producing
    // an over-aggressive composite_ivp shift (0.30→0.60) that drove RS
    // patron_commitment -37%. Mean bounds the value naturally — represents
    // "average humanitarian distress" rather than "cumulative distress" —
    // and still clears W4 (constraint_severity threshold 0.55) when active
    // enclaves are in genuine distress.
    return activeCount > 0 ? total / activeCount : 0;
}
