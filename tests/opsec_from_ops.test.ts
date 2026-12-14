/**
 * OPSEC-STALE-POSITIONAL-IDS (defect fix, built default OFF per §205.4; default ON since §684).
 *
 * `military.opsec_sectors` holds positional task-group ids. The engine pushes an operation's
 * current id on each planning tick and removes only its current id, so an id the partition later
 * re-mints stays behind and marks whichever group of that corps now holds it.
 *
 * Pinned here:
 * - the flag parse table (default ON; '0' / 'false' / 'off' / 'no' restore OFF) and the override;
 * - the op filter and its timing (created this turn: not yet marked; COHA-paused: marked only when
 *   an earlier tick marked it);
 * - OFF: readers see the stored list, so a leftover id halves the build-up of whichever group now
 *   holds it (pre-fix behaviour), and every engine write runs as before;
 * - ON: a leftover id never enters the list, an op's re-minted current id is marked, a player mark
 *   still applies, and the engine neither adds nor removes ids;
 * - cohesion drift and combat (defender_opsec) read the same effective set;
 * - deterministic, strictCompare-sorted output; the trace prints and never changes state.
 *
 * Deterministic: fixed turns, no randomness, no wall clock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    beginOpsecBuildupTrace,
    collectOperationOpsecMarks,
    engineWritesOpsecSectors,
    getDerivedOpsecSectorIds,
    getEffectiveOpsecSectors,
    isOperationOpsecMarked,
    isOpsecFromOpsEnabled,
    isSectorUnderOpsec,
    parseOpsecFromOpsEnv,
    setOpsecFromOpsOverride,
} from '../src/sim/combat/opsec_from_ops.js';
import { deriveSectorIntel } from '../src/sim/combat/sector_intel.js';
import { FACTION_RECON_PROFILES } from '../src/sim/combat/sector_intel_constants.js';
import { advanceSectorOffensives, confirmLaunchedOperationOrders } from '../src/sim/combat/sector_offensive.js';
import { runCohesionDrift } from '../src/sim/combat/cohesion_drift.js';
import { resolveAttackOrdersOsid } from '../src/sim/combat/attack_resolution_osid.js';
import { initializeCasualtyLedger } from '../src/state/casualty_ledger.js';
import type { EdgeRecord } from '../src/map/settlements.js';
import type {
    CorpsFrontSector,
    CorpsOperation,
    FactionId,
    FormationState,
    GameState,
} from '../src/state/game_state.js';
import { CURRENT_SCHEMA_VERSION } from '../src/state/game_state.js';

const ENV = 'AWWV_OPSEC_FROM_OPS';
const TRACE_ENV = 'AWWV_OPSEC_FROM_OPS_TRACE';

let savedEnv: string | undefined;
let savedTraceEnv: string | undefined;

beforeEach(() => {
    savedEnv = process.env[ENV];
    savedTraceEnv = process.env[TRACE_ENV];
    delete process.env[ENV];
    delete process.env[TRACE_ENV];
    setOpsecFromOpsOverride(null);
});

afterEach(() => {
    setOpsecFromOpsOverride(null);
    if (savedEnv === undefined) delete process.env[ENV]; else process.env[ENV] = savedEnv;
    if (savedTraceEnv === undefined) delete process.env[TRACE_ENV]; else process.env[TRACE_ENV] = savedTraceEnv;
    vi.restoreAllMocks();
});

// ─── Fixtures ────────────────────────────────────────────────────────────────

function makeSector(
    sectorId: string,
    corpsId: string,
    faction: FactionId,
    edgeIds: string[],
    friendlyOsids: string[],
    enemyOsids: string[],
): CorpsFrontSector {
    return {
        sector_id: sectorId,
        corps_id: corpsId as any,
        faction,
        opposing_factions: [],
        edge_ids: edgeIds,
        sub_segments: [{
            sub_segment_id: `subseg:${sectorId}:0`,
            edge_ids: edgeIds,
            friendly_osids: friendlyOsids,
            enemy_osids: enemyOsids,
            primary_brigade_ids: [],
            length_edges: edgeIds.length,
        }],
        length_edges: edgeIds.length,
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

function makeBrigade(id: string, faction: FactionId, corpsId: string, locationOsid: string, cohesion = 60): FormationState {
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
        cohesion,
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
        name: 'Op',
        type: 'sector_attack',
        phase: 'planning',
        started_turn: 1,
        phase_started_turn: 1,
        participating_brigades: [],
        objectives: [],
        current_objective_index: 0,
        ...overrides,
    } as CorpsOperation;
}

/** Ground A and B of the RS corps; RBiH groups face each. The RS ids are positional. */
const RS_0 = 'sector:rs_corps:0';
const RS_1 = 'sector:rs_corps:1';
const RBIH_FACING_A = 'sector:rbih_corps:0';
const RBIH_FACING_B = 'sector:rbih_corps:1';

function rsGroundA(id: string): CorpsFrontSector {
    return makeSector(id, 'rs_corps', 'RS', ['eA'], ['op:rs:a'], ['op:rbih:a']);
}

function rsGroundB(id: string): CorpsFrontSector {
    return makeSector(id, 'rs_corps', 'RS', ['eB'], ['op:rs:b'], ['op:rbih:b']);
}

function intelRecord(enemySectorId: string, confidence: number) {
    return {
        enemy_sector_id: enemySectorId,
        enemy_faction: 'RS',
        enemy_corps_id: 'rs_corps',
        front_edge_count: 1,
        strength_category: 'unknown',
        posture_observed: 'unknown',
        offensive_signs: false,
        confidence,
        turns_in_contact: 3,
        visible_brigade_ids: [],
        last_updated_turn: 0,
    };
}

/**
 * Turn 10 partition: RS :0 = ground A, :1 = ground B. A planning probe (started t9) aims at
 * ground A. `phase_started_turn` equals the tick's turn so the probe stays in planning (elapsed 0).
 */
function makeRenumberingState(): GameState {
    return {
        schema_version: CURRENT_SCHEMA_VERSION,
        meta: { turn: 10, phase: 'war', seed: 'opsec-from-ops' } as any,
        factions: [
            { id: 'RS', profile: { authority: 10, legitimacy: 10, control: 10, logistics: 10, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] },
            { id: 'RBiH', profile: { authority: 10, legitimacy: 10, control: 10, logistics: 10, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] },
        ] as any,
        military: {
            formations: {
                rs_corps: { id: 'rs_corps', faction: 'RS', name: 'Corps', created_turn: 1, status: 'active', assignment: null, kind: 'corps', personnel: 50, cohesion: 80, hq_sid: 'S1', tags: [] },
                rs_b1: makeBrigade('rs_b1', 'RS', 'rs_corps', 'op:rs:a'),
            },
            corps_front_sectors: {
                [RS_0]: rsGroundA(RS_0),
                [RS_1]: rsGroundB(RS_1),
                [RBIH_FACING_A]: makeSector(RBIH_FACING_A, 'rbih_corps', 'RBiH', ['eA'], ['op:rbih:a'], ['op:rs:a']),
                [RBIH_FACING_B]: makeSector(RBIH_FACING_B, 'rbih_corps', 'RBiH', ['eB'], ['op:rbih:b'], ['op:rs:b']),
            },
            corps_command: {
                rs_corps: makeCommand([makeOp({
                    name: 'Probe A',
                    type: 'probe',
                    started_turn: 9,
                    phase_started_turn: 10,
                    participating_brigades: ['rs_b1'],
                    objectives: ['op:rbih:a'],
                    staging_osid: 'op:rs:a',
                    sector_id: RS_0,
                })]),
            },
        } as any,
        political: {
            political_controllers: {
                'op:rbih:a': 'RBiH',
                'op:rbih:b': 'RBiH',
                'op:rs:a': 'RS',
                'op:rs:b': 'RS',
            },
        } as any,
        displacement: {} as any,
    } as unknown as GameState;
}

/** Two advance ticks with a re-mint between them (turn 11: RS :0 = ground B, :1 = ground A). */
function runRenumberingTicks(): GameState {
    const state = makeRenumberingState();
    advanceSectorOffensives(state, null);
    state.meta.turn = 11;
    state.military.corps_front_sectors![RS_0] = rsGroundB(RS_0);
    state.military.corps_front_sectors![RS_1] = rsGroundA(RS_1);
    state.military.corps_command!.rs_corps!.active_operations[0]!.phase_started_turn = 11;
    advanceSectorOffensives(state, null);
    state.military.sector_intel = {
        [RBIH_FACING_A]: [intelRecord(RS_1, 0.5)],
        [RBIH_FACING_B]: [intelRecord(RS_0, 0.5)],
    } as any;
    return state;
}

function confidenceOf(state: GameState, observer: string, enemy: string): number {
    const record = state.military.sector_intel?.[observer]?.find((r) => r.enemy_sector_id === enemy);
    if (!record) throw new Error(`no record ${observer} -> ${enemy}`);
    return record.confidence;
}

const RBIH = FACTION_RECON_PROFILES.RBiH;
const HALVED = 0.5 + RBIH.passive_buildup_per_turn * 0.5 - RBIH.confidence_decay_per_turn;
const FULL = 0.5 + RBIH.passive_buildup_per_turn - RBIH.confidence_decay_per_turn;

// ─── Flag ────────────────────────────────────────────────────────────────────

describe('AWWV_OPSEC_FROM_OPS flag', () => {
    it('parses only 0/false/off/no as OFF; unset, empty and everything else is ON', () => {
        for (const raw of ['0', 'false', 'off', 'no', ' OFF ', 'No']) {
            expect(parseOpsecFromOpsEnv(raw)).toBe(false);
        }
        for (const raw of [undefined, '', 'garbage', ' 2 ', '1', 'true', 'on', 'yes', ' TRUE ', 'Yes']) {
            expect(parseOpsecFromOpsEnv(raw)).toBe(true);
        }
    });

    it('defaults ON, follows the env, and the test override wins', () => {
        expect(isOpsecFromOpsEnabled()).toBe(true);
        expect(engineWritesOpsecSectors()).toBe(false);
        process.env[ENV] = 'off';
        expect(isOpsecFromOpsEnabled()).toBe(false);
        expect(engineWritesOpsecSectors()).toBe(true);
        setOpsecFromOpsOverride(true);
        expect(isOpsecFromOpsEnabled()).toBe(true);
        process.env[ENV] = '1';
        setOpsecFromOpsOverride(false);
        expect(isOpsecFromOpsEnabled()).toBe(false);
        setOpsecFromOpsOverride(null);
        expect(isOpsecFromOpsEnabled()).toBe(true);
    });
});

// ─── Op filter and timing ────────────────────────────────────────────────────

describe('operation OPSEC marks', () => {
    function stateWith(op: CorpsOperation, extra: Record<string, unknown> = {}): GameState {
        return {
            meta: { turn: 20, phase: 'war' },
            military: {
                formations: {},
                corps_front_sectors: { [RS_0]: rsGroundA(RS_0) },
                corps_command: { rs_corps: makeCommand([op]) },
                ...extra,
            },
        } as unknown as GameState;
    }

    it('marks a planning sector_attack, feint or probe on a live group from its first tick', () => {
        for (const type of ['sector_attack', 'feint', 'probe'] as const) {
            const op = makeOp({ type, started_turn: 19, phase_started_turn: 19, sector_id: RS_0 });
            expect(isOperationOpsecMarked(stateWith(op), 'rs_corps', op, 20)).toBe(true);
        }
    });

    it('does not mark other types, other phases, a missing id or a dead id', () => {
        const base = { started_turn: 19, phase_started_turn: 19, sector_id: RS_0 };
        const cases: CorpsOperation[] = [
            makeOp({ ...base, type: 'general_offensive' }),
            makeOp({ ...base, type: 'reorganization' }),
            makeOp({ ...base, phase: 'execution' }),
            makeOp({ ...base, phase: 'recovery' }),
            makeOp({ ...base, sector_id: undefined }),
            makeOp({ ...base, sector_id: 'sector:rs_corps:7' }),
        ];
        for (const op of cases) {
            expect(isOperationOpsecMarked(stateWith(op), 'rs_corps', op, 20)).toBe(false);
        }
    });

    it('an op created this turn is not marked yet (created after the advance tick)', () => {
        const op = makeOp({ started_turn: 20, phase_started_turn: 20, sector_id: RS_0 });
        expect(isOperationOpsecMarked(stateWith(op), 'rs_corps', op, 20)).toBe(false);
    });

    it('a demoted op (planning clock restored) is marked', () => {
        const op = makeOp({ started_turn: 17, phase_started_turn: 18, sector_id: RS_0 });
        expect(isOperationOpsecMarked(stateWith(op), 'rs_corps', op, 20)).toBe(true);
    });

    it('COHA-paused: marked only when an earlier tick marked it (paused clock below the turn)', () => {
        const coha = { event_flags: { coha_active: true } };
        // Created before the COHA and ticked before it: the paused clock stays below the turn.
        const ticked = makeOp({ started_turn: 15, phase_started_turn: 19, sector_id: RS_0 });
        expect(isOperationOpsecMarked(stateWith(ticked, coha), 'rs_corps', ticked, 20)).toBe(true);
        // Created the week before the COHA (after that week's tick) or during it: never ticked,
        // and the paused clock sits on the current turn.
        const neverTicked = makeOp({ started_turn: 18, phase_started_turn: 20, sector_id: RS_0 });
        expect(isOperationOpsecMarked(stateWith(neverTicked, coha), 'rs_corps', neverTicked, 20)).toBe(false);
        // Outside the COHA the same op is marked (the advance tick runs and pushes it).
        expect(isOperationOpsecMarked(stateWith(neverTicked), 'rs_corps', neverTicked, 20)).toBe(true);
    });
});

// ─── Readers: intel build-up ─────────────────────────────────────────────────

describe('intel build-up after a re-mint', () => {
    it('OFF: the engine leaves the old id, which halves the group that now holds it (pre-fix)', () => {
        setOpsecFromOpsOverride(false);
        const state = runRenumberingTicks();
        expect(state.military.opsec_sectors).toEqual([RS_0, RS_1]);
        expect(state.military.corps_command!.rs_corps!.active_operations[0]!.sector_id).toBe(RS_1);

        deriveSectorIntel(state, 11);

        // Ground A (the probe's group, now :1) is halved, and so is ground B under the leftover :0.
        expect(confidenceOf(state, RBIH_FACING_A, RS_1)).toBeCloseTo(HALVED, 10);
        expect(confidenceOf(state, RBIH_FACING_B, RS_0)).toBeCloseTo(HALVED, 10);
    });

    it('ON: no leftover id; only the op\'s re-minted current group is halved', () => {
        setOpsecFromOpsOverride(true);
        const state = runRenumberingTicks();
        expect(state.military.opsec_sectors).toBeUndefined();
        expect(getEffectiveOpsecSectors(state)).toEqual([RS_1]);

        deriveSectorIntel(state, 11);

        expect(confidenceOf(state, RBIH_FACING_A, RS_1)).toBeCloseTo(HALVED, 10);
        expect(confidenceOf(state, RBIH_FACING_B, RS_0)).toBeCloseTo(FULL, 10);
    });

    it('ON: a stale id in the stored list with no op behind it no longer halves once the op ends', () => {
        setOpsecFromOpsOverride(true);
        const state = runRenumberingTicks();
        // The op leaves planning through a path that never cleans the list (as halt/cancel do).
        state.military.corps_command!.rs_corps!.active_operations[0]!.phase = 'recovery';

        deriveSectorIntel(state, 11);

        expect(getEffectiveOpsecSectors(state)).toEqual([]);
        expect(confidenceOf(state, RBIH_FACING_A, RS_1)).toBeCloseTo(FULL, 10);
        expect(confidenceOf(state, RBIH_FACING_B, RS_0)).toBeCloseTo(FULL, 10);
    });

    it('ON: a player-marked id still halves', () => {
        setOpsecFromOpsOverride(true);
        const state = runRenumberingTicks();
        state.military.opsec_sectors = [RS_0]; // the IPC toggle's write

        deriveSectorIntel(state, 11);

        expect(getEffectiveOpsecSectors(state)).toEqual([RS_0, RS_1]);
        expect(confidenceOf(state, RBIH_FACING_A, RS_1)).toBeCloseTo(HALVED, 10);
        expect(confidenceOf(state, RBIH_FACING_B, RS_0)).toBeCloseTo(HALVED, 10);
    });

    it('OFF readers return the stored list itself, in its own order', () => {
        setOpsecFromOpsOverride(false);
        const state = runRenumberingTicks();
        state.military.opsec_sectors = [RS_1, 'sector:rs_corps:9', RS_0];
        const stored = state.military.opsec_sectors;
        expect(getEffectiveOpsecSectors(state)).toBe(stored);
        expect(isSectorUnderOpsec(state, 'sector:rs_corps:9')).toBe(true);
        delete state.military.opsec_sectors;
        expect(getEffectiveOpsecSectors(state)).toEqual([]);
        expect(isSectorUnderOpsec(state, RS_1)).toBe(false);
    });
});

// ─── Engine writes ───────────────────────────────────────────────────────────

describe('engine writes on military.opsec_sectors', () => {
    it('planning tick: OFF pushes the op\'s id; ON writes nothing', () => {
        setOpsecFromOpsOverride(false);
        const off = makeRenumberingState();
        advanceSectorOffensives(off, null);
        expect(off.military.opsec_sectors).toEqual([RS_0]);

        setOpsecFromOpsOverride(true);
        const on = makeRenumberingState();
        advanceSectorOffensives(on, null);
        expect(on.military.opsec_sectors).toBeUndefined();
        expect(on.military.corps_command!.rs_corps!.active_operations[0]!.phase).toBe('planning');
        expect(getDerivedOpsecSectorIds(on)).toEqual([RS_0]);
    });

    function makeLaunchingProbeState(): GameState {
        const state = makeRenumberingState();
        const op = state.military.corps_command!.rs_corps!.active_operations[0]!;
        op.phase_started_turn = 9; // elapsed 1: the probe launches this tick
        state.military.opsec_sectors = [RS_0, 'player:mark'];
        return state;
    }

    it('launch: OFF removes the op\'s id; ON leaves the stored list alone', () => {
        setOpsecFromOpsOverride(false);
        const off = makeLaunchingProbeState();
        advanceSectorOffensives(off, null);
        expect(off.military.corps_command!.rs_corps!.active_operations[0]!.phase).toBe('execution');
        expect(off.military.opsec_sectors).toEqual(['player:mark']);

        setOpsecFromOpsOverride(true);
        const on = makeLaunchingProbeState();
        advanceSectorOffensives(on, null);
        expect(on.military.corps_command!.rs_corps!.active_operations[0]!.phase).toBe('execution');
        expect(on.military.opsec_sectors).toEqual([RS_0, 'player:mark']);
        expect(getDerivedOpsecSectorIds(on)).toEqual([]);
    });

    function makeOrphanState(): GameState {
        const state = makeRenumberingState();
        const op = state.military.corps_command!.rs_corps!.active_operations[0]!;
        op.objectives = ['op:nowhere'];
        op.staging_osid = 'op:nowhere';
        op.sector_id = 'sector:rs_corps:gone';
        state.military.opsec_sectors = ['sector:rs_corps:gone', 'player:mark'];
        return state;
    }

    it('recovery (beginRecovery): OFF removes the op\'s id; ON leaves the stored list alone', () => {
        setOpsecFromOpsOverride(false);
        const off = makeOrphanState();
        advanceSectorOffensives(off, null);
        expect(off.military.corps_command!.rs_corps!.active_operations[0]!.phase).toBe('recovery');
        expect(off.military.opsec_sectors).toEqual(['player:mark']);

        setOpsecFromOpsOverride(true);
        const on = makeOrphanState();
        advanceSectorOffensives(on, null);
        expect(on.military.corps_command!.rs_corps!.active_operations[0]!.phase).toBe('recovery');
        expect(on.military.opsec_sectors).toEqual(['sector:rs_corps:gone', 'player:mark']);
    });

    function makeDemotionState(): GameState {
        return {
            meta: { turn: 20, phase: 'war' },
            military: {
                formations: {
                    rbih_corps: { id: 'rbih_corps', faction: 'RBiH', kind: 'corps', status: 'active' },
                    b1: makeBrigade('b1', 'RBiH', 'rbih_corps', 'op:rbih:a'),
                },
                corps_front_sectors: { [RBIH_FACING_A]: makeSector(RBIH_FACING_A, 'rbih_corps', 'RBiH', ['eA'], ['op:rbih:a'], ['op:rs:a']) },
                corps_command: {
                    rbih_corps: makeCommand([makeOp({
                        name: 'Paper Launch',
                        type: 'sector_attack',
                        phase: 'execution',
                        started_turn: 17,
                        phase_started_turn: 20,
                        planning_phase_started_turn: 18,
                        participating_brigades: ['b1'],
                        objectives: ['op:rs:a'],
                        sector_id: RBIH_FACING_A,
                    })]),
                },
            },
        } as unknown as GameState;
    }

    it('launch demotion: OFF re-adds the op\'s id; ON writes nothing and derives the mark', () => {
        setOpsecFromOpsOverride(false);
        const off = makeDemotionState();
        expect(confirmLaunchedOperationOrders(off, ['RBiH']).demoted).toHaveLength(1);
        expect(off.military.opsec_sectors).toEqual([RBIH_FACING_A]);

        setOpsecFromOpsOverride(true);
        const on = makeDemotionState();
        expect(confirmLaunchedOperationOrders(on, ['RBiH']).demoted).toHaveLength(1);
        expect(on.military.opsec_sectors).toBeUndefined();
        expect(getEffectiveOpsecSectors(on)).toEqual([RBIH_FACING_A]);
    });
});

// ─── Readers: cohesion and combat ────────────────────────────────────────────

describe('cohesion drift and combat read the effective set', () => {
    function makeCohesionState(withOp: boolean, stored?: string[]): GameState {
        return {
            schema_version: CURRENT_SCHEMA_VERSION,
            meta: { turn: 1, phase: 'war', seed: 'opsec-cohesion' } as any,
            factions: [
                { id: 'RBiH', profile: { authority: 10, legitimacy: 10, control: 10, logistics: 10, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] },
            ],
            military: {
                formations: { rbih_1: makeBrigade('rbih_1', 'RBiH', 'rbih_corps', 'op:rbih:a', 60) },
                militia_pools: {},
                corps_front_sectors: {
                    secure_sector: makeSector('secure_sector', 'rbih_corps', 'RBiH', ['e1'], ['op:rbih:a'], ['op:rs:b']),
                },
                ...(withOp ? {
                    corps_command: {
                        rbih_corps: makeCommand([makeOp({ started_turn: 0, phase_started_turn: 0, sector_id: 'secure_sector' })]),
                    },
                } : {}),
                ...(stored ? { opsec_sectors: stored } : {}),
            } as any,
            political: { enclave_resilience: {} } as any,
            displacement: {} as any,
        } as unknown as GameState;
    }

    function cohesionAfter(state: GameState): number {
        runCohesionDrift(state, []);
        return state.military.formations.rbih_1!.cohesion ?? Number.NaN;
    }

    it('OFF: a stored id halves drift with or without an op; no stored id, no halving', () => {
        setOpsecFromOpsOverride(false);
        const halved = cohesionAfter(makeCohesionState(false, ['secure_sector']));
        const full = cohesionAfter(makeCohesionState(true));
        expect(halved).toBe(60.2);
        expect(full).toBeGreaterThan(halved);
    });

    it('ON: the planning op halves drift, a player mark halves drift, nothing else does', () => {
        setOpsecFromOpsOverride(true);
        expect(cohesionAfter(makeCohesionState(true))).toBe(60.2);
        expect(cohesionAfter(makeCohesionState(false, ['secure_sector']))).toBe(60.2);
        expect(cohesionAfter(makeCohesionState(false))).toBeGreaterThan(60.2);
    });

    function makeBattleState(defenderOp: boolean, stored?: string[]) {
        const formation = (id: string, faction: FactionId, kind: 'brigade' | 'corps', osid: string, o: Partial<FormationState> = {}) => ({
            id, name: id, faction, kind, status: 'active', personnel: 5000, cohesion: 80, morale: 80, experience: 0.5,
            location_osid: osid, posture: 'attack',
            composition: {
                infantry: 2000, tanks: 20, artillery: 15, aa_systems: 3,
                tank_condition: { operational: 0.9, degraded: 0.08, non_operational: 0.02 },
                artillery_condition: { operational: 0.9, degraded: 0.08, non_operational: 0.02 },
            },
            ...o,
        }) as FormationState;
        const sub = (id: string, enemy: string[], friendly: string[], edges: string[]) => ({
            sub_segment_id: id, edge_ids: edges, enemy_osids: enemy, friendly_osids: friendly, primary_brigade_ids: [], length_edges: edges.length,
        });
        const sector = (id: string, corpsId: string, faction: FactionId, brigadeIds: string[], subs: ReturnType<typeof sub>[]) => ({
            sector_id: id, corps_id: corpsId, faction, opposing_factions: [], edge_ids: subs.flatMap((s) => s.edge_ids), sub_segments: subs,
            length_edges: subs.length, territory_osids: subs.flatMap((s) => s.friendly_osids), assigned_brigade_ids: brigadeIds,
            reserve_brigade_ids: [], density: brigadeIds.length, threat_ratio: 1, defensive_power: 100, sector_stance: 'defend', stance_source: 'bot',
        });
        const attackerOp = makeOp({
            name: 'test_op', phase: 'execution', started_turn: 3, phase_started_turn: 3,
            participating_brigades: ['brig_rs_1'], objectives: ['op:rbih:target'], sector_id: 'sector:vrs_1st:0',
            objective_capture_count: 0, attack_attempt_count: 0,
        });
        const state = {
            meta: { turn: 5, phase: 'war', seed: 'opsec-battle', scenario_start_date: { year: 1992, month: 4, day: 6 } },
            factions: [{ id: 'RS' }, { id: 'RBiH' }],
            political: {
                political_controllers: { 'op:rs:staging': 'RS', 'op:rs:hq': 'RS', 'op:rbih:target': 'RBiH', 'op:rbih:hq': 'RBiH' },
                control_events: [],
            },
            military: {
                formations: {
                    vrs_1st: formation('vrs_1st', 'RS', 'corps', 'op:rs:hq'),
                    rbih_corps: formation('rbih_corps', 'RBiH', 'corps', 'op:rbih:hq'),
                    brig_rs_1: formation('brig_rs_1', 'RS', 'brigade', 'op:rs:staging', { corps_id: 'vrs_1st', experience: 0.7 }),
                    brig_rbih_1: formation('brig_rbih_1', 'RBiH', 'brigade', 'op:rbih:target', {
                        corps_id: 'rbih_corps', personnel: 3000, cohesion: 30, morale: 30, experience: 0.1,
                    }),
                },
                corps_command: {
                    vrs_1st: makeCommand([attackerOp]),
                    ...(defenderOp ? {
                        rbih_corps: makeCommand([makeOp({ name: 'Hold', started_turn: 2, phase_started_turn: 2, sector_id: 'sector:rbih_defense:0' })]),
                    } : {}),
                },
                corps_front_sectors: {
                    'sector:vrs_1st:0': sector('sector:vrs_1st:0', 'vrs_1st', 'RS', ['brig_rs_1'], [sub('sub:a', ['op:rbih:target'], ['op:rs:staging'], ['e1'])]),
                    'sector:rbih_defense:0': sector('sector:rbih_defense:0', 'rbih_corps', 'RBiH', ['brig_rbih_1'], [sub('sub:d', ['op:rs:staging'], ['op:rbih:target'], ['e1'])]),
                },
                brigade_attack_orders: { brig_rs_1: 'op:rbih:target' },
                casualty_ledger: initializeCasualtyLedger(['RS', 'RBiH']),
                sector_intel: {
                    'sector:vrs_1st:0': [{
                        ...intelRecord('sector:rbih_defense:0', 0),
                        enemy_faction: 'RBiH',
                        enemy_corps_id: 'rbih_corps',
                        osid_confidence: [{ osid: 'op:rbih:target', confidence: 0, sources: ['passive_contact'] }],
                        last_updated_turn: 5,
                    }],
                },
                ...(stored ? { opsec_sectors: stored } : {}),
            },
            displacement: {},
        } as unknown as GameState;
        const edges: EdgeRecord[] = [{ edge_id: 'e1', a: 'op:rs:staging', b: 'op:rbih:target' } as EdgeRecord];
        return { state, edges };
    }

    function battleLabels(defenderOp: boolean, stored?: string[]): readonly string[] {
        const { state, edges } = makeBattleState(defenderOp, stored);
        const report = resolveAttackOrdersOsid(state, edges, new Map<string, string[]>());
        return report.battles[0]!.execution_friction?.labels ?? [];
    }

    it('OFF: a stored id with no op behind it gives the defender OPSEC (pre-fix)', () => {
        setOpsecFromOpsOverride(false);
        expect(battleLabels(false, ['sector:rbih_defense:0'])).toContain('defender_opsec');
        expect(battleLabels(true)).not.toContain('defender_opsec');
    });

    it('ON: the defender\'s planning op or a player mark gives OPSEC; a bare stored-less group does not', () => {
        setOpsecFromOpsOverride(true);
        expect(battleLabels(true)).toContain('defender_opsec');
        expect(battleLabels(false, ['sector:rbih_defense:0'])).toContain('defender_opsec');
        expect(battleLabels(false)).not.toContain('defender_opsec');
    });
});

// ─── Determinism and trace ───────────────────────────────────────────────────

describe('determinism and trace', () => {
    function makeMultiCorpsState(corpsOrder: string[], stored: string[]): GameState {
        const sectors: Record<string, CorpsFrontSector> = {};
        const command: Record<string, unknown> = {};
        for (const corpsId of corpsOrder) {
            for (const n of [0, 1, 10, 2]) {
                const id = `sector:${corpsId}:${n}`;
                sectors[id] = makeSector(id, corpsId, 'RS', [`e:${corpsId}:${n}`], [], []);
            }
            command[corpsId] = makeCommand([
                makeOp({ name: `${corpsId} b`, started_turn: 3, phase_started_turn: 3, sector_id: `sector:${corpsId}:10` }),
                makeOp({ name: `${corpsId} a`, type: 'probe', started_turn: 3, phase_started_turn: 3, sector_id: `sector:${corpsId}:2` }),
                makeOp({ name: `${corpsId} same`, type: 'feint', started_turn: 3, phase_started_turn: 3, sector_id: `sector:${corpsId}:2` }),
            ]);
        }
        return {
            meta: { turn: 5, phase: 'war' },
            military: { formations: {}, corps_front_sectors: sectors, corps_command: command, opsec_sectors: stored },
        } as unknown as GameState;
    }

    it('ON output is unique and strictCompare-sorted, independent of corps and stored order', () => {
        setOpsecFromOpsOverride(true);
        const a = makeMultiCorpsState(['zeta_corps', 'alpha_corps'], ['sector:alpha_corps:1', 'sector:zeta_corps:2']);
        const b = makeMultiCorpsState(['alpha_corps', 'zeta_corps'], ['sector:zeta_corps:2', 'sector:alpha_corps:1']);
        const expected = [
            'sector:alpha_corps:1',
            'sector:alpha_corps:10',
            'sector:alpha_corps:2',
            'sector:zeta_corps:10',
            'sector:zeta_corps:2',
        ];
        expect(getEffectiveOpsecSectors(a)).toEqual(expected);
        expect(getEffectiveOpsecSectors(b)).toEqual(expected);
        expect(collectOperationOpsecMarks(a).map((m) => m.operation_id))
            .toEqual(collectOperationOpsecMarks(b).map((m) => m.operation_id));
        expect(collectOperationOpsecMarks(a)[0]!.operation_id).toBe('alpha_corps:alpha_corps_b:t3');
    });

    it('trace prints [OPS] once and [OPSB] per halved pair in either mode, and never changes state', () => {
        setOpsecFromOpsOverride(false);
        const plain = runRenumberingTicks();
        deriveSectorIntel(plain, 11);

        process.env[TRACE_ENV] = '1';
        const lines: string[] = [];
        vi.spyOn(console, 'log').mockImplementation((line: unknown) => { lines.push(String(line)); });
        const traced = runRenumberingTicks();
        deriveSectorIntel(traced, 11);

        expect(JSON.stringify(traced)).toBe(JSON.stringify(plain));
        const summary = lines.filter((l) => l.startsWith('[OPS] '));
        expect(summary).toEqual([
            '[OPS] t=11 mode=OFF stored=2 stored_stale=0 stored_live_without_op=1 derived=1 effective=2',
        ]);
        const pairs = lines.filter((l) => l.startsWith('[OPSB] '));
        expect(pairs).toHaveLength(2);
        expect(pairs[0]).toContain(`pair=${RBIH_FACING_A}->${RS_1} group=${RS_1} op=rs_corps:Probe_A:t9 halved=yes`);
        expect(pairs[1]).toContain(`pair=${RBIH_FACING_B}->${RS_0} group=${RS_0} op=none halved=yes`);
        expect(pairs[1]).toContain('conf_before=0.5000');

        lines.length = 0;
        setOpsecFromOpsOverride(true);
        const on = runRenumberingTicks();
        on.military.opsec_sectors = ['sector:rs_corps:9'];
        deriveSectorIntel(on, 11);
        expect(lines.filter((l) => l.startsWith('[OPS] '))).toEqual([
            '[OPS] t=11 mode=ON stored=1 stored_stale=1 stored_live_without_op=0 derived=1 effective=2',
        ]);
        expect(lines.filter((l) => l.startsWith('[OPSB] '))).toHaveLength(1);
    });

    it('trace is silent without the env and beginOpsecBuildupTrace returns null', () => {
        const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
        const state = runRenumberingTicks();
        expect(beginOpsecBuildupTrace(state, 11)).toBeNull();
        deriveSectorIntel(state, 11);
        expect(spy.mock.calls.filter((c) => String(c[0]).startsWith('[OPS'))).toHaveLength(0);
    });
});
