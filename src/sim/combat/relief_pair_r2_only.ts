/**
 * RELIEF-PAIR-R2-ONLY (calib part 66, rulings §505, 2026-12-09; defect fix, §205.4 flag; joined by
 * §507 and flipped to default ON by calib part 66).
 *
 * D3 R2 (Systems Manual "Defence of a held line"): a brigade that outpowers the occupant of a
 * contact cell relieves it in place, and the occupant leaves only once the relief is on the cell.
 * `relieveContactCells` called `releaseWeakerOfReliefPair` for every contact cell with exactly two
 * occupants, so a pair that no R2 relief formed (an R1 arrival, an operation or prestage arrival, a
 * march by another system) was split as if a relief had arrived. The narrow §503 guard
 * (RELIEF-PAIR-PROTECTED-KEEPER) covers only protected keepers.
 *
 * ON: when an R2 relief is ordered (`relieveOutpoweredOccupant`), the relief is recorded in
 * `military.contact_relief_r2_marches` as {cell, relieved brigade, turn ordered}. A two-occupant
 * pair is released only when its keeper (the stronger brigade) carries that record for this cell and
 * its leaver is the brigade the relief was ordered for. Any other pair keeps both brigades. A record
 * is dropped once the relieved brigade has left the cell or is inactive, the relief is inactive, or
 * the relief has been ordered elsewhere.
 * OFF: no record is written or read; the pre-fix behaviour (the weaker brigade of any two-occupant
 * contact cell leaves, subject to the §503 guard).
 *
 * Reads `process.env.AWWV_RELIEF_PAIR_R2_ONLY` unless a test override is set. DEFAULT ON:
 * unset => ON; '0' / 'false' / 'off' / 'no' => OFF; any other value => ON.
 */

let _override: boolean | null = null;

export function isReliefPairR2OnlyEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_RELIEF_PAIR_R2_ONLY;
    if (raw === undefined) return true;
    const v = raw.trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setReliefPairR2OnlyOverride(value: boolean | null): void {
    _override = value;
}
