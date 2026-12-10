/**
 * ALLIANCE-PREWAR-TENSION (engine audit 14, O1; rulings §534, §560, §564; defect fix, §205.4 flag,
 * DEFAULT ON since the §566 flip).
 *
 * Before `rbih_hrhb_war_earliest_turn` the RBiH-HRHB meter was clamped to
 * `max(prev + delta, ALLIANCE_FLOOR_BEFORE_WAR)` (alliance_update.ts). That clamp threw away about
 * 0.7 of meter pressure over t11-39 and re-clamped every event drop back up to 0.40 within a week
 * (Prozor -0.10 at t23, Jajce -0.05 at t28), so the autumn-1992 build-up was invisible.
 *
 * ON, before the earliest war turn only:
 *   1. The structural forces may lower the meter only down to min(0.40, previous meter). Whatever
 *      they would push below that goes into `rbih_hrhb_state.prewar_tension`. Nothing is discarded.
 *   2. The meter is never re-clamped upward: an event drop below 0.40 sticks.
 *   3. A positive structural delta drains the store first, then raises the meter.
 *   From the earliest turn the forces act on the meter directly, as before. The store is spent
 *   only by the `alliance_tension_release` event effect (apply_effects.ts) and is cleared when
 *   `war_started_turn` is set.
 *   Conservation: (meter - store) moves by exactly the structural delta every pre-war turn, and a
 *   release moves meter and store by the same amount.
 * OFF: the pre-fix clamp; the store is never written.
 *
 * Design: AWWV-coordination evidence/engine_audit_12/onset_design.md §2 and §7.
 *
 * Reads `process.env.AWWV_ALLIANCE_PREWAR_TENSION` unless a test override is set.
 * DEFAULT ON (§566 flip): unset => ON; '0' / 'false' / 'off' / 'no' => OFF; anything else => ON.
 */

let _override: boolean | null = null;

export function isAlliancePrewarTensionEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_ALLIANCE_PREWAR_TENSION;
    if (raw === undefined) return true;
    const v = raw.trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setAlliancePrewarTensionOverride(value: boolean | null): void {
    _override = value;
}

/**
 * Before the earliest war turn, an `alliance_tension_release` may take the meter no lower than
 * this (ALLIED_THRESHOLD 0.20 + 0.02). The rest stays in the store for January, so the bot path
 * cannot cross the allied line in 1992 and no pressure is lost. Kept as a literal here so this
 * module does not import alliance_update.ts (which imports it); a test pins the equality.
 */
export const PREWAR_RELEASE_METER_FLOOR = 0.22;

export interface PrewarTensionStep {
    /** The meter after the structural delta (before [-1, 1] and lock bounds). */
    value: number;
    /** The store after the step. */
    tension: number;
    /** Pressure moved into the store this step (>= 0). */
    stored: number;
    /** Positive delta spent draining the store this step (>= 0). */
    drained: number;
}

/**
 * One pre-war structural step under O1. Pure.
 * - delta >= 0: drain the store first, then raise the meter by what is left.
 * - delta < 0: lower the meter no further than min(floor, previous); the rest goes to the store.
 */
export function stepPrewarTension(previous: number, delta: number, tension: number, floor: number): PrewarTensionStep {
    const store = tension > 0 ? tension : 0;
    if (delta >= 0) {
        const drained = Math.min(store, delta);
        return { value: previous + (delta - drained), tension: store - drained, stored: 0, drained };
    }
    const forceFloor = Math.min(floor, previous);
    const raw = previous + delta;
    if (raw >= forceFloor) {
        return { value: raw, tension: store, stored: 0, drained: 0 };
    }
    const stored = forceFloor - raw;
    return { value: forceFloor, tension: store + stored, stored, drained: 0 };
}
