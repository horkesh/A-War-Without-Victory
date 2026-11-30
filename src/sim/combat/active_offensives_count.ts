/**
 * FRESH-COUNT (rulings §75; fable_consults/14_forecast_gap.md, appendix A).
 *
 * Fall-1995 mechanic E-A3, the multi-axis simultaneity penalty, reads
 * `state.military.active_offensives_against_corps`: for each defender corps, the number of
 * enemy CorpsOperations in `execution` whose current objective lies in that corps' sector
 * territory (`computeDefenderPowerBreakdown`, combat_math.ts, applies 1.0x / 0.9x / 0.8x / 0.7x).
 * The count is per CORPS (MULTI-AXIS-SCOPE, ruling §119.2; see countActiveOffensivesAgainstCorps).
 *
 * The field is a derived, transient projection (`TRANSIENT_MILITARY_STATE_FIELDS`,
 * serializeGameState.ts): it is never saved. It used to be built once, by the war step
 * `build-active-offensives-cache`, and every earlier reader in the turn read the previous
 * turn's value, or nothing after a save was loaded. So a resumed save made different launch
 * decisions than the uninterrupted run (SAVE-RESUME-TRANSIENT, §74), and an operation that
 * entered execution in `advance-sector-offensives` was not counted by that turn's brigade gate.
 *
 * Now it is derived from state before EVERY war step (`runNamedPhase`, turn_pipeline.ts), and
 * by any between-turn reader that forecasts from a state snapshot
 * (`withFreshActiveOffensivesCount`). Nothing reads it across a turn boundary, so a resumed
 * save computes the same value as the uninterrupted run. Do NOT serialize it.
 *
 * Deterministic: corps ids iterate in strictCompare order; the count is a pure function of state.
 */
import type { FactionId, FormationId, GameState } from '../../state/game_state.js';
import { strictCompare } from '../../state/validateGameState.js';

/**
 * Pure: the multi-axis count for every defender corps facing at least one enemy offensive.
 *
 * MULTI-AXIS-SCOPE (ruling §119.2; §117.7; Fable consult 17 register 1): the count is per
 * defending CORPS, by one faction-blind rule. An enemy operation in `execution` (not a probe,
 * reorganization or strategic_defense) counts once against each corps whose sector territory
 * (`corps_front_sectors[*].territory_osids`) holds one of its CURRENT objectives: each axis's
 * `objectives[current_objective_index]` (a 'complete' axis has none), or the flat
 * `objectives[current_objective_index]` when the operation has no axes. An objective outside
 * every sector counts for no corps; there is no faction-wide fallback. A stalled axis still
 * counts (excluding it is a separate row, §119.2 B). `corps_front_sectors` is persisted, so a
 * resumed save reads the same partition and FRESH-COUNT holds.
 */
export function countActiveOffensivesAgainstCorps(state: GameState): Record<FormationId, number> {
    const corpsCommand = state.military.corps_command;
    const formations = state.military.formations ?? {};
    const cache: Record<FormationId, number> = {};
    if (!corpsCommand) return cache;

    // OSID -> the corps whose sector territory holds it (sorted, distinct).
    const sectors = state.military.corps_front_sectors ?? {};
    const corpsByOsid = new Map<string, FormationId[]>();
    for (const sectorId of Object.keys(sectors).sort(strictCompare)) {
        const sector = sectors[sectorId];
        if (!sector || !sector.corps_id || !Array.isArray(sector.territory_osids)) continue;
        for (const osid of sector.territory_osids) {
            const list = corpsByOsid.get(osid) ?? [];
            if (!list.includes(sector.corps_id)) list.push(sector.corps_id);
            corpsByOsid.set(osid, list);
        }
    }

    // Probes are non-territorial and excluded; feints count (distraction pressure, consistent
    // with the E-A3 model).
    const corpsIds = Object.keys(corpsCommand).sort(strictCompare);
    for (const attackerCorpsId of corpsIds) {
        const attackerCmd = corpsCommand[attackerCorpsId];
        if (!attackerCmd) continue;
        const attackerCorps = formations[attackerCorpsId];
        if (!attackerCorps) continue;
        const attackerFaction: FactionId = attackerCorps.faction;
        for (const op of attackerCmd.active_operations) {
            if (op.phase !== 'execution') continue;
            if (op.type === 'reorganization' || op.type === 'strategic_defense' || op.type === 'probe') continue;
            const current: string[] = [];
            if (op.axes && op.axes.length > 0) {
                for (const axis of op.axes) {
                    if (axis.status === 'complete') continue;
                    const o = axis.objectives?.[axis.current_objective_index ?? 0];
                    if (o) current.push(o);
                }
            } else {
                const o = op.objectives?.[op.current_objective_index ?? 0];
                if (o) current.push(o);
            }
            const pressed = new Set<FormationId>();
            for (const osid of current) {
                for (const corpsId of corpsByOsid.get(osid) ?? []) {
                    const defender = formations[corpsId];
                    if (!defender || defender.faction === attackerFaction) continue;
                    pressed.add(corpsId);
                }
            }
            for (const corpsId of pressed) cache[corpsId] = (cache[corpsId] ?? 0) + 1;
        }
    }
    // Stable key order for any serialized diagnostic.
    const ordered: Record<FormationId, number> = {};
    for (const k of Object.keys(cache).sort(strictCompare)) ordered[k] = cache[k];
    return ordered;
    return cache;
}

/** Writes the fresh count into the transient field. War phase only, as the old step did. */
export function refreshActiveOffensivesAgainstCorps(state: GameState): void {
    if (state.meta?.phase !== 'war' || !state.military) return;
    state.military.active_offensives_against_corps = countActiveOffensivesAgainstCorps(state);
}

/**
 * For a between-turn forecast reader: a shallow copy of `state` whose transient count is fresh.
 * The argument is not mutated.
 */
export function withFreshActiveOffensivesCount(state: GameState): GameState {
    if (state.meta?.phase !== 'war' || !state.military) return state;
    return {
        ...state,
        military: { ...state.military, active_offensives_against_corps: countActiveOffensivesAgainstCorps(state) },
    };
}
