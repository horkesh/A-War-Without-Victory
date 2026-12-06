/**
 * PROBE-FREE-WHILE-BLOCKED (calib2 apr1995, rulings §268-§269): opt-in flag C.
 *
 * A corps above MAX_EXHAUSTION_FOR_OPERATION can plan nothing, so it falls back to one-brigade
 * probes. Each completed probe booked +5 corps exhaustion, close to the idle decay, so the corps
 * could stay blocked for months (replay: ARBiH 2nd Corps 37-51 for 30 turns). With the flag on, a
 * probe completing while its corps is above the threshold books no exhaustion; at or under the
 * threshold probes cost as before. The probes themselves stay. Feints, preparation probes and
 * operations are unchanged. No corps names, no turn windows. Off by default: nothing changes.
 *
 * READS: nothing but its arguments. WRITES: nothing. No RNG, no wall-clock.
 */
import type { CorpsOperation } from '../../state/game_state.js';
import { MAX_EXHAUSTION_FOR_OPERATION, PROBE_FREE_WHILE_BLOCKED } from './bot_constants.js';

/** The completion exhaustion cost after flag C: 0 for a probe completing while the corps is blocked. */
export function probeCompletionExhaustionCost(
    opType: CorpsOperation['type'],
    exhaustionBefore: number,
    baseCost: number,
    enabled: boolean = PROBE_FREE_WHILE_BLOCKED,
): number {
    return enabled && opType === 'probe' && exhaustionBefore > MAX_EXHAUSTION_FOR_OPERATION ? 0 : baseCost;
}
