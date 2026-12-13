/**
 * ALLIED-CELL-NO-FORCED-RETREAT (calib2 oct1995 part 4, §205.4 opt-in flag).
 *
 * Registered defect: brigade movement and the operation approach rules accept an allied cell
 * (isFriendlyFaction: RBiH and HRHB while allied), and assert_formation_territory calls an allied
 * cell a legal location, but the three "in enemy territory" displacement passes compared the cell's
 * controller with the formation's own faction only. A formation that marched into an allied cell
 * with no adjacent own cell was force-retreated and, with no reachable own cell, destroyed with no
 * battle (arbih_770th, jajce_3, t181).
 *
 * With the flag on, such a formation stays where it is. A formation in an allied cell that has an
 * adjacent own cell is still moved there with no penalty, as before, and a formation in an enemy
 * cell is handled exactly as before.
 *
 * Off (the default): behaviour unchanged.
 */
import { ALLIED_CELL_NO_FORCED_RETREAT } from './bot_constants.js';
import { isFriendlyFaction } from '../early_war/alliance_update.js';
import type { FactionId, GameState } from '../../state/game_state.js';

/**
 * True when the flag is on and the cell's controller is allied to (friendly with, but not) the
 * formation's own faction. Callers ask this only after finding no adjacent own retreat cell.
 */
export function holdsInAlliedCell(
    state: GameState,
    formationFaction: FactionId | string | null | undefined,
    controller: string | null | undefined,
    enabled: boolean = ALLIED_CELL_NO_FORCED_RETREAT,
): boolean {
    if (!enabled) return false;
    if (typeof formationFaction !== 'string' || formationFaction.length === 0) return false;
    if (controller == null || controller === formationFaction) return false;
    return isFriendlyFaction(controller, formationFaction, state);
}
