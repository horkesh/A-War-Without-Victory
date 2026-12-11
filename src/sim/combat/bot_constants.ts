/**
 * Centralized bot AI tuning constants.
 *
 * All threshold values, timing knobs, and numeric tuning parameters for
 * bot_corps_ai.ts and bot_strategy.ts live here for calibration visibility.
 *
 * Faction-specific strategy tables (FACTION_STRATEGIES, FACTION_DOCTRINE_PHASES,
 * FACTION_STANDING_ORDERS, FACTION_ARMY_PRIORITIES) remain in bot_strategy.ts
 * as they are structured domain logic, not simple tuning constants.
 *
 * Determinism: pure constants, no randomness or state.
 */

import type { CoverageDonorSoleDefenderGuardMode } from './coverage_donor_sole_defender_guard.js';

// ═══════════════════════════════════════════════════════════════════════════
// Doctrine timing knobs (from bot_strategy.ts)
// ═══════════════════════════════════════════════════════════════════════════

/** RS early-war window: offensive stance and higher attack share for territorial expansion.
 * Calibration: 30→20 for Jan 1993 painted targets (RS was at 488 OSIDs by w20 in n233).
 * n246 result: RS=406 (target 416). 2.4% gap is within acceptable variance; extending to 22
 * backfires because RBiH's more-active doctrine starts at fixed w20, causing counterattacks. */
export const RS_EARLY_WAR_END_WEEK = 26;

// RS_BLITZ_PHASE_END_WEEK removed — blitz exemption now flows from DoctrinePhase.probe_exempt
// in FACTION_DOCTRINE_PHASES (bot_strategy.ts) or war_timeline doctrine_phases JSON.

// HRHB Lasva Offensive window removed — now handled by HRHB doctrine phase 1
// (max_attack_share_override: 0.35, weeks 12-26) in timeline or FACTION_DOCTRINE_PHASES.

// ═══════════════════════════════════════════════════════════════════════════
// Corps-level threat and health thresholds (from bot_corps_ai.ts)
// ═══════════════════════════════════════════════════════════════════════════

/** Sector threat ratio above which corps goes defensive. */
export const THREAT_DEFENSIVE_THRESHOLD = 1.5;

/** Sector threat ratio below which corps can go offensive (if healthy). */
export const THREAT_OFFENSIVE_THRESHOLD = 0.7;

/** Average cohesion below which corps must reorganize. */
export const COHESION_REORGANIZE_THRESHOLD = 25;

/** Average personnel fraction below which corps must reorganize. */
export const PERSONNEL_REORGANIZE_THRESHOLD = 0.5;

/** Personnel fraction above which corps is considered healthy for offensive. */
export const PERSONNEL_HEALTHY_THRESHOLD = 0.7;

/** Cohesion above which corps is considered healthy for offensive. */
export const COHESION_HEALTHY_THRESHOLD = 50;


// ═══════════════════════════════════════════════════════════════════════════
// Named operation parameters (from bot_corps_ai.ts)
// ═══════════════════════════════════════════════════════════════════════════

/** Minimum healthy brigades to launch a named operation. */
export const MIN_BRIGADES_FOR_OPERATION = 3;

/** Corps exhaustion above which no new operations can be launched. */
export const MAX_EXHAUSTION_FOR_OPERATION = 30;

/**
 * HOLD-FREES-COMMANDER (calib2 apr1995, rulings §266-§267, opt-in flag A): an `outside_authored_queue`
 * hold does not count as the corps' live major operation nor use an operation slot. See
 * hold_frees_commander.ts. Off: behaviour unchanged.
 */
export const HOLD_FREES_COMMANDER = true;

/**
 * PRUNED-AXIS-NOT-OP-ATTACKER (calib2 apr1994 part 23, rulings §370, §205.4 opt-in flag; the
 * experts' refinement of PRUNED_AXIS_NO_OP_MULT). The launch re-view drops an axis whose
 * objectives are gone but keeps its brigades on the operation's roster
 * (`participating_brigades`), so the roster lookup handed such a brigade the operation's
 * combat effects on ANY attack: the authored execution multiplier (up to ×3), the ×1.3
 * execution operations multiplier, op-wide concentration support, the operation's name on the
 * battle and its casualties on the operation's AAR. Orders are already axis-aware
 * (`isOperationParticipant`). On: for an operation with axes, a brigade on no axis is not an
 * operation attacker in combat (`findBrigadeCombatOperationAnywhere`). Commitment
 * (`participating_brigades`) is unchanged. Off: behaviour unchanged.
 */
export const PRUNED_AXIS_NOT_OP_ATTACKER = true;

/**
 * PROBE-FREE-WHILE-BLOCKED (calib2 apr1995, rulings §268-§269, opt-in flag C): a probe completing
 * while its corps is above MAX_EXHAUSTION_FOR_OPERATION books no corps exhaustion. See
 * probe_free_while_blocked.ts. Off: behaviour unchanged.
 */
export const PROBE_FREE_WHILE_BLOCKED = true;

/**
 * RESERVE-CASUALTY-SHARE-BY-WEIGHT (calib2 part 33, rulings §407, §205.4 opt-in flag E1). Defender
 * casualty shares are normalised over the contributors, so a reserve off the attacked cell that
 * is the only contributor pays the whole bill (W1 bratunac_2: the 285th, 3 hops away at Žepa,
 * paid 944). On: a contributor not on the cell pays at most min(1, 0.6^hops × home bonus) of the
 * bill; brigades on the cell are unchanged; the uncovered rest goes to the cell's militia through
 * the militia writer, so the battle's recorded defender loss is unchanged. See
 * attack_casualty_distribution.ts capOffCellDefenderShares. Off: behaviour unchanged.
 */
export const RESERVE_CASUALTY_SHARE_BY_WEIGHT = true;

/**
 * E2 (rulings §420.2, §205.4 opt-in flag): officer loss of the primary defender uses its own
 * share. applyOfficerCasualtyLoss means "higher casualty ratio = greater officer loss" as the
 * formation's own ratio, but the resolver passes the primary the whole defender bill (and
 * pre-battle strength = personnel + the whole bill) even when the bill is split across sector
 * brigades and, under E1, the cell's militia. On: the primary's casualties are its own applied
 * share and its pre-battle strength is personnel + that share. Off: behaviour unchanged.
 * See attack_post_battle_effects.ts primaryDefenderOfficerLossBasis.
 */
export const OFFICER_LOSS_OWN_SHARE = true;

/**
 * OUTSIDE-QUEUE-PRESTAGE-RESERVE (calib2 jan93, rulings §430.4, §205.4 opt-in flag): the two
 * sector writers, brigade_assignment (phase 37) and brigade_front_distribution (phase 41),
 * reserve the brigades an outside-queue hold's dated prestage is marshaling: inside its
 * prestage window, not yet admitted, of the hold's own corps, at or moving to its axis
 * staging cell. Registered defect: such a hold is never queued, so
 * getQueuedDatedPrestageBrigadeIds misses it, and both writers moved its roster brigade off
 * the staging cell in the turn it arrived, so late admission never found it there (part 42,
 * the 286th at Gurdići). See pre_planned_operations.ts
 * getOutsideQueueHoldPrestageReservedBrigadeIds. Off: behaviour unchanged.
 */
export const OUTSIDE_QUEUE_PRESTAGE_RESERVE = true;

/**
 * TRIGGERED-ROSTER-ADMITS-CANCELLED-TRANSIT (calib2 apr1994, rulings §433.2, §434, §436; §205.4
 * opt-in flag): check-triggered-operations (ph63) runs between osid-column-movement (ph34), which
 * turns a march order into an in_transit state, and commander-correct-march-orders (ph80), which
 * cancels a transit outside the brigade's correction scope. Registered defect: a brigade ordered
 * every second turn to a destination ph80 always cancels never moves, yet the triggered-op roster
 * gate at ph63 read its ghost in_transit state and dropped it (part 44: the 1st Milići, Operation
 * Cerska-Kamenica, t40).
 *
 * On: at ph80, `correctTransitStates` returns the ids whose transit it cancelled, and
 * `admitCancelledTransitsToTriggeredOps` admits each one that is an authored member of a triggered
 * operation built this turn and still in planning, if it passes the plain same-corps roster gate
 * (not committed elsewhere, eligible, enough personnel, not disrupted); it deletes any order ph80
 * wrote and issues the operation's staging march. The verdict used is ph80's own. ph63 cannot
 * predict it (the dead §433.2 implementation tried): the corps directive's
 * sector_reassignment_orders that authorize or forbid the march are rewritten by
 * ai-corps-decisions between ph63 and ph80, so at ph63 the march still reads as authorized.
 * Off: the admission is not called and behaviour is unchanged.
 */
export const TRIGGERED_ROSTER_ADMITS_CANCELLED_TRANSIT = true;

/**
 * EXCLUSIVE-AXIS-ROSTERS (calib2 oct1995, ruling §298, opt-in flag E): when an operation
 * opportunity spawns, a brigade an earlier axis of the same spawn has already selected is
 * skipped on later axes, and the sole-defender floor never re-admits a brigade that another
 * axis already holds. A later roster naming the same brigade then acts as a fallback.
 * Registered defect: one brigade assigned to two axes of one operation. See
 * operation_opportunities.ts selectEligibleOpportunityParticipants. Off: behaviour unchanged.
 */
export const EXCLUSIVE_AXIS_ROSTERS = true;

/**
 * ALLIED-CELL-NO-FORCED-RETREAT (flag F, calib2 oct1995 part 4, §205.4 flag; built default OFF
 * §303, OFF proof h188_F0 cb46bd08bf7d2144 / i188_F0 453b208abd287b6b §304, ON §305): an active
 * formation standing in an allied cell (RBiH↔HRHB while allied; isFriendlyFaction, not its own
 * faction) with no adjacent own cell stays where it is instead of being force-retreated and, with
 * no reachable own cell, destroyed. Movement and the approach rules already accept allied cells
 * and assert_formation_territory calls them legal; the "in enemy territory" displacement passes
 * did not. Registered defect: arbih_770th destroyed at full strength in jajce_3 (HRHB) at t181,
 * no battle. See allied_cell_displacement.ts. Off: behaviour unchanged.
 */
export const ALLIED_CELL_NO_FORCED_RETREAT = true;

/**
 * TRAILING-AXIS-MOVE-IN (calib2 oct1995 part 6, §205.4 opt-in flag, ruled ON §311): when a capture is an
 * axis's own current objective but another axis's brigade led it, an axis that carries
 * `move_in_on_shared_capture` moves its own first attacker (plus a decisive coordinated follower) into
 * the cell instead of column-marching two turns behind. Same faction only; a sole defender of a front
 * cell stays. Registered behaviour §300.4. See trailing_axis_move_in.ts. Off: behaviour unchanged, and
 * the catalog copy of the axis field is skipped, so no state axis carries it.
 */
export const TRAILING_AXIS_MOVE_IN = true;

/**
 * LEAD-AXIS-SUPPORT-ON-COSTLY (calib2 oct1995 part 6, §205.4 opt-in flag, built §315, ruled ON §316): on a costly
 * victory, a lead axis that carries `support_moves_on_costly` moves its one supporting same-axis brigade
 * into the captured cell, as the decisive coordinated rule does on a decisive victory. Guards: same
 * faction, executing axis whose current objective is the cell, not in transit, cohesion at least
 * COUNTER_ATTACK_MIN_COHESION, not the sole defender of a front cell. See lead_axis_support_on_costly.ts.
 * Off: behaviour unchanged, and the catalog copy of the axis field is skipped.
 */
export const LEAD_AXIS_SUPPORT_ON_COSTLY = true;

/**
 * COVERAGE-DONOR-SOLE-DEFENDER-GUARD (calib2 oct1995 part 8, §205.4 opt-in flag, approved to build §325,
 * ships ON in mode 'all' on calib2/guard-line, owner decision §329): the four coverage donor filters in ensureMinimumSectorCoverage
 * (brigade_assignment.ts), which already refuse a donor on a contact cell (D3), also refuse a donor
 * that is the sole same-faction defender of an own front cell (a war front edge endpoint). No return or
 * backfill logic. Measured defect §325: rs_kalinovik_brigade relocated off golubici_2 at t179 once its
 * D3 contact window lapsed. See coverage_donor_sole_defender_guard.ts. Off: behaviour unchanged.
 * Modes: 'off' (behaviour unchanged); 'all' (as built §325; the owner chose to fix the fault and then
 * recalibrate, §329); 'two_hop' (§327, unused: refuse only a coverage move of a sole front defender to a
 * cell two or more hops from where it stood at the start of the turn's solve; failed §266 too, §328).
 */
export const COVERAGE_DONOR_SOLE_DEFENDER_GUARD: CoverageDonorSoleDefenderGuardMode = 'all';

/**
 * LOAN-ATTACH-REQUIRES-REACH (calib2 guard-line part 11, §205.4 opt-in flag, built under §342, ruled ON
 * §343: defect fix, measured 188w both modes; the 120th's reservation row stays): a loaned
 * Army HQ elite joins an operation only when it has a friendly path to one of that operation's
 * staging cells or to an approach cell of a live objective, or the operation's roster already lists
 * it. Applied where the loan is auto-attached (per-turn reconcile and loan start) and where its
 * deployment march picks an operation. The operation named in the loan's request is preferred. With
 * no reachable operation the loan stays unattached and marches to a task group as corps reserve.
 * Defect §342 (corps-army-commander read): the 120th was attached to the Link-Up and Obadi Clearing
 * from Kalesija and attacked through Gojčin and Kastijelj under their names and power bonus.
 * See eliteCanReachOperation in army_reserve_system.ts. Off: behaviour unchanged.
 */
export const LOAN_ATTACH_REQUIRES_REACH = true;

/** Named operation phase durations (turns). */
export const PLANNING_DURATION = 2;
export const EXECUTION_MAX_DURATION = 6;
export const RECOVERY_DURATION = 3;

/** Operation progress: target capture threshold to consider success. */
export const PROGRESS_SUCCESS_THRESHOLD = 0.5;

/** Operation progress: failure threshold after 2 turns of execution. */
export const PROGRESS_FAILURE_THRESHOLD = 0.2;

/** Brigade loss threshold to pull from operation. */
export const BRIGADE_LOSS_THRESHOLD = 0.3;

// ═══════════════════════════════════════════════════════════════════════════
// Operational group parameters (from bot_corps_ai.ts)
// ═══════════════════════════════════════════════════════════════════════════

/** OG minimum donor personnel residual after contribution. */
export const OG_MIN_DONOR_RESIDUAL = 400;

/** OG maximum personnel contribution per donor. */
export const OG_MAX_CONTRIBUTION_PER_DONOR = 500;

/** OG default duration (turns). */
export const OG_DEFAULT_DURATION = 5;

// ═══════════════════════════════════════════════════════════════════════════
// Multi-brigade operation role modifiers
// ═══════════════════════════════════════════════════════════════════════════

/** Support brigades contribute full combat power — concentration bonus already
 *  models multi-unit effectiveness. BB1 p.182: supporting attacks were full
 *  ground attacks from different axes, not reduced-power fire support. */
export const SUPPORT_POWER_MULT = 1.0;

/** Main brigade absorbs disproportionate casualties — leads the assault,
 *  crosses the killing ground first. Produces ~56% share in a 3-bde op. */
export const MAIN_CASUALTY_MULT = 1.40;

/** Support brigades take reduced casualties — suppressive/fixing role,
 *  in defilade, not leading the assault. Still takes mortar/counter-battery. */
export const SUPPORT_CASUALTY_MULT = 0.55;

// ═══════════════════════════════════════════════════════════════════════════
// Sector counter-attack parameters
// ═══════════════════════════════════════════════════════════════════════════

/** Max number of sector-level counter-attacks per sector per turn. */
export const MAX_SECTOR_COUNTER_ATTACKS_PER_TURN = 2;

/** Minimum personnel for a brigade to be eligible for sector counter-attack. */
export const COUNTER_ATTACK_MIN_PERSONNEL = 600;

/** Minimum cohesion for a brigade to be eligible for sector counter-attack. */
export const COUNTER_ATTACK_MIN_COHESION = 30;

/** How many turns back to look for retreat events in the sector. */
export const COUNTER_ATTACK_RETREAT_WINDOW = 2;

/** Max BFS hops from a retreated-from OSID to find counter-attack targets. */
export const COUNTER_ATTACK_MAX_HOPS = 2;
