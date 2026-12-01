/**
 * decide.ts — DECIDE phase for v0.8 Corps Commander Intelligence.
 *
 * Reacts to intelligence, adjusts stance, shifts reserves.
 * This is where the commander reads the battlefield and adapts.
 *
 * Pure function — no mutations to external state.
 * Deterministic: sorted iteration via strictCompare, no Math.random(), no Date.now().
 */

/**
 * ═══════════════════════════════════════════════════════════════
 * OWNERSHIP: Canonical
 * DOMAIN:    Commander decision routing — stance adjustment and reserve shifting
 * ═══════════════════════════════════════════════════════════════
 *
 * DECIDES:   Sector stance adjustments, reserve shifts in response to battlefield intel
 * WRITES:    Nothing in GameState — returns DecideOutput struct to commander_loop
 * READS:     SectorIntelRecord, BeliefState, ZoneAssessment, current sector stances
 * MUST NOT:  mutate GameState; issue movement orders; create operations
 *
 * UPSTREAM:  assess.ts (threats), briefing.ts (intel records), belief.ts (belief state)
 * DOWNSTREAM: emit.ts (applies stance decisions to CorpsDirective / SectorStance)
 *
 * TRUTH INVARIANTS:
 * - Pure function — no side effects; same inputs always yield same DecideOutput
 * - Deterministic: sorted iteration via strictCompare, no Math.random(), no Date.now()
 * ═══════════════════════════════════════════════════════════════
 */

import type { FormationId, FormationState, SectorStance, SectorIntelRecord, CorpsFrontSector } from '../../../state/game_state.js';
import { strictCompare } from '../../../state/validateGameState.js';
import { spatialFriendlyDistance } from '../../spatial_context.js';
import { isEnclaveMovementDestinationAllowed } from '../enclave_resilience.js';
import { isSectorRosterEligibleFormation } from '../sector_roster_eligibility.js';
import { TRUTHFUL_SECTOR_REACHABILITY_MAX_HOPS } from '../brigade_assignment.js';
import { stableSectorKey } from '../sector_intel.js';
import { munFromOsid } from '../osid_adjacency.js';
import { homeRecallTargetOsidsFromSectors } from '../brigade_routine_scope.js';
import { getDatedPrestageHeldBrigadeIds } from '../pre_planned_operations.js';
import type {
    CommanderBeliefState,
    CommanderBriefing,
    CommanderPlan,
    CommanderState,
    BrigadeEvaluation,
    IntelPicture,
    OfficerPersonality,
    SectorActivityEntry,
    ThreatAssessment,
    ZoneAssessment,
    ZoneBelief,
    ZoneId,
    SectorSituation,
} from './commander_state.js';

// ═══════════════════════════════════════════════════════════════════════════
// Constants
// ═══════════════════════════════════════════════════════════════════════════

/** Turns of quiet before a sector is eligible for thinning to 'screening'. */
const QUIET_TURNS_FOR_SCREENING = 5;
// Sectors with threat_ratio at or above this threshold must not drop below 'defend'.
const SCREENING_MAX_THREAT_RATIO = 1.5;

/** Casualty threshold to classify sector activity as 'skirmish'. */
const SKIRMISH_CASUALTY_THRESHOLD = 10;

/** Casualty threshold to classify sector activity as 'active'. */
const ACTIVE_CASUALTY_THRESHOLD = 50;

/** Casualty threshold to classify sector activity as 'contested'. */
const CONTESTED_CASUALTY_THRESHOLD = 150;

/** Deficit above which a reinforcement request is 'critical'. */
const CRITICAL_DEFICIT_THRESHOLD = 2;

/** Commitment ratio above which a reinforcement request is 'high'. */
const HIGH_COMMITMENT_THRESHOLD = 8;

/** Brigade losses during concentration that trigger plan suspension. */
const PLAN_SUSPENSION_LOSS_THRESHOLD = 2;

/** Base zone confidence when no intel is available. */
const BASE_ZONE_CONFIDENCE = 0.3;

/** Confidence boost per turn of contact. */
const CONFIDENCE_PER_TURN_CONTACT = 0.05;

/** Max zone confidence from passive observation. */
const MAX_PASSIVE_CONFIDENCE = 0.8;

/** Confidence boost when offensive signs are detected. */
const OFFENSIVE_SIGNS_CONFIDENCE_BOOST = 0.15;

// ═══════════════════════════════════════════════════════════════════════════
// DecisionResult
// ═══════════════════════════════════════════════════════════════════════════

/**
 * A recommended OG stance. `trigger` says what drove it: 'contact' (ground lost or fighting
 * in the sector this turn) and 'situation' (a truce line, or the corps' own operation staging
 * from the OG — facts the commander knows, not readings of the enemy) apply at once; 'intel'
 * (enemy intent, a quiet front) waits for the posture's minimum dwell
 * (emit.ts OG_STANCE_MIN_DWELL_TURNS). Absent counts as 'intel'.
 */
export interface StanceRecommendation {
    sector_id: string;
    new_stance: SectorStance;
    reason: string;
    trigger?: 'contact' | 'intel' | 'situation';
}

export interface DecisionResult {
    /** Sectors that should change stance. */
    stance_changes: StanceRecommendation[];
    /** Reserves to shift between zones. */
    reserve_shifts: Array<{ brigade_id: FormationId; from_zone: ZoneId; to_zone: ZoneId; reason: string }>;
    /** Direct same-corps relief for an empty, legally reachable front sector. */
    empty_sector_relief_reassignments?: EmptySectorReliefReassignment[];
    /** DISPLACED-LINE-NO-RETURN: recall of a displaced brigade to the home sector that needs it. */
    home_sector_relief_reassignments?: HomeSectorReliefReassignment[];
    /** Updated intel picture. */
    intel_picture: IntelPicture;
    /** Sector activity log entries for this turn. */
    activity_entries: SectorActivityEntry[];
    /** Whether to suspend the current plan due to reactive concerns. */
    suspend_plan: boolean;
    suspend_reason?: string;
    /** Reinforcement requests to army HQ. */
    reinforcement_requests: Array<{ zone_id: ZoneId; brigades_needed: number; priority: 'critical' | 'high' | 'medium' | 'low' }>;
}

export interface EmptySectorReliefReassignment {
    brigade_id: FormationId;
    to_sector_id: string;
    reason: 'empty front sector requires corps relief';
}

export interface HomeSectorReliefReassignment {
    brigade_id: FormationId;
    to_sector_id: string;
    reason: 'home sector requires its own brigade';
}

// ═══════════════════════════════════════════════════════════════════════════
// makeDecisions — main DECIDE entry point
// ═══════════════════════════════════════════════════════════════════════════

/**
 * React to intelligence, adjust stance, shift reserves.
 * This is where the commander reads the battlefield and adapts.
 */
export function makeDecisions(
    briefing: CommanderBriefing,
    zones: ZoneAssessment[],
    threats: ThreatAssessment,
    surplusPool: BrigadeEvaluation[],
    currentPlan: CommanderPlan | null,
    previousState: CommanderState | null,
    beliefState?: CommanderBeliefState | null,
): DecisionResult {
    const turn = briefing.turn;
    const personality = briefing.officer_personality;

    // 1. Update intel picture from briefing data
    const intelPicture = updateIntelPicture(briefing, zones, previousState, turn);

    // 2. Log sector activity
    const activityEntries = classifySectorActivity(briefing, zones, previousState, turn);

    // 3. Reactive stance changes
    const stanceChanges = computeStanceChanges(
        zones, threats, intelPicture, activityEntries, previousState, personality, briefing.sectors,
        beliefState ?? null, briefing.sector_situations,
    );

    // 4. Reserve shifting
    const reserveShifts = computeReserveShifts(
        zones, threats, surplusPool, previousState, personality,
        beliefState ?? null,
    );

    // 4b. Empty-sector relief is explicit T1 intent. T2/T3 perform the march;
    // this decision phase never mutates formation location or sector buckets.
    const emptySectorReliefReassignments = computeEmptySectorReliefReassignments(briefing);
    // 4c. DISPLACED-LINE-NO-RETURN (rulings §90, §97): the home-sector recall shares the relief's
    // donor reservations; the empty-sector relief (and its renewal) keeps first call.
    const homeSectorReliefReassignments = computeHomeSectorReliefReassignments(
        briefing, emptySectorReliefReassignments,
    );

    // 5. Plan suspension check
    const { suspend_plan, suspend_reason } = evaluatePlanSuspension(
        currentPlan, zones, threats, previousState, turn,
    );

    // 6. Reinforcement requests
    const reinforcementRequests = buildReinforcementRequests(zones);

    return {
        stance_changes: stanceChanges,
        reserve_shifts: reserveShifts,
        empty_sector_relief_reassignments: emptySectorReliefReassignments,
        home_sector_relief_reassignments: homeSectorReliefReassignments,
        intel_picture: intelPicture,
        activity_entries: activityEntries,
        suspend_plan,
        suspend_reason,
        reinforcement_requests: reinforcementRequests,
    };
}

function getSectorFrontOsids(sector: CorpsFrontSector): string[] {
    const osids = new Set<string>();
    for (const subSegment of sector.sub_segments) {
        for (const osid of subSegment.friendly_osids) osids.add(osid);
    }
    return [...osids].sort(strictCompare);
}

function buildActiveOperationParticipantSet(briefing: CommanderBriefing): Set<FormationId> {
    const participants = new Set<FormationId>();
    const commands = briefing.state_ref?.military.corps_command ?? {};
    for (const corpsId of Object.keys(commands).sort(strictCompare)) {
        for (const operation of commands[corpsId]?.active_operations ?? []) {
            for (const brigadeId of operation.participating_brigades ?? []) participants.add(brigadeId);
        }
    }
    return participants;
}

function hasPendingReliefForTargets(
    briefing: CommanderBriefing,
    targetOsids: ReadonlySet<string>,
): boolean {
    const state = briefing.state_ref;
    if (!state) return false;
    for (const order of Object.values(state.military.brigade_movement_orders ?? {})) {
        if (order.destination_sids.some((osid) => targetOsids.has(osid))) return true;
    }
    for (const movement of Object.values(state.military.brigade_movement_state ?? {})) {
        if (movement.destination_sids?.some((osid) => targetOsids.has(osid))) return true;
    }
    return false;
}

/**
 * The corps's own brigade whose relief march into `targetOsids` THIS directive ordered last turn,
 * for renewal (rulings §94, §95, §97; ERC-3). The prior turn's directive (still in state: the
 * commander writes the new one after deciding) must hold an `empty_sector_relief: true` entry for
 * the brigade, and its order or transit must head into `targetOsids`, so a reserve march, home
 * return, staging move or player order into the same front is not renewed. The entry's
 * `to_sector_id` is not matched: sector ids do not survive a turn (Fable 16). The donor gates the march itself does not cause are re-run: not disrupted, not on elite
 * loan, and a line donor's sector at threat <= 250. The line-floor re-test is skipped: the donor's
 * own departure fails it, and re-testing it recreates the cancellation. Operation participants,
 * brigades already reserved this pass, and an authored pre-planned concentration (another
 * authority) are not renewed.
 */
function findCommittedReliefBrigade(
    briefing: CommanderBriefing,
    targetOsids: ReadonlySet<string>,
    operationParticipants: ReadonlySet<FormationId>,
    reservedDonors: ReadonlySet<FormationId>,
    placements: ReadonlyMap<FormationId, ReliefDonorPlacement>,
): FormationId | null {
    const state = briefing.state_ref;
    if (!state) return null;
    const orders = state.military.brigade_movement_orders ?? {};
    const movement = state.military.brigade_movement_state ?? {};
    const priorRelief = new Set<FormationId>(
        (state.military.corps_command?.[briefing.corps_id]?.directive?.sector_reassignment_orders ?? [])
            .filter((entry) => entry.empty_sector_relief === true)
            .map((entry) => entry.brigade_id),
    );
    const candidates = briefing.brigades
        .filter((brigade) => brigade.faction === briefing.faction && brigade.corps_id === briefing.corps_id)
        .filter((brigade) => priorRelief.has(brigade.id))
        .filter((brigade) => !operationParticipants.has(brigade.id) && !reservedDonors.has(brigade.id))
        .filter((brigade) => !((brigade.disrupted_turns ?? 0) > 0 || brigade.disrupted === true))
        .filter((brigade) => !brigade.elite_loan_state?.on_loan)
        .filter((brigade) => {
            const placement = placements.get(brigade.id);
            return !(placement && placement.tier === 2 && placement.sector.threat_ratio > 250);
        })
        .filter((brigade) => {
            const order = orders[brigade.id];
            if (order && order.owner !== 'authored_preplanned'
                && order.destination_sids.some((osid) => targetOsids.has(osid))) return true;
            const transit = movement[brigade.id];
            return transit?.status === 'in_transit' && transit.owner !== 'authored_preplanned'
                && (transit.destination_sids ?? []).some((osid) => targetOsids.has(osid));
        })
        .map((brigade) => brigade.id)
        .sort(strictCompare);
    return candidates[0] ?? null;
}

type ReliefDonorPlacement = {
    tier: 0 | 1 | 2;
    sector: CorpsFrontSector;
};

function buildReliefDonorPlacements(
    sectors: readonly CorpsFrontSector[],
): Map<FormationId, ReliefDonorPlacement> {
    const placements = new Map<FormationId, ReliefDonorPlacement>();
    const consider = (brigadeId: FormationId, tier: 0 | 1 | 2, sector: CorpsFrontSector): void => {
        const previous = placements.get(brigadeId);
        if (!previous || tier < previous.tier) placements.set(brigadeId, { tier, sector });
    };
    for (const sector of [...sectors].sort((a, b) => strictCompare(a.sector_id, b.sector_id))) {
        for (const brigadeId of [...(sector.rear_brigade_ids ?? [])].sort(strictCompare)) consider(brigadeId, 0, sector);
        for (const brigadeId of [...sector.reserve_brigade_ids].sort(strictCompare)) consider(brigadeId, 1, sector);
        for (const brigadeId of [...sector.assigned_brigade_ids].sort(strictCompare)) consider(brigadeId, 2, sector);
    }
    return placements;
}

function canReleaseReliefDonor(placement: ReliefDonorPlacement): boolean {
    if (placement.tier < 2) return true;
    const donor = placement.sector;
    const minimumLine = Math.max(1, Math.ceil(donor.length_edges / 8));
    return donor.assigned_brigade_ids.length > minimumLine
        && donor.threat_ratio <= 250;
}

/**
 * Select one legally march-capable same-corps donor for each empty front sector.
 * This emits intent only; normal sector-march and column-movement phases perform
 * the physical move over subsequent turns.
 *
 * A sector with no reserve or rear of its own is relieved from any legal same-corps
 * donor (rear, then reserve, then surplus line; then distance; then id).
 *
 * SE7E is strictly additive: it never changes a relief the rule above issues. Sectors with
 * no own pool are served first (in the sorted order below), so they keep first call on
 * every donor, including another frontless sector's rear brigade. Then a frontless sector
 * (no assigned brigade) that still lists its own pool is served:
 * - An eligible own RESERVE belongs to the reserve sector march (`evaluateSectorMarch`:
 *   a reserve of a sector with no line holder marches to that front), so the sector is
 *   left to it.
 * - Otherwise the sector commits its own eligible REAR brigade that is still free
 *   (nearest, then id). No
 *   other path moves a rear brigade forward: sector construction promotes only an own
 *   brigade within its local radius that is not dug in or under an order
 *   (`ensureMinimumSectorCoverage`, zero-assigned rescue), and the bot sector march
 *   indexes assigned and reserve brigades only. Before SE7E such a sector was ignored
 *   here because it was not "truly empty", and it could stay frontless indefinitely
 *   (ARBiH 1st Corps Visoko–Kiseljak, t98–t188 on main).
 * - It never borrows another sector's brigade while it still has its own pool, except
 *   (RELIEF-IN-TRANSIT c1a, ruling §162) when every listed own reserve and rear brigade is
 *   moving elsewhere: that pool can never be committed this pass, so the sector is served by
 *   the general rule above, as a sector with no own pool.
 * - It is skipped when one of its own reserve/rear brigades already stands on its front
 *   (the front is held; only the buckets lag).
 *
 * Donor eligibility is unchanged (dug in, under an order, moving, operation-bound,
 * disrupted and loaned brigades are excluded). At most one donor per empty sector per
 * pass, and a donor serves at most one sector (Engine Invariant 14.9: one deterministic
 * reassignment intent per empty, reachable same-corps sector).
 *
 * Residuals (known): a frontless sector whose own rear was taken by a sector with no own
 * pool, or whose whole own pool is dug in, waits for a later pass.
 */
export function computeEmptySectorReliefReassignments(
    briefing: CommanderBriefing,
): EmptySectorReliefReassignment[] {
    const state = briefing.state_ref;
    if (!state) return [];

    const corpsSectors = briefing.sectors
        .filter((sector) => sector.corps_id === briefing.corps_id)
        .sort((left, right) => {
            const leftFront = getSectorFrontOsids(left);
            const rightFront = getSectorFrontOsids(right);
            const leftMustHold = left.must_hold === true || leftFront.some((osid) => briefing.must_hold_osids.includes(osid));
            const rightMustHold = right.must_hold === true || rightFront.some((osid) => briefing.must_hold_osids.includes(osid));
            if (leftMustHold !== rightMustHold) return leftMustHold ? -1 : 1;
            if (left.threat_ratio !== right.threat_ratio) return right.threat_ratio - left.threat_ratio;
            if (left.length_edges !== right.length_edges) return right.length_edges - left.length_edges;
            return strictCompare(left.sector_id, right.sector_id);
        });
    const frontlessSectors = corpsSectors.filter((sector) =>
        sector.edge_ids.length > 0
        && sector.unstaffed_front !== true
        && sector.assigned_brigade_ids.length === 0
        && getSectorFrontOsids(sector).length > 0,
    );
    const listsOwnPool = (sector: CorpsFrontSector): boolean =>
        sector.reserve_brigade_ids.length + (sector.rear_brigade_ids?.length ?? 0) > 0;
    // SE7E additive order: sectors with no own pool first (each subset keeps the sorted order).
    const emptySectors = [
        ...frontlessSectors.filter((sector) => !listsOwnPool(sector)),
        ...frontlessSectors.filter(listsOwnPool),
    ];
    if (emptySectors.length === 0) return [];

    const operationParticipants = buildActiveOperationParticipantSet(briefing);
    const pendingDigIn = new Set(
        (state.military.brigade_posture_orders ?? [])
            .filter((order) => order.posture === 'dig_in')
            .map((order) => order.brigade_id),
    );
    const placements = buildReliefDonorPlacements(corpsSectors);
    // Dug-in donors are legal but rank after donors that are not dug in, least dug-in first
    // (package P2 step 1, 2026-11-16).
    const digInRank = (brigade: { id: FormationId; posture?: string; dig_in_progress?: number }): number =>
        (brigade.posture === 'dig_in' || pendingDigIn.has(brigade.id)) ? 1 + (brigade.dig_in_progress ?? 0) : 0;
    const reservedDonors = new Set<FormationId>();
    const results: EmptySectorReliefReassignment[] = [];

    for (const targetSector of emptySectors) {
        const targetOsids = new Set(getSectorFrontOsids(targetSector));
        if (hasPendingReliefForTargets(briefing, targetOsids)) {
            // EMPTY-RELIEF-CANCELLED (ruling §90, Fable 15 appendix B test 1): the directive is
            // rebuilt every turn, and the correction step deletes the march of a line brigade
            // standing on its own front once its entry is gone. So a committed relief march is
            // renewed: the corps's own brigade that last turn's directive sent as a relief, and that
            // is still marching into this front, gets its entry again; no one else is chosen. One per
            // sector; lowest id first (ERC-3, §97).
            const renewed = findCommittedReliefBrigade(
                briefing, targetOsids, operationParticipants, reservedDonors, placements,
            );
            if (renewed) {
                reservedDonors.add(renewed);
                results.push({
                    brigade_id: renewed,
                    to_sector_id: targetSector.sector_id,
                    reason: 'empty front sector requires corps relief',
                });
            }
            continue;
        }
        const ownReserve = new Set<FormationId>(targetSector.reserve_brigade_ids);
        const ownRear = new Set<FormationId>(targetSector.rear_brigade_ids ?? []);
        const hasOwnPool = ownReserve.size + ownRear.size > 0;
        // An own reserve/rear brigade already standing on this front holds it in fact; only the
        // buckets lag. Leave the sector to construction. A no-op for a sector with no own pool.
        if (briefing.brigades.some((brigade) =>
            (ownReserve.has(brigade.id) || ownRear.has(brigade.id))
            && brigade.location_osid != null
            && targetOsids.has(brigade.location_osid))) continue;

        const eligible = briefing.brigades
            .filter((brigade) => {
                if (brigade.faction !== briefing.faction || brigade.corps_id !== briefing.corps_id) return false;
                if (!isSectorRosterEligibleFormation(brigade) || !brigade.location_osid) return false;
                if (reservedDonors.has(brigade.id) || operationParticipants.has(brigade.id)) return false;
                if ((brigade.disrupted_turns ?? 0) > 0 || brigade.disrupted === true) return false;
                // A dug-in brigade is a legal donor (package P2 step 1, 2026-11-16): moving forfeits its
                // dig-in, released by the march's `defend` posture order. It ranks after donors that are not
                // dug in (see the sort below).
                if (brigade.elite_loan_state?.on_loan) return false;
                if (state.military.brigade_movement_orders?.[brigade.id]) return false;
                const movementState = state.military.brigade_movement_state?.[brigade.id];
                if (movementState && movementState.status !== 'deployed') return false;
                const placement = placements.get(brigade.id);
                return placement != null && canReleaseReliefDonor(placement);
            })
            .map((brigade) => {
                const originOsid = brigade.location_osid!;
                let distance = -1;
                for (const targetOsid of targetOsids) {
                    if (!isEnclaveMovementDestinationAllowed(brigade, originOsid, targetOsid)) continue;
                    const candidateDistance = spatialFriendlyDistance(
                        briefing.spatial,
                        briefing.faction,
                        originOsid,
                        targetOsid,
                        TRUTHFUL_SECTOR_REACHABILITY_MAX_HOPS,
                    );
                    if (candidateDistance >= 0 && (distance < 0 || candidateDistance < distance)) distance = candidateDistance;
                }
                return { brigade, placement: placements.get(brigade.id)!, distance };
            })
            .filter((candidate) => candidate.distance >= 0);

        // RELIEF-IN-TRANSIT (c1a, ruling §162): when EVERY listed own reserve and rear brigade is
        // moving (a movement order, or a movement state that is not `deployed`: the predicates
        // `eligible` excludes them by), the own pool can never be committed this pass, so the sector
        // is served by the general rule, exactly as a sector with no own pool. An own pool that is
        // dug in, disrupted, on loan or reserved by another sector this pass is not moving, so the
        // sector still waits (the SE7E residual stands).
        const isMoving = (brigadeId: FormationId): boolean => {
            if (state.military.brigade_movement_orders?.[brigadeId]) return true;
            const movementState = state.military.brigade_movement_state?.[brigadeId];
            return movementState != null && movementState.status !== 'deployed';
        };
        const ownPoolAllMoving = hasOwnPool
            && [...ownReserve, ...ownRear].every((brigadeId) => isMoving(brigadeId));

        let candidates = eligible;
        if (hasOwnPool && !ownPoolAllMoving) {
            // SE7E (see the function comment): the reserve sector march owns an eligible own
            // reserve; otherwise only the sector's own rear is committed.
            // A dug-in own reserve does not defer: the reserve march would not release it, so it
            // ranks as an ordinary donor behind the sector's own rear (package P2 step 1).
            if (eligible.some((candidate) => ownReserve.has(candidate.brigade.id) && digInRank(candidate.brigade) === 0)) continue;
            candidates = eligible.filter((candidate) => ownRear.has(candidate.brigade.id));
        }
        // Within a tier: donors not dug in first, then the least dug-in, then the nearest.
        candidates.sort((left, right) =>
            left.placement.tier - right.placement.tier
            || digInRank(left.brigade) - digInRank(right.brigade)
            || left.distance - right.distance
            || strictCompare(left.brigade.id, right.brigade.id),
        );

        const selected = candidates[0];
        if (!selected) continue;
        reservedDonors.add(selected.brigade.id);
        results.push({
            brigade_id: selected.brigade.id,
            to_sector_id: targetSector.sector_id,
            reason: 'empty front sector requires corps relief',
        });
    }

    return results;
}

/**
 * DISPLACED-LINE-NO-RETURN (DLNR; rulings §90 and §97, Fable consults 15 and 16): the corps
 * commander recalls a displaced brigade to its home sector when the home sector needs it (the
 * deficit gate). T1 intent only, like the empty-sector relief: the normal sector march and column
 * movement perform the move, and its entries carry `empty_sector_relief: true` (emit.ts) so a
 * dug-in brigade may march and the correction step keeps the march, plus `home_recall: true`
 * (§99 (j), §100): every consumer then derives the target from the brigade (its corps's front cells
 * in its home municipality, `homeRecallTargetOsidsFromSectors`) and never reads `to_sector_id`,
 * which is re-numbered after corps orders.
 *
 * - HOME SECTOR of a brigade: the own-corps sector with the most front cells in the municipality
 *   of its `home_osid`; ties by higher threat, then sector id. No such sector, no recall.
 * - TRIGGER: the home sector is at or under its minimum line, or its threat is over 250.
 * - CANDIDATES: the corps's brigades whose home sector it is, rostered in another sector (any
 *   tier), not standing on the home sector's front, not pinned by the player, in no operation, not
 *   disrupted, not on loan, under no order and not moving, not held at its staging cell by a dated
 *   prestage (`getDatedPrestageHeldBrigadeIds`; PRESTAGE-OWNED-GUARD, rulings §105.4, §111.2: that
 *   hold gives the brigade no order, and the next prestage would pull a recalled brigade back),
 *   not already on a recall target cell, and reachable (enclave rule and friendly distance within
 *   the relief's reach) to the recall target: the corps's front cells IN THE HOME MUNICIPALITY.
 * - RELEASE (`canReleaseHomeRecallDonor`): rear and reserve brigades always; a line brigade as
 *   `canReleaseReliefDonor` rules (source above its minimum line, threat <= 250), OR (§97) when the
 *   home sector is over threat 250, the source is at or under 250, and the source keeps at least one
 *   other line brigade. The source's line is counted net of brigades already taken this pass (the
 *   empty-sector relief keeps first call) and of line brigades marching off it, so it is never
 *   emptied.
 * - ORDER OF CHOICE: rear, reserve, line; then not dug in before dug in (least dug-in first); then
 *   distance; then id (the relief's own sort).
 * - ONE AT A TIME, RENEWED: while one of the home sector's own brigades has an order or a transit
 *   into its front or its recall target (or the empty-sector relief sent one there this pass), no
 *   one else is chosen. The one that last turn's directive ordered as a RECALL (`home_recall` entry
 *   under any sector id: ids do not survive a turn) and whose march still heads into its recall
 *   target gets its entry again every turn until it arrives, with
 *   the gates its march does not cause re-run (operation, disrupted, loan, a line source at threat
 *   <= 250). A brigade the empty-sector relief already reserved (including ERC renewal) is never
 *   emitted twice.
 *
 * No last-holder exception and no threat comparison between the two sectors. Faction-blind; no
 * dates or names. Deterministic: sectors and brigades iterate in `strictCompare` order; Sets and
 * Maps are membership only.
 */
export function computeHomeSectorReliefReassignments(
    briefing: CommanderBriefing,
    emptySectorRelief: readonly EmptySectorReliefReassignment[] = [],
): HomeSectorReliefReassignment[] {
    const state = briefing.state_ref;
    if (!state) return [];
    const corpsSectors = briefing.sectors
        .filter((sector) => sector.corps_id === briefing.corps_id)
        .sort((left, right) => strictCompare(left.sector_id, right.sector_id));
    if (corpsSectors.length < 2) return [];

    const frontBySector = new Map<string, Set<string>>();
    const frontByMunicipality = new Map<string, Map<string, string[]>>();
    for (const sector of corpsSectors) {
        const front = getSectorFrontOsids(sector);
        frontBySector.set(sector.sector_id, new Set(front));
        const byMunicipality = new Map<string, string[]>();
        for (const osid of front) {
            const municipality = munFromOsid(osid);
            if (!municipality) continue;
            const cells = byMunicipality.get(municipality) ?? [];
            cells.push(osid);
            byMunicipality.set(municipality, cells);
        }
        frontByMunicipality.set(sector.sector_id, byMunicipality);
    }
    const homeSectorByMunicipality = new Map<string, CorpsFrontSector | null>();
    const homeSectorOf = (municipality: string): CorpsFrontSector | null => {
        const cached = homeSectorByMunicipality.get(municipality);
        if (cached !== undefined) return cached;
        let best: CorpsFrontSector | null = null;
        let bestCount = 0;
        // Sorted by id, strict comparisons: an exact tie keeps the lower id.
        for (const sector of corpsSectors) {
            const count = frontByMunicipality.get(sector.sector_id)?.get(municipality)?.length ?? 0;
            if (count === 0) continue;
            if (!best || count > bestCount || (count === bestCount && sector.threat_ratio > best.threat_ratio)) {
                best = sector;
                bestCount = count;
            }
        }
        homeSectorByMunicipality.set(municipality, best);
        return best;
    };

    const ownByHomeSector = new Map<string, FormationState[]>();
    for (const brigade of [...briefing.brigades].sort((left, right) => strictCompare(left.id, right.id))) {
        if (brigade.faction !== briefing.faction || brigade.corps_id !== briefing.corps_id) continue;
        if (!isSectorRosterEligibleFormation(brigade) || !brigade.home_osid) continue;
        const municipality = munFromOsid(brigade.home_osid);
        if (!municipality) continue;
        const homeSector = homeSectorOf(municipality);
        if (!homeSector) continue;
        const list = ownByHomeSector.get(homeSector.sector_id) ?? [];
        list.push(brigade);
        ownByHomeSector.set(homeSector.sector_id, list);
    }
    if (ownByHomeSector.size === 0) return [];

    // Shared with the empty-sector relief, which keeps first call: it reserves exactly its results.
    const reservedDonors = new Set<FormationId>(emptySectorRelief.map((entry) => entry.brigade_id));
    const emptyReliefTarget = new Map<FormationId, string>(
        emptySectorRelief.map((entry) => [entry.brigade_id, entry.to_sector_id] as const),
    );
    const operationParticipants = buildActiveOperationParticipantSet(briefing);
    const placements = buildReliefDonorPlacements(corpsSectors);
    const orders = state.military.brigade_movement_orders ?? {};
    const movement = state.military.brigade_movement_state ?? {};
    const playerPins = state.military.brigade_sector_override ?? {};
    const pendingDigIn = new Set(
        (state.military.brigade_posture_orders ?? [])
            .filter((order) => order.posture === 'dig_in')
            .map((order) => order.brigade_id),
    );
    const digInRank = (brigade: FormationState): number =>
        (brigade.posture === 'dig_in' || pendingDigIn.has(brigade.id)) ? 1 + (brigade.dig_in_progress ?? 0) : 0;
    // Renewal by purpose (§99 (j)): only last turn's RECALL entries (`home_recall`), under any sector
    // id (ids do not survive a turn). A prior empty-sector relief is ERC's to renew, not the recall's.
    const priorRecall = new Set<FormationId>(
        (state.military.corps_command?.[briefing.corps_id]?.directive?.sector_reassignment_orders ?? [])
            .filter((entry) => entry.empty_sector_relief === true && entry.home_recall === true)
            .map((entry) => entry.brigade_id),
    );
    // The recall's target, derived from the brigade exactly as every consumer derives it
    // (`homeRecallTargetOsidsFromSectors`): its corps's front cells in its home municipality.
    const recallCellsById = new Map<FormationId, Set<string>>();
    const recallCellsOf = (brigade: FormationState): Set<string> => {
        let cells = recallCellsById.get(brigade.id);
        if (!cells) {
            cells = homeRecallTargetOsidsFromSectors(corpsSectors, brigade);
            recallCellsById.set(brigade.id, cells);
        }
        return cells;
    };
    const headsInto = (brigadeId: FormationId, cells: ReadonlySet<string>, authoredCounts: boolean): boolean => {
        const order = orders[brigadeId];
        if (order && (authoredCounts || order.owner !== 'authored_preplanned')
            && order.destination_sids.some((osid) => cells.has(osid))) return true;
        const transit = movement[brigadeId];
        return transit?.status === 'in_transit'
            && (authoredCounts || transit.owner !== 'authored_preplanned')
            && (transit.destination_sids ?? []).some((osid) => cells.has(osid));
    };
    const isLeaving = (brigadeId: FormationId, sourceFront: ReadonlySet<string>): boolean => {
        const orderDestination = orders[brigadeId]?.destination_sids?.[0];
        if (orderDestination != null && !sourceFront.has(orderDestination)) return true;
        const transit = movement[brigadeId];
        const transitDestination = transit?.status === 'in_transit' ? transit.destination_sids?.[0] : undefined;
        return transitDestination != null && !sourceFront.has(transitDestination);
    };
    // Built once, and only when a needy home sector reaches its candidate filter.
    let prestageHeld: Set<FormationId> | null = null;
    const prestageHeldIds = (): Set<FormationId> => (prestageHeld ??= getDatedPrestageHeldBrigadeIds(state));
    const isUnfit = (brigade: FormationState): boolean =>
        operationParticipants.has(brigade.id)
        || (brigade.disrupted_turns ?? 0) > 0 || brigade.disrupted === true
        || brigade.elite_loan_state?.on_loan === true;

    /**
     * §97's DLNR-only release. Wraps `canReleaseReliefDonor` (unchanged, still the empty-sector
     * relief's own test) on the source's net line, and adds the amendment for a line brigade.
     */
    const canReleaseHomeRecallDonor = (
        brigade: FormationState,
        placement: ReliefDonorPlacement,
        homeSector: CorpsFrontSector,
    ): boolean => {
        if (placement.tier < 2) return canReleaseReliefDonor(placement);
        const source = placement.sector;
        const sourceFront = frontBySector.get(source.sector_id) ?? new Set<string>();
        const staying = source.assigned_brigade_ids.filter((id) =>
            id === brigade.id || (!reservedDonors.has(id) && !isLeaving(id, sourceFront)));
        if (canReleaseReliefDonor({ tier: placement.tier, sector: { ...source, assigned_brigade_ids: staying } })) return true;
        return homeSector.threat_ratio > 250
            && source.threat_ratio <= 250
            && staying.some((id) => id !== brigade.id);
    };

    const results: HomeSectorReliefReassignment[] = [];
    for (const homeSector of corpsSectors) {
        const own = ownByHomeSector.get(homeSector.sector_id);
        if (!own || own.length === 0) continue;
        const homeFront = frontBySector.get(homeSector.sector_id) ?? new Set<string>();
        if (homeFront.size === 0) continue;

        // One at a time: the empty-sector relief already sent one of its own brigades here.
        if (own.some((brigade) => emptyReliefTarget.get(brigade.id) === homeSector.sector_id)) continue;
        const inFlight = own.filter((brigade) => {
            const location = brigade.location_osid;
            if (location == null || homeFront.has(location) || recallCellsOf(brigade).has(location)) return false;
            return headsInto(brigade.id, homeFront, true) || headsInto(brigade.id, recallCellsOf(brigade), true);
        });
        if (inFlight.length > 0) {
            const renewed = inFlight.find((brigade) => {
                if (!priorRecall.has(brigade.id) || reservedDonors.has(brigade.id) || isUnfit(brigade)) return false;
                if (!headsInto(brigade.id, recallCellsOf(brigade), false)) return false;
                const placement = placements.get(brigade.id);
                return !(placement && placement.tier === 2 && placement.sector.threat_ratio > 250);
            });
            if (renewed) {
                reservedDonors.add(renewed.id);
                results.push({
                    brigade_id: renewed.id,
                    to_sector_id: homeSector.sector_id,
                    reason: 'home sector requires its own brigade',
                });
            }
            continue;
        }

        const minimumLine = Math.max(1, Math.ceil(homeSector.length_edges / 8));
        const needy = homeSector.assigned_brigade_ids.length <= minimumLine || homeSector.threat_ratio > 250;
        if (!needy) continue;

        const candidates = own
            .filter((brigade) => {
                const location = brigade.location_osid;
                if (!location || homeFront.has(location) || recallCellsOf(brigade).has(location)) return false;
                if (reservedDonors.has(brigade.id) || isUnfit(brigade)) return false;
                if (playerPins[brigade.id]) return false;
                if (orders[brigade.id]) return false;
                const movementState = movement[brigade.id];
                if (movementState && movementState.status !== 'deployed') return false;
                if (prestageHeldIds().has(brigade.id)) return false;
                const placement = placements.get(brigade.id);
                if (!placement || placement.sector.sector_id === homeSector.sector_id) return false;
                return canReleaseHomeRecallDonor(brigade, placement, homeSector);
            })
            .map((brigade) => {
                const origin = brigade.location_osid!;
                let distance = -1;
                for (const target of [...recallCellsOf(brigade)].sort(strictCompare)) {
                    if (!isEnclaveMovementDestinationAllowed(brigade, origin, target)) continue;
                    const candidateDistance = spatialFriendlyDistance(
                        briefing.spatial,
                        briefing.faction,
                        origin,
                        target,
                        TRUTHFUL_SECTOR_REACHABILITY_MAX_HOPS,
                    );
                    if (candidateDistance >= 0 && (distance < 0 || candidateDistance < distance)) distance = candidateDistance;
                }
                return { brigade, placement: placements.get(brigade.id)!, distance };
            })
            .filter((candidate) => candidate.distance >= 0)
            .sort((left, right) =>
                left.placement.tier - right.placement.tier
                || digInRank(left.brigade) - digInRank(right.brigade)
                || left.distance - right.distance
                || strictCompare(left.brigade.id, right.brigade.id));

        const selected = candidates[0];
        if (!selected) continue;
        reservedDonors.add(selected.brigade.id);
        results.push({
            brigade_id: selected.brigade.id,
            to_sector_id: homeSector.sector_id,
            reason: 'home sector requires its own brigade',
        });
    }
    return results;
}

// ═══════════════════════════════════════════════════════════════════════════
// 1. Update Intel Picture
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Build an updated IntelPicture from sector intel records and previous state.
 * Reads briefing.intel_data (sector_intel records, opsec_active_sectors).
 */
function updateIntelPicture(
    briefing: CommanderBriefing,
    zones: ZoneAssessment[],
    previousState: CommanderState | null,
    turn: number,
): IntelPicture {
    const prevIntel = previousState?.intel_picture ?? null;
    const prevZoneConfidence: Readonly<Record<string, number>> = prevIntel?.zone_confidence ?? {};

    const sectorIntel = briefing.intel_data?.sector_intel ?? {};

    // Build offensive_signs and concentration_detected from sector intel records
    const offensiveSigns: Record<string, number> = {};
    const concentrationDetected: Record<string, boolean> = {};
    const concentrationDetectedByStableKey: Record<string, boolean> = {};

    const sectorIds = Object.keys(sectorIntel).sort(strictCompare);
    for (const sectorId of sectorIds) {
        const records = sectorIntel[sectorId];
        if (!records) continue;

        let signsCount = 0;
        let hasConcentration = false;

        for (const rec of records) {
            if (rec.offensive_signs) {
                signsCount++;
                hasConcentration = true;
            }
        }

        if (signsCount > 0) {
            offensiveSigns[sectorId] = signsCount;
        }
        if (hasConcentration) {
            concentrationDetected[sectorId] = true;
            // N6: also by stable key, so next turn's assessment can find this sector after renumbering.
            const sector = briefing.sectors.find((s) => s.sector_id === sectorId);
            if (sector) concentrationDetectedByStableKey[stableSectorKey(sector)] = true;
        }
    }

    // Update zone confidence: blend previous confidence with new intel
    const zoneConfidence: Record<string, number> = {};
    const sortedZones = [...zones].sort((a, b) => strictCompare(a.zone_id, b.zone_id));

    for (const zone of sortedZones) {
        const prevConf = prevZoneConfidence[zone.zone_id] ?? BASE_ZONE_CONFIDENCE;

        // Gather all sector intel records relevant to this zone
        let maxTurnsContact = 0;
        let hasOffensiveSigns = false;

        for (const sector of briefing.sectors) {
            if (!zone.osids.some(osid => sector.territory_osids.includes(osid))) continue;

            const records = sectorIntel[sector.sector_id];
            if (!records) continue;

            for (const rec of records) {
                if (rec.turns_in_contact > maxTurnsContact) {
                    maxTurnsContact = rec.turns_in_contact;
                }
                if (rec.offensive_signs) {
                    hasOffensiveSigns = true;
                }
            }
        }

        // Confidence grows with contact time
        let newConf = prevConf + maxTurnsContact * CONFIDENCE_PER_TURN_CONTACT;
        if (hasOffensiveSigns) {
            newConf += OFFENSIVE_SIGNS_CONFIDENCE_BOOST;
        }

        // Clamp
        newConf = Math.min(newConf, hasOffensiveSigns ? 1.0 : MAX_PASSIVE_CONFIDENCE);
        newConf = Math.max(newConf, BASE_ZONE_CONFIDENCE);

        zoneConfidence[zone.zone_id] = newConf;
    }

    return {
        zone_confidence: zoneConfidence,
        offensive_signs: offensiveSigns,
        concentration_detected: concentrationDetected,
        concentration_detected_by_stable_key: concentrationDetectedByStableKey,
        last_updated_turn: turn,
    };
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. Classify Sector Activity
// ═══════════════════════════════════════════════════════════════════════════

/**
 * For each sector, classify activity this turn based on casualties, territory changes,
 * and enemy intel records.
 */
function classifySectorActivity(
    briefing: CommanderBriefing,
    zones: ZoneAssessment[],
    previousState: CommanderState | null,
    turn: number,
): SectorActivityEntry[] {
    const entries: SectorActivityEntry[] = [];

    const sectorIntel = briefing.intel_data?.sector_intel ?? {};

    // Authoritative own-faction control set. A cell can leave this corps' zones
    // (e.g. same-faction corps responsibility transfer or zone reshape) while
    // remaining faction-held; such cells are not territorial losses.
    const factionHeldOsids = briefing.spatial.friendlyOsidsByFaction.get(briefing.faction);

    // Process sectors deterministically
    const sectors = [...briefing.sectors].sort((a, b) => strictCompare(a.sector_id, b.sector_id));

    for (const sector of sectors) {
        if (sector.corps_id !== briefing.corps_id) continue;

        // Estimate own casualties: sum personnel losses for brigades in this sector
        // Use a heuristic: count disrupted brigades as an activity signal
        let ownCasualties = 0;
        let disruptedCount = 0;
        for (const brigId of sector.assigned_brigade_ids) {
            const brigade = briefing.brigades.find(b => b.id === brigId);
            if (brigade?.disrupted_turns && brigade.disrupted_turns > 0) {
                disruptedCount++;
                ownCasualties += 50; // Disrupted brigades imply recent combat
            }
        }

        // Check for territory changes: count previous-zone OSIDs no longer held
        let osidsLost = 0;
        if (previousState) {
            for (const prevZone of previousState.zone_assessments) {
                for (const osid of prevZone.osids) {
                    if (sector.territory_osids.includes(osid)) continue;
                    // This OSID was in a previous zone — check if it's still in any current zone
                    const stillHeld = zones.some(z => z.osids.includes(osid));
                    const stillFactionHeld = factionHeldOsids?.has(osid) ?? false;
                    if (!stillHeld && !stillFactionHeld) {
                        osidsLost++;
                    }
                }
            }
        }

        // Enemy strength estimate from intel records
        let enemyStrengthEstimate = 0;
        const records = sectorIntel[sector.sector_id];
        if (records) {
            for (const rec of records) {
                // Map strength category to a numeric estimate
                enemyStrengthEstimate += strengthCategoryToEstimate(rec.strength_category);
            }
        }

        // Classify activity
        let activity: SectorActivityEntry['activity'];
        if (osidsLost > 0) {
            activity = 'overrun';
        } else if (ownCasualties >= CONTESTED_CASUALTY_THRESHOLD || disruptedCount >= 3) {
            activity = 'contested';
        } else if (ownCasualties >= ACTIVE_CASUALTY_THRESHOLD || disruptedCount >= 2) {
            activity = 'active';
        } else if (ownCasualties >= SKIRMISH_CASUALTY_THRESHOLD || disruptedCount >= 1) {
            activity = 'skirmish';
        } else {
            activity = 'quiet';
        }

        entries.push({
            sector_id: sector.sector_id,
            stable_key: stableSectorKey(sector),
            turn,
            activity,
            enemy_strength_estimate: enemyStrengthEstimate,
            own_casualties: ownCasualties,
        });
    }

    return entries;
}

/**
 * Map SectorStrengthCategory to a numeric estimate for enemy strength.
 */
function strengthCategoryToEstimate(
    category: string,
): number {
    switch (category) {
        case 'fortress': return 4000;
        case 'dense': return 3000;
        case 'moderate': return 2000;
        case 'thin': return 1000;
        case 'unknown': return 500;
        default: return 500;
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// 3. Reactive Stance Changes
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Compute stance changes based on threats, intel, and officer personality.
 *
 * Rules:
 * - Enemy massing detected → 'fortify' (cautious) or 'active_defense' (aggressive)
 * - Under heavy attack → 'defend' or 'fortify'
 * - Quiet for 5+ turns → consider 'screening' to thin the line
 * - Officer personality modifies: aggressive prefers active_defense, cautious prefers fortify
 */
function computeStanceChanges(
    zones: ZoneAssessment[],
    threats: ThreatAssessment,
    intelPicture: IntelPicture,
    activityEntries: SectorActivityEntry[],
    previousState: CommanderState | null,
    personality: OfficerPersonality,
    sectors: readonly CorpsFrontSector[],
    beliefState: CommanderBeliefState | null,
    sectorSituations?: Readonly<Record<string, SectorSituation>>,
): StanceRecommendation[] {
    const changes: StanceRecommendation[] = [];

    // Build threat_ratio lookup by sector_id
    const threatRatioBySector = new Map<string, number>();
    for (const sec of sectors) {
        threatRatioBySector.set(sec.sector_id, sec.threat_ratio);
    }

    // Build threat level lookup by zone
    const threatByZone = new Map<string, string>();
    for (const tz of threats.threatened_zones) {
        threatByZone.set(tz.zone_id, tz.threat_level);
    }

    // Build activity lookup by sector
    const activityBySector = new Map<string, SectorActivityEntry>();
    for (const entry of activityEntries) {
        activityBySector.set(entry.sector_id, entry);
    }

    // Build quiet-turns count from previous activity log. Sectors are renumbered every
    // turn, so the streak follows the sector's stable key (content), falling back to the
    // positional id only for entries written before stable keys existed.
    const activityKey = (entry: SectorActivityEntry): string => entry.stable_key ?? entry.sector_id;
    const quietTurnsBySector = new Map<string, number>();
    if (previousState) {
        // Count consecutive quiet turns from the end of the log
        const logBySector = new Map<string, SectorActivityEntry[]>();
        for (const entry of previousState.sector_activity_log) {
            const key = activityKey(entry);
            const existing = logBySector.get(key) ?? [];
            existing.push(entry);
            logBySector.set(key, existing);
        }
        for (const [sectorId, entries] of logBySector) {
            // Sort by turn descending to count consecutive quiet from most recent
            const sorted = [...entries].sort((a, b) => b.turn - a.turn);
            let quietCount = 0;
            for (const e of sorted) {
                if (e.activity === 'quiet') {
                    quietCount++;
                } else {
                    break;
                }
            }
            quietTurnsBySector.set(sectorId, quietCount);
        }
    }

    // Concentration-detected sectors from intel
    const concentrationSectors = new Set<string>();
    for (const [sectorId, detected] of Object.entries(intelPicture.concentration_detected)) {
        if (detected) concentrationSectors.add(sectorId);
    }

    // Process each sector with activity data
    const sortedSectorIds = [...activityBySector.keys()].sort(strictCompare);
    for (const sectorId of sortedSectorIds) {
        const activity = activityBySector.get(sectorId)!;
        const prevQuietTurns = quietTurnsBySector.get(activityKey(activity)) ?? 0;
        const totalQuiet = activity.activity === 'quiet' ? prevQuietTurns + 1 : 0;

        // Check enemy intent from belief layer (preferred) or raw intel (fallback)
        let enemyMassing = false;
        if (beliefState) {
            const zoneBelief = findZoneBeliefForSector(sectorId, zones, beliefState, sectors);
            enemyMassing = zoneBelief?.estimated_enemy_intent === 'mass';
        } else {
            enemyMassing = concentrationSectors.has(sectorId);
        }

        // Determine the recommended stance
        let newStance: SectorStance | null = null;
        let reason = '';

        const situation = sectorSituations?.[sectorId];
        let standing = false;
        if (activity.activity === 'overrun') {
            // Territory lost — fortify regardless of personality
            newStance = 'fortify';
            reason = 'territory overrun — maximum defensive posture';
        } else if (situation?.truce_line) {
            // A truce line: no shooting, a thin observation screen (Graz RS-HRHB truce).
            newStance = 'screening';
            reason = 'truce line — screening';
            standing = true;
        } else if (situation?.own_operation_staging) {
            // Our own operation stages or runs from this OG: keep its reserves mobile.
            newStance = 'elastic';
            reason = 'own operation staging — elastic defence keeps reserves free';
            standing = true;
        } else if (enemyMassing) {
            // Enemy concentration detected
            if (personality.aggression > 0.6) {
                newStance = 'active_defense';
                reason = 'enemy massing detected — aggressive commander prefers active defense';
            } else {
                newStance = 'fortify';
                reason = 'enemy massing detected — fortifying sector';
            }
        } else if (activity.activity === 'contested') {
            // Heavy combat
            if (personality.caution > 0.5) {
                newStance = 'fortify';
                reason = 'heavy combat — cautious commander fortifying';
            } else {
                newStance = 'defend';
                reason = 'heavy combat — holding the line';
            }
        } else if (activity.activity === 'active') {
            newStance = 'defend';
            reason = 'active enemy engagement — defending';
        } else if (totalQuiet >= QUIET_TURNS_FOR_SCREENING
                && (threatRatioBySector.get(sectorId) ?? 0) < SCREENING_MAX_THREAT_RATIO
                && personality.aggression > 0.4) {
            // Quiet sector — aggressive commanders thin the line to free reserves
            // Guard: only when threat_ratio is genuinely low; high-threat sectors stay at defend.
            newStance = 'screening';
            reason = `quiet for ${totalQuiet} turns — thinning line to free reserves`;
        } else if (totalQuiet >= QUIET_TURNS_FOR_SCREENING
                && (threatRatioBySector.get(sectorId) ?? 0) < SCREENING_MAX_THREAT_RATIO
                && personality.caution <= 0.5) {
            // Even moderate commanders consider screening after prolonged quiet
            newStance = 'screening';
            reason = `quiet for ${totalQuiet} turns — screening posture`;
        }

        // Only emit a change if we have a recommendation. Ground lost or fighting in the
        // sector this turn is contact and re-postures at once; anything else is intel.
        if (newStance !== null) {
            const contact = activity.activity === 'overrun'
                || activity.activity === 'contested'
                || activity.activity === 'active';
            changes.push({
                sector_id: sectorId, new_stance: newStance, reason,
                trigger: standing ? 'situation' : contact ? 'contact' : 'intel',
            });
        }
    }

    return changes;
}

// ═══════════════════════════════════════════════════════════════════════════
// 4. Reserve Shifting
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Shift reserves from quiet/surplus zones to threatened zones.
 *
 * Rules:
 * - Only shift from zones with surplus > 0
 * - Never shift from besieged zones
 * - Prefer shifting from same-corps zones (closest first)
 * - Aggressive commanders shift more readily
 */
function computeReserveShifts(
    zones: ZoneAssessment[],
    threats: ThreatAssessment,
    surplusPool: BrigadeEvaluation[],
    previousState: CommanderState | null,
    personality: OfficerPersonality,
    beliefState: CommanderBeliefState | null,
): Array<{ brigade_id: FormationId; from_zone: ZoneId; to_zone: ZoneId; reason: string }> {
    const shifts: Array<{ brigade_id: FormationId; from_zone: ZoneId; to_zone: ZoneId; reason: string }> = [];

    // Identify zones that escalated in threat
    const previousThreatByZone = new Map<string, string>();
    if (previousState) {
        for (const tz of previousState.threat_assessment.threatened_zones) {
            previousThreatByZone.set(tz.zone_id, tz.threat_level);
        }
    }

    const THREAT_RANK: Record<string, number> = { low: 0, medium: 1, high: 2, critical: 3 };

    // Find zones that escalated to high or critical
    const escalatedZones: ZoneAssessment[] = [];
    const sortedZones = [...zones].sort((a, b) => strictCompare(a.zone_id, b.zone_id));

    for (const zone of sortedZones) {
        const currentThreat = threats.threatened_zones.find(tz => tz.zone_id === zone.zone_id);
        if (!currentThreat) continue;

        const currentRank = THREAT_RANK[currentThreat.threat_level] ?? 0;
        const prevRank = THREAT_RANK[previousThreatByZone.get(zone.zone_id) ?? 'low'] ?? 0;

        // Zone escalated and is now high or critical
        if (currentRank > prevRank && currentRank >= 2) {
            escalatedZones.push(zone);
        }
    }

    if (escalatedZones.length === 0) return shifts;

    // Sort escalated zones by believed enemy strength (highest first) for priority
    if (beliefState) {
        escalatedZones.sort((a, b) => {
            const beliefA = beliefState.zone_beliefs.find(zb => zb.zone_id === a.zone_id);
            const beliefB = beliefState.zone_beliefs.find(zb => zb.zone_id === b.zone_id);
            return (beliefB?.estimated_enemy_strength ?? 0) - (beliefA?.estimated_enemy_strength ?? 0);
        });
    }

    // Find donor zones: surplus > 0, not besieged
    const donorZones: ZoneAssessment[] = [];
    for (const zone of sortedZones) {
        if (zone.posture === 'besieged') continue;
        if (zone.surplus_brigades.length === 0) continue;

        // Don't strip zones that are themselves threatened
        const zoneThreat = threats.threatened_zones.find(tz => tz.zone_id === zone.zone_id);
        if (zoneThreat && THREAT_RANK[zoneThreat.threat_level] >= 2) continue;

        donorZones.push(zone);
    }

    // Build surplus brigade lookup by zone
    const surplusByZone = new Map<string, FormationId[]>();
    for (const zone of donorZones) {
        surplusByZone.set(zone.zone_id, [...zone.surplus_brigades]);
    }

    // For each escalated zone, pull reserves from donors
    // Aggressive commanders shift more readily — limit shifts for cautious commanders
    const maxShiftsPerZone = personality.aggression > 0.6 ? 3
        : personality.caution > 0.5 ? 1
        : 2;

    for (const targetZone of escalatedZones) {
        let shifted = 0;

        // Try donors sorted deterministically
        for (const donorZone of donorZones) {
            if (shifted >= maxShiftsPerZone) break;

            const available = surplusByZone.get(donorZone.zone_id);
            if (!available || available.length === 0) continue;

            // Take one brigade from this donor
            const brigadeId = available.shift()!;
            shifts.push({
                brigade_id: brigadeId,
                from_zone: donorZone.zone_id,
                to_zone: targetZone.zone_id,
                reason: `threat escalation in ${targetZone.zone_id} — shifting reserve from ${donorZone.zone_id}`,
            });
            shifted++;
        }
    }

    return shifts;
}

// ═══════════════════════════════════════════════════════════════════════════
// 5. Plan Suspension
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Check whether the current plan should be suspended.
 *
 * Suspend if:
 * - A zone the plan depends on (staging_zone) becomes threatened (high/critical)
 * - The corps lost 2+ brigades assigned to the plan during concentration
 */
function evaluatePlanSuspension(
    currentPlan: CommanderPlan | null,
    zones: ZoneAssessment[],
    threats: ThreatAssessment,
    previousState: CommanderState | null,
    _turn: number,
): { suspend_plan: boolean; suspend_reason?: string } {
    if (!currentPlan) return { suspend_plan: false };
    if (currentPlan.status === 'suspended' || currentPlan.status === 'abandoned') {
        return { suspend_plan: false };
    }

    // Check 1: Staging zone threatened
    const stagingThreat = threats.threatened_zones.find(
        tz => tz.zone_id === currentPlan.staging_zone,
    );
    // Suspend only on critical (active territory loss) — high is structural baseline for
    // narrow-corridor corps (e.g. Posavina) and must not permanently veto offensive action.
    if (stagingThreat && stagingThreat.threat_level === 'critical') {
        return {
            suspend_plan: true,
            suspend_reason: `staging zone ${currentPlan.staging_zone} under critical threat`,
        };
    }

    // Check 2: Plan brigade losses during concentration
    if (currentPlan.status === 'concentrating' && previousState) {
        const planBrigades = new Set(currentPlan.assigned_brigades);
        let lostCount = 0;

        // Check which plan brigades are no longer in any zone (dissolved or lost)
        const allCurrentBrigades = new Set<string>();
        for (const zone of zones) {
            for (const brigId of zone.assigned_brigades) {
                allCurrentBrigades.add(brigId);
            }
        }

        for (const brigId of planBrigades) {
            if (!allCurrentBrigades.has(brigId)) {
                lostCount++;
            }
        }

        if (lostCount >= PLAN_SUSPENSION_LOSS_THRESHOLD) {
            return {
                suspend_plan: true,
                suspend_reason: `lost ${lostCount} plan brigades during concentration`,
            };
        }
    }

    // Check 3: Any target OSID of the plan now in a critical-threat zone
    for (const tz of threats.threatened_zones) {
        if (tz.threat_level !== 'critical') continue;
        const zone = zones.find(z => z.zone_id === tz.zone_id);
        if (!zone) continue;

        // If any of the plan's target OSIDs are now in a critically threatened zone
        // that means the enemy is pushing into our territory near the objective
        for (const targetOsid of currentPlan.target_osids) {
            if (zone.osids.includes(targetOsid)) {
                return {
                    suspend_plan: true,
                    suspend_reason: `target OSID ${targetOsid} in critically threatened zone ${zone.zone_id}`,
                };
            }
        }
    }

    return { suspend_plan: false };
}

// ═══════════════════════════════════════════════════════════════════════════
// 6. Reinforcement Requests
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Build reinforcement requests to army HQ based on zone deficits and commitment ratios.
 *
 * Priority:
 * - deficit > 2 → critical
 * - commitment_ratio > 8 → high
 * - deficit 1-2 → medium
 * - otherwise no request
 */
function buildReinforcementRequests(
    zones: ZoneAssessment[],
): Array<{ zone_id: ZoneId; brigades_needed: number; priority: 'critical' | 'high' | 'medium' | 'low' }> {
    const requests: Array<{ zone_id: ZoneId; brigades_needed: number; priority: 'critical' | 'high' | 'medium' | 'low' }> = [];

    const sortedZones = [...zones].sort((a, b) => strictCompare(a.zone_id, b.zone_id));

    for (const zone of sortedZones) {
        if (zone.deficit <= 0 && zone.commitment_ratio <= HIGH_COMMITMENT_THRESHOLD) continue;

        let priority: 'critical' | 'high' | 'medium' | 'low';
        let brigadesNeeded: number;

        if (zone.deficit > CRITICAL_DEFICIT_THRESHOLD) {
            priority = 'critical';
            brigadesNeeded = zone.deficit;
        } else if (zone.commitment_ratio > HIGH_COMMITMENT_THRESHOLD) {
            priority = 'high';
            // Estimate brigades needed to bring commitment ratio to acceptable level
            // target: commitment_ratio ≈ 6 (MEDIUM_THREAT_COMMITMENT from assess.ts)
            const targetBrigades = Math.ceil(zone.front_edge_count / 6);
            brigadesNeeded = Math.max(1, targetBrigades - zone.assigned_brigades.length);
        } else if (zone.deficit > 0) {
            priority = 'medium';
            brigadesNeeded = zone.deficit;
        } else {
            continue;
        }

        requests.push({
            zone_id: zone.zone_id,
            brigades_needed: brigadesNeeded,
            priority,
        });
    }

    return requests;
}

// ═══════════════════════════════════════════════════════════════════════════
// Helpers — belief layer integration
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Find the zone belief covering a given sector by checking OSID overlap
 * between the sector's territory_osids and each zone's OSIDs.
 */
function findZoneBeliefForSector(
    sectorId: string,
    zones: ZoneAssessment[],
    beliefState: CommanderBeliefState,
    sectors: readonly CorpsFrontSector[],
): ZoneBelief | undefined {
    const sector = sectors.find(s => s.sector_id === sectorId);
    if (!sector) return undefined;

    // Find the zone whose OSIDs overlap with this sector's territory
    for (const zone of zones) {
        if (zone.osids.some(osid => sector.territory_osids.includes(osid))) {
            return beliefState.zone_beliefs.find(zb => zb.zone_id === zone.zone_id);
        }
    }
    return undefined;
}
