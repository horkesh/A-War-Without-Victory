/**
 * UNFOUGHT-OP-LOW-EXHAUSTION (calib2 apr1994 part 27, rulings §377, §205.4 opt-in flag).
 *
 * A finished operation books corps exhaustion when its recovery ends. Before this flag every
 * operation other than a probe or feint booked the full 15, whether or not it ever attacked.
 * An operation refused at launch (defender_power_too_high, manual_termination, no logged attempt)
 * paid the same as one that fought for weeks. The abort branch calls this a "low exhaustion cost"
 * and getRecoveryDuration already treats these reasons as no-fight (1 turn); only this booking
 * did not.
 *
 * On: an operation with no logged attack (summed over its axes for a multi-axis operation) books
 * the probe tier, 5, instead of 15. Unchanged either way: the 0 exemptions (preparation-linked
 * probes, ceasefire stand-downs), probes and feints (5), Flag C (applied after this), the failed
 * objective count and lockout, and recovery durations. Off: behaviour unchanged.
 *
 * READS: nothing but its arguments. WRITES: nothing. No RNG, no wall-clock.
 */
import type { CorpsOperation } from '../../state/game_state.js';
import { UNFOUGHT_OP_LOW_EXHAUSTION } from './bot_constants.js';

/** Completion exhaustion of a fought operation (not a probe or feint). */
export const FOUGHT_OP_COMPLETION_EXHAUSTION = 15;
/** Completion exhaustion of a probe or feint, and under the flag of an operation that never attacked. */
export const PROBE_TIER_COMPLETION_EXHAUSTION = 5;

/** The completion exhaustion before Flag C. `loggedAttack` is the operation's hasLoggedAttack. */
export function operationCompletionBaseExhaustion(
    op: Pick<CorpsOperation, 'type' | 'preparation_probe_link' | 'recovery_reason'>,
    loggedAttack: boolean,
    enabled: boolean = UNFOUGHT_OP_LOW_EXHAUSTION,
): number {
    if (op.preparation_probe_link || op.recovery_reason === 'ceasefire') return 0;
    if (op.type === 'feint' || op.type === 'probe') return PROBE_TIER_COMPLETION_EXHAUSTION;
    return enabled && !loggedAttack ? PROBE_TIER_COMPLETION_EXHAUSTION : FOUGHT_OP_COMPLETION_EXHAUSTION;
}
