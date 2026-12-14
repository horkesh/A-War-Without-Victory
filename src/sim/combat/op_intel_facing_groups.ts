/**
 * OP-SECTOR-INTEL-MISMATCH (ruled a defect, §676; o95-levers-1m design checks, 2026-12-13).
 *
 * Defect. Sector intel is kept per pair of task groups (own group, enemy group) that share a front
 * edge. The operation preparation gate (`getOperationIntelConfidence`) read only the records of the
 * ONE own task group `resolveOperationSectorId` picked (`op.sector_id`). A probe credited the pair
 * (op group, the target's enemy group); after a front split those two may share no edge, so the
 * credit landed nowhere, yet the op stored `result_confidence_gain` as if it had.
 *
 * Fix, behind `AWWV_OP_INTEL_FACING_GROUPS` (default ON since §679; built default OFF, §205.4):
 * - (a) gate: read = max(legacy read, facing read). The facing read is the MAX (never a sum) of
 *   the current records over pairs (G, E): G is a task group of the op's HOST corps, E is an enemy
 *   task group holding one of the op's preparation objectives (every holder, sorted), and G and E
 *   share at least one front edge. Records are found by stable key through the read-only
 *   `findCurrentSectorIntelRecord`; the gate never creates a record.
 * - (b) probe credit: the target's enemy group keeps today's one-holder rule. The own side is ONE
 *   group: the op group if it faces the target group; else, among host-corps groups facing it, the
 *   group whose front sub-segment lists the target cell among its enemy cells, then most shared
 *   edges, then lowest stable key, then lowest group id. No facing group: no credit and the op's
 *   stored gain is 0. The counter-probe follows the chosen pair.
 *
 * Env values (read per call; not saved in state):
 * - unset, '', '1', 'both' or any other value => parts (a) and (b) (default ON);
 * - '0', 'false', 'off' or 'no'                 => OFF (pre-fix behaviour, byte-identical);
 * - 'gate'                                      => part (a) only;
 * - 'probe'                                     => part (b) only.
 * Measurement only: `AWWV_OP_INTEL_FACING_GROUPS_TRACE=1` (effective only while the flag is ON)
 * prints one `[OIFG]` line to stdout per gate read and per probe credit. It never touches state.
 */

import type { CorpsFrontSector, CorpsOperation, FormationId, GameState } from '../../state/game_state.js';
import { strictCompare } from '../../state/validateGameState.js';
import { getPreparationObjectiveView } from './sector_offensive_axis_helpers.js';
import { countSharedFrontEdges, findCurrentSectorIntelRecord, stableSectorKey } from './sector_intel.js';

export type OpIntelFacingGroupsMode = 'off' | 'both' | 'gate' | 'probe';

let _override: OpIntelFacingGroupsMode | null = null;

export function getOpIntelFacingGroupsMode(): OpIntelFacingGroupsMode {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_OP_INTEL_FACING_GROUPS;
    if (raw === undefined) return 'both';
    const v = raw.trim().toLowerCase();
    if (v === '0' || v === 'false' || v === 'off' || v === 'no') return 'off';
    if (v === 'gate') return 'gate';
    if (v === 'probe') return 'probe';
    return 'both';
}

/** Test-only: force a mode; `null` falls back to the env. */
export function setOpIntelFacingGroupsOverride(mode: OpIntelFacingGroupsMode | null): void {
    _override = mode;
}

/** Part (a): the preparation gate reads the facing groups. */
export function isOpIntelFacingGateEnabled(): boolean {
    const mode = getOpIntelFacingGroupsMode();
    return mode === 'both' || mode === 'gate';
}

/** Part (b): the probe credit goes to one facing group. */
export function isOpIntelFacingProbeEnabled(): boolean {
    const mode = getOpIntelFacingGroupsMode();
    return mode === 'both' || mode === 'probe';
}

/** Trace lines print only while the flag is ON and the trace env is exactly '1'. */
export function isOpIntelFacingGroupsTraceEnabled(): boolean {
    return getOpIntelFacingGroupsMode() !== 'off'
        && typeof process !== 'undefined'
        && process.env.AWWV_OP_INTEL_FACING_GROUPS_TRACE === '1';
}

// ═══════════════════════════════════════════════════════════════════════════
// Pure helpers (no state writes)
// ═══════════════════════════════════════════════════════════════════════════

function holdsCell(sector: CorpsFrontSector, osid: string): boolean {
    return (sector.territory_osids?.includes(osid) ?? false)
        || sector.sub_segments.some(sub => sub.friendly_osids.includes(osid));
}

/** Host-corps task groups with a front, sorted by id. */
function hostGroupIds(state: GameState, hostCorpsId: FormationId): string[] {
    const sectors = state.military.corps_front_sectors ?? {};
    return Object.keys(sectors).sort(strictCompare).filter(id => {
        const s = sectors[id]!;
        return s.corps_id === hostCorpsId && !!s.faction && s.edge_ids.length > 0;
    });
}

/**
 * Every task group (sorted ids) that holds at least one objective cell for the cell's controller.
 * A filter, never an insertion-order first match. The faction test against the own group is
 * applied per pair by the caller (a cell held by the op's own faction names no enemy group).
 */
function objectiveHolderGroupIds(state: GameState, objectives: readonly string[]): string[] {
    const sectors = state.military.corps_front_sectors ?? {};
    const controllers = state.political?.political_controllers ?? {};
    return Object.keys(sectors).sort(strictCompare).filter(id => {
        const s = sectors[id]!;
        if (!s.faction || s.edge_ids.length === 0) return false;
        return objectives.some(o => controllers[o] === s.faction && holdsCell(s, o));
    });
}

function preparationObjectives(op: CorpsOperation): string[] {
    const fullObjectives = (op.objectives?.length ?? 0) > 0
        ? op.objectives!
        : (op.axes ?? []).flatMap(axis => axis.objectives);
    return [...new Set(getPreparationObjectiveView(op, fullObjectives))].sort(strictCompare);
}

export interface FacingGroupsPairRead {
    own_stable_key: string;
    enemy_stable_key: string;
    /** null: the pair faces but holds no record (the gate never creates one). */
    confidence: number | null;
}

export interface FacingGroupsIntelRead {
    value: number;
    pairs: FacingGroupsPairRead[];
}

/**
 * Part (a) facing read: MAX confidence over current records of facing pairs (host group G,
 * objective-holding enemy group E). Read-only: never creates a record, never initialises state.
 */
export function readFacingGroupsIntel(
    state: GameState,
    op: CorpsOperation,
    hostCorpsId: FormationId | null,
): FacingGroupsIntelRead {
    const sectors = state.military.corps_front_sectors;
    if (!sectors || !hostCorpsId) return { value: 0, pairs: [] };
    const objectives = preparationObjectives(op);
    if (objectives.length === 0) return { value: 0, pairs: [] };
    const enemyIds = objectiveHolderGroupIds(state, objectives);
    if (enemyIds.length === 0) return { value: 0, pairs: [] };

    let value = 0;
    const pairs: FacingGroupsPairRead[] = [];
    for (const ownId of hostGroupIds(state, hostCorpsId)) {
        const own = sectors[ownId]!;
        for (const enemyId of enemyIds) {
            const enemy = sectors[enemyId]!;
            if (enemy.faction === own.faction) continue;
            if (countSharedFrontEdges(own, enemy) === 0) continue;
            const rec = findCurrentSectorIntelRecord(state, ownId, enemyId);
            pairs.push({
                own_stable_key: stableSectorKey(own),
                enemy_stable_key: stableSectorKey(enemy),
                confidence: rec ? rec.confidence : null,
            });
            if (rec) value = Math.max(value, rec.confidence);
        }
    }
    return { value, pairs };
}

export interface ProbeCreditChoice {
    ownSectorId: string | null;
    enemySectorId: string | null;
    enemy_stable_key: string | null;
    op_group_faces: boolean;
    chosen_stable_key: string | null;
    candidate_count: number;
}

/**
 * Part (b): choose the ONE own group credited by a probe on `targetOsid`.
 * Enemy side: today's rule (target controller differs from the own faction; exactly one group of
 * the controller's faction holds the cell). Own side: (1) the op group if it faces the target
 * group; else among host-corps groups facing it (2) a group whose front sub-segment lists the
 * target cell among its enemy cells, (3) most shared edges, (4) lowest stable key, (5) lowest id.
 * Read-only.
 */
export function chooseProbeCreditGroup(
    state: GameState,
    op: CorpsOperation,
    hostCorpsId: FormationId | null,
): ProbeCreditChoice {
    const none: ProbeCreditChoice = {
        ownSectorId: null, enemySectorId: null, enemy_stable_key: null,
        op_group_faces: false, chosen_stable_key: null, candidate_count: 0,
    };
    const targetOsid = op.active_probe?.target_osid;
    const sectors = state.military.corps_front_sectors;
    if (!targetOsid || !sectors) return none;
    const controller = state.political?.political_controllers?.[targetOsid];
    if (!controller) return none;

    const holders = Object.keys(sectors).sort(strictCompare).filter(sectorId => {
        const sector = sectors[sectorId]!;
        return sector.faction === controller && holdsCell(sector, targetOsid);
    });
    if (holders.length !== 1) return none;
    const enemyId = holders[0]!;
    const enemy = sectors[enemyId]!;
    const enemyKey = stableSectorKey(enemy);

    const faces = (id: string): boolean => {
        const s = sectors[id];
        return !!s?.faction && s.faction !== controller && countSharedFrontEdges(s, enemy) > 0;
    };

    const candidates = hostCorpsId ? hostGroupIds(state, hostCorpsId).filter(faces) : [];
    const opGroupId = op.sector_id;
    const opGroupFaces = !!opGroupId && faces(opGroupId);
    const candidateCount = candidates.length + (opGroupFaces && !candidates.includes(opGroupId!) ? 1 : 0);

    let chosen: string | null = null;
    if (opGroupFaces) {
        chosen = opGroupId!;
    } else if (candidates.length > 0) {
        const ranked = candidates.map(id => {
            const s = sectors[id]!;
            return {
                id,
                opposite: s.sub_segments.some(sub => sub.enemy_osids.includes(targetOsid)),
                shared: countSharedFrontEdges(s, enemy),
                key: stableSectorKey(s),
            };
        });
        ranked.sort((a, b) => {
            if (a.opposite !== b.opposite) return a.opposite ? -1 : 1;
            if (a.shared !== b.shared) return b.shared - a.shared;
            const byKey = strictCompare(a.key, b.key);
            if (byKey !== 0) return byKey;
            return strictCompare(a.id, b.id);
        });
        chosen = ranked[0]!.id;
    }

    return {
        ownSectorId: chosen,
        enemySectorId: chosen ? enemyId : null,
        enemy_stable_key: enemyKey,
        op_group_faces: opGroupFaces,
        chosen_stable_key: chosen ? stableSectorKey(sectors[chosen]!) : null,
        candidate_count: candidateCount,
    };
}

// ═══════════════════════════════════════════════════════════════════════════
// TRACE (stdout only; never state)
// ═══════════════════════════════════════════════════════════════════════════

function opTraceId(op: CorpsOperation): string {
    return `${op.name.replace(/\s+/g, '_')}@${op.started_turn}`;
}

function fmt(value: number): string {
    return value.toFixed(4);
}

export function traceFacingGate(
    state: GameState,
    op: CorpsOperation,
    hostCorpsId: FormationId | null,
    legacy: number,
    facing: FacingGroupsIntelRead,
    read: number,
): void {
    if (!isOpIntelFacingGroupsTraceEnabled()) return;
    const pairs = facing.pairs
        .map(p => `${p.own_stable_key}~${p.enemy_stable_key}=${p.confidence === null ? 'none' : fmt(p.confidence)}`)
        .sort(strictCompare)
        .join(';');
    console.log(`[OIFG] t=${state.meta?.turn ?? 0} gate op=${opTraceId(op)} corps=${hostCorpsId ?? 'none'} `
        + `legacy=${fmt(legacy)} facing=${fmt(facing.value)} read=${fmt(read)} pairs=${pairs}`);
}

export function traceProbeCredit(
    state: GameState,
    op: CorpsOperation,
    choice: ProbeCreditChoice,
    gain: number,
    landed: boolean,
): void {
    if (!isOpIntelFacingGroupsTraceEnabled()) return;
    console.log(`[OIFG] t=${state.meta?.turn ?? 0} probe op=${opTraceId(op)} `
        + `target=${op.active_probe?.target_osid ?? 'none'} enemy=${choice.enemy_stable_key ?? 'none'} `
        + `op_group_faces=${choice.op_group_faces ? 1 : 0} chosen=${choice.chosen_stable_key ?? 'none'} `
        + `candidates=${choice.candidate_count} gain=${fmt(gain)} landed=${landed ? 1 : 0}`);
}
