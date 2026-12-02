import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// The standing control-arm pair and the eastern scorer (rulings §172, §173.5-6; Fable consult 24).
// The runs themselves are 188 weeks and are not CI tests: lane B s59 measured that, with no row applied,
// k_rate emer lands on 9d0720467f97b433 and k_bfsd hist on 4b1cdcd09977ac74. These tests keep the arms
// applicable (exactly one anchor each in the current source) and pin the pair the calibration pass reads.

const require = createRequire(import.meta.url);
const arms = require('../tools/calibration_arms/standing_arms.cjs');
const scorer = require('../tools/calibration_arms/eastern_score.cjs');
const ROOT = new URL('..', import.meta.url);

describe('standing arm pair', () => {
    it('pins the pair, its modes and its measured hashes', () => {
        expect(arms.STANDING_PAIR.map((p: { arm: string; mode: string; final_state_hash: string }) => [p.arm, p.mode, p.final_state_hash])).toEqual([
            ['k_rate', 'emer', '9d0720467f97b433'],
            ['k_bfsd', 'hist', '4b1cdcd09977ac74'],
        ]);
        expect(Object.keys(arms.ARMS).sort()).toEqual(['k_bfsd', 'k_rate']);
    });

    for (const name of ['k_rate', 'k_bfsd']) {
        it(`${name}: the anchor occurs exactly once in the current source, and applying it changes one line`, () => {
            const a = arms.ARMS[name];
            const src = readFileSync(new URL(a.file, ROOT), 'utf8');
            expect(arms.countAnchor(src, name)).toBe(1);
            const out = arms.applyArm(src, name);
            const before = src.split('\n');
            const after = out.split('\n');
            expect(after.length).toBe(before.length);
            expect(before.filter((l: string, i: number) => l !== after[i]).length).toBe(1);
            expect(arms.countAnchor(out, name)).toBe(0);
        });
    }

    it('refuses an anchor that is missing or repeated, and an unknown arm', () => {
        expect(() => arms.applyArm('nothing here', 'k_rate')).toThrow(/0 anchor occurrences/);
        const twice = `${arms.ARMS.k_rate.from}\n${arms.ARMS.k_rate.from}`;
        expect(() => arms.applyArm(twice, 'k_rate')).toThrow(/2 anchor occurrences/);
        expect(() => arms.applyArm('x', 'k_spawn')).toThrow(/unknown arm/);
    });
});

describe('eastern scorer', () => {
    const dir = mkdtempSync(join(tmpdir(), 'east-score-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    const CELL = 'op:lopare:lopare_selo_2';
    // A western Oct-1995 RBiH cell is needed for T4; read one from the painted reference.
    const oct = JSON.parse(readFileSync(new URL('data/source/calibration/painted_control_oct1995.json', ROOT), 'utf8')).by_settlement_id as Record<string, string>;
    const west = Object.keys(oct).sort().find((k) => oct[k] === 'RBiH' && !scorer.E9.includes(k.split(':')[1]))!;
    const mk = (name: string, events: unknown[]) => {
        const d = join(dir, name);
        rmSync(d, { recursive: true, force: true });
        require('node:fs').mkdirSync(d);
        const fin = {
            political: { control_events: events, initial_political_controllers: { [CELL]: 'RS', [west]: 'RS' } },
            military: { formations: { a: { id: 'a', personnel: 800, max_personnel: 2000 } }, militia_pools: { 'p:RS': { available: 0, committed: 0 } } },
        };
        writeFileSync(join(d, 'final_save.json'), JSON.stringify(fin));
        const battle = { battle_id: `105:${CELL}:x:y`, target_osid: CELL, attacker_faction: 'RBiH', attacker_brigades: ['x'], defender_brigade: 'y', power_ratio: 6.5, outcome: 'decisive_victory', operation_id: 'arbih_2nd_corps:Snijeg 2:t102', operation_name: 'Snijeg 2' };
        writeFileSync(join(d, 'weekly_report.jsonl'), `${JSON.stringify({ battles: [battle] })}\n`);
        writeFileSync(join(d, 'operation_aars.json'), JSON.stringify([{ operation_id: 'arbih_2nd_corps:Snijeg 2:t102', corps_id: 'arbih_2nd_corps' }]));
        return d;
    };
    const westFall = { turn: 120, settlement_id: west, from: 'RS', to: 'RBiH' };
    const capture = { turn: 105, settlement_id: CELL, from: 'RS', to: 'RBiH' };
    const repoRoot = new URL('.', ROOT).pathname.replace(/^\/([A-Za-z]:)/, '$1');

    it('passes T1/T2 when the configuration holds the cell the unmodified run lost', () => {
        const lines: string[] = scorer.score({ unmodDir: mk('u', [capture, westFall]), cfgDir: mk('c', [westFall]), baseWeek: 0, cell: CELL, repoRoot });
        expect(lines.find((l) => l.includes('T1/T2'))).toMatch(/^PASS/);
        expect(lines.find((l) => l.includes('T4 west falls'))).toMatch(/^PASS/);
        expect(lines.find((l) => l.includes('T7'))).toMatch(/^PASS/);
    });

    it('fails T1/T2 when the configuration still loses the cell', () => {
        const lines: string[] = scorer.score({ unmodDir: mk('u2', [capture, westFall]), cfgDir: mk('c2', [capture, westFall]), baseWeek: 0, cell: CELL, repoRoot });
        expect(lines.find((l) => l.includes('T1/T2'))).toMatch(/^FAIL/);
    });
});
