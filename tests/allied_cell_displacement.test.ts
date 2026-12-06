/**
 * calib2 oct1995 part 4 (§205.4 opt-in flag, §303): ALLIED-CELL-NO-FORCED-RETREAT.
 * A formation standing in an allied cell with no adjacent own cell stays instead of being
 * force-retreated and destroyed. Off: unchanged.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import type { EdgeRecord } from '../src/map/settlements.js';
import type { OperationalToCanonicalReverseMap } from '../src/data/operational_data.js';
import { ALLIED_CELL_NO_FORCED_RETREAT } from '../src/sim/combat/bot_constants.js';
import { holdsInAlliedCell } from '../src/sim/combat/allied_cell_displacement.js';
import { displaceFormationsInEnemyTerritory } from '../src/sim/combat/attack_retreat_displacement.js';
import { validateBrigadeLocationControl } from '../src/validate/brigade_location_control.js';
import { initializeCasualtyLedger } from '../src/state/casualty_ledger.js';
import type { FormationState, GameState } from '../src/state/game_state.js';

function stateWithAlliance(value: number): GameState {
    return { political: { war_alliance_rbih_hrhb: value } } as unknown as GameState;
}

describe('ALLIED-CELL-NO-FORCED-RETREAT: holdsInAlliedCell', () => {
    it('is a boolean opt-in flag', () => {
        assert.equal(typeof ALLIED_CELL_NO_FORCED_RETREAT, 'boolean');
    });

    it('holds an RBiH formation in an HRHB cell (and the reverse) only while allied and only when on', () => {
        const allied = stateWithAlliance(0.6);
        assert.equal(holdsInAlliedCell(allied, 'RBiH', 'HRHB', true), true);
        assert.equal(holdsInAlliedCell(allied, 'HRHB', 'RBiH', true), true);
        assert.equal(holdsInAlliedCell(allied, 'RBiH', 'HRHB', false), false);
    });

    it('1993 RBiH-HRHB war: an RBiH brigade in an HRHB cell is NOT held, so it still force-retreats (§303)', () => {
        // war_alliance_rbih_hrhb is time-aware state: at or below ALLIED_THRESHOLD (0.20) the two
        // are not allied (mobilizing, then at war in 1993-94), and an HRHB cell is enemy ground.
        for (const value of [-0.6, -0.1, 0, 0.1, 0.2]) {
            const war1993 = stateWithAlliance(value);
            assert.equal(holdsInAlliedCell(war1993, 'RBiH', 'HRHB', true), false, `alliance ${value}`);
            assert.equal(holdsInAlliedCell(war1993, 'HRHB', 'RBiH', true), false, `alliance ${value}`);
        }
    });

    it('post-Washington Federation: an RBiH brigade in an HRHB cell is held (the 770th at jajce_3, t181)', () => {
        for (const value of [0.21, 0.5, 0.9]) {
            assert.equal(holdsInAlliedCell(stateWithAlliance(value), 'RBiH', 'HRHB', true), true, `alliance ${value}`);
        }
    });

    it('never holds a formation in an enemy, own, or uncontrolled cell', () => {
        const allied = stateWithAlliance(0.6);
        assert.equal(holdsInAlliedCell(allied, 'RBiH', 'RS', true), false);
        assert.equal(holdsInAlliedCell(allied, 'RS', 'HRHB', true), false);
        assert.equal(holdsInAlliedCell(allied, 'RBiH', 'RBiH', true), false);
        assert.equal(holdsInAlliedCell(allied, 'RBiH', null, true), false);
        assert.equal(holdsInAlliedCell(allied, undefined, 'HRHB', true), false);
    });

    it('the default argument is the shipped flag', () => {
        assert.equal(holdsInAlliedCell(stateWithAlliance(0.6), 'RBiH', 'HRHB'), ALLIED_CELL_NO_FORCED_RETREAT);
    });
});

// Integration: displaceFormationsInEnemyTerritory on a small strip.
// OWN (RBiH) — ALLY (HRHB) — RS_CELL (RS) — LONE (HRHB): LONE's only neighbour is RS-held.
const ALLY = 'op:test:ally';
const LONE = 'op:test:lone';
const RS_CELL = 'op:test:rs';
const OWN = 'op:test:own';
const CELLS = [ALLY, LONE, RS_CELL, OWN];
const reverseMap: OperationalToCanonicalReverseMap = new Map(CELLS.map((osid) => [osid, [osid]]));
const edges = [
    { a: ALLY, b: OWN },
    { a: ALLY, b: RS_CELL },
    { a: LONE, b: RS_CELL },
] as EdgeRecord[];
const adjacency = new Map<string, string[]>([
    [ALLY, [OWN, RS_CELL]],
    [LONE, [RS_CELL]],
    [RS_CELL, [ALLY, LONE]],
    [OWN, [ALLY]],
]);

function rbihBrigade(id: string, location: string): FormationState {
    return {
        id, name: id, faction: 'RBiH', kind: 'brigade', status: 'active', corps_id: 'arbih_7th_corps',
        location_osid: location, personnel: 1800, cohesion: 80, morale: 80, created_turn: 0, assignment: null,
        composition: {
            infantry: 1800, tanks: 0, artillery: 0, aa_systems: 0,
            tank_condition: { operational: 1, degraded: 0, non_operational: 0 },
            artillery_condition: { operational: 1, degraded: 0, non_operational: 0 },
        },
    } as FormationState;
}

function stripState(alliance: number, formations: FormationState[]): GameState {
    return {
        meta: { turn: 181, phase: 'war', scenario_start_date: { year: 1992, month: 4, day: 6 } },
        factions: [{ id: 'RBiH' }, { id: 'RS' }, { id: 'HRHB' }],
        military: {
            formations: Object.fromEntries(formations.map((f) => [f.id, f])),
            brigade_attack_orders: {},
            brigade_movement_orders: {},
            strategic_reserves: { RBiH: 0, RS: 0, HRHB: 0 },
            casualty_ledger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
        },
        political: {
            war_alliance_rbih_hrhb: alliance,
            political_controllers: { [ALLY]: 'HRHB', [LONE]: 'HRHB', [RS_CELL]: 'RS', [OWN]: 'RBiH' },
            control_events: [],
        },
    } as unknown as GameState;
}

describe('ALLIED-CELL-NO-FORCED-RETREAT: displacement pass', () => {
    it('allied cell, no own neighbour: stays at full strength when on; destroyed when off (the defect)', () => {
        const on = stripState(0.6, [rbihBrigade('arbih_held', LONE)]);
        displaceFormationsInEnemyTerritory(on, edges, reverseMap, adjacency, true);
        const held = on.military.formations!.arbih_held!;
        assert.equal(held.status, 'active');
        assert.equal(held.location_osid, LONE);
        assert.equal(held.personnel, 1800);
        assert.equal(held.cohesion, 80);

        const off = stripState(0.6, [rbihBrigade('arbih_held', LONE)]);
        displaceFormationsInEnemyTerritory(off, edges, reverseMap, adjacency, false);
        const lost = off.military.formations!.arbih_held!;
        assert.equal(lost.status, 'inactive');
        assert.equal(lost.lifecycle_status, 'destroyed');
    });

    it('allied cell with an own neighbour: moves there with no penalty, flag on or off', () => {
        for (const enabled of [true, false]) {
            const state = stripState(0.6, [rbihBrigade('arbih_moves', ALLY)]);
            displaceFormationsInEnemyTerritory(state, edges, reverseMap, adjacency, enabled);
            const f = state.military.formations!.arbih_moves!;
            assert.equal(f.status, 'active', `enabled ${enabled}`);
            assert.equal(f.location_osid, OWN, `enabled ${enabled}`);
            assert.equal(f.personnel, 1800, `enabled ${enabled}`);
            assert.equal(f.cohesion, 80, `enabled ${enabled}`);
        }
    });

    it('1993 war: the same HRHB cell is enemy ground, so the brigade is still force-retreated (destroyed here)', () => {
        const state = stripState(-0.6, [rbihBrigade('arbih_cut_off', LONE)]);
        displaceFormationsInEnemyTerritory(state, edges, reverseMap, adjacency, true);
        const f = state.military.formations!.arbih_cut_off!;
        assert.equal(f.status, 'inactive');
        assert.equal(f.lifecycle_status, 'destroyed');
    });

    it('an enemy (RS) cell is unchanged by the flag: force-retreated', () => {
        const state = stripState(0.6, [rbihBrigade('arbih_in_rs', RS_CELL)]);
        displaceFormationsInEnemyTerritory(state, edges, reverseMap, adjacency, true);
        const f = state.military.formations!.arbih_in_rs!;
        // RS_CELL's neighbours are HRHB only: no own cell, so the dead end destroys it, as before.
        assert.equal(f.status, 'inactive');
        assert.equal(f.lifecycle_status, 'destroyed');
    });

    it('the placement validator accepts a held brigade exactly when the shipped flag is on', () => {
        const state = stripState(0.6, [rbihBrigade('arbih_held', LONE)]);
        const errors = validateBrigadeLocationControl(state).filter((i) => i.code === 'formation.location_not_controlled');
        assert.equal(errors.length, ALLIED_CELL_NO_FORCED_RETREAT ? 0 : 1);
        const war = stripState(-0.6, [rbihBrigade('arbih_cut_off', LONE)]);
        assert.equal(validateBrigadeLocationControl(war).filter((i) => i.code === 'formation.location_not_controlled').length, 1);
    });
});
