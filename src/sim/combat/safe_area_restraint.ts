/**
 * Flag gate for the §450 / §452 safe-area restraint (§205.4). DEFAULT ON since §456 (the §6
 * four-seat panel voted JOIN 4-0), in the SRK pattern of contain_posture_gate.ts.
 *
 * The predicate itself is `isSafeAreaCapitalClosedToInitiative` in enclave_resilience.ts, beside
 * `isBrigadeEligibleForOperationObjectives` (Fable consult 27, appendix A1). This file holds only
 * the env read and its test override, in the style of contain_posture_gate.ts.
 *
 * Deterministic: env-based + override-based; no randomness, no timestamps, no state write.
 */

let _safeAreaRestraintOverride: boolean | null = null;

/**
 * Returns true when the safe-area restraint is enabled. Reads
 * `process.env.AWWV_SAFE_AREA_RS_RESTRAINT` unless a test override is set.
 * DEFAULT ON (§456): ON unless explicitly disabled with 'false' or '0' (diagnostics).
 */
export function isSafeAreaRsRestraintEnabled(): boolean {
    if (_safeAreaRestraintOverride !== null) return _safeAreaRestraintOverride;
    const raw = process.env.AWWV_SAFE_AREA_RS_RESTRAINT;
    return raw !== 'false' && raw !== '0';
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setSafeAreaRsRestraintOverride(value: boolean | null): void {
    _safeAreaRestraintOverride = value;
}

/** Test-only: clear the override. */
export function resetSafeAreaRsRestraintGate(): void {
    _safeAreaRestraintOverride = null;
}
