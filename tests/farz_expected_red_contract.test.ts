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
// §97 (2026-11-29): the tripwire's early count leg (TRIP_EARLY) retired, with its release history
// (§67, §84, §94). TRIP_EARLY is no longer an expectable leg, and an entry naming it is rejected.
// ERC-3 + DLNR (2026-11-29; §89, §105): the stack's pair attacks all four Farz cells in the
// historical run, so the G3 entry does not fire and is DELETED. The list is empty. The matching
// tests below keep their force by passing the deleted record as an explicit fixture.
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
// The deleted §83/§89 record, as a fixture: one G3 entry, historical only, in the shared shape.
const SDS_RECORD = Object.freeze([Object.freeze({ gate: 'G3', mode: 'historical', cell: GORNJA, turn: 177, ...meta })]);
// SDS's pair (sds3): Vozuća taken t178, Donja Bočinja taken t182, Gornja Bočinja neither; tripwire within bounds.
const theSds = (over: Record<string, unknown> = {}) => gate.splitFarzExpectedRed({
    mode: 'historical',
    livenessRows: [pass(VOZUCA), pass(DONJA), fail(GORNJA)],
    trippedLegs: [],
    legCells: { TRIP_HELD_188: held(VOZUCA, SPRECA, DONJA) },
    expected: SDS_RECORD,
    ...over,
});

// The deleted PRESTAGE-OWNED-GUARD §117 cross-over record (INTEL-RESET's ir3 attacks Gornja Bočinja
// at t183 hist / t182 emer, so under §89 it is deleted from main's list), kept as a fixture.
const PRESTAGE_RECORD = Object.freeze([Object.freeze({
    gate: 'G3', mode: 'historical', cell: GORNJA, turn: 177,
    operation: 'arbih_3rd_corps:Operation Farz 95:t179',
    crossover: { from_w: [104, 156], at_w: 188, pr_hash: '9e6818c21090aee5', main_hash: '9e6818c21090aee5', replay: 'hash-equal' },
    mechanism: "Farz's last objective: three serial objectives need until week 185 and the ceasefire is week 186",
    recorded: '2026-11-30', ruling: '§117',
})]);

// The deleted WAR-CARDS BUGOJNO records (§117 C, §152, §153; recorded 2026-12-01), kept as a fixture.
// HVO-1993 hv5's emergent pair (#943; lane C s52) attacks all four Farz cells (Vozuća t180, Gornja
// Bočinja t182, Donja Bočinja t183, Spreča t186) and its tripwire is within bounds, so under §89's
// exact-main rule (§153.1) every cell of both records is deleted from main's list.
const URAGAN_RECORDS = Object.freeze([
    Object.freeze({
        gate: 'G3', mode: 'emergent', turn: 177, cells: Object.freeze([DONJA, GORNJA]),
        operation: 'arbih_2nd_corps:Operation Uragan 95:t179',
        mechanism: 'Uragan 95 takes Vozuća at t180 and ends objectives_taken at t181, before either Bočinja cell is attacked',
    }),
    Object.freeze({
        gate: 'TRIP_HELD_188', mode: 'emergent', turn: 188, cells: Object.freeze([VOZUCA, SPRECA]),
        operation: 'arbih_2nd_corps:Operation Uragan 95:t179',
        mechanism: 'only Vozuća and Spreča are RBiH at w188; the Bočinja cells stay RS because Uragan 95 ends at Vozuća',
    }),
]);
const URAGAN_ENTRIES = Object.freeze(URAGAN_RECORDS.flatMap((r) => gate.expandCellRecord(r, {
    recorded: '2026-12-01', ruling: '§117 C, §152, §153', secondEntryRuling: '§153 (one cause, one operation, one W156 cross-over)',
    crossover: Object.freeze({ from_w: Object.freeze([156]), at_w: 188, pr_hash: '8243ffd7911f822f', main_hash: '8243ffd7911f822f', replay: 'hash-equal' }),
})));
const uraganFor = (g: string) => URAGAN_ENTRIES.filter((x: { gate: string }) => x.gate === g);

describe('EXPECTED-RED list (§83, §84, §89, §105): one shape across gates, equal to what main fires', () => {
    it('holds only the §125.3 G1 standing reading; no Farz-gate entry in either mode (ir3 deleted PRESTAGE-OWNED-GUARD, hv5 #943 the war cards\' Uragan records, §89)', () => {
        expect(gate.EXPECTED_RED.map((x: { gate: string }) => x.gate)).toEqual(['G1']);
        expect(Object.isFrozen(gate.EXPECTED_RED)).toBe(true);
        expect(gate.expectedRedFor('G3', 'emergent')).toEqual([]);
        expect(gate.expectedRedFor('TRIP_HELD_188', 'emergent')).toEqual([]);
        expect(gate).not.toHaveProperty('WAR_CARDS_URAGAN_RECORDS');
        expect(gate.expectedRedFor('G3', 'historical')).toEqual([]);
        expect(gate.expectedRedFor('G4', 'historical')).toEqual([]);
        expect(gate.expectedRedFor('G4', 'emergent')).toEqual([]);
        // ir3's and hv5's shape (all four Farz cells attacked or taken) has no G3 red. Nothing is
        // red-expected or unused in either mode; against the deleted Uragan records the emergent run
        // reports all four cells unused, which is the §89 signal that deleted them.
        const ir3 = { livenessRows: [pass(VOZUCA), pass(DONJA), pass(GORNJA), pass(SPRECA)], trippedLegs: [], legCells: { TRIP_HELD_188: held(VOZUCA, SPRECA, DONJA, GORNJA) } };
        for (const mode of ['historical', 'emergent']) {
            const s = gate.splitFarzExpectedRed({ mode, ...ir3 });
            expect(s.g3.expected).toBe(false);
            expect(s.trip.expected).toBe(false);
            expect(s.unused).toEqual([]);
        }
        expect(gate.splitFarzExpectedRed({ mode: 'emergent', ...ir3, expected: URAGAN_ENTRIES }).unused).toHaveLength(4);
        // The deleted record still matches only the SDS shape (Gornja Bočinja the only red), in historical mode only.
        const liveness = { livenessRows: [pass(VOZUCA), pass(DONJA), fail(GORNJA)], trippedLegs: [], legCells: { TRIP_HELD_188: held(VOZUCA, SPRECA, DONJA) } };
        const hist = gate.splitFarzExpectedRed({ mode: 'historical', ...liveness, expected: PRESTAGE_RECORD });
        expect(hist.g3.expected).toBe(true);
        expect(hist.unused).toEqual([]);
        const bare = gate.splitFarzExpectedRed({ mode: 'emergent', ...liveness, expected: PRESTAGE_RECORD });
        expect(bare.g3.expected).toBe(false);
        expect(bare.unused).toEqual([]);
        // On ir3's shape the deleted record would be unused: that is why §89 deletes it.
        expect(gate.splitFarzExpectedRed({ mode: 'historical', ...ir3, expected: PRESTAGE_RECORD }).unused).toHaveLength(1);
        // A different red cell set is not released by the record, and the record is reported unused.
        const other = gate.splitFarzExpectedRed({ mode: 'historical', ...liveness, livenessRows: [pass(VOZUCA), fail(DONJA), fail(GORNJA)], expected: PRESTAGE_RECORD });
        expect(other.g3.expected).toBe(false);
        expect(other.unused).toHaveLength(1);
        // §89: no tripwire entries remain; §97 retired the early leg, so no TRIP_EARLY entry can exist.
        expect(gate.expectedRedFor('TRIP_HELD_188', 'historical')).toEqual([]);
        expect(gate.expectedRedFor('TRIP_EARLY', 'emergent')).toEqual([]);
        expect(gate.expectedRedFor('TRIP_EARLY', 'historical')).toEqual([]);
    });

    it('a record matching the historical case exactly is red-expected on G3, and nothing else is used', () => {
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
        for (const legs of [['TRIP_HELD_188'], ['TRIP_STOP'], ['TRIP_ANCHORS']]) {
            expect(theSds({ trippedLegs: legs, legCells: { TRIP_HELD_188: held(VOZUCA) } }).trip.expected).toBe(false);
        }
    });

    it('§97: TRIP_EARLY is not an expectable leg, and an entry naming it is rejected in either mode', () => {
        expect(gate.TRIP_EXPECTABLE_LEGS).toEqual(['TRIP_STOP', 'TRIP_HELD_188']);
        for (const mode of ['historical', 'emergent']) {
            const early = [{ gate: 'TRIP_EARLY', mode, cell: DONJA, turn: 115, ...meta }];
            expect(() => gate.splitFarzExpectedRed({
                mode, livenessRows: [], trippedLegs: [], legCells: { TRIP_HELD_188: [] }, expected: early,
            })).toThrow(/not an expectable gate/);
            expect(() => gate.splitG1ExpectedRed([], { mode, expected: early })).toThrow(/not an expectable gate/);
        }
    });

    it('trippedLegIds names the same legs receiptTripwire trips', () => {
        const anchors = { known: true, passed: 31, total: 31, failed: [] };
        expect(gate.trippedLegIds({ stoppingCells: [], farzCellsAt188: 2, anchors })).toEqual(['TRIP_HELD_188']);
        expect(gate.trippedLegIds({ stoppingCells: [1, 2, 3, 4], farzCellsAt188: 4, anchors: { known: false } }))
            .toEqual(['TRIP_STOP', 'TRIP_ANCHORS']);
        expect(gate.receiptTripwire({ stoppingCells: [], farzCellsAt188: 2, anchors })).toHaveLength(1);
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
        expect(src).toMatch(/trippedLegs: trippedLegIds\(\{ stoppingCells: stopCells, farzCellsAt188: heldAt188, anchors \}\)/);
        expect(src).toMatch(/if \(!liveness\.ok && !farzX\.g3\.expected\) farzGateBroken\+\+;/);
        expect(src).toMatch(/const tripped = trips\.length > 0 && !farzX\.trip\.expected && FARZ_GUARD_ENFORCED;/);
        expect(src).toMatch(/RED-EXPECTED \$\{r\.reason\}[^\n]*NOT green/);
        expect(src).toMatch(/RED-EXPECTED: \$\{t\}[^\n]*NOT within bounds/);
        expect(src).toMatch(/tripwire'\]\.filter\(Boolean\)\.join\(' \+ '\)\} RED-EXPECTED, owned by[^\n]*NOT green/);
    });
});

// WAR-CARDS BUGOJNO (rulings §117 C, §152, §153; 2026-12-01). One dated record per gate covers two cells;
// the per-cell entries the matchers read carry the cross-over, and the second cell carries §153's
// second-entry ruling (§117 C5). Emergent only. cp1's emergent shape: Vozuća taken t180 (Uragan 95),
// Spreča taken t182 (Slap 3), both Bočinja cells neither attacked nor taken; w188 holds Vozuća and Spreča.
// DELETED from main's list by HVO-1993 hv5 (#943, §89); the matching is kept by the fixture above.
describe('war cards (§153): the deleted emergent Uragan 95 record on G3 and TRIP_HELD_188, as a fixture', () => {
    const cp1Shape = {
        livenessRows: [pass(VOZUCA), fail(DONJA), fail(GORNJA), pass(SPRECA)],
        trippedLegs: ['TRIP_HELD_188'],
        legCells: { TRIP_HELD_188: held(VOZUCA, SPRECA) },
        expected: URAGAN_ENTRIES,
    };

    it('is one record per gate, expanded per cell, with one W156 hash-equal cross-over and §153 on the second cell', () => {
        expect(URAGAN_RECORDS.map((r: { gate: string; cells: readonly string[] }) => `${r.gate}:${r.cells.join(',')}`))
            .toEqual([`G3:${DONJA},${GORNJA}`, `TRIP_HELD_188:${VOZUCA},${SPRECA}`]);
        expect(gate.assertExpectable(URAGAN_ENTRIES)).toEqual(URAGAN_ENTRIES);
        for (const g of ['G3', 'TRIP_HELD_188']) {
            const entries = uraganFor(g);
            expect(entries).toHaveLength(2);
            for (const x of entries) {
                expect(x.crossover).toEqual({ from_w: [156], at_w: 188, pr_hash: '8243ffd7911f822f', main_hash: '8243ffd7911f822f', replay: 'hash-equal' });
                expect(x.operation).toBe('arbih_2nd_corps:Operation Uragan 95:t179');
                expect(x.recorded).toBe('2026-12-01');
            }
            expect(entries[0].second_entry_ruling).toBeUndefined();
            expect(entries[1].second_entry_ruling).toMatch(/§153/);
        }
    });

    it('without §153 the second cell is refused (§117 C5)', () => {
        const [first, second] = uraganFor('G3');
        const { second_entry_ruling: _drop, ...bare } = second;
        expect(() => gate.assertExpectable([first, bare])).toThrow(/second open G3 entry in emergent mode/);
    });

    it('matches cp1\'s emergent shape exactly: G3 and the tripwire are red-expected, nothing unused', () => {
        const s = gate.splitFarzExpectedRed({ mode: 'emergent', ...cp1Shape });
        expect(s.g3.expected).toBe(true);
        expect(s.trip.expected).toBe(true);
        expect(s.unused).toEqual([]);
    });

    it('does not apply in historical mode, and a third cell or a different held set stays red (a new ruling)', () => {
        const hist = gate.splitFarzExpectedRed({ mode: 'historical', ...cp1Shape });
        expect(hist.g3.expected).toBe(false);
        expect(hist.trip.expected).toBe(false);
        const wider = gate.splitFarzExpectedRed({ mode: 'emergent', ...cp1Shape, livenessRows: [fail(VOZUCA), fail(DONJA), fail(GORNJA), pass(SPRECA)] });
        expect(wider.g3.expected).toBe(false);
        const otherHeld = gate.splitFarzExpectedRed({ mode: 'emergent', ...cp1Shape, legCells: { TRIP_HELD_188: held(VOZUCA, DONJA) } });
        expect(otherHeld.trip.expected).toBe(false);
    });
});
