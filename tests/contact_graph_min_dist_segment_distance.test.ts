/**
 * Contact-graph min_dist is the exact boundary distance over every ring of every part (§553,
 * merge prep 2026-12). The earlier tool measured vertex-to-vertex on the largest outer ring only,
 * so three real neighbours showed a false gap and movement needed a stopgap list for them.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

import { isDistanceOnlyEdge } from '../src/sim/combat/movement_no_distance_edges.js';

const require = createRequire(import.meta.url);
const tool = require('../tools/enrich_contact_graph_min_dist.cjs') as {
    minDistBetweenGeometries: (a: unknown, b: unknown) => number;
    enrichEdges: (edges: Array<Record<string, unknown>>, features: unknown[]) => { enriched: number; missing: number };
};

const square = (x: number, y: number, s = 1): number[][] => [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]];
const poly = (...rings: number[][][]) => ({ type: 'Polygon', coordinates: rings });
const multi = (...polys: number[][][][]) => ({ type: 'MultiPolygon', coordinates: polys });

describe('enrich_contact_graph_min_dist: segment distance over all rings', () => {
    it('is 0 for polygons that share an edge or touch along a segment without a common vertex', () => {
        expect(tool.minDistBetweenGeometries(poly(square(0, 0)), poly(square(1, 0)))).toBe(0);
        // B's left edge lies along A's right edge, offset by half a unit: no shared vertex.
        expect(tool.minDistBetweenGeometries(poly(square(0, 0)), poly(square(1, 0.5)))).toBe(0);
    });

    it('measures the gap to a segment, not to the nearest vertex', () => {
        // A point of B sits 0.1 to the right of A's right edge, mid-way along it; A's vertices are far.
        const b = poly([[1.1, 0.5], [2, 0.4], [2, 0.6], [1.1, 0.5]]);
        expect(tool.minDistBetweenGeometries(poly(square(0, 0)), b)).toBeCloseTo(0.1, 12);
    });

    it('reads every part of a MultiPolygon, not only the largest', () => {
        const a = multi([square(0, 0, 10)], [square(20, 0, 1)]);
        const b = poly(square(21, 0));
        expect(tool.minDistBetweenGeometries(a, b)).toBe(0);
    });

    it('reads holes: a polygon inside a hole touches the hole ring', () => {
        const a = poly(square(0, 0, 10), square(4, 4, 2));
        const b = poly(square(4, 4, 2));
        expect(tool.minDistBetweenGeometries(a, b)).toBe(0);
    });

    it('enrichEdges sets min_dist only, keeps every other field and the edge order', () => {
        const features = [
            { properties: { osid: 'A' }, geometry: poly(square(0, 0)) },
            { properties: { osid: 'B' }, geometry: poly(square(3, 0)) },
        ];
        const edges = [
            { a: 'A', b: 'B', type: 'shared', shared_segments: 0, min_dist: 99 },
            { a: 'A', b: 'Z', shared_segments: 1 },
        ];
        expect(tool.enrichEdges(edges, features)).toEqual({ enriched: 1, missing: 1 });
        expect(edges).toEqual([
            { a: 'A', b: 'B', type: 'shared', shared_segments: 0, min_dist: 2 },
            { a: 'A', b: 'Z', shared_segments: 1 },
        ]);
    });
});

const GEO_PATH = resolve(__dirname, '..', 'data', 'derived', 'operational', 'operational_settlements.geojson');
const GRAPH_PATH = resolve(__dirname, '..', 'data', 'derived', 'operational', 'operational_contact_graph.json');
const hasData = existsSync(GEO_PATH) && existsSync(GRAPH_PATH);

type Edge = { a: string; b: string; min_dist?: number; shared_segments?: number };

describe.skipIf(!hasData)('operational_contact_graph.json min_dist matches the tool', () => {
    const geo = JSON.parse(readFileSync(GEO_PATH, 'utf8')) as { features: Array<{ properties: { osid: string } }> };
    const graph = JSON.parse(readFileSync(GRAPH_PATH, 'utf8')) as { edges: Edge[] };

    it('every edge carries the value the tool computes now (the data is regenerated)', () => {
        const recomputed = graph.edges.map((e) => ({ ...e }));
        tool.enrichEdges(recomputed, geo.features);
        const mismatched = graph.edges.filter((e, i) => e.min_dist !== recomputed[i]!.min_dist);
        expect(mismatched.map((e) => `${e.a}|${e.b}`)).toEqual([]);
    });

    it.each([
        ['op:cajnice:miljeno_2', 'op:cajnice:todorovici'],
        ['op:gorazde:kolovarice', 'op:gorazde:ustipraca_2'],
        ['op:konjic:buturovic_polje_2', 'op:prozor:uzdol_2'],
    ])('the former stopgap pair %s – %s touches (min_dist 0) and movement keeps it', (a, b) => {
        const edge = graph.edges.find((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a));
        expect(edge).toBeDefined();
        expect(edge!.min_dist).toBe(0);
        expect(isDistanceOnlyEdge(edge!)).toBe(false);
    });

    it('the Vitez receipt edge Čukle – Donji Koričani is still a distance-only edge', () => {
        const edge = graph.edges.find((e) =>
            (e.a === 'op:travnik:cukle_2' && e.b === 'op:skender_vakuf:donji_koricani')
            || (e.b === 'op:travnik:cukle_2' && e.a === 'op:skender_vakuf:donji_koricani'));
        expect(edge).toBeDefined();
        expect(isDistanceOnlyEdge(edge!)).toBe(true);
    });
});
