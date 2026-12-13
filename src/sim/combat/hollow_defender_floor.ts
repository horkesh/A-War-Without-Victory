/**
 * HOLLOW-DEFENDER-MILITIA-FLOOR (engine audit 9, P3, rulings §543.3; defect fix, §205.4 flag,
 * DEFAULT ON since the §547 flip).
 *
 * The cell's militia floor (`computeMilitiaDefensePower`, max(5000, pop) x 0.0125) was applied only
 * when no formation stood in the cell. A brigade bled to 100 men in the cell therefore switched the
 * floor off, and the cell defended worse than an empty one (audit 8 §2d: Ozren cells at power ratio
 * 127-700 against 100-man brigades). Rule broken: a defended cell can never be weaker than the same
 * cell undefended.
 *
 * ON: every enemy-controlled cell's defence is at least its militia floor, whether or not a
 * formation stands in it (resolver `resolveAttackOrdersOsid` and its forecast mirror
 * `combat_predictor`). Only the power floor changes: casualty routing, primary defender and the
 * militia-only attacker loss rule are unchanged.
 * OFF: the pre-fix behaviour.
 *
 * Reads `process.env.AWWV_HOLLOW_DEFENDER_MILITIA_FLOOR` unless a test override is set.
 * DEFAULT ON (§547 flip): unset => ON; '0' / 'false' / 'off' / 'no' => OFF; anything else => ON.
 */

let _override: boolean | null = null;

export function isHollowDefenderMilitiaFloorEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_HOLLOW_DEFENDER_MILITIA_FLOOR;
    if (raw === undefined) return true;
    const v = raw.trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setHollowDefenderMilitiaFloorOverride(value: boolean | null): void {
    _override = value;
}

/**
 * The cell defence after the militia floor. `hasFormationInCell` is whether any non-attacker
 * formation physically stands in the target cell. OFF: the floor applies only to an empty cell
 * (legacy). ON: it applies always.
 */
export function applyCellMilitiaFloor(defenderPower: number, militiaPower: number, hasFormationInCell: boolean): number {
    if (!hasFormationInCell || isHollowDefenderMilitiaFloorEnabled()) {
        return Math.max(defenderPower, militiaPower);
    }
    return defenderPower;
}
