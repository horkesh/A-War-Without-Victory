import { afterEach, describe, expect, it } from 'vitest';
import { isEnclaveMovementDestinationAllowed } from '../src/sim/combat/enclave_resilience.js';
import {
    isEnclaveEntryLockEnabled,
    setEnclaveEntryLockOverride,
} from '../src/sim/combat/enclave_entry_lock.js';
import { setFixedHomeEnclaveLockOverride } from '../src/sim/combat/fixed_home_enclave_lock.js';
import type { SectorTopologyWorkingFormation } from '../src/sim/combat/sector_topology_narrow_formation.js';

// ENCLAVE-ENTRY-LOCK (§523): no entry from outside into an own-faction srebrenica / zepa / gorazde
// enclave for a brigade with no enclave anchor. Inside brigades move within and leave as before.
const GORAZDE_BACCI = 'op:gorazde:bacci';
const GORAZDE_TOWN = 'op:gorazde:gorazde_2';
const SREBRENICA_CELL = 'op:srebrenica:ljeskovik_2';
const ZEPA_CELL = 'op:rogatica:zepa_2';
const BIHAC_CELL = 'op:bihac:bihac';
const SARAJEVO_CELL = 'op:centar_sarajevo:centar_sarajevo';
const VISOKO_HOME = 'op:visoko:bradve_2';
const VISOKO_ORIGIN = 'op:visoko:buzic_mahala_2';
const OUTSIDE = 'op:visoko:visoko_2';
const FIXED = ['placement:fixed_home_osid'];

function brigade(
    tags: string[],
    home: string,
    location: string,
    faction = 'RBiH',
): SectorTopologyWorkingFormation {
    return {
        id: 'test_brigade',
        faction,
        tags,
        home_osid: home,
        location_osid: location,
    } as unknown as SectorTopologyWorkingFormation;
}

function both<T>(fn: () => T): [T, T] {
    setEnclaveEntryLockOverride(false);
    const off = fn();
    setEnclaveEntryLockOverride(true);
    const on = fn();
    return [off, on];
}

describe('ENCLAVE-ENTRY-LOCK', () => {
    afterEach(() => {
        setEnclaveEntryLockOverride(null);
        setFixedHomeEnclaveLockOverride(null);
    });

    it("the 165th's case (Visoko origin -> gorazde:bacci) is refused ON, allowed OFF", () => {
        const f = brigade(FIXED, VISOKO_HOME, VISOKO_ORIGIN);
        expect(both(() => isEnclaveMovementDestinationAllowed(f, VISOKO_ORIGIN, GORAZDE_BACCI)))
            .toEqual([true, false]);
    });

    it('untagged brigades from outside are refused into all three enclaves ON', () => {
        const f = brigade([], OUTSIDE, OUTSIDE);
        for (const dest of [GORAZDE_TOWN, SREBRENICA_CELL, ZEPA_CELL]) {
            expect(both(() => isEnclaveMovementDestinationAllowed(f, OUTSIDE, dest))).toEqual([true, false]);
        }
    });

    it('a brigade already inside (retreated in) still moves within the enclave and leaves', () => {
        for (const tags of [FIXED, []]) {
            const f = brigade(tags, 'op:vares:budozelje_2', GORAZDE_BACCI);
            expect(both(() => isEnclaveMovementDestinationAllowed(f, GORAZDE_BACCI, GORAZDE_TOWN)))
                .toEqual([true, true]);
            expect(both(() => isEnclaveMovementDestinationAllowed(f, GORAZDE_BACCI, OUTSIDE)))
                .toEqual([true, true]);
        }
    });

    it('inside one sealed enclave does not open another', () => {
        const f = brigade([], OUTSIDE, SREBRENICA_CELL);
        expect(both(() => isEnclaveMovementDestinationAllowed(f, SREBRENICA_CELL, GORAZDE_TOWN)))
            .toEqual([true, false]);
    });

    it('Bihać and Sarajevo are unaffected', () => {
        const f = brigade(FIXED, VISOKO_HOME, VISOKO_ORIGIN);
        for (const dest of [BIHAC_CELL, SARAJEVO_CELL]) {
            expect(both(() => isEnclaveMovementDestinationAllowed(f, VISOKO_ORIGIN, dest))).toEqual([true, true]);
        }
    });

    it('other factions are unaffected (the enclave must be own-faction)', () => {
        const f = brigade([], 'op:rogatica:rogatica', 'op:rogatica:rogatica', 'RS');
        expect(both(() => isEnclaveMovementDestinationAllowed(f, 'op:rogatica:rogatica', GORAZDE_TOWN)))
            .toEqual([true, true]);
    });

    it('enclave-tagged brigades and enclave-anchored brigades are unaffected', () => {
        const tagged = brigade(['enclave'], GORAZDE_TOWN, GORAZDE_BACCI);
        expect(both(() => [
            isEnclaveMovementDestinationAllowed(tagged, GORAZDE_BACCI, GORAZDE_TOWN),
            isEnclaveMovementDestinationAllowed(tagged, GORAZDE_BACCI, OUTSIDE),
        ])).toEqual([[true, false], [true, false]]);
        const taggedNoAnchor = brigade(['enclave'], OUTSIDE, OUTSIDE);
        expect(both(() => isEnclaveMovementDestinationAllowed(taggedNoAnchor, OUTSIDE, OUTSIDE)))
            .toEqual([false, false]);
        const anchoredFixed = brigade(FIXED, GORAZDE_TOWN, GORAZDE_BACCI);
        expect(both(() => isEnclaveMovementDestinationAllowed(anchoredFixed, GORAZDE_BACCI, GORAZDE_TOWN)))
            .toEqual([true, true]);
    });

    it('flag OFF matches the pre-fix no-anchor rule (true unless enclave-tagged)', () => {
        setEnclaveEntryLockOverride(false);
        for (const fixedHomeLock of [true, false]) {
            setFixedHomeEnclaveLockOverride(fixedHomeLock);
            const f = brigade([], OUTSIDE, OUTSIDE);
            for (const dest of [GORAZDE_TOWN, SREBRENICA_CELL, ZEPA_CELL, BIHAC_CELL, SARAJEVO_CELL, OUTSIDE]) {
                expect(isEnclaveMovementDestinationAllowed(f, OUTSIDE, dest)).toBe(true);
            }
        }
    });

    it('default (env unset) is ON (§525); explicit off values turn it OFF; any other value is ON', () => {
        setEnclaveEntryLockOverride(null);
        const prev = process.env.AWWV_ENCLAVE_ENTRY_LOCK;
        try {
            delete process.env.AWWV_ENCLAVE_ENTRY_LOCK;
            expect(isEnclaveEntryLockEnabled()).toBe(true);
            for (const off of ['0', 'false', 'off', 'no', ' OFF ']) {
                process.env.AWWV_ENCLAVE_ENTRY_LOCK = off;
                expect(isEnclaveEntryLockEnabled()).toBe(false);
            }
            for (const on of ['1', 'true', 'on', 'yes', '', 'banana']) {
                process.env.AWWV_ENCLAVE_ENTRY_LOCK = on;
                expect(isEnclaveEntryLockEnabled()).toBe(true);
            }
        } finally {
            if (prev === undefined) delete process.env.AWWV_ENCLAVE_ENTRY_LOCK;
            else process.env.AWWV_ENCLAVE_ENTRY_LOCK = prev;
        }
    });
});
