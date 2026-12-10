/**
 * ALLIANCE-PREWAR-FLOOR (engine audit 12, rulings §534 / §559; defect fix, §205.4 flag,
 * DEFAULT ON since the audit 12 flip: health 0 on 509aafede, §559).
 *
 * `updateAllianceValue` clamps the RBiH-HRHB meter to ALLIANCE_FLOOR_BEFORE_WAR (0.40) until
 * rbih_hrhb_war_earliest_turn (default 40). The weekly pressure reaches that floor by about t11,
 * so from then until t40 the pressure is discarded and the meter is flat; at t41 it drops
 * 0.40 -> 0.004. Every meter reader (events, mixed municipalities, displacement, bot strategy,
 * the allied-front ramp) is blind to the autumn-1992 build-up.
 *
 * ON: the pre-war floor is 0.21, just above ALLIED_THRESHOLD (0.20). The meter keeps falling
 * toward the allied line, but the pair stays allied (no mobilization, no open war) until the
 * earliest war turn, exactly as before.
 * OFF: the 0.40 floor.
 *
 * Only the per-turn clamp changes; the phase-0 hand-off mapping keeps its 0.40 lower bound
 * (it can never bind: its raw value is at least 0.40).
 *
 * Reads `process.env.AWWV_ALLIANCE_PREWAR_FLOOR` unless a test override is set.
 * DEFAULT ON (audit 12 flip): unset => ON; '0' / 'false' / 'off' / 'no' => OFF; anything else => ON.
 */

/** The lowered pre-war floor: just above ALLIED_THRESHOLD (0.20). */
export const ALLIANCE_PREWAR_FLOOR_LOWERED = 0.21;

let _override: boolean | null = null;

export function isAlliancePrewarFloorEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_ALLIANCE_PREWAR_FLOOR;
    if (raw === undefined) return true;
    const v = raw.trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setAlliancePrewarFloorOverride(value: boolean | null): void {
    _override = value;
}

/** The floor the per-turn update applies before the earliest war turn. */
export function prewarAllianceFloor(legacyFloor: number): number {
    return isAlliancePrewarFloorEnabled() ? ALLIANCE_PREWAR_FLOOR_LOWERED : legacyFloor;
}
