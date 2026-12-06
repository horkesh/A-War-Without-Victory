import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

// Orchestrator ruling §97 (2026-11-29; Fable consult 16, appendix B and Rulings (c)): the tripwire's
// early-fall COUNT leg (bound 1, TRIP_EARLY) is replaced by a GATE with bound 0. Any Farz cell that
// falls before week 144 (January 1995) fails the gate in either mode, a merge bar. A fall in weeks
// 144-176 (up to the Farz liveness / planning turn, 177) is a recorded SHAPE row with its cell, week
// and operation, not a merge bar. The EXPECTED_RED TRIP_EARLY shape retires with the count, and the
// early-leg release history (§67, §84, §94) is superseded. Historian frame: Ozren held through 1994;
// Farz is September 1995.
const require = createRequire(import.meta.url);
const gate = require('../tools/lib/farz_objective_gate.cjs');

const VOZUCA = 'op:zavidovici:vozuca_2';
const DONJA = 'op:maglaj:donja_bocinja_2';
const GORNJA = 'op:maglaj:gornja_bocinja';
const BRIJESNICA = 'op:lukavac:brijesnica_donja_2';
const CELLS = [['Vozuća', VOZUCA], ['donja', DONJA], ['gornja', GORNJA], ['Spreča', BRIJESNICA]];

function cap(osid: string, turn: number, attacker: string, op: string | null, mechanism = 'combat') {
    const battle_id = `${turn}:${osid}:${attacker}`;
    const event = { settlement_id: osid, to: 'RBiH', mechanism, turn, attacker_brigade: attacker, battle_id };
    const battle: Record<string, unknown> = { battle_id, target_osid: osid, attacker_brigade: attacker, attacker_won: true };
    if (op) battle.operation_id = op;
    return { event, battle };
}
const run = (caps: ReturnType<typeof cap>[]) => ({
    cells: CELLS, events: caps.map((c) => c.event), battleById: new Map(caps.map((c) => [c.event.battle_id, c.battle])),
});
const OP = 'arbih_3rd_corps:Operacija Slap:t142';

describe('§97 early-fall GATE (bound 0, before week 144)', () => {
    it('names its constants: gate before week 144, bound 0; shape row up to the liveness turn 177', () => {
        expect(gate.FARZ_EARLY_GATE_BEFORE_TURN).toBe(144);
        expect(gate.FARZ_EARLY_GATE_MAX_CELLS).toBe(0);
        expect(gate.FARZ_LIVENESS_TURN).toBe(177);
    });

    it('a fall at week 143 fails the gate', () => {
        const g = gate.earlyFallGate(run([cap(BRIJESNICA, 143, 'b3', OP)]));
        expect(g.ok).toBe(false);
        expect(g.cells).toEqual([BRIJESNICA]);
        expect(g.rows).toEqual([{ osid: BRIJESNICA, turn: 143, attacker: 'b3', mechanism: 'combat', operation_ids: [OP] }]);
    });

    it('an unmanned fall fails in either mode, and only a §117 cross-over record can release it', () => {
        // Main's own emergent Brijesnica Donja fall (wk 133, no brigade on the cell) is red, by any mechanism.
        const r = run([cap(BRIJESNICA, 133, 'b3', null, 'probe')]);
        const hist = gate.earlyFallGate({ ...r, mode: 'historical' });
        expect(hist.ok).toBe(false);
        expect(gate.earlyFallGate({ ...r, mode: 'emergent', standingAt: () => [] })).toEqual(hist);
        // No brigade log: emergent fails closed, exactly as historical.
        expect(gate.earlyFallGate({ ...r, mode: 'emergent' })).toEqual(hist);
        expect(gate.earlyFallGate({ ...r, mode: 'emergent', standingAt: null })).toEqual(hist);
        expect(gate.EXPECTED_RED.some((x: { gate: string }) => x.gate === 'TRIP_EARLY')).toBe(false);
        // Main carries no G4 entry (§89 deleted DIGIN's, §117), so this Spreča fall stays red.
        expect(gate.EXPECTED_RED.filter((x: { gate: string }) => x.gate === 'G4').every((x: { cell: string }) => x.cell !== BRIJESNICA)).toBe(true);
        // §117 C: TRIP_EARLY stays retired; a G4 entry in the old engine-row shape is rejected, because
        // G4 is released only by a cross-over record that replays on main's code (guard_bar_contract).
        for (const mode of ['historical', 'emergent']) {
            const rowShape = (g: string) => [{ gate: g, mode, cell: BRIJESNICA, turn: 133, recorded: '2026-11-29', ruling: '§97', row: 'X' }];
            expect(() => gate.splitFarzExpectedRed({
                mode, livenessRows: [], trippedLegs: [], legCells: { TRIP_HELD_188: [] }, expected: rowShape('TRIP_EARLY'),
            })).toThrow(/not an expectable gate/);
            expect(() => gate.splitFarzExpectedRed({
                mode, livenessRows: [], trippedLegs: [], legCells: { TRIP_HELD_188: [] }, expected: rowShape('G4'),
            })).toThrow(/needs a §117 cross-over record/);
            expect(gate.splitEarlyFallExpectedRed(hist.rows, { mode }).expected).toBe(false);
        }
    });

    it('a fall at week 144 does not fail the gate but is a shape row with cell, week and operation', () => {
        const r = run([cap(DONJA, 144, 'b3', OP)]);
        expect(gate.earlyFallGate(r).ok).toBe(true);
        expect(gate.earlyFallShapeRows(r)).toEqual([{ osid: DONJA, turn: 144, attacker: 'b3', mechanism: 'combat', operation_ids: [OP] }]);
    });

    it('a fall at week 176 is in the shape row; a fall at week 177 is in neither', () => {
        const r = run([cap(GORNJA, 176, 'b2', null), cap(VOZUCA, 177, 'b3', OP)]);
        expect(gate.earlyFallGate(r).ok).toBe(true);
        expect(gate.earlyFallShapeRows(r)).toEqual([{ osid: GORNJA, turn: 176, attacker: 'b2', mechanism: 'combat', operation_ids: [] }]);
    });

    it('a run with no fall before 144 passes; RS captures never count', () => {
        const rsTake = { ...cap(VOZUCA, 20, 'rs', null), event: { ...cap(VOZUCA, 20, 'rs', null).event, to: 'RS' } };
        const r = run([rsTake, cap(DONJA, 150, 'b3', OP), cap(GORNJA, 181, 'b3', 'arbih_3rd_corps:Operation Farz 95:t178')]);
        const g = gate.earlyFallGate(r);
        expect(g).toEqual({ ok: true, cells: [], rows: [], manned: [] });
        expect(gate.earlyFallShapeRows(r).map((x: { osid: string }) => x.osid)).toEqual([DONJA]);
    });

    it('rows are sorted by week, then cell (stable, input-order free)', () => {
        const caps = [cap(VOZUCA, 140, 'b3', OP), cap(DONJA, 100, 'b3', OP), cap(BRIJESNICA, 100, 'b2', null)];
        const a = gate.earlyFallGate(run(caps));
        const b = gate.earlyFallGate(run([...caps].reverse()));
        expect(a).toEqual(b);
        expect(a.rows.map((x: { osid: string; turn: number }) => `${x.turn}:${x.osid}`))
            .toEqual([`100:${BRIJESNICA}`, `100:${DONJA}`, `140:${VOZUCA}`]);
        expect(a.cells).toEqual([BRIJESNICA, DONJA, VOZUCA].sort());
    });
});

describe('§99 amendment: emergent mode gates only an UNMANNED fall before week 144', () => {
    // A brigade log: the 2nd Armored stands on Brijesnica after week 136 (stk1 emer's t137 fall);
    // nobody but RBiH stands on it after week 132 (main emer's t133 fall).
    const LOG = [
        { turn: 136, brigade_id: 'rs_2nd_armored', faction: 'RS', location_osid: BRIJESNICA },
        { turn: 136, brigade_id: 'arbih_1st_olovo', faction: 'RBiH', location_osid: DONJA },
        { turn: 137, brigade_id: 'arbih_1st_olovo', faction: 'RBiH', location_osid: BRIJESNICA },
        { turn: 132, brigade_id: 'arbih_116th_mountain', faction: 'RBiH', location_osid: BRIJESNICA },
        { turn: 139, brigade_id: 'rs_1st_krnjin', faction: 'RS', location_osid: VOZUCA },
        { turn: 139, brigade_id: 'rs_1st_doboj', faction: 'RS', location_osid: VOZUCA },
    ].map((r) => JSON.stringify(r)).join('\n');
    const standingAt = gate.standingFromTemporalLog(LOG);

    it('reads non-RBiH brigades on a cell after a week, sorted; an absent log is null', () => {
        expect(standingAt(BRIJESNICA, 136)).toEqual(['rs_2nd_armored']);
        expect(standingAt(BRIJESNICA, 132)).toEqual([]);
        expect(standingAt(BRIJESNICA, 137)).toEqual([]);
        expect(standingAt(VOZUCA, 139)).toEqual(['rs_1st_doboj', 'rs_1st_krnjin']);
        expect(gate.standingFromTemporalLog(null)).toBeNull();
        expect(gate.standingFromTemporalLog(undefined)).toBeNull();
    });

    it('Codex #919: a destroyed, inactive or empty brigade on the cell does not man it, so the fall stays red', () => {
        // Real run rows (calib2-apr1995-a2 h188_D_mil) carry status 'inactive', lifecycle 'destroyed',
        // personnel 0 and still keep their last location_osid.
        const DEAD_LOG = [
            { turn: 136, brigade_id: 'rs_dead', faction: 'RS', location_osid: BRIJESNICA, status: 'inactive', lifecycle_status: 'destroyed', personnel: 0 },
            { turn: 136, brigade_id: 'rs_inactive', faction: 'RS', location_osid: BRIJESNICA, status: 'inactive', lifecycle_status: null, personnel: 400 },
            { turn: 136, brigade_id: 'rs_merged', faction: 'RS', location_osid: BRIJESNICA, status: 'active', lifecycle_status: 'merged', personnel: 400 },
            { turn: 136, brigade_id: 'rs_empty', faction: 'RS', location_osid: BRIJESNICA, status: 'active', lifecycle_status: null, personnel: 0 },
            { turn: 139, brigade_id: 'rs_live', faction: 'RS', location_osid: VOZUCA, status: 'active', lifecycle_status: null, personnel: 800 },
            { turn: 139, brigade_id: 'rs_dead2', faction: 'RS', location_osid: VOZUCA, status: 'inactive', lifecycle_status: 'destroyed', personnel: 0 },
        ].map((r) => JSON.stringify(r)).join('\n');
        const at = gate.standingFromTemporalLog(DEAD_LOG);
        expect(at(BRIJESNICA, 136)).toEqual([]);
        expect(at(VOZUCA, 139)).toEqual(['rs_live']);
        const g = gate.earlyFallGate({ ...run([cap(BRIJESNICA, 137, 'arbih_1st_olovo', OP)]), mode: 'emergent', standingAt: at });
        expect(g.ok).toBe(false);
        expect(g.cells).toEqual([BRIJESNICA]);
        expect(g.manned).toEqual([]);
    });

    it('emergent: a manned fall (a brigade on the cell the week before) passes the gate and is recorded', () => {
        const r = run([cap(BRIJESNICA, 137, 'arbih_1st_olovo', OP)]);
        const g = gate.earlyFallGate({ ...r, mode: 'emergent', standingAt });
        expect(g.ok).toBe(true);
        expect(g.cells).toEqual([]);
        expect(g.rows).toEqual([]);
        expect(g.manned).toEqual([{ osid: BRIJESNICA, turn: 137, attacker: 'arbih_1st_olovo', mechanism: 'combat', operation_ids: [OP], standing: ['rs_2nd_armored'] }]);
    });

    it('emergent: an unmanned fall stays red (main emer t133)', () => {
        const r = run([cap(BRIJESNICA, 133, 'arbih_116th_mountain', null)]);
        const g = gate.earlyFallGate({ ...r, mode: 'emergent', standingAt });
        expect(g.ok).toBe(false);
        expect(g.cells).toEqual([BRIJESNICA]);
        expect(g.manned).toEqual([]);
    });

    it('historical: unchanged, a manned fall before week 144 is still red', () => {
        const r = run([cap(BRIJESNICA, 137, 'arbih_1st_olovo', OP)]);
        const g = gate.earlyFallGate({ ...r, mode: 'historical', standingAt });
        expect(g.ok).toBe(false);
        expect(g.cells).toEqual([BRIJESNICA]);
        expect(g.manned).toEqual([]);
        expect(gate.earlyFallGate(r)).toEqual(g);
    });

    it('emergent: manned and unmanned falls split per row; week 144 is never gated', () => {
        const r = run([cap(BRIJESNICA, 137, 'b2', OP), cap(VOZUCA, 140, 'b3', OP), cap(GORNJA, 144, 'b3', OP)]);
        const g = gate.earlyFallGate({ ...r, mode: 'emergent', standingAt });
        expect(g.cells).toEqual([]);
        expect(g.manned.map((x: { osid: string }) => x.osid)).toEqual([BRIJESNICA, VOZUCA]);
        const unmanned = gate.earlyFallGate({ ...run([cap(DONJA, 140, 'b3', OP)]), mode: 'emergent', standingAt });
        expect(unmanned.cells).toEqual([DONJA]);
        expect(gate.earlyFallShapeRows(r).map((x: { osid: string }) => x.osid)).toEqual([GORNJA]);
    });
});

describe('§97: TRIP_EARLY retires; the other tripwire legs are unchanged', () => {
    const anchors = { known: true, passed: 29, total: 31, failed: [] };
    const ok = { stoppingCells: ['a', 'b', 'c'], farzCellsAt188: 3, anchors };

    it('TRIP_EARLY is no longer an expectable leg and the bound has no early count', () => {
        expect(gate.TRIP_EXPECTABLE_LEGS).toEqual(['TRIP_STOP', 'TRIP_HELD_188']);
        expect(gate.TRIP_EXPECTABLE_LEGS).not.toContain('TRIP_EARLY');
        expect(gate.TRIPWIRE_BOUNDS).toEqual({ maxStoppingLineCells: 3, minFarzCellsAt188: 3, minAnchorsPassed: 29 });
        expect('maxEarlyFarzCells' in gate.TRIPWIRE_BOUNDS).toBe(false);
    });

    it('early cells never trip the tripwire, however many', () => {
        expect(gate.trippedLegIds({ ...ok, earlyCells: ['x', 'y', 'z'] })).toEqual([]);
        expect(gate.receiptTripwire({ ...ok, earlyCells: ['x', 'y', 'z'] })).toEqual([]);
    });

    it('the stopping-line, w188 and anchor legs trip as before', () => {
        expect(gate.receiptTripwire(ok)).toEqual([]);
        expect(gate.trippedLegIds({ ...ok, stoppingCells: ['a', 'b', 'c', 'd'] })).toEqual(['TRIP_STOP']);
        expect(gate.trippedLegIds({ ...ok, farzCellsAt188: 2 })).toEqual(['TRIP_HELD_188']);
        expect(gate.trippedLegIds({ ...ok, anchors: { known: true, passed: 28, total: 31 } })).toEqual(['TRIP_ANCHORS']);
        expect(gate.trippedLegIds({ ...ok, anchors: { known: false } })).toEqual(['TRIP_ANCHORS']);
        for (const over of [{ stoppingCells: ['a', 'b', 'c', 'd'] }, { farzCellsAt188: 2 },
            { anchors: { known: true, passed: 28, total: 31 } }, { anchors: { known: false } }]) {
            expect(gate.receiptTripwire({ ...ok, ...over })).toHaveLength(1);
        }
    });

    it('a TRIP_HELD_188 entry still releases its exact leg', () => {
        const entry = [{ gate: 'TRIP_HELD_188', mode: 'historical', cell: VOZUCA, turn: 188, recorded: '2026-11-29', ruling: 'test', row: 'X' }];
        const s = gate.splitFarzExpectedRed({
            mode: 'historical', livenessRows: [], trippedLegs: ['TRIP_HELD_188'],
            legCells: { TRIP_HELD_188: [{ cell: VOZUCA, turn: 188 }] }, expected: entry,
        });
        expect(s.trip.expected).toBe(true);
    });
});

describe('§97: verify_checkpoints reports the gate and the shape row', () => {
    const src = readFileSync(new URL('../tools/verify_checkpoints.cjs', import.meta.url), 'utf8');

    it('G4 breaks the Farz gates on a gated early fall, with the run mode and the brigade log, unless a §117 entry matches', () => {
        expect(src).toMatch(/const earlyGate = earlyFallGate\(\{ cells: FARZ_CELLS, events, battleById, mode: farzMode, standingAt: standingFromTemporalLog\(temporalLogText\) \}\);/);
        expect(src).toMatch(/readFileSync\(path\.join\(runDir, 'brigade_temporal_log\.jsonl'\)/);
        expect(src).toMatch(/for \(const r of earlyGate\.manned\)/);
        expect(src).toMatch(/const g4X = splitEarlyFallExpectedRed\(earlyGate\.rows, \{ mode: farzMode \}\);/);
        expect(src).toMatch(/if \(!earlyGate\.ok && !g4X\.expected\) \{\s*farzGateBroken\+\+;/);
        expect(src).toMatch(/RED-EXPECTED t\$\{r\.turn\}[^\n]*xr\(g4X\.entries\)[^\n]*NOT green/);
        expect(src).toMatch(/G4 early fall/);
    });

    it('S2 records weeks 144-176 with cell, week and operation', () => {
        expect(src).toMatch(/const earlyShape = earlyFallShapeRows\(\{ cells: FARZ_CELLS, events, battleById \}\);/);
        expect(src).toMatch(/S2 early falls[^\n]*not a merge bar/);
        expect(src).toMatch(/operation: \$\{/);
    });

    it('the tripwire no longer reads or prints an early leg', () => {
        expect(src).not.toMatch(/TRIP_EARLY/);
        expect(src).not.toMatch(/maxEarlyFarzCells/);
        expect(src).not.toMatch(/earlyCells/);
    });
});
