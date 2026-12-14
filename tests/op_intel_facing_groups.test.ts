/**
 * OP-SECTOR-INTEL-MISMATCH (§676) behind AWWV_OP_INTEL_FACING_GROUPS (default ON since §679; '0'/'false'/'off'/'no' restore OFF).
 *
 * (a) gate: read = max(legacy, facing), facing = MAX over current records of pairs (host-corps
 *     group, enemy group holding an objective) that share a front edge. Read-only.
 * (b) probe credit: ONE own group (op group if it faces the target group; else opposite the target
 *     cell, most shared edges, lowest stable key, lowest id); none facing => no write, gain 0.
 *
 * Fixture shape (Mistral 2): host corps `hvo_tg` (HRHB). The op group A faces only the 1st Krajina
 * group E1 (no objective); siblings face the 2nd Krajina group E2, which holds the objective.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
    CorpsFrontSector,
    CorpsFrontSubSegment,
    CorpsOperation,
    FormationState,
    GameState,
} from '../src/state/game_state.js';
import {
    autoResolveProbe,
    getOperationIntelConfidence,
    resolveActiveProbe,
    tickPreparation,
    COUNTER_PROBE_CONFIDENCE_GAIN,
} from '../src/sim/combat/operation_preparation.js';
import {
    getOpIntelFacingGroupsMode,
    isOpIntelFacingGateEnabled,
    isOpIntelFacingProbeEnabled,
    setOpIntelFacingGroupsOverride,
} from '../src/sim/combat/op_intel_facing_groups.js';
import { findCurrentSectorIntelRecord, stableSectorKey } from '../src/sim/combat/sector_intel.js';

const ENV = 'AWWV_OP_INTEL_FACING_GROUPS';
const TRACE_ENV = 'AWWV_OP_INTEL_FACING_GROUPS_TRACE';
const HOST = 'hvo_tg';
const OBJ = 'obj:drvar';

const A = 'sector:hvo_tg:3'; // op group, faces E1 only
const B = 'sector:hvo_tg:1'; // faces E2
const C = 'sector:hvo_tg:2'; // faces nothing objective-related
const D = 'sector:hvo_cb:0'; // other HRHB corps, faces E2
const E1 = 'sector:vrs_1k:0'; // RS, no objective
const E2 = 'sector:vrs_2k:0'; // RS, holds OBJ

function restoreEnv(name: string, value: string | undefined): void {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
}

const savedEnv = process.env[ENV];
const savedTraceEnv = process.env[TRACE_ENV];

afterEach(() => {
    setOpIntelFacingGroupsOverride(null);
    restoreEnv(ENV, savedEnv);
    restoreEnv(TRACE_ENV, savedTraceEnv);
    vi.restoreAllMocks();
});

function makeState(): GameState {
    return {
        meta: { turn: 176, phase: 'war' },
        political: { political_controllers: { [OBJ]: 'RS' } },
        military: {
            formations: {},
            corps_command: {
                [HOST]: {
                    command_span: 5, subordinate_count: 3, og_slots: 2, active_ogs: [],
                    corps_exhaustion: 10, stance: 'offensive', active_operations: [],
                },
            },
            corps_front_sectors: {},
            sector_intel: {},
            named_officers: {},
            named_officer_data: [],
        },
        factions: {},
        population: { byMunicipality: {} },
        displacement: {},
    } as unknown as GameState;
}

function sub(edgeIds: string[], friendly: string[], enemy: string[]): CorpsFrontSubSegment {
    return {
        sub_segment_id: `subseg:${edgeIds[0]}`,
        edge_ids: edgeIds,
        friendly_osids: friendly,
        enemy_osids: enemy,
        length_edges: edgeIds.length,
        primary_brigade_ids: [],
    };
}

function addSector(
    state: GameState,
    sectorId: string,
    corpsId: string,
    faction: 'RS' | 'HRHB' | 'RBiH',
    edgeIds: string[],
    territory: string[] = [],
    subSegments: CorpsFrontSubSegment[] = [],
): CorpsFrontSector {
    const sector: CorpsFrontSector = {
        sector_id: sectorId,
        corps_id: corpsId,
        faction,
        opposing_factions: [faction === 'RS' ? 'HRHB' : 'RS'],
        edge_ids: edgeIds,
        sub_segments: subSegments,
        length_edges: edgeIds.length,
        territory_osids: territory,
        assigned_brigade_ids: [],
        reserve_brigade_ids: [],
        density: 0,
        threat_ratio: 0,
        defensive_power: 0,
        sector_stance: 'defend',
        stance_source: 'bot',
    };
    state.military.corps_front_sectors![sectorId] = sector;
    return sector;
}

/** A keyed record in bucket `bucket` (default: the own id) for the pair (own, enemy). */
function addRecord(state: GameState, ownId: string, enemyId: string, confidence: number, bucket?: string): void {
    const sectors = state.military.corps_front_sectors!;
    const own = sectors[ownId]!;
    const enemy = sectors[enemyId]!;
    const key = bucket ?? ownId;
    const intel = state.military.sector_intel ?? (state.military.sector_intel = {});
    (intel[key] ??= []).push({
        enemy_sector_id: enemyId,
        enemy_faction: enemy.faction,
        enemy_corps_id: enemy.corps_id,
        front_edge_count: 1,
        strength_category: 'moderate',
        posture_observed: 'defensive',
        offensive_signs: false,
        confidence,
        turns_in_contact: 3,
        visible_brigade_ids: [],
        last_updated_turn: 175,
        own_stable_key: stableSectorKey(own),
        enemy_stable_key: stableSectorKey(enemy),
    });
}

function makeOp(overrides: Partial<CorpsOperation> = {}): CorpsOperation {
    return {
        name: 'Operation Mistral 2',
        type: 'sector_attack',
        phase: 'planning',
        started_turn: 170,
        phase_started_turn: 170,
        participating_brigades: ['bde_1', 'bde_2'],
        sector_id: A,
        objectives: [OBJ],
        supply_readiness: 0.9,
        momentum: 0,
        failure_count: 0,
        consecutive_failures_on_current: 0,
        attack_attempt_count: 0,
        objective_capture_count: 0,
        movement_only_execution_turns: 0,
        idle_execution_turn_streak: 0,
        ...overrides,
    } as CorpsOperation;
}

function probe(target = OBJ): CorpsOperation['active_probe'] {
    return { target_osid: target, brigade_ids: ['bde_1'], started_turn: 175, resolved: false };
}

/**
 * Base: A faces E1 (e:a1). B faces E2 (e:b1). C faces E2's neighbour F only. D (other corps)
 * faces E2 (e:d1). E2 holds OBJ.
 */
function baseState(): GameState {
    const state = makeState();
    addSector(state, A, HOST, 'HRHB', ['e:a1']);
    addSector(state, B, HOST, 'HRHB', ['e:b1']);
    addSector(state, C, HOST, 'HRHB', ['e:c1']);
    addSector(state, D, 'hvo_cb', 'HRHB', ['e:d1']);
    addSector(state, E1, 'vrs_1k', 'RS', ['e:a1'], ['osid:1k']);
    addSector(state, E2, 'vrs_2k', 'RS', ['e:b1', 'e:d1', 'e:b2'], [OBJ]);
    addSector(state, 'sector:vrs_2k:1', 'vrs_2k', 'RS', ['e:c1'], ['osid:f']);
    return state;
}

const snapshot = (state: GameState): string => JSON.stringify(state);

// ═══════════════════════════════════════════════════════════════════════════
// Flag parsing
// ═══════════════════════════════════════════════════════════════════════════

describe('AWWV_OP_INTEL_FACING_GROUPS parsing', () => {
    it.each([
        [undefined, 'both'],
        ['', 'both'],
        ['0', 'off'],
        ['off', 'off'],
        [' OFF ', 'off'],
        ['false', 'off'],
        ['no', 'off'],
        ['1', 'both'],
        ['both', 'both'],
        [' Both ', 'both'],
        ['gate', 'gate'],
        ['probe', 'probe'],
        ['true', 'both'],
        ['yes', 'both'],
    ] as const)('env %j => %s', (raw, mode) => {
        restoreEnv(ENV, raw);
        expect(getOpIntelFacingGroupsMode()).toBe(mode);
    });

    it('sub-modes switch only their own part', () => {
        setOpIntelFacingGroupsOverride('gate');
        expect([isOpIntelFacingGateEnabled(), isOpIntelFacingProbeEnabled()]).toEqual([true, false]);
        setOpIntelFacingGroupsOverride('probe');
        expect([isOpIntelFacingGateEnabled(), isOpIntelFacingProbeEnabled()]).toEqual([false, true]);
        setOpIntelFacingGroupsOverride('both');
        expect([isOpIntelFacingGateEnabled(), isOpIntelFacingProbeEnabled()]).toEqual([true, true]);
        setOpIntelFacingGroupsOverride('off');
        expect([isOpIntelFacingGateEnabled(), isOpIntelFacingProbeEnabled()]).toEqual([false, false]);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// Flag OFF identity
// ═══════════════════════════════════════════════════════════════════════════

describe('flag OFF: legacy behaviour', () => {
    it('the gate returns the legacy op-group value (stale op-group record 0.11, sibling 0.80)', () => {
        const build = (): GameState => {
            const state = baseState();
            addRecord(state, A, E2, 0.11); // keyed, op group no longer touches E2
            addRecord(state, B, E2, 0.80);
            return state;
        };
        for (const raw of ['0', 'off', 'false', 'no']) {
            restoreEnv(ENV, raw);
            expect(getOperationIntelConfidence(build(), makeOp(), undefined, 'initial', HOST)).toBeCloseTo(0.11, 9);
        }
        for (const raw of [undefined, '']) {
            restoreEnv(ENV, raw);
            expect(getOperationIntelConfidence(build(), makeOp(), undefined, 'initial', HOST)).toBeCloseTo(0.80, 9);
        }
        setOpIntelFacingGroupsOverride('off');
        expect(getOperationIntelConfidence(build(), makeOp(), undefined, 'initial', HOST)).toBeCloseTo(0.11, 9);
        setOpIntelFacingGroupsOverride('both');
        expect(getOperationIntelConfidence(build(), makeOp(), undefined, 'initial', HOST)).toBeCloseTo(0.80, 9);
    });

    it('auto-resolve with a non-facing op group writes nothing and still stores 0.175', () => {
        restoreEnv(ENV, '0');
        const state = baseState();
        addRecord(state, B, E2, 0.40);
        const op = makeOp({ active_probe: probe() });
        const intelBefore = JSON.stringify(state.military.sector_intel);

        autoResolveProbe(state, op, 'HRHB', HOST);

        expect(op.active_probe!.resolved).toBe(true);
        expect(op.active_probe!.result_confidence_gain).toBeCloseTo(0.175, 9);
        expect(JSON.stringify(state.military.sector_intel)).toBe(intelBefore);
    });

    it("env '0' and override off give byte-identical state; env unset equals override both", () => {
        const run = (): string => {
            const state = baseState();
            state.military.formations = {
                bde_1: makeFormation('bde_1'),
                bde_2: makeFormation('bde_2'),
            };
            addRecord(state, A, E1, 0.10);
            addRecord(state, B, E2, 0.80);
            const op = makeOp({ active_probe: probe() });
            autoResolveProbe(state, op, 'HRHB', HOST);
            tickPreparation(state, op, HOST, 'HRHB', 0.9);
            return snapshot(state) + JSON.stringify(op);
        };
        restoreEnv(ENV, '0');
        const envOff = run();
        setOpIntelFacingGroupsOverride('off');
        expect(run()).toBe(envOff);
        setOpIntelFacingGroupsOverride('both');
        const on = run();
        expect(on).not.toBe(envOff);
        setOpIntelFacingGroupsOverride(null);
        restoreEnv(ENV, undefined);
        expect(run()).toBe(on);
    });

    it('no trace line is printed while the flag is OFF, even with the trace env set', () => {
        restoreEnv(ENV, '0');
        process.env[TRACE_ENV] = '1';
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        const state = baseState();
        addRecord(state, B, E2, 0.8);
        getOperationIntelConfidence(state, makeOp(), undefined, 'initial', HOST);
        autoResolveProbe(state, makeOp({ active_probe: probe() }), 'HRHB', HOST);
        expect(log.mock.calls.filter(([line]) => String(line).startsWith('[OIFG]'))).toEqual([]);
    });
});

function makeFormation(id: string): FormationState {
    return {
        id,
        faction: 'HRHB',
        name: `Brigade ${id}`,
        created_turn: 0,
        status: 'active',
        assignment: null,
        personnel: 1500,
        location_osid: 'osid:own',
        corps_id: HOST,
        equipment_class: 'light_infantry',
        cohesion: 80,
        morale: 70,
    } as FormationState;
}

// ═══════════════════════════════════════════════════════════════════════════
// Part (a): the gate
// ═══════════════════════════════════════════════════════════════════════════

describe('part (a): gate reads facing host-corps groups', () => {
    it('reads a facing sibling when the op group faces only a non-objective group', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        addRecord(state, A, E1, 0.9);
        addRecord(state, B, E2, 0.6);
        expect(getOperationIntelConfidence(state, makeOp(), undefined, 'initial', HOST)).toBeCloseTo(0.6, 9);
        setOpIntelFacingGroupsOverride('off');
        expect(getOperationIntelConfidence(state, makeOp(), undefined, 'initial', HOST)).toBe(0);
    });

    it('takes the MAX over facing groups, never the sum', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        state.military.corps_front_sectors![A]!.edge_ids = ['e:b2'];
        addRecord(state, A, E2, 0.30);
        addRecord(state, B, E2, 0.40);
        expect(getOperationIntelConfidence(state, makeOp(), undefined, 'initial', HOST)).toBeCloseTo(0.40, 9);
    });

    it('the op group without records does not short-circuit to 0 (no_records)', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        addRecord(state, B, E2, 0.5);
        expect(getOperationIntelConfidence(state, makeOp(), undefined, 'initial', HOST)).toBeCloseTo(0.5, 9);
    });

    it('ignores a keyed record of a host group that no longer shares an edge with the objective group', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        addRecord(state, C, E2, 0.9); // keys match E2, but C shares no edge with E2
        addRecord(state, B, E2, 0.3);
        expect(getOperationIntelConfidence(state, makeOp(), undefined, 'initial', HOST)).toBeCloseTo(0.3, 9);
    });

    it('ignores a facing group of another corps', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        addRecord(state, D, E2, 0.95);
        addRecord(state, B, E2, 0.2);
        expect(getOperationIntelConfidence(state, makeOp(), undefined, 'initial', HOST)).toBeCloseTo(0.2, 9);
    });

    it('ignores a record against an enemy group that holds no objective', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        state.military.corps_front_sectors![B]!.edge_ids = ['e:b1', 'e:c1'];
        state.military.corps_front_sectors![C]!.edge_ids = ['e:c9'];
        addRecord(state, B, 'sector:vrs_2k:1', 0.9); // B faces F, F holds no objective
        addRecord(state, B, E2, 0.25);
        expect(getOperationIntelConfidence(state, makeOp(), undefined, 'initial', HOST)).toBeCloseTo(0.25, 9);
    });

    it('an objective cell held by the op faction names no enemy group', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        state.political.political_controllers![OBJ] = 'HRHB';
        state.military.corps_front_sectors![B]!.territory_osids = [OBJ];
        addRecord(state, B, E2, 0.7);
        expect(getOperationIntelConfidence(state, makeOp(), undefined, 'initial', HOST)).toBe(0);
    });

    it('is independent of op.sector_id and never changes it', () => {
        setOpIntelFacingGroupsOverride('both');
        for (const sectorId of [undefined, C, 'sector:hvo_tg:stale']) {
            const state = baseState();
            addRecord(state, B, E2, 0.55);
            const op = makeOp({ sector_id: sectorId });
            expect(getOperationIntelConfidence(state, op, undefined, 'initial', HOST)).toBeCloseTo(0.55, 9);
            expect(op.sector_id).toBe(sectorId);
        }
    });

    it('counts every enemy group holding an objective cell (sorted filter, not first match)', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        addSector(state, 'sector:vrs_2k:2', 'vrs_2k', 'RS', ['e:c1'], [OBJ]); // second holder
        state.military.corps_front_sectors!['sector:vrs_2k:1']!.edge_ids = ['e:f9'];
        addRecord(state, C, 'sector:vrs_2k:2', 0.7);
        expect(getOperationIntelConfidence(state, makeOp(), undefined, 'initial', HOST)).toBeCloseTo(0.7, 9);
    });

    it('falls back to the corps whose active_operations holds the op', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        addRecord(state, B, E2, 0.45);
        const op = makeOp();
        expect(getOperationIntelConfidence(state, op)).toBe(0); // not in any corps: legacy only
        state.military.corps_command![HOST]!.active_operations = [op];
        expect(getOperationIntelConfidence(state, op)).toBeCloseTo(0.45, 9);
    });

    it('is order-free: reversed insertion and renumbered positional ids give the same read', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        addRecord(state, A, E1, 0.9);
        addRecord(state, B, E2, 0.35);
        addRecord(state, C, 'sector:vrs_2k:1', 0.8);
        const forward = getOperationIntelConfidence(state, makeOp(), undefined, 'initial', HOST);

        const renumber = (id: string): string => id.replace(/:(\d+)$/, (_m, n) => `:${Number(n) + 10}`);
        const reversed = makeState();
        for (const id of Object.keys(state.military.corps_front_sectors!).reverse()) {
            const s = state.military.corps_front_sectors![id]!;
            reversed.military.corps_front_sectors![renumber(id)] = { ...s, sector_id: renumber(id) };
        }
        for (const key of Object.keys(state.military.sector_intel!).reverse()) {
            reversed.military.sector_intel![renumber(key)] = state.military.sector_intel![key]!
                .map(rec => ({ ...rec, enemy_sector_id: renumber(rec.enemy_sector_id) }))
                .reverse();
        }
        const read = getOperationIntelConfidence(reversed, makeOp({ sector_id: renumber(A) }), undefined, 'initial', HOST);
        expect(read).toBe(forward);
        expect(read).toBeCloseTo(0.35, 9);
    });

    it('is read-only: no record is created for a facing pair without one, state is unchanged', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        state.military.corps_front_sectors![A]!.edge_ids = ['e:b2'];
        addRecord(state, B, E2, 0.3);
        const before = snapshot(state);
        getOperationIntelConfidence(state, makeOp(), undefined, 'initial', HOST);
        expect(snapshot(state)).toBe(before);
        expect(findCurrentSectorIntelRecord(state, A, E2)).toBeNull();

        const noIntel = baseState();
        delete (noIntel.military as { sector_intel?: unknown }).sector_intel;
        expect(getOperationIntelConfidence(noIntel, makeOp(), undefined, 'initial', HOST)).toBe(0);
        expect(noIntel.military.sector_intel).toBeUndefined();
    });

    it('ON >= OFF on every fixture; equal on unkeyed, no-objective and unmapped branches', () => {
        const fixtures: Array<[string, () => { state: GameState; op: CorpsOperation }]> = [
            ['sibling', () => {
                const state = baseState(); addRecord(state, A, E1, 0.9); addRecord(state, B, E2, 0.6);
                return { state, op: makeOp() };
            }],
            ['op group best', () => {
                const state = baseState();
                state.military.corps_front_sectors![A]!.edge_ids = ['e:b2'];
                addRecord(state, A, E2, 0.9); addRecord(state, B, E2, 0.6);
                return { state, op: makeOp() };
            }],
            ['stale op-group record', () => {
                const state = baseState(); addRecord(state, A, E2, 0.7); addRecord(state, B, E2, 0.2);
                return { state, op: makeOp() };
            }],
            ['unkeyed legacy record', () => {
                const state = baseState();
                addRecord(state, A, E2, 0.6);
                delete state.military.sector_intel![A]![0]!.own_stable_key;
                delete state.military.sector_intel![A]![0]!.enemy_stable_key;
                return { state, op: makeOp() };
            }],
            ['no objectives', () => {
                const state = baseState(); addRecord(state, A, E1, 0.4); addRecord(state, B, E2, 0.9);
                return { state, op: makeOp({ objectives: [] }) };
            }],
            ['unmapped objectives', () => {
                const state = baseState(); addRecord(state, A, E1, 0.4); addRecord(state, B, E2, 0.9);
                delete state.political.political_controllers![OBJ];
                return { state, op: makeOp() };
            }],
        ];
        const equalOn = new Set(['op group best', 'unkeyed legacy record', 'no objectives', 'unmapped objectives']);
        for (const [name, build] of fixtures) {
            setOpIntelFacingGroupsOverride('off');
            const offFixture = build();
            const off = getOperationIntelConfidence(offFixture.state, offFixture.op, undefined, 'initial', HOST);
            setOpIntelFacingGroupsOverride('both');
            const onFixture = build();
            const on = getOperationIntelConfidence(onFixture.state, onFixture.op, undefined, 'initial', HOST);
            expect(on, name).toBeGreaterThanOrEqual(off);
            if (equalOn.has(name)) expect(on, name).toBe(off);
        }
    });

    it('tickPreparation passes its corps: a sibling record clears the intel step', () => {
        const build = (): { state: GameState; op: CorpsOperation } => {
            const state = baseState();
            state.military.formations = { bde_1: makeFormation('bde_1'), bde_2: makeFormation('bde_2') };
            addRecord(state, B, E2, 0.8);
            // The op is not in corps_command, so only the tickPreparation corpsId names the host.
            return { state, op: makeOp({ preparation_sub_phase: 'intel_gathering', preparation_turns_elapsed: 0, preparation_max_turns: 6 }) };
        };
        setOpIntelFacingGroupsOverride('off');
        const off = build();
        const offResult = tickPreparation(off.state, off.op, HOST, 'HRHB', 0.9);
        expect(offResult.intel_confidence).toBe(0);
        expect(off.op.preparation_sub_phase).toBe('intel_gathering');

        setOpIntelFacingGroupsOverride('both');
        const on = build();
        const onResult = tickPreparation(on.state, on.op, HOST, 'HRHB', 0.9);
        expect(onResult.intel_confidence).toBeCloseTo(0.8, 9);
        expect(on.op.preparation_sub_phase).not.toBe('intel_gathering');
        expect(on.op.sector_id).toBe(A);
    });

    it('trace: one gate line with sorted pairs, only while ON with the trace env', () => {
        setOpIntelFacingGroupsOverride('both');
        process.env[TRACE_ENV] = '1';
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        const state = baseState();
        state.military.corps_front_sectors![A]!.edge_ids = ['e:b2'];
        addRecord(state, B, E2, 0.6);
        getOperationIntelConfidence(state, makeOp(), undefined, 'initial', HOST);
        const lines = log.mock.calls.map(([line]) => String(line)).filter(line => line.startsWith('[OIFG]'));
        expect(lines).toEqual([
            '[OIFG] t=176 gate op=Operation_Mistral_2@170 corps=hvo_tg legacy=0.0000 facing=0.6000 read=0.6000 '
            + 'pairs=hvo_tg|e:b1~vrs_2k|e:b1=0.6000;hvo_tg|e:b2~vrs_2k|e:b1=none',
        ]);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// Part (b): probe credit
// ═══════════════════════════════════════════════════════════════════════════

function recordConfidence(state: GameState, ownId: string, enemyId: string): number | null {
    return findCurrentSectorIntelRecord(state, ownId, enemyId)?.confidence ?? null;
}

describe('part (b): probe credit goes to one facing group', () => {
    it('op group facing the target group: credit lands on it, byte-identical to OFF (auto and linked)', () => {
        const build = (): { state: GameState; op: CorpsOperation } => {
            const state = baseState();
            state.military.corps_front_sectors![A]!.edge_ids = ['e:b2'];
            addRecord(state, A, E2, 0.2);
            addRecord(state, B, E2, 0.2);
            addRecord(state, E2, A, 0.3);
            return { state, op: makeOp({ active_probe: probe() }) };
        };
        for (const path of ['auto', 'linked'] as const) {
            const results: string[] = [];
            for (const mode of ['off', 'both'] as const) {
                setOpIntelFacingGroupsOverride(mode);
                const { state, op } = build();
                if (path === 'auto') autoResolveProbe(state, op, 'HRHB', HOST);
                else resolveActiveProbe(state, op, 'HRHB', HOST);
                results.push(snapshot(state) + JSON.stringify(op));
                expect(recordConfidence(state, A, E2)).toBeCloseTo(path === 'auto' ? 0.375 : 0.55, 9);
                expect(recordConfidence(state, B, E2)).toBeCloseTo(0.2, 9);
            }
            expect(results[1]).toBe(results[0]);
        }
    });

    it('op group not facing, one sibling faces: the sibling gets floor + gain and the gate reads it', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        const op = makeOp({ active_probe: probe() });
        autoResolveProbe(state, op, 'HRHB', HOST);
        expect(recordConfidence(state, B, E2)).toBeCloseTo(0.15 + 0.175, 9);
        expect(op.active_probe!.result_confidence_gain).toBeCloseTo(0.175, 9);
        expect(Object.keys(state.military.sector_intel!)).toEqual([B]);
        expect(getOperationIntelConfidence(state, op, undefined, 'current', HOST)).toBeCloseTo(0.325, 9);
    });

    it('tiebreak: the group opposite the target cell beats a group with more shared edges', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        state.military.corps_front_sectors![B]!.sub_segments = [sub(['e:b1'], ['osid:b'], [OBJ])];
        state.military.corps_front_sectors![C]!.edge_ids = ['e:b2', 'e:d1'];
        delete state.military.corps_front_sectors![D];
        const before = snapshot(state);
        const op = makeOp({ active_probe: probe() });
        autoResolveProbe(state, op, 'HRHB', HOST);
        expect(recordConfidence(state, B, E2)).toBeCloseTo(0.325, 9);
        expect(recordConfidence(state, C, E2)).toBeNull();
        expect(Object.keys(state.military.sector_intel!)).toEqual([B]);
        expect(snapshot(state)).not.toBe(before);
    });

    it('tiebreak: with no group opposite, most shared edges wins', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        state.military.corps_front_sectors![C]!.edge_ids = ['e:b2', 'e:d1'];
        delete state.military.corps_front_sectors![D];
        autoResolveProbe(state, makeOp({ active_probe: probe() }), 'HRHB', HOST);
        expect(recordConfidence(state, C, E2)).toBeCloseTo(0.325, 9);
        expect(recordConfidence(state, B, E2)).toBeNull();
        expect(Object.keys(state.military.sector_intel!)).toEqual([C]);
    });

    it('tiebreak: equal edges, lowest stable key wins even when positional id order disagrees', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        delete state.military.corps_front_sectors![B];
        delete state.military.corps_front_sectors![C];
        // ':10' sorts before ':9' as an id; its stable key (min edge e:b2) sorts after e:b1.
        addSector(state, 'sector:hvo_tg:10', HOST, 'HRHB', ['e:b2']);
        addSector(state, 'sector:hvo_tg:9', HOST, 'HRHB', ['e:b1']);
        autoResolveProbe(state, makeOp({ active_probe: probe() }), 'HRHB', HOST);
        expect(recordConfidence(state, 'sector:hvo_tg:9', E2)).toBeCloseTo(0.325, 9);
        expect(recordConfidence(state, 'sector:hvo_tg:10', E2)).toBeNull();
        expect(Object.keys(state.military.sector_intel!)).toEqual(['sector:hvo_tg:9']);
    });

    it('tiebreak backstop: equal stable keys fall to the lowest group id', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        delete state.military.corps_front_sectors![C];
        addSector(state, 'sector:hvo_tg:0', HOST, 'HRHB', ['e:b1']); // same key as B
        autoResolveProbe(state, makeOp({ active_probe: probe() }), 'HRHB', HOST);
        expect(Object.keys(state.military.sector_intel!)).toEqual(['sector:hvo_tg:0']);
    });

    it('a credit is stable across renumbering: two turns with re-minted ids build one record', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        autoResolveProbe(state, makeOp({ active_probe: probe() }), 'HRHB', HOST);
        // Next turn: same content, ids re-minted.
        const sectors = state.military.corps_front_sectors!;
        const b = sectors[B]!;
        delete sectors[B];
        sectors['sector:hvo_tg:7'] = { ...b, sector_id: 'sector:hvo_tg:7' };
        autoResolveProbe(state, makeOp({ active_probe: probe() }), 'HRHB', HOST);
        expect(recordConfidence(state, 'sector:hvo_tg:7', E2)).toBeCloseTo(0.15 + 2 * 0.175, 9);
        expect(state.military.sector_intel![B]).toHaveLength(1);
    });

    it('no host group faces the target group: no write, gain 0 (auto and linked)', () => {
        setOpIntelFacingGroupsOverride('both');
        for (const path of ['auto', 'linked'] as const) {
            const state = baseState();
            delete state.military.corps_front_sectors![B];
            addRecord(state, A, E1, 0.4);
            const before = JSON.stringify(state.military.sector_intel);
            const op = makeOp({ active_probe: probe() });
            if (path === 'auto') autoResolveProbe(state, op, 'HRHB', HOST);
            else resolveActiveProbe(state, op, 'HRHB', HOST);
            expect(JSON.stringify(state.military.sector_intel), path).toBe(before);
            expect(op.active_probe!.resolved).toBe(true);
            expect(op.active_probe!.result_confidence_gain, path).toBe(0);
        }
    });

    it('target cell held by two enemy groups: no credit, gain 0 ON (0.175 OFF)', () => {
        const build = (): { state: GameState; op: CorpsOperation } => {
            const state = baseState();
            addSector(state, 'sector:vrs_2k:2', 'vrs_2k', 'RS', ['e:x9'], [OBJ]);
            return { state, op: makeOp({ sector_id: B, active_probe: probe() }) };
        };
        setOpIntelFacingGroupsOverride('off');
        const off = build();
        autoResolveProbe(off.state, off.op, 'HRHB', HOST);
        expect(off.op.active_probe!.result_confidence_gain).toBeCloseTo(0.175, 9);
        expect(off.state.military.sector_intel).toEqual({});

        setOpIntelFacingGroupsOverride('both');
        const on = build();
        autoResolveProbe(on.state, on.op, 'HRHB', HOST);
        expect(on.op.active_probe!.result_confidence_gain).toBe(0);
        expect(on.state.military.sector_intel).toEqual({});
    });

    it('linked path: the same sibling is credited and the counter-probe lands on (target group -> sibling)', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        const op = makeOp({ active_probe: probe() });
        state.military.corps_command![HOST]!.active_operations = [op];
        resolveActiveProbe(state, op, 'HRHB', HOST);

        expect(op.active_probe!.result_confidence_gain).toBeCloseTo(0.35, 9);
        expect(recordConfidence(state, B, E2)).toBeCloseTo(0.15 + 0.35, 9);
        const counter = findCurrentSectorIntelRecord(state, E2, B);
        expect(counter?.confidence).toBeCloseTo(0.30 + COUNTER_PROBE_CONFIDENCE_GAIN, 9);
        expect(counter?.offensive_signs).toBe(true);
        expect(Object.keys(state.military.sector_intel!).sort()).toEqual([B, E2].sort());
        expect(state.military.corps_command![HOST]!.corps_exhaustion).toBe(15);

        // OFF: the op group does not face E2, so neither credit nor counter-probe lands.
        setOpIntelFacingGroupsOverride('off');
        const offState = baseState();
        const offOp = makeOp({ active_probe: probe() });
        resolveActiveProbe(offState, offOp, 'HRHB', HOST);
        expect(offState.military.sector_intel).toEqual({});
        expect(offOp.active_probe!.result_confidence_gain).toBeCloseTo(0.35, 9);
    });

    it('auto-resolve without a corps id falls back to the host corps', () => {
        setOpIntelFacingGroupsOverride('both');
        const state = baseState();
        const op = makeOp({ active_probe: probe() });
        state.military.corps_command![HOST]!.active_operations = [op];
        autoResolveProbe(state, op, 'HRHB');
        expect(recordConfidence(state, B, E2)).toBeCloseTo(0.325, 9);
    });

    it('trace: one probe line per credit', () => {
        setOpIntelFacingGroupsOverride('both');
        process.env[TRACE_ENV] = '1';
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        const state = baseState();
        autoResolveProbe(state, makeOp({ active_probe: probe() }), 'HRHB', HOST);
        const lines = log.mock.calls.map(([line]) => String(line)).filter(line => line.startsWith('[OIFG]'));
        expect(lines).toEqual([
            '[OIFG] t=176 probe op=Operation_Mistral_2@170 target=obj:drvar enemy=vrs_2k|e:b1 op_group_faces=0 '
            + 'chosen=hvo_tg|e:b1 candidates=1 gain=0.1750 landed=1',
        ]);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// Sub-modes
// ═══════════════════════════════════════════════════════════════════════════

describe('sub-modes enable only their own part', () => {
    it("'gate': the gate reads siblings, the probe keeps the legacy pair (no credit, 0.175)", () => {
        setOpIntelFacingGroupsOverride('gate');
        const state = baseState();
        addRecord(state, B, E2, 0.6);
        expect(getOperationIntelConfidence(state, makeOp(), undefined, 'initial', HOST)).toBeCloseTo(0.6, 9);
        const op = makeOp({ active_probe: probe() });
        const before = JSON.stringify(state.military.sector_intel);
        autoResolveProbe(state, op, 'HRHB', HOST);
        expect(op.active_probe!.result_confidence_gain).toBeCloseTo(0.175, 9);
        expect(JSON.stringify(state.military.sector_intel)).toBe(before);
    });

    it("'probe': the probe credits the sibling, the gate keeps the legacy read", () => {
        setOpIntelFacingGroupsOverride('probe');
        const state = baseState();
        const op = makeOp({ active_probe: probe() });
        autoResolveProbe(state, op, 'HRHB', HOST);
        expect(recordConfidence(state, B, E2)).toBeCloseTo(0.325, 9);
        expect(getOperationIntelConfidence(state, op, undefined, 'current', HOST)).toBe(0);
    });
});
