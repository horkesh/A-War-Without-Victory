/**
 * HOLD-FREES-COMMANDER (calib2 apr1995, rulings §266-§267): opt-in flag A.
 *
 * A pre-planned hold flagged `outside_authored_queue` ties down only the brigades on its line. With
 * the flag on it no longer counts as the corps' live major operation (commander plan guard) and no
 * longer uses one of the corps' operation slots, so the corps commander still plans and acts in its
 * other task groups. The hold's roster stays held by the hold itself. Keyed on the catalog flag only:
 * no corps names, no turn windows. Off by default: with the flag off nothing changes.
 *
 * READS: the pre-planned catalog (static data). WRITES: nothing. No RNG, no wall-clock.
 */
import type { CorpsOperation, FormationId } from '../../state/game_state.js';
import { HOLD_FREES_COMMANDER } from './bot_constants.js';
import { _ALL_PRE_PLANNED } from './pre_planned_operations.js';

let outsideQueueHoldNames: ReadonlySet<string> | null = null;

/** Names of the catalog plans flagged `outside_authored_queue` (built on first use; static data). */
export function getOutsideQueueHoldNames(): ReadonlySet<string> {
    if (outsideQueueHoldNames === null) {
        outsideQueueHoldNames = new Set(
            _ALL_PRE_PLANNED.filter((def) => def.outside_authored_queue === true).map((def) => def.name),
        );
    }
    return outsideQueueHoldNames;
}

/**
 * True when `op` is a live outside-queue hold and flag A is on: the commander then neither treats it
 * as its major operation nor counts it against the corps' operation slots.
 */
/**
 * A3 (§270): the brigades on this corps' live freed holds. They stay held by the hold, so the
 * commander's allocation keeps them out of the surplus pool (plan, probe and fallback pools all draw
 * on it). Empty with the flag off.
 */
export function getFreedHoldBrigadeIds(
    activeOperations: readonly Pick<CorpsOperation, 'name' | 'is_pre_planned' | 'phase' | 'participating_brigades'>[],
    enabled: boolean = HOLD_FREES_COMMANDER,
): Set<FormationId> {
    const held = new Set<FormationId>();
    if (!enabled) return held;
    for (const op of activeOperations) {
        if (op.phase === 'recovery' || !holdFreesCommander(op, enabled)) continue;
        for (const brigadeId of op.participating_brigades ?? []) held.add(brigadeId);
    }
    return held;
}

export function holdFreesCommander(
    op: Pick<CorpsOperation, 'name' | 'is_pre_planned'>,
    enabled: boolean = HOLD_FREES_COMMANDER,
): boolean {
    return enabled && op.is_pre_planned === true && getOutsideQueueHoldNames().has(op.name);
}
