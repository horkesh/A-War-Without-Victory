/**
 * PREP-ASSEMBLY-IGNORES-AXIS-STAGING (defect fix P1, built default OFF per §205.4; default ON since §684).
 *
 * Defect. `countAssembledBrigades` (operation_preparation.ts, the `force_staging` sub-phase of
 * `tickPreparation`) counts a participant as assembled only on the op's single `staging_osid`,
 * on the lead axis' first objective, or inside the op's one resolved sector. A multi-axis
 * operation orders each brigade to its own axis' `staging_osid`
 * (`getOperationAuthorizedDestinations`, brigade_routine_scope.ts), and the force-ratio set,
 * admission and the launch gate all read per axis; preparation alone does not count the cell it
 * ordered. Measured (lane o95-levers-1s): Operation Sana in h188_QH1 had five of nine brigades
 * standing on otoka_2, the staging cell of their own axes, for t177-179; preparation counted
 * 3/9 against the 0.6 threshold and the op became ready only at the 5-turn timeout (t180, RM
 * t176). Whether a multi-axis op passed `force_staging` depended on how the sector partition fell
 * on that trajectory, not on whether its brigades reached their authored cells.
 *
 * Fix (shape fixed by the operations seat), behind `AWWV_PREP_ASSEMBLY_AXIS_STAGING`: also count
 * a participant whose `location_osid` equals the `staging_osid` of the axis it is assigned to
 * (arrival only, no transit; an axis excluded from preparation is skipped). The existing legs are
 * kept, so the count is a monotone superset. Pre-planned ops are untouched (they bypass
 * preparation; the leg is also guarded by `is_pre_planned`). Commander ops have no staging and
 * are already "all assembled".
 * OFF: the leg is not evaluated; behaviour is byte-identical to before.
 * No GameState field is added.
 *
 * Default ON since §684 (built default OFF per §205.4). Env values (read per call; not saved in
 * state):
 * - unset, '', '1', 'true', 'on', 'yes' or any other value => ON;
 * - '0', 'false', 'off' or 'no' (case and whitespace ignored) => OFF (pre-fix, byte-identical).
 */

let _override: boolean | null = null;

const OFF_VALUES = new Set(['0', 'false', 'off', 'no']);

/** Trace stays opt-in: only these values (case and whitespace ignored) turn it on. */
const TRACE_ON_VALUES = new Set(['1', 'true', 'on', 'yes']);

/** Parse an env value (default ON): only '0' / 'false' / 'off' / 'no' (case and whitespace ignored) are OFF. */
export function parsePrepAssemblyAxisStagingEnv(raw: string | undefined): boolean {
    if (raw === undefined) return true;
    return !OFF_VALUES.has(raw.trim().toLowerCase());
}

export function isPrepAssemblyAxisStagingEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_PREP_ASSEMBLY_AXIS_STAGING;
    return parsePrepAssemblyAxisStagingEnv(raw);
}

/**
 * Diagnostic trace, `AWWV_PREP_ASSEMBLY_AXIS_STAGING_TRACE` (opt-in: only '1' / 'true' / 'on' /
 * 'yes'; unset is OFF): prints one `[P1T]` line per `countAssembledBrigades` call on an op with
 * axes, with the leg evaluated as a shadow count even when P1 is OFF. Stdout only; never changes
 * the count or state (hash-neutral).
 */
export function isPrepAssemblyAxisStagingTraceEnabled(): boolean {
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_PREP_ASSEMBLY_AXIS_STAGING_TRACE;
    if (raw === undefined) return false;
    return TRACE_ON_VALUES.has(raw.trim().toLowerCase());
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setPrepAssemblyAxisStagingOverride(value: boolean | null): void {
    _override = value;
}
