/**
 * federation_held_anchor.ts — one owner for "is this staging dependency held by the Federation?"
 *
 * MISTRAL-STAGING-FEDERATION (orchestrator rulings §159(a), §160.2; companion to PLANNER-LOCKOUT
 * §158.1). The late-war HRHB opportunities that stage off the Kupres plateau (Cincar Phase 2,
 * Mistral 1, Mistral 2) required Bučovača to be HRHB-held. Once the planner stops re-planning
 * locked cells, the ARBiH 7th Corps can take Bučovača for RBiH in November 1994, and the
 * HRHB-only test closed every one of those operations. After Washington the staging base was the
 * Federation's (BB2 pp.506-509: the Kupres plateau in November 1994 was a joint ARBiH/HVO action),
 * so a DEPENDENCY anchor is open when the HRHB holds it, or when RBiH holds it while the engine's
 * own Federation state holds: Washington signed and the alliance at or above the Federation floor
 * the catalogs' political-authorization axes use. It reads state, never a turn. Rear staging
 * anchors (Livno, Tomislavgrad) keep their HRHB-or-unset tests.
 */
import type { FactionId, GameState } from '../../state/game_state.js';

/** The Federation floor; equal to the catalogs' FEDERATION_ALLIANCE_FLOOR (0.50). */
export const FEDERATION_STAGING_ALLIANCE_FLOOR = 0.50;

export function isFederationHeldDependencyAnchor(state: GameState, ctrl: FactionId | null | undefined): boolean {
    if (ctrl === 'HRHB') return true;
    if (ctrl !== 'RBiH') return false;
    const washingtonSigned = state.political?.rbih_hrhb_state?.washington_signed === true;
    const alliance = state.political?.war_alliance_rbih_hrhb ?? 0;
    return washingtonSigned && alliance >= FEDERATION_STAGING_ALLIANCE_FLOOR;
}
