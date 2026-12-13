/**
 * COMMANDER-OQ-RESERVATION (ruling §610, 2026-12-11; defect fix; default ON since §612).
 *
 * The corps commander's plan and probe pools exclude only the brigades of each corps' queue head
 * (`getHeadQueuedPrePlannedBrigadeIds`) and the cross-corps authored set. An
 * `outside_authored_queue` definition is never in `queued_operations`, and same-corps rosters are
 * left out of the cross-corps reader, so a brigade named on an outside-queue op that §453 reserves
 * until its `available_from` was free to commander plans and probes. Part 74 (bundle 6): at t129
 * Jelen 2 took the 213th and 221st from Brka Counterattack (Model) (available_from 136), and
 * probes spent the 215th, 223rd and 254th.
 *
 * ON: `getHeadQueuedPrePlannedBrigadeIds` also holds the axis brigades of each outside-queue
 * definition from min(prestage_from, enqueue_from) until the op can inject (available_from, or
 * enqueue_from when it has none). Never from turn 0: a definition with neither date holds nothing
 * (RF-L3d: the full roster from t0 froze sixteen 3rd Corps brigades t14-60).
 * OFF: behaviour unchanged.
 *
 * Reads `process.env.AWWV_COMMANDER_OUTSIDE_QUEUE_RESERVATION` unless a test override is set.
 * DEFAULT ON (§612): unset or any other value => ON; '0' / 'false' / 'off' / 'no' => OFF.
 */

let _override: boolean | null = null;

export function isCommanderOutsideQueueReservationEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_COMMANDER_OUTSIDE_QUEUE_RESERVATION;
    if (raw === undefined) return true;
    const v = raw.trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setCommanderOutsideQueueReservationOverride(value: boolean | null): void {
    _override = value;
}
