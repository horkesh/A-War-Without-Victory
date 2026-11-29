import type { BrigadeEvaluationContext, SectorMarchExit, SectorMarchObservation } from './bot_brigade_eval_types.js';
import { findNearestFriendlyOsidInSet, findNearestFriendlyOsidDestination, getCorpsBrigadeCountAtOsid, isMovementDestinationRisky } from './bot_brigade_context.js';
import { strictCompare } from '../../state/validateGameState.js';
import { findAdjacentFrontGap, computeHopsToFront, COLUMN_MARCH_MIN_HOPS, findNearestOffensiveTarget } from './bot_brigade_movement_ai.js';
import { countFactionBrigadesAtOsid, countCorpsBrigadesAtOsid, MAX_CORPS_BRIGADES_PER_OSID } from './bot_brigade_context.js';
import { issueInteriorMovement } from './bot_brigade_movement_ai.js';
import {
    filterOffensiveTargetsToRoutineScope,
    filterToRoutineScope,
    hasActiveOperationCommitment,
    isDestinationInRoutineScope,
    resolveRoutineMovementScope,
    withOperationAuthorizedDestinations,
} from './brigade_routine_scope.js';
import { getPoliticalControllerOSID } from '../../state/settlement_control.js';
import {
    ENCLAVE_DEFINITIONS,
    getFormationEnclaveForMovement,
    isEnclaveBrigade,
    isEnclaveMovementDestinationAllowed,
    isOsidInSameEnclave,
    osidBelongsToEnclave,
} from './enclave_resilience.js';
import { munFromOsid, type Osid } from './osid_adjacency.js';
import type { CorpsFrontSector, FormationState, GameState, SettlementId } from '../../state/game_state.js';
import { botOrdersPerfTime } from './_perf_profile_bot_orders.js';

const SECTOR_MARCH_PROFILE_PREFIX = 'bot_orders.executeFactionDirectives.eval.sectorMarch';
const POCKET_EVACUATION_PROFILE_PREFIX = 'bot_orders.executeFactionDirectives.eval';
const RETURN_TO_CORPS_PROFILE_PREFIX = 'bot_orders.executeFactionDirectives.eval';

function sectorMarchProfileTime<T>(labelSuffix: string, fn: () => T): T {
    return botOrdersPerfTime(`${SECTOR_MARCH_PROFILE_PREFIX}${labelSuffix}`, fn);
}

function pocketEvacuationProfileTime<T>(labelSuffix: string, fn: () => T): T {
    return botOrdersPerfTime(`${POCKET_EVACUATION_PROFILE_PREFIX}${labelSuffix}`, fn);
}

function returnToCorpsProfileTime<T>(labelSuffix: string, fn: () => T): T {
    return botOrdersPerfTime(`${RETURN_TO_CORPS_PROFILE_PREFIX}${labelSuffix}`, fn);
}

export function isEnclaveSectorMarchDestinationAllowed(
    brigade: FormationState,
    loc: string,
    destination: string,
): boolean {
    return isEnclaveMovementDestinationAllowed(brigade, loc, destination);
}

function restrictSectorMarchDestinations(
    brigade: FormationState,
    loc: string,
    candidates: ReadonlySet<string>,
): Set<string> {
    return new Set([...candidates].filter(osid => (
        isEnclaveSectorMarchDestinationAllowed(brigade, loc, osid)
    )));
}

/**
 * DISPLACED-LINE-NO-RETURN (ruling §90, Fable 15 appendix A): a committed relief march
 * (`empty_sector_relief: true`) aims at the target sector's front cells in the brigade's own home
 * municipality when the sector has any; otherwise the target set is left as it is. "To the home
 * sector" is not home: its nearest front cell can lie in another municipality.
 */
function restrictReliefTargetToHomeMunicipality(
    brigade: FormationState,
    reassign: { empty_sector_relief?: true },
    targetOsids: Set<string>,
): Set<string> {
    if (reassign.empty_sector_relief !== true || !brigade.home_osid) return targetOsids;
    const homeMunicipality = munFromOsid(brigade.home_osid);
    if (!homeMunicipality) return targetOsids;
    const homeCells = new Set([...targetOsids].filter((osid) => munFromOsid(osid) === homeMunicipality));
    return homeCells.size > 0 ? homeCells : targetOsids;
}

/**
 * ═══════════════════════════════════════════════════════════════
 * OWNERSHIP: Canonical
 * DOMAIN:    Sector march evaluation — brigade-to-front positioning
 * ═══════════════════════════════════════════════════════════════
 *
 * DECIDES:   Whether a brigade should column-march to its assigned sector front
 * WRITES:    brigade_movement_orders (column march to sector front)
 * READS:     sector sub_segments.friendly_osids, directive.sector_reassignment_orders
 * MUST NOT:  reassign a brigade to a different corps sector
 *
 * UPSTREAM:  commander_loop.ts sector assignment
 * DOWNSTREAM: osid_column_movement.ts (executes the column march)
 *
 * TRUTH INVARIANTS:
 * - Only marches within the brigade's already-assigned sector (T1 assignment is authoritative)
 * - Enclave brigades respect enclave lock (isEnclaveBrigade check)
 *
 * MOVEMENT TIER: T2 — Tactical Routing (Sector March) (see MOVEMENT_AUTHORITY.md)
 * ═══════════════════════════════════════════════════════════════
 */

/**
 * True if this brigade is in a corps sector's **assigned** line (not reserve) roster but its
 * `location_osid` is not one of that sector's front OSIDs (`sub_segments[].friendly_osids`).
 * Used to bypass defend-only gates so line units can column-march to the sector front first.
 * Reserve brigades (one hop behind) are intentionally excluded.
 */
export function assignedBrigadeNotOnSectorFrontOsids(
    state: GameState,
    brigade: FormationState,
    loc: string,
    assignedSectorFrontOsids?: Set<string> | null,
): boolean {
    if (assignedSectorFrontOsids !== undefined) {
        return assignedSectorFrontOsids != null
            && assignedSectorFrontOsids.size > 0
            && !assignedSectorFrontOsids.has(loc);
    }
    const sectors = state.military.corps_front_sectors;
    if (!sectors) return false;
    for (const sid of Object.keys(sectors).sort(strictCompare)) {
        const sec = sectors[sid]!;
        if (!sec.assigned_brigade_ids.includes(brigade.id)) continue;
        const frontSet = new Set<string>();
        for (const ss of sec.sub_segments) {
            for (const o of ss.friendly_osids) frontSet.add(o);
        }
        if (frontSet.size === 0) continue;
        return !frontSet.has(loc);
    }
    return false;
}

export function isCurrentSectorRetroactiveTooth(sector: CorpsFrontSector, loc: string): boolean {
    for (const ss of sector.sub_segments) {
        if (ss.friendly_osids.includes(loc)) {
            return ss.friendly_osids.length === 1;
        }
    }
    return false;
}

function newSectorMarchObservation(): SectorMarchObservation {
    return {
        exit: null,
        evaluator_result: null,
        operation_commitment: null,
        routine_scope_source: null,
        routine_scope_restricted: null,
        routine_scope_sub_segment_id: null,
        routine_scope_size: null,
        assigned_sector_id: null,
        is_reserve: null,
        reassignment_order_present: false,
        reassignment_to_sector_id: null,
        reassignment_target_found: null,
        loc_in_scoped_front: null,
        scoped_front_size: null,
        allowed_front_size: null,
        tooth_blocked: false,
        selected_destination: null,
        selected_destination_in_scoped_front: null,
    };
}

function markSectorMarchExit(obs: SectorMarchObservation | undefined, exit: SectorMarchExit, destination?: string): void {
    if (!obs) return;
    obs.exit = exit;
    if (destination !== undefined) obs.selected_destination = destination;
}

/**
 * Opt-in observation wrapper. The evaluator body is unchanged; `obs` exists only when the dispatcher topic
 * supplied `ctx.sectorMarchObserver`, so topic-off runs do no observation work and emit nothing.
 */
export function evaluateSectorMarch(ctx: BrigadeEvaluationContext): boolean {
    const obs = ctx.sectorMarchObserver ? newSectorMarchObservation() : undefined;
    const handled = evaluateSectorMarchImpl(ctx, obs);
    if (obs && ctx.sectorMarchObserver) {
        obs.evaluator_result = handled;
        if (obs.exit === null) obs.exit = handled ? 'unlabeled_true' : 'fallthrough_false';
        ctx.sectorMarchObserver(obs);
    }
    return handled;
}

function evaluateSectorMarchImpl(ctx: BrigadeEvaluationContext, obs: SectorMarchObservation | undefined): boolean {
    const { brigade, state, faction, loc, adjacency, reverseMap, activeOp, result, graphAnalysis, columnAssignments, directive, sectorAssignment, assignedSectorFrontOsids, corpsBrigadeCountsByOsid } = ctx;
    // Movement authority is "has an operational commitment" (ANY active op type), not the
    // narrower sector-attack-evaluator flag. See `hasActiveOperationCommitment`.
    const hasOperationCommitment = hasActiveOperationCommitment(activeOp, brigade.id);
    if (obs) obs.operation_commitment = hasOperationCommitment;
    // Shared routine-movement scope (owner packet 2026-09-17): discretionary front
    // repositioning is limited to the brigade's assigned sub-segment front. Authorized
    // movement (operation, authored/triggered pre-staging, explicit reassignment, lifecycle)
    // is produced elsewhere and is not narrowed here.
    const routineScope = resolveRoutineMovementScope(state, brigade);
    if (obs) {
        obs.routine_scope_source = routineScope.source;
        obs.routine_scope_restricted = routineScope.restricted;
        obs.routine_scope_sub_segment_id = routineScope.assignedSubSegmentId ?? null;
        obs.routine_scope_size = routineScope.destinations.size;
    }
    const countCorpsAt = (osid: Osid): number => corpsBrigadeCountsByOsid
        ? getCorpsBrigadeCountAtOsid(corpsBrigadeCountsByOsid, brigade.corps_id, osid)
        : countCorpsBrigadesAtOsid(state, faction, brigade.corps_id, osid);
    const offAssignedFront = sectorMarchProfileTime('.offAssignedFront', () =>
        assignedBrigadeNotOnSectorFrontOsids(state, brigade, loc, assignedSectorFrontOsids)
    );

    // --- Sector reassignment: corps AI issued explicit reassignment order ---
    // Must be checked BEFORE "stay on sector" logic, otherwise a brigade already
    // on its current sector's front returns true and evaluateFrontCoverage (which
    // also processes sector_reassignment_orders) never runs.
    if (!hasOperationCommitment && sectorMarchProfileTime('.sectorReassignment', () => {
        if (directive?.sector_reassignment_orders && state.military.corps_front_sectors) {
            const reassign = directive.sector_reassignment_orders.find(r => r.brigade_id === brigade.id);
            if (reassign) {
                const targetSec = state.military.corps_front_sectors[reassign.to_sector_id];
                if (obs) {
                    obs.reassignment_order_present = true;
                    obs.reassignment_to_sector_id = reassign.to_sector_id;
                    obs.reassignment_target_found = targetSec != null;
                }
                if (targetSec) {
                    const targetOsids = new Set<string>();
                    for (const ss of targetSec.sub_segments) {
                        for (const o of ss.friendly_osids) targetOsids.add(o);
                    }
                    const allowedTargetOsids = restrictSectorMarchDestinations(
                        brigade, loc, restrictReliefTargetToHomeMunicipality(brigade, reassign, targetOsids),
                    );
                    if (allowedTargetOsids.size > 0 && !allowedTargetOsids.has(loc)) {
                        const dest = findNearestFriendlyOsidDestination(state, faction, loc, adjacency, reverseMap, allowedTargetOsids);
                        if (dest) {
                            markSectorMarchExit(obs, 'explicit_reassignment_march', dest);
                            result.column_march_orders[brigade.id] = dest;
                            result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
                            return true;
                        }
                    }
                }
            }
        }
        return false;
    })) return true;

    // --- Sector march: brigade assigned/reserve in a sector but not on its front → column march ---
    // This overrides home defense: the corps needs this brigade at the front.
    // Op participants are exempt: they march toward objectives (evaluateSectorAttack handles them).
    // The old `|| offAssignedFront` caused oscillation — op participants advancing off-sector
    // were rerouted back to sector front every turn, producing ZEA and recovery-no-attempt.
    const sectors = state.military.corps_front_sectors;
    if (sectors && !hasOperationCommitment) {
        const { assignedSector, isReserve, cachedFrontSet } = sectorMarchProfileTime('.sectorAssignmentContext', () => {
            let resolvedSector = sectorAssignment?.sector ?? null;
            let resolvedIsReserve = sectorAssignment?.isReserve ?? false;
            let resolvedFrontSet = sectorAssignment?.frontOsids ?? null;
            if (sectorAssignment === undefined) {
                sectorMarchProfileTime('.assignedSectorLookup', () => {
                    for (const sid of Object.keys(sectors).sort(strictCompare)) {
                        const sec = sectors[sid]!;
                        if (sec.assigned_brigade_ids.includes(brigade.id)) {
                            resolvedSector = sec;
                            break;
                        }
                        if (sec.reserve_brigade_ids.includes(brigade.id)) {
                            resolvedSector = sec;
                            resolvedIsReserve = true;
                            break;
                        }
                    }
                });
            }
            return { assignedSector: resolvedSector, isReserve: resolvedIsReserve, cachedFrontSet: resolvedFrontSet };
        });
        if (assignedSector) {
            const sector = assignedSector;
            if (obs) {
                obs.assigned_sector_id = assignedSector.sector_id;
                obs.is_reserve = isReserve;
            }
            // If brigade has a pending return-to-home movement order, normally don't override it.
            // Exception: line-assigned brigades that are still off their assigned sector front
            // must be pulled to the sector front (root fix for rear lock-in).
            const pendingMove = state.military.brigade_movement_orders?.[brigade.id];
            if (sectorMarchProfileTime('.pendingHomeReturn', () => {
                if (!pendingMove) return false;
                const destSids = pendingMove.destination_sids ?? [];
                const homeOsid = brigade.home_osid;
                return homeOsid != null
                    && destSids.some((d: string) => d === homeOsid)
                    && !offAssignedFront;
            })) { markSectorMarchExit(obs, 'pending_home_return_false'); return false; } // Returning home — don't redirect to sector front

            const frontSet = sectorMarchProfileTime('.frontSet', () => {
                const resolvedFrontSet = cachedFrontSet ?? new Set<string>();
                if (!cachedFrontSet) {
                    for (const ss of sector.sub_segments) {
                        for (const o of ss.friendly_osids) resolvedFrontSet.add(o);
                    }
                }
                return resolvedFrontSet;
            });
            // Routine scope: only the assigned sub-segment front is a legal discretionary
            // destination. Unrestricted (unassigned/reserve/stale) leaves the set unchanged.
            const scopedFrontSet = filterToRoutineScope(routineScope, frontSet);
            const offSectorFront = sectorMarchProfileTime('.frontMembership', () => !scopedFrontSet.has(loc));
            if (obs) {
                obs.loc_in_scoped_front = !offSectorFront;
                obs.scoped_front_size = scopedFrontSet.size;
            }
            if (offSectorFront) {
                // Reserve brigades only column march if deep rear (2+ hops).
                // 1-hop reserves stay put when the sector already has line holders. If the
                // sector has no line holder, the reserve must march forward to close the seam.
                if (isReserve) {
                    const neighbors = adjacency.get(loc as Osid) ?? [];
                    const nearFront = sectorMarchProfileTime('.reserveNearFront', () => neighbors.some(n => {
                        const nAnalysis = graphAnalysis.osid_analysis.get(n as Osid);
                        return nAnalysis != null && nAnalysis.enemy_neighbors.length > 0;
                    }));
                    if (nearFront && sector.assigned_brigade_ids.length > 0) {
                        markSectorMarchExit(obs, 'reserve_near_front_stay_false');
                        return false;
                    }
                }
                // Not on sector front — column march there (use actual destination
                // for multi-hop Dijkstra pathfinding, not just first step)
                // Enclave brigades must NOT march outside their enclave — they defend their pocket.
                // Without this, Goražde brigades march to Visoko via temporary corridors.
                if (scopedFrontSet.size > 0) {
                    if (isEnclaveBrigade(brigade)) {
                        const hasEnclaveTarget = sectorMarchProfileTime('.enclaveGuard', () =>
                            [...scopedFrontSet].some(f => isOsidInSameEnclave(loc, f))
                        );
                        if (!hasEnclaveTarget) {
                            markSectorMarchExit(obs, 'enclave_no_front_target_defend');
                            result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
                            return true;
                        }
                    }
                    const allowedFrontSet = sectorMarchProfileTime('.enclaveDestinationGuard', () =>
                        restrictSectorMarchDestinations(brigade, loc, scopedFrontSet)
                    );
                    if (obs) obs.allowed_front_size = allowedFrontSet.size;
                    if (allowedFrontSet.size === 0) {
                        markSectorMarchExit(obs, 'allowed_front_empty_defend');
                        result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
                        return true;
                    }
                    const dest = sectorMarchProfileTime('.destination', () =>
                        findNearestFriendlyOsidDestination(state, faction, loc, adjacency, reverseMap, allowedFrontSet)
                    );
                    if (dest) {
                        // "Do not garrison the tooth" guard:
                        // A single-OSID sub-segment has no lateral support — if the tooth is risky
                        // (salient: ≥3 enemy neighbors, or cut-off risk: ≤1 friendly neighbor),
                        // the brigade should not march there. Fall through to corps-wide rerouting.
                        const isToothDest = sector.sub_segments.some(
                            ss => ss.friendly_osids.length === 1 && ss.friendly_osids[0] === dest
                        );
                        if (isToothDest && graphAnalysis && isMovementDestinationRisky(dest as Osid, graphAnalysis)) {
                            // Don't issue march order — fall through to trap remediation below
                            if (obs) obs.tooth_blocked = true;
                        } else {
                            // No home-distance cap: destination is always chosen from **this sector's**
                            // front OSIDs. Corps assignment already binds the brigade to this sector;
                            // capping by home↔front distance stranded line units in the rear (see
                            // brigade rear audits 2026-03-27). Reserve / enclave carve-outs above.
                            markSectorMarchExit(obs, 'scoped_front_march', dest);
                            if (obs) obs.selected_destination_in_scoped_front = scopedFrontSet.has(dest);
                            result.column_march_orders[brigade.id] = dest;
                            result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
                            return true;
                        }
                    }
                    // Trap remediation: assigned sector front may be disconnected from brigade location.
                    // Re-route within corps to nearest reachable sector-front OSID to avoid rear lock-in.
                    // Risky single-OSID sub-segment teeth are excluded from the rerouting set —
                    // picking the same tooth as the previous guard just blocked achieves nothing.
                    // If the entire corps front is teeth with no safe alternative, suppress the march
                    // (brigade holds at current depth position — reactive defense).
                    if (sectorMarchProfileTime('.trapReroute', () => {
                        const corpsId = brigade.corps_id;
                        if (corpsId) {
                            const reachableCorpsFront = new Set<string>();
                            for (const sid of Object.keys(sectors).sort(strictCompare)) {
                                const sec = sectors[sid]!;
                                if (sec.corps_id !== corpsId) continue;
                                for (const ss of sec.sub_segments) {
                                    const isTooth = ss.friendly_osids.length === 1;
                                    for (const o of ss.friendly_osids) {
                                        if (isTooth && graphAnalysis && isMovementDestinationRisky(o as Osid, graphAnalysis)) {
                                            continue; // exclude risky tooth from rerouting candidates
                                        }
                                        reachableCorpsFront.add(o);
                                    }
                                }
                            }
                            const scopedReachableCorpsFront = filterToRoutineScope(routineScope, reachableCorpsFront);
                            const allowedCorpsFront = restrictSectorMarchDestinations(
                                brigade, loc, scopedReachableCorpsFront,
                            );
                            if (allowedCorpsFront.size > 0) {
                                const rerouteDest = findNearestFriendlyOsidDestination(
                                    state, faction, loc, adjacency, reverseMap, allowedCorpsFront
                                );
                                if (rerouteDest) {
                                    markSectorMarchExit(obs, 'trap_corps_front_reroute', rerouteDest);
                                    if (obs) obs.selected_destination_in_scoped_front = scopedFrontSet.has(rerouteDest);
                                    result.column_march_orders[brigade.id] = rerouteDest;
                                    result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
                                    return true;
                                }
                            }
                            // No safe corps front available — suppress march (hold at current depth position).
                        }
                        return false;
                    })) return true;
                }
            } else {
                // Already on assigned sector front: cancel stale home-return column orders.
                const pendingMove = state.military.brigade_movement_orders?.[brigade.id];
                if (pendingMove) {
                    const homeOsid = brigade.home_osid;
                    const destSids = pendingMove.destination_sids ?? [];
                    if (homeOsid && destSids.some((d: string) => d === homeOsid)) {
                        delete state.military.brigade_movement_orders?.[brigade.id];
                    }
                }
                // ── Retroactive-tooth eviction guard ─────────────────────────────────
                // A brigade can arrive at a sub-segment that was multi-OSID at the time
                // (safe), but the enemy then captures the adjacent OSIDs leaving it as a
                // sole-OSID sub-segment retroactively. No eviction happens automatically,
                // so the brigade is stuck on a tooth indefinitely.
                //
                // Conditions to evict:
                //   1. The brigade's sub-segment has exactly one friendly_osid (the tooth).
                //   2. That OSID is flagged risky by isMovementDestinationRisky.
                //   3. No column march is already in flight (pendingMove is falsy).
                //   4. The OSID is NOT in must_hold_osids_by_corps for this brigade's corps.
                //   5. The brigade is not disrupted (disrupted_turns > 0).
                if (sectorMarchProfileTime('.retroactiveTooth', () => {
                    if (!pendingMove && graphAnalysis) {
                        const corpsIdEvict = brigade.corps_id;
                        const isRetroactiveTooth = !isReserve
                            && isCurrentSectorRetroactiveTooth(sector, loc);
                        if (isRetroactiveTooth && isMovementDestinationRisky(loc as Osid, graphAnalysis)) {
                            // Check must_hold override
                            const mustHoldOsids: string[] =
                                (corpsIdEvict ? (state.military.must_hold_osids_by_corps?.[corpsIdEvict] ?? []) : []);
                            const isMustHold = mustHoldOsids.includes(loc);
                            // Check disruption
                            const isDisrupted = (brigade.disrupted_turns ?? 0) > 0;
                            if (!isMustHold && !isDisrupted) {
                                // Build safe destination set: all corps front OSIDs excluding the
                                // current tooth and any other risky sole-OSID teeth.
                                const safeFront = new Set<string>();
                                if (corpsIdEvict) {
                                    for (const sid of Object.keys(sectors).sort(strictCompare)) {
                                        const sec = sectors[sid]!;
                                        if (sec.corps_id !== corpsIdEvict) continue;
                                        for (const ss of sec.sub_segments) {
                                            const ssIsTooth = ss.friendly_osids.length === 1;
                                            for (const o of ss.friendly_osids) {
                                                if (o === loc) continue; // exclude current tooth
                                                if (ssIsTooth && isMovementDestinationRisky(o as Osid, graphAnalysis)) {
                                                    continue; // exclude other risky teeth
                                                }
                                                safeFront.add(o);
                                            }
                                        }
                                    }
                                }
                                const scopedSafeFront = filterToRoutineScope(routineScope, safeFront);
                                const allowedSafeFront = restrictSectorMarchDestinations(
                                    brigade, loc, scopedSafeFront,
                                );
                                if (allowedSafeFront.size > 0) {
                                    const evictDest = findNearestFriendlyOsidDestination(
                                        state, faction, loc, adjacency, reverseMap, allowedSafeFront
                                    );
                                    if (evictDest) {
                                        markSectorMarchExit(obs, 'retroactive_tooth_evict_march', evictDest);
                                        if (obs) obs.selected_destination_in_scoped_front = scopedFrontSet.has(evictDest);
                                        result.column_march_orders[brigade.id] = evictDest;
                                        result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
                                        return true;
                                    }
                                }
                                // No safe destination found — brigade is fully trapped; hold in place.
                            }
                        }
                    }
                    return false;
                })) return true;
                // ── End retroactive-tooth eviction guard ─────────────────────────────
                // Brigade IS on a sector front OSID. Check if this position is overstacked
                // while other front OSIDs in the same sector are under-covered.
                // This prevents brigades from piling into a corner front OSID (e.g. a single RS
                // pocket embedded in enemy territory) while the main sector front goes undefended.
                //
                // CRITICAL: Use columnAssignments to track planned departures/arrivals THIS turn.
                // Without this, all stacked brigades see the same static count and all pick the
                // same destination — causing perpetual ping-pong oscillation.
                if (sectorMarchProfileTime('.overstackRedistribution', () => {
                    const overstackGate = sectorMarchProfileTime('.overstackRedistribution.gate', () => {
                        const plannedDepartures = columnAssignments.get(loc as Osid) ?? 0;
                        // Negative values in columnAssignments = planned departures from this OSID
                        const effectiveCountHere = sectorMarchProfileTime('.overstackRedistribution.countHere', () =>
                            countCorpsAt(loc)
                            + Math.min(0, plannedDepartures) // departures reduce count
                        );
                        return effectiveCountHere > MAX_CORPS_BRIGADES_PER_OSID && scopedFrontSet.size > 1;
                    });
                    if (overstackGate) {
                        // Find least-covered other sector front OSID (prefer undefended, then lightly defended)
                        // ENCLAVE GUARD: enclave brigades must not redistribute to front OSIDs outside their
                        // enclave. Without this guard, Goražde brigades (tagged 'enclave') end up at Foča
                        // front OSIDs in the same sector when those OSIDs have fewer brigades.
                        const allowedFronts = restrictSectorMarchDestinations(brigade, loc, scopedFrontSet);
                        const otherFronts = sectorMarchProfileTime('.overstackRedistribution.rankCandidates', () =>
                            [...allowedFronts]
                                .filter(o => o !== loc)
                                .sort((a, b) => {
                                    const ca = countCorpsAt(a as Osid)
                                        + (columnAssignments.get(a as Osid) ?? 0);
                                    const cb = countCorpsAt(b as Osid)
                                        + (columnAssignments.get(b as Osid) ?? 0);
                                    return ca - cb || strictCompare(a, b);
                                })
                        );
                        const redistributed = sectorMarchProfileTime('.overstackRedistribution.candidateLoop', () => {
                            for (const candidate of otherFronts) {
                                // Check: would this destination be overstacked after planned arrivals?
                                const plannedAtDest = columnAssignments.get(candidate as Osid) ?? 0;
                                const destCount = sectorMarchProfileTime('.overstackRedistribution.destCount', () =>
                                    countCorpsAt(candidate as Osid)
                                    + Math.max(0, plannedAtDest) // arrivals increase count
                                );
                                if (destCount >= MAX_CORPS_BRIGADES_PER_OSID) continue; // already full

                                const dest = sectorMarchProfileTime('.overstackRedistribution.destination', () =>
                                    findNearestFriendlyOsidDestination(
                                        state, faction, loc, adjacency, reverseMap, new Set([candidate])
                                    )
                                );
                                // No isMovementDestinationRisky check here — the brigade is being
                                // ordered to a FRONT OSID in its own sector. Front OSIDs are inherently
                                // "risky" (adjacent to enemy) but that's where defenders must be.
                                if (dest) {
                                    result.column_march_orders[brigade.id] = dest;
                                    result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
                                    markSectorMarchExit(obs, 'overstack_redistribution_march', dest);
                                    if (obs) obs.selected_destination_in_scoped_front = scopedFrontSet.has(dest);
                                    // Track this movement so next brigade sees updated counts
                                    columnAssignments.set(loc as Osid, (columnAssignments.get(loc as Osid) ?? 0) - 1);
                                    columnAssignments.set(dest, (columnAssignments.get(dest) ?? 0) + 1);
                                    return true;
                                }
                            }
                            return false;
                        });
                        if (redistributed) return true;
                    }
                    return false;
                })) return true;
            }
        }
    }
    if (!hasOperationCommitment && getFormationEnclaveForMovement(brigade, loc)) {
        markSectorMarchExit(obs, 'enclave_final_defend');
        result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
        return true;
    }
    return false;
}

/**
 * Return-to-corps: orphaned brigades outside their corps territory march home.
 *
 * A brigade not assigned to any sector AND not in any of its corps's sector
 * territories is lost — it's in the wrong part of the map (e.g. Čajniče brigade
 * at Banja Luka). The commander recalls it by issuing a column march toward
 * home_osid. The brigade will eventually reach its corps's territory and get
 * assigned to a sector through the normal pipeline.
 */
export function evaluateReturnToCorps(ctx: BrigadeEvaluationContext): boolean {
    const { brigade, state, loc, adjacency, result, sectorAssignment, corpsTerritoryOsidsByCorps, activeOp } = ctx;

    if (hasActiveOperationCommitment(activeOp, brigade.id)) return false;

    // Only fires for brigades NOT in any sector
    if (!state.military.corps_front_sectors) return false;
    const sectors = state.military.corps_front_sectors;
    const isRostered = returnToCorpsProfileTime('.returnToCorps.rosterScan', () => {
        if (sectorAssignment !== undefined) return sectorAssignment != null;
        for (const s of Object.values(sectors)) {
            if (s.assigned_brigade_ids.includes(brigade.id)) return true;
            if ((s.reserve_brigade_ids ?? []).includes(brigade.id)) return true;
        }
        return false;
    });
    if (isRostered) return false;

    // Check: is the brigade in ANY of its target corps's sector territories?
    // Elite reserve loans remain owned by main staff in corps_id, but while on
    // loan they should route toward the receiving corps's sector footprint.
    const corpsId = brigade.elite_loan_state?.on_loan
        ? brigade.elite_loan_state.loaned_to_corps
        : brigade.corps_id;
    if (!corpsId) return false;
    const cachedCorpsTerritory = corpsTerritoryOsidsByCorps?.get(corpsId);
    const inCorpsTerritory = returnToCorpsProfileTime('.returnToCorps.territoryCheck', () => {
        if (cachedCorpsTerritory !== undefined) return cachedCorpsTerritory.has(loc);
        for (const sid of Object.keys(sectors).sort(strictCompare)) {
            const s = sectors[sid]!;
            if (s.corps_id === corpsId && s.territory_osids.includes(loc)) return true;
        }
        return false;
    });
    if (inCorpsTerritory) return false;

    // Brigade is orphaned and outside corps territory — march toward nearest
    // own-corps sector territory. BFS from current location through friendly
    // territory, looking for any OSID in a corps sector's territory.
    const pc = state.political.political_controllers ?? {};

    // Collect all own-corps territory OSIDs as BFS targets
    const corpsTerritory = returnToCorpsProfileTime('.returnToCorps.collectTargets', () => {
        if (cachedCorpsTerritory !== undefined) return cachedCorpsTerritory;
        const targets = new Set<string>();
        for (const sid of Object.keys(sectors).sort(strictCompare)) {
            const s = sectors[sid]!;
            if (s.corps_id === corpsId) {
                for (const o of [...s.territory_osids].sort(strictCompare)) targets.add(o);
            }
        }
        return targets;
    });
    if (corpsTerritory.size === 0) return false;
    const allowedCorpsTerritory = restrictSectorMarchDestinations(brigade, loc, corpsTerritory);
    if (allowedCorpsTerritory.size === 0) {
        result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
        return true;
    }

    // BFS from current location toward nearest corps territory OSID
    const { targetFound, parent } = returnToCorpsProfileTime('.returnToCorps.bfs', () => {
        const visited = new Set<string>([loc]);
        const parent = new Map<string, string>();
        const queue: string[] = [loc];
        let targetFound: string | null = null;
        let head = 0;
        while (head < queue.length && !targetFound) {
            const curr = queue[head++]!;
            const neighbors = adjacency.get(curr as Osid) ?? [];
            for (const n of neighbors) {
                if (visited.has(n)) continue;
                if (pc[n] !== brigade.faction) continue;
                visited.add(n);
                parent.set(n, curr);
                if (allowedCorpsTerritory.has(n)) { targetFound = n; break; }
                queue.push(n);
            }
        }
        return { targetFound, parent };
    });
    if (!targetFound) return false;

    // Walk back from target to loc to find the first step
    const step = returnToCorpsProfileTime('.returnToCorps.walkBack', () => {
        let nextStep = targetFound;
        while (parent.has(nextStep) && parent.get(nextStep) !== loc) {
            nextStep = parent.get(nextStep)!;
        }
        return nextStep;
    });
    if (step && step !== loc) {
        result.movement_orders[brigade.id] = step as Osid;
        result.posture_orders.push({ brigade_id: brigade.id, posture: 'hold' });
        return true;
    }
    return false;
}

/** Maximum territory OSIDs for a sector to be considered a "tiny pocket" worth evacuating. */
const POCKET_EVACUATION_MAX_TERRITORY = 2;

/**
 * Pocket evacuation: brigades in tiny ad-hoc pockets (<=2 territory OSIDs) that are
 * NOT named enclaves (Gorazde, Srebrenica, Sarajevo, etc.) should column-march toward
 * home rather than defending a strategically worthless pocket indefinitely.
 *
 * Placed after evaluateReturnToCorps and before hold/defense evaluations.
 */
export function evaluatePocketEvacuation(ctx: BrigadeEvaluationContext): boolean {
    const { brigade, state, loc, result, sectorAssignment, activeOp, cmd } = ctx;

    if (hasActiveOperationCommitment(activeOp, brigade.id)) return false;
    const isOperationStagingCell = (cmd?.active_operations ?? []).some(operation => (
        (operation.phase === 'planning' || operation.phase === 'execution')
        && (
            operation.staging_osid === loc
            || (operation.axes ?? []).some(axis => axis.staging_osid === loc)
        )
    ));
    if (isOperationStagingCell) return false;

    if (!state.military.corps_front_sectors) return false;

    // Find the sector this brigade is assigned to
    const sectors = state.military.corps_front_sectors;
    let assignedSector: (typeof sectors)[string] | null = sectorAssignment?.sector ?? null;
    if (sectorAssignment === undefined) {
        assignedSector = pocketEvacuationProfileTime('.pocketEvacuation.assignedSectorLookup', () => {
            for (const sid of Object.keys(sectors).sort(strictCompare)) {
                const sec = sectors[sid]!;
                if (sec.assigned_brigade_ids.includes(brigade.id)) {
                    return sec;
                }
            }
            return null;
        });
    } else {
        pocketEvacuationProfileTime('.pocketEvacuation.assignedSectorLookup', () => {
            return assignedSector;
        });
        if (sectorAssignment?.isReserve) {
            return false;
        }
    }
    if (!assignedSector) return false;

    // Only fire for tiny pockets
    if ((assignedSector.territory_osids?.length ?? 0) > POCKET_EVACUATION_MAX_TERRITORY) return false;

    // Don't evacuate named enclaves — they are strategically valuable and historically held
    const sectorTerritoryOsids = assignedSector.territory_osids ?? [];
    const isNamedEnclave = ENCLAVE_DEFINITIONS.some(enc =>
        sectorTerritoryOsids.some(osid => osidBelongsToEnclave(osid, enc))
    );
    if (isNamedEnclave) return false;

    // Don't evacuate disrupted brigades — they can't march
    if ((brigade.disrupted_turns ?? 0) > 0) return false;

    // Issue column march toward home_osid
    const homeOsid = brigade.home_osid;
    if (!homeOsid) return false;

    // Don't override existing movement orders
    const existingOrders = state.military.brigade_movement_orders ?? {};
    if (existingOrders[brigade.id]) return false;

    if (!state.military.brigade_movement_orders) {
        state.military.brigade_movement_orders = {};
    }
    const movementOrders = state.military.brigade_movement_orders;
    movementOrders[brigade.id] = {
        destination_sids: [homeOsid as SettlementId],
        stance: 'column',
    } as { destination_sids: SettlementId[] };

    result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
    return true;
}

export function evaluateFrontCoverage(ctx: BrigadeEvaluationContext): boolean {
    const { brigade, state, faction, loc, adjacency, reverseMap, activeOp, graphAnalysis, directive, corpsStance, adjEnemy, result, columnAssignments } = ctx;
    // Shared routine-movement scope: discretionary front repositioning is limited to the
    // assigned sub-segment front. Explicit `sector_reassignment_orders` (Rule 5b2) keep their
    // own authority and are not narrowed here. An active operation the brigade participates in
    // additionally authorizes its own staging/approach OSIDs, so operation movement is not
    // narrowed at T2 while T3/T6 would allow it (see `withOperationAuthorizedDestinations`).
    const routineScope = withOperationAuthorizedDestinations(
        resolveRoutineMovementScope(state, brigade), state, brigade.id, activeOp, adjacency, reverseMap,
    );

    // --- Rule 5b: Redeploy toward offensive target ---
    // On front but no offensive_target adjacent and there are excess brigades here:
    // Move along front toward the nearest offensive_target through friendly territory.
    if (adjEnemy.length > 0 && directive && directive.offensive_targets.length > 0 &&
        (corpsStance === 'offensive' || corpsStance === 'balanced')) {
        // Offensive targets are ENEMY OSIDs and the scope holds FRIENDLY front OSIDs; the two
        // are disjoint, so intersecting them would empty the set, invert `hasAdjacentTarget`
        // below and disable this rule outright. Scope them by ADJACENCY instead: a target is
        // in scope when the brigade can press it from a cell it may legally occupy. The value
        // `findNearestOffensiveTarget` returns is a first step and is NOT scope-checked.
        const redeployTargetSet = filterOffensiveTargetsToRoutineScope(
            routineScope, new Set(directive.offensive_targets), adjacency,
        );
        const hasAdjacentTarget = adjEnemy.some(o => redeployTargetSet.has(o));
        const factionHere = countFactionBrigadesAtOsid(state, faction, loc);
        if (!hasAdjacentTarget && factionHere >= 2) {
            // BFS through friendly territory toward nearest offensive_target neighbor
            const redeployTarget = findNearestOffensiveTarget(state, faction, loc, redeployTargetSet, adjacency, reverseMap, 6);
            if (redeployTarget) {
                if (!isMovementDestinationRisky(redeployTarget, graphAnalysis)) {
                    result.movement_orders[brigade.id] = redeployTarget;
                }
                result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
                return true;
            }
        }
    }

    // --- Rule 5b2: Sector reassignment from density equalization ---
    // Corps AI issued explicit reassignment orders — this brigade should column march
    // to its assigned sector. Only act if not heavily entrenched.
    if (directive?.sector_reassignment_orders && state.military.corps_front_sectors) {
        const reassign = directive.sector_reassignment_orders.find(r => r.brigade_id === brigade.id);
        if (reassign) {
            const targetSec = state.military.corps_front_sectors[reassign.to_sector_id];
            if (targetSec) {
                const sectorOsids = new Set<string>();
                for (const ss of targetSec.sub_segments) {
                    for (const o of ss.friendly_osids) sectorOsids.add(o);
                }
                const targetOsids = restrictReliefTargetToHomeMunicipality(brigade, reassign, sectorOsids);
                if (targetOsids.size > 0 && !targetOsids.has(loc)) {
                    const dest = findNearestFriendlyOsidInSet(state, faction, loc, adjacency, reverseMap, targetOsids);
                    if (dest) {
                        // Use column march for distant moves, 1-hop for adjacent
                        const hops = computeHopsToFront(loc, faction, adjacency, state, reverseMap, graphAnalysis);
                        if (hops >= COLUMN_MARCH_MIN_HOPS) {
                            result.column_march_orders[brigade.id] = dest;
                        } else {
                            result.movement_orders[brigade.id] = dest;
                        }
                        result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
                        return true;
                    }
                }
            }
        }
    }

    // --- Rule 5c: Reinforce under-density or empty sector ---
    // When this brigade is on a stacked front OSID (≥2 friendly brigades here) and
    // the directive flags under-density sectors, march to the nearest one.
    if (adjEnemy.length > 0 &&
        directive?.reinforce_sector_ids?.length &&
        state.military.corps_front_sectors &&
        countFactionBrigadesAtOsid(state, faction, loc) >= 2) {
        const targetOsids = new Set<string>();
        for (const sid of directive.reinforce_sector_ids) {
            const sec = state.military.corps_front_sectors[sid];
            if (!sec) continue;
            for (const ss of sec.sub_segments) {
                for (const o of ss.friendly_osids) targetOsids.add(o);
            }
        }
        // NOT routine-scoped: `reinforce_sector_ids` is the corps commander naming under-density
        // sectors for this brigade — an existing higher-priority authority, on the same footing
        // as Rule 5b2's `sector_reassignment_orders`. Those sectors are by construction OTHER
        // sectors, so narrowing them to the brigade's own sub-segment would empty the set in
        // exactly the case this rule exists for and kill corps density equalization.
        // This rule writes single-hop `movement_orders`, which T3 never revalidates (it skips
        // anything without `stance:'column'`) and which do not survive to T6, so it needs no
        // authority exemption downstream.
        if (targetOsids.size > 0 && !targetOsids.has(loc)) {
            const dest = findNearestFriendlyOsidInSet(state, faction, loc, adjacency, reverseMap, targetOsids);
            if (dest && !isMovementDestinationRisky(dest, graphAnalysis)) {
                result.movement_orders[brigade.id] = dest;
            }
            result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
            return true;
        }
    }

    // --- Rule 6: Front coverage — fill gaps, rebalance ---
    if (adjEnemy.length > 0) {
        // On front but no viable attack: fill adjacent gaps
        const factionHere = countFactionBrigadesAtOsid(state, faction, loc);
        if (factionHere >= 2) {
            const gap = findAdjacentFrontGap(state, loc, faction, adjacency, reverseMap, graphAnalysis);
            if (gap && isDestinationInRoutineScope(routineScope, gap)) {
                result.movement_orders[brigade.id] = gap;
                result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
                return true;
            }
        }
        // Corps-level rebalancing (use columnAssignments to avoid oscillation)
        const plannedHere = columnAssignments.get(loc as Osid) ?? 0;
        const corpsCount = countCorpsBrigadesAtOsid(state, faction, brigade.corps_id, loc)
            + Math.min(0, plannedHere);
        if (corpsCount > MAX_CORPS_BRIGADES_PER_OSID) {
            issueInteriorMovement(brigade, loc, faction, adjacency, state, reverseMap, graphAnalysis, result,
                ['undefended', 'critical', 'threatened'], columnAssignments);
            return true;
        }
        // On front, no viable attack, holding position.
        // Defensive corps exits early at Rule 4 with dig_in. Balanced and offensive corps use
        // 'defend' so movement lockout doesn't freeze them when repositioning is needed.
        result.posture_orders.push({ brigade_id: brigade.id, posture: 'defend' });
        return true;
    }

    return false;
}
