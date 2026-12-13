/**
 * OQ-PRESTAGE-GATE-SYNC (calib part 62, 2026-12-09; defect fix, default OFF).
 *
 * The every-turn prestage (`prestageDeferredPrePlannedElites`) skips the enqueue gate for an
 * `outside_authored_queue` definition: it marshals the hold's roster from `prestage_from`. The
 * readers of "what the prestage holds" (`datedPrestageQueueOpen`, read by
 * `getDatedPrestageHeldBrigadeIds`, `getOutsideQueueHoldPrestageReservedBrigadeIds` and the
 * cross-corps authored reader) still waited for `enqueue_from`. For a hold dated
 * prestage_from < enqueue_from, the brigade the prestage had just marched onto its staging cell was
 * unreserved for those turns, and the front distribution moved it off again (Kalesija Line Hold
 * 1995: the 1st Milići reached Gojčin at t133 and was sent to Slivnje the same turn).
 *
 * ON: `datedPrestageQueueOpen` passes an outside-queue definition, as the every-turn caller does.
 * OFF: behaviour unchanged.
 *
 * Reads `process.env.AWWV_OQ_PRESTAGE_GATE_SYNC` unless a test override is set. DEFAULT ON (§492):
 * unset or any other value => ON; '0' / 'false' / 'off' / 'no' => OFF.
 */

let _override: boolean | null = null;

export function isOutsideQueuePrestageGateSyncEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_OQ_PRESTAGE_GATE_SYNC;
    if (raw === undefined) return true;
    const v = raw.trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setOutsideQueuePrestageGateSyncOverride(value: boolean | null): void {
    _override = value;
}
