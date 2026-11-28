import type { CorpsFrontSector, FormationId, FormationState, GameState } from '../../state/game_state.js';
import { strictCompare } from '../../state/validateGameState.js';
import { getQueuedPrePlannedBrigadeIds } from './pre_planned_operations.js';

/**
 * ADR-0007 live Phase B. Each threatened-sector distribution pass commits at
 * most one eligible reserve/rear formation. Participants of an executing
 * operation, or of a recovering one that executed, disrupted or in-transit
 * formations, and formations with an existing movement order are excluded (a
 * participant of an operation still in planning, or of one that went from
 * planning straight to recovery, is not; defence fix D1 and RECOVERY-ROSTER).
 * This flag does not widen reactive-defense membership.
 */
export const ENABLE_STANDING_OG_RESERVE_COMMIT = true;

export function getStandingOgDefenseBrigadeIds(
    sector: Pick<CorpsFrontSector, 'assigned_brigade_ids'>,
): FormationId[] {
    return [...sector.assigned_brigade_ids];
}

export function getStandingOgEngagedDefenseBrigadeIds(
    defenderFormation: Pick<FormationState, 'id'> | null,
): FormationId[] {
    if (!defenderFormation) return [];
    return [defenderFormation.id];
}

export function isStandingOgDefenseBrigadeAvailable(
    state: Pick<GameState, 'military'>,
    brigadeId: FormationId,
    options: { planningParticipantsDefend?: boolean } = {},
): boolean {
    const planningParticipantsDefend = options.planningParticipantsDefend ?? true;
    const formation = state.military.formations?.[brigadeId];
    if (!formation || formation.status !== 'active') return false;
    if ((formation.disrupted_turns ?? 0) > 0) return false;
    if (state.military.brigade_movement_state?.[brigadeId]?.status === 'in_transit') return false;
    if (state.military.brigade_movement_orders?.[brigadeId]) return false;
    if (getQueuedPrePlannedBrigadeIds(state).has(brigadeId)) return false;

    // Defence fix D1 (seats r2, 2026-11-18): earmarked is not absent. A participant of an
    // operation still in PLANNING stays in its sector's defence roster. It has not marched
    // (in-transit and movement-order brigades are already excluded above), so it is still on
    // the line and fights for the cells around it. Before this, naming a brigade in a planned
    // probe removed it from the roster: the 2nd Armored (morale 95) left the Ozren roster
    // while it stood at Boljanić, and a morale-20 brigade became primary and lost
    // Donja Bočinja at pr 1.16. Executing and recovering participants stay excluded.
    // The resolver and the predictor share this roster, so they stay consistent.
    // Scope: the brigade's OWN sector roster only. The empty-sector fallback, which borrows an
    // adjacent brigade into another sector's defence, passes planningParticipantsDefend=false
    // and keeps excluding every operation participant.
    // RECOVERY-ROSTER (ruling §88, Fable 14 appendix C): the same holds for a RECOVERING
    // operation that never executed (no `execution_started_turn`: politically blocked, too-strong
    // defender, no launch readiness, invalidated, ceasefire). Its participants never left the
    // line; before this, the 15th Bihać left ripac's roster while Obala 2 recovered from planning.
    // The stamp decides it, not the recovery reason. Same scope: own sector roster only.
    const corpsCommands = state.military.corps_command ?? {};
    for (const corpsId of Object.keys(corpsCommands).sort(strictCompare)) {
        for (const operation of corpsCommands[corpsId]?.active_operations ?? []) {
            if (planningParticipantsDefend && operation.phase === 'planning') continue;
            if (planningParticipantsDefend && operation.phase === 'recovery'
                && operation.execution_started_turn === undefined) continue;
            if (operation.participating_brigades?.includes(brigadeId)) return false;
        }
    }
    return true;
}
