import { afterEach, describe, expect, it } from 'vitest';
import {
    getFormationEnclaveForMovement,
    isEnclaveMovementDestinationAllowed,
} from '../src/sim/combat/enclave_resilience.js';
import { setFixedHomeEnclaveLockOverride } from '../src/sim/combat/fixed_home_enclave_lock.js';
import type { SectorTopologyWorkingFormation } from '../src/sim/combat/sector_topology_narrow_formation.js';

// FIXED-HOME-ENCLAVE-LOCK (§513): a fixed-home brigade is locked only by its own home's enclave.
const GORAZDE_CELL = 'op:gorazde:bacci';
const GORAZDE_TOWN = 'op:gorazde:gorazde_2';
const VISOKO_HOME = 'op:visoko:bradve_2';
const OUTSIDE = 'op:visoko:visoko_2';

function brigade(tags: string[], home: string): SectorTopologyWorkingFormation {
    return {
        id: 'arbih_test',
        faction: 'RBiH',
        tags,
        home_osid: home,
        location_osid: GORAZDE_CELL,
    } as unknown as SectorTopologyWorkingFormation;
}

const FIXED = ['placement:fixed_home_osid'];

describe('FIXED-HOME-ENCLAVE-LOCK', () => {
    afterEach(() => setFixedHomeEnclaveLockOverride(null));

    it('flag ON: a fixed-home brigade homed in an enclave stays locked there', () => {
        setFixedHomeEnclaveLockOverride(true);
        const f = brigade(FIXED, GORAZDE_TOWN);
        expect(getFormationEnclaveForMovement(f, GORAZDE_CELL)?.id).toBe('gorazde');
        expect(isEnclaveMovementDestinationAllowed(f, GORAZDE_CELL, OUTSIDE)).toBe(false);
        expect(isEnclaveMovementDestinationAllowed(f, GORAZDE_CELL, GORAZDE_TOWN)).toBe(true);
    });

    it('flag ON: a fixed-home brigade homed outside, standing in an enclave, is not locked', () => {
        setFixedHomeEnclaveLockOverride(true);
        const f = brigade(FIXED, VISOKO_HOME);
        expect(getFormationEnclaveForMovement(f, GORAZDE_CELL)).toBeNull();
        expect(isEnclaveMovementDestinationAllowed(f, GORAZDE_CELL, OUTSIDE)).toBe(true);
    });

    it('flag OFF: the same brigade is locked by the cell it stands on (pre-fix)', () => {
        setFixedHomeEnclaveLockOverride(false);
        const f = brigade(FIXED, VISOKO_HOME);
        expect(getFormationEnclaveForMovement(f, GORAZDE_CELL)?.id).toBe('gorazde');
        expect(isEnclaveMovementDestinationAllowed(f, GORAZDE_CELL, OUTSIDE)).toBe(false);
    });

    it('enclave-tagged brigades are unchanged by the flag', () => {
        for (const tags of [['enclave'], ['enclave', ...FIXED]]) {
            const results = [true, false].map((on) => {
                setFixedHomeEnclaveLockOverride(on);
                const f = brigade(tags, VISOKO_HOME);
                return [
                    getFormationEnclaveForMovement(f, GORAZDE_CELL)?.id ?? null,
                    isEnclaveMovementDestinationAllowed(f, GORAZDE_CELL, OUTSIDE),
                ];
            });
            expect(results[0]).toEqual(results[1]);
            expect(results[0]).toEqual(['gorazde', false]);
        }
    });

    it('untagged brigades are never locked, flag ON or OFF', () => {
        for (const on of [true, false]) {
            setFixedHomeEnclaveLockOverride(on);
            const f = brigade([], VISOKO_HOME);
            expect(getFormationEnclaveForMovement(f, GORAZDE_CELL)).toBeNull();
            expect(isEnclaveMovementDestinationAllowed(f, GORAZDE_CELL, OUTSIDE)).toBe(true);
        }
    });

    it('default (env unset) is ON; explicit off values turn it OFF (§517)', async () => {
        setFixedHomeEnclaveLockOverride(null);
        const prev = process.env.AWWV_FIXED_HOME_ENCLAVE_LOCK;
        const { isFixedHomeEnclaveLockEnabled } = await import('../src/sim/combat/fixed_home_enclave_lock.js');
        try {
            delete process.env.AWWV_FIXED_HOME_ENCLAVE_LOCK;
            expect(isFixedHomeEnclaveLockEnabled()).toBe(true);
            for (const off of ['0', 'false', 'off', 'no', ' OFF ']) {
                process.env.AWWV_FIXED_HOME_ENCLAVE_LOCK = off;
                expect(isFixedHomeEnclaveLockEnabled()).toBe(false);
            }
            for (const on of ['1', 'true', 'on', 'yes']) {
                process.env.AWWV_FIXED_HOME_ENCLAVE_LOCK = on;
                expect(isFixedHomeEnclaveLockEnabled()).toBe(true);
            }
        } finally {
            if (prev === undefined) delete process.env.AWWV_FIXED_HOME_ENCLAVE_LOCK;
            else process.env.AWWV_FIXED_HOME_ENCLAVE_LOCK = prev;
        }
    });
});
