/**
 * Data lint over the authored pre-planned operation table
 * (`_ALL_PRE_PLANNED` in src/sim/combat/pre_planned_operations.ts).
 *
 * Rulings (lane C batch 3, operations-expert seat, items 12a / 12b, accepted as FINAL):
 *   12a "An operation's assembly floor is checked at launch, not at admission; an op whose
 *        force cannot assemble lapses to recovery without attacking. Authored floors must
 *        not exceed the authored roster."
 *   12b A prestage march writes a column order to the axis staging cell with no controller
 *        check, so the staging cell must be held by the operation's faction or an ally at
 *        prestage time. Zvezda 94's Foča axis broke this (izbisno is RBiH-held); DRINA fix 1
 *        removed that axis (ruling §79, §83), so its allowlist entry is gone.
 *
 * Rules:
 *   R1  minimum_assembled_participants <= authored roster, and minimum_viable_participants
 *       <= authored roster (roster = distinct brigade ids over all axes).
 *   R1c assembled > viable is authored only where listed (admission checks viable, launch
 *       checks assembled; see 12a).
 *   R2  For every op that has a prestage/enqueue date, every staging cell (axis
 *       staging_osid, falling back to the op staging_osid) is held at t0 by the op's faction
 *       or an ally. Ops without prestage_from/enqueue_from never march ahead of time, so the
 *       rule is skipped for them explicitly (takeover ops such as Prijedor stage against
 *       enemy cells by design). Control source: initial_political_controllers of the
 *       apr1992 startup snapshot (the start of apr1992_definitive_188w); it approximates
 *       control at prestage time (the 12b scan found later flips benign for the other ops).
 *       Alliance: same faction, or RBiH<->HRHB mutual (the code's isFriendlyFaction gates
 *       this on the war_alliance_rbih_hrhb value at runtime; no static helper exists, so the
 *       lint is permissive on that pair).
 *
 * The allowlists make today's data pass and fail on any NEW violation. Each allowlisted
 * entry must also still violate: when the calibration pass lands the data row the stale
 * entry fails here and must be deleted.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { _ALL_PRE_PLANNED, type PrePlannedOp } from '../src/sim/combat/pre_planned_operations.js';

const SNAPSHOT = path.join(process.cwd(), 'data', 'derived', 'startup', 'apr_1992_initial_save.json');
const controllers: Record<string, string | null> =
    JSON.parse(fs.readFileSync(SNAPSHOT, 'utf8')).political.initial_political_controllers;

/** R2 allowlist, key `op name | cell`. */
const STAGING_CELL_ALLOWLIST: Record<string, string> = {
    'Lukavac 93 — TG Kalinovik | op:kalinovik:golubici_2':
        '2026-11-22, RBiH at t0 but measured benign: brigades arrive and hold at t60/t78 with no churn (lanec_b3 item 12b scan); kept as a known data row.',
    'Kalinovik Sela Line Hold (Model) | op:kalinovik:sela_2':
        '2026-12-06, RBiH in the apr1992 snapshot but RS in both 188w line runs until t167/t170, past the t152 prestage (calib2 oct1995 B, §291); calibration assumption (owner directive 2026-11-05), not a sourced roster.',
    'Vranjevići Line Hold (Model) | op:mostar:vranjevici_2':
        '2026-12-06, RBiH in the apr1992 snapshot but RS in both 188w line runs until t142/t164, past the t128 prestage (calib2 oct1995 B, §291); calibration assumption (owner directive 2026-11-05), not a sourced roster.',
    'Gojčin–Šeher Hold 1993 (Model) | op:kalesija:seher_2':
        '2026-12-07, RBiH in the apr1992 snapshot but RS by the t46 prestage: the 2nd Majevica stands on it t49-77 in both 188w base runs (calib-oct95s P+K1+GA+J, §360); calibration assumption (owner directive 2026-11-05), not a sourced roster.',
    'Seher Line Hold 1995 (Model) | op:kalesija:seher_2':
        '2026-12-11, the same cell as the Gojčin–Šeher row above (RBiH in the apr1992 snapshot, RS from the t46 prestage); the p73 split lever (§165, §230, a7dc26ab9, the A95 base of §591) holds it with the 1st Birač t108-160; calibration assumption (owner directive 2026-11-05), not a sourced roster.',
    'Skakava Donja Hold 1995 (Model) | op:brcko:skakava_donja':
        '2026-12-14, RBiH in the apr1992 snapshot but RS from t5 (Operation Koridor) in both GM3 188w runs, before the t127 prestage (headless to t188, live to t169); the lane 1v S1 lever (§685, §686, 3bf937d46) holds it with the 1st Vujak t127-189; calibration assumption (owner directive 2026-11-05), not a sourced roster.',
    'Ilijaš Line Hold 1993 (Model) | op:ilijas:dragoradi':
        '2026-12-07, RBiH in the apr1992 snapshot but RS by the t60 prestage: the 1st Romanija stands on it t60-105 in both 188w I1+B1 runs (calib-oct95t, §362); calibration assumption (owner directive 2026-11-05), not a sourced roster.',
    'Ilijaš Line Hold 1993 (Model) | op:ilijas:krivajevici':
        '2026-12-07, RBiH in the apr1992 snapshot but RS by the t60 prestage: the 3rd Sarajevo stands on it t63-68 and t78-105 in both 188w I1+B1 runs (calib-oct95t, §362, §364.1); calibration assumption (owner directive 2026-11-05), not a sourced roster.',
    'Srednje Attack (Model) | op:vares:toljenak':
        '2026-12-06, RS at t0 by design: the Toljenak Attack (Model) takes Toljenak at t136 and Srednje opens at t138 from it (calib2 apr1995 P40); calibration assumption (owner directive 2026-11-05), not a sourced roster.',
};

/** R1c allowlist: ops authored with assembled > viable. */
const ASSEMBLED_ABOVE_VIABLE_ALLOWLIST: Record<string, string> = {
    'Srebrenica–Cerska Link-Up':
        '2026-11-22, by design: viable 1 / assembled 6 (lanec_b3 item 12a).',
    // Operation Zvezda 94 removed: the calibration pass set its floors to 2/2, so the row no longer violates.
    // calib2 p2b (a0b79aeec, roster 1fdf6c129) authored this row.
    'Bukvik Operation (Model)':
        '2026-12-05, calibration assumption (owner directive 2026-11-05), not a sourced roster: viable 1 / assembled 2 (215th + 108th both assemble).',
};

const opLabel = (op: PrePlannedOp): string => `${op.name} [${op.corps}]`;
const roster = (op: PrePlannedOp): Set<string> => new Set(op.axes.flatMap((axis) => axis.brigades));
const stagingCells = (op: PrePlannedOp): string[] =>
    [...new Set(op.axes.map((axis) => axis.staging_osid ?? op.staging_osid))].sort();
const isAllied = (opFaction: string, controller: string | null | undefined): boolean => {
    if (!controller) return false;
    if (controller === opFaction) return true;
    return (opFaction === 'RBiH' && controller === 'HRHB') || (opFaction === 'HRHB' && controller === 'RBiH');
};
const hasPrestage = (op: PrePlannedOp): boolean => op.prestage_from != null || op.enqueue_from != null;

describe('pre-planned operation table lint', () => {
    it('the table and the control snapshot are live (non-vacuous)', () => {
        expect(_ALL_PRE_PLANNED.length).toBeGreaterThan(25);
        expect(Object.keys(controllers).length).toBeGreaterThan(500);
        expect(_ALL_PRE_PLANNED.filter(hasPrestage).length).toBeGreaterThan(10);
        expect(_ALL_PRE_PLANNED.filter((op) => op.minimum_assembled_participants != null).length).toBeGreaterThan(5);
    });

    it('R1: authored floors never exceed the authored roster', () => {
        const violations: string[] = [];
        for (const op of _ALL_PRE_PLANNED) {
            const size = roster(op).size;
            const assembled = op.minimum_assembled_participants;
            const viable = op.minimum_viable_participants;
            if (assembled != null && assembled > size) violations.push(`${opLabel(op)}: assembled ${assembled} > roster ${size}`);
            if (viable != null && viable > size) violations.push(`${opLabel(op)}: viable ${viable} > roster ${size}`);
        }
        expect(violations).toEqual([]);
    });

    it('R1c: assembled > viable is authored only where listed, and every listed entry is still true', () => {
        const actual = _ALL_PRE_PLANNED
            .filter((op) => op.minimum_assembled_participants != null
                && op.minimum_viable_participants != null
                && op.minimum_assembled_participants > op.minimum_viable_participants)
            .map((op) => op.name)
            .sort();
        expect(actual).toEqual(Object.keys(ASSEMBLED_ABOVE_VIABLE_ALLOWLIST).sort());
    });

    it('R2: prestaged ops stage only in cells held by their faction or an ally (allowlist pins the known rows)', () => {
        const violations: string[] = [];
        const skipped: string[] = [];
        for (const op of _ALL_PRE_PLANNED) {
            if (!hasPrestage(op)) {
                skipped.push(op.name); // no prestage march: rule not evaluable, skipped explicitly
                continue;
            }
            for (const cell of stagingCells(op)) {
                if (!isAllied(op.faction, controllers[cell])) {
                    violations.push(`${op.name} | ${cell}`);
                }
            }
        }
        expect(skipped.length).toBeGreaterThan(0);
        expect(violations.sort()).toEqual(Object.keys(STAGING_CELL_ALLOWLIST).sort());
    });

    it('R2 evidence: Zvezda 94 no longer stages at the RBiH-held izbisno cell (DRINA fix 1, §79)', () => {
        const zvezda = _ALL_PRE_PLANNED.find((op) => op.name === 'Operation Zvezda 94');
        expect(zvezda).toBeDefined();
        expect(controllers['op:foca:izbisno']).toBe('RBiH');
        expect(stagingCells(zvezda!).includes('op:foca:izbisno')).toBe(false);
        expect(zvezda!.prestage_from).toBeDefined();
    });
});
