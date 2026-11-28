import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

// Orchestrator rulings §83 and §84 (2026-11-28). DRINA fix 1 is released ONCE on the historical
// run's G3 and tripwire reds. The release is recorded as dated EXPECTED-RED entries in the one shared
// list (shape { gate, mode, cell, turn, recorded, ruling, row }), owned by the open engine row
// FARZ-NEVER-LAUNCHES (§81). Matching is exact and historical only. The entries print
// RED-EXPECTED, never green, and an entry that does not fire is reported unused.
// EXPIRY: the PR that resolves §81 deletes them.
const require = createRequire(import.meta.url);
const gate = require('../tools/lib/farz_objective_gate.cjs');

const DONJA = 'op:maglaj:donja_bocinja_2';
const GORNJA = 'op:maglaj:gornja_bocinja';
const VOZUCA = 'op:zavidovici:vozuca_2';
const SPRECA = 'op:lukavac:brijesnica_donja_2';
const fail = (osid: string, reason = 'neither_attacked_nor_taken') => ({ name: osid, osid, ok: false, reason });
const pass = (osid: string) => ({ name: osid, osid, ok: true, reason: 'attacked', attack_turn: 180 });
const held = (...cells: string[]) => cells.map((cell) => ({ cell, turn: 188 }));
const the83 = (over: Record<string, unknown> = {}) => gate.splitFarzExpectedRed({
    mode: 'historical',
    livenessRows: [pass(VOZUCA), fail(DONJA), fail(GORNJA)],
    trippedLegs: ['TRIP_HELD_188'],
    legCells: { TRIP_EARLY: [], TRIP_HELD_188: held(VOZUCA, SPRECA) },
    ...over,
});
const meta = { recorded: '2026-11-28', ruling: '§83', row: 'FARZ-NEVER-LAUNCHES' };

describe('EXPECTED-RED list (§83, §84): one shape across gates', () => {
    it('holds exactly the four dated §83 entries, historical only, in the shared shape', () => {
        expect(gate.EXPECTED_RED).toEqual([
            { gate: 'G3', mode: 'historical', cell: DONJA, turn: 177, ...meta },
            { gate: 'G3', mode: 'historical', cell: GORNJA, turn: 177, ...meta },
            { gate: 'TRIP_HELD_188', mode: 'historical', cell: SPRECA, turn: 188, ...meta },
            { gate: 'TRIP_HELD_188', mode: 'historical', cell: VOZUCA, turn: 188, ...meta },
        ]);
        expect(Object.isFrozen(gate.EXPECTED_RED)).toBe(true);
        for (const x of gate.EXPECTED_RED) {
            expect(Object.isFrozen(x)).toBe(true);
            expect(Object.keys(x).sort()).toEqual(['cell', 'gate', 'mode', 'recorded', 'row', 'ruling', 'turn']);
        }
    });

    it('the exact historical case is red-expected on both G3 and the tripwire', () => {
        const s = the83();
        expect(s.g3.expected).toBe(true);
        expect(s.g3.entries.map((x: { cell: string }) => x.cell)).toEqual([DONJA, GORNJA]);
        expect(s.trip.expected).toBe(true);
        expect(s.unused).toEqual([]);
    });

    it('the emergent run never matches and has no entries', () => {
        const s = the83({ mode: 'emergent' });
        expect(s.g3.expected).toBe(false);
        expect(s.trip.expected).toBe(false);
        expect(s.unused).toEqual([]);
    });

    it('a different G3 cell set stays red', () => {
        expect(the83({ livenessRows: [fail(DONJA), pass(GORNJA)] }).g3.expected).toBe(false);
        expect(the83({ livenessRows: [fail(VOZUCA), fail(DONJA), fail(GORNJA)] }).g3.expected).toBe(false);
    });

    it('a second tripped leg, or a different held set, stays tripped', () => {
        expect(the83({ trippedLegs: ['TRIP_HELD_188', 'TRIP_EARLY'] }).trip.expected).toBe(false);
        expect(the83({ trippedLegs: ['TRIP_HELD_188', 'TRIP_STOP'] }).trip.expected).toBe(false);
        expect(the83({ trippedLegs: ['TRIP_ANCHORS'] }).trip.expected).toBe(false);
        expect(the83({ legCells: { TRIP_EARLY: [], TRIP_HELD_188: held(VOZUCA, DONJA) } }).trip.expected).toBe(false);
        expect(the83({ legCells: { TRIP_EARLY: [], TRIP_HELD_188: held(VOZUCA) } }).trip.expected).toBe(false);
    });

    it('an early-leg entry (another lane, same shape) matches only its exact cells and turns', () => {
        const early = [{ gate: 'TRIP_EARLY', mode: 'emergent', cell: DONJA, turn: 115, ...meta }];
        const at = (cells: Array<{ cell: string; turn: number }>) => gate.splitFarzExpectedRed({
            mode: 'emergent', livenessRows: [], trippedLegs: ['TRIP_EARLY'],
            legCells: { TRIP_EARLY: cells, TRIP_HELD_188: [] }, expected: early,
        });
        expect(at([{ cell: DONJA, turn: 115 }]).trip.expected).toBe(true);
        expect(at([{ cell: DONJA, turn: 116 }]).trip.expected).toBe(false);
        expect(at([{ cell: DONJA, turn: 115 }, { cell: SPRECA, turn: 123 }]).trip.expected).toBe(false);
    });

    it('trippedLegIds names the same legs receiptTripwire trips', () => {
        const anchors = { known: true, passed: 31, total: 31, failed: [] };
        expect(gate.trippedLegIds({ earlyCells: [1], stoppingCells: [], farzCellsAt188: 2, anchors })).toEqual(['TRIP_HELD_188']);
        expect(gate.trippedLegIds({ earlyCells: [1, 2], stoppingCells: [1, 2, 3, 4], farzCellsAt188: 4, anchors: { known: false } }))
            .toEqual(['TRIP_EARLY', 'TRIP_STOP', 'TRIP_ANCHORS']);
        expect(gate.receiptTripwire({ earlyCells: [1], stoppingCells: [], farzCellsAt188: 2, anchors })).toHaveLength(1);
    });

    it('an entry that does not fire is reported unused', () => {
        const s = the83({ livenessRows: [pass(DONJA), pass(GORNJA)], trippedLegs: [], legCells: { TRIP_EARLY: [], TRIP_HELD_188: held(VOZUCA, SPRECA, DONJA, GORNJA) } });
        expect(s.g3.expected).toBe(false);
        expect(s.trip.expected).toBe(false);
        expect(s.unused).toHaveLength(4);
    });

    it('the verify tool releases G3 and the tripwire only on the exact match and never prints them as a pass', () => {
        const src = readFileSync(new URL('../tools/verify_checkpoints.cjs', import.meta.url), 'utf8');
        expect(src).toMatch(/const farzX = splitFarzExpectedRed\(\{/);
        expect(src).toMatch(/trippedLegs: trippedLegIds\(\{ earlyCells, stoppingCells: stopCells, farzCellsAt188: heldAt188, anchors \}\)/);
        expect(src).toMatch(/if \(!liveness\.ok && !farzX\.g3\.expected\) farzGateBroken\+\+;/);
        expect(src).toMatch(/const tripped = trips\.length > 0 && !farzX\.trip\.expected && FARZ_GUARD_ENFORCED;/);
        expect(src).toMatch(/RED-EXPECTED \$\{r\.reason\}[^\n]*NOT green/);
        expect(src).toMatch(/RED-EXPECTED: \$\{t\}[^\n]*NOT within bounds/);
        expect(src).toMatch(/tripwire'\]\.filter\(Boolean\)\.join\(' \+ '\)\} RED-EXPECTED, owned by[^\n]*NOT green/);
    });
});
