/**
 * CATALOG-EXECUTION-MULT (a10 A95 re-close, rulings §638; engine change, §205.4 flag; DEFAULT OFF).
 *
 * A pre-planned operation may author `execution_attack_power_mult`: `buildCorpsOperation` copies
 * it (clamped 0.5-3) onto the live CorpsOperation, and two generic readers apply it: the battle
 * (`getBrigadeExecutionAttackPowerMult`) and the preparation force-ratio estimate
 * (`operation_preparation.ts`). A catalog opportunity operation is built through the same seam,
 * but `OperationOpportunityDef` had no such field, so a catalog operation always fought at 1.
 * Rule broken: two authored operation kinds read the same live field, and only one can set it.
 *
 * ON: a catalog definition's authored `execution_attack_power_mult` is passed to
 * `buildCorpsOperation` the way a pre-planned definition's is (same clamp, same readers). A
 * definition that authors none builds exactly as before.
 * OFF: the pre-change behaviour; the authored value is ignored.
 *
 * Reads `process.env.AWWV_CATALOG_EXECUTION_MULT` unless a test override is set.
 * DEFAULT OFF: unset or any other value => OFF; '1' / 'true' / 'on' / 'yes' => ON.
 */

let _override: boolean | null = null;

export function isCatalogExecutionMultEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_CATALOG_EXECUTION_MULT;
    if (raw === undefined) return false;
    const v = raw.trim().toLowerCase();
    return v === '1' || v === 'true' || v === 'on' || v === 'yes';
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setCatalogExecutionMultOverride(value: boolean | null): void {
    _override = value;
}

/**
 * The fields a catalog definition adds to its `buildCorpsOperation` input: the authored
 * execution multiplier when the flag is ON and the definition sets one, otherwise none (so
 * every other operation is byte-identical). `buildCorpsOperation` applies the 0.5-3 clamp.
 */
export function catalogExecutionMultFields(
    def: { readonly execution_attack_power_mult?: number },
): { execution_attack_power_mult?: number } {
    if (def.execution_attack_power_mult == null || !isCatalogExecutionMultEnabled()) return {};
    return { execution_attack_power_mult: def.execution_attack_power_mult };
}
