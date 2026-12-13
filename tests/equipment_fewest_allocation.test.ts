import { afterEach, describe, expect, it } from 'vitest';

import {
    isEquipmentFewestAllocationEnabled,
    pickFewestEquipmentRecipient,
    setEquipmentFewestAllocationOverride,
} from '../src/sim/combat/equipment_fewest_allocation.js';
import type { FormationState } from '../src/state/game_state.js';

// EQUIPMENT-FEWEST-ALLOCATION (engine audit 17c, ruling §628 D1; §205.4 flag, default ON since §629).
function brigade(
    id: string,
    faction: string,
    equipmentClass: string,
    artillery: number,
    tanks: number,
    location = `op:tuzla:${id}_osid`,
    extra: Partial<FormationState> = {},
): FormationState {
    return {
        id,
        faction,
        kind: 'brigade',
        status: 'active',
        equipment_class: equipmentClass,
        location_osid: location,
        composition: {
            infantry: 1000,
            tanks,
            artillery,
            aa_systems: 0,
            tank_condition: { operational: 0.8, degraded: 0.1, non_operational: 0.1 },
            artillery_condition: { operational: 0.8, degraded: 0.1, non_operational: 0.1 },
        },
        ...extra,
    } as unknown as FormationState;
}

describe('EQUIPMENT-FEWEST-ALLOCATION', () => {
    afterEach(() => setEquipmentFewestAllocationOverride(null));

    it('is ON by default (§629); 0/false/off/no turn it off', () => {
        setEquipmentFewestAllocationOverride(null);
        const saved = process.env.AWWV_EQUIPMENT_FEWEST_ALLOCATION;
        try {
            delete process.env.AWWV_EQUIPMENT_FEWEST_ALLOCATION;
            expect(isEquipmentFewestAllocationEnabled()).toBe(true);
            for (const v of ['1', 'true', 'ON', ' yes ', '']) {
                process.env.AWWV_EQUIPMENT_FEWEST_ALLOCATION = v;
                expect(isEquipmentFewestAllocationEnabled()).toBe(true);
            }
            for (const v of ['0', 'false', 'OFF', ' no ']) {
                process.env.AWWV_EQUIPMENT_FEWEST_ALLOCATION = v;
                expect(isEquipmentFewestAllocationEnabled()).toBe(false);
            }
        } finally {
            if (saved === undefined) delete process.env.AWWV_EQUIPMENT_FEWEST_ALLOCATION;
            else process.env.AWWV_EQUIPMENT_FEWEST_ALLOCATION = saved;
        }
    });

    it('gives the lot to the motorized/mechanized brigade with the fewest of that type', () => {
        const formations = {
            a_light: brigade('a_light', 'RBiH', 'light_infantry', 0, 0),
            b_moto: brigade('b_moto', 'RBiH', 'motorized', 8, 1),
            c_moto: brigade('c_moto', 'RBiH', 'motorized', 4, 6),
            d_mech: brigade('d_mech', 'RBiH', 'mechanized', 30, 0),
        };
        expect(pickFewestEquipmentRecipient(formations, 'RBiH', 'artillery')).toBe('c_moto');
        expect(pickFewestEquipmentRecipient(formations, 'RBiH', 'tanks')).toBe('d_mech');
    });

    it('breaks ties by strictCompare on id, independent of insertion order', () => {
        const formations = {
            z_moto: brigade('z_moto', 'RBiH', 'motorized', 4, 0),
            m_moto: brigade('m_moto', 'RBiH', 'motorized', 4, 0),
        };
        expect(pickFewestEquipmentRecipient(formations, 'RBiH', 'artillery')).toBe('m_moto');
    });

    it('falls back to the fewest among all faction brigades when none is motorized/mechanized', () => {
        const formations = {
            a: brigade('a', 'HRHB', 'light_infantry', 5, 0),
            b: brigade('b', 'HRHB', 'mountain', 2, 0),
            other: brigade('other', 'RBiH', 'motorized', 0, 0),
        };
        expect(pickFewestEquipmentRecipient(formations, 'HRHB', 'artillery')).toBe('b');
    });

    it('skips inactive formations, other factions and non-brigade kinds', () => {
        const formations = {
            dead: brigade('dead', 'RBiH', 'motorized', 0, 0, undefined, { status: 'inactive' } as any),
            phantom: brigade('phantom', 'RBiH', 'mechanized', 0, 0, undefined, { kind: 'hv_phantom' } as any),
            live: brigade('live', 'RBiH', 'motorized', 9, 0),
        };
        expect(pickFewestEquipmentRecipient(formations, 'RBiH', 'artillery')).toBe('live');
        expect(pickFewestEquipmentRecipient({}, 'RBiH', 'artillery')).toBeUndefined();
    });

    it('does not compound: repeated lots spread across the eligible brigades', () => {
        const formations = {
            a: brigade('a', 'RBiH', 'motorized', 10, 0),
            b: brigade('b', 'RBiH', 'motorized', 0, 0),
            c: brigade('c', 'RBiH', 'motorized', 0, 0),
        };
        for (let i = 0; i < 6; i++) {
            const id = pickFewestEquipmentRecipient(formations, 'RBiH', 'artillery')!;
            formations[id as keyof typeof formations].composition!.artillery += 5;
        }
        const counts = Object.values(formations).map((f) => f.composition!.artillery).sort((x, y) => x - y);
        // b,c,b,c bring all three to 10; the tie then goes to a, then b.
        expect(counts).toEqual([10, 15, 15]);
        expect(formations.a.composition!.artillery).toBe(15);
    });

    it('event grants scope to the target municipality first, then use the same rule', () => {
        const formations = {
            far_moto: brigade('far_moto', 'RBiH', 'motorized', 0, 0, 'op:zenica:far_osid'),
            tz_light: brigade('tz_light', 'RBiH', 'light_infantry', 0, 0, 'op:tuzla:a_osid'),
            tz_moto: brigade('tz_moto', 'RBiH', 'motorized', 8, 8, 'op:tuzla:b_osid'),
        };
        expect(pickFewestEquipmentRecipient(formations, 'RBiH', 'artillery', 'tuzla')).toBe('tz_moto');
        expect(pickFewestEquipmentRecipient(formations, 'RBiH', 'artillery', 'nowhere')).toBe('far_moto');
    });
});
