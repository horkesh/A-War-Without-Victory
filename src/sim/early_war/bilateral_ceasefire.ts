/**
 * Peace-phase §4.8: RBiH–HRHB bilateral ceasefire evaluator (precondition-driven).
 *
 * Six preconditions (ALL must be true):
 *   C1: war duration >= getCeasefireMinWarDuration() turns since war_started_turn
 *       (56 by default, flag AWWV_CEASEFIRE_C1_FROM_ONSET; the legacy 45 with the flag set OFF)
 *   C2: HRHB exhaustion > CEASEFIRE_HRHB_EXHAUSTION
 *   C3: RBiH exhaustion > CEASEFIRE_RBIH_EXHAUSTION
 *   C4: stalemate >= CEASEFIRE_STALEMATE_MIN consecutive turns with 0 bilateral flips, OR the
 *       ceasefire is imposed: HRHB's last answer to `zagreb_orders_hrhb_ceasefire` is
 *       `acknowledge_pressure` (WASH-IMPOSED, ruling §29, 2026-11-26)
 *   C5: IVP negotiation_momentum > CEASEFIRE_IVP_THRESHOLD
 *   C6: HRHB patron_state.constraint_severity > CEASEFIRE_PATRON_CONSTRAINT
 *
 * Effects:
 *   - Freeze all RBiH–HRHB flips (ceasefire_active = true)
 *   - Alliance recovery begins (+CEASEFIRE_RECOVERY_RATE/turn via alliance_update)
 *   - Bots stop targeting each other; redirect to RS (bot layer reads ceasefire_active)
 *   - Minority erosion halted (erosion step checks ceasefire_active)
 *
 * Canon: Systems_Manual_v0_9_0.md System 10 (implementation-note "imposed bilateral ceasefire") and §6.6a. The former Phase I §4.8 was folded into War_Specification_v0_9_0 with no ceasefire clause.
 */

import type { GameState } from '../../state/game_state.js';

// ── Tunable ceasefire precondition thresholds ──

/** C1: Minimum turns of war before ceasefire can fire (legacy value, flag set OFF).
 *
 * Phase 1c / #29 sub-issue 5: was 20, then 45, chosen when the war started
 * about week 52 so that ceasefire (war_started+45) and WA (+4, W2) landed near
 * the historical w101. The O1/O2 onset (audit 14, §566-§575) moved the war
 * start to its historical January 1993 date (war_started_turn 42), so 45 now
 * opens C1 at t87 (6 Dec 1993): the ceasefire fires 11 weeks early and Path A
 * signs at t91. Engine audit 17, E3 (§592). See `getCeasefireMinWarDuration`. */
export const CEASEFIRE_MIN_WAR_DURATION = 45;
/**
 * C1 under AWWV_CEASEFIRE_C1_FROM_ONSET (E3, §592): the war ran from the Gornji Vakuf and
 * Busovača fighting of January 1993 (t42) to the 23 February 1994 ceasefire (t98), 56 weeks
 * (Kordić TJ ¶568-573, ¶756-759; BB2 pp.449-450). With war_started_turn 42, C1 opens at t98 and
 * Path A (W2 = 4) signs in the Washington week, t102 (Systems Manual System 10).
 * It is a duration from the war's own start, not a date: a war that starts later ends later.
 */
export const CEASEFIRE_MIN_WAR_DURATION_FROM_ONSET = 56;

let _c1FromOnsetOverride: boolean | null = null;

/**
 * §205.4 flag AWWV_CEASEFIRE_C1_FROM_ONSET. DEFAULT ON since §596 (E3 joined):
 * unset => ON (C1 = 56); '0' / 'false' / 'off' / 'no' => OFF (legacy C1 = 45);
 * anything else => ON.
 */
export function isCeasefireC1FromOnsetEnabled(): boolean {
    if (_c1FromOnsetOverride !== null) return _c1FromOnsetOverride;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_CEASEFIRE_C1_FROM_ONSET;
    if (raw === undefined) return true;
    const v = raw.trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setCeasefireC1FromOnsetOverride(value: boolean | null): void {
    _c1FromOnsetOverride = value;
}

/** C1 threshold in force: 56 with the flag ON (the default), else the legacy 45. */
export function getCeasefireMinWarDuration(): number {
    return isCeasefireC1FromOnsetEnabled() ? CEASEFIRE_MIN_WAR_DURATION_FROM_ONSET : CEASEFIRE_MIN_WAR_DURATION;
}
/** C2: HRHB exhaustion threshold.
 *  2026-05-22: rescaled 35 → 3500 alongside war_exhaustion cap 100 → 10000 per
 *  forensics memo `20260522_FORENSICS_WAR_EXHAUSTION_CONVERGENCE.md`. */
export const CEASEFIRE_HRHB_EXHAUSTION = 3500;
/** C3: RBiH exhaustion threshold.
 *  2026-05-22: rescaled 30 → 3000 alongside war_exhaustion cap 100 → 10000 per
 *  forensics memo `20260522_FORENSICS_WAR_EXHAUSTION_CONVERGENCE.md`. */
export const CEASEFIRE_RBIH_EXHAUSTION = 3000;
/** C4: Minimum consecutive stalemate turns (0 bilateral flips). */
export const CEASEFIRE_STALEMATE_MIN = 4;
/**
 * C4 alternative (WASH-IMPOSED, orchestrator ruling §29, 2026-11-26; historian + game-designer seats).
 * The 23 February 1994 ceasefire came from outside pressure on Zagreb, applied to a stalled front:
 * Boutros-Ghali's accusation that the HV was in Bosnia and Italy's threat to seek EU sanctions led
 * Tudjman to order a peace initiative, and Delic and Roso signed in Zagreb (BB2 pp.449-450). ARBiH
 * could still attack. The event models that pressure as Zagreb's order to the HVO. A C4 that
 * waits for four quiet weeks is circular: the bot keeps an ARBiH corps on the bilateral offensive
 * until a ceasefire exists. When HRHB has acknowledged Zagreb's order, the ceasefire is imposed;
 * C1-C3, C5 and C6 still bind. HRHB can refuse (`resist_patron`), and then only a real stalemate
 * satisfies C4.
 */
export const ZAGREB_CEASEFIRE_EVENT = 'zagreb_orders_hrhb_ceasefire';
export const ZAGREB_RESTRAINT_RESPONSE = 'acknowledge_pressure';

/** Last recorded response to an event (the decision log is append-only; last wins). */
export function lastEventResponse(state: GameState, eventId: string): string | null {
    const log = state.military?.event_decision_log ?? [];
    for (let i = log.length - 1; i >= 0; i--) {
        if (log[i].event_id === eventId) return log[i].response_id;
    }
    return null;
}

/** C5: IVP negotiation_momentum threshold. */
export const CEASEFIRE_IVP_THRESHOLD = 0.40;
/** C6: HRHB patron constraint_severity threshold. */
export const CEASEFIRE_PATRON_CONSTRAINT = 0.45;

export interface CeasefirePreconditionResult {
    c1_war_duration: boolean;
    c2_hrhb_exhaustion: boolean;
    c3_rbih_exhaustion: boolean;
    /** C4 met, by either path: a real stalemate or the imposed path below. */
    c4_stalemate: boolean;
    /**
     * The imposed C4 gate was open: HRHB's last answer to Zagreb's ceasefire order is
     * `acknowledge_pressure`. It means "gate open", NOT "cause". A real stalemate may also hold that
     * turn, and C1-C3, C5 and C6 must hold too. No report or UI text may say this caused the ceasefire.
     */
    c4_imposed: boolean;
    c5_ivp_momentum: boolean;
    c6_patron_constraint: boolean;
    all_met: boolean;
}

export interface CeasefireCheckReport {
    preconditions: CeasefirePreconditionResult;
    fired: boolean;
    already_active: boolean;
}

/**
 * Evaluate ceasefire preconditions. Pure function of state.
 */
export function evaluateCeasefirePreconditions(state: GameState): CeasefirePreconditionResult {
    const rhs = state.political.rbih_hrhb_state;
    const turn = state.meta.turn;

    // C1: war duration
    const warStartedTurn = rhs?.war_started_turn ?? null;
    const warDuration = warStartedTurn !== null ? turn - warStartedTurn : 0;
    const c1 = warDuration >= getCeasefireMinWarDuration();

    // C2: HRHB exhaustion
    const hrhbExhaustion = state.political.war_exhaustion?.['HRHB'] ?? 0;
    const c2 = hrhbExhaustion > CEASEFIRE_HRHB_EXHAUSTION;

    // C3: RBiH exhaustion
    const rbihExhaustion = state.political.war_exhaustion?.['RBiH'] ?? 0;
    const c3 = rbihExhaustion > CEASEFIRE_RBIH_EXHAUSTION;

    // C4: stalemate, or imposed by Zagreb's acknowledged order (WASH-IMPOSED)
    const stalemateturns = rhs?.stalemate_turns ?? 0;
    const c4Imposed = lastEventResponse(state, ZAGREB_CEASEFIRE_EVENT) === ZAGREB_RESTRAINT_RESPONSE;
    const c4 = stalemateturns >= CEASEFIRE_STALEMATE_MIN || c4Imposed;

    // C5: IVP negotiation_momentum
    const ivp = state.political.international_visibility_pressure;
    const negotiationMomentum = ivp?.negotiation_momentum ?? 0;
    const c5 = negotiationMomentum > CEASEFIRE_IVP_THRESHOLD;

    // C6: HRHB patron constraint_severity
    const hrhbFaction = (state.factions ?? []).find((f) => f.id === 'HRHB');
    const constraintSeverity = hrhbFaction?.patron_state?.constraint_severity ?? 0;
    const c6 = constraintSeverity > CEASEFIRE_PATRON_CONSTRAINT;

    return {
        c1_war_duration: c1,
        c2_hrhb_exhaustion: c2,
        c3_rbih_exhaustion: c3,
        c4_stalemate: c4,
        c4_imposed: c4Imposed,
        c5_ivp_momentum: c5,
        c6_patron_constraint: c6,
        all_met: c1 && c2 && c3 && c4 && c5 && c6
    };
}

/**
 * Check and apply ceasefire if all preconditions met. Deterministic; no randomness.
 * Must run AFTER alliance update, BEFORE Washington check.
 */
export function checkAndApplyCeasefire(state: GameState): CeasefireCheckReport {
    const rhs = state.political.rbih_hrhb_state;
    if (!rhs) {
        return {
            preconditions: {
                c1_war_duration: false,
                c2_hrhb_exhaustion: false,
                c3_rbih_exhaustion: false,
                c4_stalemate: false,
                c4_imposed: false,
                c5_ivp_momentum: false,
                c6_patron_constraint: false,
                all_met: false
            },
            fired: false,
            already_active: false
        };
    }

    // Already active or Washington signed — no re-evaluation needed
    if (rhs.ceasefire_active) {
        return {
            preconditions: evaluateCeasefirePreconditions(state),
            fired: false,
            already_active: true
        };
    }
    if (rhs.washington_signed) {
        return {
            preconditions: evaluateCeasefirePreconditions(state),
            fired: false,
            already_active: false
        };
    }

    const preconditions = evaluateCeasefirePreconditions(state);
    if (!preconditions.all_met) {
        return { preconditions, fired: false, already_active: false };
    }

    // Fire ceasefire
    rhs.ceasefire_active = true;
    rhs.ceasefire_since_turn = state.meta.turn;

    return { preconditions, fired: true, already_active: false };
}

