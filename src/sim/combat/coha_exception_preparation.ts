/**
 * COHA-EXCEPTION-PREPARATION (engine audit 17c, rulings §626/§627; defect fix, §205.4 flag; DEFAULT ON since §629).
 *
 * The March 1995 COHA exception admits Operation Vlasic Ridge for receipt 155 only
 * (`isVlasicCohaWindow`). In every other COHA week the operation lifecycle is skipped
 * (`sector_offensive.ts`), and that skip also freezes the preparation state machine. A
 * non-pre-planned sector attack launches only once its preparation reports ready, which takes
 * several lifecycle ticks. An operation approved during the COHA (t146 on the measured line)
 * therefore reaches t155 with one or two preparation ticks, cannot launch in the exception week,
 * and first attacks at t163. Rule broken: the one authored ceasefire exception can never fire.
 * Domet-1 was prepared during the COHA (BB2); only its combat waited for the opening week.
 *
 * ON (§628: generic, keyed on the COHA_OPERATION_EXCEPTIONS data in coha_operation_exception.ts,
 * never on one operation's name): in COHA weeks before an exception's window, an operation that
 * matches an authored exception record, while it is in planning, runs its preparation tick. It does not launch, attack or leave planning in those
 * weeks: the caller stops right after the preparation tick. Combat suppression is unchanged.
 * OFF: the pre-fix behaviour.
 *
 * Reads `process.env.AWWV_COHA_EXCEPTION_PREPARATION` unless a test override is set.
 * DEFAULT ON (§629, joined under §525): unset or any other value => ON; '0' / 'false' / 'off' /
 * 'no' => OFF.
 */

let _override: boolean | null = null;

export function isCohaExceptionPreparationEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_COHA_EXCEPTION_PREPARATION;
    if (raw === undefined) return true;
    const v = raw.trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setCohaExceptionPreparationOverride(value: boolean | null): void {
    _override = value;
}
