import { afterEach, describe, expect, it } from 'vitest';

import type { GameState } from '../src/state/game_state.js';
import {
    isTriggeredPrestageOver,
    prestageReservedTriggeredElites,
} from '../src/sim/combat/triggered_operations.js';
import {
    isPrestageEndsWithOpEnabled,
    setPrestageEndsWithOpOverride,
} from '../src/sim/combat/prestage_ends_with_op.js';

// PRESTAGE-ENDS-WITH-OP (F5, rulings §528). The Cerska-Kamenica shape: prestage_from 28, Skelani
// Cutoff axis stages two Main Staff brigades at Milići; the op ran t40-60.
const OP = 'Operation Cerska-Kamenica';
type Def = Parameters<typeof prestageReservedTriggeredElites>[1];
const DEF = {
    name: OP,
    faction: 'RS',
    primary_corps: 'vrs_drina',
    prestage_from: 28,
    axes: [{ staging_osid: 'milici', brigades: ['rs_65th', 'rs_1st_guards'] }],
} as unknown as Def;

function makeState(turn: number, opts: { accepted?: number; live?: boolean } = {}): GameState {
    const brigade = (id: string) => ({
        id, faction: 'RS', kind: 'brigade', status: 'active', corps_id: 'vrs_main_staff', location_osid: 'han_pijesak',
    });
    return {
        meta: { turn, phase: 'war', schema_version: 1, scenario_id: 'test' } as any,
        factions: [{ id: 'RBiH' }, { id: 'RS' }, { id: 'HRHB' }] as any,
        military: {
            formations: { rs_1st_guards: brigade('rs_1st_guards'), rs_65th: brigade('rs_65th') },
            brigade_movement_orders: {},
            brigade_movement_state: {},
            triggered_operations_accepted: opts.accepted != null ? { [OP]: opts.accepted } : {},
            corps_command: {
                vrs_drina: { active_operations: opts.live ? [{ name: OP }] : [{ name: 'Some Other Op' }] },
                vrs_main_staff: { active_operations: [] },
            },
        } as any,
        political: {} as any,
    } as GameState;
}

const ordered = (s: GameState) => Object.keys(s.military.brigade_movement_orders ?? {}).sort();

describe('PRESTAGE-ENDS-WITH-OP', () => {
    afterEach(() => setPrestageEndsWithOpOverride(null));

    it('isTriggeredPrestageOver: false before acceptance and while the op is live; true after it ends', () => {
        expect(isTriggeredPrestageOver(makeState(30), OP)).toBe(false);
        expect(isTriggeredPrestageOver(makeState(50, { accepted: 40, live: true }), OP)).toBe(false);
        expect(isTriggeredPrestageOver(makeState(87, { accepted: 40, live: false }), OP)).toBe(true);
    });

    for (const on of [false, true]) {
        const mode = on ? 'ON' : 'OFF';
        it(`${mode}: before prestage_from nothing is written`, () => {
            setPrestageEndsWithOpOverride(on);
            const s = makeState(27);
            prestageReservedTriggeredElites(s, DEF, 27);
            expect(ordered(s)).toEqual([]);
        });

        it(`${mode}: pre-op prestage (t28-39, not accepted) marches both brigades to staging`, () => {
            setPrestageEndsWithOpOverride(on);
            const s = makeState(30);
            prestageReservedTriggeredElites(s, DEF, 30);
            expect(ordered(s)).toEqual(['rs_1st_guards', 'rs_65th']);
            expect(s.military.brigade_movement_orders!['rs_1st_guards']).toEqual({ destination_sids: ['milici'], stance: 'column' });
        });

        it(`${mode}: while the op is live the prestage is unchanged`, () => {
            setPrestageEndsWithOpOverride(on);
            const s = makeState(50, { accepted: 40, live: true });
            prestageReservedTriggeredElites(s, DEF, 50);
            expect(ordered(s)).toEqual(['rs_1st_guards', 'rs_65th']);
        });
    }

    it('OFF: after the op ends the prestage still writes (pre-fix loop)', () => {
        setPrestageEndsWithOpOverride(false);
        const s = makeState(87, { accepted: 40, live: false });
        prestageReservedTriggeredElites(s, DEF, 87);
        expect(ordered(s)).toEqual(['rs_1st_guards', 'rs_65th']);
    });

    it('ON: after the op ends the prestage writes nothing', () => {
        setPrestageEndsWithOpOverride(true);
        const s = makeState(87, { accepted: 40, live: false });
        prestageReservedTriggeredElites(s, DEF, 87);
        expect(ordered(s)).toEqual([]);
    });

    it('AWWV_PRESTAGE_ENDS_WITH_OP (§533 default ON): unset is ON; 0/false/off/no are OFF; anything else is ON', () => {
        const prev = process.env.AWWV_PRESTAGE_ENDS_WITH_OP;
        try {
            delete process.env.AWWV_PRESTAGE_ENDS_WITH_OP;
            expect(isPrestageEndsWithOpEnabled()).toBe(true);
            for (const v of ['1', 'true', 'on', 'yes', '', 'x']) {
                process.env.AWWV_PRESTAGE_ENDS_WITH_OP = v;
                expect(isPrestageEndsWithOpEnabled()).toBe(true);
            }
            for (const v of ['0', 'false', 'off', 'no', ' OFF ']) {
                process.env.AWWV_PRESTAGE_ENDS_WITH_OP = v;
                expect(isPrestageEndsWithOpEnabled()).toBe(false);
            }
        } finally {
            if (prev === undefined) delete process.env.AWWV_PRESTAGE_ENDS_WITH_OP;
            else process.env.AWWV_PRESTAGE_ENDS_WITH_OP = prev;
        }
    });
});
