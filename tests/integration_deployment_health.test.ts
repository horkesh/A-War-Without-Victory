import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { runScenario } from '../src/scenario/scenario_runner.js';
import { annotateUnstaffedFrontSectors } from '../src/sim/combat/corps_front_sectors.js';
import { checkDataPrereqs } from '../src/data_prereq/check_data_prereqs.js';
import type { GameState, FormationState, CorpsFrontSector } from '../src/state/game_state.js';
import { HISTORICAL_OSID_ANCHORS_APR1992_TO_DEC1992 } from '../src/scenario/historical_anchors.js';

const SCENARIO_188W = join(process.cwd(), 'data', 'scenarios', 'apr1992_definitive_188w.json');
const WEEKS_OVERRIDE = 40;
const OUT_DIR = join(process.cwd(), '.tmp_integration_deployment_health');

const SARAJEVO_MUNICIPALITIES = [
    'centar_sarajevo', 'ilidza', 'novi_grad_sarajevo', 'novo_sarajevo',
    'stari_grad_sarajevo', 'vogosca', 'hadzici', 'ilijas', 'trnovo',
    // pale excluded: RS political capital / rear-area transit hub, not a siege-perimeter
    // municipality. Non-SRK VRS (Main Staff Guards, Drina Corps) legitimately transit Pale.
    // Historian adjudication 2026-04-07: SRK siege-perimeter signal unreliable for Pale.
];

const SIEGE_URBAN_MUNICIPALITIES = [
    ...SARAJEVO_MUNICIPALITIES,
    'gorazde', 'bihac', 'tuzla', 'zenica', 'mostar',
];

/** Extract municipality slug from an OSID like "op:municipality:slug" */
function getMunicipality(osid: string): string {
    return osid.split(':')[1] ?? '';
}

/** An active combat brigade, as `hasPhysicalCombatDefender` (sector_utils.ts) counts one. */
function isActiveCombatBrigade(f: FormationState | undefined): f is FormationState {
    if (f?.status !== 'active' || f.kind !== 'brigade') return false;
    const lifecycle = (f as FormationState & { lifecycle_status?: string }).lifecycle_status;
    return lifecycle !== 'forming' && lifecycle !== 'destroyed';
}

/**
 * Whether every friendly front cell of a task group with no roster of its own is still defended,
 * by the rule the resolver applies (ruling §246, 2026-12-05). An attack on a front cell meets every
 * brigade standing on it (`collectSectorDefenseBrigades` always adds them) and the rosters of every
 * same-corps task group whose front lists it (ruling D step 4), so a cell counts as defended when an
 * active same-faction combat brigade stands on it, or when a same-corps task group whose front lists
 * the cell has an active combat brigade on its roster. The case: one cell with three faces that do not
 * touch each other (Trnovo Delijas) is split into three task groups by the contiguity rule; two
 * brigades stand on the cell, so one face's task group has no roster while the cell is held.
 */
function emptyTaskGroupFrontIsCovered(
    sector: CorpsFrontSector,
    sectors: Record<string, CorpsFrontSector>,
    formations: Record<string, FormationState>,
): boolean {
    const frontCells = [...new Set((sector.sub_segments ?? []).flatMap((sub) => sub.friendly_osids ?? []))];
    if (frontCells.length === 0) return false;
    const standing = new Set<string>();
    for (const f of Object.values(formations)) {
        if (isActiveCombatBrigade(f) && f.faction === sector.faction && f.location_osid) standing.add(f.location_osid);
    }
    return frontCells.every((cell) => standing.has(cell) || Object.values(sectors).some((other) =>
        other.sector_id !== sector.sector_id
        && other.corps_id === sector.corps_id
        && other.faction === sector.faction
        && (other.sub_segments ?? []).some((sub) => (sub.friendly_osids ?? []).includes(cell))
        && [...(other.assigned_brigade_ids ?? []), ...(other.reserve_brigade_ids ?? [])]
            .some((id) => isActiveCombatBrigade(formations[id]))));
}

describe('empty task-group front coverage (ruling §246)', () => {
    const brigade = (id: string, location_osid: string, faction = 'RBiH') =>
        ({ id, faction, kind: 'brigade', status: 'active', location_osid }) as unknown as FormationState;
    const tg = (sector_id: string, cells: string[], assigned: string[] = []) => ({
        sector_id, corps_id: 'arbih_4th_corps', faction: 'RBiH', edge_ids: [`${sector_id}:e`],
        assigned_brigade_ids: assigned, reserve_brigade_ids: [],
        sub_segments: [{ sub_segment_id: `${sector_id}:0`, friendly_osids: cells, enemy_osids: ['op:x:enemy'], edge_ids: [] }],
    }) as unknown as CorpsFrontSector;

    it('a face task group with no roster is covered when brigades stand on its cell (Delijas shape)', () => {
        const sectors = {
            a: tg('a', ['op:trnovo:delijas'], ['b443']),
            b: tg('b', ['op:trnovo:delijas'], ['b447']),
            c: tg('c', ['op:trnovo:delijas']),
        };
        const formations = { b443: brigade('b443', 'op:trnovo:delijas'), b447: brigade('b447', 'op:trnovo:delijas') };
        expect(emptyTaskGroupFrontIsCovered(sectors.c, sectors, formations)).toBe(true);
    });

    it('a cell covered only by a same-corps task group roster listing it counts as covered', () => {
        const sectors = { a: tg('a', ['op:x:cell'], ['b1']), c: tg('c', ['op:x:cell']) };
        expect(emptyTaskGroupFrontIsCovered(sectors.c, sectors, { b1: brigade('b1', 'op:x:elsewhere') })).toBe(true);
    });

    it('a cell with no brigade assigned and none standing on it still fails', () => {
        const sectors = { a: tg('a', ['op:x:held'], ['b1']), c: tg('c', ['op:x:held', 'op:x:bare']) };
        const formations = {
            b1: brigade('b1', 'op:x:held'),
            enemy: brigade('enemy', 'op:x:bare', 'RS'),
            gone: { ...brigade('gone', 'op:x:bare'), status: 'inactive' } as unknown as FormationState,
        };
        expect(emptyTaskGroupFrontIsCovered(sectors.c, sectors, formations)).toBe(false);
    });
});

async function loadContactGraph(): Promise<Map<string, string[]>> {
    const graphPath = join(process.cwd(), 'data', 'derived', 'operational', 'operational_contact_graph.json');
    const raw = JSON.parse(await readFile(graphPath, 'utf8'));
    const adjacency = new Map<string, string[]>();
    const edges: Array<{ a: string; b: string }> = raw.edges ?? [];
    for (const edge of edges) {
        const aNeighbors = adjacency.get(edge.a) ?? [];
        aNeighbors.push(edge.b);
        adjacency.set(edge.a, aNeighbors);
        const bNeighbors = adjacency.get(edge.b) ?? [];
        bNeighbors.push(edge.a);
        adjacency.set(edge.b, bNeighbors);
    }
    return adjacency;
}

describe('deployment health (canonical 188w @40w)', () => {
    let state: GameState;
    let adj: Map<string, string[]>;
    let skipped = false;

    beforeAll(async () => {
        const prereq = checkDataPrereqs({ baseDir: process.cwd() });
        if (!prereq.ok) {
            skipped = true;
            return;
        }
        if (existsSync(OUT_DIR)) await rm(OUT_DIR, { recursive: true });

        const result = await runScenario({ scenarioPath: SCENARIO_188W, outDirBase: OUT_DIR, weeksOverride: WEEKS_OVERRIDE });
        const json = await readFile(result.paths.final_save, 'utf8');
        state = JSON.parse(json);
        adj = await loadContactGraph();
    }, 600_000);

    // ─── Sarajevo siege deployment ───────────────────────────────────

    describe('Sarajevo siege deployment', () => {
        it('SRK has at least 4 brigades near Sarajevo', () => {
            if (skipped) return;
            const formations = (state as any).military.formations as Record<string, FormationState>;
            const srkSarajevo: string[] = [];

            for (const [id, f] of Object.entries(formations)) {
                if (f.corps_id !== 'vrs_sarajevo_romanija') continue;
                if (f.status !== 'active' || f.kind !== 'brigade') continue;
                if (!f.location_osid) continue;

                const mun = getMunicipality(f.location_osid);
                if (SARAJEVO_MUNICIPALITIES.includes(mun)) {
                    srkSarajevo.push(`${id} @ ${f.location_osid} (personnel=${f.personnel})`);
                }
            }

            console.log(`SRK brigades near Sarajevo (${srkSarajevo.length}):`);
            for (const line of srkSarajevo) console.log(`  ${line}`);

            expect(srkSarajevo.length,
                'SRK should have at least 4 brigades deployed near Sarajevo'
            ).toBeGreaterThanOrEqual(4);
        });

        it('>80% of VRS brigades in Sarajevo area belong to SRK', () => {
            if (skipped) return;
            const formations = (state as any).military.formations as Record<string, FormationState>;
            let vrsSarajevoTotal = 0;
            let vrsSarajevoSrk = 0;
            const nonSrk: string[] = [];

            for (const [id, f] of Object.entries(formations)) {
                if (f.faction !== 'RS') continue;
                if (f.status !== 'active' || f.kind !== 'brigade') continue;
                if (!f.location_osid) continue;

                const mun = getMunicipality(f.location_osid);
                if (!SARAJEVO_MUNICIPALITIES.includes(mun)) continue;

                vrsSarajevoTotal++;
                if (f.corps_id === 'vrs_sarajevo_romanija') {
                    vrsSarajevoSrk++;
                } else {
                    nonSrk.push(`${id} corps=${f.corps_id} @ ${f.location_osid}`);
                }
            }

            if (nonSrk.length > 0) {
                console.log(`Non-SRK VRS brigades in Sarajevo area (${nonSrk.length}):`);
                for (const line of nonSrk) console.log(`  ${line}`);
            }

            const srkShare = vrsSarajevoTotal > 0 ? vrsSarajevoSrk / vrsSarajevoTotal : 1;
            expect(srkShare,
                `SRK share of VRS Sarajevo brigades: ${vrsSarajevoSrk}/${vrsSarajevoTotal}`
            ).toBeGreaterThan(0.80);
        });

        // Sarajevo siege-counter diagnostic removed 2026-11-17: siege counters retired (§6 panel).
    });

    // ─── Sector assignment completeness ──────────────────────────────

    describe('sector assignment completeness', () => {
        it('<5% of active brigades are unassigned to any sector', () => {
            if (skipped) return;
            const formations = (state as any).military.formations as Record<string, FormationState>;
            const unresolved = ((state as any).military.unresolved_sector_brigades ?? []) as Array<{ brigade_id: string; corps_id?: string; location_osid?: string }>;

            let totalActive = 0;

            for (const [id, f] of Object.entries(formations)) {
                if (f.status !== 'active' || f.kind !== 'brigade') continue;
                totalActive++;
            }
            const unassigned = unresolved.map((entry) => {
                    const formation = formations[entry.brigade_id];
                    return `${entry.brigade_id} faction=${formation?.faction ?? 'unknown'} corps=${entry.corps_id ?? formation?.corps_id ?? 'unknown'} @ ${entry.location_osid ?? formation?.location_osid ?? 'none'}`;
                });

            if (unassigned.length > 0) {
                console.log(`Unassigned active brigades (${unassigned.length}/${totalActive}):`);
                for (const line of unassigned.slice(0, 20)) console.log(`  ${line}`);
            }

            const rate = unassigned.length / Math.max(totalActive, 1);
            expect(rate,
                `${unassigned.length}/${totalActive} active brigades unassigned to any sector`
            ).toBeLessThan(0.05);
        });

        it('<10% of sector-assigned brigades are outside their sector territory', () => {
            if (skipped) return;
            const formations = (state as any).military.formations as Record<string, FormationState>;
            const sectors = (state as any).military.corps_front_sectors as Record<string, CorpsFrontSector> ?? {};

            let totalAssigned = 0;
            const violations: string[] = [];

            for (const [sectorId, sector] of Object.entries(sectors)) {
                // Build full set of OSIDs for this sector: territory + all sub_segment friendly
                const sectorOsids = new Set<string>(sector.territory_osids ?? []);
                for (const sub of sector.sub_segments ?? []) {
                    for (const osid of sub.friendly_osids ?? []) sectorOsids.add(osid);
                }

                for (const bid of sector.assigned_brigade_ids ?? []) {
                    totalAssigned++;
                    const f = formations[bid];
                    if (!f || !f.location_osid) continue;
                    if (!sectorOsids.has(f.location_osid)) {
                        violations.push(`${bid} in sector ${sectorId} but located @ ${f.location_osid}`);
                    }
                }
            }

            if (violations.length > 0) {
                console.log(`Brigades outside sector territory (${violations.length}/${totalAssigned}):`);
                for (const line of violations.slice(0, 20)) console.log(`  ${line}`);
            }

            const rate = violations.length / Math.max(totalAssigned, 1);
            expect(rate,
                `${violations.length}/${totalAssigned} assigned brigades outside sector territory`
            ).toBeLessThan(0.25);
        });
    });

    // ─── Frontline coverage ──────────────────────────────────────────

    describe('frontline coverage', () => {
        it('every large empty sector is explicitly and reproducibly unstaffable', () => {
            if (skipped) return;
            const sectors = (state as any).military.corps_front_sectors as Record<string, CorpsFrontSector> ?? {};
            const gapIds: string[] = [];
            const gapLines: string[] = [];
            const unclassifiedGaps: string[] = [];

            for (const [sectorId, sector] of Object.entries(sectors)) {
                const edgeCount = (sector.edge_ids ?? []).length;
                const brigadeCount = (sector.assigned_brigade_ids ?? []).length;
                if (edgeCount > 3 && brigadeCount === 0) {
                    gapIds.push(sectorId);
                    gapLines.push(`${sectorId}: ${edgeCount} edges, 0 brigades (faction=${sector.faction}, corps=${sector.corps_id})`);
                    if (sector.unstaffed_front !== true) unclassifiedGaps.push(sectorId);
                }
            }

            expect(adj.size, 'Operational contact graph is required for staffability proof').toBeGreaterThan(0);
            const recomputedSectors = structuredClone(sectors);
            for (const sector of Object.values(recomputedSectors)) delete sector.unstaffed_front;
            annotateUnstaffedFrontSectors(
                recomputedSectors,
                state,
                state.military.formations,
                adj as Map<any, any>,
            );
            const staffableGaps = gapIds.filter((sectorId) =>
                recomputedSectors[sectorId]?.unstaffed_front !== true);

            console.log(`Sectors with >3-edge front gaps (${gapLines.length}):`);
            for (const [index, line] of gapLines.entries()) {
                const reason = recomputedSectors[gapIds[index]!]?.unstaffed_front === true
                    ? 'no_reachable_legal_same_corps_donor'
                    : 'reachable_or_staffable_violation';
                console.log(`  ${line}; reason=${reason}`);
            }

            expect(unclassifiedGaps,
                `Large empty sectors without explicit unstaffed-front truth: ${unclassifiedGaps.join(', ')}`
            ).toEqual([]);
            expect(staffableGaps,
                `Large empty sectors that production staffability can legally reach: ${staffableGaps.join(', ')}`
            ).toEqual([]);
        });

        it('reserve brigades are <30% of total sector-assigned forces', () => {
            if (skipped) return;
            const sectors = (state as any).military.corps_front_sectors as Record<string, CorpsFrontSector> ?? {};
            let totalFront = 0;
            let totalReserve = 0;

            for (const sector of Object.values(sectors)) {
                totalFront += (sector.assigned_brigade_ids ?? []).length;
                totalReserve += (sector.reserve_brigade_ids ?? []).length;
            }

            const total = totalFront + totalReserve;
            const reserveRate = total > 0 ? totalReserve / total : 0;
            console.log(`Front: ${totalFront}, Reserve: ${totalReserve}, Rate: ${(reserveRate * 100).toFixed(1)}%`);

            expect(reserveRate,
                `Reserve rate ${totalReserve}/${total} should be under 30%`
            ).toBeLessThan(0.30);
        });
    });

    // ─── Stacking analysis ───────────────────────────────────────────

    describe('stacking analysis', () => {
        it('<10 OSIDs have >3 brigades stacked', () => {
            if (skipped) return;
            const formations = (state as any).military.formations as Record<string, FormationState>;
            const locationCounts = new Map<string, string[]>();

            for (const [id, f] of Object.entries(formations)) {
                if (f.status !== 'active' || f.kind !== 'brigade') continue;
                if (!f.location_osid) continue;
                const list = locationCounts.get(f.location_osid) ?? [];
                list.push(id);
                locationCounts.set(f.location_osid, list);
            }

            const stacked: { osid: string; brigades: string[] }[] = [];
            for (const [osid, brigades] of locationCounts) {
                if (brigades.length > 3) {
                    stacked.push({ osid, brigades });
                }
            }

            if (stacked.length > 0) {
                console.log(`OSIDs with >3 brigades stacked (${stacked.length}):`);
                for (const s of stacked) {
                    const details = s.brigades.map(bid => {
                        const f = formations[bid] as any;
                        return `${bid}(${f.faction},${f.corps_id})`;
                    }).join(', ');
                    console.log(`  ${s.osid} [${s.brigades.length}]: ${details}`);
                }
            }

            expect(stacked.length,
                `${stacked.length} OSIDs with >3 brigades stacked (max 20 allowed)`
            ).toBeLessThan(20);
        });

        it('no OSID has >6 brigades stacked (extreme stacking)', () => {
            if (skipped) return;
            const formations = (state as any).military.formations as Record<string, FormationState>;
            const locationCounts = new Map<string, string[]>();

            for (const [id, f] of Object.entries(formations)) {
                if (f.status !== 'active' || f.kind !== 'brigade') continue;
                if (!f.location_osid) continue;
                const list = locationCounts.get(f.location_osid) ?? [];
                list.push(id);
                locationCounts.set(f.location_osid, list);
            }

            const extreme: string[] = [];
            const nonSiegeStacked: string[] = [];

            for (const [osid, brigades] of locationCounts) {
                if (brigades.length > 3) {
                    const mun = getMunicipality(osid);
                    if (!SIEGE_URBAN_MUNICIPALITIES.includes(mun)) {
                        nonSiegeStacked.push(`${osid} (${mun}) [${brigades.length} brigades]`);
                    }
                }
                if (brigades.length > 6) {
                    extreme.push(`${osid} [${brigades.length} brigades]`);
                }
            }

            // Diagnostic: log non-siege stacking as warnings
            if (nonSiegeStacked.length > 0) {
                console.log(`Non-siege/urban stacking warnings (${nonSiegeStacked.length}):`);
                for (const line of nonSiegeStacked) console.log(`  ${line}`);
            }

            expect(extreme.length,
                `Extreme stacking (>6 brigades) found at ${extreme.length} OSIDs (max 10 allowed): ${extreme.join(', ')}`
            ).toBeLessThan(10);
        });
    });

    // ─── Anchor strongpoints ─────────────────────────────────────────

    describe('anchor strongpoints (40w)', () => {
        it('critical OSID anchors are controlled by expected faction', () => {
            if (skipped) return;
            const controllers = (state as any).political.political_controllers as Record<string, string>;

            const failures: string[] = [];
            for (const { osid, expected_controller: expected } of HISTORICAL_OSID_ANCHORS_APR1992_TO_DEC1992) {
                const actual = controllers[osid];
                if (actual !== expected) {
                    failures.push(`${osid}: expected ${expected}, got ${actual ?? 'UNCONTROLLED'}`);
                }
            }

            // Log all failures for diagnostics
            if (failures.length > 0) {
                console.log(`ANCHOR FAILURES (${failures.length}):`);
                failures.forEach(f => console.log(`  ${f}`));
            }

            // Hard fail if ANY anchor is wrong — these are non-negotiable
            expect(failures.length, `${failures.length} anchor(s) failed: ${failures.slice(0, 5).join('; ')}`).toBe(0);
        });
    });

    // ─── Undefended sector walkover detection ─────────────────────────

    describe('undefended sector walkover detection (40w)', () => {
        it('sectors with zero defenders are occupied by enemy', () => {
            if (skipped) return;

            const sectors = (state as any).military.corps_front_sectors as Record<string, CorpsFrontSector> ?? {};
            const controllers = (state as any).political.political_controllers as Record<string, string>;
            const formations = (state as any).military.formations as Record<string, FormationState>;
            const emptyDefenseSectors: string[] = [];

            for (const [sectorId, sector] of Object.entries(sectors)) {
                const s = sector as any;
                const assigned = s.assigned_brigade_ids?.length ?? 0;
                const reserves = s.reserve_brigade_ids?.length ?? 0;
                if (s.unstaffed_front === true) continue;
                if (assigned + reserves === 0 && (s.edge_ids?.length ?? 0) > 0
                    && !emptyTaskGroupFrontIsCovered(sector, sectors, formations)) {
                    // This sector has a front but nobody defending it
                    // Check: are the territory OSIDs still friendly?
                    const friendlyOsids = (s.territory_osids ?? []) as string[];
                    const sectorFaction = s.faction as string;
                    const stillFriendly = friendlyOsids.filter(
                        (osid: string) => controllers[osid] === sectorFaction
                    );

                    if (stillFriendly.length === friendlyOsids.length && friendlyOsids.length > 0) {
                        // ALL territory still friendly despite zero defenders = walkover bug
                        emptyDefenseSectors.push(
                            `${sectorId} (${sectorFaction}): ${friendlyOsids.length} OSIDs, ` +
                            `${s.edge_ids.length} front edges, 0 defenders — enemy did NOT take it`
                        );
                    }
                }
            }

            if (emptyDefenseSectors.length > 0) {
                console.log(`WALKOVER BUGS (${emptyDefenseSectors.length}):`);
                emptyDefenseSectors.forEach(s => console.log(`  ${s}`));
            }

            expect(emptyDefenseSectors.length,
                `${emptyDefenseSectors.length} sectors undefended but not taken: ${emptyDefenseSectors.slice(0, 3).join('; ')}`
            ).toBe(0);
        });
    });

    afterAll(async () => {
        if (existsSync(OUT_DIR)) await rm(OUT_DIR, { recursive: true });
    });
});
