/**
 * EQUIPMENT-FEWEST-ALLOCATION (engine audit 17c, ruling §628 D1; defect fix, §205.4 flag; DEFAULT ON since §629).
 *
 * Defect: faction production lots (faction_progression.ts) and event equipment grants
 * (apply_effects.ts) went to the brigade that already had the most of that type. The rule
 * compounds: once one brigade leads, it receives every later lot. On the measured line the
 * Tuzla barracks grant (t6-7) put arbih_250th ahead of arbih_102nd_motorized, and from t8 it
 * took every RBiH artillery lot: about 90 guns by t96, 162 by t188 (73% of RBiH artillery), and
 * a 3.83 attack ratio at Lopare Selo where two ordinary brigades reach 0.6. The code's own
 * comment states the intent: production goes to mechanized/motorized brigades.
 *
 * ON (stateless: no new state field, no save change): each lot goes to the eligible
 * motorized/mechanized brigade of that faction with the FEWEST of that equipment type; if none
 * is eligible, to the faction brigade with the fewest. Ties: strictCompare on formation id.
 * Event grants keep their target municipality as a first filter (when any faction brigade is
 * located there), then use the same rule; each equipment type in a grant is its own lot.
 * OFF: the pre-fix behaviour.
 *
 * Reads `process.env.AWWV_EQUIPMENT_FEWEST_ALLOCATION` unless a test override is set.
 * DEFAULT ON (§629, joined under §525): unset or any other value => ON; '0' / 'false' / 'off' /
 * 'no' => OFF.
 */

import type { FactionId, FormationState } from '../../state/game_state.js';
import { strictCompare } from '../../state/validateGameState.js';

let _override: boolean | null = null;

export function isEquipmentFewestAllocationEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_EQUIPMENT_FEWEST_ALLOCATION;
    if (raw === undefined) return true;
    const v = raw.trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

export function setEquipmentFewestAllocationOverride(value: boolean | null): void {
    _override = value;
}

export type AllocatedEquipmentType = 'tanks' | 'artillery' | 'aa_systems';

const HEAVY_CLASSES: ReadonlySet<string> = new Set(['mechanized', 'motorized']);

function isFactionRecipient(f: FormationState | undefined, faction: FactionId): f is FormationState {
    return f !== undefined
        && f.status === 'active'
        && f.faction === faction
        && (f.kind === 'brigade' || f.kind === 'og')
        && f.composition !== undefined;
}

function isInMunicipality(f: FormationState, municipality: string): boolean {
    return f.location_osid?.includes(`:${municipality}:`) === true;
}

function fewestOf(
    candidates: readonly FormationState[],
    type: AllocatedEquipmentType,
): FormationState | undefined {
    let best: FormationState | undefined;
    let bestCount = Number.POSITIVE_INFINITY;
    for (const f of candidates) {
        const count = f.composition?.[type] ?? 0;
        if (count < bestCount) {
            bestCount = count;
            best = f;
        }
    }
    return best;
}

/**
 * The recipient of one lot under the fewest rule, or undefined when the faction has no
 * eligible formation. Iteration order is strictCompare on formation id, so the first of equal
 * counts wins the tie.
 */
export function pickFewestEquipmentRecipient(
    formations: Record<string, FormationState>,
    faction: FactionId,
    type: AllocatedEquipmentType,
    targetMunicipality?: string,
): string | undefined {
    const pool: FormationState[] = [];
    for (const id of Object.keys(formations).sort(strictCompare)) {
        const f = formations[id];
        if (isFactionRecipient(f, faction)) pool.push(f);
    }
    let scoped = pool;
    if (targetMunicipality) {
        const local = pool.filter((f) => isInMunicipality(f, targetMunicipality));
        if (local.length > 0) scoped = local;
    }
    const heavy = scoped.filter((f) => HEAVY_CLASSES.has(f.equipment_class ?? ''));
    return (fewestOf(heavy, type) ?? fewestOf(scoped, type))?.id;
}
