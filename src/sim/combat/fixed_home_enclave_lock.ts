/**
 * FIXED-HOME-ENCLAVE-LOCK (calib part 68, rulings §513, 2026-12-09; defect fix, §205.4 flag;
 * JOINED §517, DEFAULT ON).
 *
 * `getFormationEnclaveForMovement` (enclave_resilience.ts) locks two kinds of brigade inside an
 * enclave: brigades tagged `enclave`, and brigades tagged `placement:fixed_home_osid`. For both it
 * anchored the lock on the brigade's home_osid or, failing that, on the cell it currently stands
 * on. For a fixed-home brigade the second anchor inverts the tag: a brigade pinned to a home in
 * Visoko (the ARBiH 165th, home op:visoko:bradve_2) that a relief march brought into the Goražde
 * pocket at t24 was locked there as if Goražde were its home, until it was destroyed at t117.
 *
 * ON: a fixed-home brigade that is not tagged `enclave` is locked only into the enclave that holds
 * its home_osid. If its home is in no enclave, the cell it stands on does not lock it.
 * Enclave-tagged brigades are unchanged (home or current cell, as before).
 * OFF: the pre-fix behaviour (home or current cell for both kinds).
 *
 * Reads `process.env.AWWV_FIXED_HOME_ENCLAVE_LOCK` unless a test override is set. DEFAULT ON
 * (§517): unset => ON; '0' / 'false' / 'off' / 'no' => OFF; any other value => ON.
 */

let _override: boolean | null = null;

export function isFixedHomeEnclaveLockEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_FIXED_HOME_ENCLAVE_LOCK;
    if (raw === undefined) return true;
    const v = raw.trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setFixedHomeEnclaveLockOverride(value: boolean | null): void {
    _override = value;
}
