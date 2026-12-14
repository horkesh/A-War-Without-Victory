/**
 * PRESTAGE-STAGING-ENEMY-HELD (§205.4, flag AWWV_PRESTAGE_STAGING_HELD; built default OFF,
 * default ON since §684; '0' / 'false' / 'off' / 'no' restore OFF).
 *
 * The injection refuses an axis whose staging cell the faction does not hold (`canReachAxisStaging`,
 * staging_unreachable); the dated prestage did not, and ordered the RS 3rd Semberija towards
 * RBiH-held Lopare Jablanica every turn t74-182. ON: the per-axis prestage loop and the readers
 * that mirror it (`getDatedPrestageHeldBrigadeIds`, `getOutsideQueueHoldPrestageReservedBrigadeIds`,
 * `getQueuedDatedPrestageBrigadeIds`) skip that axis. OFF: unchanged.
 *
 * Fixtures: the Jablanica Line Hold (Model) (outside queue, prestage 72, stand-down 170, one axis,
 * the 3rd Semberija to op:lopare:jablanica_2); the Lopare Line Hold (Model) (outside queue,
 * prestage 160, stand-down 188; axes lopare_selo_hold and jablanica_hold); Operation Circle
 * (queued head, prestage 14, axis staging op:gorazde:osjecani_2).
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
    _ALL_PRE_PLANNED,
    getDatedPrestageHeldBrigadeIds,
    getOutsideQueueHoldPrestageReservedBrigadeIds,
    getQueuedDatedPrestageBrigadeIds,
    prestageDeferredPrePlannedElites,
} from '../src/sim/combat/pre_planned_operations.js';
import {
    isPrestageStagingHeldEnabled,
    parsePrestageStagingHeldEnv,
    setPrestageStagingHeldOverride,
} from '../src/sim/combat/prestage_staging_held.js';
import type { CorpsCommandState, FactionId, FormationState, GameState } from '../src/state/game_state.js';

const ENV = 'AWWV_PRESTAGE_STAGING_HELD';
const CORPS = 'vrs_east_bosnian';
const THIRD_SEMBERIJA = 'rs_3rd_semberija_light_infantry';
const FIRST_SEMBERIJA = 'rs_1st_semberija_light_infantry';
const JABLANICA = 'op:lopare:jablanica_2';
const LOPARE_SELO = 'op:lopare:lopare_selo_2';
const HUSINO = 'op:tuzla:husino_2';
const REMOTE = 'op:test:remote_cell';

const COLUMN_TO = (osid: string) => ({
    destination_sids: [osid],
    stance: 'column',
    owner: 'authored_preplanned',
});

function command(overrides: Partial<CorpsCommandState> = {}): CorpsCommandState {
    return {
        command_span: 5, subordinate_count: 10, og_slots: 0, active_ogs: [],
        active_operations: [], corps_exhaustion: 0, stance: 'balanced',
        ...overrides,
    } as CorpsCommandState;
}

function brigade(id: string, faction: FactionId, corpsId: string, location: string): FormationState {
    return {
        id, name: id, faction, corps_id: corpsId, kind: 'brigade', status: 'active',
        personnel: 1000, cohesion: 60, location_osid: location,
    } as FormationState;
}

function eastBosnianState(
    turn: number,
    jablanicaController: FactionId,
    formations: Record<string, FormationState>,
): GameState {
    return {
        meta: { turn, phase: 'war', seed: 'prestage-staging-held', scenario_start_date: { year: 1992, month: 4, day: 6 } },
        factions: [{ id: 'HRHB' }, { id: 'RBiH' }, { id: 'RS' }],
        military: {
            formations,
            corps_command: { [CORPS]: command() },
            brigade_movement_orders: {},
            brigade_movement_state: {},
        },
        political: {
            political_controllers: {
                [JABLANICA]: jablanicaController,
                [LOPARE_SELO]: 'RS' as FactionId,
                [HUSINO]: 'RBiH' as FactionId,
            },
        },
        operation_history: [],
    } as unknown as GameState;
}

afterEach(() => setPrestageStagingHeldOverride(null));

describe('AWWV_PRESTAGE_STAGING_HELD flag reader', () => {
    it('is ON by default; only 0/false/off/no turn it OFF', () => {
        const saved = process.env[ENV];
        try {
            delete process.env[ENV];
            expect(isPrestageStagingHeldEnabled()).toBe(true);
            for (const v of ['0', 'false', 'OFF', ' no ']) {
                process.env[ENV] = v;
                expect(isPrestageStagingHeldEnabled()).toBe(false);
            }
            for (const v of ['', 'garbage', '2', '1', 'true', 'ON', ' yes ']) {
                process.env[ENV] = v;
                expect(isPrestageStagingHeldEnabled()).toBe(true);
            }
        } finally {
            if (saved !== undefined) process.env[ENV] = saved;
            else delete process.env[ENV];
        }
    });

    it('parses undefined as ON and the override wins over the env', () => {
        expect(parsePrestageStagingHeldEnv(undefined)).toBe(true);
        const saved = process.env[ENV];
        try {
            process.env[ENV] = '1';
            setPrestageStagingHeldOverride(false);
            expect(isPrestageStagingHeldEnabled()).toBe(false);
            process.env[ENV] = 'off';
            setPrestageStagingHeldOverride(true);
            expect(isPrestageStagingHeldEnabled()).toBe(true);
            setPrestageStagingHeldOverride(null);
            expect(isPrestageStagingHeldEnabled()).toBe(false);
        } finally {
            if (saved !== undefined) process.env[ENV] = saved;
            else delete process.env[ENV];
        }
    });
});

describe('fixtures', () => {
    it('the Jablanica and Lopare Line Holds and Operation Circle are as this test assumes', () => {
        const jablanica = _ALL_PRE_PLANNED.find((d) => d.name === 'Jablanica Line Hold (Model)');
        expect(jablanica?.corps).toBe(CORPS);
        expect(jablanica?.outside_authored_queue).toBe(true);
        expect(jablanica?.prestage_from).toBe(52); // lane 1w L-A (§687): was 72
        expect(jablanica?.stand_down_from).toBe(170);
        expect(jablanica?.axes.map((a) => [a.staging_osid, a.brigades])).toEqual([[JABLANICA, ['rs_3rd_majevica_infantry', THIRD_SEMBERIJA]]]);

        const lopare = _ALL_PRE_PLANNED.find((d) => d.name === 'Lopare Line Hold (Model)');
        expect(lopare?.corps).toBe(CORPS);
        expect(lopare?.outside_authored_queue).toBe(true);
        expect(lopare?.prestage_from).toBe(160);
        expect(lopare?.stand_down_from).toBe(188);
        expect(lopare?.axes.map((a) => [a.staging_osid, a.brigades])).toEqual([
            [LOPARE_SELO, [FIRST_SEMBERIJA]],
            [JABLANICA, [THIRD_SEMBERIJA]],
        ]);

        const circle = _ALL_PRE_PLANNED.find((d) => d.name === 'Operation Circle');
        expect(circle?.prestage_from).toBe(14);
        expect(circle?.enqueue_from).toBeUndefined();
        expect(circle?.axes[0]?.staging_osid).toBe('op:gorazde:osjecani_2');
    });
});

describe('prestage column order (Jablanica Line Hold, t75)', () => {
    function marchState(jablanicaController: FactionId): GameState {
        return eastBosnianState(75, jablanicaController, {
            [THIRD_SEMBERIJA]: brigade(THIRD_SEMBERIJA, 'RS', CORPS, REMOTE),
        });
    }

    it('OFF (env \'0\'): orders the 3rd Semberija to RBiH-held Jablanica, as before', () => {
        const saved = process.env[ENV];
        try {
            process.env[ENV] = '0';
            const state = marchState('RBiH');
            prestageDeferredPrePlannedElites(state);
            expect(state.military.brigade_movement_orders?.[THIRD_SEMBERIJA]).toEqual(COLUMN_TO(JABLANICA));
        } finally {
            if (saved !== undefined) process.env[ENV] = saved;
            else delete process.env[ENV];
        }
    });

    it('default (env unset): no order to an enemy-held staging cell', () => {
        const saved = process.env[ENV];
        try {
            delete process.env[ENV];
            const state = marchState('RBiH');
            prestageDeferredPrePlannedElites(state);
            expect(state.military.brigade_movement_orders?.[THIRD_SEMBERIJA]).toBeUndefined();
        } finally {
            if (saved !== undefined) process.env[ENV] = saved;
        }
    });

    it('ON: no order to an enemy-held staging cell', () => {
        setPrestageStagingHeldOverride(true);
        const state = marchState('RBiH');
        prestageDeferredPrePlannedElites(state);
        expect(state.military.brigade_movement_orders?.[THIRD_SEMBERIJA]).toBeUndefined();
    });

    it('ON: still orders it when RS holds the staging cell', () => {
        setPrestageStagingHeldOverride(true);
        const state = marchState('RS');
        prestageDeferredPrePlannedElites(state);
        expect(state.military.brigade_movement_orders?.[THIRD_SEMBERIJA]).toEqual(COLUMN_TO(JABLANICA));
    });
});

describe('prestage is per axis (Lopare Line Hold, t172)', () => {
    function loparState(): GameState {
        return eastBosnianState(172, 'RBiH', {
            [FIRST_SEMBERIJA]: brigade(FIRST_SEMBERIJA, 'RS', CORPS, REMOTE),
            [THIRD_SEMBERIJA]: brigade(THIRD_SEMBERIJA, 'RS', CORPS, `${REMOTE}_2`),
        });
    }

    it('OFF: both axes order their brigade', () => {
        setPrestageStagingHeldOverride(false);
        const state = loparState();
        prestageDeferredPrePlannedElites(state);
        expect(state.military.brigade_movement_orders?.[FIRST_SEMBERIJA]).toEqual(COLUMN_TO(LOPARE_SELO));
        expect(state.military.brigade_movement_orders?.[THIRD_SEMBERIJA]).toEqual(COLUMN_TO(JABLANICA));
    });

    it('ON: only the axis with an enemy-held staging cell is skipped', () => {
        setPrestageStagingHeldOverride(true);
        const state = loparState();
        prestageDeferredPrePlannedElites(state);
        expect(state.military.brigade_movement_orders?.[FIRST_SEMBERIJA]).toEqual(COLUMN_TO(LOPARE_SELO));
        expect(state.military.brigade_movement_orders?.[THIRD_SEMBERIJA]).toBeUndefined();
    });
});

describe('held/reserved readers release the brigade (Jablanica Line Hold, t75)', () => {
    it('getOutsideQueueHoldPrestageReservedBrigadeIds: marching to enemy-held staging is reserved OFF, not ON', () => {
        const state = eastBosnianState(75, 'RBiH', {
            [THIRD_SEMBERIJA]: brigade(THIRD_SEMBERIJA, 'RS', CORPS, REMOTE),
        });
        state.military.brigade_movement_orders = {
            [THIRD_SEMBERIJA]: COLUMN_TO(JABLANICA) as never,
        };
        setPrestageStagingHeldOverride(false);
        expect(getOutsideQueueHoldPrestageReservedBrigadeIds(state).has(THIRD_SEMBERIJA)).toBe(true);
        setPrestageStagingHeldOverride(true);
        expect(getOutsideQueueHoldPrestageReservedBrigadeIds(state).has(THIRD_SEMBERIJA)).toBe(false);
    });

    it('getOutsideQueueHoldPrestageReservedBrigadeIds: ON still reserves it when RS holds the staging cell', () => {
        const state = eastBosnianState(75, 'RS', {
            [THIRD_SEMBERIJA]: brigade(THIRD_SEMBERIJA, 'RS', CORPS, REMOTE),
        });
        state.military.brigade_movement_orders = {
            [THIRD_SEMBERIJA]: COLUMN_TO(JABLANICA) as never,
        };
        setPrestageStagingHeldOverride(true);
        expect(getOutsideQueueHoldPrestageReservedBrigadeIds(state).has(THIRD_SEMBERIJA)).toBe(true);
    });

    it('getDatedPrestageHeldBrigadeIds: held OFF, released ON when the staging cell is enemy-held', () => {
        const state = eastBosnianState(75, 'RBiH', {
            [THIRD_SEMBERIJA]: brigade(THIRD_SEMBERIJA, 'RS', CORPS, JABLANICA),
        });
        setPrestageStagingHeldOverride(false);
        expect(getDatedPrestageHeldBrigadeIds(state).has(THIRD_SEMBERIJA)).toBe(true);
        setPrestageStagingHeldOverride(true);
        expect(getDatedPrestageHeldBrigadeIds(state).has(THIRD_SEMBERIJA)).toBe(false);
    });

    it('getDatedPrestageHeldBrigadeIds: ON still holds it when RS holds the staging cell', () => {
        const state = eastBosnianState(75, 'RS', {
            [THIRD_SEMBERIJA]: brigade(THIRD_SEMBERIJA, 'RS', CORPS, JABLANICA),
        });
        setPrestageStagingHeldOverride(true);
        expect(getDatedPrestageHeldBrigadeIds(state).has(THIRD_SEMBERIJA)).toBe(true);
    });
});

describe('getQueuedDatedPrestageBrigadeIds (Operation Circle queued head, t14)', () => {
    const CIRCLE = ['arbih_801st_light', 'arbih_802nd_light', 'arbih_831st_drina_lineage'];
    const STAGING = 'op:gorazde:osjecani_2';

    function circleState(stagingController: FactionId | null): GameState {
        return {
            meta: { turn: 14, phase: 'war', seed: 'prestage-staging-held' },
            factions: [{ id: 'HRHB' }, { id: 'RBiH' }, { id: 'RS' }],
            military: {
                formations: {},
                corps_command: { arbih_1st_corps: command({ queued_operations: ['Operation Circle'] }) },
            },
            political: { political_controllers: stagingController ? { [STAGING]: stagingController } : {} },
        } as unknown as GameState;
    }

    it('OFF: reserves the roster whoever holds the staging cell', () => {
        setPrestageStagingHeldOverride(false);
        for (const brigadeId of CIRCLE) {
            expect(getQueuedDatedPrestageBrigadeIds(circleState('RS')).has(brigadeId)).toBe(true);
        }
    });

    it('ON: reserves nothing on an axis whose staging cell RBiH does not hold', () => {
        setPrestageStagingHeldOverride(true);
        for (const brigadeId of CIRCLE) {
            expect(getQueuedDatedPrestageBrigadeIds(circleState('RS')).has(brigadeId)).toBe(false);
            expect(getQueuedDatedPrestageBrigadeIds(circleState('RBiH')).has(brigadeId)).toBe(true);
        }
    });

    it('ON: a partial snapshot with no political block keeps the reservation', () => {
        setPrestageStagingHeldOverride(true);
        const partial = {
            meta: { turn: 14 },
            factions: [{ id: 'RBiH' as FactionId }],
            military: { corps_command: { arbih_1st_corps: { queued_operations: ['Operation Circle'] } } },
        };
        for (const brigadeId of CIRCLE) {
            expect(getQueuedDatedPrestageBrigadeIds(partial).has(brigadeId)).toBe(true);
        }
    });
});
