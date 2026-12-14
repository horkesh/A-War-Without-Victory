/**
 * PRESTAGE-STAGING-ENEMY-HELD (defect fix, built default OFF per §205.4; default ON since §684).
 *
 * Defect. Operation injection refuses an axis whose staging cell the faction does not hold
 * (`canReachAxisStaging` in pre_planned_operations.ts: the staging cell's political controller
 * must be the operation's faction; result `staging_unreachable`). The dated prestage
 * (`prestageReservedPrePlannedElites`) never made that test: it issued a column order to the
 * axis staging cell every turn regardless of who held it, and its held/reserved readers kept the
 * brigade out of the bot's front distribution. Measured: the RS 3rd Semberija marched 57 turns
 * (t74-182) towards RBiH-held Lopare Jablanica (`op:lopare:jablanica_2`), cohesion 45 -> 20,
 * never arriving (Jablanica Line Hold, then the Lopare Line Hold's `jablanica_hold` axis). Same
 * class as PRESTAGE-OWNED-GUARD (§111.2): the injection's own test was missing from the prestage.
 *
 * Fix (shape fixed by the operations seat), behind `AWWV_PRESTAGE_STAGING_HELD`: the per-axis
 * prestage loop and the readers that mirror it skip an axis whose staging cell the faction does
 * not hold (no column order, no hold, no reservation for that axis).
 * OFF: the check is not evaluated; behaviour is byte-identical to before.
 * No GameState field is added.
 *
 * Default ON since §684 (built default OFF per §205.4). Env values (read per call; not saved in
 * state):
 * - unset, '', '1', 'true', 'on', 'yes' or any other value => ON;
 * - '0', 'false', 'off' or 'no' (case and whitespace ignored) => OFF (pre-fix, byte-identical).
 */

let _override: boolean | null = null;

const OFF_VALUES = new Set(['0', 'false', 'off', 'no']);

/** Parse an env value (default ON): only '0' / 'false' / 'off' / 'no' (case and whitespace ignored) are OFF. */
export function parsePrestageStagingHeldEnv(raw: string | undefined): boolean {
    if (raw === undefined) return true;
    return !OFF_VALUES.has(raw.trim().toLowerCase());
}

export function isPrestageStagingHeldEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_PRESTAGE_STAGING_HELD;
    return parsePrestageStagingHeldEnv(raw);
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setPrestageStagingHeldOverride(value: boolean | null): void {
    _override = value;
}
