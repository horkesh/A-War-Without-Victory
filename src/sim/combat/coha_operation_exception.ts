import type { CorpsOperation, FormationId, GameState } from '../../state/game_state.js';
import { strictCompare } from '../../state/validateGameState.js';
import { VLASIC_RIDGE_95_OPPORTUNITY } from './operation_opportunity_catalog_central_bosnia.js';
import { getBrigadeAxis } from './operation_approach_osids.js';
import { isCohaExceptionPreparationEnabled } from './coha_exception_preparation.js';

/**
 * The only operation admitted through the March 1995 COHA exception.
 * This is deliberately an authored identity check, not a faction/target gate.
 */
const VLASIC_OPERATION_NAME = 'Operation Vlasic Ridge';
const VLASIC_CORPS_ID = 'arbih_7th_corps';
// Read at call time, not at module load: the catalog sits on an import cycle (catalog ->
// corps_operation_helpers -> hold_frees_commander -> pre_planned_operations -> army_reserve_system
// -> here), so its exports may not be initialised yet while this module is evaluated.
function vlasicStagingOsid(): string | undefined {
    return VLASIC_RIDGE_95_OPPORTUNITY.staging_osid;
}
const VLASIC_OBJECTIVES = new Set([
    'op:travnik:paklarevo',
    'op:travnik:varosluk',
    'op:travnik:gornje_krcevine',
]);
const VLASIC_AUTHORED_BRIGADES = new Set<FormationId>([
    'arbih_17th_vitezka_mountain' as FormationId,
    'arbih_706th_muslim_mountain' as FormationId,
    'arbih_727th_slavna' as FormationId,
    'arbih_712th_mountain' as FormationId,
    'arbih_737th_muslim_light' as FormationId,
    'arbih_705th_slavna_mountain' as FormationId,
    // MODELED theater allocation only; the closed identity set follows the
    // main-mission roster, not a general COHA relaxation.
    'arbih_7th_vitezka_muslim_liberation' as FormationId,
    'arbih_guards_brigade' as FormationId,
    'arbih_314th_slavna_liberation' as FormationId,
    'arbih_717th_slavna_mountain' as FormationId,
    'arbih_303rd_vitezka_mountain' as FormationId,
]);

/**
 * Receipt 155 only (20-26 Mar 1995), the Domet-1 opening week. A second week (156) was added
 * on 2026-11-06 as an unsourced calibration assumption and removed on 2026-11-07: once headless
 * kept its turn-1 event shifts, both ridge objectives fell by receipt 155 and 156 went unused.
 */
const VLASIC_COHA_FIRST_TURN = 155;
const VLASIC_COHA_LAST_TURN = 155;

/**
 * An authored operation the COHA admits in a dated window. Identity is the whole record: corps,
 * faction, name, type, staging, objective set and the closed brigade roster.
 */
interface CohaOperationException {
    readonly corps_id: string;
    readonly faction: string;
    readonly operation_name: string;
    readonly operation_type: CorpsOperation['type'];
    readonly staging_osid: () => string | undefined;
    readonly objectives: ReadonlySet<string>;
    readonly brigades: ReadonlySet<FormationId>;
    readonly first_turn: number;
    readonly last_turn: number;
}

const COHA_OPERATION_EXCEPTIONS: readonly CohaOperationException[] = [{
    corps_id: VLASIC_CORPS_ID,
    faction: 'RBiH',
    operation_name: VLASIC_OPERATION_NAME,
    operation_type: 'sector_attack',
    staging_osid: vlasicStagingOsid,
    objectives: VLASIC_OBJECTIVES,
    brigades: VLASIC_AUTHORED_BRIGADES,
    first_turn: VLASIC_COHA_FIRST_TURN,
    last_turn: VLASIC_COHA_LAST_TURN,
}];

export function isVlasicCohaWindow(turn: number): boolean {
    return turn >= VLASIC_COHA_FIRST_TURN && turn <= VLASIC_COHA_LAST_TURN;
}

function operationObjectives(op: CorpsOperation): readonly string[] {
    if (op.axes && op.axes.length > 0) {
        return op.axes.flatMap((axis) => axis.objectives ?? []);
    }
    return op.objectives ?? [];
}

function matchesCohaException(
    state: GameState,
    corpsId: string,
    op: CorpsOperation,
    exception: CohaOperationException,
): boolean {
    if (corpsId !== exception.corps_id
        || op.name !== exception.operation_name
        || op.type !== exception.operation_type
        || op.staging_osid !== exception.staging_osid()
        || state.military.formations?.[corpsId]?.faction !== exception.faction) {
        return false;
    }
    const objectives = operationObjectives(op);
    if (objectives.length === 0 || !objectives.every((objective) => exception.objectives.has(objective))) return false;
    if (!op.participating_brigades?.some((id) => exception.brigades.has(id))) return false;
    return op.participating_brigades.every((id) => exception.brigades.has(id));
}

/** The authored COHA exception this operation is, if any (its window is not checked here). */
function findCohaException(
    state: GameState,
    corpsId: string,
    op: CorpsOperation,
): CohaOperationException | undefined {
    return COHA_OPERATION_EXCEPTIONS.find((exception) => matchesCohaException(state, corpsId, op, exception));
}

/** The COHA is active, this operation is an authored exception, and the turn is in its window. */
export function isCohaExceptionOperation(
    state: GameState,
    corpsId: string,
    op: CorpsOperation,
    turn = state.meta?.turn ?? 0,
): boolean {
    if (state.military.event_flags?.coha_active !== true) return false;
    const exception = findCohaException(state, corpsId, op);
    return exception !== undefined && turn >= exception.first_turn && turn <= exception.last_turn;
}

/** Kept for its callers: the only authored exception today is Operation Vlasic Ridge. */
export function isVlasicCohaExceptionOperation(
    state: GameState,
    corpsId: string,
    op: CorpsOperation,
    turn = state.meta?.turn ?? 0,
): boolean {
    return isCohaExceptionOperation(state, corpsId, op, turn);
}

/**
 * COHA-EXCEPTION-PREPARATION (§205.4 flag, default ON since §629; see coha_exception_preparation.ts): a COHA
 * week before an authored exception's window in which that operation, still in planning, may run
 * its preparation tick and nothing else (no combat, no launch). Keyed on the exception data, not on
 * any one operation. Always false when the flag is off.
 */
export function isCohaExceptionPreparationWeek(
    state: GameState,
    corpsId: string,
    op: CorpsOperation,
    turn = state.meta?.turn ?? 0,
): boolean {
    if (!isCohaExceptionPreparationEnabled()) return false;
    if (state.military.event_flags?.coha_active !== true || op.phase !== 'planning') return false;
    const exception = findCohaException(state, corpsId, op);
    return exception !== undefined && turn < exception.first_turn;
}

function operationContainsTarget(op: CorpsOperation, brigadeId: FormationId, targetOsid: string): boolean {
    if (!op.participating_brigades.includes(brigadeId)) return false;
    const axis = getBrigadeAxis(op, brigadeId);
    if (axis) {
        if (axis.status !== 'executing') return false;
        const currentObjective = axis.objectives[axis.current_objective_index ?? 0];
        return currentObjective === targetOsid;
    }
    if (op.axes && op.axes.length > 0) return false;
    return (op.objectives ?? [])[op.current_objective_index ?? 0] === targetOsid;
}

/** Return true only when one unambiguous authored operation owns this order. */
export function isVlasicCohaExceptionAttackOrder(
    state: GameState,
    brigadeId: FormationId,
    targetOsid: string,
    turn = state.meta?.turn ?? 0,
): boolean {
    const matches: CorpsOperation[] = [];
    for (const corpsId of Object.keys(state.military.corps_command ?? {}).sort(strictCompare)) {
        for (const op of state.military.corps_command?.[corpsId]?.active_operations ?? []) {
            if (isCohaExceptionOperation(state, corpsId, op, turn)
                && op.phase === 'execution'
                && operationContainsTarget(op, brigadeId, targetOsid)) {
                matches.push(op);
            }
        }
    }
    return matches.length === 1;
}
