/**
 * O2 `AWWV_ALLIANCE_ONSET_INCIDENTS` (audit 14, §564; design: coordination
 * `evidence/engine_audit_12/onset_design.md` §1, §7). Default OFF.
 *
 * The sourced RBiH-HRHB onset incidents (I1-I10, Jun 1992 - Jan 1993) ship as
 * catalog rows marked `engine_flag: "AWWV_ALLIANCE_ONSET_INCIDENTS"`. The loader
 * resolves the marker before any validation:
 *  - flag OFF: every marked row is dropped, so the catalog the engine sees is
 *    the pre-O2 catalog (OFF = tip, byte for byte);
 *  - flag ON: a marked row with `replaces_event_id` takes the replaced row's id
 *    and its place in the catalog (the replaced row is dropped); a marked row
 *    without it is kept where it stands.
 * The marker is resolved by `resolveEngineFlagRows`; an unknown flag name fails
 * the load. Needs O1 (`AWWV_ALLIANCE_PREWAR_TENSION`): the rows spend the store.
 */
import type { EventDefinition } from '../events/event_types.js';

export const ALLIANCE_ONSET_INCIDENTS_FLAG = 'AWWV_ALLIANCE_ONSET_INCIDENTS';

let _override: boolean | null = null;

export function isAllianceOnsetIncidentsEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_ALLIANCE_ONSET_INCIDENTS;
    if (raw === undefined) return false;
    const v = raw.trim().toLowerCase();
    return v === '1' || v === 'true' || v === 'on' || v === 'yes';
}

/** Test hook: force the flag (null = read the environment). */
export function setAllianceOnsetIncidentsOverride(value: boolean | null): void {
    _override = value;
}

const ENGINE_FLAG_READERS: Record<string, () => boolean> = {
    [ALLIANCE_ONSET_INCIDENTS_FLAG]: isAllianceOnsetIncidentsEnabled,
};

/**
 * Resolve `engine_flag` / `replaces_event_id` rows. Pure apart from the flag
 * reads; keeps the input order. With no marked rows it returns the same
 * elements in the same order.
 */
export function resolveEngineFlagRows(events: readonly EventDefinition[]): EventDefinition[] {
    const replacements = new Map<string, EventDefinition>();
    const kept: EventDefinition[] = [];
    for (const ev of events) {
        if (ev.engine_flag === undefined) {
            if (ev.replaces_event_id !== undefined) {
                throw new Error(`Event ${ev.id}: replaces_event_id needs engine_flag`);
            }
            kept.push(ev);
            continue;
        }
        const reader = ENGINE_FLAG_READERS[ev.engine_flag];
        if (!reader) throw new Error(`Event ${ev.id}: unknown engine_flag ${ev.engine_flag}`);
        if (!reader()) continue;
        if (ev.replaces_event_id !== undefined) {
            if (replacements.has(ev.replaces_event_id)) {
                throw new Error(`Event ${ev.id}: second replacement for ${ev.replaces_event_id}`);
            }
            replacements.set(ev.replaces_event_id, ev);
            continue;
        }
        kept.push(ev);
    }
    if (replacements.size === 0) return kept;
    const found = new Set<string>();
    const out = kept.map((ev) => {
        const variant = replacements.get(ev.id);
        if (!variant) return ev;
        found.add(ev.id);
        return { ...variant, id: ev.id };
    });
    for (const id of replacements.keys()) {
        if (!found.has(id)) throw new Error(`replaces_event_id ${id}: no such event`);
    }
    return out;
}
