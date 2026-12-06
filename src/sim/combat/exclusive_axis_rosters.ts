/**
 * EXCLUSIVE-AXIS-ROSTERS (calib2 oct1995, ruling §298, opt-in flag E).
 *
 * Registered defect: an operation opportunity's spawn selected each axis's roster on its own, so
 * a brigade named on two axes was assigned to both (one brigade, two axes, one operation). With
 * the flag on, a brigade an earlier axis of the same spawn already selected is skipped on later
 * axes, and the sole-defender floor never re-admits a brigade that another axis already holds.
 * A later roster that names the same brigade then acts as a fallback for an earlier axis that
 * turned it away (sole defender, anchor garrison, in transit).
 *
 * Off (the default): behaviour unchanged.
 */
import { EXCLUSIVE_AXIS_ROSTERS } from './bot_constants.js';
import type { FormationId } from '../../state/game_state.js';

/** True when the flag is on and an earlier axis of this spawn already selected the brigade. */
export function isSelectedOnEarlierAxis(
    drawn: ReadonlySet<FormationId> | undefined,
    brigadeId: FormationId,
    enabled: boolean = EXCLUSIVE_AXIS_ROSTERS,
): boolean {
    return enabled && drawn !== undefined && drawn.has(brigadeId);
}

/**
 * True when the flag is on and the brigade already participates on any axis row of this spawn,
 * so the sole-defender floor must not re-admit it on another.
 */
export function isHeldByAnyAxisRow(
    rows: ReadonlyArray<{ readonly participants: readonly FormationId[] }>,
    brigadeId: FormationId,
    enabled: boolean = EXCLUSIVE_AXIS_ROSTERS,
): boolean {
    return enabled && rows.some((row) => row.participants.includes(brigadeId));
}
