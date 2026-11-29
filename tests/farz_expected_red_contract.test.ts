import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

// Orchestrator rulings §83, §84 and §89 (2026-11-28). DRINA fix 1 was released ONCE on the
// historical run's G3 and tripwire reds, recorded as dated EXPECTED-RED entries in the one shared
// list (shape { gate, mode, cell, turn, recorded, ruling, row }), owned by the open engine row
// FARZ-NEVER-LAUNCHES (§81). §89: the list describes main exactly, so each PR's list equals what its
// own merge pair fires. SOLE-DEFENDER-STRIP's pair fires G3 on Gornja Bočinja only (the same row,
// the same mechanism, a strict subset), so G3 is re-recorded to that cell and the two unfired w188
// entries are deleted. Matching is exact and historical only. Entries print RED-EXPECTED, never
// green, and an entry that does not fire is reported unused.
// EXPIRY: the PR that resolves §81 deletes them.
// §107(3) (2026-11-29): ALLIANCE-HOLDS-PREFIRE's pair no longer fires the Gornja Bočinja G3 row, so
// the entry is deleted and main's list is empty. The matching rules below are pinned on the same
// entry passed in as a fixture (`expected:`), so the exact-match contract keeps its coverage.
const require = createRequire(import.meta.url);
const gate = require('../tools/lib/farz_objective_gate.cjs');

const DONJA = 'op:maglaj:donja_bocinja_2';
const GORNJA = 'op:maglaj:gornja_bocinja';
const VOZUCA = 'op:zavidovici:vozuca_2';
const SPRECA = 'op:lukavac:brijesnica_donja_2';
const fail = (osid: string, reason = 'neither_attacked_nor_taken') => ({ name: osid, osid, ok: false, reason });
const pass = (osid: string) => ({ name: osid, osid, ok: true, reason: 'attacked', attack_turn: 180 });
const held = (...cells: string[]) => cells.map((cell) => ({ cell, turn: 188 }));
const meta = { recorded: '2026-11-28', ruling: '§83/§89', row: 'FARZ-NEVER-LAUNCHES' };
// The deleted §89 G3 entry, kept as a fixture in the shared shape.
const G3_FIXTURE = [{ gate: 'G3', mode: 'historical', cell: GORNJA, turn: 177, ...meta }];
// SDS's pair (sds3): Vozuća taken t178, Donja Bočinja taken t182, Gornja Bočinja neither; tripwire within bounds.
const theSds = (over: Record<string, unknown> = {}) => gate.splitFarzExpectedRed({
    mode: 'historical',
    livenessRows: [pass(VOZUCA), pass(DONJA), fail(GORNJA)],
    trippedLegs: [],
    legCells: { TRIP_EARLY: [], TRIP_HELD_188: held(VOZUCA, SPRECA, DONJA) },
    expected: G3_FIXTURE,
    ...over,
});

describe('EXPECTED-RED list (§83, §84, §89, §107): one shape across gates, equal to what main fires', () => {
    it('is empty on main: the G3 Gornja Bočinja entry no longer fires and is deleted (§107(3))', () => {
        expect(gate.EXPECTED_RED).toEqual([]);
        expect(Object.isFrozen(gate.EXPECTED_RED)).toBe(true);
        expect(gate.expectedRedFor('G3', 'historical')).toEqual([]);
        expect(gate.expectedRedFor('TRIP_HELD_188', 'historical')).toEqual([]);
        expect(gate.expectedRedFor('TRIP_EARLY', 'emergent')).toEqual([]);
    });

    it('with the list empty, a failing G3 cell stays red', () => {
        const s = gate.splitFarzExpectedRed({
            mode: 'historical', livenessRows: [pass(VOZUCA), pass(DONJA), fail(GORNJA)], trippedLegs: [],
            legCells: { TRIP_EARLY: [], TRIP_HELD_188: [] },
        });
        expect(s.g3.expected).toBe(false);
        expect(s.unused).toEqual([]);
    });

    it('the exact historical case is red-expected on G3, and nothing else is used', () => {
        const s = theSds();
        expect(s.g3.expected).toBe(true);
        expect(s.g3.entries.map((x: { cell: string }) => x.cell)).toEqual([GORNJA]);
        expect(s.trip.expected).toBe(false);
        expect(s.unused).toEqual([]);
    });

    it('the emergent run never matches and has no entries', () => {
        const s = theSds({ mode: 'emergent' });
        expect(s.g3.expected).toBe(false);
        expect(s.trip.expected).toBe(false);
        expect(s.unused).toEqual([]);
    });

    it('a different or larger G3 cell set stays red (widening needs a ruling, §89)', () => {
        expect(theSds({ livenessRows: [fail(DONJA), fail(GORNJA)] }).g3.expected).toBe(false);
        expect(theSds({ livenessRows: [fail(DONJA), pass(GORNJA)] }).g3.expected).toBe(false);
        expect(theSds({ livenessRows: [fail(VOZUCA), fail(GORNJA)] }).g3.expected).toBe(false);
    });

    it('any tripped leg stays tripped: no tripwire entries remain', () => {
        for (const legs of [['TRIP_HELD_188'], ['TRIP_EARLY'], ['TRIP_STOP'], ['TRIP_ANCHORS']]) {
            expect(theSds({ trippedLegs: legs, legCells: { TRIP_EARLY: [{ cell: DONJA, turn: 115 }], TRIP_HELD_188: held(VOZUCA) } }).trip.expected).toBe(false);
        }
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
        const s = theSds({ livenessRows: [pass(DONJA), pass(GORNJA)] });
        expect(s.g3.expected).toBe(false);
        expect(s.trip.expected).toBe(false);
        expect(s.unused.map((x: { cell: string }) => x.cell)).toEqual([GORNJA]);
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
