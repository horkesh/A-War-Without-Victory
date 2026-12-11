/**
 * Enrich operational_contact_graph.json with min_dist field.
 * Computes the minimum distance between the boundaries of the two OSID polygons of each edge.
 * This is critical for sector splitting — without min_dist, all adjacency
 * filters are no-ops and sectors can span disconnected fronts.
 *
 * min_dist is the exact segment-to-segment distance (degrees) over every ring of every part:
 * all outer rings and holes of a Polygon or MultiPolygon. Two boundaries that touch or cross
 * give 0. (§553, merge prep 2026-12: the earlier version measured vertex-to-vertex on the
 * largest outer ring only, so pairs that met through a smaller MultiPolygon part, or along a
 * segment without a common vertex, showed a false gap.)
 *
 * Only `min_dist` is written; every other edge field and the edge order are kept.
 * Deterministic: fixed iteration order, no randomness.
 *
 * Usage: node tools/enrich_contact_graph_min_dist.cjs
 */
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.resolve(__dirname, '../data/derived/operational');
const graphFile = path.join(DATA_DIR, 'operational_contact_graph.json');
const geoFile = path.join(DATA_DIR, 'operational_settlements.geojson');

/** Every ring (outer rings and holes) of a Polygon or MultiPolygon geometry. */
function ringsOfGeometry(geom) {
    if (!geom) return [];
    if (geom.type === 'Polygon') return geom.coordinates;
    if (geom.type === 'MultiPolygon') return geom.coordinates.flat();
    return [];
}

/** Boundary segments [x1, y1, x2, y2] of a ring list. */
function segmentsOfRings(rings) {
    const out = [];
    for (const ring of rings) {
        for (let i = 0; i + 1 < ring.length; i++) {
            out.push([ring[i][0], ring[i][1], ring[i + 1][0], ring[i + 1][1]]);
        }
    }
    return out;
}

/** Squared distance from point P to segment (x1,y1)-(x2,y2). */
function pointSegmentDist2(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const qx = x1 + t * dx - px;
    const qy = y1 + t * dy - py;
    return qx * qx + qy * qy;
}

function orient(ax, ay, bx, by, cx, cy) {
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

/** Squared distance between two segments; 0 when they cross. */
function segmentSegmentDist2(a, b) {
    const d1 = orient(a[0], a[1], a[2], a[3], b[0], b[1]);
    const d2 = orient(a[0], a[1], a[2], a[3], b[2], b[3]);
    const d3 = orient(b[0], b[1], b[2], b[3], a[0], a[1]);
    const d4 = orient(b[0], b[1], b[2], b[3], a[2], a[3]);
    if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
    return Math.min(
        pointSegmentDist2(a[0], a[1], b[0], b[1], b[2], b[3]),
        pointSegmentDist2(a[2], a[3], b[0], b[1], b[2], b[3]),
        pointSegmentDist2(b[0], b[1], a[0], a[1], a[2], a[3]),
        pointSegmentDist2(b[2], b[3], a[0], a[1], a[2], a[3]),
    );
}

/**
 * Minimum distance (degrees) between two segment lists. Infinity when either is empty.
 * A bounding-box test skips segment pairs that cannot beat the best distance so far; it never
 * changes the result.
 */
function minDistBetweenSegments(segsA, segsB) {
    let best = Infinity;
    for (const a of segsA) {
        const minx = Math.min(a[0], a[2]);
        const maxx = Math.max(a[0], a[2]);
        const miny = Math.min(a[1], a[3]);
        const maxy = Math.max(a[1], a[3]);
        for (const b of segsB) {
            if (best !== Infinity) {
                const r = Math.sqrt(best);
                if (Math.min(b[0], b[2]) > maxx + r || Math.max(b[0], b[2]) < minx - r
                    || Math.min(b[1], b[3]) > maxy + r || Math.max(b[1], b[3]) < miny - r) continue;
            }
            const d = segmentSegmentDist2(a, b);
            if (d < best) best = d;
            if (best === 0) return 0;
        }
    }
    return Math.sqrt(best);
}

/** Minimum boundary distance between two GeoJSON Polygon/MultiPolygon geometries. */
function minDistBetweenGeometries(geomA, geomB) {
    return minDistBetweenSegments(segmentsOfRings(ringsOfGeometry(geomA)), segmentsOfRings(ringsOfGeometry(geomB)));
}

/**
 * Set `min_dist` on every edge whose two OSIDs have a polygon. Mutates the edges in place
 * (other fields untouched). Returns { enriched, missing }.
 */
function enrichEdges(edges, features) {
    const segsByOsid = new Map();
    for (const feature of features) {
        const osid = feature.properties && feature.properties.osid;
        if (!osid) continue;
        segsByOsid.set(osid, segmentsOfRings(ringsOfGeometry(feature.geometry)));
    }
    let enriched = 0;
    let missing = 0;
    for (const edge of edges) {
        const segsA = segsByOsid.get(edge.a);
        const segsB = segsByOsid.get(edge.b);
        if (!segsA || !segsB || segsA.length === 0 || segsB.length === 0) {
            missing++;
            continue;
        }
        edge.min_dist = minDistBetweenSegments(segsA, segsB);
        enriched++;
    }
    return { enriched, missing };
}

function main() {
    const graphData = JSON.parse(fs.readFileSync(graphFile, 'utf8'));
    const geoData = JSON.parse(fs.readFileSync(geoFile, 'utf8'));
    const { enriched, missing } = enrichEdges(graphData.edges, geoData.features);

    fs.writeFileSync(graphFile, JSON.stringify(graphData, null, 2) + '\n', 'utf8');

    // Stats
    const withDist = graphData.edges.filter(e => e.min_dist !== undefined);
    const shared = withDist.filter(e => e.min_dist < 0.00005); // ~5.5m
    const frontEdge = withDist.filter(e => e.min_dist <= 0.0003); // ~33m
    const distant = withDist.filter(e => e.min_dist > 0.0003);

    console.log(`✓ Enriched ${enriched}/${graphData.edges.length} edges with min_dist (${missing} missing polygons)`);
    console.log(`  Shared boundary (<5.5m):  ${shared.length}`);
    console.log(`  Front-edge (≤33m):        ${frontEdge.length}`);
    console.log(`  Distant (>33m):           ${distant.length}`);

    // Show some distant edges as sanity check
    if (distant.length > 0) {
        console.log('\nSample distant edges:');
        for (const e of distant.slice(0, 10)) {
            const meters = e.min_dist * 111000;
            console.log(`  ${e.a} <-> ${e.b}: ${meters.toFixed(0)}m`);
        }
    }
}

module.exports = {
    ringsOfGeometry,
    segmentsOfRings,
    segmentSegmentDist2,
    minDistBetweenSegments,
    minDistBetweenGeometries,
    enrichEdges,
};

if (require.main === module) main();
