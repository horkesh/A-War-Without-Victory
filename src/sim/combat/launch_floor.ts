/**
 * The operation launch floor: the lowest preparation force-ratio estimate at which an
 * operation may move from planning to execution (the sector_offensive.ts launch gate).
 * A leaf module (no imports) so the commander planner reads the same floor as the launch
 * gate without importing sector_offensive (flag D1, rulings §277). Moved verbatim from
 * sector_offensive.ts.
 */

/**
 * LANE-NIGHTSHIFT-A2 (2026-05-03): minimum predictor force-ratio for launch.
 *
 * Per /operations-expert Tier 1 + n1623 panel verdict: ops with
 * predictor force_ratio_estimate < 0.3 are obviously-doomed mismatches
 * (attacker <33% of defender power). Krivaja-95 in n1623 launched at
 * force_ratio 0.09 / 0 attacks; Stupčanica-95 at 0.83 / 1 attack /
 * max_failures. The 0.3 floor is conservatively set well below the
 * historical 1.5 launch standard, so this only catches catastrophic
 * mismatches without lane-tuning toward Srebrenica/Žepa outcomes.
 *
 * /war-or-game APPROVED-WITH-CAVEAT class: faction-agnostic, OSID-
 * agnostic, scenario-agnostic predictor honesty correction. Same shape
 * as IN-TRANSIT-PREDICTOR / IN-TRANSIT-COMBAT-POWER-CONTEXT predecessor
 * lanes. § 8.3 (a) honest mechanic correction.
 *
 * Forced-launch (player override `op.force_launch === true`) bypasses
 * the floor — the player retains the lever to launch a doomed op anyway.
 * Probes / feints / forced launches that skip preparation have undefined
 * force_ratio_estimate and bypass the gate by predicate construction.
 */
export const MIN_LAUNCH_FORCE_RATIO_FLOOR = 0.3;

/**
 * Lower launch floor for ops that have explicitly opted into desperate-push
 * semantics via `min_attack_outcome === 'repulsed'`. The standard 0.3 floor
 * blocks Federation late-war ops (e.g. Mistral 1 Jun 1995) when depleted
 * post-Cincar HVO/HV brigades face the full VRS 2nd Krajina line — force
 * ratios fall sub-0.3 even though the op author has signalled tolerance for
 * costly outcomes. Honoring that tolerance at the launch gate restores
 * symmetry with the per-attack outcome predicate.
 */
export const MIN_LAUNCH_FORCE_RATIO_FLOOR_REPULSED = 0.15;

export function launchFloorForOp(op: { min_attack_outcome?: string }): number {
    return op.min_attack_outcome === 'repulsed' ? MIN_LAUNCH_FORCE_RATIO_FLOOR_REPULSED : MIN_LAUNCH_FORCE_RATIO_FLOOR;
}
