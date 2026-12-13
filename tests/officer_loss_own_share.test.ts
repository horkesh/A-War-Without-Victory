import { describe, expect, it } from 'vitest';
import { OFFICER_LOSS_OWN_SHARE } from '../src/sim/combat/bot_constants.js';
import {
    applyOfficerCasualtyLoss,
    primaryDefenderOfficerLossBasis,
} from '../src/sim/combat/attack_post_battle_effects.js';
import type { FormationState } from '../src/state/game_state.js';

// E2 (rulings §420.2): the primary defender's officer loss uses its own applied share of the
// defender bill, not the whole bill. §205.4 flag, default OFF.
function formation(officer_quality: number, personnel: number): FormationState {
    return { id: 'F_TEST', faction: 'RBiH', officer_quality, personnel } as unknown as FormationState;
}

describe('E2 OFFICER_LOSS_OWN_SHARE', () => {
    // Rulings §426: E2 ON joins the Jan93 working line (J3+E2), so this line ships it ON.
    it('ships ON on the Jan93 working line (§426)', () => {
        expect(OFFICER_LOSS_OWN_SHARE).toBe(true);
    });

    it('OFF: the whole bill, pre-battle strength = personnel + the whole bill (legacy)', () => {
        expect(primaryDefenderOfficerLossBasis({ personnelAfter: 900, finalDefenderCas: 300, ownShare: 100, ownShareFlag: false }))
            .toEqual({ cas: 300, preBattlePersonnel: 1200 });
    });

    it('ON: the primary\'s own share, pre-battle strength = personnel + that share', () => {
        expect(primaryDefenderOfficerLossBasis({ personnelAfter: 900, finalDefenderCas: 300, ownShare: 100, ownShareFlag: true }))
            .toEqual({ cas: 100, preBattlePersonnel: 1000 });
    });

    it('ON with no split computed (null): falls back to the whole bill', () => {
        expect(primaryDefenderOfficerLossBasis({ personnelAfter: 900, finalDefenderCas: 300, ownShare: null, ownShareFlag: true }))
            .toEqual({ cas: 300, preBattlePersonnel: 1200 });
    });

    it('ON with a zero share (ineligible primary): no officer loss', () => {
        const basis = primaryDefenderOfficerLossBasis({ personnelAfter: 900, finalDefenderCas: 300, ownShare: 0, ownShareFlag: true });
        expect(basis).toEqual({ cas: 0, preBattlePersonnel: 900 });
        const f = formation(0.6, 900);
        applyOfficerCasualtyLoss(f, basis.cas, basis.preBattlePersonnel);
        expect(f.officer_quality).toBe(0.6);
    });

    it('a split bill costs the primary fewer officers ON than OFF; an unsplit bill costs the same', () => {
        const off = formation(0.6, 900);
        const on = formation(0.6, 900);
        const b0 = primaryDefenderOfficerLossBasis({ personnelAfter: 900, finalDefenderCas: 300, ownShare: 100, ownShareFlag: false });
        const b1 = primaryDefenderOfficerLossBasis({ personnelAfter: 900, finalDefenderCas: 300, ownShare: 100, ownShareFlag: true });
        applyOfficerCasualtyLoss(off, b0.cas, b0.preBattlePersonnel);
        applyOfficerCasualtyLoss(on, b1.cas, b1.preBattlePersonnel);
        expect(on.officer_quality!).toBeGreaterThan(off.officer_quality!);

        const whole0 = primaryDefenderOfficerLossBasis({ personnelAfter: 900, finalDefenderCas: 300, ownShare: 300, ownShareFlag: false });
        const whole1 = primaryDefenderOfficerLossBasis({ personnelAfter: 900, finalDefenderCas: 300, ownShare: 300, ownShareFlag: true });
        expect(whole1).toEqual(whole0);
    });

    it('a negative share is clamped to 0', () => {
        expect(primaryDefenderOfficerLossBasis({ personnelAfter: 500, finalDefenderCas: 80, ownShare: -5, ownShareFlag: true }))
            .toEqual({ cas: 0, preBattlePersonnel: 500 });
    });
});
