/**
 * PRESTAGE-ENDS-WITH-OP (engine audit 6, F5, rulings §528, 2026-12-10; defect fix, §205.4 flag,
 * JOINED §533, DEFAULT ON).
 *
 * `checkTriggeredOperations` calls `prestageReservedTriggeredElites` for every def before its
 * "already accepted?" check, and the prestage has no end. Operation Cerska-Kamenica
 * (prestage_from 28) ran t40-60, yet on later turns the prestage re-wrote "march to Milići" for
 * the RS 1st Guards and the 65th Protection whenever they stood elsewhere with no order (audit 5:
 * 11 and 15 weeks after the op, t61-120 on the tip). Rule broken: a pre-operation concentration
 * march outlives its operation, and two writers disagree on every arrival.
 *
 * ON: once the def is in `triggered_operations_accepted` and no operation of that name is live in
 * any corps' `active_operations`, the prestage writes nothing. Before acceptance, and while the
 * operation is live, it is unchanged.
 * OFF: the pre-fix behaviour.
 *
 * Reads `process.env.AWWV_PRESTAGE_ENDS_WITH_OP` unless a test override is set. DEFAULT ON (§533):
 * unset => ON; '0' / 'false' / 'off' / 'no' => OFF; any other value => ON.
 */

let _override: boolean | null = null;

export function isPrestageEndsWithOpEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_PRESTAGE_ENDS_WITH_OP;
    if (raw === undefined) return true;
    const v = raw.trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setPrestageEndsWithOpOverride(value: boolean | null): void {
    _override = value;
}
