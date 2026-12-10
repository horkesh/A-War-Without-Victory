/**
 * ENCLAVE-ENTRY-LOCK (engine audit 3, rulings §523, 2026-12-10; owner-identified defect fix,
 * §205.4 flag, DEFAULT OFF).
 *
 * The missing half of §517. FIXED-HOME-ENCLAVE-LOCK stops a brigade that does not belong to an
 * enclave from being locked inside one, but nothing stopped it marching in. The ARBiH 165th
 * (Visoko, fixed home op:visoko:bradve_2) was picked as an empty-task-group relief donor at t16
 * and marched into Goražde (gorazde:bacci, arrival t24): `isEnclaveMovementDestinationAllowed`
 * returns true for any destination when the brigade has no enclave anchor. The owner judged this
 * wrong (§513); no Visoko or Vareš brigade fought in Goražde.
 *
 * ON: in the no-anchor branch of `isEnclaveMovementDestinationAllowed`, a destination inside an
 * own-faction srebrenica, zepa or gorazde enclave is refused when the brigade stands OUTSIDE that
 * enclave. A brigade already inside (by retreat, or Cerska/Kamenica) may still move within it and
 * leave. Bihać, Sarajevo and the HRHB pockets are not in scope. Enclave-tagged brigades and
 * brigades with an enclave anchor are unchanged. Retreats and operations do not ask this check.
 * OFF: the pre-fix behaviour.
 *
 * Reads `process.env.AWWV_ENCLAVE_ENTRY_LOCK` unless a test override is set. DEFAULT OFF:
 * '1' / 'true' / 'on' / 'yes' => ON; anything else (unset included) => OFF.
 */

let _override: boolean | null = null;

/** The enclaves this lock seals for entry (ENCLAVE_DEFINITIONS ids). */
export const ENCLAVE_ENTRY_LOCK_ENCLAVE_IDS: readonly string[] = ['gorazde', 'srebrenica', 'zepa'];

export function isEnclaveEntryLockEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_ENCLAVE_ENTRY_LOCK;
    if (raw === undefined) return false;
    const v = raw.trim().toLowerCase();
    return v === '1' || v === 'true' || v === 'on' || v === 'yes';
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setEnclaveEntryLockOverride(value: boolean | null): void {
    _override = value;
}
