/**
 * MILITIA-CAS-OP-ATTRIBUTION (defect fix, built default OFF per §205.4; default ON since §681).
 *
 * Under E1 (RESERVE_CASUALTY_SHARE_BY_WEIGHT) the part of the defender bill no off-cell
 * reserve pays is booked to the cell's militia and is included in the battle record's
 * `defender_casualties`. Operation casualty attribution handed the whole total to the lead
 * defender, so its operation was charged the militia's losses.
 *
 * Pinned here:
 * - the flag parse table (default ON; '0' / 'false' / 'off' / 'no' restore OFF);
 * - OFF: the lead defender's operation is charged the full total (pre-fix behaviour) and the
 *   battle record carries no new field;
 * - ON: the defender side's suffered attribution excludes the militia part, the attacker's
 *   inflicted stays the full total, and the record carries the militia part;
 * - a zero-militia battle is identical in both modes;
 * - the `[MCA]` trace prints in both modes and never changes state.
 *
 * Deterministic: fixed turn, no randomness, no wall clock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveAttackOrdersOsid } from '../src/sim/combat/attack_resolution_osid.js';
import type { AttackResolutionOsidReport } from '../src/sim/combat/attack_resolution_osid.js';
import { attributeOperationCasualties } from '../src/sim/combat/operation_casualty_attribution.js';
import {
    isMilitiaCasOpAttributionEnabled,
    militiaCasualtyRecordFields,
    parseMilitiaCasOpAttributionEnv,
    setMilitiaCasOpAttributionOverride,
} from '../src/sim/combat/militia_cas_op_attribution.js';
import { RESERVE_CASUALTY_SHARE_BY_WEIGHT } from '../src/sim/combat/bot_constants.js';
import { KIA_FRACTION, WIA_FRACTION } from '../src/sim/combat/attack_casualty_distribution.js';
import {
    initializeCasualtyLedger,
    resetCasualtyRealismFractionOverride,
    setCasualtyRealismFractionOverride,
} from '../src/state/casualty_ledger.js';
import type {
    CorpsFrontSector,
    CorpsOperation,
    FactionId,
    FormationState,
    GameState,
} from '../src/state/game_state.js';
import type { EdgeRecord } from '../src/map/settlements.js';

type Battle = AttackResolutionOsidReport['battles'][number];

const TARGET_OSID = 'op:gorazde:gorazde_2';
const RESERVE_OSID = 'op:gorazde:gorazde_1';
const STAGING_OSID = 'op:rs:staging';
const ENV = 'AWWV_MILITIA_CAS_OP_ATTRIBUTION';
const TRACE_ENV = 'AWWV_MILITIA_CAS_OP_ATTRIBUTION_TRACE';

let savedEnv: string | undefined;
let savedTraceEnv: string | undefined;

beforeEach(() => {
    savedEnv = process.env[ENV];
    savedTraceEnv = process.env[TRACE_ENV];
    delete process.env[ENV];
    delete process.env[TRACE_ENV];
    setMilitiaCasOpAttributionOverride(null);
    setCasualtyRealismFractionOverride({ RBiH: 1, RS: 1, HRHB: 1 });
});
afterEach(() => {
    if (savedEnv === undefined) delete process.env[ENV]; else process.env[ENV] = savedEnv;
    if (savedTraceEnv === undefined) delete process.env[TRACE_ENV]; else process.env[TRACE_ENV] = savedTraceEnv;
    setMilitiaCasOpAttributionOverride(null);
    resetCasualtyRealismFractionOverride();
    vi.restoreAllMocks();
});

// ─── Flag ───────────────────────────────────────────────────────────────────

describe('MILITIA-CAS-OP-ATTRIBUTION: flag parse table (default ON)', () => {
    it.each([
        [undefined, true], ['', true], ['bogus', true],
        ['0', false], ['false', false], ['off', false], ['no', false], [' OFF ', false], ['No', false],
        ['1', true], ['true', true], ['on', true], ['yes', true], [' TRUE ', true], ['Yes', true],
    ] as const)('env %j => %s', (raw, expected) => {
        expect(parseMilitiaCasOpAttributionEnv(raw)).toBe(expected);
        if (raw === undefined) delete process.env[ENV]; else process.env[ENV] = raw;
        expect(isMilitiaCasOpAttributionEnabled()).toBe(expected);
    });

    it('the override wins over the env; null falls back to the env', () => {
        process.env[ENV] = '1';
        setMilitiaCasOpAttributionOverride(false);
        expect(isMilitiaCasOpAttributionEnabled()).toBe(false);
        setMilitiaCasOpAttributionOverride(null);
        expect(isMilitiaCasOpAttributionEnabled()).toBe(true);
        process.env[ENV] = 'off';
        setMilitiaCasOpAttributionOverride(true);
        expect(isMilitiaCasOpAttributionEnabled()).toBe(true);
        setMilitiaCasOpAttributionOverride(null);
        expect(isMilitiaCasOpAttributionEnabled()).toBe(false);
    });

    it('default: with the env unset the fix is ON', () => {
        delete process.env[ENV];
        expect(isMilitiaCasOpAttributionEnabled()).toBe(true);
        expect(militiaCasualtyRecordFields(120)).toEqual({ defender_militia_casualties: 120 });
    });

    it('record fields: OFF or a zero part spreads nothing; ON with a part writes the field', () => {
        setMilitiaCasOpAttributionOverride(false);
        expect(militiaCasualtyRecordFields(120)).toEqual({});
        setMilitiaCasOpAttributionOverride(true);
        expect(militiaCasualtyRecordFields(0)).toEqual({});
        expect(militiaCasualtyRecordFields(120)).toEqual({ defender_militia_casualties: 120 });
    });
});

// ─── Attribution on a hand-built record ─────────────────────────────────────

function op(name: string, brigades: string[]): CorpsOperation {
    return {
        name, type: 'sector_attack', phase: 'execution', started_turn: 1, phase_started_turn: 1,
        participating_brigades: brigades,
    } as CorpsOperation;
}

function stateWith(ops: Record<string, CorpsOperation>, formations: Record<string, unknown>) {
    const corps_command: Record<string, unknown> = {};
    for (const [corpsId, o] of Object.entries(ops)) {
        corps_command[corpsId] = {
            command_span: 5, subordinate_count: 3, og_slots: 2, active_ogs: [],
            corps_exhaustion: 0, stance: 'offensive', active_operations: [o],
        };
    }
    return { meta: { turn: 7 }, military: { formations, corps_command } } as never;
}

function reportOf(battle: Partial<Battle>): AttackResolutionOsidReport {
    return {
        orders_processed: 1, unique_attack_targets: 1, flips_applied: 0, casualty_attacker: 0,
        casualty_defender: 0, orders_by_faction: {}, engaged_formation_ids: [], snap_events: [],
        snap_event_counts: {},
        battles: [{
            battle_id: '7:op:t:t_1:bde_att:bde_def', attacker_faction: 'RS', defender_faction: 'RBiH',
            target_osid: 'op:t:t_1', outcome: 'victory', power_ratio: 1.5, attacker_won: true,
            snap_events: [], defender_brigade: null, attacker_casualties: 0, defender_casualties: 0,
            ...battle,
        } as Battle],
    } as AttackResolutionOsidReport;
}

/** RS attacker (op A) vs RBiH defender (op D); 1000 defender casualties of which 400 militia. */
function handBuilt(withMilitiaField: boolean) {
    const opA = op('Op A', ['bde_att']);
    const opD = op('Op D', ['bde_def']);
    const st = stateWith({ corps_a: opA, corps_d: opD }, {
        bde_att: { personnel: 4000, corps_id: 'corps_a', composition: { tanks: 10, artillery: 10 } },
        bde_def: { personnel: 3000, corps_id: 'corps_d', composition: { tanks: 30, artillery: 40 } },
    });
    const report = reportOf({
        attacker_brigade: 'bde_att', attacker_casualties: 300,
        defender_brigade: 'bde_def', defender_casualties: 1000,
        ...(withMilitiaField ? { defender_militia_casualties: 400 } : {}),
    });
    return { opA, opD, st, report };
}

describe('MILITIA-CAS-OP-ATTRIBUTION: attribution', () => {
    it('OFF: the lead defender\'s operation is charged the full total, even if a record carries the field', () => {
        setMilitiaCasOpAttributionOverride(false);
        const plain = handBuilt(false);
        attributeOperationCasualties(plain.st, plain.report);
        // 1000 → KIA round(220) / WIA round(740).
        expect(plain.opD.pending_casualties!.suffered).toEqual({ killed: 220, wounded: 740 });
        // The flag gates the read, not only the write.
        const withField = handBuilt(true);
        attributeOperationCasualties(withField.st, withField.report);
        expect(withField.opD.pending_casualties).toEqual(plain.opD.pending_casualties);
        expect(withField.opA.pending_casualties).toEqual(plain.opA.pending_casualties);
    });

    it('ON: the defender is charged the total minus the militia part; the attacker side is unchanged', () => {
        setMilitiaCasOpAttributionOverride(false);
        const off = handBuilt(true);
        attributeOperationCasualties(off.st, off.report);
        setMilitiaCasOpAttributionOverride(true);
        const on = handBuilt(true);
        attributeOperationCasualties(on.st, on.report);
        // 600 → KIA round(132) / WIA round(444).
        expect(on.opD.pending_casualties!.suffered).toEqual({ killed: 132, wounded: 444 });
        // Equipment lost is the brigade's own estimate from 600 (loss fraction 0.2), not 1000 (1/3):
        // tanks round(30×0.08×0.2×0.5×10)=2 vs 4, artillery round(40×0.04×0.2×0.5×10)=2 vs 3.
        expect(on.opD.pending_casualties!.equipment_lost).toEqual({ tanks: 2, artillery: 2 });
        expect(off.opD.pending_casualties!.equipment_lost).toEqual({ tanks: 4, artillery: 3 });
        // What the defence inflicted and destroyed is unchanged.
        expect(on.opD.pending_casualties!.inflicted).toEqual(off.opD.pending_casualties!.inflicted);
        expect(on.opD.pending_casualties!.equipment_destroyed).toEqual(off.opD.pending_casualties!.equipment_destroyed);
        // The attacker's whole credit (inflicted = the full 1000, destroyed, captured) is unchanged.
        expect(on.opA.pending_casualties).toEqual(off.opA.pending_casualties);
        expect(on.opA.pending_casualties!.inflicted).toEqual({ killed: 220, wounded: 740 });
    });

    it('ON: the subtraction never goes below 0', () => {
        setMilitiaCasOpAttributionOverride(true);
        const opD = op('Op D', ['bde_def']);
        const st = stateWith({ corps_d: opD }, { bde_def: { personnel: 3000, corps_id: 'corps_d' } });
        attributeOperationCasualties(st, reportOf({
            attacker_brigade: 'bde_att', attacker_casualties: 100,
            defender_brigade: 'bde_def', defender_casualties: 50, defender_militia_casualties: 80,
        }));
        expect(opD.pending_casualties!.suffered).toEqual({ killed: 0, wounded: 0 });
        expect(opD.pending_casualties!.attacks).toBe(1);
    });

    it('ON with defender contributions: the militia gap no longer lands on the lead', () => {
        const build = () => {
            const opD1 = op('Op D1', ['bde_d1']);
            const opD2 = op('Op D2', ['bde_d2']);
            const st = stateWith({ corps_d1: opD1, corps_d2: opD2 }, {
                bde_d1: { personnel: 2000, corps_id: 'corps_d1' },
                bde_d2: { personnel: 2000, corps_id: 'corps_d2' },
            });
            const report = reportOf({
                attacker_brigade: 'bde_att', attacker_casualties: 100,
                defender_brigade: 'bde_d1', defender_casualties: 500, defender_militia_casualties: 300,
                defender_contributions: [
                    { brigade_id: 'bde_d1', distance_hops: 0, is_home_municipality: true, reactive_weight: 1, casualties_taken: 150 },
                    { brigade_id: 'bde_d2', distance_hops: 2, is_home_municipality: false, reactive_weight: 0.36, casualties_taken: 50 },
                ],
            });
            return { opD1, opD2, st, report };
        };
        setMilitiaCasOpAttributionOverride(false);
        const off = build();
        attributeOperationCasualties(off.st, off.report);
        setMilitiaCasOpAttributionOverride(true);
        const on = build();
        attributeOperationCasualties(on.st, on.report);
        // OFF: the lead takes 150 + the 300 gap = 450 → 99 / 333; ON: its own 150 → 33 / 111.
        expect(off.opD1.pending_casualties!.suffered).toEqual({ killed: 99, wounded: 333 });
        expect(on.opD1.pending_casualties!.suffered).toEqual({ killed: 33, wounded: 111 });
        // The other defender's own 50 is the same in both modes.
        expect(on.opD2.pending_casualties!.suffered).toEqual({ killed: 11, wounded: 37 });
        expect(off.opD2.pending_casualties!.suffered).toEqual(on.opD2.pending_casualties!.suffered);
        // The split of what the defence inflicted is unchanged.
        expect(on.opD1.pending_casualties!.inflicted).toEqual(off.opD1.pending_casualties!.inflicted);
        expect(on.opD2.pending_casualties!.inflicted).toEqual(off.opD2.pending_casualties!.inflicted);
    });
});

// ─── End to end: E1 militia remainder from the resolver ─────────────────────

function makeFormation(id: string, faction: FactionId, kind: 'brigade' | 'corps', loc: string,
    overrides: Partial<FormationState> = {}): FormationState {
    return {
        id, name: id, faction, kind, status: 'active',
        personnel: 5000, cohesion: 80, morale: 80, experience: 0.5,
        location_osid: loc, posture: 'attack',
        composition: {
            infantry: 2000, tanks: 20, artillery: 15, aa_systems: 3,
            tank_condition: { operational: 0.9, degraded: 0.08, non_operational: 0.02 },
            artillery_condition: { operational: 0.9, degraded: 0.08, non_operational: 0.02 },
        },
        ...overrides,
    } as FormationState;
}

/**
 * Two RS brigades attack an empty ARBiH cell. The only ARBiH defender is a sector reserve one
 * hop away (not in its home municipality), so under E1 it pays at most round(0.6 × bill) and
 * the rest is the cell militia's. `onCell` puts the same brigade on the cell instead: no cap,
 * no militia part.
 */
function makeScenario(onCell: boolean) {
    const rsCorps = makeFormation('vrs_drina', 'RS', 'corps', 'op:rs:hq');
    const big = makeFormation('brig_rs_big', 'RS', 'brigade', STAGING_OSID, { corps_id: 'vrs_drina' });
    const small = makeFormation('brig_rs_small', 'RS', 'brigade', STAGING_OSID, { corps_id: 'vrs_drina', personnel: 2000 });
    const reserve = makeFormation('brig_rbih_res', 'RBiH', 'brigade', onCell ? TARGET_OSID : RESERVE_OSID, {
        corps_id: 'arbih_1', personnel: 3000, posture: 'defend', home_osid: 'op:visoko:visoko_1',
    } as Partial<FormationState>);
    const attackers = [big, small];
    const attackOp = {
        name: 'test_mca_att', type: 'sector_attack', occupies_on_victory: true, phase: 'execution',
        started_turn: 3, phase_started_turn: 3,
        participating_brigades: attackers.map(a => a.id),
        objectives: [TARGET_OSID], objective_capture_count: 0, attack_attempt_count: 0,
        sector_id: 'sector:vrs_drina:0',
    } as unknown as CorpsOperation;
    // The defending brigade's own sector_attack operation, still in planning (it stays in the
    // defence roster and is the operation the defect charged).
    const defendOp = {
        name: 'test_mca_def', type: 'sector_attack', phase: 'planning',
        started_turn: 4, phase_started_turn: 4,
        participating_brigades: [reserve.id],
        objectives: [STAGING_OSID], objective_capture_count: 0, attack_attempt_count: 0,
        sector_id: 'sector:arbih_1:0',
    } as unknown as CorpsOperation;
    const rsSector = {
        sector_id: 'sector:vrs_drina:0', corps_id: 'vrs_drina', faction: 'RS', opposing_factions: [],
        edge_ids: ['e1'],
        sub_segments: [{
            sub_segment_id: 'sub:vrs_drina:0:0', edge_ids: ['e1'], enemy_osids: [TARGET_OSID],
            friendly_osids: [STAGING_OSID], primary_brigade_ids: [], length_edges: 1,
        }],
        length_edges: 1, territory_osids: [STAGING_OSID],
        assigned_brigade_ids: attackers.map(a => a.id), reserve_brigade_ids: [],
        density: 1, threat_ratio: 1.0, defensive_power: 100, sector_stance: 'defend', stance_source: 'bot',
    } as unknown as CorpsFrontSector;
    const rbihSector = {
        sector_id: 'sector:arbih_1:0', corps_id: 'arbih_1', faction: 'RBiH', opposing_factions: [],
        edge_ids: ['e1'],
        sub_segments: [{
            sub_segment_id: 'sub:arbih_1:0:0', edge_ids: ['e1'], enemy_osids: [STAGING_OSID],
            friendly_osids: [TARGET_OSID], primary_brigade_ids: [], length_edges: 1,
        }],
        length_edges: 1, territory_osids: [TARGET_OSID, RESERVE_OSID],
        assigned_brigade_ids: [reserve.id], reserve_brigade_ids: [],
        density: 1, threat_ratio: 1.0, defensive_power: 100, sector_stance: 'defend', stance_source: 'bot',
    } as unknown as CorpsFrontSector;
    const formations: Record<string, FormationState> = {
        vrs_drina: rsCorps, [big.id]: big, [small.id]: small, [reserve.id]: reserve,
    };
    const state = {
        meta: { turn: 5, phase: 'war', seed: 'mca-test', scenario_start_date: { year: 1992, month: 4, day: 6 } },
        factions: [{ id: 'RS' as FactionId }, { id: 'RBiH' as FactionId }],
        formations,
        political: {
            political_controllers: {
                [STAGING_OSID]: 'RS', 'op:rs:hq': 'RS', [TARGET_OSID]: 'RBiH', [RESERVE_OSID]: 'RBiH',
            },
            control_events: [],
        },
        military: {
            formations,
            corps_command: {
                vrs_drina: {
                    command_span: 3, subordinate_count: 2, og_slots: 1, active_ogs: [],
                    corps_exhaustion: 0, stance: 'offensive', active_operations: [attackOp],
                },
                arbih_1: {
                    command_span: 3, subordinate_count: 1, og_slots: 1, active_ogs: [],
                    corps_exhaustion: 0, stance: 'defensive', active_operations: [defendOp],
                },
            },
            corps_front_sectors: { 'sector:vrs_drina:0': rsSector, 'sector:arbih_1:0': rbihSector },
            brigade_attack_orders: { [big.id]: TARGET_OSID, [small.id]: TARGET_OSID },
            militia_pools: {},
            casualty_ledger: initializeCasualtyLedger(['RS', 'RBiH']),
        },
        displacement: {},
    } as unknown as GameState;
    const edges: EdgeRecord[] = [
        { edge_id: 'e1', a: STAGING_OSID, b: TARGET_OSID } as EdgeRecord,
        { edge_id: 'e2', a: TARGET_OSID, b: RESERVE_OSID } as EdgeRecord,
    ];
    return { state, edges, reserve, attackOp, defendOp };
}

function runScenario(onCell: boolean) {
    const fx = makeScenario(onCell);
    const before = fx.reserve.personnel ?? 0;
    const report = resolveAttackOrdersOsid(fx.state, fx.edges, new Map<string, string[]>(), null, null,
        new Map<string, number>([[TARGET_OSID, 40_000]]));
    attributeOperationCasualties(fx.state, report);
    return { ...fx, report, battle: report.battles[0]!, reserveDrop: before - (fx.reserve.personnel ?? 0) };
}

/** The serialized state, the battle record without the new field, and the attacker op credit. */
function comparable(run: ReturnType<typeof runScenario>) {
    const { defender_militia_casualties: _drop, ...record } = run.battle;
    return {
        state: JSON.stringify({ ...run.state, military: { ...run.state.military, corps_command: undefined } }),
        record: JSON.stringify(record),
        attacker: JSON.stringify(run.attackOp.pending_casualties),
    };
}

describe('MILITIA-CAS-OP-ATTRIBUTION: end to end through the resolver (E1 ON)', () => {
    it('the fixture produces an E1 militia part', () => {
        expect(RESERVE_CASUALTY_SHARE_BY_WEIGHT).toBe(true);
        const run = runScenario(false);
        expect(run.report.battles.length).toBe(1);
        expect(run.battle.defender_brigade).toBe('brig_rbih_res');
        // The reserve paid less than the record total: the rest is the militia part.
        expect(run.reserveDrop).toBeGreaterThan(0);
        expect(run.battle.defender_casualties).toBeGreaterThan(run.reserveDrop);
    });

    it('OFF: no new field on the record; the defending op is charged the full total (the defect)', () => {
        setMilitiaCasOpAttributionOverride(false);
        const run = runScenario(false);
        expect(Object.prototype.hasOwnProperty.call(run.battle, 'defender_militia_casualties')).toBe(false);
        const total = run.battle.defender_casualties;
        expect(run.defendOp.pending_casualties!.suffered).toEqual({
            killed: Math.round(total * KIA_FRACTION), wounded: Math.round(total * WIA_FRACTION),
        });
    });

    it('ON: the record carries the militia part; the defending op is charged only its own loss', () => {
        setMilitiaCasOpAttributionOverride(false);
        const off = runScenario(false);
        setMilitiaCasOpAttributionOverride(true);
        const on = runScenario(false);
        const militia = on.battle.defender_militia_casualties!;
        expect(militia).toBeGreaterThan(0);
        expect(on.battle.defender_casualties - militia).toBe(on.reserveDrop);
        const own = on.battle.defender_casualties - militia;
        expect(on.defendOp.pending_casualties!.suffered).toEqual({
            killed: Math.round(own * KIA_FRACTION), wounded: Math.round(own * WIA_FRACTION),
        });
        // Everything else is unchanged: the state, the record (bar the field), the attacker's
        // credit (inflicted = the full total), and what the defence inflicted.
        expect(comparable(on)).toEqual(comparable(off));
        expect(on.attackOp.pending_casualties!.inflicted).toEqual({
            killed: Math.round(on.battle.defender_casualties * KIA_FRACTION),
            wounded: Math.round(on.battle.defender_casualties * WIA_FRACTION),
        });
        expect(on.defendOp.pending_casualties!.inflicted).toEqual(off.defendOp.pending_casualties!.inflicted);
    });

    it('a zero-militia battle is identical in both modes', () => {
        setMilitiaCasOpAttributionOverride(false);
        const off = runScenario(true);
        setMilitiaCasOpAttributionOverride(true);
        const on = runScenario(true);
        expect(off.battle.defender_brigade).toBe('brig_rbih_res');
        expect(off.reserveDrop).toBe(off.battle.defender_casualties);
        expect(Object.prototype.hasOwnProperty.call(on.battle, 'defender_militia_casualties')).toBe(false);
        expect(JSON.stringify(on.battle)).toBe(JSON.stringify(off.battle));
        expect(JSON.stringify(on.state)).toBe(JSON.stringify(off.state));
    });
});

describe('MILITIA-CAS-OP-ATTRIBUTION: [MCA] trace', () => {
    function traced(on: boolean) {
        setMilitiaCasOpAttributionOverride(on);
        process.env[TRACE_ENV] = '1';
        const lines: string[] = [];
        const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
            lines.push(args.map(String).join(' '));
        });
        const run = runScenario(false);
        spy.mockRestore();
        return { run, mca: lines.filter((l) => l.startsWith('[MCA]')) };
    }

    it('prints one line per militia battle in both modes; the charge follows the mode', () => {
        const off = traced(false);
        expect(off.mca).toHaveLength(1);
        const total = off.run.battle.defender_casualties;
        const militia = total - off.run.reserveDrop;
        expect(off.mca[0]).toBe(`[MCA] t=5 mode=OFF battle=${off.run.battle.battle_id} cell=${TARGET_OSID} `
            + `def=RBiH def_cas=${total} militia=${militia} lead=brig_rbih_res `
            + `op=arbih_1:test_mca_def:t4 charged=${total}`);
        const on = traced(true);
        expect(on.mca).toHaveLength(1);
        expect(on.mca[0]).toContain('mode=ON');
        expect(on.mca[0]).toContain(`militia=${militia} `);
        expect(on.mca[0]).toContain(`charged=${total - militia}`);
    });

    it('never changes state or the record', () => {
        for (const on of [false, true]) {
            setMilitiaCasOpAttributionOverride(on);
            delete process.env[TRACE_ENV];
            const plain = runScenario(false);
            const traceRun = traced(on);
            expect(JSON.stringify(traceRun.run.state)).toBe(JSON.stringify(plain.state));
            expect(JSON.stringify(traceRun.run.battle)).toBe(JSON.stringify(plain.battle));
        }
    });

    it('prints nothing for a zero-militia battle', () => {
        setMilitiaCasOpAttributionOverride(false);
        process.env[TRACE_ENV] = '1';
        const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        runScenario(true);
        const mca = spy.mock.calls.filter((c) => String(c[0]).startsWith('[MCA]'));
        spy.mockRestore();
        expect(mca).toHaveLength(0);
    });
});
