/**
 * HOLD-DEFEAT-RELIEF rule (calib2 oct1995, rulings §274.4(b), §279): opt-in flag, Variant B.
 *
 * A brigade standing on an outside-queue hold is "beaten" when, at one of the hold's staging cells,
 * it lost K defensive battles within some W consecutive turns since the hold began (attacker won:
 * decisive_victory, victory or costly_victory). The test reads the serialized engagement history,
 * so it holds for the rest of the hold: a beaten brigade that has left the cell is not marched back.
 * Case: rs_2nd_krajina_infantry on the Ozren Line Hold, defender in 11 ARBiH probe defeats t111-136.
 *
 * READS: formation.brigade_history.engagements (never creates it) and its arguments. WRITES: nothing.
 * No RNG, no wall-clock. Turn-N battles are read from turn N+1 on (window ends at turn - 1).
 */
import type { FormationState } from '../../state/game_state.js';

/** Defensive defeats that make a hold brigade beaten. */
export const HOLD_DEFEAT_RELIEF_K = 3;
/** Window, in turns, the K defeats must fall within. */
export const HOLD_DEFEAT_RELIEF_W = 8;

const ATTACKER_WON = new Set(['decisive_victory', 'victory', 'costly_victory']);

/**
 * The turns, ascending, on which this brigade lost a defensive battle at one of `stagingCells`,
 * from `fromTurn` to `turn - 1`. One entry per engagement (two defeats in one turn count twice).
 */
export function holdDefenceDefeatTurns(
    formation: Pick<FormationState, 'brigade_history'>,
    stagingCells: ReadonlySet<string>,
    fromTurn: number,
    turn: number,
): number[] {
    const engagements = formation.brigade_history?.engagements ?? [];
    const turns: number[] = [];
    for (const e of engagements) {
        if (e.role !== 'defender') continue;
        if (!ATTACKER_WON.has(e.outcome)) continue;
        if (!stagingCells.has(e.osid)) continue;
        if (e.turn < fromTurn || e.turn > turn - 1) continue;
        turns.push(e.turn);
    }
    return turns.sort((a, b) => a - b);
}

/** True when K of the defeat turns fall within W consecutive turns (t .. t + W - 1). */
export function isBeatenHoldBrigade(
    formation: Pick<FormationState, 'brigade_history'>,
    stagingCells: ReadonlySet<string>,
    fromTurn: number,
    turn: number,
    k: number = HOLD_DEFEAT_RELIEF_K,
    w: number = HOLD_DEFEAT_RELIEF_W,
): boolean {
    const turns = holdDefenceDefeatTurns(formation, stagingCells, fromTurn, turn);
    for (let i = 0; i + k - 1 < turns.length; i++) {
        if (turns[i + k - 1]! - turns[i]! <= w - 1) return true;
    }
    return false;
}
