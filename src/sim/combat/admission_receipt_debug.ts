/**
 * LOG-ONLY RECEIPT: the triggered-roster admission count (rulings §439.3(5)).
 *
 * Purpose: before "one brigade, one op" is cited as measured, count the ids that
 * `admitCancelledTransitsToTriggeredOps` (TRIGGERED_ROSTER_ADMITS_CANCELLED_TRANSIT,
 * rulings §433.2, §434, §436) returns across a run.
 *
 * This module is OBSERVATION ONLY:
 *   - reads its arguments, never writes GameState
 *   - emits to stdout, never to GameState or any artifact the sim reads back
 *   - is inert unless `AWWV_DEBUG_ADMISSION_RECEIPT` is set, so default runs stay
 *     byte-identical (§257 hash proof against the flag-ON line)
 *   - no wall-clock, no timestamps, no RNG
 *
 * One line per ph80 call that had cancelled transits:
 *   ADMISSION_RECEIPT {"turn":40,"cancelled":[...],"admitted":[...]}
 * The run's admission count is the sum of the `admitted` lengths.
 */

import type { FormationId } from '../../state/game_state.js';
import { strictCompare } from '../../state/validateGameState.js';

const RECEIPT_PREFIX = 'ADMISSION_RECEIPT ';

export function isAdmissionReceiptEnabled(): boolean {
    if (typeof process === 'undefined') return false;
    const raw = process.env.AWWV_DEBUG_ADMISSION_RECEIPT;
    return typeof raw === 'string' && raw.length > 0 && raw !== '0';
}

export function emitAdmissionReceipt(
    turn: number,
    cancelledIds: ReadonlyArray<FormationId>,
    admittedIds: ReadonlyArray<FormationId>,
): void {
    if (!isAdmissionReceiptEnabled()) return;
    const payload = {
        turn,
        cancelled: [...cancelledIds].sort(strictCompare),
        admitted: [...admittedIds].sort(strictCompare),
    };
    // eslint-disable-next-line no-console -- log-only receipt, stdout only
    console.log(RECEIPT_PREFIX + JSON.stringify(payload));
}
