/**
 * PLANNER-PRICES-TARGETS (calib2 oct1995, rulings §277): opt-in flag D1.
 *
 * The commander's non-bilateral opportunity plan ranked its candidate cells by campaign priority,
 * purpose and approach count and never priced them. The launch gate priced the plan one planning
 * week later (preparation estimate below the launch floor → defender_too_strong), and the planner
 * then chose the same cell again (measured: every VRS commander op formed t96-188 on the 188w
 * history run was refused this way or on readiness; no VRS non-probe battle t105-188). With the
 * flag on, the planner prices each candidate with the launch gate's own estimate (a commander
 * operation of the plan's brigades on that one cell) and keeps only cells at or above the floor.
 * One rule for every faction and corps; no names, no turn windows. Off by default: nothing changes.
 *
 * READS: nothing but its arguments. WRITES: nothing. No RNG, no wall-clock. The input order is kept.
 */
import { PLANNER_PRICES_TARGETS } from './bot_constants.js';

/**
 * The candidates whose launch estimate is at or above `floor`, in input order. Disabled: the
 * input, unchanged. `price` is called once per candidate, in input order, only when enabled.
 */
export function keepTargetsAtOrAboveLaunchFloor(
    candidates: readonly string[],
    price: (osid: string) => number,
    floor: number,
    enabled: boolean = PLANNER_PRICES_TARGETS,
): readonly string[] {
    if (!enabled) return candidates;
    const kept: string[] = [];
    for (const osid of candidates) {
        if (price(osid) >= floor) kept.push(osid);
    }
    return kept;
}
