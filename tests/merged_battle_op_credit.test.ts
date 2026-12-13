/**
 * §466 (§205.4): merged-battle operation credit flag `AWWV_MERGED_BATTLE_OP_CREDIT`, DEFAULT ON
 * since §470 ('0'/'false'/'off'/'no' turn it off). A static test pins its one call site.
 *
 * Two ops from two factions (an ARBiH probe and an HVO probe) order attackers onto the same RS
 * cell in the same week. The resolver merges them into one battle. OFF: only the lead
 * (strictCompare-first) attacker's op and axis get battles_this_turn / total_battles /
 * objective_battles_this_turn. ON: every contributing execution op gets them once.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveAttackOrdersOsid } from '../src/sim/combat/attack_resolution_osid.js';
import {
    creditMergedBattleNonLeadOps,
    isMergedBattleOpCreditEnabled,
    setMergedBattleOpCreditOverride,
} from '../src/sim/combat/merged_battle_op_credit.js';
import { initializeCasualtyLedger } from '../src/state/casualty_ledger.js';
import type { CorpsOperation, FactionId, FormationState, GameState } from '../src/state/game_state.js';
import type { EdgeRecord } from '../src/map/settlements.js';

const TARGET = 'op:rs:target';

function brigade(id: string, faction: FactionId, corps: string, loc: string, personnel = 3000): FormationState {
    return {
        id, name: id, faction, kind: 'brigade', status: 'active',
        personnel, cohesion: 80, morale: 80, experience: 0.5,
        location_osid: loc, posture: 'attack', corps_id: corps,
        composition: {
            infantry: Math.round(personnel * 0.6), tanks: 0, artillery: 2, aa_systems: 0,
            tank_condition: { operational: 0, degraded: 0, non_operational: 0 },
            artillery_condition: { operational: 0.9, degraded: 0.1, non_operational: 0 },
        },
    } as unknown as FormationState;
}

function probe(name: string, brigadeId: string): CorpsOperation {
    return {
        name, type: 'probe', occupies_on_victory: false,
        phase: 'execution', started_turn: 117, phase_started_turn: 118,
        participating_brigades: [brigadeId], objectives: [TARGET],
        objective_capture_count: 0, attack_attempt_count: 0,
        axes: [{
            axis_id: `${name}_ax0`, name: 'Main', assigned_brigades: [brigadeId],
            objectives: [TARGET], current_objective_index: 0, status: 'executing',
            failure_count: 0, consecutive_failures_on_current: 0, momentum: 0,
            attack_attempt_count: 0, objective_capture_count: 0,
            movement_only_execution_turns: 0, idle_execution_turn_streak: 0,
        }],
    } as unknown as CorpsOperation;
}

function corps(id: string, faction: FactionId, ops: CorpsOperation[]) {
    return {
        formation: { ...brigade(id, faction, id, `op:${id}:hq`), kind: 'corps' } as FormationState,
        cmd: {
            command_span: 3, subordinate_count: 1, og_slots: 1, active_ogs: [],
            corps_exhaustion: 0, stance: 'offensive', active_operations: ops,
        },
    };
}

/** withHvo=false: the ARBiH probe alone (single-op battle). */
function scenario(withHvo: boolean) {
    const arbihOp = probe('probe_arbih_7th_corps_t117', 'arbih_717th');
    const hvoOp = probe('probe_hvo_tomislavgrad_t117', 'hvo_rama');
    const arbih = brigade('arbih_717th', 'RBiH', 'arbih_7th', 'op:rbih:staging');
    const hvo = brigade('hvo_rama', 'HRHB', 'hvo_tomislavgrad', 'op:hrhb:staging');
    const defender = brigade('rs_7th_krajina', 'RS', 'vrs_2nd', TARGET, 2500);
    const c1 = corps('arbih_7th', 'RBiH', [arbihOp]);
    const c2 = corps('hvo_tomislavgrad', 'HRHB', withHvo ? [hvoOp] : []);
    const formations: Record<string, FormationState> = {
        arbih_7th: c1.formation, hvo_tomislavgrad: c2.formation,
        arbih_717th: arbih, rs_7th_krajina: defender,
        ...(withHvo ? { hvo_rama: hvo } : {}),
    };
    const orders: Record<string, string> = { arbih_717th: TARGET };
    if (withHvo) orders.hvo_rama = TARGET;
    const state = {
        meta: { turn: 118, phase: 'war', seed: 'merged-op-credit', scenario_start_date: { year: 1992, month: 4, day: 6 } },
        factions: [{ id: 'RS' }, { id: 'RBiH' }, { id: 'HRHB' }],
        formations,
        political: {
            political_controllers: {
                [TARGET]: 'RS', 'op:rs:rear': 'RS',
                'op:rbih:staging': 'RBiH', 'op:hrhb:staging': 'HRHB',
                'op:arbih_7th:hq': 'RBiH', 'op:hvo_tomislavgrad:hq': 'HRHB',
            },
            control_events: [],
        },
        military: {
            formations,
            corps_command: { arbih_7th: c1.cmd, hvo_tomislavgrad: c2.cmd },
            corps_front_sectors: {},
            brigade_attack_orders: orders,
            casualty_ledger: initializeCasualtyLedger(['RS', 'RBiH', 'HRHB']),
        },
        displacement: {},
    } as unknown as GameState;
    const edges: EdgeRecord[] = [
        { edge_id: 'e1', a: 'op:rbih:staging', b: TARGET } as EdgeRecord,
        { edge_id: 'e2', a: 'op:hrhb:staging', b: TARGET } as EdgeRecord,
        { edge_id: 'e3', a: TARGET, b: 'op:rs:rear' } as EdgeRecord,
    ];
    return { state, edges, arbihOp, hvoOp };
}

function counters(op: CorpsOperation) {
    const ax = op.axes![0]!;
    return {
        battles_this_turn: op.battles_this_turn ?? 0,
        total_battles: op.total_battles ?? 0,
        axis_battles_this_turn: ax.battles_this_turn ?? 0,
        axis_total_battles: ax.total_battles ?? 0,
        axis_objective_battles_this_turn: ax.objective_battles_this_turn ?? 0,
    };
}
const ONE = { battles_this_turn: 1, total_battles: 1, axis_battles_this_turn: 1, axis_total_battles: 1, axis_objective_battles_this_turn: 1 };
const ZERO = { battles_this_turn: 0, total_battles: 0, axis_battles_this_turn: 0, axis_total_battles: 0, axis_objective_battles_this_turn: 0 };

afterEach(() => setMergedBattleOpCreditOverride(null));

describe('§466 merged-battle op credit flag', () => {
    it('reads ON by default (§470); only an explicit off-value turns it off', () => {
        const saved = process.env.AWWV_MERGED_BATTLE_OP_CREDIT;
        try {
            delete process.env.AWWV_MERGED_BATTLE_OP_CREDIT;
            expect(isMergedBattleOpCreditEnabled()).toBe(true);
            for (const off of ['0', 'false', 'OFF', 'no']) {
                process.env.AWWV_MERGED_BATTLE_OP_CREDIT = off;
                expect(isMergedBattleOpCreditEnabled()).toBe(false);
            }
            for (const on of ['1', 'true', 'ON', 'yes', '']) {
                process.env.AWWV_MERGED_BATTLE_OP_CREDIT = on;
                expect(isMergedBattleOpCreditEnabled()).toBe(true);
            }
        } finally {
            if (saved === undefined) delete process.env.AWWV_MERGED_BATTLE_OP_CREDIT;
            else process.env.AWWV_MERGED_BATTLE_OP_CREDIT = saved;
        }
    });

    it('two ops from two factions merged on one target: OFF credits only the lead op', () => {
        setMergedBattleOpCreditOverride(false);
        const { state, edges, arbihOp, hvoOp } = scenario(true);
        const report = resolveAttackOrdersOsid(state, edges, new Map() as never);
        expect(report.battles).toHaveLength(1);
        expect([...(report.battles[0]!.attacker_brigades ?? [])].sort()).toEqual(['arbih_717th', 'hvo_rama']);
        expect(counters(arbihOp)).toEqual(ONE);
        expect(counters(hvoOp)).toEqual(ZERO);
    });

    it('two ops from two factions merged on one target: ON credits both, once each', () => {
        setMergedBattleOpCreditOverride(true);
        const { state, edges, arbihOp, hvoOp } = scenario(true);
        const report = resolveAttackOrdersOsid(state, edges, new Map() as never);
        expect(report.battles).toHaveLength(1);
        expect(counters(arbihOp)).toEqual(ONE);
        expect(counters(hvoOp)).toEqual(ONE);
    });

    it('a single-op battle is identical in both modes', () => {
        const run = (on: boolean) => {
            setMergedBattleOpCreditOverride(on);
            const { state, edges } = scenario(false);
            const report = resolveAttackOrdersOsid(state, edges, new Map() as never);
            return JSON.stringify({ report, cmd: state.military.corps_command, f: state.military.formations });
        };
        const off = run(false);
        const on = run(true);
        expect(on).toBe(off);
        expect(JSON.parse(off).cmd.arbih_7th.active_operations[0].battles_this_turn).toBe(1);
    });

    it('credits each non-lead op once, in strictCompare order, skipping the lead and non-execution ops', () => {
        const a = probe('op_a', 'b1');
        const b = probe('op_b', 'b2');
        b.axes![0]!.assigned_brigades = ['b2', 'b3'];
        b.participating_brigades = ['b2', 'b3'];
        const c = { ...probe('op_c', 'b4'), phase: 'planning' } as CorpsOperation;
        const matches = new Map([
            ['b1', { corps_id: 'k1', op: a }],
            ['b2', { corps_id: 'k2', op: b }],
            ['b3', { corps_id: 'k2', op: b }],
            ['b4', { corps_id: 'k3', op: c }],
            ['b5', null],
        ]);
        const credited = creditMergedBattleNonLeadOps(['b5', 'b4', 'b3', 'b2', 'b1'], matches, 'k1:op_a:t117', TARGET);
        expect(credited).toEqual(['k2:op_b:t117']);
        expect(counters(a)).toEqual(ZERO);
        expect(counters(b)).toEqual(ONE);
        expect(c.battles_this_turn ?? 0).toBe(0);
        // No lead op in execution: every execution op is credited.
        expect(creditMergedBattleNonLeadOps(['b1', 'b2'], matches, undefined, TARGET))
            .toEqual(['k1:op_a:t117', 'k2:op_b:t117']);
    });

    it('static (§470 join): one gated call site, after the lead-op counter block, in the resolver only', () => {
        const src = readFileSync('src/sim/combat/attack_resolution_osid.ts', 'utf8');
        const calls = src.match(/creditMergedBattleNonLeadOps\(/g) ?? [];
        expect(calls).toHaveLength(1);
        const call = src.indexOf('creditMergedBattleNonLeadOps(');
        const gate = src.lastIndexOf('if (isMergedBattleOpCreditEnabled()) {', call);
        expect(gate).toBeGreaterThan(-1);
        expect(call - gate).toBeLessThan(80);
        // The lead op's own credit is written before the non-lead credit, never replaced by it.
        const leadBlock = src.indexOf('activeOp.battles_this_turn = (activeOp.battles_this_turn ?? 0) + 1;');
        expect(leadBlock).toBeGreaterThan(-1);
        expect(leadBlock).toBeLessThan(gate);
        // The lead op is passed so it is never credited twice.
        expect(src.slice(call, call + 200)).toContain('activeOperationId');
        // No other source file credits merged battles.
        const others = readdirSync('src/sim/combat')
            .filter((f) => f.endsWith('.ts') && f !== 'attack_resolution_osid.ts' && f !== 'merged_battle_op_credit.ts')
            .filter((f) => readFileSync(`src/sim/combat/${f}`, 'utf8').includes('creditMergedBattleNonLeadOps'));
        expect(others).toEqual([]);
    });
});
