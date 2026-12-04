import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Orchestrator ruling §117 (2026-11-30; Fable consult 17, appendix A). The guard bar has three tiers.
// This PR is hash-neutral: it changes the score nets (part B) in the thresholds file and lets the
// cell guards (part C: G3, G4 and the tripwire's cell legs) carry a dated RED-EXPECTED entry when
// §50 4b's cross-over replays the red on main's code. The engine gates (part A) are unchanged.
const require = createRequire(import.meta.url);
const gate = require('../tools/lib/farz_objective_gate.cjs');
const thresholds = JSON.parse(readFileSync(new URL('../data/calibration/engine_health_thresholds.json', import.meta.url), 'utf8'));

const DONJA = 'op:maglaj:donja_bocinja_2';
const GORNJA = 'op:maglaj:gornja_bocinja';
const SVJETLOST = 'arbih_3rd_corps:Operacija Svjetlost:t108';
const HASH = 'deb1e040ee2e508b';
const OTHER = '0000000000000000';

// Fable 17 appendix B's G4 record for DIGIN-EXECUTION-RELEASE, used here as a fixture only.
const digin = (mode: string, over: Record<string, unknown> = {}) => ({
    gate: 'G4', mode, cell: DONJA, turn: 109, operation: SVJETLOST,
    crossover: { from_w: [104, 39], at_w: 110, pr_hash: HASH, main_hash: HASH, replay: 'hash-equal' },
    mechanism: "the 2nd Corps' Izlaz wears the Ozren sector for five weeks; three ARBiH operations in execution",
    recorded: '2026-11-30', ruling: '§117', ...over,
});
const fall = (osid: string, turn: number, ops: string[]) => ({ osid, turn, attacker: 'b327', mechanism: 'combat', operation_ids: ops });

describe('§117 B: score nets in the thresholds file', () => {
    const band = thresholds['188w'];

    // Re-derived at the freeze candidate 2475e148b (§117 D, §170; lane B s59), then once more at the calibration exit
    // (§201.5; lane B s81) from the s78 band: eight arms per mode, held at #947 wherever the rule would loosen (Fable 25 §5 B).
    it('checkpoint floors are the lowest control arm less 3 cells, never below #947', () => {
        expect(band.checkpoint_matched_min).toEqual({ jan1993: 686, apr1994: 679, apr1995: 674, oct1995: 623 });
    });

    it('one terminal floor: matched_osids_min is the October floor', () => {
        expect(band.matched_osids_min).toBe(623);
        expect(band.matched_osids_min).toBe(band.checkpoint_matched_min.oct1995);
    });

    it('the idle ceiling is the highest control arm plus 3, never above #947', () => {
        expect(band.idle_execution_ops_max).toBe(46);
    });

    it('the engine integrity ceilings are unchanged (part A stays hard)', () => {
        expect(band.zero_eligible_ops_max).toBe(3);
        expect(band.dead_ops_max).toBe(3);
        expect(band.ghost_destroyed_max).toBe(3);
        expect(band.stranded_brigades_max).toBe(16);
        expect(band.consistency_failures_max).toBe(3);
    });

    it('the gate refuses a band whose terminal floor differs from its October floor', () => {
        const runDir = mkdtempSync(join(tmpdir(), 'guard-bar-'));
        try {
            writeFileSync(join(runDir, 'run_summary.json'), JSON.stringify({
                weeks: 188, combat_causality: {}, destroyed_brigades: [],
                historical_fit: { osid_pair_match: { matched_osids: 650 }, checkpoints: [] },
            }));
            writeFileSync(join(runDir, 'final_save.json'), JSON.stringify({ meta: { turn: 188 }, military: { formations: {}, corps_command: {} } }));
            const thresholdsPath = join(runDir, 'thresholds.json');
            writeFileSync(thresholdsPath, JSON.stringify({ '188w': { ...band, matched_osids_min: 644 } }));
            const result = spawnSync(process.execPath, [
                resolve('tools/engine_health_gate.cjs'), runDir, '--horizon', '188w', '--thresholds', thresholdsPath,
            ], { cwd: process.cwd(), encoding: 'utf8' });
            expect(result.status).toBe(2);
            expect(result.stderr + result.stdout).toMatch(/one floor \(§117 B1\)/);
        } finally {
            rmSync(runDir, { recursive: true, force: true });
        }
    });
});

describe('§117 C: G4 and the tripwire cell legs take a cross-over RED-EXPECTED entry', () => {
    it('§89 deleted DIGIN\'s G4 record when ALLIANCE\'s merge pair ah4 stopped firing it: main carries no G4 entry', () => {
        expect(gate.EXPECTED_RED.filter((x: { gate: string }) => x.gate === 'G4')).toEqual([]);
        expect(Object.isFrozen(gate.EXPECTED_RED)).toBe(true);
        for (const mode of ['historical', 'emergent']) {
            // dg1's red, read with the default (empty) list, is red again: nothing is released by default.
            const bare = gate.splitEarlyFallExpectedRed([fall(DONJA, 109, [SVJETLOST])], { mode });
            expect(bare.expected).toBe(false);
            // The record itself still matches the fall it was written for.
            const s = gate.splitEarlyFallExpectedRed([fall(DONJA, 109, [SVJETLOST])], { mode, expected: [digin(mode)] });
            expect(s.expected).toBe(true);
            expect(s.unused).toEqual([]);
        }
        expect(gate.EXPECTABLE_GATES).toEqual(['G1', 'G3', 'G4', 'TRIP_STOP', 'TRIP_HELD_188']);
        expect(gate.CROSSOVER_ONLY_GATES).toEqual(['G4', 'TRIP_STOP']);
    });

    it('a matching G4 record is red-expected in its own mode only', () => {
        const rows = [fall(DONJA, 109, [SVJETLOST])];
        for (const mode of ['historical', 'emergent']) {
            const s = gate.splitEarlyFallExpectedRed(rows, { mode, expected: [digin('historical'), digin('emergent')] });
            expect(s.expected).toBe(true);
            expect(s.entries).toHaveLength(1);
            expect(s.unused).toEqual([]);
        }
        expect(gate.splitEarlyFallExpectedRed(rows, { mode: 'emergent', expected: [digin('historical')] }).expected).toBe(false);
    });

    it('a different turn, cell, operation or a wider set stays red, and the entry is reported unused', () => {
        const x = [digin('historical')];
        for (const rows of [
            [fall(DONJA, 110, [SVJETLOST])],
            [fall(GORNJA, 109, [SVJETLOST])],
            [fall(DONJA, 109, ['arbih_2nd_corps:Izlaz:t104'])],
            [fall(DONJA, 109, [SVJETLOST]), fall(GORNJA, 120, [SVJETLOST])],
        ]) {
            const s = gate.splitEarlyFallExpectedRed(rows, { mode: 'historical', expected: x });
            expect(s.expected).toBe(false);
            expect(s.unused).toHaveLength(1);
        }
        expect(gate.splitEarlyFallExpectedRed([], { mode: 'historical', expected: x }).unused).toHaveLength(1);
    });

    it('rejects a record that does not replay on main, or is incomplete', () => {
        const bad: Record<string, unknown>[] = [
            { crossover: { from_w: [104], at_w: 110, pr_hash: HASH, main_hash: OTHER, replay: 'hash-equal' } },
            { crossover: { from_w: [100], at_w: 110, pr_hash: HASH, main_hash: HASH, replay: 'hash-equal' } },
            { crossover: { from_w: [104], at_w: 104, pr_hash: HASH, main_hash: HASH, replay: 'hash-equal' } },
            { crossover: { from_w: [104], at_w: 110, pr_hash: 'abc', main_hash: 'abc', replay: 'hash-equal' } },
            { crossover: { from_w: [104], at_w: 110, pr_hash: HASH, main_hash: HASH } },
            { crossover: { from_w: [104], at_w: 110, pr_hash: HASH, main_hash: HASH, replay: 'close-enough' } },
            { crossover: { from_w: [104], at_w: 110, pr_hash: HASH, main_hash: OTHER, replay: 'rows-equal' } },
            { crossover: { from_w: [104], at_w: 110, pr_hash: HASH, main_hash: OTHER, replay: 'rows-equal', replay_note: '  ' } },
            { operation: '' },
            { mechanism: undefined },
            { mode: 'player' },
        ];
        for (const over of bad) expect(() => gate.assertExpectable([digin('historical', over)])).toThrow();
        expect(() => gate.assertExpectable([digin('historical', { crossover: { from_w: [104], at_w: 110, pr_hash: HASH, main_hash: OTHER, replay: 'hash-equal' } })]))
            .toThrow(/does not replay on main code/);
        expect(() => gate.assertExpectable([digin('historical', { crossover: { from_w: [104], at_w: 110, pr_hash: HASH, main_hash: HASH } })]))
            .toThrow(/must be 'hash-equal' or 'rows-equal'/);
        // G4 and TRIP_STOP never take the older engine-row shape.
        for (const g of ['G4', 'TRIP_STOP']) {
            expect(() => gate.assertExpectable([{ gate: g, mode: 'historical', cell: DONJA, turn: 109, recorded: 'x', ruling: 'x', row: 'X' }]))
                .toThrow(/needs a §117 cross-over record/);
        }
    });

    it('§119: a rows-equal record with a replay note is accepted with differing hashes, and matches like any entry', () => {
        const rows = digin('historical', { crossover: {
            from_w: [104], at_w: 110, pr_hash: HASH, main_hash: OTHER, replay: 'rows-equal',
            replay_note: 'weekly_report diff w104-w110: G4 rows identical; only csq_winter_held_audit differs (the PR retires it)',
        } });
        expect(() => gate.assertExpectable([rows])).not.toThrow();
        expect(gate.splitEarlyFallExpectedRed([fall(DONJA, 109, [SVJETLOST])], { mode: 'historical', expected: [rows] }).expected).toBe(true);
        // hash-equal with equal hashes needs no note.
        expect(() => gate.assertExpectable([digin('historical')])).not.toThrow();
        const src = readFileSync(new URL('../tools/verify_checkpoints.cjs', import.meta.url), 'utf8');
        expect(src).toMatch(/rows-equal: \$\{e\.crossover\.replay_note\}/);
    });

    it('one open entry per gate per mode; a second needs the orchestrator ruling', () => {
        const second = digin('historical', { cell: GORNJA, turn: 120 });
        expect(() => gate.assertExpectable([digin('historical'), second])).toThrow(/needs the orchestrator's ruling/);
        expect(() => gate.assertExpectable([digin('historical'), { ...second, second_entry_ruling: '§999' }])).not.toThrow();
        expect(() => gate.assertExpectable([digin('historical'), digin('emergent')])).not.toThrow();
    });

    it('a TRIP_STOP record releases its exact leg, and only when every tripped leg is released', () => {
        const stop = digin('historical', { gate: 'TRIP_STOP', cell: 'op:doboj:x', turn: 180, operation: 'arbih_2nd_corps:Farz:t179' });
        const cells = { TRIP_STOP: [{ cell: 'op:doboj:x', turn: 180 }], TRIP_HELD_188: [] };
        const hit = gate.splitFarzExpectedRed({ mode: 'historical', livenessRows: [], trippedLegs: ['TRIP_STOP'], legCells: cells, expected: [stop] });
        expect(hit.trip.expected).toBe(true);
        const both = gate.splitFarzExpectedRed({ mode: 'historical', livenessRows: [], trippedLegs: ['TRIP_STOP', 'TRIP_HELD_188'], legCells: cells, expected: [stop] });
        expect(both.trip.expected).toBe(false);
    });

    it('TRIP_ANCHORS is not a cell guard and is never expectable', () => {
        expect(() => gate.assertExpectable([digin('historical', { gate: 'TRIP_ANCHORS' })])).toThrow(/not an expectable gate/);
    });

    it('verify_checkpoints prints a matched G4 as RED-EXPECTED, never as a pass, and names main as the owner', () => {
        const src = readFileSync(new URL('../tools/verify_checkpoints.cjs', import.meta.url), 'utf8');
        expect(src).toMatch(/TRIP_STOP: \[\.\.\.new Set\(stopRows\.map/);
        expect(src).toMatch(/main's engine by cross-over/);
        expect(src).toMatch(/g4X\.expected && 'G4'/);
        expect(src).not.toMatch(/G4[^\n]*RED-EXPECTED[^\n]*\*\* PASS \*\*/);
    });
});
