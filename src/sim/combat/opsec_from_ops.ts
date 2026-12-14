/**
 * OPSEC-STALE-POSITIONAL-IDS (defect fix, built default OFF per §205.4; default ON since §684).
 *
 * Defect. `state.military.opsec_sectors` holds task-group ids `sector:<corps>:<n>`. Those ids are
 * positional: the partition re-mints them twice a turn (partition-corps-front-sectors, then the
 * end-of-turn sector reconciliation). The engine adds an operation's CURRENT group id on each
 * planning tick (sector_offensive.ts, advanceSectorOffensives planning branch, and the
 * confirmLaunchedOperationOrders demotion) and removes only the op's current id (the launch
 * transition and beginRecovery). An op whose id moves leaves the old id behind, and three paths
 * end an op without any clean-up (war_phases.ts apply-op-halts, corps_reorganisation.ts cancel,
 * operation_opportunities.ts probe pre-emption). The leftover ids then land on other groups of the
 * same corps, which get the OPSEC effects with no operation behind them: halved enemy intel
 * build-up (sector_intel.ts), halved positive cohesion drift (cohesion_drift.ts), and in combat
 * defender power x1.08 plus ambush casualties (attack_resolution_osid.ts).
 *
 * Fix (ruled shape: lane integrator, operations seat's option c), behind `AWWV_OPSEC_FROM_OPS`:
 * - engine OPSEC is derived from the operations at each read: the current `sector_id` of every
 *   operation whose engine mark exists today (`isOperationOpsecMarked`) and whose id names a live
 *   task group, UNION the stored list, which while ON holds player marks only;
 * - the engine's own adds and removes on the stored list are skipped (`engineWritesOpsecSectors`);
 *   the player's IPC toggle (electron-main.cjs `stage-opsec-toggle`) is unchanged.
 * OFF: every reader sees the stored list exactly as before and every engine write runs as before.
 * No GameState field is added; the stored list keeps its shape.
 *
 * Default ON since §684 (built default OFF per §205.4). Env values (read per call; not saved in
 * state):
 * - unset, '', '1', 'true', 'on', 'yes' or any other value => ON;
 * - '0', 'false', 'off' or 'no' (case and whitespace ignored) => OFF (pre-fix, byte-identical).
 *
 * Measurement only: `AWWV_OPSEC_FROM_OPS_TRACE=1` prints, in either mode, one `[OPS]` summary line
 * per turn and one `[OPSB]` line per intel pair whose build-up is halved under either mode, both
 * at the intel build-up step (deriveSectorIntel). Stdout only; never touches state.
 */

import type { CorpsOperation, GameState } from '../../state/game_state.js';
import { strictCompare } from '../../state/validateGameState.js';
import { isCohaExceptionPreparationWeek, isVlasicCohaExceptionOperation } from './coha_operation_exception.js';
import { holdSkipsEngineOpsec } from './hold_opsec.js';

let _override: boolean | null = null;

const OFF_VALUES = new Set(['0', 'false', 'off', 'no']);

/** Parse an env value (default ON): only '0' / 'false' / 'off' / 'no' (case and whitespace ignored) are OFF. */
export function parseOpsecFromOpsEnv(raw: string | undefined): boolean {
    if (raw === undefined) return true;
    return !OFF_VALUES.has(raw.trim().toLowerCase());
}

export function isOpsecFromOpsEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_OPSEC_FROM_OPS;
    return parseOpsecFromOpsEnv(raw);
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setOpsecFromOpsOverride(value: boolean | null): void {
    _override = value;
}

/** Trace lines print in either mode when the trace env is exactly '1'. */
export function isOpsecFromOpsTraceEnabled(): boolean {
    return typeof process !== 'undefined' && process.env.AWWV_OPSEC_FROM_OPS_TRACE === '1';
}

/**
 * Whether the engine still adds and removes ids on `military.opsec_sectors`. OFF: yes (pre-fix).
 * ON: no, the stored list is player-controlled and engine OPSEC is derived from the operations.
 */
export function engineWritesOpsecSectors(): boolean {
    return !isOpsecFromOpsEnabled();
}

/**
 * Whether an operation carries the engine's OPSEC mark at this moment of `turn`, on its current
 * `sector_id`. Matches the engine's own marking exactly, so the fix changes WHICH group is marked
 * (the op's current one, never a leftover) and not WHEN:
 * - op set: the engine pushes for sector_attack, feint and probe in phase 'planning' with a truthy
 *   `sector_id` that names a live group (sector_offensive.ts advanceSectorOffensives planning
 *   branch, after the orphaned-sector check), and removes on every exit from planning (launch,
 *   beginRecovery). The demotion back to planning (confirmLaunchedOperationOrders) re-adds.
 * - holds: with `AWWV_HOLD_NO_OPSEC` ON (hold_opsec.ts) a catalog hold is never marked, as both
 *   legacy pushes skip it. OFF: no change.
 * - first marked: at the op's first advance-sector-offensives tick. Every runtime creation path
 *   (queued, authored, op directive, Army HQ, triggered, opportunities, commander loop, linked
 *   preparation probes) runs after that step, or inside it on a copy of the op list, and stamps
 *   `started_turn` with the current turn; load-time injection stamps the turn before the first
 *   pipeline turn (runTurn increments meta.turn first). So an op created this turn has no mark yet:
 *   `started_turn < turn` is required. (The player-only `inject-player-pre-planned-operations`
 *   step runs before the advance step; it is inert in headless runs and stamps the authorization
 *   turn when one exists.)
 * - COHA weeks: the advance loop skips an op while `coha_active` holds, unless it is the authored
 *   exception in its window or in a preparation week (same predicate as sector_offensive.ts). A
 *   skipped op keeps the mark of an earlier tick. Its clock is paused there: phase_started_turn
 *   moves up one per paused week, so `phase_started_turn < turn` holds exactly when the op had a
 *   tick that did not pause its clock since it entered planning, i.e. when it was pushed before.
 */
export function isOperationOpsecMarked(
    state: GameState,
    corpsId: string,
    op: CorpsOperation,
    turn: number,
): boolean {
    if (op.type !== 'sector_attack' && op.type !== 'feint' && op.type !== 'probe') return false;
    if (op.phase !== 'planning') return false;
    // HOLD-OP-PERSISTENT-OPSEC (hold_opsec.ts, AWWV_HOLD_NO_OPSEC, §205.4; default ON since §684): ON, a
    // catalog hold prepares no operation, so it carries no engine mark. OFF: no change.
    if (holdSkipsEngineOpsec(corpsId, op)) return false;
    const sectorId = op.sector_id;
    if (typeof sectorId !== 'string' || sectorId.length === 0) return false;
    if (!state.military.corps_front_sectors?.[sectorId]) return false;
    if (!(op.started_turn < turn)) return false;
    const cohaPaused = state.military.event_flags?.coha_active === true
        && !isVlasicCohaExceptionOperation(state, corpsId, op, turn)
        && !isCohaExceptionPreparationWeek(state, corpsId, op, turn);
    if (cohaPaused && !(op.phase_started_turn < turn)) return false;
    return true;
}

export interface OperationOpsecMark {
    readonly sector_id: string;
    readonly corps_id: string;
    /** `<corps>:<name>:t<started_turn>`, whitespace replaced by '_' (trace only). */
    readonly operation_id: string;
}

/** Every engine OPSEC mark: corps in strictCompare order, operations in array order. */
export function collectOperationOpsecMarks(state: GameState): OperationOpsecMark[] {
    const corpsCommand = state.military.corps_command;
    if (!corpsCommand) return [];
    const turn = state.meta?.turn ?? 0;
    const marks: OperationOpsecMark[] = [];
    for (const corpsId of Object.keys(corpsCommand).sort(strictCompare)) {
        for (const op of corpsCommand[corpsId]?.active_operations ?? []) {
            if (!isOperationOpsecMarked(state, corpsId, op, turn)) continue;
            marks.push({
                sector_id: op.sector_id!,
                corps_id: corpsId,
                operation_id: `${corpsId}:${op.name}:t${op.started_turn}`.replace(/\s+/g, '_'),
            });
        }
    }
    return marks;
}

/** The group ids the operations mark, unique, sorted with strictCompare. */
export function getDerivedOpsecSectorIds(state: GameState): string[] {
    return [...new Set(collectOperationOpsecMarks(state).map((mark) => mark.sector_id))].sort(strictCompare);
}

function hasOperationOpsecMarkOn(state: GameState, sectorId: string): boolean {
    const corpsCommand = state.military.corps_command;
    if (!corpsCommand) return false;
    const turn = state.meta?.turn ?? 0;
    for (const corpsId of Object.keys(corpsCommand)) {
        for (const op of corpsCommand[corpsId]?.active_operations ?? []) {
            if (op.sector_id === sectorId && isOperationOpsecMarked(state, corpsId, op, turn)) return true;
        }
    }
    return false;
}

/**
 * The OPSEC group ids readers act on. OFF: the stored list itself (`opsec_sectors ?? []`, same
 * object and order as the pre-fix readers). ON: operation marks UNION stored (player) marks,
 * unique, sorted with strictCompare.
 */
export function getEffectiveOpsecSectors(state: GameState): readonly string[] {
    if (!isOpsecFromOpsEnabled()) return state.military.opsec_sectors ?? [];
    return [...new Set([...getDerivedOpsecSectorIds(state), ...(state.military.opsec_sectors ?? [])])]
        .sort(strictCompare);
}

/** Whether OPSEC is active on one group. OFF: `(opsec_sectors ?? []).includes(id)`, as before. */
export function isSectorUnderOpsec(state: GameState, sectorId: string): boolean {
    if (!isOpsecFromOpsEnabled()) return (state.military.opsec_sectors ?? []).includes(sectorId);
    if ((state.military.opsec_sectors ?? []).includes(sectorId)) return true;
    return hasOperationOpsecMarkOn(state, sectorId);
}

/**
 * One membership test for a reader that asks many times while the state does not change (the
 * intel build-up pass). OFF: reads the stored list on every call, exactly as the pre-fix reader.
 * ON: the effective set, built once.
 */
export function createOpsecSectorPredicate(state: GameState): (sectorId: string) => boolean {
    if (!isOpsecFromOpsEnabled()) return (sectorId) => (state.military.opsec_sectors ?? []).includes(sectorId);
    const effective = new Set(getEffectiveOpsecSectors(state));
    return (sectorId) => effective.has(sectorId);
}

// ─── Trace (stdout only) ─────────────────────────────────────────────────────

export interface OpsecBuildupTrace {
    readonly turn: number;
    readonly mode: 'ON' | 'OFF';
    /** Groups halved under the current mode. */
    readonly current: ReadonlySet<string>;
    /** Groups halved under the other mode, from the same state. */
    readonly other: ReadonlySet<string>;
    /** Group id -> marking operation ids (joined with ','). */
    readonly opsByGroup: ReadonlyMap<string, string>;
}

/**
 * Trace only: print the `[OPS]` summary for this turn and return the context for `[OPSB]` lines,
 * or null when the trace env is off. Reads state, never writes it.
 *  stored                  unique ids in the stored list
 *  stored_stale            stored ids that name no live group
 *  stored_live_without_op  stored ids that name a live group no marked operation stands behind
 *  derived                 unique group ids the operations mark
 *  effective               ids the readers act on under the current mode
 * In an ON run the stored list holds player marks only, so its other-mode (OFF) column is not the
 * OFF run's list; compare against an OFF run's trace for the pre-fix picture.
 */
export function beginOpsecBuildupTrace(state: GameState, turn: number): OpsecBuildupTrace | null {
    if (!isOpsecFromOpsTraceEnabled()) return null;
    const on = isOpsecFromOpsEnabled();
    const sectors = state.military.corps_front_sectors ?? {};
    const stored = [...new Set(state.military.opsec_sectors ?? [])].sort(strictCompare);
    const marks = collectOperationOpsecMarks(state);
    const derived = new Set(marks.map((mark) => mark.sector_id));
    let storedStale = 0;
    let storedLiveWithoutOp = 0;
    for (const sectorId of stored) {
        if (!sectors[sectorId]) storedStale += 1;
        else if (!derived.has(sectorId)) storedLiveWithoutOp += 1;
    }
    const offSet = new Set(stored);
    const onSet = new Set([...derived, ...stored]);
    const current = on ? onSet : offSet;
    const other = on ? offSet : onSet;
    const opsByGroup = new Map<string, string>();
    for (const mark of marks) {
        const existing = opsByGroup.get(mark.sector_id);
        opsByGroup.set(mark.sector_id, existing ? `${existing},${mark.operation_id}` : mark.operation_id);
    }
    const mode = on ? 'ON' : 'OFF';
    console.log(`[OPS] t=${turn} mode=${mode} stored=${stored.length} stored_stale=${storedStale} `
        + `stored_live_without_op=${storedLiveWithoutOp} derived=${derived.size} effective=${current.size}`);
    return { turn, mode, current, other, opsByGroup };
}

/** Trace only: one `[OPSB]` line when the pair's build-up is halved under either mode. */
export function traceOpsecBuildupPair(
    trace: OpsecBuildupTrace,
    pairKey: string,
    groupId: string,
    confBefore: number,
    confAfter: number,
): void {
    const halved = trace.current.has(groupId);
    if (!halved && !trace.other.has(groupId)) return;
    console.log(`[OPSB] t=${trace.turn} mode=${trace.mode} pair=${pairKey} group=${groupId} `
        + `op=${trace.opsByGroup.get(groupId) ?? 'none'} halved=${halved ? 'yes' : 'no'} `
        + `conf_before=${confBefore.toFixed(4)} conf_after=${confAfter.toFixed(4)}`);
}
