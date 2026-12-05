/**
 * Tests for src/sim/combat/attack_morale_absorption.ts
 *
 * Covers: evaluateAndApplyMoraleAbsorption — morale-based retreat resistance,
 *         homeland determination extra casualties, snap event emission.
 */

import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { setCasualtyRealismFractionOverride, resetCasualtyRealismFractionOverride } from '../src/state/casualty_ledger.js';
// Isolate the KIA/WIA/MIA split assertions from the DEFAULT-ON casualty-realism scaling.
beforeEach(() => setCasualtyRealismFractionOverride({ RBiH: 1, RS: 1, HRHB: 1 }));
afterEach(() => resetCasualtyRealismFractionOverride());
import {
    evaluateAndApplyMoraleAbsorption,
    MORALE_ABSORPTION_CAS_MULT,
} from '../src/sim/combat/attack_morale_absorption.js';
import { splitKiaWiaMia } from '../src/sim/combat/attack_casualty_distribution.js';
import { MIN_COMBAT_PERSONNEL } from '../src/state/formation_constants.js';
import { initializeCasualtyLedger } from '../src/state/casualty_ledger.js';
import type { FactionId, FormationState, BrigadeComposition } from '../src/state/game_state.js';
import type { CombatOutcome } from '../src/sim/combat/combat_math.js';
import type { AttackResolutionOsidReport, AttackResolutionOsidSnapEvent } from '../src/sim/combat/attack_resolution_types.js';
import {
    makeAttackComposition as makeComposition,
    makeAttackFormation as makeFormation,
} from './_helpers/combat.js';

// ═══════════════════════════════════════════════════════════════════════════
// Helpers (extracted to tests/_helpers/combat.ts; aliased for local readability)
// ═══════════════════════════════════════════════════════════════════════════

function makeReport(): AttackResolutionOsidReport {
    return {
        orders_processed: 0,
        unique_attack_targets: 0,
        flips_applied: 0,
        casualty_attacker: 0,
        casualty_defender: 0,
        orders_by_faction: {},
        engaged_formation_ids: [],
        snap_events: [],
        snap_event_counts: {},
        battles: [],
    };
}


const TARGET_OSID = 'op:test:test_2';
const ENCLAVE_CAPITAL_OSID = 'op:srebrenica:srebrenica_2';

// ═══════════════════════════════════════════════════════════════════════════
// 1. No defender -> no absorption
// ═══════════════════════════════════════════════════════════════════════════

describe('evaluateAndApplyMoraleAbsorption', () => {
    describe('no defender', () => {
        it('returns moraleAbsorbed=false and flip unchanged when no defender', () => {
            const report = makeReport();
            const snapEvents: AttackResolutionOsidSnapEvent[] = [];
            const result = evaluateAndApplyMoraleAbsorption({
                defenderFormation: null,
                attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RBiH' })],
                targetOsid: TARGET_OSID,
                outcome: 'victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas: 30,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: snapEvents,
            });
            expect(result.moraleAbsorbed).toBe(false);
            expect(result.flip).toBe(true);
            expect(snapEvents).toHaveLength(0);
            expect(report.snap_events).toHaveLength(0);
        });
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // 2. Enclave capital last stand (capitalLastStand)
    // ═══════════════════════════════════════════════════════════════════════════

    describe('enclave capital last stand', () => {
        it('decisive_victory -> NOT absorbed (flip stays true)', () => {
            const def = makeFormation({ id: 'def_1', location_osid: ENCLAVE_CAPITAL_OSID, faction: 'RBiH', morale: 80 });
            const report = makeReport();
            const snapEvents: AttackResolutionOsidSnapEvent[] = [];
            const result = evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RS' })],
                targetOsid: ENCLAVE_CAPITAL_OSID,
                outcome: 'decisive_victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas: 30,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: snapEvents,
            });
            expect(result.moraleAbsorbed).toBe(false);
            expect(result.flip).toBe(true);
            expect(snapEvents).toHaveLength(0);
        });

        it('victory -> absorbed (flip becomes false)', () => {
            const def = makeFormation({ id: 'def_1', location_osid: ENCLAVE_CAPITAL_OSID, faction: 'RBiH', morale: 80 });
            const report = makeReport();
            const snapEvents: AttackResolutionOsidSnapEvent[] = [];
            const result = evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RS' })],
                targetOsid: ENCLAVE_CAPITAL_OSID,
                outcome: 'victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas: 30,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: snapEvents,
            });
            expect(result.moraleAbsorbed).toBe(true);
            expect(result.flip).toBe(false);
            expect(snapEvents).toHaveLength(1);
            expect(snapEvents[0].snap_type).toBe('morale_absorption');
            expect(snapEvents[0].description).toContain('Enclave capital last stand');
        });

        it('costly_victory -> absorbed', () => {
            const def = makeFormation({ id: 'def_1', location_osid: ENCLAVE_CAPITAL_OSID, faction: 'RBiH', morale: 30 });
            const report = makeReport();
            const snapEvents: AttackResolutionOsidSnapEvent[] = [];
            const result = evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RS' })],
                targetOsid: ENCLAVE_CAPITAL_OSID,
                outcome: 'costly_victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas: 30,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: snapEvents,
            });
            expect(result.moraleAbsorbed).toBe(true);
            expect(result.flip).toBe(false);
        });
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // 3. RBiH on co-ethnic ground below its floor: no faction-named last stand
    //    (P2-F3, rulings §5 and §134.3: the RBiH-only homeland branch is deleted;
    //    tests/p2_f3_faction_blind_last_stand.test.ts covers the co-ethnic input)
    // ═══════════════════════════════════════════════════════════════════════════

    describe('RBiH below its morale floor (no homeland last stand, P2-F3)', () => {
        it('costly_victory -> NOT absorbed', () => {
            const def = makeFormation({ id: 'def_1', location_osid: TARGET_OSID, faction: 'RBiH', morale: 30 });
            const report = makeReport();
            const snapEvents: AttackResolutionOsidSnapEvent[] = [];
            const result = evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RS' })],
                targetOsid: TARGET_OSID,
                outcome: 'costly_victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas: 30,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: snapEvents,
            });
            expect(result.moraleAbsorbed).toBe(false);
            expect(result.flip).toBe(true);
            expect(snapEvents).toEqual([]);
        });

        it('victory -> NOT absorbed', () => {
            const def = makeFormation({ id: 'def_1', location_osid: TARGET_OSID, faction: 'RBiH', morale: 30 });
            const report = makeReport();
            const result = evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RS' })],
                targetOsid: TARGET_OSID,
                outcome: 'victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas: 30,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: [],
            });
            expect(result.moraleAbsorbed).toBe(false);
            expect(result.flip).toBe(true);
        });

        it('decisive_victory -> NOT absorbed', () => {
            const def = makeFormation({ id: 'def_1', location_osid: TARGET_OSID, faction: 'RBiH', morale: 80 });
            const report = makeReport();
            const result = evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RS' })],
                targetOsid: TARGET_OSID,
                outcome: 'decisive_victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas: 30,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: [],
            });
            expect(result.moraleAbsorbed).toBe(false);
            expect(result.flip).toBe(true);
        });

        it('stalemate -> NOT absorbed (flip was false to begin with)', () => {
            const def = makeFormation({ id: 'def_1', location_osid: TARGET_OSID, faction: 'RBiH', morale: 80 });
            const report = makeReport();
            const result = evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RS' })],
                targetOsid: TARGET_OSID,
                outcome: 'stalemate',
                flip: false,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas: 30,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: [],
            });
            expect(result.moraleAbsorbed).toBe(false);
            expect(result.flip).toBe(false);
        });
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // 4. Professional resilience (any faction, morale >= its floor)
    // ═══════════════════════════════════════════════════════════════════════════

    describe('professional resilience', () => {
        // RS floor = 55, HRHB floor = 60
        it('RS costly_victory at morale >= floor (55) -> absorbed', () => {
            const def = makeFormation({ id: 'def_1', location_osid: TARGET_OSID, faction: 'RS', morale: 60 });
            const report = makeReport();
            const snapEvents: AttackResolutionOsidSnapEvent[] = [];
            const result = evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RBiH' })],
                targetOsid: TARGET_OSID,
                outcome: 'costly_victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas: 30,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: snapEvents,
            });
            expect(result.moraleAbsorbed).toBe(true);
            expect(result.flip).toBe(false);
            expect(snapEvents[0].description).toContain('Defender morale held');
        });

        it('RS victory at morale >= floor -> absorbed', () => {
            const def = makeFormation({ id: 'def_1', location_osid: TARGET_OSID, faction: 'RS', morale: 70 });
            const report = makeReport();
            const result = evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RBiH' })],
                targetOsid: TARGET_OSID,
                outcome: 'victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas: 30,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: [],
            });
            expect(result.moraleAbsorbed).toBe(true);
            expect(result.flip).toBe(false);
        });

        // OFF-CELL-ABSORPTION (calib2 s9, §211a; panel §214): absorption is retreat resistance by the
        // unit standing in the village. A task-group defender on another cell lends power to the
        // battle but cannot hold ground it does not occupy, so a won battle flips the cell.
        it('a defender standing on another cell does NOT absorb costly_victory or victory, even above its floor', () => {
            for (const outcome of ['costly_victory', 'victory'] as CombatOutcome[]) {
                const def = makeFormation({ id: 'def_1', location_osid: 'op:test:other_2', faction: 'RS', morale: 90, personnel: 1000 });
                const report = makeReport();
                const snapEvents: AttackResolutionOsidSnapEvent[] = [];
                const result = evaluateAndApplyMoraleAbsorption({
                    defenderFormation: def,
                    attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RBiH' })],
                    targetOsid: TARGET_OSID,
                    outcome,
                    flip: true,
                    personnelAttacker: 1000,
                    finalAttackerCas: 50,
                    finalDefenderCas: 30,
                    casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                    report,
                    firstAttackerId: 'atk_1',
                    battleSnapEvents: snapEvents,
                });
                expect(result.moraleAbsorbed).toBe(false);
                expect(result.flip).toBe(true);
                expect(snapEvents).toHaveLength(0);
                // No absorption extras are charged to a brigade that was not in the village.
                expect(def.personnel).toBe(1000);
                expect(def.morale).toBe(90);
            }
        });

        it('a defender with no location does NOT absorb (it is not standing on the target)', () => {
            const def = makeFormation({ id: 'def_1', faction: 'RS', morale: 90 });
            const result = evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RBiH' })],
                targetOsid: TARGET_OSID,
                outcome: 'victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas: 30,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report: makeReport(),
                firstAttackerId: 'atk_1',
                battleSnapEvents: [],
            });
            expect(result.moraleAbsorbed).toBe(false);
            expect(result.flip).toBe(true);
        });

        it('decisive_victory -> NOT absorbed even at high morale', () => {
            const def = makeFormation({ id: 'def_1', location_osid: TARGET_OSID, faction: 'RS', morale: 90 });
            const report = makeReport();
            const result = evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RBiH' })],
                targetOsid: TARGET_OSID,
                outcome: 'decisive_victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas: 30,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: [],
            });
            expect(result.moraleAbsorbed).toBe(false);
            expect(result.flip).toBe(true);
        });
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // 5. Below morale floor -> no absorption
    // ═══════════════════════════════════════════════════════════════════════════

    describe('below morale floor', () => {
        it('RS morale below floor (55) on costly_victory -> no absorption', () => {
            const def = makeFormation({ id: 'def_1', location_osid: TARGET_OSID, faction: 'RS', morale: 40 });
            const report = makeReport();
            const result = evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RBiH' })],
                targetOsid: TARGET_OSID,
                outcome: 'costly_victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas: 30,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: [],
            });
            expect(result.moraleAbsorbed).toBe(false);
            expect(result.flip).toBe(true);
        });

        it('HRHB morale below floor (60) on victory -> no absorption', () => {
            const def = makeFormation({ id: 'def_1', location_osid: TARGET_OSID, faction: 'HRHB', morale: 55 });
            const report = makeReport();
            const result = evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RBiH' })],
                targetOsid: TARGET_OSID,
                outcome: 'victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas: 30,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: [],
            });
            expect(result.moraleAbsorbed).toBe(false);
            expect(result.flip).toBe(true);
        });
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // 6. Extra casualties when absorbed
    // ═══════════════════════════════════════════════════════════════════════════

    describe('extra casualties when absorbed', () => {
        it('attacker extra casualties = Math.round(finalAttackerCas * 0.6) distributed by personnel fraction', () => {
            const atk1 = makeFormation({ id: 'atk_1', faction: 'RS', personnel: 600 });
            const atk2 = makeFormation({ id: 'atk_2', faction: 'RS', personnel: 400 });
            const def = makeFormation({ id: 'def_1', location_osid: ENCLAVE_CAPITAL_OSID, faction: 'RBiH', morale: 80, personnel: 1000 });
            const report = makeReport();
            const ledger = initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']);
            const finalAttackerCas = 100;
            const finalDefenderCas = 80;
            const extraMult = MORALE_ABSORPTION_CAS_MULT - 1.0; // 0.6
            const extraAttackerTotal = Math.round(finalAttackerCas * extraMult); // 60

            evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [atk1, atk2],
                targetOsid: ENCLAVE_CAPITAL_OSID,
                outcome: 'victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas,
                finalDefenderCas,
                casualtyLedger: ledger,
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: [],
            });

            // atk1 frac = 600/1000 = 0.6, extraCas = min(600-100, round(60*0.6)) = min(500, 36) = 36
            // atk2 frac = 400/1000 = 0.4, extraCas = min(400-100, round(60*0.4)) = min(300, 24) = 24
            expect(report.casualty_attacker).toBe(36 + 24);
            expect(atk1.personnel).toBe(600 - 36);
            expect(atk2.personnel).toBe(400 - 24);
        });

        it('defender extra casualties = Math.round(finalDefenderCas * 0.6) clamped by MIN_COMBAT_PERSONNEL', () => {
            const atk = makeFormation({ id: 'atk_1', faction: 'RS', personnel: 1000 });
            const def = makeFormation({ id: 'def_1', location_osid: ENCLAVE_CAPITAL_OSID, faction: 'RBiH', morale: 80, personnel: 150 });
            const report = makeReport();
            const ledger = initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']);
            const finalDefenderCas = 200;

            evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [atk],
                targetOsid: ENCLAVE_CAPITAL_OSID,
                outcome: 'victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas,
                casualtyLedger: ledger,
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: [],
            });

            // extraDefenderTotal = min(max(0, 150-100), round(200*0.6)) = min(50, 120) = 50
            expect(report.casualty_defender).toBe(50);
            expect(def.personnel).toBe(150 - 50);
        });

        it('recordBattleCasualties called with correct KIA/WIA/MIA split', () => {
            const atk = makeFormation({ id: 'atk_1', faction: 'RS', personnel: 1000 });
            const def = makeFormation({ id: 'def_1', location_osid: ENCLAVE_CAPITAL_OSID, faction: 'RBiH', morale: 80, personnel: 1000 });
            const ledger = initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']);
            const report = makeReport();
            const finalDefenderCas = 100;

            evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [atk],
                targetOsid: ENCLAVE_CAPITAL_OSID,
                outcome: 'victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 100,
                finalDefenderCas,
                casualtyLedger: ledger,
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: [],
            });

            // Defender: extraDefenderTotal = min(900, 60) = 60. Morale absorption now
            // records via splitKiaWiaMia (EH-2 gate, default-ON main split 0.22/0.76/0.02).
            const defSplit = splitKiaWiaMia(60);
            expect(ledger['RBiH'].killed).toBe(defSplit.killed);
            expect(ledger['RBiH'].wounded).toBe(defSplit.wounded);
            expect(ledger['RBiH'].missing_captured).toBe(defSplit.missing_captured);

            // Attacker: extraAttackerTotal = round(100*0.6) = 60, single attacker frac=1.0
            // extraCas = min(900, 60) = 60
            const atkSplit = splitKiaWiaMia(60);
            expect(ledger['RS'].killed).toBe(atkSplit.killed);
            expect(ledger['RS'].wounded).toBe(atkSplit.wounded);
            expect(ledger['RS'].missing_captured).toBe(atkSplit.missing_captured);
        });

        it('report.casualty_attacker and report.casualty_defender updated', () => {
            const atk = makeFormation({ id: 'atk_1', faction: 'RS', personnel: 1000 });
            const def = makeFormation({ id: 'def_1', location_osid: ENCLAVE_CAPITAL_OSID, faction: 'RBiH', morale: 80, personnel: 1000 });
            const report = makeReport();
            report.casualty_attacker = 100;
            report.casualty_defender = 80;

            evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [atk],
                targetOsid: ENCLAVE_CAPITAL_OSID,
                outcome: 'victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 100,
                finalDefenderCas: 80,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: [],
            });

            // Extra attacker: round(100*0.6) = 60, clamped by min(900, 60) = 60
            // Extra defender: min(900, round(80*0.6)) = min(900, 48) = 48
            expect(report.casualty_attacker).toBe(100 + 60);
            expect(report.casualty_defender).toBe(80 + 48);
        });
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // 7. Morale drain
    // ═══════════════════════════════════════════════════════════════════════════

    describe('morale drain', () => {
        it('defender morale decreases by 5 when absorbed', () => {
            const def = makeFormation({ id: 'def_1', location_osid: TARGET_OSID, faction: 'RS', morale: 70 });
            const report = makeReport();
            evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RBiH' })],
                targetOsid: TARGET_OSID,
                outcome: 'costly_victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas: 30,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: [],
            });
            expect(def.morale).toBe(65);
        });

        it('morale does not go below 0', () => {
            const def = makeFormation({ id: 'def_1', location_osid: ENCLAVE_CAPITAL_OSID, faction: 'RBiH', morale: 3 });
            evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RS' })],
                targetOsid: ENCLAVE_CAPITAL_OSID,
                outcome: 'costly_victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas: 30,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report: makeReport(),
                firstAttackerId: 'atk_1',
                battleSnapEvents: [],
            });
            expect(def.morale).toBe(0);
        });
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // 8. Snap event
    // ═══════════════════════════════════════════════════════════════════════════

    describe('snap event', () => {
        it('morale_absorption event pushed to both battleSnapEvents and report', () => {
            const def = makeFormation({ id: 'def_1', location_osid: TARGET_OSID, faction: 'RS', morale: 70 });
            const report = makeReport();
            const snapEvents: AttackResolutionOsidSnapEvent[] = [];
            evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [makeFormation({ id: 'atk_1', faction: 'RBiH' })],
                targetOsid: TARGET_OSID,
                outcome: 'costly_victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 50,
                finalDefenderCas: 30,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: snapEvents,
            });
            expect(snapEvents).toHaveLength(1);
            expect(snapEvents[0].snap_type).toBe('morale_absorption');
            expect(snapEvents[0].trigger_phase).toBe('post_battle');
            expect(snapEvents[0].attacker_brigade).toBe('atk_1');
            expect(snapEvents[0].target_osid).toBe(TARGET_OSID);
            expect(snapEvents[0].affected_formation).toBe('def_1');
            expect(snapEvents[0].effects).toEqual({ flip_prevented: true, morale_drain: -5 });

            expect(report.snap_events).toHaveLength(1);
            expect(report.snap_events[0]).toBe(snapEvents[0]);
            expect(report.snap_event_counts['morale_absorption']).toBe(1);
        });
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // 9. No absorption -> no extra casualties, no snap event, flip unchanged
    // ═══════════════════════════════════════════════════════════════════════════

    describe('no absorption -> no side effects', () => {
        it('decisive_victory: no extra casualties, no snap event, flip stays true', () => {
            const atk = makeFormation({ id: 'atk_1', faction: 'RS', personnel: 1000 });
            const def = makeFormation({ id: 'def_1', location_osid: TARGET_OSID, faction: 'RBiH', morale: 80, personnel: 1000 });
            const report = makeReport();
            const snapEvents: AttackResolutionOsidSnapEvent[] = [];
            const ledger = initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']);
            const result = evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [atk],
                targetOsid: TARGET_OSID,
                outcome: 'decisive_victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 100,
                finalDefenderCas: 80,
                casualtyLedger: ledger,
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: snapEvents,
            });
            expect(result.moraleAbsorbed).toBe(false);
            expect(result.flip).toBe(true);
            expect(snapEvents).toHaveLength(0);
            expect(report.casualty_attacker).toBe(0);
            expect(report.casualty_defender).toBe(0);
            expect(atk.personnel).toBe(1000);
            expect(def.personnel).toBe(1000);
            expect(def.morale).toBe(80);
        });

        it('below-floor morale on costly_victory: no side effects', () => {
            const atk = makeFormation({ id: 'atk_1', faction: 'RBiH', personnel: 1000 });
            const def = makeFormation({ id: 'def_1', location_osid: TARGET_OSID, faction: 'RS', morale: 40, personnel: 1000 });
            const report = makeReport();
            const snapEvents: AttackResolutionOsidSnapEvent[] = [];
            const result = evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: [atk],
                targetOsid: TARGET_OSID,
                outcome: 'costly_victory',
                flip: true,
                personnelAttacker: 1000,
                finalAttackerCas: 100,
                finalDefenderCas: 80,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: 'atk_1',
                battleSnapEvents: snapEvents,
            });
            expect(result.moraleAbsorbed).toBe(false);
            expect(result.flip).toBe(true);
            expect(snapEvents).toHaveLength(0);
            expect(report.casualty_attacker).toBe(0);
            expect(report.casualty_defender).toBe(0);
        });
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // Constant export
    // ═══════════════════════════════════════════════════════════════════════════

    describe('MORALE_ABSORPTION_CAS_MULT', () => {
        it('is 1.6', () => {
            expect(MORALE_ABSORPTION_CAS_MULT).toBe(1.6);
        });
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // CAS-REPORT-2 (§16): the applied extras are returned for the battle record
    // ═══════════════════════════════════════════════════════════════════════════

    describe('applied extras returned for the battle record (CAS-REPORT-2)', () => {
        function absorb(atks: FormationState[], def: FormationState, report: AttackResolutionOsidReport) {
            return evaluateAndApplyMoraleAbsorption({
                defenderFormation: def,
                attackerFormations: atks,
                targetOsid: TARGET_OSID,
                outcome: 'costly_victory',
                flip: true,
                personnelAttacker: atks.reduce((s, a) => s + (a.personnel ?? 0), 0),
                finalAttackerCas: 100,
                finalDefenderCas: 80,
                casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
                report,
                firstAttackerId: atks[0]!.id,
                battleSnapEvents: [],
            });
        }

        it('returns exactly the personnel removed on each side', () => {
            const a1 = makeFormation({ id: 'atk_1', faction: 'RBiH', personnel: 600 });
            const a2 = makeFormation({ id: 'atk_2', faction: 'RBiH', personnel: 400 });
            const def = makeFormation({ id: 'def_1', location_osid: TARGET_OSID, faction: 'RS', morale: 80, personnel: 1000 });
            const report = makeReport();
            const result = absorb([a1, a2], def, report);
            expect(result.moraleAbsorbed).toBe(true);
            const attRemoved = (600 - (a1.personnel ?? 0)) + (400 - (a2.personnel ?? 0));
            const defRemoved = 1000 - (def.personnel ?? 0);
            expect(attRemoved).toBeGreaterThan(0);
            expect(defRemoved).toBeGreaterThan(0);
            expect(result.extraAttackerApplied).toBe(attRemoved);
            expect(result.extraDefenderApplied).toBe(defRemoved);
            expect(report.casualty_attacker).toBe(attRemoved);
            expect(report.casualty_defender).toBe(defRemoved);
        });

        it('reports the floor-clamped figure, not the requested extra', () => {
            const atk = makeFormation({ id: 'atk_1', faction: 'RBiH', personnel: MIN_COMBAT_PERSONNEL + 5 });
            const def = makeFormation({ id: 'def_1', location_osid: TARGET_OSID, faction: 'RS', morale: 80, personnel: MIN_COMBAT_PERSONNEL + 7 });
            const report = makeReport();
            const result = absorb([atk], def, report);
            expect(result.moraleAbsorbed).toBe(true);
            expect(result.extraAttackerApplied).toBe(5);
            expect(result.extraDefenderApplied).toBe(7);
            expect(atk.personnel).toBe(MIN_COMBAT_PERSONNEL);
            expect(def.personnel).toBe(MIN_COMBAT_PERSONNEL);
        });

        it('returns zero extras when absorption does not trigger', () => {
            const atk = makeFormation({ id: 'atk_1', faction: 'RBiH', personnel: 1000 });
            const def = makeFormation({ id: 'def_1', location_osid: TARGET_OSID, faction: 'RS', morale: 40, personnel: 1000 });
            const result = absorb([atk], def, makeReport());
            expect(result.moraleAbsorbed).toBe(false);
            expect(result.extraAttackerApplied).toBe(0);
            expect(result.extraDefenderApplied).toBe(0);
        });
    });
});
