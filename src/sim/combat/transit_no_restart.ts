/**
 * TRANSIT-NO-RESTART (engine audit 3, rulings §523, 2026-12-10; defect fix, §205.4 flag,
 * DEFAULT OFF).
 *
 * `processOsidColumnMovement` Pass 2 never looked for a live transit. When a writer re-issues a
 * column order to the destination a brigade is already marching to, Pass 1 counts the transit
 * down and Pass 2 then restarts it at the full transit time. `recallDriftedBrigades` re-issues the
 * home recall every turn for an ownerless brigade, so `rs_1st_guards_motorized` (home
 * han_pijesak_2) restarted at 6 every turn from t80 and never arrived (t80-188). Rule broken: a
 * march counts down.
 *
 * ON: in Pass 2, a column order whose destination equals the destination of the brigade's live
 * in_transit column state is consumed without restarting the transit. An order to a different
 * destination still replaces the transit, as before.
 * OFF: the pre-fix behaviour.
 *
 * Reads `process.env.AWWV_TRANSIT_NO_RESTART` unless a test override is set. DEFAULT OFF:
 * '1' / 'true' / 'on' / 'yes' => ON; anything else (unset included) => OFF.
 */

let _override: boolean | null = null;

export function isTransitNoRestartEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_TRANSIT_NO_RESTART;
    if (raw === undefined) return false;
    const v = raw.trim().toLowerCase();
    return v === '1' || v === 'true' || v === 'on' || v === 'yes';
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setTransitNoRestartOverride(value: boolean | null): void {
    _override = value;
}
