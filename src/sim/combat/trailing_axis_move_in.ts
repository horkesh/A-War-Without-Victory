/**
 * TRAILING-AXIS-MOVE-IN (calib2 oct1995 part 6, §205.4 opt-in flag; registered behaviour §300.4).
 *
 * After a capture the resolver moves only the first attacker (brigade-id order) into the cell, plus one
 * decisive coordinated follower on the LEAD's axis (attack_resolution_osid.ts flip block). A brigade of
 * another axis of the same operation that attacked the cell because it was ITS OWN current objective stays
 * in the cell behind; next turn its objective is not adjacent, so it column-marches (order turn + transit
 * turn) before it can attack again: two turns lost per shared capture.
 *
 * With `TRAILING_AXIS_MOVE_IN` on, an axis that carries `move_in_on_shared_capture` (authored data; the
 * catalog copy is itself gated on the flag) advances the same way the lead axis does: its first attacker
 * moves in, plus one follower on a decisive victory when the operation has `coordinated_advance`.
 * Guards: movers are of the attacking faction (an allied follower would be displaced straight back out),
 * and a brigade that is the sole defender of an enemy-adjacent own cell does not move (it keeps the cell
 * and marches as before). Off: nothing here runs and no state changes.
 *
 * Pure selection: returns the formations to relocate; the resolver does the relocation. Deterministic:
 * attackers arrive sorted by id; axis groups are walked in first-attacker order.
 */
import type { CorpsOperation, FactionId, FormationId, FormationState, GameState } from '../../state/game_state.js';
import type { Osid } from './osid_adjacency.js';
import { TRAILING_AXIS_MOVE_IN } from './bot_constants.js';
import { getBrigadeAxis } from './bot_brigade_ai_osid.js';
import { isSoleDefenderOfFrontCell } from './sole_defender_gate.js';

export interface TrailingAxisMoveInArgs {
    state: GameState;
    /** Attackers of this battle, sorted by id (the resolver's order). */
    attackerFormations: readonly FormationState[];
    attackerFaction: FactionId | string;
    targetOsid: string;
    outcome: string;
    /** Each attacker's own operation match (the resolver's attackerOperationMatches). */
    operationMatches: ReadonlyMap<FormationId, { op: CorpsOperation } | null | undefined>;
    /** Formations the resolver has already moved into the cell (the lead and its follower). */
    alreadyMoved: ReadonlySet<FormationId>;
    adjacency?: Map<Osid, Osid[]> | null;
    /** Test seam; defaults to the module flag. */
    enabled?: boolean;
}

export function selectTrailingAxisMovers(args: TrailingAxisMoveInArgs): FormationState[] {
    const enabled = args.enabled ?? TRAILING_AXIS_MOVE_IN;
    if (!enabled) return [];
    const { state, attackerFormations, attackerFaction, targetOsid, outcome, operationMatches, alreadyMoved } = args;

    // The lead's axis is advanced by the resolver's own rule; never a second time here.
    const lead = attackerFormations[0];
    const leadOp = lead ? operationMatches.get(lead.id)?.op : undefined;
    const leadAxisId = lead && leadOp ? getBrigadeAxis(leadOp, lead.id)?.axis_id ?? null : null;

    const groups: Array<{ op: CorpsOperation; axisId: string; members: FormationState[] }> = [];
    for (const attacker of attackerFormations) {
        if (alreadyMoved.has(attacker.id)) continue;
        if (attacker.faction !== attackerFaction) continue;
        const op = operationMatches.get(attacker.id)?.op;
        if (!op || op.phase !== 'execution') continue;
        const axis = getBrigadeAxis(op, attacker.id);
        if (!axis || axis.move_in_on_shared_capture !== true || axis.status !== 'executing') continue;
        if (axis.objectives[axis.current_objective_index] !== targetOsid) continue;
        if (op === leadOp && axis.axis_id === leadAxisId) continue;
        let group = groups.find((g) => g.op === op && g.axisId === axis.axis_id);
        if (!group) {
            group = { op, axisId: axis.axis_id, members: [] };
            groups.push(group);
        }
        group.members.push(attacker);
    }

    const movers: FormationState[] = [];
    const leaving = new Set<FormationId>(alreadyMoved);
    for (const group of groups) {
        const cap = outcome === 'decisive_victory' && group.op.coordinated_advance === true ? 2 : 1;
        let moved = 0;
        for (const member of group.members) {
            if (moved >= cap) break;
            if (isSoleDefenderOfFrontCell(state, member.id, leaving, args.adjacency ?? null)) continue;
            movers.push(member);
            leaving.add(member.id);
            moved += 1;
        }
    }
    return movers;
}
