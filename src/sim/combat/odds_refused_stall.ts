/**
 * ODDS-REFUSED-STALL (recalibration part 70, rulings §584, 2026-12-10; defect fix, §205.4 flag,
 * JOINED §585, DEFAULT ON).
 *
 * A sector attack whose brigades all stand in contact with the current objective, and none of
 * them attacks or moves, is "truly idle" in `updateMultiAxisResults`. The axis then waits out the
 * idle-stall threshold of 4 turns, whose stated reason is march time from staging. Brigades that
 * are already in position need no march time. Receipt (a7 B4d, replays h73/h75_P70b4dR): the
 * 5th Corps sector attack on Bihać Ripač launches at force_ratio_estimate 0.59, and at t73-75
 * every member (501st, 510th, 511th at Brekovica, HVO 101st at Bihać town) is tactically
 * adjacent and refused with `direct_attack_below_threshold` (pr 0.17-0.46, predicted
 * catastrophic). The op sits in execution for three silent weeks and a silent recovery week.
 *
 * ON: a non-probe axis that is truly idle while every active assigned brigade stands
 * tactically adjacent to the current objective stalls at an idle streak of
 * {@link ODDS_REFUSED_STALL_TURNS} instead of 4. Its end rule reads `axis_odds_refused_stall`.
 * Launch is untouched; a brigade still marching or not yet in contact keeps the march grace.
 * OFF: the pre-fix behaviour.
 *
 * Reads `process.env.AWWV_ODDS_REFUSED_STALL` unless a test override is set. JOINED §585, DEFAULT
 * ON: unset => ON; '0' / 'false' / 'off' / 'no' => OFF; any other value => ON.
 */

import type { FormationId, GameState } from '../../state/game_state.js';
import type { Osid } from './osid_adjacency.js';
import { getTacticalAdjacentOsids } from './tactical_adjacency.js';

/** Idle turns in contact before the axis stalls (one refusal can be a bad week; two is a verdict). */
export const ODDS_REFUSED_STALL_TURNS = 2;

let _override: boolean | null = null;

export function isOddsRefusedStallEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_ODDS_REFUSED_STALL;
    if (raw === undefined) return true;
    const v = raw.trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setOddsRefusedStallOverride(value: boolean | null): void {
    _override = value;
}

/**
 * True when at least one assigned brigade is active and every active assigned brigade stands on
 * an OSID tactically adjacent to `objective`. Inactive or missing brigades are ignored; a brigade
 * with no location fails the check (it cannot be in contact).
 */
export function axisBrigadesInContactWithObjective(
    state: GameState,
    assignedBrigades: readonly FormationId[],
    objective: string,
    adjacency: Map<string, string[]>,
): boolean {
    let inContact = 0;
    for (const bid of assignedBrigades) {
        const b = state.military.formations?.[bid];
        if (!b || b.status !== 'active') continue;
        const loc = b.location_osid;
        if (!loc) return false;
        const neighbours = getTacticalAdjacentOsids(state, loc as Osid, adjacency as Map<Osid, Osid[]>);
        if (!neighbours.includes(objective as Osid)) return false;
        inContact += 1;
    }
    return inContact > 0;
}
