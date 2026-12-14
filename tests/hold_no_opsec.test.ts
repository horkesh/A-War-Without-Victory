/**
 * HOLD-OP-PERSISTENT-OPSEC (defect fix, built default OFF per §205.4; default ON since §684).
 *
 * Every catalog hold is built as an ordinary `sector_attack` in planning and stands in planning
 * until its stand-down, so its task group carried the engine OPSEC mark for the whole hold. With
 * `AWWV_HOLD_NO_OPSEC` ON a catalog hold carries no engine mark on either path.
 *
 * Pinned here:
 * - the flag parse table (default ON; '0' / 'false' / 'off' / 'no' restore OFF) and the override;
 * - the catalog hold set: in-queue and outside-queue holds, no ordinary attack, catalog-keyed
 *   match of a live op (is_pre_planned + hosting corps + name);
 * - Fix B path (`AWWV_OPSEC_FROM_OPS` ON): `isOperationOpsecMarked` false for a hold with the flag
 *   ON, unchanged with it OFF, unchanged for a non-hold sector_attack/feint/probe;
 * - legacy path (Fix B OFF): the planning push and the launch-demotion re-add skip a hold with the
 *   flag ON and run with it OFF; a non-hold still pushes; a player mark is untouched.
 *
 * Deterministic: fixed turns, no randomness, no wall clock.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    holdSkipsEngineOpsec,
    isCatalogHoldDef,
    isCatalogHoldOperation,
    isHoldNoOpsecEnabled,
    listCatalogHoldPlans,
    parseHoldNoOpsecEnv,
    setHoldNoOpsecOverride,
} from '../src/sim/combat/hold_opsec.js';
import {
    getEffectiveOpsecSectors,
    isOperationOpsecMarked,
    isSectorUnderOpsec,
    setOpsecFromOpsOverride,
} from '../src/sim/combat/opsec_from_ops.js';
import { _ALL_PRE_PLANNED } from '../src/sim/combat/pre_planned_operations.js';
import { advanceSectorOffensives, confirmLaunchedOperationOrders } from '../src/sim/combat/sector_offensive.js';
import { strictCompare } from '../src/state/validateGameState.js';
import type {
    CorpsFrontSector,
    CorpsOperation,
    FactionId,
    FormationState,
    GameState,
} from '../src/state/game_state.js';
import { CURRENT_SCHEMA_VERSION } from '../src/state/game_state.js';

const ENV = 'AWWV_HOLD_NO_OPSEC';
const FIX_B_ENV = 'AWWV_OPSEC_FROM_OPS';

let savedEnv: string | undefined;
let savedFixBEnv: string | undefined;

beforeEach(() => {
    savedEnv = process.env[ENV];
    savedFixBEnv = process.env[FIX_B_ENV];
    delete process.env[ENV];
    delete process.env[FIX_B_ENV];
    setHoldNoOpsecOverride(null);
    setOpsecFromOpsOverride(null);
});

afterEach(() => {
    setHoldNoOpsecOverride(null);
    setOpsecFromOpsOverride(null);
    if (savedEnv === undefined) delete process.env[ENV]; else process.env[ENV] = savedEnv;
    if (savedFixBEnv === undefined) delete process.env[FIX_B_ENV]; else process.env[FIX_B_ENV] = savedFixBEnv;
});

// ─── Catalog anchors ─────────────────────────────────────────────────────────

/** In-queue hold (no `outside_authored_queue`): enqueue 76, available 79, stand-down 96. */
const HOLD_CORPS = 'vrs_drina';
const HOLD_NAME = 'Gojčin Line Hold (Model)';
/** Same corps, ordinary pre-planned attack (min_attack_outcome 'repulsed', no stand-down). */
const ATTACK_NAME = 'Operation Zvezda 94';
const TURN = 85;

const IN_QUEUE_HOLDS: ReadonlyArray<readonly [string, string]> = [
    ['vrs_drina', 'Gojčin Line Hold (Model)'],
    ['vrs_herzegovina', 'Konjic Line Hold (Model)'],
    ['arbih_2nd_corps', 'Gradačac Reserve Hold (Model)'],
    ['arbih_1st_corps', 'Breza Line Hold (Model)'],
];

// ─── Fixtures ────────────────────────────────────────────────────────────────

const RS_SECTOR = `sector:${HOLD_CORPS}:0`;

function makeSector(
    sectorId: string,
    corpsId: string,
    faction: FactionId,
    friendlyOsids: string[],
    enemyOsids: string[],
): CorpsFrontSector {
    return {
        sector_id: sectorId,
        corps_id: corpsId as any,
        faction,
        opposing_factions: [],
        edge_ids: ['eA'],
        sub_segments: [{
            sub_segment_id: `subseg:${sectorId}:0`,
            edge_ids: ['eA'],
            friendly_osids: friendlyOsids,
            enemy_osids: enemyOsids,
            primary_brigade_ids: [],
            length_edges: 1,
        }],
        length_edges: 1,
        territory_osids: friendlyOsids,
        assigned_brigade_ids: [],
        reserve_brigade_ids: [],
        density: 1,
        threat_ratio: 1,
        defensive_power: 100,
        sector_stance: 'defend',
        stance_source: 'bot' as const,
    };
}

function makeBrigade(id: string, faction: FactionId, corpsId: string, locationOsid: string): FormationState {
    return {
        id,
        faction,
        corps_id: corpsId,
        name: id,
        created_turn: 1,
        status: 'active',
        assignment: null,
        kind: 'brigade',
        personnel: 1000,
        cohesion: 60,
        hq_sid: 'S1',
        location_osid: locationOsid,
        posture: 'hold',
        tags: [],
    } as FormationState;
}

function makeCommand(operations: CorpsOperation[]) {
    return {
        command_span: 5,
        subordinate_count: 1,
        og_slots: 1,
        active_ogs: [],
        corps_exhaustion: 0,
        stance: 'offensive',
        active_operations: operations,
    };
}

function makeOp(overrides: Partial<CorpsOperation>): CorpsOperation {
    return {
        name: HOLD_NAME,
        type: 'sector_attack',
        phase: 'planning',
        started_turn: TURN - 1,
        phase_started_turn: TURN - 1,
        participating_brigades: [],
        objectives: [],
        current_objective_index: 0,
        is_pre_planned: true,
        min_attack_outcome: 'decisive_victory',
        sector_id: RS_SECTOR,
        ...overrides,
    } as CorpsOperation;
}

/** A small state the predicate reads: one live group for the corps. */
function predicateState(op: CorpsOperation): GameState {
    return {
        meta: { turn: TURN, phase: 'war' },
        military: {
            formations: {},
            corps_front_sectors: { [RS_SECTOR]: makeSector(RS_SECTOR, HOLD_CORPS, 'RS', ['op:rs:a'], ['op:rbih:a']) },
            corps_command: { [HOLD_CORPS]: makeCommand([op]) },
        },
    } as unknown as GameState;
}

/**
 * One planning tick of a pre-planned op on the corps' only group. `phase_started_turn` equals the
 * turn and the planning budget is long, so the op stays in planning (elapsed 0).
 */
function makePlanningTickState(opOverrides: Partial<CorpsOperation>, stored?: string[]): GameState {
    return {
        schema_version: CURRENT_SCHEMA_VERSION,
        meta: { turn: TURN, phase: 'war', seed: 'hold-no-opsec' } as any,
        factions: [
            { id: 'RS', profile: { authority: 10, legitimacy: 10, control: 10, logistics: 10, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] },
            { id: 'RBiH', profile: { authority: 10, legitimacy: 10, control: 10, logistics: 10, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] },
        ] as any,
        military: {
            formations: {
                [HOLD_CORPS]: { id: HOLD_CORPS, faction: 'RS', name: 'Corps', created_turn: 1, status: 'active', assignment: null, kind: 'corps', personnel: 50, cohesion: 80, hq_sid: 'S1', tags: [] },
                rs_b1: makeBrigade('rs_b1', 'RS', HOLD_CORPS, 'op:rs:a'),
            },
            corps_front_sectors: {
                [RS_SECTOR]: makeSector(RS_SECTOR, HOLD_CORPS, 'RS', ['op:rs:a'], ['op:rbih:a']),
            },
            corps_command: {
                [HOLD_CORPS]: makeCommand([makeOp({
                    started_turn: TURN - 1,
                    phase_started_turn: TURN,
                    planning_duration: 50,
                    participating_brigades: ['rs_b1'],
                    objectives: ['op:rbih:a'],
                    staging_osid: 'op:rs:a',
                    ...opOverrides,
                })]),
            },
            ...(stored ? { opsec_sectors: [...stored] } : {}),
        } as any,
        political: {
            political_controllers: {
                'op:rbih:a': 'RBiH',
                'op:rs:a': 'RS',
            },
        } as any,
        displacement: {} as any,
    } as unknown as GameState;
}

function planningTick(opOverrides: Partial<CorpsOperation>, stored?: string[]): GameState {
    const state = makePlanningTickState(opOverrides, stored);
    advanceSectorOffensives(state, null);
    expect(state.military.corps_command![HOLD_CORPS]!.active_operations[0]!.phase).toBe('planning');
    return state;
}

/** An op launched this turn whose roster has no order: the launch confirmation demotes it. */
function makeDemotionState(name: string): GameState {
    return {
        meta: { turn: TURN, phase: 'war' },
        military: {
            formations: {
                [HOLD_CORPS]: { id: HOLD_CORPS, faction: 'RS', kind: 'corps', status: 'active' },
                rs_b1: makeBrigade('rs_b1', 'RS', HOLD_CORPS, 'op:rs:a'),
            },
            corps_front_sectors: { [RS_SECTOR]: makeSector(RS_SECTOR, HOLD_CORPS, 'RS', ['op:rs:a'], ['op:rbih:a']) },
            corps_command: {
                [HOLD_CORPS]: makeCommand([makeOp({
                    name,
                    phase: 'execution',
                    started_turn: TURN - 3,
                    phase_started_turn: TURN,
                    planning_phase_started_turn: TURN - 2,
                    participating_brigades: ['rs_b1'],
                    objectives: ['op:rbih:a'],
                })]),
            },
        },
    } as unknown as GameState;
}

// ─── Flag ────────────────────────────────────────────────────────────────────

describe('AWWV_HOLD_NO_OPSEC flag', () => {
    it('parses only 0/false/off/no as OFF; unset, empty and everything else is ON', () => {
        for (const raw of ['0', 'false', 'off', 'no', ' OFF ', 'No']) {
            expect(parseHoldNoOpsecEnv(raw)).toBe(false);
        }
        for (const raw of [undefined, '', 'garbage', ' 2 ', '1', 'true', 'on', 'yes', ' TRUE ', 'Yes']) {
            expect(parseHoldNoOpsecEnv(raw)).toBe(true);
        }
    });

    it('defaults ON, follows the env, and the test override wins', () => {
        expect(isHoldNoOpsecEnabled()).toBe(true);
        process.env[ENV] = 'off';
        expect(isHoldNoOpsecEnabled()).toBe(false);
        setHoldNoOpsecOverride(true);
        expect(isHoldNoOpsecEnabled()).toBe(true);
        process.env[ENV] = '1';
        setHoldNoOpsecOverride(false);
        expect(isHoldNoOpsecEnabled()).toBe(false);
        setHoldNoOpsecOverride(null);
        expect(isHoldNoOpsecEnabled()).toBe(true);
    });

    it('default: with the env unset a catalog hold skips the engine mark', () => {
        expect(holdSkipsEngineOpsec(HOLD_CORPS, makeOp({}))).toBe(true);
    });

    it('OFF: holdSkipsEngineOpsec is false even for a catalog hold', () => {
        setHoldNoOpsecOverride(false);
        const hold = makeOp({});
        expect(isCatalogHoldOperation(HOLD_CORPS, hold)).toBe(true);
        expect(holdSkipsEngineOpsec(HOLD_CORPS, hold)).toBe(false);
        setHoldNoOpsecOverride(true);
        expect(holdSkipsEngineOpsec(HOLD_CORPS, hold)).toBe(true);
    });
});

// ─── Catalog hold set ────────────────────────────────────────────────────────

describe('catalog hold set', () => {
    const plans = listCatalogHoldPlans();
    const keys = new Set(plans.map((plan) => `${plan.corps}\u0000${plan.name}`));

    it('is the catalog predicate (decisive_victory + stand_down_from), sorted and unique', () => {
        const expected = _ALL_PRE_PLANNED
            .filter((def) => def.min_attack_outcome === 'decisive_victory' && def.stand_down_from != null);
        const outside = expected.filter((def) => def.outside_authored_queue === true);
        console.log(`[hold_no_opsec] catalog=${_ALL_PRE_PLANNED.length} holds=${plans.length} `
            + `outside_queue=${outside.length} in_queue=${expected.length - outside.length}`);
        expect(plans.length).toBe(expected.length);
        expect(keys.size).toBe(plans.length);
        // Measured on dfbd4ec07: 48 holds (44 outside the authored queue, 4 inside it); lane 1v S1 added the Skakava Donja Hold 1995 (Model): 49 (45 outside);
        // lanes 1y-1z (§693) the Gojčin Romanija Hold 1995 and the Vlašić Line Hold 1994 (Model): 51 (47 outside).
        expect(plans.length).toBe(51);
        expect(outside.length).toBe(47);
        const sorted = [...plans].sort((a, b) => strictCompare(a.corps, b.corps) || strictCompare(a.name, b.name));
        expect(plans).toEqual(sorted);
        expect(listCatalogHoldPlans()).toBe(plans);
    });

    it('contains the four in-queue holds', () => {
        for (const [corps, name] of IN_QUEUE_HOLDS) {
            const def = _ALL_PRE_PLANNED.find((d) => d.corps === corps && d.name === name);
            expect(def, `${corps} ${name}`).toBeDefined();
            expect(def!.outside_authored_queue).not.toBe(true);
            expect(keys.has(`${corps}\u0000${name}`)).toBe(true);
        }
        const inQueue = _ALL_PRE_PLANNED.filter((def) => isCatalogHoldDef(def) && def.outside_authored_queue !== true);
        expect(inQueue.map((def) => `${def.corps}|${def.name}`).sort(strictCompare))
            .toEqual(IN_QUEUE_HOLDS.map(([corps, name]) => `${corps}|${name}`).sort(strictCompare));
    });

    it('contains every outside-queue hold, including Cincar Guards Assembly 1994', () => {
        const outsideHolds = _ALL_PRE_PLANNED
            .filter((def) => def.outside_authored_queue === true && isCatalogHoldDef(def));
        for (const def of outsideHolds) expect(keys.has(`${def.corps}\u0000${def.name}`)).toBe(true);
        expect(keys.has('hvo_tomislavgrad\u0000Cincar Guards Assembly 1994 (Model)')).toBe(true);
    });

    it('contains no ordinary attack, including stand-down attacks and outside-queue attacks', () => {
        for (const def of _ALL_PRE_PLANNED.filter((d) => !isCatalogHoldDef(d))) {
            expect(keys.has(`${def.corps}\u0000${def.name}`), `${def.corps} ${def.name}`).toBe(false);
        }
        expect(keys.has('vrs_east_bosnian\u0000Operation Koridor')).toBe(false);
        expect(keys.has(`${HOLD_CORPS}\u0000${ATTACK_NAME}`)).toBe(false);
        // stand_down_from set but min_attack_outcome 'repulsed', flagged outside the queue.
        expect(keys.has('vrs_east_bosnian\u0000Brka Attack (Model)')).toBe(false);
    });

    it('matches a live op on is_pre_planned, hosting corps and name', () => {
        expect(isCatalogHoldOperation(HOLD_CORPS, makeOp({}))).toBe(true);
        expect(isCatalogHoldOperation(HOLD_CORPS, makeOp({ is_pre_planned: undefined }))).toBe(false);
        expect(isCatalogHoldOperation(HOLD_CORPS, makeOp({ is_pre_planned: false }))).toBe(false);
        expect(isCatalogHoldOperation('vrs_east_bosnian', makeOp({}))).toBe(false);
        expect(isCatalogHoldOperation(HOLD_CORPS, makeOp({ name: ATTACK_NAME }))).toBe(false);
        expect(isCatalogHoldOperation(HOLD_CORPS, makeOp({ name: `Preparation Probe: ${HOLD_NAME}` }))).toBe(false);
        for (const [corps, name] of IN_QUEUE_HOLDS) {
            expect(isCatalogHoldOperation(corps, makeOp({ name }))).toBe(true);
        }
    });
});

// ─── Fix B path ──────────────────────────────────────────────────────────────

describe('Fix B path (AWWV_OPSEC_FROM_OPS ON): isOperationOpsecMarked', () => {
    beforeEach(() => setOpsecFromOpsOverride(true));

    it('a hold in planning: marked with the flag OFF, not marked with it ON', () => {
        setHoldNoOpsecOverride(false);
        const hold = makeOp({});
        expect(isOperationOpsecMarked(predicateState(hold), HOLD_CORPS, hold, TURN)).toBe(true);
        expect(getEffectiveOpsecSectors(predicateState(hold))).toEqual([RS_SECTOR]);

        setHoldNoOpsecOverride(true);
        expect(isOperationOpsecMarked(predicateState(hold), HOLD_CORPS, hold, TURN)).toBe(false);
        expect(getEffectiveOpsecSectors(predicateState(hold))).toEqual([]);
        expect(isSectorUnderOpsec(predicateState(hold), RS_SECTOR)).toBe(false);
    });

    it('flag ON: a non-hold sector_attack, feint or probe in planning is still marked', () => {
        setHoldNoOpsecOverride(true);
        const cases: CorpsOperation[] = [
            makeOp({ name: ATTACK_NAME, min_attack_outcome: 'repulsed' }),
            makeOp({ name: 'cmd_vrs_drina_t84', is_pre_planned: undefined, min_attack_outcome: undefined }),
            makeOp({ name: 'Feint', type: 'feint', is_pre_planned: undefined }),
            makeOp({ name: 'Probe', type: 'probe', is_pre_planned: undefined }),
            // A hold's name on a non-pre-planned op is not a catalog hold.
            makeOp({ is_pre_planned: undefined }),
        ];
        for (const op of cases) {
            expect(isOperationOpsecMarked(predicateState(op), HOLD_CORPS, op, TURN), op.name).toBe(true);
        }
    });

    it('flag ON: a player mark on the hold\'s group still applies', () => {
        setHoldNoOpsecOverride(true);
        const hold = makeOp({});
        const state = predicateState(hold);
        state.military.opsec_sectors = [RS_SECTOR];
        expect(getEffectiveOpsecSectors(state)).toEqual([RS_SECTOR]);
        expect(isSectorUnderOpsec(state, RS_SECTOR)).toBe(true);
    });
});

// ─── Legacy path ─────────────────────────────────────────────────────────────

describe('legacy path (AWWV_OPSEC_FROM_OPS OFF): engine writes on military.opsec_sectors', () => {
    // Fix B is default ON since §684; this block pins its legacy (OFF) path.
    beforeEach(() => setOpsecFromOpsOverride(false));

    it('planning tick: a hold is pushed with the flag OFF and not with it ON', () => {
        setHoldNoOpsecOverride(false);
        const off = planningTick({});
        expect(off.military.opsec_sectors).toEqual([RS_SECTOR]);

        setHoldNoOpsecOverride(true);
        const on = planningTick({});
        expect(on.military.opsec_sectors).toBeUndefined();
    });

    it('planning tick, flag ON: a non-hold pre-planned attack is still pushed', () => {
        setHoldNoOpsecOverride(true);
        const state = planningTick({ name: ATTACK_NAME, min_attack_outcome: 'repulsed' });
        expect(state.military.opsec_sectors).toEqual([RS_SECTOR]);
    });

    it('planning tick, flag ON: a player mark on the hold\'s group is left as it is', () => {
        setHoldNoOpsecOverride(true);
        const state = planningTick({}, [RS_SECTOR, 'player:mark']);
        expect(state.military.opsec_sectors).toEqual([RS_SECTOR, 'player:mark']);
    });

    it('launch demotion: a hold is re-added with the flag OFF and not with it ON', () => {
        setHoldNoOpsecOverride(false);
        const off = makeDemotionState(HOLD_NAME);
        expect(confirmLaunchedOperationOrders(off, ['RS']).demoted).toHaveLength(1);
        expect(off.military.opsec_sectors).toEqual([RS_SECTOR]);

        setHoldNoOpsecOverride(true);
        const on = makeDemotionState(HOLD_NAME);
        expect(confirmLaunchedOperationOrders(on, ['RS']).demoted).toHaveLength(1);
        expect(on.military.corps_command![HOLD_CORPS]!.active_operations[0]!.phase).toBe('planning');
        expect(on.military.opsec_sectors).toBeUndefined();

        const attack = makeDemotionState(ATTACK_NAME);
        expect(confirmLaunchedOperationOrders(attack, ['RS']).demoted).toHaveLength(1);
        expect(attack.military.opsec_sectors).toEqual([RS_SECTOR]);
    });
});
