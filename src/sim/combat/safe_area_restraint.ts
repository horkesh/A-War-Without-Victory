/**
 * §450 safe-area RS restraint (rulings §450.3, §450.6, §451; §205.4 flag, DEFAULT OFF).
 *
 * Srebrenica and Žepa were demilitarized UN safe areas. They held from 1993 to July 1995 because
 * of the UN presence and the RS choice not to attack them, not because of their defenders'
 * strength. Their fall is EVENT-OWNED (canon H1.8; enclave_resilience.ts header): the
 * `srebrenica_falls_1995` / `zepa_falls_1995` events, with Krivaja-95 / Stupčanica-95 after them.
 *
 * When ON, from the safe-area declaration until the enclave's fall window opens, no BOT-planned
 * RS operation (plans, local-occupation ops, reduction ops and probes) may choose the capital cell
 * of Srebrenica or Žepa as a target. The predicate sits where targets are CHOSEN, so the bot picks
 * another target or forms nothing. It is not a veto in combat resolution.
 *
 * Untouched: player-authored ops and player directives (the player scope waits for Fable consult
 * 27, §451), the fall events, and the catalog fall ops in their window.
 *
 * Scope: the capitals of event-owned falls only (§450.3). Goražde and Bihać are not in it.
 *
 * Deterministic: a pure function of (faction, osid, turn) plus an env flag read; no state write,
 * no RNG, no wall-clock. Flag OFF => every caller's candidate list is unchanged.
 */

import type { FactionId } from '../../state/game_state.js';

/**
 * One restrained capital: the turns (inclusive) in which RS bots may not target it.
 * - Srebrenica: UNSC 819 (16 Apr 1993) = event `un_resolution_819_srebrenica_1993`, t54;
 *   fall window opens with `srebrenica_falls_1995` turn_min 169 (data/scenarios/events/war_1995.json).
 * - Žepa: UNSC 824 (6 May 1993) = event `un_safe_areas_declared_1993`, t57;
 *   fall window opens with `zepa_falls_1995` turn_min 160.
 */
export interface SafeAreaRestraintWindow {
    readonly enclave_id: string;
    readonly capital_osid: string;
    readonly from_turn: number;
    readonly to_turn: number;
}

export const SAFE_AREA_RESTRAINT_WINDOWS: readonly SafeAreaRestraintWindow[] = [
    { enclave_id: 'srebrenica', capital_osid: 'op:srebrenica:srebrenica_2', from_turn: 54, to_turn: 168 },
    { enclave_id: 'zepa', capital_osid: 'op:rogatica:zepa_2', from_turn: 57, to_turn: 159 },
];

let _safeAreaRestraintOverride: boolean | null = null;

/**
 * Returns true when the safe-area restraint is enabled. Reads
 * `process.env.AWWV_SAFE_AREA_RS_RESTRAINT` ('true' or '1' => ON) unless a test override is set.
 * DEFAULT OFF: unset or any other value => OFF.
 */
export function isSafeAreaRsRestraintEnabled(): boolean {
    if (_safeAreaRestraintOverride !== null) return _safeAreaRestraintOverride;
    const raw = process.env.AWWV_SAFE_AREA_RS_RESTRAINT;
    return raw === 'true' || raw === '1';
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setSafeAreaRsRestraintOverride(value: boolean | null): void {
    _safeAreaRestraintOverride = value;
}

/** Test-only: clear the override. */
export function resetSafeAreaRsRestraintGate(): void {
    _safeAreaRestraintOverride = null;
}

/**
 * May a bot-planned operation of `faction` NOT choose `osid` as a target on `turn`?
 * True only when the flag is ON, the faction is RS, the cell is a restrained capital and the
 * turn is inside that capital's window.
 */
export function isSafeAreaCapitalRestrained(
    faction: FactionId | string | undefined | null,
    osid: string,
    turn: number,
): boolean {
    if (faction !== 'RS') return false;
    if (!isSafeAreaRsRestraintEnabled()) return false;
    for (const w of SAFE_AREA_RESTRAINT_WINDOWS) {
        if (w.capital_osid === osid) return turn >= w.from_turn && turn <= w.to_turn;
    }
    return false;
}
