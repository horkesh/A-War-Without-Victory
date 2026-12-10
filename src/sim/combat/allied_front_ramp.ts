/**
 * ALLIED-FRONT-RAMP (engine audit 7, owner design rulings §530, historian anchors §531,
 * 2026-12-10; §205.4 flag; DEFAULT ON for the POST half since §543).
 *
 * The RBiH-HRHB alliance was always uneasy (owner §529). While allied, the border between them is
 * neither a full enemy front nor a safe rear: in 1992 it was a watched secondary line (posts and
 * small garrisons at towns and junctions, the manned line facing the VRS); after the February 1994
 * ceasefire and the Washington Agreement it became safe rear within about 3-4 weeks, freeing units
 * for the VRS fronts (evidence/historian_20261210/uneasy_alliance.md).
 *
 * `alliedFrontWeight(state)` in [0, 1] says how much of an enemy front the allied border is:
 *  - not allied (meter at or below ALLIED_THRESHOLD 0.20, i.e. at war or mobilising): 1;
 *  - allied, before Washington: x^3 with x = (start - meter) / (start - 0.20), start = 0.75
 *    (DEFAULT_INIT_ALLIANCE). On the tip: ~0.03 in May 1992 (meter 0.58), ~0.26 from late June
 *    1992 (meter at its 0.40 pre-war floor: posts), rising to 1 as the meter falls to 0.20;
 *  - after Washington: from 1 (the war just ended) down to ALLIED_FRONT_RESERVE_WATCH over
 *    ALLIED_FRONT_RELEASE_TURNS turns from `washington_turn`: a reserve line with a small watch.
 *
 * ON, the four bot readers read the weight instead of a yes/no ally test. For an own cell, a
 * neighbour is HOSTILE (non-own, not friendly by the live alliance) or ALLIED (non-own, friendly).
 *  - movement risk (`isMovementDestinationRisky`): enemy count = hostile + w x allied; escape
 *    routes = own + (1 - w) x allied (w = 1 is the alliance-blind count, w = 0 hostile-only);
 *  - front search, line holder vs reserve, gap fill: an ally-only border cell (allied neighbours,
 *    no hostile ones) counts as a front only if it is WATCHED: the round(w x N) highest-ranked of
 *    the faction's N ally-only border cells, ranked chokepoint first, then civilian weight, then
 *    id (the historian's "towns and junctions"). Garrison demand on the allied border is thus
 *    w x the demand it would carry as a hostile front. Allied neighbours of any other cell count
 *    as enemies only when w = 1. Gap fill takes hostile gaps before watched allied ones; at w = 0
 *    it is F3 GAP-FILL-HOSTILE-ONLY, which it replaces while ON.
 * RS has no ally and is never affected. OFF: every reader as before (F3 as its own flag says).
 *
 * Reads `process.env.AWWV_ALLIED_FRONT_RAMP` unless a test override is set. DEFAULT ON since the
 * §543 flip (POST half only, see AWWV_ALLIED_FRONT_RAMP_HALF): '0' / 'false' / 'off' / 'no' => OFF;
 * anything else (unset included) => ON.
 * Deterministic: pure function of state; sorted iteration; per-turn cache keyed on the turn's
 * graph analysis object (not state).
 */

import type { FactionId, GameState } from '../../state/game_state.js';
import { getPoliticalControllerOSID } from '../../state/settlement_control.js';
import { strictCompare } from '../../state/validateGameState.js';
import type { OperationalToCanonicalReverseMap } from '../../data/operational_data.js';
import { ALLIED_THRESHOLD, DEFAULT_INIT_ALLIANCE, isFriendlyFaction } from '../early_war/alliance_update.js';
import type { Osid } from './osid_adjacency.js';
import type { FactionGraphAnalysis, OsidAnalysis } from './osid_graph_analysis.js';

/** Reserve-line watch after Washington: the share of ally-only border cells still watched. */
export const ALLIED_FRONT_RESERVE_WATCH = 0.1;
/** Turns from `washington_turn` to reach the reserve line (historian: freed within ~3-4 weeks). */
export const ALLIED_FRONT_RELEASE_TURNS = 4;

let _override: boolean | null = null;

export function isAlliedFrontRampEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_ALLIED_FRONT_RAMP;
    // §543 flip (POST half joins): unset => ON; '0'/'false'/'off'/'no' => OFF; anything else => ON.
    if (raw === undefined) return true;
    const v = raw.trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setAlliedFrontRampOverride(value: boolean | null): void {
    _override = value;
}

export type AlliedFrontRampHalf = 'both' | 'pre' | 'post';
let _halfOverride: AlliedFrontRampHalf | null = null;

/**
 * §165 split (engine audit 8, §538): `AWWV_ALLIED_FRONT_RAMP_HALF` = 'pre' runs only the
 * pre-Washington half (after Washington the readers behave as with the flag OFF); 'post' runs
 * only the post-Washington reserve line (before Washington the readers behave as OFF). Anything
 * else (unset included) = 'both', the full ramp. Read only while the ramp flag is ON.
 */
export function getAlliedFrontRampHalf(): AlliedFrontRampHalf {
    if (_halfOverride !== null) return _halfOverride;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_ALLIED_FRONT_RAMP_HALF;
    // §543 flip: unset (or anything else) => 'post' (the joined half); 'pre' and 'both' stay
    // explicit; the PRE half is held until the §534 alliance-floor fix.
    const v = (raw ?? '').trim().toLowerCase();
    return v === 'pre' ? 'pre' : v === 'both' ? 'both' : 'post';
}

/** Test-only: force the half; `null` falls back to the env. */
export function setAlliedFrontRampHalfOverride(value: AlliedFrontRampHalf | null): void {
    _halfOverride = value;
}

/** True if the ramp readers apply this turn: the flag is ON and the selected half covers it. */
export function isAlliedFrontRampActive(state: GameState): boolean {
    if (!isAlliedFrontRampEnabled()) return false;
    const half = getAlliedFrontRampHalf();
    if (half === 'both') return true;
    const signed = state.political?.rbih_hrhb_state?.washington_signed === true;
    return half === 'pre' ? !signed : signed;
}

function clamp01(v: number): number {
    return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** How much of an enemy front the RBiH-HRHB border is this turn, in [0, 1]. */
export function alliedFrontWeight(state: GameState): number {
    const rhs = state.political?.rbih_hrhb_state;
    if (rhs?.washington_signed) {
        const wt = rhs.washington_turn;
        if (wt === null || wt === undefined) return ALLIED_FRONT_RESERVE_WATCH;
        const turn = state.meta?.turn ?? 0;
        const left = clamp01(1 - (turn - wt) / ALLIED_FRONT_RELEASE_TURNS);
        return ALLIED_FRONT_RESERVE_WATCH + (1 - ALLIED_FRONT_RESERVE_WATCH) * left;
    }
    const raw = state.political?.war_alliance_rbih_hrhb;
    const meter = raw === undefined || raw === null ? DEFAULT_INIT_ALLIANCE : raw;
    if (meter <= ALLIED_THRESHOLD) return 1;
    const x = clamp01((DEFAULT_INIT_ALLIANCE - meter) / (DEFAULT_INIT_ALLIANCE - ALLIED_THRESHOLD));
    return x * x * x;
}

export interface NeighborSplit {
    hostile: number;
    allied: number;
}

/** Split non-own, non-null `neighbors` into hostile and allied by the live alliance. */
export function splitHostileAllied(
    state: GameState,
    faction: FactionId,
    neighbors: readonly Osid[],
    reverseMap: OperationalToCanonicalReverseMap,
): NeighborSplit {
    let hostile = 0;
    let allied = 0;
    for (const n of neighbors) {
        const ctrl = getPoliticalControllerOSID(state, n, reverseMap);
        if (ctrl === null || ctrl === faction) continue;
        if (isFriendlyFaction(ctrl, faction, state)) allied++;
        else hostile++;
    }
    return { hostile, allied };
}

interface WatchedCacheEntry {
    turn: number;
    weight: number;
    watched: ReadonlySet<Osid>;
}
const watchedCache = new WeakMap<FactionGraphAnalysis, WatchedCacheEntry>();

/**
 * The faction's WATCHED ally-only border cells this turn: the round(w x N) highest-ranked of its N
 * own cells with allied neighbours and no hostile ones (chokepoint, then civilian weight, then id).
 */
export function getWatchedAllyBorderOsids(
    state: GameState,
    graphAnalysis: FactionGraphAnalysis,
    reverseMap: OperationalToCanonicalReverseMap,
): ReadonlySet<Osid> {
    const turn = state.meta?.turn ?? 0;
    const weight = alliedFrontWeight(state);
    const hit = watchedCache.get(graphAnalysis);
    if (hit && hit.turn === turn && hit.weight === weight) return hit.watched;
    const faction = graphAnalysis.faction;
    const candidates: OsidAnalysis[] = [];
    if (weight > 0) {
        for (const osid of [...graphAnalysis.osid_analysis.keys()].sort(strictCompare)) {
            const a = graphAnalysis.osid_analysis.get(osid)!;
            if (a.enemy_neighbors.length === 0) continue;
            const s = splitHostileAllied(state, faction, a.enemy_neighbors, reverseMap);
            if (s.allied > 0 && s.hostile === 0) candidates.push(a);
        }
    }
    candidates.sort((p, q) => {
        if (p.is_chokepoint !== q.is_chokepoint) return p.is_chokepoint ? -1 : 1;
        if (p.civilian_weight !== q.civilian_weight) return q.civilian_weight - p.civilian_weight;
        return strictCompare(p.osid, q.osid);
    });
    const k = weight >= 1 ? candidates.length : Math.round(weight * candidates.length);
    const watched = new Set<Osid>(candidates.slice(0, k).map((a) => a.osid));
    watchedCache.set(graphAnalysis, { turn, weight, watched });
    return watched;
}

/**
 * Ramp reader for "does this own cell face an enemy" (front search, line holder vs reserve):
 * a hostile neighbour, or allied neighbours on a cell counted as allied front (watched, or w = 1).
 */
export function rampCellFacesEnemy(
    state: GameState,
    analysis: OsidAnalysis,
    graphAnalysis: FactionGraphAnalysis,
    reverseMap: OperationalToCanonicalReverseMap,
): boolean {
    if (analysis.enemy_neighbors.length === 0) return false;
    const s = splitHostileAllied(state, graphAnalysis.faction, analysis.enemy_neighbors, reverseMap);
    if (s.hostile > 0) return true;
    if (s.allied === 0) return false;
    return isAlliedFrontCell(state, analysis.osid, graphAnalysis, reverseMap);
}

/** True if allied neighbours of own cell `osid` count as enemies this turn (w = 1, or watched). */
export function isAlliedFrontCell(
    state: GameState,
    osid: Osid,
    graphAnalysis: FactionGraphAnalysis,
    reverseMap: OperationalToCanonicalReverseMap,
): boolean {
    if (alliedFrontWeight(state) >= 1) return true;
    return getWatchedAllyBorderOsids(state, graphAnalysis, reverseMap).has(osid);
}
