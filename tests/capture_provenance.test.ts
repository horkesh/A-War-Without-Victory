import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { classifyCombatCapture } = require('../tools/lib/capture_provenance.cjs') as {
    classifyCombatCapture: (
        event: Record<string, unknown>,
        battle?: Record<string, unknown>,
    ) => { kind: string; gates: boolean; operation_ids?: string[] };
};

const event = {
    turn: 59,
    settlement_id: 'op:lopare:lopare_selo_2',
    mechanism: 'combat',
    to: 'RBiH',
    attacker_brigade: 'arbih_116th_mountain',
    battle_id: '59:op:lopare:lopare_selo_2:arbih_116th_mountain:defender',
};
const battle = {
    battle_id: event.battle_id,
    target_osid: event.settlement_id,
    attacker_brigade: event.attacker_brigade,
    attacker_won: true,
};

describe('capture provenance classifier', () => {
    it('accepts an exact operation-owned battle receipt', () => {
        expect(classifyCombatCapture(event, {
            ...battle,
            operation_id: 'arbih_2nd_corps:Operacija Lavina:t57',
        })).toEqual({
            kind: 'operation_owned',
            gates: false,
            operation_ids: ['arbih_2nd_corps:Operacija Lavina:t57'],
        });
    });

    it('fails closed when an operationless receipt cannot prove the counterattack exception', () => {
        expect(classifyCombatCapture(event, battle)).toEqual({
            kind: 'operationless_or_unattributed',
            gates: true,
        });
    });

    it('rejects missing, contradictory, and non-combat provenance', () => {
        expect(classifyCombatCapture(event)).toMatchObject({ kind: 'missing_battle_receipt', gates: true });
        expect(classifyCombatCapture(event, { ...battle, attacker_won: false }))
            .toMatchObject({ kind: 'contradictory_battle_receipt', gates: true });
        expect(classifyCombatCapture({ ...event, mechanism: 'consolidation' }, battle))
            .toEqual({ kind: 'non_combat_mechanism', gates: false, operation_ids: [] });
    });
});

// Ruling §138.2: Engine Invariants §6.3 lets a brigade counter-attack to retake a just-lost cell
// without an operation. G2 read every operationless capture as a gate; it now records a canon retake
// as RETAKE, which does not gate and is never green. Fixtures copy real control events: hv2's
// Maglaj exchange (t180 Farz, t182 RS retake, t183 the 329th's retake) and main rs2's Trnovo
// exchange (t70 Lukavac 93, t72 the 109th's retake, t73 F_RS_0002's retake), both modes alike.
const { classifyCaptureWithRetake, RETAKE_WINDOW_TURNS } = require('../tools/lib/capture_provenance.cjs') as {
    classifyCaptureWithRetake: (
        event: Record<string, unknown>,
        ctx: { events: Record<string, unknown>[]; battleById: Map<string, Record<string, unknown>>; requireOperationOrigin?: boolean },
    ) => { kind: string; gates: boolean; operation_ids?: string[]; lost_turn?: number; origin_turn?: number; origin_operation_ids?: string[] };
    RETAKE_WINDOW_TURNS: number;
};

type Row = { event: Record<string, unknown>; battle: Record<string, unknown> };
function exchange(osid: string, steps: [number, string, string, string, string | null][]): Row[] {
    return steps.map(([turn, attacker, from, to, op]) => {
        const battle_id = `${turn}:${osid}:${attacker}`;
        const battle: Record<string, unknown> = { battle_id, target_osid: osid, attacker_brigade: attacker, attacker_won: true };
        if (op) battle.operation_id = op;
        return { event: { turn, settlement_id: osid, mechanism: 'combat', from, to, attacker_brigade: attacker, battle_id }, battle };
    });
}
const ctxOf = (rows: Row[], requireOperationOrigin = false) => ({
    events: rows.map((r) => r.event),
    battleById: new Map(rows.map((r) => [r.event.battle_id as string, r.battle])),
    requireOperationOrigin,
});

const GORNJA = 'op:maglaj:gornja_bocinja';
const FARZ = 'arbih_3rd_corps:Operation Farz 95:t178';
const hv2Maglaj = () => exchange(GORNJA, [
    [180, 'arbih_328th_mountain', 'RS', 'RBiH', FARZ],
    [182, 'rs_1st_armored', 'RBiH', 'RS', null],
    [183, 'arbih_329th_mountain', 'RS', 'RBiH', null],
]);
const TRNOVO = 'op:trnovo:trnovo';
const LUKAVAC = 'vrs_herzegovina:Lukavac 93 — TG Kalinovik:t69';
const rs2Trnovo = () => exchange(TRNOVO, [
    [70, 'rs_bilea_brigade', 'RBiH', 'RS', LUKAVAC],
    [72, 'arbih_109th_mountain', 'RS', 'RBiH', null],
    [73, 'F_RS_0002', 'RBiH', 'RS', null],
]);

describe('retake counter-attack provenance (Engine Invariants §6.3, ruling §138.2)', () => {
    it('mirrors the engine window, COUNTER_ATTACK_RETREAT_WINDOW = 2', () => {
        expect(RETAKE_WINDOW_TURNS).toBe(2);
    });

    it("hv2's Maglaj t183 retake of a Farz cell passes: lost t182, held by Farz's capture t180", () => {
        const rows = hv2Maglaj();
        expect(classifyCaptureWithRetake(rows[2].event, ctxOf(rows, true))).toEqual({
            kind: 'retake_counter_attack', gates: false, operation_ids: [],
            lost_turn: 182, origin_turn: 180, origin_operation_ids: [FARZ],
        });
    });

    it("hv2's Maglaj t182 RS retake passes the window on an unguarded reading", () => {
        const rows = hv2Maglaj();
        expect(classifyCaptureWithRetake(rows[1].event, ctxOf(rows))).toMatchObject({
            kind: 'retake_counter_attack', gates: false, lost_turn: 180,
        });
    });

    it("main rs2's Trnovo t72 and t73 retakes pass, guarded or not", () => {
        const rows = rs2Trnovo();
        expect(classifyCaptureWithRetake(rows[1].event, ctxOf(rows))).toMatchObject({ kind: 'retake_counter_attack', gates: false, lost_turn: 70 });
        for (const guarded of [false, true]) {
            expect(classifyCaptureWithRetake(rows[2].event, ctxOf(rows, guarded))).toMatchObject({ kind: 'retake_counter_attack', gates: false, lost_turn: 72 });
        }
        // t73's guarded chain runs back through RS's own t70 operation capture.
        expect(classifyCaptureWithRetake(rows[2].event, ctxOf(rows, true))).toMatchObject({
            origin_turn: 70, origin_operation_ids: [LUKAVAC],
        });
    });

    it('a retake outside the window FAILS', () => {
        const rows = exchange(GORNJA, [
            [180, 'arbih_328th_mountain', 'RS', 'RBiH', FARZ],
            [182, 'rs_1st_armored', 'RBiH', 'RS', null],
            [185, 'arbih_329th_mountain', 'RS', 'RBiH', null],
        ]);
        for (const guarded of [false, true]) {
            expect(classifyCaptureWithRetake(rows[2].event, ctxOf(rows, guarded))).toEqual({ kind: 'operationless_or_unattributed', gates: true });
        }
    });

    it('an operationless capture with no loss of the cell before it FAILS', () => {
        const rows = exchange(GORNJA, [[183, 'arbih_329th_mountain', 'RS', 'RBiH', null]]);
        expect(classifyCaptureWithRetake(rows[0].event, ctxOf(rows))).toEqual({ kind: 'operationless_or_unattributed', gates: true });
    });

    it('the loss must be IN COMBAT, by the retaking faction, and the last event on the cell', () => {
        const notCombat = hv2Maglaj();
        notCombat[1].event.mechanism = 'consolidation';
        expect(classifyCaptureWithRetake(notCombat[2].event, ctxOf(notCombat))).toEqual({ kind: 'operationless_or_unattributed', gates: true });
        const otherLoser = hv2Maglaj();
        otherLoser[1].event.from = 'HRHB';
        expect(classifyCaptureWithRetake(otherLoser[2].event, ctxOf(otherLoser))).toEqual({ kind: 'operationless_or_unattributed', gates: true });
    });

    it('a guarded retake of a cell the faction never held by an operation-owned capture FAILS', () => {
        // RBiH took the cell with no operation (not a retake either), lost it, and retook it.
        const opless = exchange(GORNJA, [
            [170, 'arbih_328th_mountain', 'RS', 'RBiH', null],
            [182, 'rs_1st_armored', 'RBiH', 'RS', null],
            [183, 'arbih_329th_mountain', 'RS', 'RBiH', null],
        ]);
        expect(classifyCaptureWithRetake(opless[2].event, ctxOf(opless, true))).toEqual({ kind: 'retake_without_operation_origin', gates: true });
        // RBiH held the cell from the start: there is no capture to reach.
        const heldFromStart = exchange(GORNJA, [
            [182, 'rs_1st_armored', 'RBiH', 'RS', 'vrs_1st_krajina:Op:t180'],
            [183, 'arbih_329th_mountain', 'RS', 'RBiH', null],
        ]);
        expect(classifyCaptureWithRetake(heldFromStart[1].event, ctxOf(heldFromStart, true))).toEqual({ kind: 'retake_without_operation_origin', gates: true });
        // Unguarded, the same retake passes on the window alone.
        expect(classifyCaptureWithRetake(heldFromStart[1].event, ctxOf(heldFromStart))).toMatchObject({ kind: 'retake_counter_attack', gates: false });
    });

    it('a guarded chain may run through an earlier retake back to an operation-owned capture', () => {
        const rows = exchange(GORNJA, [
            [178, 'arbih_328th_mountain', 'RS', 'RBiH', FARZ],
            [179, 'rs_1st_armored', 'RBiH', 'RS', null],
            [180, 'arbih_329th_mountain', 'RS', 'RBiH', null],
            [182, 'rs_1st_armored', 'RBiH', 'RS', null],
            [183, 'arbih_329th_mountain', 'RS', 'RBiH', null],
        ]);
        expect(classifyCaptureWithRetake(rows[4].event, ctxOf(rows, true))).toMatchObject({
            kind: 'retake_counter_attack', gates: false, lost_turn: 182, origin_turn: 178, origin_operation_ids: [FARZ],
        });
    });

    it('leaves every other kind exactly as classifyCombatCapture reads it', () => {
        const rows = hv2Maglaj();
        expect(classifyCaptureWithRetake(rows[0].event, ctxOf(rows, true))).toEqual(classifyCombatCapture(rows[0].event, rows[0].battle));
        const noReceipt = { ...rows[2].event, battle_id: 'missing' };
        expect(classifyCaptureWithRetake(noReceipt, ctxOf(rows))).toMatchObject({ kind: 'missing_battle_receipt', gates: true });
    });
});
