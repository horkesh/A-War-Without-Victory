/**
 * LEAD-AXIS-SUPPORT-ON-COSTLY (calib2 oct1995 part 6, §205.4 opt-in flag; ruling §315).
 *
 * On a capture the resolver moves the first attacker (brigade-id order) into the cell, and one supporting
 * brigade on the lead's axis only on a DECISIVE victory of a coordinated operation in execution
 * (attack_resolution_osid.ts flip block). On a costly victory the supporter stays behind and column-marches
 * two turns per hop after its axis (Operation Sana, t179 Račić with TRAILING_AXIS_MOVE_IN on: the 510th
 * reaches Dobro Selo at t185 and the west-Sana chain is lost).
 *
 * With `LEAD_AXIS_SUPPORT_ON_COSTLY` on, a lead axis that carries `support_moves_on_costly` (authored data;
 * the catalog copy is itself gated on the flag) moves its supporter on a costly victory too, under the
 * decisive rule's conditions plus the consult guards (operations-expert, corps-army-commander, §315):
 * - outcome exactly `costly_victory`; the lead's operation in execution with `coordinated_advance`;
 * - the lead's axis is executing, carries the field, and the captured cell is its current objective;
 * - the supporter is the first later attacker on that axis, of the attacking faction;
 * - it is not in transit or under a movement order, its cohesion is at least COUNTER_ATTACK_MIN_COHESION,
 *   and it is not the sole defender of an enemy-adjacent own cell (it then keeps the cell, as before).
 * At most one supporter (lead plus one). Off: returns nothing and no state changes.
 *
 * Pure selection: the resolver relocates the returned formation.
 */
import type { CorpsOperation, FactionId, FormationId, FormationState, GameState } from '../../state/game_state.js';
import type { Osid } from './osid_adjacency.js';
import { COUNTER_ATTACK_MIN_COHESION, LEAD_AXIS_SUPPORT_ON_COSTLY } from './bot_constants.js';
import { getBrigadeAxis } from './bot_brigade_ai_osid.js';
import { isSoleDefenderOfFrontCell } from './sole_defender_gate.js';

export interface LeadAxisSupportArgs {
    state: GameState;
    /** Attackers of this battle, sorted by id (the resolver's order); [0] is the lead. */
    attackerFormations: readonly FormationState[];
    attackerFaction: FactionId | string;
    targetOsid: string;
    outcome: string;
    /** The lead attacker's operation match. */
    op: CorpsOperation | null | undefined;
    /** Formations the resolver has already moved into the cell (the lead). */
    alreadyMoved: ReadonlySet<FormationId>;
    adjacency?: Map<Osid, Osid[]> | null;
    /** Test seam; defaults to the module flag. */
    enabled?: boolean;
}

export function selectCostlyLeadAxisSupporter(args: LeadAxisSupportArgs): FormationState | undefined {
    const enabled = args.enabled ?? LEAD_AXIS_SUPPORT_ON_COSTLY;
    if (!enabled || args.outcome !== 'costly_victory') return undefined;
    const { op, state } = args;
    if (!op || op.phase !== 'execution' || op.coordinated_advance !== true) return undefined;
    const lead = args.attackerFormations[0];
    if (!lead) return undefined;
    const leadAxis = getBrigadeAxis(op, lead.id);
    if (!leadAxis || leadAxis.support_moves_on_costly !== true || leadAxis.status !== 'executing') return undefined;
    if (leadAxis.objectives[leadAxis.current_objective_index] !== args.targetOsid) return undefined;
    const support = args.attackerFormations.slice(1).find((attacker) =>
        getBrigadeAxis(op, attacker.id)?.axis_id === leadAxis.axis_id
    );
    if (!support || args.alreadyMoved.has(support.id)) return undefined;
    if (support.faction !== args.attackerFaction) return undefined;
    const movement = state.military.brigade_movement_state?.[support.id]?.status;
    if (movement !== undefined && movement !== 'deployed') return undefined;
    if (state.military.brigade_movement_orders?.[support.id]) return undefined;
    if ((support.cohesion ?? 0) < COUNTER_ATTACK_MIN_COHESION) return undefined;
    if (isSoleDefenderOfFrontCell(state, support.id, args.alreadyMoved, args.adjacency)) return undefined;
    return support;
}
