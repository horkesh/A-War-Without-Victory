import type { CorpsOperation, FormationId, GameState } from '../../state/game_state.js';
import { strictCompare } from '../../state/validateGameState.js';
import { VLASIC_RIDGE_95_OPPORTUNITY } from './operation_opportunity_catalog_central_bosnia.js';
import { getBrigadeAxis } from './operation_approach_osids.js';
import { isVlasicCohaPreparationEnabled } from './vlasic_coha_preparation.js';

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

export function isVlasicCohaWindow(turn: number): boolean {
    return turn >= VLASIC_COHA_FIRST_TURN && turn <= VLASIC_COHA_LAST_TURN;
}

function operationObjectives(op: CorpsOperation): readonly string[] {
    if (op.axes && op.axes.length > 0) {
        return op.axes.flatMap((axis) => axis.objectives ?? []);
    }
    return op.objectives ?? [];
}

function isAuthoredVlasicOperation(state: GameState, corpsId: string, op: CorpsOperation): boolean {
    if (corpsId !== VLASIC_CORPS_ID
        || op.name !== VLASIC_OPERATION_NAME
        || op.type !== 'sector_attack'
        || op.staging_osid !== vlasicStagingOsid()
        || state.military.formations?.[corpsId]?.faction !== 'RBiH') {
        return false;
    }
    const objectives = operationObjectives(op);
    if (objectives.length === 0 || !objectives.every((objective) => VLASIC_OBJECTIVES.has(objective))) return false;
    if (!op.participating_brigades?.some((id) => VLASIC_AUTHORED_BRIGADES.has(id))) return false;
    return op.participating_brigades.every((id) => VLASIC_AUTHORED_BRIGADES.has(id));
}

export function isVlasicCohaExceptionOperation(
    state: GameState,
    corpsId: string,
    op: CorpsOperation,
    turn = state.meta?.turn ?? 0,
): boolean {
    return state.military.event_flags?.coha_active === true
        && isVlasicCohaWindow(turn)
        && isAuthoredVlasicOperation(state, corpsId, op);
}

/**
 * VLASIC-COHA-PREPARATION (§205.4 flag, default OFF; see vlasic_coha_preparation.ts): a COHA week
 * before the exception week in which the authored Vlasic operation, still in planning, may run its
 * preparation tick and nothing else. Always false when the flag is off.
 */
export function isVlasicCohaPreparationWeek(
    state: GameState,
    corpsId: string,
    op: CorpsOperation,
    turn = state.meta?.turn ?? 0,
): boolean {
    return isVlasicCohaPreparationEnabled()
        && state.military.event_flags?.coha_active === true
        && op.phase === 'planning'
        && turn < VLASIC_COHA_FIRST_TURN
        && isAuthoredVlasicOperation(state, corpsId, op);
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
            if (isVlasicCohaExceptionOperation(state, corpsId, op, turn)
                && op.phase === 'execution'
                && operationContainsTarget(op, brigadeId, targetOsid)) {
                matches.push(op);
            }
        }
    }
    return matches.length === 1;
}
