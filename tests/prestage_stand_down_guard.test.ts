/**
 * PRESTAGE-STAND-DOWN-GUARD (calib2 oct1995, rulings §282.1, §287.1): an outside-queue dated prestage and its
 * held-brigade readers stop at the plan's stand_down_from turn, as the outside-queue injection does.
 *
 * Fixture: Toljenak Raid (Model), arbih_1st_corps, prestage_from 124, stand_down_from 130,
 * roster arbih_131st_light, staging op:vares:ravne. The brigade stands on its staging cell, RBiH
 * holds that cell, no operation is live and the objective is not RBiH's, so only the date decides.
 */

import { describe, expect, it } from 'vitest';

import { getDatedPrestageHeldBrigadeIds } from '../src/sim/combat/pre_planned_operations.js';
import type { CorpsCommandState, FactionId, FormationState, GameState } from '../src/state/game_state.js';

const BRIGADE = 'arbih_131st_light';
const STAGING = 'op:vares:ravne';

function makeState(turn: number): GameState {
    const corps: CorpsCommandState = {
        command_span: 5,
        subordinate_count: 10,
        og_slots: 0,
        active_ogs: [],
        active_operations: [],
        corps_exhaustion: 0,
        stance: 'balanced',
    };
    return {
        meta: {
            turn,
            phase: 'war',
            scenario_start_date: { year: 1992, month: 4, day: 6 },
            seed: 'prestage-stand-down-guard',
        } as unknown as GameState['meta'],
        factions: [
            { id: 'RS' as FactionId },
            { id: 'RBiH' as FactionId },
            { id: 'HRHB' as FactionId },
        ] as GameState['factions'],
        military: {
            formations: {
                [BRIGADE]: {
                    id: BRIGADE,
                    name: BRIGADE,
                    faction: 'RBiH' as FactionId,
                    kind: 'brigade',
                    status: 'active',
                    personnel: 1500,
                    corps_id: 'arbih_1st_corps',
                    location_osid: STAGING,
                } as FormationState,
            },
            corps_command: { arbih_1st_corps: corps },
            brigade_movement_orders: {},
            brigade_movement_state: {},
        } as unknown as GameState['military'],
        // RBiH holds the staging cell, as the prestage requires (PRESTAGE-STAGING-ENEMY-HELD, §684);
        // the objective (op:vares:toljenak) stays unpainted, so it is still not RBiH's.
        political: { political_controllers: { [STAGING]: 'RBiH' as FactionId } } as unknown as GameState['political'],
        operation_history: [],
    } as unknown as GameState;
}

describe('prestage stand-down guard (rulings §282.1)', () => {
    it('holds the roster brigade at staging between prestage_from and stand_down_from', () => {
        expect(getDatedPrestageHeldBrigadeIds(makeState(125)).has(BRIGADE)).toBe(true);
        expect(getDatedPrestageHeldBrigadeIds(makeState(129)).has(BRIGADE)).toBe(true);
    });

    it('holds nothing from stand_down_from on', () => {
        expect(getDatedPrestageHeldBrigadeIds(makeState(130)).has(BRIGADE)).toBe(false);
        expect(getDatedPrestageHeldBrigadeIds(makeState(140)).has(BRIGADE)).toBe(false);
    });
});
