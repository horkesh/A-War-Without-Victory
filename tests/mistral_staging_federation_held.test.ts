/**
 * MISTRAL-STAGING-FEDERATION (orchestrator rulings §159(a); companion to PLANNER-LOCKOUT §158.1).
 *
 * Mistral 1 and Mistral 2 require the Kupres/Cincar dependency anchors (Bučovača; and Glamoč for
 * Mistral 2) to be HRHB-held. Once the planner stops re-planning locked cells, the ARBiH 7th Corps
 * can take Bučovača for RBiH in November 1994 (pl1 t130), and the HRHB-only test then blocked
 * Mistral 1 at t160 in both modes. After the Washington Agreement the staging base was the
 * Federation's (BB2 pp.506-509: Kupres 1994 was a joint ARBiH/HVO action), so a dependency anchor
 * is satisfied when it is held by the HRHB, or by RBiH while the engine's own Federation STATE
 * holds (`washington_signed` and the alliance at or above the Federation floor). It reads state,
 * never a turn. The Livno staging anchors keep their HRHB-or-unset test.
 */
import { describe, expect, it } from 'vitest';
import {
    MISTRAL_1_95_OPPORTUNITY,
    MISTRAL_2_95_OPPORTUNITY,
} from '../src/sim/combat/operation_opportunity_catalog_federation_western_bosnia.js';
import { KUPRES_PHASE_2_94_OPPORTUNITY } from '../src/sim/combat/operation_opportunity_catalog_central_bosnia.js';
import { isFederationHeldDependencyAnchor } from '../src/sim/combat/federation_held_anchor.js';
import type { FactionId, GameState } from '../src/state/game_state.js';

const BUCOVACA = 'op:kupres:bucovaca';
const GLAMOC = 'op:glamoc:glamoc_2';
const LIVNO = ['op:livno:misi_2', 'op:livno:livno_2', 'op:duvno:tomislavgrad_2'];

function makeState(opts: {
    bucovaca: FactionId | null;
    glamoc?: FactionId;
    livno?: FactionId;
    washington?: boolean;
    alliance?: number;
}): GameState {
    const pc: Record<string, FactionId | null> = { [BUCOVACA]: opts.bucovaca, [GLAMOC]: opts.glamoc ?? 'HRHB' };
    for (const l of LIVNO) pc[l] = opts.livno ?? 'HRHB';
    return {
        meta: { turn: 160, phase: 'war' },
        military: { formations: {}, corps_command: {} },
        political: {
            political_controllers: pc,
            war_alliance_rbih_hrhb: opts.alliance ?? 0.7,
            rbih_hrhb_state: { washington_signed: opts.washington ?? true, washington_turn: 85 },
        },
    } as unknown as GameState;
}

const staging1 = (s: GameState) => MISTRAL_1_95_OPPORTUNITY.evaluators.staging_access!(s, 160, MISTRAL_1_95_OPPORTUNITY);
const staging2 = (s: GameState) => MISTRAL_2_95_OPPORTUNITY.evaluators.staging_access!(s, 175, MISTRAL_2_95_OPPORTUNITY);
const stagingK2 = (s: GameState) => KUPRES_PHASE_2_94_OPPORTUNITY.evaluators.staging_access!(s, 140, KUPRES_PHASE_2_94_OPPORTUNITY);

describe('MISTRAL-STAGING-FEDERATION: a Federation-held dependency anchor opens Mistral staging', () => {
    it('the helper: HRHB always; RBiH only while the Federation state holds; RS and unset never', () => {
        const fed = makeState({ bucovaca: 'RBiH' });
        expect(isFederationHeldDependencyAnchor(fed, 'HRHB')).toBe(true);
        expect(isFederationHeldDependencyAnchor(fed, 'RBiH')).toBe(true);
        expect(isFederationHeldDependencyAnchor(makeState({ bucovaca: 'RBiH', washington: false }), 'RBiH')).toBe(false);
        expect(isFederationHeldDependencyAnchor(makeState({ bucovaca: 'RBiH', alliance: 0.49 }), 'RBiH')).toBe(false);
        expect(isFederationHeldDependencyAnchor(makeState({ bucovaca: 'RBiH', alliance: 0.5 }), 'RBiH')).toBe(true);
        expect(isFederationHeldDependencyAnchor(fed, 'RS')).toBe(false);
        expect(isFederationHeldDependencyAnchor(fed, null)).toBe(false);
        // HRHB passes even with no Federation (the main path is unchanged).
        expect(isFederationHeldDependencyAnchor(makeState({ bucovaca: 'HRHB', washington: false, alliance: 0 }), 'HRHB')).toBe(true);
    });

    it("main's HRHB-held path is unchanged for both operations (same verdict, same reason)", () => {
        const s = makeState({ bucovaca: 'HRHB' });
        expect(staging1(s)).toEqual({ green: true, reason: 'Livno/Tomislavgrad staging and Kupres dependency anchors are open' });
        expect(staging2(s)).toEqual({ green: true, reason: 'Livno staging and Kupres/Cincar dependency anchors are open' });
    });

    it('the pl1 case: Bučovača RBiH-held after Washington opens Mistral 1 and Mistral 2', () => {
        const s = makeState({ bucovaca: 'RBiH' });
        expect(staging1(s).green).toBe(true);
        expect(staging2(s).green).toBe(true);
        expect(staging2(makeState({ bucovaca: 'HRHB', glamoc: 'RBiH' })).green).toBe(true);
    });

    it('RBiH-held without the Federation state stays closed, with the original reasons', () => {
        const s = makeState({ bucovaca: 'RBiH', washington: false });
        expect(staging1(s)).toEqual({ green: false, reason: 'Bučovača (Cincar Phase 1 shoulder) is not HRHB-held for Mistral 1' });
        expect(staging2(s)).toEqual({ green: false, reason: 'Kupres/Cincar dependency anchors are not open for Mistral 2' });
        expect(staging1(makeState({ bucovaca: 'RBiH', alliance: 0.3 })).green).toBe(false);
    });

    it('RS-held or unset Bučovača stays closed', () => {
        expect(staging1(makeState({ bucovaca: 'RS' })).green).toBe(false);
        expect(staging1(makeState({ bucovaca: null })).green).toBe(false);
        expect(staging2(makeState({ bucovaca: 'RS' })).green).toBe(false);
    });

    it('Cincar Phase 2 (Kupres town) reads the same Federation test on Bučovača (§160.2)', () => {
        expect(stagingK2(makeState({ bucovaca: 'HRHB' }))).toEqual({
            green: true, reason: 'Bučovača and rear staging anchors are HRHB-held for Cincar Phase 2',
        });
        expect(stagingK2(makeState({ bucovaca: 'RBiH' })).green).toBe(true);
        expect(stagingK2(makeState({ bucovaca: 'RBiH', washington: false }))).toEqual({
            green: false, reason: 'Bučovača (Cincar Phase 1 capture) is not HRHB-held — Phase 2 precondition fails',
        });
        expect(stagingK2(makeState({ bucovaca: 'RS' })).green).toBe(false);
        expect(stagingK2(makeState({ bucovaca: 'HRHB', livno: 'RBiH' })).green).toBe(false);
    });

    it('the Livno staging anchors still reject an RBiH holder', () => {
        expect(staging1(makeState({ bucovaca: 'HRHB', livno: 'RBiH' })).green).toBe(false);
        expect(staging2(makeState({ bucovaca: 'HRHB', livno: 'RBiH' })).green).toBe(false);
    });
});
