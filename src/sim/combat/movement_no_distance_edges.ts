/**
 * MOVEMENT-NO-DISTANCE-EDGES (engine audit 10, rulings §549.3, 2026-12-10; defect fix, §205.4 flag,
 * flipped to DEFAULT ON by §551).
 *
 * The operational contact graph also holds "distance contacts": pairs of OSIDs that share no
 * boundary segment and lie apart (`min_dist` > 0). Movement pathfinding walked every edge, so a
 * column could step across such a gap even when the ground between was held by the enemy.
 * Receipt (tip 5dce5d187, h188): hrhb_vitezovi_brigade_vitez marched t26-29 Vitez -> Travnik
 * Čukle (RBiH) -> Skender Vakuf Donji Koričani over the edge cukle_2–donji_koricani
 * (shared_segments 0, min_dist 0.0787°, about 8 km across RBiH Gluha Bukovica and RS Paklarevo),
 * into a pocket with no friendly border route to Vitez, and was destroyed at t32.
 * Rule broken: a march moves through friendly ground.
 *
 * ON: the movement pathfinders (`dijkstraFriendlyPath` for column orders,
 * `shortestPathThroughFriendly`, the movement reachability query) skip distance-only edges:
 * shared_segments === 0 AND min_dist > SHARED_BOUNDARY_THRESHOLD (0.00005°, the
 * osid_adjacency.ts shared-boundary tolerance). Corner touches (min_dist 0) and edges with shared
 * segments stay. Supply, combat, sectors and the commander admission check are unchanged.
 * OFF: the pre-fix behaviour.
 *
 * Reads `process.env.AWWV_MOVEMENT_NO_DISTANCE_EDGES` unless a test override is set.
 * JOINED §551, DEFAULT ON: unset => ON; '0' / 'false' / 'off' / 'no' => OFF; any other value => ON.
 */

import type { EdgeRecord } from '../../map/settlements.js';

/** Same tolerance as osid_adjacency.ts SHARED_BOUNDARY_THRESHOLD (≈ 5.5 m). */
const DISTANCE_EDGE_THRESHOLD = 0.00005;

let _override: boolean | null = null;

export function isMovementNoDistanceEdgesEnabled(): boolean {
    if (_override !== null) return _override;
    const raw = typeof process === 'undefined' ? undefined : process.env.AWWV_MOVEMENT_NO_DISTANCE_EDGES;
    if (raw === undefined) return true;
    const v = raw.trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

/** Test-only: force the flag on/off; `null` falls back to the env. */
export function setMovementNoDistanceEdgesOverride(value: boolean | null): void {
    _override = value;
}

/**
 * Slivers (§551.2 edge audit): a gap of at most 0.001° (≈ 100 m) is a digitisation sliver at a
 * municipal corner (Prijaci–Komar, Ostrožac–Gorani, Višići–Gornje Hrasno, Džakule–Skugrić Gornji:
 * 4 cm to 85 m across the tip of a third cell or unmapped water). It is a corner contact, so
 * movement keeps it, like a corner touch.
 */
const SLIVER_MAX_GAP = 0.001;

/**
 * True for an edge with no shared boundary segment whose polygons lie apart by more than a
 * sliver. `min_dist` is the exact segment-to-segment distance over every ring of every part
 * (§553), so real neighbours that meet through a smaller MultiPolygon part read 0 and are kept;
 * the three-pair stopgap of the §551.2 edge audit is no longer needed.
 */
export function isDistanceOnlyEdge(e: EdgeRecord): boolean {
    if (e.shared_segments !== 0 || e.min_dist === undefined) return false;
    return e.min_dist > DISTANCE_EDGE_THRESHOLD && e.min_dist > SLIVER_MAX_GAP;
}

const filteredCache = new WeakMap<EdgeRecord[], EdgeRecord[]>();

/**
 * The edges movement may use. Flag OFF: the same array. Flag ON: a memoized copy without
 * distance-only edges (stable identity per input array, so memoized adjacency builders reuse it).
 */
export function movementEdges(edges: EdgeRecord[]): EdgeRecord[] {
    if (!isMovementNoDistanceEdgesEnabled()) return edges;
    const cached = filteredCache.get(edges);
    if (cached) return cached;
    const out = edges.filter((e) => !(e && isDistanceOnlyEdge(e)));
    const result = out.length === edges.length ? edges : out;
    filteredCache.set(edges, result);
    return result;
}
