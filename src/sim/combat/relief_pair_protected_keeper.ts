/**
 * RELIEF-PAIR-PROTECTED-KEEPER (calib part 64, rulings §500, 2026-12-09; defect fix, §205.4 flag;
 * joined by §502 and flipped to default ON by calib part 65).
 *
 * D3 R2 (Systems Manual "Defence of a held line"): a brigade that outpowers the occupant of a
 * contact cell relieves it in place, and the occupant leaves only once the relief is on the cell.
 * Operation participants of any phase never move to give relief. `relieveContactCells` called
 * `releaseWeakerOfReliefPair` for every contact cell with exactly two occupants, so a pair formed
 * by an operation's arrival (a dated prestage) was split as if a relief had arrived: at Briješnica
 * Donja (t106) the prestaged 2nd Krajina kept the cell and the 2nd Ozren was sent to Gornja
 * Bočinja while Operacija Ždral 2 was attacking it.
 *
 * ON: `releaseWeakerOfReliefPair` moves nobody when the stronger brigade of the pair (the keeper)
 * is protected (an operation participant or a queued pre-planned brigade), since such a brigade
 * can never be an R2 relief. A pair formed by a true R2 relief is released as before.
 * OFF: the pre-fix behaviour (the weaker brigade of any two-occupant contact cell leaves).
 *
 * Reads `process.env.AWWV_RELIEF_PAIR_PROTECTED_KEEPER` unless a test override is set. DEFAULT ON:
 * unset => ON; '0' / 'false' / 'off' / 'no' => OFF; any other value => ON.
 */

let _override: boolean | null = null;

export function isReliefPairProtectedKeeperEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_RELIEF_PAIR_PROTECTED_KEEPER;
    if (raw === undefined) return true;
    const v = raw.trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setReliefPairProtectedKeeperOverride(value: boolean | null): void {
    _override = value;
}
