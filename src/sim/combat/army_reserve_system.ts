/**
 * ═══════════════════════════════════════════════════════════════
 * OWNERSHIP: Canonical
 * DOMAIN:    Army-level elite brigade loan management
 * ═══════════════════════════════════════════════════════════════
 *
 * DECIDES:   Which corps receives elite brigade loans; when loans are recalled
 * WRITES:    location_osid (reserve recall), clears movement orders/state on recall
 * READS:     corps requests, geographic feasibility, request priority, loan episodes
 * MUST NOT:  override active operation participation — only loan/recall idle elite brigades
 *
 * UPSTREAM:  Corps commander requests (per-turn), elite_brigade_tracker loan episodes
 * DOWNSTREAM: sector assignment (loaned brigade enters receiving corps sector system)
 *
 * TRUTH INVARIANTS:
 * - Loan lifecycle: op-tied (no hard timer); ends on op_complete/need_expired/player_recall/force-recall
 * - Force-recall conditions: casualty_threshold | morale_collapse | permanent_degradation
 * - Deterministic: all iteration sorted via strictCompare; no Math.random(), no Date.now()
 *
 * MOVEMENT TIER: T5 — Lifecycle (Army Reserve) (see MOVEMENT_AUTHORITY.md)
 * ═══════════════════════════════════════════════════════════════
 */

/**
 * Army Reserve System — elite brigade loan management.
 *
 * Corps commanders request army-level elite brigades each turn.
 * Army AI evaluates geographic feasibility + request priority, then auto-assigns.
 * Unresolved requests surface to the player panel.
 *
 * Loan lifecycle: op-tied (no hard timer). Brigade stays until:
 *   - Op concludes + need evaporates  → 'op_complete' or 'need_expired'
 *   - Player manually recalls         → 'player_recall'
 *   - Force-recall conditions         → 'casualty_threshold' | 'morale_collapse' | 'permanent_degradation'
 *
 * Per-brigade EliteLoanEpisode records accumulate in elite_brigade_tracker.
 *
 * Determinism: all iteration sorted via strictCompare; no Math.random(), no Date.now().
 */

import type {
    BrigadeMovementOrder,
    CorpsFrontSector,
    CorpsOperation,
    FormationId,
    FormationState,
    FactionId,
    GameState,
    OperationAxis,
    SettlementId,
} from '../../state/game_state.js';
import { munFromOsid, type Osid } from './osid_adjacency.js';
import {
    ELITE_LOAN_MIN_DURATION,
    ELITE_LOAN_COOLDOWN,
    ELITE_CASUALTY_THRESHOLD,
    ELITE_MORALE_RECALL,
    ELITE_COHESION_RECALL,
    ELITE_DEGRADATION_THRESHOLD,
    MAX_AUTO_DEPLOY_HOPS,
    createEliteBrigadeTracker,
    type ArmyReserveRequest,
    type ArmyReserveDecisionRecord,
    type ReserveRequestReason,
    type ReserveRequestProvenanceDriver,
    type ReserveRequestPurpose,
    type EliteRecallReason,
} from '../../state/elite_loan_types.js';
import { isSectorAssignmentExemptCorpsId } from './corps_front_sectors_constants.js';
import { launchAxisObjectiveView } from './sector_offensive_launch_helpers.js';
import { computeOsidGraphDistance } from './home_distance.js';
import {
    isEliteAuthoredForHistoricalOperation,
    isEliteReservedForHistoricalOperation,
    mayEliteJoinOperation,
} from './historical_elite_reservations.js';
import { isVlasicCohaExceptionOperation } from './coha_operation_exception.js';
import { strictCompare } from '../../state/validateGameState.js';
import { effectivePersonnel } from './tactical_group_personnel.js';
import { isSectorRosterEligibleFormation } from './sector_roster_eligibility.js';
import { getPrimaryOperation } from './corps_operation_helpers.js';
import { getPoliticalControllerOSID } from '../../state/settlement_control.js';
import { removeFromActiveOperation } from './brigade_dissolution.js';
import { invalidateBrigadeJourney } from './brigade_journey_lifecycle.js';
import { isFriendlyFaction } from '../early_war/alliance_update.js';
import { ENCLAVE_DEFINITIONS, osidBelongsToEnclave } from './enclave_resilience.js';
import { LOAN_ATTACH_REQUIRES_REACH } from './bot_constants.js';

// ─── Helpers ─────────────────────────────────────────────────────────────────

// These distant ARBiH pockets cannot receive the General Staff Guards. The
// Sarajevo core is deliberately absent: the brigade was based there.
const GUARDS_EXCLUDED_ENCLAVES = ENCLAVE_DEFINITIONS.filter((definition) =>
    definition.faction === 'RBiH'
    && ['bihac_pocket', 'srebrenica', 'zepa', 'gorazde'].includes(definition.id));
// The eastern pocket includes approaches outside the Goražde resilience list.
// Treat it as a region even while a narrow friendly corridor still connects it.
const GUARDS_EXCLUDED_EASTERN_MUNICIPALITIES = new Set([
    'gorazde', 'rogatica', 'visegrad', 'cajnice', 'foca',
    'srebrenica', 'bratunac', 'vlasenica',
]);
const GUARDS_EXCLUDED_EASTERN_APPROACHES = new Set([
    'op:pale:praca', 'op:pale:podgrab',
]);

function isGuardsExcludedEnclaveOsid(osid: string): boolean {
    return GUARDS_EXCLUDED_EASTERN_MUNICIPALITIES.has(munFromOsid(osid) ?? '')
        || GUARDS_EXCLUDED_EASTERN_APPROACHES.has(osid)
        || GUARDS_EXCLUDED_ENCLAVES.some((definition) => osidBelongsToEnclave(osid, definition));
}

function isExcludedGuardsEnclaveOsid(brigadeId: FormationId, osid: string | null | undefined): boolean {
    return brigadeId === 'arbih_guards_brigade' && !!osid && isGuardsExcludedEnclaveOsid(osid);
}

function isExcludedGuardsEnclaveOperation(brigadeId: FormationId, operation: CorpsOperation): boolean {
    return isExcludedGuardsEnclaveOsid(brigadeId, operation.staging_osid)
        || isExcludedGuardsEnclaveOsid(brigadeId, operation.schwerpunkt_osid)
        || (operation.objectives ?? []).some((osid) => isExcludedGuardsEnclaveOsid(brigadeId, osid))
        || (operation.target_settlements ?? []).some((osid) => isExcludedGuardsEnclaveOsid(brigadeId, osid))
        || (operation.axes ?? []).some((axis) =>
            isExcludedGuardsEnclaveOsid(brigadeId, axis.staging_osid)
            || (axis.objectives ?? []).some((osid) => isExcludedGuardsEnclaveOsid(brigadeId, osid)));
}

function hasFriendlyGuardsReturnRoute(
    state: GameState,
    from: string,
    to: string,
    adjacency?: Map<Osid, Osid[]>,
): boolean {
    if (!adjacency || getPoliticalControllerOSID(state, from as Osid) !== 'RBiH'
        || getPoliticalControllerOSID(state, to as Osid) !== 'RBiH') return false;
    const visited = new Set<string>([from]);
    const queue = [from];
    for (let index = 0; index < queue.length; index++) {
        const current = queue[index]!;
        if (current === to) return true;
        for (const neighbor of [...(adjacency.get(current as Osid) ?? [])].sort(strictCompare)) {
            if (visited.has(neighbor) || getPoliticalControllerOSID(state, neighbor) !== 'RBiH') continue;
            visited.add(neighbor);
            queue.push(neighbor);
        }
    }
    return false;
}

/**
 * Returns a reference OSID for a corps — used to compute travel distance.
 * Prefers the corps formation's location_osid, then falls back to home_osid,
 * then falls back to the first active brigade in that corps.
 */
function getCorpsReferenceOsid(state: GameState, corpsId: string): string | null {
    const formations = state.military.formations ?? {};
    // Direct corps formation lookup — only use if it has a real location
    const corpsFormation = formations[corpsId];
    const corpsOsid = corpsFormation ? (corpsFormation.location_osid ?? corpsFormation.home_osid) ?? null : null;
    if (corpsOsid) return corpsOsid;
    // Fall back to first active brigade in this corps (sorted for determinism)
    const brigadeIds = Object.keys(formations).sort(strictCompare);
    for (const bid of brigadeIds) {
        const f = formations[bid];
        if (f.corps_id === corpsId && f.status === 'active') {
            const brigOsid = (f.location_osid ?? f.home_osid) ?? null;
            if (brigOsid) return brigOsid;
        }
    }
    return null;
}

function computeFriendlyDistanceToCorpsSectors(
    state: GameState,
    faction: FactionId,
    fromOsid: Osid,
    corpsId: string,
    adjacency: Map<Osid, Osid[]>,
): number {
    const sectors = Object.values(state.military.corps_front_sectors ?? {})
        .filter(s => s.corps_id === corpsId);
    if (sectors.length === 0) return Infinity;

    const targets = new Set<Osid>();
    for (const sector of sectors) {
        for (const osid of sector.territory_osids ?? []) {
            targets.add(osid as Osid);
        }
    }
    if (targets.size === 0) return Infinity;
    if (targets.has(fromOsid)) return 0;

    const visited = new Set<Osid>([fromOsid]);
    const queue: Array<{ osid: Osid; hops: number }> = [{ osid: fromOsid, hops: 0 }];
    let head = 0;
    while (head < queue.length) {
        const { osid, hops } = queue[head++]!;
        const neighbors = adjacency.get(osid) ?? [];
        for (const n of neighbors) {
            if (visited.has(n)) continue;
            const ctrl = getPoliticalControllerOSID(state, n);
            if (ctrl !== faction) continue;
            if (targets.has(n)) return hops + 1;
            visited.add(n);
            queue.push({ osid: n, hops: hops + 1 });
        }
    }

    return Infinity;
}

export function canEliteLoanReachCorpsTerritory(
    state: GameState,
    brigadeId: FormationId | string,
    corpsId: string,
    adjacency: Map<Osid, Osid[]>,
): boolean {
    const formation = state.military.formations?.[brigadeId];
    if (!formation) return false;
    const fromOsid = (formation.location_osid ?? formation.home_osid) as Osid | undefined;
    if (!fromOsid) return false;
    return Number.isFinite(
        computeFriendlyDistanceToCorpsSectors(
            state,
            formation.faction,
            fromOsid,
            corpsId,
            adjacency,
        ),
    );
}

/**
 * Applies geographic penalty to a raw priority score.
 * Returns -1 when hops exceed MAX_AUTO_DEPLOY_HOPS (bot AI rejects).
 */
export function computeDeployPriority(rawPriority: number, hops: number): number {
    if (hops > MAX_AUTO_DEPLOY_HOPS) return -1;
    if (hops <= 3) return rawPriority;
    if (hops <= 6) return rawPriority * 0.6;
    return rawPriority * 0.3; // 7–8 hops
}

/**
 * Returns true if the formation is an elite brigade available for loan
 * (not already on loan, not in cooldown, not permanently degraded).
 */
export function isEliteAvailableForLoan(f: FormationState, turn: number): boolean {
    // Elite brigades are identified by presence of elite_loan_state (set on OOB load for is_elite=true)
    const ls = f.elite_loan_state;
    if (!ls) return false;
    if (ls.permanently_degraded) return false;
    if (ls.on_loan) return false;
    if (ls.last_recall_turn != null && turn - ls.last_recall_turn < ELITE_LOAN_COOLDOWN) return false;
    return true;
}

/**
 * Returns all elite brigade IDs for a faction that are currently available,
 * sorted by formation ID for determinism.
 */
function getAvailableElites(state: GameState, faction: string, turn: number): FormationId[] {
    const formations = state.military.formations ?? {};
    return Object.keys(formations)
        .filter(fid => {
            const f = formations[fid];
            return f.faction === faction && isEliteAvailableForLoan(f, turn) && isEliteFitForGenericLoan(f);
        })
        .sort(strictCompare);
}

/**
 * Ruling D step 4a (2026-11-17): Army HQ's generic requests offer only an elite the loan tick would
 * not recall at once. A generic loan below ELITE_MORALE_RECALL or ELITE_COHESION_RECALL was accepted
 * and recalled the same turn, then re-offered after the cooldown (the VRS elites on Drina,
 * t150-t187, every 4 turns). Authored operations keep their own path; the tick exempts them.
 */
function isEliteFitForGenericLoan(f: FormationState): boolean {
    return (f.morale ?? 60) >= ELITE_MORALE_RECALL && (f.cohesion ?? 50) >= ELITE_COHESION_RECALL;
}

function describeCorpsNeed(
    reason: ReserveRequestReason,
    description: string
): { purpose: ReserveRequestPurpose; whyNeeded: string; howToUse: string } {
    switch (reason) {
        case 'offensive_support':
            return {
                purpose: 'offensive',
                whyNeeded: `This command requests elite reinforcement to sustain offensive momentum. ${description}`,
                howToUse: 'Attach as assault reserve on the main axis, then consolidate captured front OSIDs.',
            };
        case 'exploitation':
            return {
                purpose: 'offensive',
                whyNeeded: `This command requests elite reinforcement to exploit a local breakthrough. ${description}`,
                howToUse: 'Push the exploitation axis, secure flanks, and prevent enemy re-closure of the breach.',
            };
        case 'enclave_relief':
            return {
                purpose: 'defensive',
                whyNeeded: `This command requests elite reinforcement for enclave relief. ${description}`,
                howToUse: 'Open/hold a supply corridor and rotate exhausted defenders off the most threatened edge.',
            };
        case 'defensive_gap':
        default:
            return {
                purpose: 'defensive',
                whyNeeded: `This command requests elite reinforcement due to critical defensive weakness. ${description}`,
                howToUse: 'Anchor the thinnest sector-front sub-segment and stabilize local defensive depth.',
            };
    }
}

function appendReserveDecision(
    state: GameState,
    entry: ArmyReserveDecisionRecord
): void {
    if (!state.military.reserve_request_history) state.military.reserve_request_history = [];
    state.military.reserve_request_history.push(entry);
}

function attachEliteToOperation(
    operation: { participating_brigades: FormationId[]; axes?: Array<{ axis_id: string; status?: string; assigned_brigades: FormationId[] }> },
    brigadeId: FormationId,
    reachableAxisIds?: readonly string[],
): void {
    if (!operation.participating_brigades.includes(brigadeId)) {
        operation.participating_brigades.push(brigadeId);
        operation.participating_brigades.sort(strictCompare);
    }

    if (!Array.isArray(operation.axes) || operation.axes.length === 0) return;

    // LOAN_ATTACH_REQUIRES_REACH: with reachable axes known, the elite joins one it can reach.
    const axisFilter = reachableAxisIds && reachableAxisIds.length > 0 ? new Set(reachableAxisIds) : null;
    const eligibleAxes = operation.axes
        .filter((axis) => axis.status !== 'complete')
        .filter((axis) => !axisFilter || axisFilter.has(axis.axis_id))
        .sort((a, b) =>
            a.assigned_brigades.length - b.assigned_brigades.length
            || strictCompare(a.axis_id, b.axis_id)
        );
    const targetAxis = eligibleAxes[0] ?? null;
    if (!targetAxis) return;
    if (targetAxis.assigned_brigades.includes(brigadeId)) return;

    targetAxis.assigned_brigades.push(brigadeId);
    targetAxis.assigned_brigades.sort(strictCompare);
}

function sortedCorpsSectors(state: GameState, corpsId: string): CorpsFrontSector[] {
    return Object.values(state.military.corps_front_sectors ?? {})
        .filter((sector) => sector.corps_id === corpsId)
        .sort((a, b) => strictCompare(a.sector_id, b.sector_id));
}

/**
 * Local force ratio of a sector for the army-reserve gap check (package P2 step 2b, 2026-11-16):
 * hostile personnel standing on the sector's enemy-side cells ÷ the effective personnel of the
 * brigades assigned to the sector. `CorpsFrontSector.threat_ratio` is a sector pressure index,
 * not a force ratio (whole-sector enemy men over own weighted men PER EDGE), so it grows with
 * sector length: 82% of RS sector-turns read above 5.5 and every RS corps requested at the
 * priority cap. The ratified gap rule ("threat above 2", breach first) needs a real ratio.
 * An unstaffed sector returns Infinity when enemies face it (it is also flagged unstaffed).
 */
function sectorLocalForceRatio(
    state: GameState,
    sector: CorpsFrontSector,
    faction: FactionId,
    hostileByOsid: Map<string, number>,
): number {
    const enemyOsids = new Set<string>();
    for (const subSegment of sector.sub_segments ?? []) {
        for (const osid of subSegment.enemy_osids ?? []) enemyOsids.add(osid);
    }
    let enemy = 0;
    for (const osid of enemyOsids) enemy += hostileByOsid.get(osid) ?? 0;
    let own = 0;
    for (const id of sector.assigned_brigade_ids) {
        const f = state.military.formations?.[id];
        if (f && f.status === 'active' && f.faction === faction) own += effectivePersonnel(f);
    }
    if (own > 0) return enemy / own;
    return enemy > 0 ? Infinity : 0;
}

/** Hostile (not this faction, not an ally) roster-eligible personnel by location OSID. */
function hostilePersonnelByOsid(state: GameState, faction: FactionId): Map<string, number> {
    const byOsid = new Map<string, number>();
    const formations = state.military.formations ?? {};
    for (const id of Object.keys(formations).sort(strictCompare)) {
        const f = formations[id]!;
        if (!f.location_osid || f.faction === faction || isFriendlyFaction(f.faction, faction, state)) continue;
        if (!isSectorRosterEligibleFormation(f)) continue;
        byOsid.set(f.location_osid, (byOsid.get(f.location_osid) ?? 0) + effectivePersonnel(f));
    }
    return byOsid;
}

function sectorFrontOsids(sector: CorpsFrontSector): string[] {
    const frontOsids = new Set<string>();
    for (const subSegment of sector.sub_segments ?? []) {
        for (const osid of subSegment.friendly_osids ?? []) frontOsids.add(osid);
    }
    return [...frontOsids].sort(strictCompare);
}

function isFriendlyOrUnknownTarget(state: GameState, faction: FactionId, osid: string | undefined): osid is string {
    if (!osid) return false;
    const controller = getPoliticalControllerOSID(state, osid as Osid);
    return controller == null || controller === faction;
}

function isEligibleEliteTarget(state: GameState, faction: FactionId, brigadeId: FormationId, osid: string | undefined): osid is string {
    return isFriendlyOrUnknownTarget(state, faction, osid)
        && !isExcludedGuardsEnclaveOsid(brigadeId, osid);
}

function firstFriendlySectorOsid(state: GameState, faction: FactionId, brigadeId: FormationId, sector: CorpsFrontSector): string | null {
    const frontOsids = sectorFrontOsids(sector);
    for (const osid of frontOsids) {
        if (isEligibleEliteTarget(state, faction, brigadeId, osid)) return osid;
    }
    for (const osid of [...(sector.territory_osids ?? [])].sort(strictCompare)) {
        if (isEligibleEliteTarget(state, faction, brigadeId, osid)) return osid;
    }
    return null;
}

function currentAxisObjective(
    state: GameState,
    corpsId: FormationId,
    faction: FactionId,
    operation: CorpsOperation,
    axis: OperationAxis,
): string | null {
    // PRIM-RAW-AXIS (rulings §31/§34): planning reads the launch view's objectives[0] (null view =
    // dropped axis). No static map here, so a pre-planned non-preserve op may prune differently.
    if (operation.phase !== 'execution') {
        return launchAxisObjectiveView(state, corpsId, faction, operation, axis)?.objectives[0] ?? null;
    }
    const objectives = axis.objectives ?? [];
    if (objectives.length === 0) return null;
    const index = Math.max(0, Math.min(axis.current_objective_index ?? 0, objectives.length - 1));
    return objectives[index] ?? null;
}

function currentOperationObjective(
    state: GameState,
    corpsId: FormationId,
    faction: FactionId,
    operation: CorpsOperation,
): string | null {
    const axisObjectives = (operation.axes ?? [])
        .filter((axis) => axis.status !== 'complete')
        .sort((a, b) => strictCompare(a.axis_id, b.axis_id))
        .map((axis) => currentAxisObjective(state, corpsId, faction, operation, axis))
        .find((objective): objective is string => objective != null);
    if (axisObjectives) return axisObjectives;

    const objectives = operation.objectives ?? operation.target_settlements ?? [];
    if (objectives.length === 0) return operation.schwerpunkt_osid ?? null;
    const index = Math.max(0, Math.min(operation.current_objective_index ?? 0, objectives.length - 1));
    return operation.schwerpunkt_osid ?? objectives[index] ?? null;
}

function sectorFrontForEnemyObjective(state: GameState, faction: FactionId, brigadeId: FormationId, sector: CorpsFrontSector, objective: string | null): string | null {
    if (!objective) return null;
    for (const subSegment of [...(sector.sub_segments ?? [])].sort((a, b) => strictCompare(a.sub_segment_id, b.sub_segment_id))) {
        if (!(subSegment.enemy_osids ?? []).includes(objective)) continue;
        for (const osid of [...(subSegment.friendly_osids ?? [])].sort(strictCompare)) {
            if (isEligibleEliteTarget(state, faction, brigadeId, osid)) return osid;
        }
    }
    return null;
}

function pickOperationAxis(
    operation: CorpsOperation,
    brigadeId: FormationId,
    reachableAxisIds?: readonly string[],
): OperationAxis | null {
    // LOAN_ATTACH_REQUIRES_REACH: march to an axis the elite can reach, when one is known.
    const axisFilter = reachableAxisIds && reachableAxisIds.length > 0 ? new Set(reachableAxisIds) : null;
    const axes = [...(operation.axes ?? [])]
        .filter((axis) => axis.status !== 'complete')
        .filter((axis) => !axisFilter || axisFilter.has(axis.axis_id))
        .sort((a, b) => {
            const aHasBrigade = a.assigned_brigades?.includes(brigadeId) ? 1 : 0;
            const bHasBrigade = b.assigned_brigades?.includes(brigadeId) ? 1 : 0;
            return bHasBrigade - aHasBrigade
                || (a.assigned_brigades?.length ?? 0) - (b.assigned_brigades?.length ?? 0)
                || strictCompare(a.axis_id, b.axis_id);
        });
    return axes[0] ?? null;
}

function operationListsBrigade(operation: CorpsOperation, brigadeId: FormationId): boolean {
    return operation.participating_brigades.includes(brigadeId)
        || (operation.axes ?? []).some((axis) => axis.assigned_brigades.includes(brigadeId));
}

/** Result of the LOAN_ATTACH_REQUIRES_REACH test for one operation. */
export interface EliteOperationReach {
    reachable: boolean;
    /** Executing axes whose staging or objective approach the elite can reach, sorted. */
    axisIds: string[];
}

/**
 * LOAN_ATTACH_REQUIRES_REACH (§342): can this loaned elite join `operation` on the ground?
 * True when the operation's roster already lists it (authored placement), or when a path through
 * cells of the elite's faction (the same friendly walk as the corps-territory reach test) leads from
 * its location to the operation's staging cell, to an executing axis's staging cell, or to an
 * approach cell (an own-faction neighbour) of an executing axis's current objective. For an
 * operation without axes the operation's current objective stands in. Geometric; no constant.
 */
export function eliteCanReachOperation(
    state: GameState,
    corpsId: string,
    brigadeId: FormationId,
    operation: CorpsOperation,
    adjacency: Map<Osid, Osid[]>,
): EliteOperationReach {
    if (operationListsBrigade(operation, brigadeId)) return { reachable: true, axisIds: [] };
    const formation = state.military.formations?.[brigadeId];
    const fromOsid = formation ? (formation.location_osid ?? formation.home_osid) : undefined;
    if (!formation || !fromOsid) return { reachable: false, axisIds: [] };
    const faction = formation.faction;
    const isOwn = (osid: string | null | undefined): osid is string =>
        !!osid && getPoliticalControllerOSID(state, osid as Osid) === faction;
    const approachCells = (objective: string | null): string[] =>
        objective ? [...(adjacency.get(objective as Osid) ?? [])].filter(isOwn) : [];

    // Every cell the elite can walk to through its own faction's territory.
    const reachableCells = new Set<string>([fromOsid]);
    const queue: string[] = [fromOsid];
    for (let index = 0; index < queue.length; index++) {
        for (const neighbor of adjacency.get(queue[index]! as Osid) ?? []) {
            if (reachableCells.has(neighbor) || !isOwn(neighbor)) continue;
            reachableCells.add(neighbor);
            queue.push(neighbor);
        }
    }
    const canReachAny = (cells: ReadonlyArray<string | null | undefined>): boolean =>
        cells.some((osid) => isOwn(osid) && reachableCells.has(osid));

    const executingAxes = [...(operation.axes ?? [])]
        .filter((axis) => axis.status === 'executing')
        .sort((a, b) => strictCompare(a.axis_id, b.axis_id));
    const axisIds = executingAxes
        .filter((axis) => canReachAny([
            axis.staging_osid,
            ...approachCells(currentAxisObjective(state, corpsId, faction, operation, axis)),
        ]))
        .map((axis) => axis.axis_id);
    const operationCells: Array<string | null | undefined> = [operation.staging_osid];
    if ((operation.axes ?? []).length === 0) {
        operationCells.push(...approachCells(currentOperationObjective(state, corpsId, faction, operation)));
    }
    return { reachable: axisIds.length > 0 || canReachAny(operationCells), axisIds };
}

/** The operation named by the request behind the elite's live loan (recorded only while the flag is on). */
function requestedLoanOperationName(state: GameState, brigadeId: FormationId): string | undefined {
    const loan = state.military.formations?.[brigadeId]?.elite_loan_state;
    if (loan?.current_episode_id == null) return undefined;
    return state.military.elite_brigade_tracker?.[brigadeId]?.episodes[loan.current_episode_id]?.request_operation_name;
}

/**
 * Automatic reserve attachment must not revoke an already-active COHA exception.
 * Test the existing exception against the proposed roster rather than adding a
 * second whitelist: an authored reinforcement keeps the exception valid, while
 * an unauthored brigade would invalidate it. The real operation is not mutated.
 */
function autoAttachmentWouldRevokeCohaException(
    state: GameState,
    corpsId: string,
    operation: CorpsOperation,
    brigadeId: FormationId,
): boolean {
    if (!isVlasicCohaExceptionOperation(state, corpsId, operation)) return false;
    if (operation.participating_brigades.includes(brigadeId)) return false;
    const proposedRoster = {
        ...operation,
        participating_brigades: [...operation.participating_brigades, brigadeId],
    };
    return !isVlasicCohaExceptionOperation(state, corpsId, proposedRoster);
}

function pickActiveOperation(
    state: GameState,
    corpsId: string,
    brigadeId: FormationId,
    adjacency?: Map<Osid, Osid[]>,
): CorpsOperation | null {
    // LOAN_ATTACH_REQUIRES_REACH: only operations the elite can reach on the ground, the requested
    // one first. Without adjacency the test cannot run and the shipped choice stands.
    const requireReach = LOAN_ATTACH_REQUIRES_REACH && adjacency != null;
    const requestedName = requireReach ? requestedLoanOperationName(state, brigadeId) : undefined;
    const operations = [...(state.military.corps_command?.[corpsId]?.active_operations ?? [])]
        .filter((operation) => operation.phase === 'planning' || operation.phase === 'execution')
        .filter((operation) => mayEliteJoinOperation(brigadeId, state.meta.turn, operation.name))
        .filter((operation) => !isExcludedGuardsEnclaveOperation(brigadeId, operation))
        .filter((operation) => !autoAttachmentWouldRevokeCohaException(state, corpsId, operation, brigadeId))
        .filter((operation) => !requireReach
            || eliteCanReachOperation(state, corpsId, brigadeId, operation, adjacency!).reachable)
        .sort((a, b) => {
            const phaseRank = (operation: CorpsOperation): number => operation.phase === 'execution' ? 0 : 1;
            const aHasBrigade = a.participating_brigades?.includes(brigadeId) ? 1 : 0;
            const bHasBrigade = b.participating_brigades?.includes(brigadeId) ? 1 : 0;
            const aRequested = requestedName != null && a.name === requestedName ? 1 : 0;
            const bRequested = requestedName != null && b.name === requestedName ? 1 : 0;
            return bHasBrigade - aHasBrigade
                || bRequested - aRequested
                || phaseRank(a) - phaseRank(b)
                || strictCompare(a.name, b.name);
        });
    return operations[0] ?? null;
}

function nearestSectorTarget(
    state: GameState,
    formation: FormationState,
    brigadeId: FormationId,
    sectors: CorpsFrontSector[],
    adjacency?: Map<Osid, Osid[]>,
): string | null {
    const faction = formation.faction;
    const startOsid = formation.location_osid ?? formation.home_osid;
    const candidates: Array<{ sectorId: string; osid: string; hops: number; threat: number }> = [];

    for (const sector of sectors) {
        const targetOsids = [
            ...sectorFrontOsids(sector),
            ...[...(sector.territory_osids ?? [])].sort(strictCompare),
        ];
        for (const osid of targetOsids) {
            if (!isEligibleEliteTarget(state, faction, brigadeId, osid)) continue;
            const hops = startOsid && adjacency
                ? computeOsidGraphDistance(startOsid as Osid, osid as Osid, adjacency)
                : Infinity;
            candidates.push({
                sectorId: sector.sector_id,
                osid,
                hops,
                threat: sector.threat_ratio ?? 0,
            });
        }
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => {
        const aFinite = Number.isFinite(a.hops) ? 0 : 1;
        const bFinite = Number.isFinite(b.hops) ? 0 : 1;
        return aFinite - bFinite
            || a.hops - b.hops
            || b.threat - a.threat
            || strictCompare(a.sectorId, b.sectorId)
            || strictCompare(a.osid, b.osid);
    });
    return candidates[0]!.osid;
}

export function resolveEliteDeploymentTarget(
    state: GameState,
    formation: FormationState,
    brigadeId: FormationId,
    corpsId: string,
    adjacency?: Map<Osid, Osid[]>,
): string | null {
    const faction = formation.faction;
    const sectors = sortedCorpsSectors(state, corpsId);
    const sectorById = new Map(sectors.map((sector) => [sector.sector_id, sector]));
    // A defensive-gap loan reinforces the sector its request chose (breach first), unless the elite
    // is already a participant of a live operation (package P2 step 2, Codex review on #774).
    const defendSectorId = formation.elite_loan_state?.on_loan === true
        && formation.elite_loan_state.loaned_to_corps === corpsId
        ? formation.elite_loan_state.defend_sector_id : undefined;
    const participatesInOperation = (state.military.corps_command?.[corpsId]?.active_operations ?? [])
        .some((op) => (op.phase === 'planning' || op.phase === 'execution') && op.participating_brigades?.includes(brigadeId));
    if (defendSectorId && !participatesInOperation) {
        const defendSector = sectorById.get(defendSectorId);
        const target = defendSector ? firstFriendlySectorOsid(state, faction, brigadeId, defendSector) : null;
        if (target) return target;
    }
    const operation = pickActiveOperation(state, corpsId, brigadeId, adjacency);
    if (operation) {
        const reachableAxisIds = LOAN_ATTACH_REQUIRES_REACH && adjacency
            ? eliteCanReachOperation(state, corpsId, brigadeId, operation, adjacency).axisIds
            : undefined;
        const axis = pickOperationAxis(operation, brigadeId, reachableAxisIds);
        const axisStaging = axis?.staging_osid;
        if (isEligibleEliteTarget(state, faction, brigadeId, axisStaging)) return axisStaging;
        if (isEligibleEliteTarget(state, faction, brigadeId, operation.staging_osid)) return operation.staging_osid!;

        const primarySector = operation.sector_id ? sectorById.get(operation.sector_id) : undefined;
        const objective = axis
            ? currentAxisObjective(state, corpsId, faction, operation, axis)
            : currentOperationObjective(state, corpsId, faction, operation);
        if (primarySector) {
            const objectiveFront = sectorFrontForEnemyObjective(state, faction, brigadeId, primarySector, objective);
            if (objectiveFront) return objectiveFront;
            const primaryFront = firstFriendlySectorOsid(state, faction, brigadeId, primarySector);
            if (primaryFront) return primaryFront;
        }
        for (const sector of sectors) {
            const objectiveFront = sectorFrontForEnemyObjective(state, faction, brigadeId, sector, objective);
            if (objectiveFront) return objectiveFront;
        }
    }

    const threatened = sectors
        .filter((sector) => (sector.threat_ratio ?? 0) > 0)
        .sort((a, b) =>
            (b.threat_ratio ?? 0) - (a.threat_ratio ?? 0)
            || (a.assigned_brigade_ids?.length ?? 0) - (b.assigned_brigade_ids?.length ?? 0)
            || strictCompare(a.sector_id, b.sector_id)
        );
    for (const sector of threatened) {
        const target = firstFriendlySectorOsid(state, faction, brigadeId, sector);
        if (target) return target;
    }

    return nearestSectorTarget(state, formation, brigadeId, sectors, adjacency);
}

function issueEliteDeploymentOrder(
    state: GameState,
    formation: FormationState,
    brigadeId: FormationId,
    corpsId: string,
    adjacency?: Map<Osid, Osid[]>,
): void {
    const targetOsid = resolveEliteDeploymentTarget(state, formation, brigadeId, corpsId, adjacency);
    if (!targetOsid || targetOsid === formation.location_osid) return;
    // An accepted T5 reserve deployment supersedes a stale defensive posture.
    // Without this release, T3 rejects the column order every turn while the
    // reserve system keeps reissuing it, leaving the elite permanently dug in.
    if (formation.posture === 'dig_in') {
        formation.posture = 'defend';
        formation.dig_in_progress = 0;
    }
    if (!state.military.brigade_movement_orders) state.military.brigade_movement_orders = {};
    (state.military.brigade_movement_orders as Record<FormationId, BrigadeMovementOrder>)[brigadeId] = {
        destination_sids: [targetOsid as SettlementId],
        stance: 'column',
    };
}

/** Keep the General Staff Guards out of the distant enclave combat roster and march queue. */
export function enforceGuardsEnclaveBoundary(state: GameState, turn: number, adjacency?: Map<Osid, Osid[]>): void {
    const brigadeId = 'arbih_guards_brigade' as FormationId;
    const guard = state.military.formations?.[brigadeId];
    if (!guard || guard.status !== 'active') return;

    for (const corpsId of Object.keys(state.military.corps_command ?? {}).sort(strictCompare)) {
        const command = state.military.corps_command?.[corpsId];
        for (const operation of command?.active_operations ?? []) {
            if (!isExcludedGuardsEnclaveOperation(brigadeId, operation)) continue;
            operation.participating_brigades = operation.participating_brigades.filter((id) => id !== brigadeId);
            for (const axis of operation.axes ?? []) {
                axis.assigned_brigades = axis.assigned_brigades.filter((id) => id !== brigadeId);
            }
        }
    }

    const attackTarget = state.military.brigade_attack_orders?.[brigadeId];
    if (isExcludedGuardsEnclaveOsid(brigadeId, attackTarget)) {
        delete state.military.brigade_attack_orders?.[brigadeId];
    }

    const orderedDestination = state.military.brigade_movement_orders?.[brigadeId]?.destination_sids ?? [];
    const transitDestination = state.military.brigade_movement_state?.[brigadeId]?.destination_sids ?? [];
    if (orderedDestination.some((osid) => isExcludedGuardsEnclaveOsid(brigadeId, osid))
        || transitDestination.some((osid) => isExcludedGuardsEnclaveOsid(brigadeId, osid))) {
        delete state.military.brigade_movement_orders?.[brigadeId];
        delete state.military.brigade_movement_state?.[brigadeId];
        const receivingCorps = guard.elite_loan_state?.loaned_to_corps;
        if (guard.elite_loan_state?.on_loan && receivingCorps) {
            if (resolveEliteDeploymentTarget(state, guard, brigadeId, receivingCorps, adjacency)) {
                issueEliteDeploymentOrder(state, guard, brigadeId, receivingCorps, adjacency);
            } else {
                recallEliteLoan(state, brigadeId, 'need_expired', turn);
            }
        }
    }

    if (isExcludedGuardsEnclaveOsid(brigadeId, guard.location_osid)) {
        if (guard.elite_loan_state?.on_loan) {
            recallEliteLoan(state, brigadeId, 'need_expired', turn);
        } else {
            const returnBase = guard.base_osid ?? guard.home_osid;
            if (returnBase && !isExcludedGuardsEnclaveOsid(brigadeId, returnBase)
                && hasFriendlyGuardsReturnRoute(state, guard.location_osid!, returnBase, adjacency)) {
                if (!state.military.brigade_movement_orders) state.military.brigade_movement_orders = {};
                state.military.brigade_movement_orders[brigadeId] = {
                    destination_sids: [returnBase as SettlementId], stance: 'column',
                };
            }
        }
    }
}

function ensureActiveEliteDeploymentOrder(
    state: GameState,
    formation: FormationState,
    brigadeId: FormationId,
    corpsId: string,
    adjacency?: Map<Osid, Osid[]>,
): void {
    if (!adjacency || !formation.location_osid) return;

    const insideReceivingTerritory = sortedCorpsSectors(state, corpsId).some((sector) =>
        (sector.territory_osids ?? []).includes(formation.location_osid!),
    );
    if (insideReceivingTerritory) return;

    const movementOrder = state.military.brigade_movement_orders?.[brigadeId];
    if (movementOrder?.stance === 'column' && movementOrder.destination_sids?.[0]) return;

    const movementState = state.military.brigade_movement_state?.[brigadeId];
    if (
        movementState?.status === 'in_transit'
        && movementState.stance === 'column'
        && movementState.destination_sids?.[0]
    ) return;

    issueEliteDeploymentOrder(state, formation, brigadeId, corpsId, adjacency);
}

/**
 * Repair movement ownership for active loans after the turn's final sector
 * topology has been rebuilt.
 *
 * The ordinary elite-loan tick runs earlier in the War pipeline. A later
 * topology rebuild can invalidate a previously truthful sector assignment and
 * leave the loaned formation sectorless until the next turn. This narrow pass
 * reuses the normal deployment-order policy against the finalized sectors; it
 * does not recall, attach, or otherwise advance the loan lifecycle.
 */
export function repairActiveEliteDeploymentOrdersAfterFinalTopology(
    state: GameState,
    adjacency?: Map<Osid, Osid[]>,
): FormationId[] {
    if (!adjacency) return [];
    const formations = state.military.formations ?? {};
    const repaired: FormationId[] = [];
    const unresolvedIds = [...new Set(state.military.unresolved_sector_brigades ?? [])]
        .sort(strictCompare);
    for (const brigadeId of unresolvedIds) {
        const formation = formations[brigadeId];
        const loan = formation?.elite_loan_state;
        if (
            formation?.status !== 'active' ||
            formation.assignment != null ||
            !loan?.on_loan ||
            !loan.loaned_to_corps
        ) continue;

        const before = state.military.brigade_movement_orders?.[brigadeId];
        ensureActiveEliteDeploymentOrder(state, formation, brigadeId, loan.loaned_to_corps, adjacency);
        const after = state.military.brigade_movement_orders?.[brigadeId];
        if (after !== undefined && after !== before) repaired.push(brigadeId as FormationId);
    }
    return repaired;
}

const COMMANDER_REQUEST_PRIORITY_SCORE: Record<'critical' | 'high' | 'medium' | 'low', number> = {
    critical: 90,
    high: 75,
    medium: 60,
    low: 45,
};

function summarizeCommanderReserveNeed(
    requests: ReadonlyArray<{ zone_id: string; brigades_needed: number; priority: 'critical' | 'high' | 'medium' | 'low' }> | undefined,
): { priority: 'critical' | 'high' | 'medium' | 'low'; brigadesNeeded: number; focusZoneId: string } | null {
    if (!requests || requests.length === 0) return null;

    const sorted = [...requests].sort((a, b) => {
        const priorityDelta = COMMANDER_REQUEST_PRIORITY_SCORE[b.priority] - COMMANDER_REQUEST_PRIORITY_SCORE[a.priority];
        if (priorityDelta !== 0) return priorityDelta;
        const brigadeDelta = b.brigades_needed - a.brigades_needed;
        if (brigadeDelta !== 0) return brigadeDelta;
        return strictCompare(a.zone_id, b.zone_id);
    });

    const top = sorted[0];
    const brigadesNeeded = sorted.reduce((sum, req) => sum + Math.max(0, req.brigades_needed), 0);
    return {
        priority: top.priority,
        brigadesNeeded,
        focusZoneId: top.zone_id,
    };
}

// ─── Request generation ───────────────────────────────────────────────────────

/**
 * Scans all non-exempt corps and generates the highest-priority reserve request
 * per corps. Writes to state.military.pending_reserve_requests (replaces previous).
 */
export const STANDING_RESERVE_HOLD_REASON =
    'Standing hold: retain at Main Staff until enclave relief or a critical commander request.';

function reserveRequestId(request: ArmyReserveRequest): string {
    return request.request_id
        ?? `req:${request.turn_requested}:${request.corps_id}:${request.reason}`;
}

function getStandingHoldBrigadeIds(state: GameState): Set<FormationId> {
    const held = new Set<FormationId>();
    for (const record of state.military.reserve_request_history ?? []) {
        if (!record.brigade_id) continue;
        if (record.outcome === 'accepted' || record.outcome === 'terminated') {
            held.delete(record.brigade_id);
            continue;
        }
        if (record.outcome === 'declined' && record.reason === STANDING_RESERVE_HOLD_REASON) {
            held.add(record.brigade_id);
        }
    }
    return held;
}

function standingHoldOverrideApplies(
    reason: ReserveRequestReason,
    commanderPriority: 'critical' | 'high' | 'medium' | 'low' | undefined,
): boolean {
    return reason === 'enclave_relief' || commanderPriority === 'critical';
}

/**
 * Converts one pending release request into a durable standing Main Staff hold.
 * The append-only decision history is the canonical receipt, so this adds no
 * parallel state or save-schema field.
 */
export function holdReserveAtMainStaff(
    state: GameState,
    requestId: string,
): { ok: true } | { ok: false; error: string } {
    const pending = state.military.pending_reserve_requests ?? [];
    const request = pending.find((entry) => reserveRequestId(entry) === requestId);
    if (!request) return { ok: false, error: `Reserve request not found: ${requestId}` };
    const brigadeId = request.suggested_brigade_id;
    if (!brigadeId) return { ok: false, error: 'Reserve request has no suggested brigade to hold' };
    const formation = state.military.formations?.[brigadeId];
    if (!formation?.elite_loan_state) {
        return { ok: false, error: `Suggested reserve is not an elite brigade: ${brigadeId}` };
    }

    const need = describeCorpsNeed(request.reason, request.description);
    if (!state.military.reserve_request_history) state.military.reserve_request_history = [];
    state.military.reserve_request_history.push({
        request_id: reserveRequestId(request),
        turn: state.meta.turn,
        faction: request.faction,
        corps_id: request.corps_id,
        brigade_id: brigadeId,
        outcome: 'declined',
        reason: STANDING_RESERVE_HOLD_REASON,
        decided_by: 'player',
        purpose: request.purpose ?? need.purpose,
        why_needed: request.why_needed ?? need.whyNeeded,
        how_to_use: request.how_to_use ?? need.howToUse,
    });
    state.military.pending_reserve_requests = pending
        .filter((entry) => reserveRequestId(entry) !== requestId);
    return { ok: true };
}

export function generateArmyReserveRequests(
    state: GameState,
    adjacency?: Map<Osid, Osid[]>
): void {
    enforceGuardsEnclaveBoundary(state, state.meta.turn, adjacency);
    const corpsWithLoanedElite = reconcileEliteLoanOperationCommitments(state, adjacency);
    if (!adjacency) return;

    const formations = state.military.formations ?? {};
    const corpsCommand = state.military.corps_command ?? {};
    const corpsSectors = state.military.corps_front_sectors ?? {};
    const turn = state.meta.turn;
    const standingHoldBrigadeIds = getStandingHoldBrigadeIds(state);

    type CandidateEdge = {
        brigadeId: FormationId;
        hops: number;
    };
    type MatchableRequest = {
        request: ArmyReserveRequest;
        candidates: CandidateEdge[];
        matchedCandidate?: CandidateEdge;
    };

    const matchableRequests: MatchableRequest[] = [];

    const allCorpsIds = Object.keys(corpsCommand).sort(strictCompare);

    for (const corpsId of allCorpsIds) {
        // Only eligible (non-exempt) corps
        if (isSectorAssignmentExemptCorpsId(corpsId)) continue;

        // Determine faction from any active brigade in this corps
        let corpsFaction: string | null = null;
        for (const fid of Object.keys(formations).sort(strictCompare)) {
            const f = formations[fid];
            if (f.corps_id === corpsId && f.status === 'active') {
                corpsFaction = f.faction;
                break;
            }
        }
        if (!corpsFaction) continue;

        // Skip if already has a loaned elite
        if (corpsWithLoanedElite.has(corpsId)) continue;

        const cmd = corpsCommand[corpsId];
        const sector = Object.keys(corpsSectors).sort(strictCompare).map(k => corpsSectors[k]).find(s => s.corps_id === corpsId);
        const op = getPrimaryOperation(cmd);
        const commanderNeed = summarizeCommanderReserveNeed(cmd?.commander_reinforcement_requests);

        let bestReason: ReserveRequestReason | null = null;
        let bestProvenanceDriver: ReserveRequestProvenanceDriver | null = null;
        let bestRawPriority = 0;
        let bestDescription = '';
        let bestCommanderPriority: 'critical' | 'high' | 'medium' | 'low' | undefined;
        let bestCommanderBrigadesNeeded: number | undefined;
        let bestCommanderFocusZoneId: string | undefined;
        let bestSectorThreatRatio: number | undefined;
        let bestSectorId: string | undefined;
        let bestSectorAssignedBrigadeCount: number | undefined;
        let bestOperationName: string | undefined;
        let bestOperationPhase: string | undefined;
        let bestOperationPreparationSubPhase: string | undefined;
        let bestOperationMomentum: number | undefined;
        let bestOperationObjectiveCaptureCount: number | undefined;

        // 1. Offensive support — active op in any committed phase (force_staging through execution)
        // Elites create momentum — they don't wait for it. Deploy during preparation so they arrive by execution.
        if (op && (op.phase === 'execution' || (op.phase === 'planning' && op.preparation_sub_phase && op.preparation_sub_phase !== 'intel_gathering'))) {
            const momentum = op.momentum ?? (op.axes ? Math.max(...op.axes.map(a => a.momentum ?? 0)) : 0);
            // Scale priority by phase: execution > ready/assessment > force_staging/supply_check
            let phaseBase: number;
            if (op.phase === 'execution') {
                phaseBase = 80 + Math.min(20, momentum * 8); // 80-100
            } else if (op.preparation_sub_phase === 'ready' || op.preparation_sub_phase === 'assessment') {
                phaseBase = 70;
            } else {
                phaseBase = 55; // force_staging, supply_check
            }
            const rawPriority = Math.min(100, phaseBase);
            if (rawPriority > bestRawPriority) {
                bestReason = 'offensive_support';
                bestProvenanceDriver = 'active_operation';
                bestRawPriority = rawPriority;
                bestDescription = `Op "${op.name}" (${op.phase === 'execution' ? 'execution' : op.preparation_sub_phase}) — elite deployment for offensive`;
                bestSectorThreatRatio = undefined;
                bestSectorId = undefined;
                bestSectorAssignedBrigadeCount = undefined;
                bestOperationName = op.name;
                bestOperationPhase = op.phase;
                bestOperationPreparationSubPhase = op.phase === 'planning' ? op.preparation_sub_phase : undefined;
                bestOperationMomentum = op.phase === 'execution' && typeof momentum === 'number' ? momentum : undefined;
                bestOperationObjectiveCaptureCount = undefined;
            }
        }

        // 2. Defensive gap (package P2 step 2, 2026-11-16; was: the corps' FIRST sector only, with
        // threat > 2.0 AND at most 1 brigade). Every sector of the corps is read. A sector is a gap
        // when its threat ratio is above 2.0, when it fronts a cell this faction lost in combat in the
        // last 2 turns, or when it is an unstaffed front. The breached sector ranks first, then the
        // unstaffed one, then the most threatened. A gap outranks offensive support: defence first.
        const lostCells = (state.political?.control_events ?? [])
            .filter((e) => e.mechanism === 'combat' && e.from === corpsFaction && e.to !== corpsFaction && e.turn >= turn - 2)
            .map((e) => e.settlement_id);
        let gapSector: CorpsFrontSector | undefined;
        let gapScore = -Infinity;
        let gapRatio = 0;
        const hostileByOsid = hostilePersonnelByOsid(state, corpsFaction);
        for (const candidate of Object.keys(corpsSectors).sort(strictCompare).map((k) => corpsSectors[k]!).filter((s) => s.corps_id === corpsId)) {
            const front = new Set(sectorFrontOsids(candidate));
            const breached = lostCells.some((cell) => (adjacency.get(cell as Osid) ?? []).some((n) => front.has(n)));
            const unstaffed = candidate.unstaffed_front === true;
            // Step 2b: a real local force ratio, not the sector pressure index (threat_ratio).
            const ratio = sectorLocalForceRatio(state, candidate, corpsFaction, hostileByOsid);
            if (!(ratio > 2.0 || breached || unstaffed)) continue;
            const score = (breached ? 2e6 : 0) + (unstaffed ? 1e6 : 0) + Math.min(ratio, 1e5);
            if (score > gapScore) { gapScore = score; gapSector = candidate; gapRatio = ratio; }
        }
        if (gapSector) {
            const sector = gapSector;
            const rawPriority = Math.max(bestRawPriority, Math.min(85, 50 + Math.max(0, Math.min(gapRatio, 1e3) - 2.0) * 10));
            {
                bestReason = 'defensive_gap';
                bestProvenanceDriver = 'sector_threat';
                bestRawPriority = rawPriority;
                bestDescription = `Sector force ratio ${Number.isFinite(gapRatio) ? gapRatio.toFixed(1) : 'unopposed'} with only ${sector.assigned_brigade_ids.length} brigade(s) — line is thin`;
                bestSectorThreatRatio = sector.threat_ratio;
                bestSectorId = sector.sector_id;
                bestSectorAssignedBrigadeCount = sector.assigned_brigade_ids.length;
                bestOperationName = undefined;
                bestOperationPhase = undefined;
                bestOperationPreparationSubPhase = undefined;
                bestOperationMomentum = undefined;
                bestOperationObjectiveCaptureCount = undefined;
            }
        }

        // 3. Exploitation — op captured OSIDs last turn, no reserve yet
        if (op && op.phase === 'execution') {
            const objectiveCaptureCount = op.objective_capture_count ?? (op.axes ? op.axes.reduce((s, a) => s + a.objective_capture_count, 0) : 0);
            const capturedRecently = objectiveCaptureCount > 0;
            if (capturedRecently) {
                const rawPriority = Math.min(95, 85 + Math.max(0, objectiveCaptureCount - 1) * 5);
                if (rawPriority > bestRawPriority) {
                    bestReason = 'exploitation';
                    bestProvenanceDriver = 'captured_objectives';
                    bestRawPriority = rawPriority;
                    bestDescription = `Op "${op.name}" captured ${objectiveCaptureCount} objective${objectiveCaptureCount === 1 ? '' : 's'} — elite needed to exploit gains`;
                    bestSectorThreatRatio = undefined;
                    bestSectorId = undefined;
                    bestSectorAssignedBrigadeCount = undefined;
                    bestOperationName = op.name;
                    bestOperationPhase = op.phase;
                    bestOperationPreparationSubPhase = undefined;
                    bestOperationMomentum = undefined;
                    bestOperationObjectiveCaptureCount = objectiveCaptureCount;
                }
            }
        }

        // 4. Explicit commander reinforcement pressure — this closes the loop between corps
        // requests, Army HQ theater assessment, and the elite reserve request queue.
        if (commanderNeed) {
            const inferredReason: ReserveRequestReason =
                op && (op.phase === 'execution' || op.phase === 'planning')
                    ? 'offensive_support'
                    : 'defensive_gap';
            const rawPriority = Math.min(
                95,
                COMMANDER_REQUEST_PRIORITY_SCORE[commanderNeed.priority] + Math.min(10, Math.max(0, commanderNeed.brigadesNeeded - 1) * 3),
            );
            if (rawPriority > bestRawPriority) {
                bestReason = inferredReason;
                bestProvenanceDriver = 'commander_request';
                bestRawPriority = rawPriority;
                bestDescription = `Commander reports ${commanderNeed.priority} reinforcement pressure across the active front`;
                bestCommanderPriority = commanderNeed.priority;
                bestCommanderBrigadesNeeded = commanderNeed.brigadesNeeded;
                bestCommanderFocusZoneId = commanderNeed.focusZoneId;
                bestSectorThreatRatio = undefined;
                bestSectorId = undefined;
                bestSectorAssignedBrigadeCount = undefined;
                bestOperationName = undefined;
                bestOperationPhase = undefined;
                bestOperationPreparationSubPhase = undefined;
                bestOperationMomentum = undefined;
                bestOperationObjectiveCaptureCount = undefined;
            }
        }

        if (!bestReason || !bestProvenanceDriver) continue;

        // Collect every feasible elite edge. Assignment happens after all corps
        // demands are known so one brigade cannot be promised more than once.
        const standingHoldOverride = standingHoldOverrideApplies(bestReason, commanderNeed?.priority);
        const availableElites = getAvailableElites(state, corpsFaction, turn)
            .filter((brigadeId) => !isEliteReservedForHistoricalOperation(brigadeId, turn))
            .filter((brigadeId) => standingHoldOverride || !standingHoldBrigadeIds.has(brigadeId));
        if (availableElites.length === 0) continue;

        const candidates: CandidateEdge[] = [];
        for (const bid of availableElites) {
            const f = formations[bid];
            const brigadeOsid = f.location_osid ?? f.home_osid;
            if (!brigadeOsid) continue;
            if (bid === 'arbih_guards_brigade'
                && !resolveEliteDeploymentTarget(state, f, bid, corpsId, adjacency)) continue;
            const hops = computeFriendlyDistanceToCorpsSectors(
                state,
                f.faction,
                brigadeOsid as Osid,
                corpsId,
                adjacency,
            );
            if (!Number.isFinite(hops) || computeDeployPriority(bestRawPriority, hops) < 0) continue;
            candidates.push({ brigadeId: bid, hops });
        }

        candidates.sort((a, b) => {
            if (a.hops !== b.hops) return a.hops - b.hops;
            return strictCompare(a.brigadeId, b.brigadeId);
        });
        const nearestCandidate = candidates[0];
        if (!nearestCandidate) continue;

        const priority = computeDeployPriority(bestRawPriority, nearestCandidate.hops);

        matchableRequests.push({
            candidates,
            request: {
                request_id: `req:${turn}:${corpsId}:${bestReason}`,
                corps_id: corpsId,
                faction: corpsFaction,
                reason: bestReason,
                provenance_driver: bestProvenanceDriver,
                commander_request_priority: bestCommanderPriority,
                commander_request_brigades_needed: bestCommanderBrigadesNeeded,
                commander_focus_zone_id: bestCommanderFocusZoneId,
                sector_threat_ratio: bestSectorThreatRatio,
                ...(bestReason === 'defensive_gap' && bestSectorId ? { sector_id: bestSectorId } : {}),
                sector_assigned_brigade_count: bestSectorAssignedBrigadeCount,
                operation_name: bestOperationName,
                operation_phase: bestOperationPhase,
                operation_preparation_sub_phase: bestOperationPreparationSubPhase,
                operation_momentum: bestOperationMomentum,
                operation_objective_capture_count: bestOperationObjectiveCaptureCount,
                purpose: describeCorpsNeed(bestReason, bestDescription).purpose,
                why_needed: describeCorpsNeed(bestReason, bestDescription).whyNeeded,
                how_to_use: describeCorpsNeed(bestReason, bestDescription).howToUse,
                priority,
                raw_priority: bestRawPriority,
                travel_hops: nearestCandidate.hops,
                turn_requested: turn,
                description: bestDescription,
                suggested_brigade_id: nearestCandidate.brigadeId,
            },
        });
    }

    // Match higher-priority demands first. An augmenting path may move an
    // incumbent to its next feasible brigade, but never drops that incumbent,
    // so later demands cannot displace earlier ones when capacity is scarce.
    matchableRequests.sort((a, b) => {
        if (b.request.priority !== a.request.priority) return b.request.priority - a.request.priority;
        return strictCompare(a.request.corps_id, b.request.corps_id);
    });
    const matchedRequestByBrigade = new Map<FormationId, MatchableRequest>();
    const tryMatch = (entry: MatchableRequest, visitedBrigades: Set<FormationId>): boolean => {
        // Prefer an unclaimed edge before relocating an earlier demand. This
        // preserves priority/corps and candidate ordering whenever capacity
        // permits a direct assignment.
        for (const candidate of entry.candidates) {
            if (visitedBrigades.has(candidate.brigadeId)) continue;
            if (matchedRequestByBrigade.has(candidate.brigadeId)) continue;
            matchedRequestByBrigade.set(candidate.brigadeId, entry);
            entry.matchedCandidate = candidate;
            return true;
        }

        // No free edge remains. Follow occupied edges in canonical order and
        // relocate the incumbent only when the full augmenting path succeeds.
        for (const candidate of entry.candidates) {
            if (visitedBrigades.has(candidate.brigadeId)) continue;
            visitedBrigades.add(candidate.brigadeId);

            const incumbent = matchedRequestByBrigade.get(candidate.brigadeId);
            if (!incumbent || !tryMatch(incumbent, visitedBrigades)) continue;

            matchedRequestByBrigade.set(candidate.brigadeId, entry);
            entry.matchedCandidate = candidate;
            return true;
        }
        return false;
    };
    for (const entry of matchableRequests) {
        tryMatch(entry, new Set<FormationId>());
    }

    const requests = matchableRequests
        .filter((entry): entry is MatchableRequest & { matchedCandidate: CandidateEdge } => entry.matchedCandidate !== undefined)
        .map(entry => ({
            ...entry.request,
            priority: computeDeployPriority(entry.request.raw_priority, entry.matchedCandidate.hops),
            travel_hops: entry.matchedCandidate.hops,
            suggested_brigade_id: entry.matchedCandidate.brigadeId,
        }));

    // Present the resulting actionable requests in canonical decision order.
    requests.sort((a, b) => {
        if (b.priority !== a.priority) return b.priority - a.priority;
        return strictCompare(a.corps_id, b.corps_id);
    });

    state.military.pending_reserve_requests = requests;
}

// ─── Loan lifecycle ───────────────────────────────────────────────────────────

/**
 * Deploy an elite brigade on loan to a corps.
 * Creates an EliteLoanEpisode and updates the brigade tracker.
 */
export function deployEliteLoan(
    state: GameState,
    brigadeId: FormationId,
    corpsId: string,
    reason: ReserveRequestReason,
    travelHops: number,
    turn: number,
    requestDialogue?: { purpose: ReserveRequestPurpose; why_needed: string; how_to_use: string },
    approvalReason?: string,
    approvalBy: 'army_ai' | 'player' = 'army_ai',
    adjacency?: Map<Osid, Osid[]>,
    options?: {
        /**
         * Whether an offensive loan auto-joins the receiving corps's active
         * operation. Defaults to true (the shipped behavior). Callers that place
         * the brigade on a specific authored axis themselves pass false, so the
         * auto-join cannot also attach it to an unrelated concurrent operation.
         */
        auto_join_operation?: boolean;
        /** The defensive-gap sector the request chose; recorded on the loan for deployment. */
        defend_sector_id?: string;
        /**
         * The operation the corps request named. Recorded on the episode only while
         * LOAN_ATTACH_REQUIRES_REACH is on, where auto-attachment prefers it.
         */
        request_operation_name?: string;
    },
): boolean {
    const f = state.military.formations?.[brigadeId];
    if (!f?.elite_loan_state) return false;
    if (!isEliteAvailableForLoan(f, turn)) return false;
    if (brigadeId === 'arbih_guards_brigade'
        && !resolveEliteDeploymentTarget(state, f, brigadeId, corpsId, adjacency)) return false;

    const ls = f.elite_loan_state;
    ls.on_loan = true;
    ls.loaned_to_corps = corpsId;
    ls.loan_start_turn = turn;
    ls.loan_start_personnel = f.personnel ?? 0;
    if (reason === 'defensive_gap' && options?.defend_sector_id) ls.defend_sector_id = options.defend_sector_id;
    else delete ls.defend_sector_id;
    if (!f.base_osid) {
        f.base_osid = f.location_osid ?? f.home_osid;
    }
    // Re-deployment must clear any stale "return home" march from a previous
    // recall; otherwise the brigade can stay marked on-loan while walking the
    // wrong direction and never entering the receiving corps's territory.
    delete state.military.brigade_movement_orders?.[brigadeId];
    delete state.military.brigade_movement_state?.[brigadeId];

    // Ensure tracker exists
    if (!state.military.elite_brigade_tracker) state.military.elite_brigade_tracker = {};
    if (!state.military.elite_brigade_tracker[brigadeId]) {
        state.military.elite_brigade_tracker[brigadeId] = createEliteBrigadeTracker(brigadeId);
    }
    const tracker = state.military.elite_brigade_tracker[brigadeId]!;
    const episodeId = tracker.episodes.length;

    tracker.episodes.push({
        episode_id: episodeId,
        corps_id: corpsId,
        reason,
        loan_start_turn: turn,
        loan_end_turn: null,
        recall_reason: null,
        travel_hops: travelHops,
        personnel_start: f.personnel ?? 0,
        personnel_end: null,
        casualties_taken: 0,
        battles_fought: 0,
        osids_captured: 0,
        kia_inflicted_est: 0,
        request_dialogue: requestDialogue ? {
            purpose: requestDialogue.purpose,
            why_needed: requestDialogue.why_needed,
            how_to_use: requestDialogue.how_to_use,
        } : undefined,
        approval_dialogue: approvalReason ? {
            decided_by: approvalBy,
            reason: approvalReason,
        } : undefined,
        ...(LOAN_ATTACH_REQUIRES_REACH
            && (reason === 'offensive_support' || reason === 'exploitation')
            && options?.request_operation_name
            ? { request_operation_name: options.request_operation_name }
            : {}),
    });

    tracker.total_loans++;
    ls.current_episode_id = episodeId;

    // ── Auto-join target corps's active operation ──
    // Planning operations may route the loan toward their staging axis, but only
    // an executing operation owns combat-roster admission. The existing pre-order
    // reconciliation attaches a staged loan on the launch turn.
    if ((reason === 'offensive_support' || reason === 'exploitation') && options?.auto_join_operation !== false) {
        const activeOp = pickActiveOperation(state, corpsId, brigadeId, adjacency);
        if (activeOp?.phase === 'execution'
            && !autoAttachmentWouldRevokeCohaException(state, corpsId, activeOp, brigadeId)) {
            // LOAN_ATTACH_REQUIRES_REACH: pickActiveOperation returned only a reachable operation;
            // join one of its axes the elite can reach.
            const reachableAxisIds = LOAN_ATTACH_REQUIRES_REACH && adjacency
                ? eliteCanReachOperation(state, corpsId, brigadeId, activeOp, adjacency).axisIds
                : undefined;
            attachEliteToOperation(activeOp, brigadeId, reachableAxisIds);
        }
    }

    issueEliteDeploymentOrder(state, f, brigadeId, corpsId, adjacency);
    return true;
}

/**
 * Recall an elite brigade from loan.
 * Closes the current episode and updates tracker totals.
 */
export function recallEliteLoan(
    state: GameState,
    brigadeId: FormationId,
    reason: EliteRecallReason,
    turn: number
): void {
    const f = state.military.formations?.[brigadeId];
    if (!f?.elite_loan_state) return;

    const ls = f.elite_loan_state;
    if (!ls.on_loan) return;
    const receivingCorpsId = ls.loaned_to_corps;

    const tracker = state.military.elite_brigade_tracker?.[brigadeId];
    if (tracker && ls.current_episode_id != null) {
        const episode = tracker.episodes[ls.current_episode_id];
        if (episode) {
            episode.loan_end_turn = turn;
            episode.recall_reason = reason;
            episode.personnel_end = f.personnel ?? 0;
            // casualties_taken is updated in real-time by recordBrigadeEngagement.
            // On close, use the larger of real-time tally and personnel delta
            // (personnel delta captures non-combat losses too).
            const personnelDelta = Math.max(0, episode.personnel_start - (episode.personnel_end));
            episode.casualties_taken = Math.max(episode.casualties_taken, personnelDelta);
            tracker.total_casualties_taken += episode.casualties_taken;
            tracker.total_battles += episode.battles_fought;
            tracker.total_osids_captured += episode.osids_captured;
        }
    }

    // Loan recall must also remove the elite from the receiving corps's live
    // operation rosters, or execution/AAR/reporting truth will keep a ghost
    // participant after the brigade has already been teleported back to base.
    removeFromActiveOperation(state, brigadeId, receivingCorpsId);

    ls.on_loan = false;
    ls.loaned_to_corps = null;
    ls.last_recall_turn = turn;
    ls.current_episode_id = null;
    invalidateBrigadeJourney(state, brigadeId);
    // Explicit reserve contract: when loan ends, elite returns to base (not home), but only to a
    // base its side still holds. A base that has fallen is not a place to return to: moving there
    // would stand the brigade inside enemy territory, which the post-turn barrier rejects
    // (formation.location_not_friendly; a live RBiH game froze at turn 73 when RBiH held Vitez and
    // the Vitezovi were recalled to it). The brigade then stays where it stands, which is held
    // ground: displace-enemy-territory has already run this turn, and a desktop recall happens
    // between turns, after the barrier passed. `base_osid` is left as authored, so the elite goes
    // home once the base is retaken; each recall re-checks.
    const returnBase = f.base_osid ?? f.home_osid;
    if (returnBase && isHeldByFriendlyFaction(state, returnBase, f.faction)) {
        f.location_osid = returnBase;
    }
}

/** The barrier's own test (assert_formation_territory.ts): controlled, and by a friendly faction. */
function isHeldByFriendlyFaction(state: GameState, osid: string, faction: FactionId): boolean {
    const controller = state.political?.political_controllers?.[osid] ?? null;
    return controller !== null && isFriendlyFaction(controller, faction, state);
}

/**
 * Retask a live elite loan to another corps as one continuous army-level
 * commitment. The old episode is closed and a new one opened, but the ordinary
 * post-recall cooldown is not started because the brigade never returns to the
 * available reserve pool between assignments. Callers must validate route
 * feasibility before invoking this synchronous state transition.
 */
export function retaskEliteLoan(
    state: GameState,
    brigadeId: FormationId,
    corpsId: string,
    reason: ReserveRequestReason,
    travelHops: number,
    turn: number,
    adjacency?: Map<Osid, Osid[]>,
    options?: {
        approvalBy?: 'army_ai' | 'player';
        approvalReason?: string;
        requestDialogue?: { purpose: ReserveRequestPurpose; why_needed: string; how_to_use: string };
        autoJoinOperation?: boolean;
    },
): boolean {
    const f = state.military.formations?.[brigadeId];
    const ls = f?.elite_loan_state;
    if (!f || !ls?.on_loan || ls.permanently_degraded) return false;
    if (ls.loaned_to_corps === corpsId) return false;
    if (brigadeId === 'arbih_guards_brigade'
        && !resolveEliteDeploymentTarget(state, f, brigadeId, corpsId, adjacency)) return false;

    const previousRecallTurn = ls.last_recall_turn;
    const previousLocation = f.location_osid;
    recallEliteLoan(state, brigadeId, 'player_recall', turn);
    // Retasking is a continuation of the live commitment, not a return to the
    // reserve pool. Preserve both its physical position and the cooldown
    // history that existed before retask; the caller validated the new route
    // from this position, not from the brigade's reserve base.
    if (previousLocation !== undefined) f.location_osid = previousLocation;
    else delete f.location_osid;
    ls.last_recall_turn = null;
    const deployed = deployEliteLoan(
        state,
        brigadeId,
        corpsId,
        reason,
        travelHops,
        turn,
        options?.requestDialogue,
        options?.approvalReason ?? 'Army CO redirected an active elite commitment.',
        options?.approvalBy ?? 'player',
        adjacency,
        { auto_join_operation: options?.autoJoinOperation },
    );
    ls.last_recall_turn = previousRecallTurn;
    return deployed;
}

// ─── Bot AI assignment ────────────────────────────────────────────────────────

/** deployEliteLoan options carried from the request: its defensive-gap sector and named operation. */
function loanRequestOptions(req: ArmyReserveRequest): { defend_sector_id?: string; request_operation_name?: string } | undefined {
    if (!req.sector_id && !(LOAN_ATTACH_REQUIRES_REACH && req.operation_name)) return undefined;
    return {
        ...(req.sector_id ? { defend_sector_id: req.sector_id } : {}),
        ...(LOAN_ATTACH_REQUIRES_REACH && req.operation_name ? { request_operation_name: req.operation_name } : {}),
    };
}

/**
 * Bot AI auto-assigns pending reserve requests.
 * Processes highest-priority requests first; each assigned brigade is consumed.
 * Requests that cannot be fulfilled remain in pending_reserve_requests for the player.
 */
export function evaluateArmyReserveAssignments(
    state: GameState,
    adjacency: Map<Osid, Osid[]>
): void {
    const requests = state.military.pending_reserve_requests ?? [];
    if (requests.length === 0) return;

    const turn = state.meta.turn;
    const usedBrigades = new Set<string>();
    const fulfilled: ArmyReserveRequest[] = [];
    const remaining: ArmyReserveRequest[] = [];

    // Auto-assign for every faction: bots and the player's staff at every autonomy level (owner
    // calibration directive 2026-11-05; player-override model 2026-11-25, §14.10a, ruling Q2:
    // live must reproduce headless, and reserve auto-assign has no 1.0 surface).
    for (const req of requests) {

        const brigadeId = req.suggested_brigade_id;
        if (!brigadeId || usedBrigades.has(brigadeId)) {
            // Try any available elite of same faction
            const alternatives = getAvailableElites(state, req.faction, turn)
                .filter(bid => !usedBrigades.has(bid));
            if (alternatives.length === 0) {
                remaining.push(req);
                continue;
            }
            // Pick nearest
            const corpsRef = getCorpsReferenceOsid(state, req.corps_id);
            if (!corpsRef) {
                remaining.push(req);
                continue;
            }
            let nearestId: string | null = null;
            let nearestHops = Infinity;
            for (const bid of alternatives) {
                const f = state.military.formations?.[bid];
                const bOsid = f?.location_osid ?? f?.home_osid;
                if (!bOsid) continue;
                if (!canEliteLoanReachCorpsTerritory(state, bid, req.corps_id, adjacency)) continue;
                if (bid === 'arbih_guards_brigade'
                    && !resolveEliteDeploymentTarget(state, f, bid, req.corps_id, adjacency)) continue;
                const h = computeOsidGraphDistance(bOsid as Osid, corpsRef as Osid, adjacency);
                if (h < nearestHops) { nearestHops = h; nearestId = bid; }
            }
            if (!nearestId || nearestHops > MAX_AUTO_DEPLOY_HOPS) {
                remaining.push(req);
                continue;
            }
            const purpose = req.purpose ?? 'defensive';
            const whyNeeded = req.why_needed ?? req.description;
            const howToUse = req.how_to_use ?? 'Reinforce threatened front sectors and stabilize local combat power.';
            const requestId = req.request_id ?? `req:${req.turn_requested}:${req.corps_id}:${req.reason}`;
            const deployed = deployEliteLoan(
                state,
                nearestId,
                req.corps_id,
                req.reason,
                nearestHops,
                turn,
                { purpose, why_needed: whyNeeded, how_to_use: howToUse },
                'Army CO accepted: nearest available elite can reinforce in time.',
                'army_ai',
                adjacency,
                loanRequestOptions(req),
            );
            if (!deployed) {
                remaining.push(req);
                continue;
            }
            appendReserveDecision(state, {
                request_id: requestId,
                turn,
                faction: req.faction,
                corps_id: req.corps_id,
                brigade_id: nearestId,
                outcome: 'accepted',
                reason: 'Army CO accepted: nearest available elite can reinforce in time.',
                decided_by: 'army_ai',
                purpose,
                why_needed: whyNeeded,
                how_to_use: howToUse,
            });
            usedBrigades.add(nearestId);
            fulfilled.push(req);
            continue;
        }

        // Verify the suggested brigade is still available (another request may have claimed it)
        const f = state.military.formations?.[brigadeId];
        if (!f || !isEliteAvailableForLoan(f, turn) || !isEliteFitForGenericLoan(f) || req.travel_hops > MAX_AUTO_DEPLOY_HOPS
            || !canEliteLoanReachCorpsTerritory(state, brigadeId, req.corps_id, adjacency)
            || (brigadeId === 'arbih_guards_brigade'
                && !resolveEliteDeploymentTarget(state, f, brigadeId, req.corps_id, adjacency))) {
            remaining.push(req);
            continue;
        }

        const purpose = req.purpose ?? 'defensive';
        const whyNeeded = req.why_needed ?? req.description;
        const howToUse = req.how_to_use ?? 'Reinforce threatened front sectors and stabilize local combat power.';
        const requestId = req.request_id ?? `req:${req.turn_requested}:${req.corps_id}:${req.reason}`;
        const deployed = deployEliteLoan(
            state,
            brigadeId,
            req.corps_id,
            req.reason,
            req.travel_hops,
            turn,
            { purpose, why_needed: whyNeeded, how_to_use: howToUse },
            'Army CO accepted: request aligns with current operational priorities.',
            'army_ai',
            adjacency,
            loanRequestOptions(req),
        );
        if (!deployed) {
            remaining.push(req);
            continue;
        }
        appendReserveDecision(state, {
            request_id: requestId,
            turn,
            faction: req.faction,
            corps_id: req.corps_id,
            brigade_id: brigadeId,
            outcome: 'accepted',
            reason: 'Army CO accepted: request aligns with current operational priorities.',
            decided_by: 'army_ai',
            purpose,
            why_needed: whyNeeded,
            how_to_use: howToUse,
        });
        usedBrigades.add(brigadeId);
        fulfilled.push(req);
    }

    // Only unresolved requests remain in pending list (player sees these)
    state.military.pending_reserve_requests = remaining;
}

// ─── Per-turn tick ────────────────────────────────────────────────────────────

/** Reconcile live loan commitments before brigade orders and return their receiving corps. */
function reconcileEliteLoanOperationCommitments(state: GameState, adjacency?: Map<Osid, Osid[]>): Set<string> {
    const formations = state.military.formations ?? {};
    const corpsCommand = state.military.corps_command ?? {};
    const corpsWithLoanedElite = new Set<string>();
    for (const bid of Object.keys(formations).sort(strictCompare)) {
        const loan = formations[bid].elite_loan_state;
        if (!loan?.on_loan || !loan.loaned_to_corps) continue;
        const receivingCorpsId = loan.loaned_to_corps;
        corpsWithLoanedElite.add(receivingCorpsId);

        const alreadyCommitted = Object.keys(corpsCommand)
            .sort(strictCompare)
            .some((corpsId) => (corpsCommand[corpsId]?.active_operations ?? []).some((operation) =>
                operation.participating_brigades.includes(bid)
                || (operation.axes ?? []).some((axis) => axis.assigned_brigades.includes(bid))
            ));
        const targetCommand = corpsCommand[receivingCorpsId];
        if (!targetCommand || alreadyCommitted) continue;

        const eligible = (targetCommand.active_operations ?? []).filter((candidate) =>
            candidate.phase === 'execution'
            && mayEliteJoinOperation(bid as FormationId, state.meta.turn, candidate.name)
            && !isExcludedGuardsEnclaveOperation(bid as FormationId, candidate)
            && !autoAttachmentWouldRevokeCohaException(
                state,
                receivingCorpsId,
                candidate,
                bid as FormationId,
            ));
        if (!(LOAN_ATTACH_REQUIRES_REACH && adjacency)) {
            const operation = eligible[0];
            if (operation) attachEliteToOperation(operation, bid);
            continue;
        }
        // LOAN_ATTACH_REQUIRES_REACH (§342): only an operation the elite can reach on the ground, the
        // requested one first, else the first in array order. None: the loan stays corps reserve.
        const reachable = eligible
            .map((candidate) => ({
                candidate,
                reach: eliteCanReachOperation(state, receivingCorpsId, bid as FormationId, candidate, adjacency),
            }))
            .filter((entry) => entry.reach.reachable);
        const requestedName = requestedLoanOperationName(state, bid as FormationId);
        const chosen = reachable.find((entry) => requestedName != null && entry.candidate.name === requestedName)
            ?? reachable[0];
        if (chosen) attachEliteToOperation(chosen.candidate, bid, chosen.reach.axisIds);
    }
    return corpsWithLoanedElite;
}

/**
 * Runs each turn after battles.
 *  - Force-recalls on casualty/morale thresholds
 *  - Voluntary recall when op concluded + need expired + min duration elapsed
 *  - Updates active episode tracker fields (turns_deployed, battles_fought)
 */
export function tickEliteLoans(state: GameState, turn: number, adjacency?: Map<Osid, Osid[]>): void {
    enforceGuardsEnclaveBoundary(state, turn, adjacency);
    const formations = state.military.formations ?? {};
    const corpsCommand = state.military.corps_command ?? {};
    const brigadeIds = Object.keys(formations).sort(strictCompare);

    for (const bid of brigadeIds) {
        const f = formations[bid];
        const ls = f.elite_loan_state;
        if (!ls?.on_loan || !ls.loaned_to_corps) continue;
        const tracker = state.military.elite_brigade_tracker?.[bid];
        const episode = tracker && ls.current_episode_id != null ? tracker.episodes[ls.current_episode_id] : undefined;

        // ── Update tracker totals (every turn on loan) ──
        if (tracker) tracker.total_turns_deployed++;
        // Episode battles_fought, casualties_taken, osids_captured, kia_inflicted_est
        // are updated in real-time by recordBrigadeEngagement() in brigade_history_recorder.ts.

        const turnsSinceLoan = ls.loan_start_turn != null ? turn - ls.loan_start_turn : 0;
        const personnel = f.personnel ?? 0;
        const startPersonnel = ls.loan_start_personnel ?? personnel;
        const receivingCommand = corpsCommand[ls.loaned_to_corps];
        const committedToActiveOperation = !!receivingCommand?.active_operations?.some((operation) =>
            (operation.phase === 'planning' || operation.phase === 'execution')
            && (
                operation.participating_brigades.includes(bid)
                || (operation.axes ?? []).some((axis) => axis.assigned_brigades.includes(bid))
            ));
        const reservedForHistoricalOperation = isEliteReservedForHistoricalOperation(bid as FormationId, turn);
        const authoredOperationStillLive = !!receivingCommand?.active_operations?.some((operation) =>
            (operation.phase === 'planning' || operation.phase === 'execution' || operation.phase === 'recovery')
            && isEliteAuthoredForHistoricalOperation(bid as FormationId, operation.name));
        // A dated Main Staff commitment owns the interval between operations as
        // well as its launch turn. Once the current operation releases an
        // earmarked formation, return it to Army HQ instead of leaving it on a
        // threatened corps front where generic demand can consume its strength.
        if (reservedForHistoricalOperation && !committedToActiveOperation && !authoredOperationStillLive) {
            recallEliteLoan(state, bid, 'op_complete', turn);
            continue;
        }
        // ── Force recall checks (in priority order) ──

        // Permanent degradation — > 50% personnel loss
        if (startPersonnel > 0 && personnel < startPersonnel * (1 - ELITE_DEGRADATION_THRESHOLD)) {
            ls.permanently_degraded = true;
            recallEliteLoan(state, bid, 'permanent_degradation', turn);
            continue;
        }

        // Casualty threshold — > 30% personnel loss
        if (
            !authoredOperationStillLive
            && startPersonnel > 0
            && personnel < startPersonnel * (1 - ELITE_CASUALTY_THRESHOLD)
        ) {
            recallEliteLoan(state, bid, 'casualty_threshold', turn);
            continue;
        }

        // Morale collapse
        if (!authoredOperationStillLive && (f.morale ?? 60) < ELITE_MORALE_RECALL) {
            recallEliteLoan(state, bid, 'morale_collapse', turn);
            continue;
        }

        // Cohesion collapse
        if ((f.cohesion ?? 50) < ELITE_COHESION_RECALL && !authoredOperationStillLive) {
            recallEliteLoan(state, bid, 'cohesion_collapse', turn);
            continue;
        }

        // ── Voluntary recall (army AI) — only after min duration ──
        if (adjacency) {
            const currentOsid = (f.location_osid ?? f.home_osid) as Osid | undefined;
            if (currentOsid) {
                const reachableHops = computeFriendlyDistanceToCorpsSectors(
                    state,
                    f.faction,
                    currentOsid,
                    ls.loaned_to_corps,
                    adjacency,
                );
                if (!Number.isFinite(reachableHops)) {
                    recallEliteLoan(state, bid, 'need_expired', turn);
                    continue;
                }
            }
        }

        if (turnsSinceLoan < ELITE_LOAN_MIN_DURATION) {
            // Once an operation owns the elite, its axis movement is
            // authoritative. Generic reserve routing would otherwise pull a
            // spearhead back toward a corps sector after each captured OSID.
            if (!committedToActiveOperation) {
                ensureActiveEliteDeploymentOrder(state, f, bid, ls.loaned_to_corps, adjacency);
            }
            continue;
        }

        const corpsId = ls.loaned_to_corps;
        const cmd = corpsCommand[corpsId];
        const hasActiveOp = committedToActiveOperation
            || authoredOperationStillLive
            || (!reservedForHistoricalOperation && !!cmd?.active_operations?.some(op => op.phase === 'execution'));
        const cfs = state.military.corps_front_sectors ?? {};
        const sector = Object.keys(cfs).sort(strictCompare).map(k => cfs[k]).find(s => s.corps_id === corpsId);
        const threatHigh = sector ? sector.threat_ratio >= 1.5 : false;

        // Operation-tied loans have no fixed expiry. Recall only when the
        // receiving command no longer has an active operation or high threat.

        // An ended operation with no high threat releases the loan.
        const voluntaryRecall = !hasActiveOp && !threatHigh;
        if (voluntaryRecall) {
            const hadOp = episode?.reason === 'offensive_support' || episode?.reason === 'exploitation';
            recallEliteLoan(state, bid, hadOp ? 'op_complete' : 'need_expired', turn);
            continue;
        }

        if (!committedToActiveOperation) {
            ensureActiveEliteDeploymentOrder(state, f, bid, corpsId, adjacency);
        }

    }
}
