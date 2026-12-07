/**
 * ═══════════════════════════════════════════════════════════════
 * OWNERSHIP: Canonical
 * DOMAIN:    Operation factory functions — CorpsOperation construction
 * ═══════════════════════════════════════════════════════════════
 *
 * DECIDES:   Nothing — pure factory functions, no decision logic
 * WRITES:    Nothing in GameState — returns constructed CorpsOperation objects
 * READS:     Pre-planned op definitions, sector data, corps command state
 * MUST NOT:  add to active_operations directly; make planning decisions
 *
 * UPSTREAM:  emit.ts (commander-generated ops), bot_corps_operations.ts (emergency/OG ops)
 * DOWNSTREAM: sector_offensive.ts (canonical lifecycle owner receives created ops)
 *
 * TRUTH INVARIANTS:
 * - Three canonical factories: buildCorpsOperation, buildCommanderOperation,
 *   buildProbeOperation (buildEmergencyDefenseOperation retired 2026-11-15)
 * - All CorpsOperation creation must flow through one of these factories
 * - Deterministic: sorted via strictCompare; no Math.random(), no Date.now()
 * ═══════════════════════════════════════════════════════════════
 */

import type { CorpsCommandState, CorpsFrontSector, CorpsOperation, FactionId, FormationId, FormationState, GameState, OperationAxis } from '../../state/game_state.js';
import { strictCompare } from '../../state/validateGameState.js';
import { HOLD_FREES_COMMANDER, PRUNED_AXIS_NOT_OP_ATTACKER } from './bot_constants.js';
import { holdFreesCommander } from './hold_frees_commander.js';

// ─── Minimal type for pre-planned op fields consumed by buildCorpsOperation ──
interface PrePlannedOpDef {
    name: string;
    planning_duration?: number;
    preparation_probe_delivery?: CorpsOperation['preparation_probe_delivery'];
    minimum_viable_participants?: number;
    minimum_assembled_participants?: number;
    require_all_axes_ready?: boolean;
    execution_attack_power_mult?: number;
    coordinated_advance?: boolean;
    sync_operation_name?: string;
    army_hq_op_id?: string;
    staging_osid: string;
    min_attack_outcome?: CorpsOperation['min_attack_outcome'];
}

/** Max concurrent operation slots for a corps based on brigade count */
export function getMaxOperationSlots(activeBrigadeCount: number): number {
    return Math.max(1, Math.floor(activeBrigadeCount / 12));
}

/** Whether the corps has a free operation slot */
export function hasAvailableSlot(cmd: CorpsCommandState, activeBrigadeCount: number): boolean {
    return getOperationSlotUsage(cmd) < getMaxOperationSlots(activeBrigadeCount);
}

function sharesExactPreparationParentSlot(
    op: CorpsOperation,
    activeOperations: readonly CorpsOperation[],
): boolean {
    const link = op.preparation_probe_link;
    if (!link || op.type !== 'probe') return false;
    const parent = activeOperations.find((candidate) =>
        candidate !== op
        && candidate.preparation_probe_delivery === 'subordinate'
        && candidate.name === link.parent_operation_name
        && candidate.started_turn === link.parent_started_turn
        && candidate.phase === 'planning'
    );
    const request = parent?.active_probe;
    if (!parent || !request
        || request.started_turn !== link.request_started_turn
        || request.target_osid !== link.target_osid
        || request.target_osid !== op.objectives?.[0]) return false;
    const participants = [...op.participating_brigades].sort(strictCompare);
    const requested = [...new Set(request.brigade_ids)].sort(strictCompare);
    const sources = link.source_axes.map((source) => source.brigade_id);
    if (requested.length !== participants.length || sources.length !== participants.length) return false;
    if (requested.some((brigadeId, index) => brigadeId !== participants[index])) return false;
    if (sources.some((brigadeId, index) => brigadeId !== participants[index])) return false;
    if (participants.some((brigadeId) => parent.participating_brigades.includes(brigadeId))) return false;
    const parentAxisIds = new Set((parent.axes ?? []).map((axis) => axis.axis_id));
    return link.source_axes.every((source) => source.axis_id === undefined || parentAxisIds.has(source.axis_id));
}

/**
 * Slots the live operations use. A preparation probe that shares its parent's slot uses none; with
 * flag A (HOLD-FREES-COMMANDER) an outside-queue hold uses none either. Every slot check goes
 * through here (getOperationSlotUsage, hasAvailableSlot, hasAvailableSlotIgnoringRecovery and the
 * commander's emit checks).
 */
export function getOperationSlotUsageForOperations(
    activeOperations: readonly CorpsOperation[],
    holdFreesCommanderEnabled: boolean = HOLD_FREES_COMMANDER,
): number {
    return activeOperations.reduce(
        (count, op) => count + (
            sharesExactPreparationParentSlot(op, activeOperations)
            || holdFreesCommander(op, holdFreesCommanderEnabled) ? 0 : 1
        ),
        0,
    );
}

export function getOperationSlotUsage(cmd: CorpsCommandState): number {
    return getOperationSlotUsageForOperations(cmd.active_operations);
}

/**
 * Whether the corps has a free operation slot when operations already in recovery are not counted.
 * This is the rule the commander loop applies when it starts generic operations (emit.ts filters
 * `op.phase !== 'recovery'`). The Army HQ path uses it too (authored-op precedence, S1), so both
 * paths count slots the same way. Before S1, on the turn a generic op entered recovery, the Army HQ
 * step still counted it and was blocked, while the commander, later in the same turn, started the
 * next generic op, so chained generic ops could lock out a dated Army HQ op indefinitely.
 */
export function hasAvailableSlotIgnoringRecovery(cmd: CorpsCommandState, activeBrigadeCount: number): boolean {
    const live = cmd.active_operations.filter((op) => op.phase !== 'recovery');
    return getOperationSlotUsageForOperations(live) < getMaxOperationSlots(activeBrigadeCount);
}

/** Find which operation (if any) a brigade participates in.
 * A live planning/execution match wins over an earlier recovery-only match;
 * within each phase class the corps array order remains authoritative.
 */
export function findBrigadeOperation(cmd: CorpsCommandState, brigadeId: string): CorpsOperation | null {
    let recovery: CorpsOperation | null = null;
    for (const op of cmd.active_operations) {
        if (!op.participating_brigades.includes(brigadeId)) continue;
        if (op.phase === 'planning' || op.phase === 'execution') return op;
        recovery ??= op;
    }
    return recovery;
}

/** Brigades on all live axes whose current objective matches brigadeId's axis. */
export function getConvergingOperationBrigades(
    op: CorpsOperation,
    brigadeId: FormationId,
): FormationId[] {
    const axes = op.axes;
    if (!Array.isArray(axes) || axes.length === 0) {
        return [...(op.participating_brigades ?? [])].sort(strictCompare);
    }
    const brigadeAxis = axes.find((axis) => axis.assigned_brigades.includes(brigadeId));
    if (!brigadeAxis) return [...(op.participating_brigades ?? [])].sort(strictCompare);
    const objective = brigadeAxis.objectives[brigadeAxis.current_objective_index ?? 0];
    if (typeof objective !== 'string' || objective.length === 0) {
        return [...brigadeAxis.assigned_brigades].sort(strictCompare);
    }
    return getOperationBrigadesAtCurrentObjective(op, objective);
}

/**
 * All brigades assigned to live axes currently aimed at `objective`. `objectiveOf` overrides
 * the stored read of each axis's current objective (a planning caller passes the launch view's
 * first objective, PRIM-RAW-AXIS rulings §31/§34); absent, the stored index is read.
 */
export function getOperationBrigadesAtCurrentObjective(
    op: CorpsOperation,
    objective: string,
    objectiveOf?: (axis: OperationAxis) => string | undefined,
): FormationId[] {
    const axes = op.axes;
    if (!Array.isArray(axes) || axes.length === 0) return [];
    const currentObjectiveOf = objectiveOf
        ?? ((axis: OperationAxis) => axis.objectives[axis.current_objective_index ?? 0]);
    return [...new Set(axes
        .filter((axis) => axis.status !== 'complete' && axis.status !== 'stalled')
        .filter((axis) => currentObjectiveOf(axis) === objective)
        .flatMap((axis) => axis.assigned_brigades))]
        .sort(strictCompare);
}

/**
 * Include executing partner commands in a named synchronized assault forecast.
 * Planning peers are deliberately excluded: they have not committed to the attack.
 * `objectiveOf` applies to `op`'s own axes only; executing peers keep the stored index.
 */
export function getSynchronizedOperationBrigadesAtObjective(
    state: GameState,
    op: CorpsOperation,
    faction: FactionId,
    objective: string,
    objectiveOf?: (axis: OperationAxis) => string | undefined,
): FormationId[] {
    const brigadeIds = new Set(getOperationBrigadesAtCurrentObjective(op, objective, objectiveOf));
    if (!op.sync_operation_name) return [...brigadeIds].sort(strictCompare);
    const commands = state.military.corps_command ?? {};
    for (const corpsId of Object.keys(commands).sort(strictCompare)) {
        if (state.military.formations?.[corpsId]?.faction !== faction) continue;
        const command = commands[corpsId];
        for (const peer of [...(command?.active_operations ?? [])].sort((a, b) => strictCompare(a.name, b.name))) {
            if (peer === op || peer.phase !== 'execution' || peer.sync_operation_name !== op.sync_operation_name) continue;
            for (const brigadeId of getOperationBrigadesAtCurrentObjective(peer, objective)) {
                brigadeIds.add(brigadeId);
            }
        }
    }
    return [...brigadeIds].sort(strictCompare);
}

/**
 * State-wide variant of findBrigadeOperation. Searches every corps's
 * active_operations and returns the first match in deterministic
 * (sorted-corps-id) order.
 *
 * USE THIS when a brigade may participate in a multi-corps operation. The
 * triggered-operation injector pushes joint ops onto the primary corps's
 * active_operations only (`triggered_operations.ts:checkTriggeredOperations`),
 * so a brigade whose `corps_id` matches an op's secondary axis will not find
 * its op via the corps-local `findBrigadeOperation`.
 *
 * Determinism: corps_command keys are iterated via `strictCompare` to keep
 * resolution stable when two operations could theoretically claim the same
 * brigade (the alphabetically-earliest corps wins).
 *
 * Returned `cmd` is the corps that physically hosts the operation in
 * `active_operations`, not necessarily the brigade's own corps. Callers that
 * need the brigade's own command for stance / sector reads should still
 * resolve those via `state.military.corps_command[brigade.corps_id]`.
 *
 * Owner cross-reference: `bot_brigade_ai_osid.ts` evaluation hot path uses
 * this helper so secondary-axis brigades can see their op during planning
 * and execution. See `tests/multi_corps_operation_visibility.test.ts` for
 * the contract.
 */
export function findBrigadeOperationAnywhere(
    state: GameState,
    brigadeId: string,
): { corps_id: FormationId; cmd: CorpsCommandState; op: CorpsOperation } | null {
    const corpsCommand = state.military?.corps_command;
    if (!corpsCommand) return null;
    const corpsIds = Object.keys(corpsCommand).sort(strictCompare);
    let recovery: { corps_id: FormationId; cmd: CorpsCommandState; op: CorpsOperation } | null = null;
    for (const cid of corpsIds) {
        const cmd = corpsCommand[cid];
        if (!cmd) continue;
        // Both fields are optional in practice: a corps command may carry no
        // active_operations at all, and an operation mid-construction (or loaded from a
        // save predating the field) may have no participating_brigades. This is a
        // read-only lookup, so skipping a malformed entry is correct — it cannot mask a
        // write-path defect, and dereferencing them unguarded crashed
        // checkTriggeredOperations through getOperationsMult -> computeAttackerPower.
        for (const op of cmd.active_operations ?? []) {
            if (!op?.participating_brigades?.includes(brigadeId)) continue;
            const match = { corps_id: cid as FormationId, cmd, op };
            if (op.phase === 'planning' || op.phase === 'execution') return match;
            recovery ??= match;
        }
    }
    return recovery;
}

/**
 * Debug-only override of PRUNED_AXIS_NOT_OP_ATTACKER, set solely inside
 * `withPrunedAxisNotOpAttacker` (reason-code instrumentation recomputes a battle's attacker power
 * under the rule). Undefined on every simulation path.
 */
let prunedAxisNotOpAttackerOverride: boolean | undefined;

/** Run `fn` with PRUNED_AXIS_NOT_OP_ATTACKER read as `enabled`; restores the prior value. */
export function withPrunedAxisNotOpAttacker<T>(enabled: boolean, fn: () => T): T {
    const prior = prunedAxisNotOpAttackerOverride;
    prunedAxisNotOpAttackerOverride = enabled;
    try {
        return fn();
    } finally {
        prunedAxisNotOpAttackerOverride = prior;
    }
}

/**
 * PRUNED-AXIS-NOT-OP-ATTACKER (§370): the operation whose combat effects this brigade carries.
 * Flag off, or an operation without axes: the roster lookup (`findBrigadeOperationAnywhere`).
 * Flag on: null when the brigade's operation has axes and the brigade is on none of them, the
 * same membership rule as `isOperationParticipant` (operation_approach_osids.ts). Commitment
 * readers keep using `findBrigadeOperationAnywhere`.
 */
export function findBrigadeCombatOperationAnywhere(
    state: GameState,
    brigadeId: string,
    prunedAxisNotOpAttacker: boolean = prunedAxisNotOpAttackerOverride ?? PRUNED_AXIS_NOT_OP_ATTACKER,
): { corps_id: FormationId; cmd: CorpsCommandState; op: CorpsOperation } | null {
    const match = findBrigadeOperationAnywhere(state, brigadeId);
    if (!match || !prunedAxisNotOpAttacker) return match;
    const axes = match.op.axes;
    if (Array.isArray(axes) && axes.length > 0
        && !axes.some((axis) => axis.assigned_brigades.includes(brigadeId))) {
        return null;
    }
    return match;
}

/**
 * Exceptional authored attack-power modifier for this brigade's executing
 * operation. The modifier is formation-scoped: mixed attack stacks must not
 * inherit the first attacker's operation quality.
 */
export function getBrigadeExecutionAttackPowerMult(
    state: GameState,
    brigadeId: FormationId,
    prunedAxisNotOpAttacker?: boolean,
): number {
    const match = findBrigadeCombatOperationAnywhere(state, brigadeId, prunedAxisNotOpAttacker);
    if (!match || match.op.phase !== 'execution') return 1;
    return clampExecutionAttackPowerMult(match.op.execution_attack_power_mult);
}

/** The bounds of an operation's authored execution attack-power modifier (0.5-3, default 1). */
export function clampExecutionAttackPowerMult(mult: number | undefined): number {
    return Math.max(0.5, Math.min(3, mult ?? 1));
}

/** Find a brigade's planning/execution commitment anywhere in corps command. */
export function findBrigadeLiveOperationAnywhere(
    state: GameState,
    brigadeId: string,
): { corps_id: FormationId; cmd: CorpsCommandState; op: CorpsOperation } | null {
    const corpsCommand = state.military?.corps_command;
    if (!corpsCommand) return null;
    const corpsIds = Object.keys(corpsCommand).sort(strictCompare);
    for (const cid of corpsIds) {
        const cmd = corpsCommand[cid];
        if (!cmd) continue;
        for (const op of cmd.active_operations ?? []) {
            if (op?.phase !== 'planning' && op?.phase !== 'execution') continue;
            if (op?.participating_brigades?.includes(brigadeId)) {
                return { corps_id: cid as FormationId, cmd, op };
            }
        }
    }
    return null;
}

/** Get brigade IDs not committed to any active operation */
export function getAvailableBrigades(cmd: CorpsCommandState, allCorpsBrigadeIds: string[]): string[] {
    const busy = new Set<string>();
    for (const op of cmd.active_operations) {
        for (const bid of op.participating_brigades) busy.add(bid);
    }
    return allCorpsBrigadeIds.filter(bid => !busy.has(bid));
}

/** Whether the corps has ANY active operation (replaces `if (cmd.active_operation)`) */
export function hasActiveOperation(cmd: CorpsCommandState): boolean {
    return cmd.active_operations.length > 0;
}

/**
 * Whether slot 0 is available for a queued pre-planned operation.
 * Queued ops are sequential and always occupy slot 0. Bot AI ops (probe/sector_attack)
 * in slots 1+ do NOT block queued op injection — only an existing pre-planned op does.
 */
export function isSlot0AvailableForQueue(cmd: CorpsCommandState): boolean {
    return !cmd.active_operations.some(op => op.is_pre_planned);
}

/** Get the primary (first/oldest) active operation, or null */
export function getPrimaryOperation(cmd: CorpsCommandState): CorpsOperation | null {
    return cmd.active_operations[0] ?? null;
}

/** Remove a specific operation from the active list by reference or name */
export function removeOperation(cmd: CorpsCommandState, op: CorpsOperation): void {
    const idx = cmd.active_operations.indexOf(op);
    if (idx >= 0) cmd.active_operations.splice(idx, 1);
}

/**
 * R13b operational concentration support count.
 *
 * Counts same-axis op-mates within 2 hops of target with distance weighting:
 *   target OSID + 1-hop neighbour = 1.0 contribution
 *   2-hop neighbour              = 0.5 contribution
 * Floored to int for getConcentrationBonus. Excludes brigades already in
 * `attackerIds` (those add via attackerFormations.length directly).
 *
 * Doctrine: a brigade attacking with axis-mates within striking distance
 * is concentrated even if only one is hitting THIS OSID this turn. 2-hop
 * window captures HV expeditionary phantoms staged 2+ hops from objectives
 * (livno/duvno → drvar) without over-amplifying tight clusters (Sarajevo,
 * Drina) where 5+ stacked brigades cap at 2 instead of 4.
 *
 * Deterministic: axisBrigades iterated via strictCompare-sorted copy.
 */
export function countAxisConcentrationSupport(
    state: GameState,
    axisBrigades: readonly FormationId[],
    attackerIds: ReadonlySet<FormationId>,
    adjacency: Map<string, readonly string[]>,
    targetOsid: string,
    maxHops = 2,
): number {
    const hopByOsid = new Map<string, number>();
    hopByOsid.set(targetOsid, 0);
    let frontier: string[] = [targetOsid];
    for (let h = 1; h <= maxHops; h++) {
        const next: string[] = [];
        for (const o of frontier) {
            const nbrs = adjacency.get(o) ?? [];
            for (const nbr of nbrs) {
                if (!hopByOsid.has(nbr)) {
                    hopByOsid.set(nbr, h);
                    next.push(nbr);
                }
            }
        }
        frontier = next;
    }
    let weighted = 0;
    for (const bid of [...axisBrigades].sort(strictCompare)) {
        if (attackerIds.has(bid)) continue;
        const f = state.military.formations?.[bid];
        if (!f?.location_osid || f.status !== 'active') continue;
        const hop = hopByOsid.get(f.location_osid);
        if (hop === undefined) continue;
        weighted += hop <= 1 ? 1.0 : 0.5;
    }
    return Math.floor(weighted);
}

// ═══════════════════════════════════════════════════════════════════════════
// CorpsOperation factory functions — canonical construction entry points.
// ALL CorpsOperation objects must be built via one of these factories.
// Entry points: buildCorpsOperation (pre-planned), buildCommanderOperation,
// buildProbeOperation (commander-generated).
// ═══════════════════════════════════════════════════════════════════════════

/** Factory for pre-planned, player-queued, and triggered operations. */
export function buildCorpsOperation(
    def: PrePlannedOpDef,
    axes: OperationAxis[],
    participating: FormationId[],
    turn: number,
    isPrePlanned = true,
    sectorId?: string,
): CorpsOperation {
    const allObjectives = axes.flatMap(a => a.objectives);
    return {
        name: def.name,
        type: 'sector_attack',
        phase: 'planning',
        started_turn: turn,
        phase_started_turn: turn,
        participating_brigades: [...new Set(participating)].sort(strictCompare),
        axes,
        objectives: [...new Set(allObjectives)],
        current_objective_index: 0,
        planning_duration: def.planning_duration ?? 1,
        ...(def.preparation_probe_delivery != null
            ? { preparation_probe_delivery: def.preparation_probe_delivery }
            : {}),
        ...(def.minimum_viable_participants != null
            ? { minimum_viable_participants: Math.max(1, Math.trunc(def.minimum_viable_participants)) }
            : {}),
        ...(def.minimum_assembled_participants != null
            ? { minimum_assembled_participants: Math.max(1, Math.trunc(def.minimum_assembled_participants)) }
            : {}),
        ...(def.require_all_axes_ready === true ? { require_all_axes_ready: true } : {}),
        ...(def.execution_attack_power_mult != null
            ? { execution_attack_power_mult: Math.max(0.5, Math.min(3, def.execution_attack_power_mult)) }
            : {}),
        ...(def.coordinated_advance === true ? { coordinated_advance: true } : {}),
        ...(def.sync_operation_name ? { sync_operation_name: def.sync_operation_name } : {}),
        ...(def.army_hq_op_id ? { army_hq_op_id: def.army_hq_op_id } : {}),
        supply_readiness: 1.0,
        momentum: 0,
        failure_count: 0,
        consecutive_failures_on_current: 0,
        staging_osid: def.staging_osid,
        ...(sectorId ? { sector_id: sectorId } : {}),
        ...(isPrePlanned ? { is_pre_planned: true } : {}),
        ...(def.min_attack_outcome ? { min_attack_outcome: def.min_attack_outcome } : {}),
    };
}

/** Main-axis id written only by buildCommanderOperation (bot commander-planned ops). */
function commanderMainAxisId(corpsId: string): string {
    return `cmd_${corpsId}_main`;
}

/**
 * True for an operation built by buildCommanderOperation, i.e. planned by the bot
 * corps commander (not pre-planned, triggered, Army HQ, opportunity-catalog or
 * player-authored). Read by the bot objective lockout (RF-AI2) so authored-op retry
 * behaviour stays unchanged. The axis id is written by no other factory.
 */
export function isCommanderBuiltOperation(op: Pick<CorpsOperation, 'axes'>): boolean {
    return (op.axes ?? []).some(axis => axis.axis_id.startsWith('cmd_') && axis.axis_id.endsWith('_main'));
}

/**
 * Factory for commander-generated sector-attack operations.
 *
 * `sectorId` is the primary sector anchor (`op.sector_id`).
 */
export function buildCommanderOperation(
    corpsId: string,
    turn: number,
    participatingBrigades: string[],
    sectorId: string | undefined,
    objectives: string[],
    initialStrength: number,
    name?: string,
): CorpsOperation {
    return {
        name: name ?? `cmd_${corpsId}_t${turn}`,
        type: 'sector_attack',
        phase: 'planning',
        started_turn: turn,
        phase_started_turn: turn,
        participating_brigades: participatingBrigades,
        ...(sectorId ? { sector_id: sectorId } : {}),
        // Keep flat objectives for backward compat (getAllAxisObjectives falls back to these).
        objectives,
        current_objective_index: 0,
        // Wrap objectives + brigades into a single axis so the multi-axis execution
        // path in sector_offensive picks them up — fixes zero-eligible-attacker (ZEA).
        axes: [{
            axis_id: commanderMainAxisId(corpsId),
            name: 'Main Axis',
            assigned_brigades: participatingBrigades as FormationId[],
            objectives,
            current_objective_index: 0,
            status: 'executing' as const,
            failure_count: 0,
            consecutive_failures_on_current: 0,
            momentum: 0,
            attack_attempt_count: 0,
            objective_capture_count: 0,
            movement_only_execution_turns: 0,
            idle_execution_turn_streak: 0,
        }],
        planning_duration: 1,
        supply_readiness: 1.0,
        momentum: 0,
        failure_count: 0,
        consecutive_failures_on_current: 0,
        attack_attempt_count: 0,
        objective_capture_count: 0,
        movement_only_execution_turns: 0,
        idle_execution_turn_streak: 0,
        // Commander-generated ops: attack at rough parity (≥0.7 ratio).
        // Default costly_victory (≥1.0) causes drought when defenders are entrenched.
        // Pre-planned ops use 'repulsed' (≥0.5); 'stalemate' is appropriate for AI ops.
        min_attack_outcome: 'stalemate',
        // Set at emit time so power-attrition abort gate fires correctly for
        // commander-generated ops (operation_aar.ts skips the write when already set).
        initial_strength: initialStrength,
    };
}

/**
 * Derive the primary sector anchor for a set of corps brigades.
 * Uses the sector with the strongest participant overlap; prefers assigned over reserve
 * membership and then narrower deterministic tiebreakers.
 */
export function derivePrimarySectorForBrigades(
    sectors: ReadonlyArray<CorpsFrontSector> | null | undefined,
    corpsId: string,
    brigadeIds: ReadonlyArray<string>,
    formations?: Readonly<Record<string, FormationState | undefined>> | null,
): string | undefined {
    if (!sectors || brigadeIds.length === 0) return undefined;
    const brigadeIdSet = new Set(brigadeIds);

    const candidates = sectors
        .filter((sector) => sector.corps_id === corpsId)
        .map((sector) => {
            const physicalMatches = brigadeIds.reduce((count, brigadeId) => {
                const locationOsid = formations?.[brigadeId]?.location_osid;
                if (!locationOsid) return count;
                const onTerritory = (sector.territory_osids ?? []).includes(locationOsid);
                const onFront = (sector.sub_segments ?? []).some((subSegment) => (subSegment.friendly_osids ?? []).includes(locationOsid));
                return count + (onTerritory || onFront ? 1 : 0);
            }, 0);
            const assignedMatches = sector.assigned_brigade_ids.filter((bid) => brigadeIdSet.has(bid)).length;
            const reserveMatches = (sector.reserve_brigade_ids ?? []).filter((bid) => brigadeIdSet.has(bid)).length;
            return {
                sectorId: sector.sector_id,
                physicalMatches,
                assignedMatches,
                reserveMatches,
                totalMatches: physicalMatches + assignedMatches + reserveMatches,
                lengthEdges: sector.length_edges,
            };
        })
        .filter((candidate) => candidate.totalMatches > 0)
        .sort((a, b) =>
            b.physicalMatches - a.physicalMatches
            || b.totalMatches - a.totalMatches
            || b.assignedMatches - a.assignedMatches
            || a.lengthEdges - b.lengthEdges
            || strictCompare(a.sectorId, b.sectorId)
        );

    return candidates[0]?.sectorId;
}

/** Factory for commander-generated probe operations (single surplus brigade). */
export function buildProbeOperation(
    corpsId: string,
    turn: number,
    brigadeId: string,
    sectorId?: string,
    objectives?: string[],
): CorpsOperation {
    return {
        name: `probe_${corpsId}_t${turn}`,
        type: 'probe',
        // A reconnaissance-in-force does not set out to hold ground — it makes contact, learns,
        // and disengages. This is the DECLARATION that the resolver reads instead of testing the
        // type string; see `occupies_on_victory` in game_state.ts. Settable elsewhere by design:
        // a probe that converts to exploitation may set it true, and a sector_attack run as a
        // spoiling attack or demonstration may set it false. Nothing does either today.
        occupies_on_victory: false,
        phase: 'planning',
        started_turn: turn,
        phase_started_turn: turn,
        participating_brigades: [brigadeId],
        ...(sectorId ? { sector_id: sectorId } : {}),
        planning_duration: 1,
        supply_readiness: 1.0,
        momentum: 0,
        failure_count: 0,
        consecutive_failures_on_current: 0,
        attack_attempt_count: 0,
        objective_capture_count: 0,
        movement_only_execution_turns: 0,
        idle_execution_turn_streak: 0,
        // Probes are recon-by-force, not full offensive commitments.
        // Give them an explicit threshold so execution does not silently fall
        // back to the harsher costly_victory default intended for generic ops.
        min_attack_outcome: 'repulsed',
        // If objectives provided, create axis so multi-axis execution path fires (ZEA fix).
        ...(objectives && objectives.length > 0 ? {
            objectives,
            axes: [{
                axis_id: `probe_${corpsId}_t${turn}`,
                name: 'Probe',
                assigned_brigades: [brigadeId] as FormationId[],
                objectives,
                current_objective_index: 0,
                status: 'executing' as const,
                failure_count: 0,
                consecutive_failures_on_current: 0,
                momentum: 0,
                attack_attempt_count: 0,
                objective_capture_count: 0,
                movement_only_execution_turns: 0,
                idle_execution_turn_streak: 0,
            }],
        } : {}),
    };
}
