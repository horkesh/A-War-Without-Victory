/**
 * P2-F3 (rulings §5 and §134.3; the R4 A/B): the RBiH-named homeland last stand is deleted.
 *
 * The branch `defenderFaction === 'RBiH' && coEthnicShare >= 0.50` let an RBiH defender on a
 * Bosniak-majority cell absorb `victory` and `costly_victory` at ANY morale, while every other
 * defender needed morale at its faction's resist floor. All seats agreed it goes (§5): a rule may
 * not name a faction. Morale absorption is now one faction-blind rule: the enclave-capital last
 * stand (any defender, every outcome except decisive_victory), else morale at the faction floor
 * (costly_victory or victory). Co-ethnic ground still matters through the defence bonus and morale
 * drift, which are faction-blind.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initializeCasualtyLedger, resetCasualtyRealismFractionOverride, setCasualtyRealismFractionOverride } from '../src/state/casualty_ledger.js';
import { evaluateAndApplyMoraleAbsorption } from '../src/sim/combat/attack_morale_absorption.js';
import { getMoraleResistFloor, type CombatOutcome } from '../src/sim/combat/combat_math.js';
import type { FactionId } from '../src/state/game_state.js';
import type { AttackResolutionOsidReport, AttackResolutionOsidSnapEvent } from '../src/sim/combat/attack_resolution_types.js';
import { makeAttackFormation as makeFormation } from './_helpers/combat.js';

beforeEach(() => setCasualtyRealismFractionOverride({ RBiH: 1, RS: 1, HRHB: 1 }));
afterEach(() => resetCasualtyRealismFractionOverride());

const TARGET = 'op:test:test_2';

function report(): AttackResolutionOsidReport {
    return {
        orders_processed: 0, unique_attack_targets: 0, flips_applied: 0, casualty_attacker: 0, casualty_defender: 0,
        orders_by_faction: {}, engaged_formation_ids: [], snap_events: [], snap_event_counts: {}, battles: [],
    };
}

// Every test cell is co-ethnic to the defender at 60%: the deleted branch fired for RBiH there.
const coEthnic = (faction: FactionId, osid: string) => new Map([[osid, {
    bosniak: faction === 'RBiH' ? 0.6 : 0.2, serb: faction === 'RS' ? 0.6 : 0.2, croat: faction === 'HRHB' ? 0.6 : 0.2,
}]]);

function absorb(defFaction: FactionId, atkFaction: FactionId, morale: number, outcome: CombatOutcome, target = TARGET) {
    const snaps: AttackResolutionOsidSnapEvent[] = [];
    // Passed as a variable, not a literal: the deleted branch's input (`ethnicComposition`) is handed
    // in anyway, so the test shows a co-ethnic majority no longer changes the outcome.
    const params = {
        ethnicComposition: coEthnic(defFaction, target),
        // OFF-CELL-ABSORPTION (§211a, §214): only a defender standing on the target absorbs.
        defenderFormation: makeFormation({ id: 'def_1', faction: defFaction, morale, location_osid: target }),
        attackerFormations: [makeFormation({ id: 'atk_1', faction: atkFaction })],
        targetOsid: target,
        outcome,
        flip: true,
        personnelAttacker: 1000,
        finalAttackerCas: 50,
        finalDefenderCas: 30,
        casualtyLedger: initializeCasualtyLedger(['RBiH', 'RS', 'HRHB']),
        report: report(),
        firstAttackerId: 'atk_1',
        battleSnapEvents: snaps,
    };
    const r = evaluateAndApplyMoraleAbsorption(params);
    return { ...r, snaps };
}

describe('P2-F3: morale absorption names no faction (§5, §134.3)', () => {
    it('an RBiH defender below its resist floor no longer absorbs costly_victory or victory', () => {
        const below = getMoraleResistFloor('RBiH') - 20;
        for (const outcome of ['costly_victory', 'victory'] as CombatOutcome[]) {
            const r = absorb('RBiH', 'RS', below, outcome);
            expect(r.moraleAbsorbed).toBe(false);
            expect(r.flip).toBe(true);
        }
    });

    it('an RBiH defender at its resist floor absorbs as any defender does, with the faction-blind text', () => {
        const r = absorb('RBiH', 'RS', getMoraleResistFloor('RBiH'), 'costly_victory');
        expect(r.moraleAbsorbed).toBe(true);
        expect(r.flip).toBe(false);
        expect(r.snaps[0].description).toBe('Defender morale held — absorbed attack without retreating.');
    });

    it('the rule is the same for every faction: each absorbs at its own floor and not below it', () => {
        for (const [def, atk] of [['RBiH', 'RS'], ['RS', 'RBiH'], ['HRHB', 'RBiH']] as Array<[FactionId, FactionId]>) {
            const floor = getMoraleResistFloor(def);
            expect(absorb(def, atk, floor, 'victory').moraleAbsorbed).toBe(true);
            expect(absorb(def, atk, floor - 1, 'victory').moraleAbsorbed).toBe(false);
        }
    });

    it('the enclave-capital last stand is unchanged and faction-blind', () => {
        const capital = 'op:srebrenica:srebrenica_2';
        expect(absorb('RBiH', 'RS', 10, 'victory', capital).moraleAbsorbed).toBe(true);
        expect(absorb('RS', 'RBiH', 10, 'victory', capital).moraleAbsorbed).toBe(true);
        expect(absorb('RBiH', 'RS', 90, 'decisive_victory', capital).moraleAbsorbed).toBe(false);
    });

    it('the source names no faction in the absorption rule and keeps no homeland last-stand branch', () => {
        const src = readFileSync(new URL('../src/sim/combat/attack_morale_absorption.ts', import.meta.url), 'utf8');
        expect(src).not.toMatch(/defenderFaction === '(RBiH|RS|HRHB)'/);
        expect(src).not.toMatch(/homelandLastStand/);
        expect(src).not.toMatch(/ARBiH homeland last stand/);
    });
});
