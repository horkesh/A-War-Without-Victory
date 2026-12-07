/**
 * COVERAGE-DONOR-SOLE-DEFENDER-GUARD (calib2 oct1995 part 8, ruling §325): the coverage donor
 * filters of ensureMinimumSectorCoverage refuse the last same-faction brigade on an own front cell
 * that is NOT a contact cell (D3 already covers contact cells). Measured defect: the sole defender
 * of golubici_2 relocated once its 8-turn contact window lapsed.
 *
 * Each ensureMinimumSectorCoverage case runs the flag off (a donor moves: the defect) and on.
 */
import { describe, expect, it } from 'vitest';
import { ensureMinimumSectorCoverage } from '../src/sim/combat/brigade_assignment.js';
import { COVERAGE_DONOR_SOLE_DEFENDER_GUARD } from '../src/sim/combat/bot_constants.js';
import {
    buildWarFrontCellsByFaction,
    isCoverageDonorSoleFrontDefender,
} from '../src/sim/combat/coverage_donor_sole_defender_guard.js';
import type { CorpsFrontSector, CorpsFrontSubSegment, FormationId, FormationState } from '../src/state/game_state.js';
import type { Osid } from '../src/sim/combat/osid_adjacency.js';
import type { SectorTopologyNarrowReadState } from '../src/sim/combat/sector_topology_narrow_reads.js';
import { makeAdjacency } from './_helpers/adjacency.js';

const TURN = 10;
const DONOR_FRONT = ['op:donor:f1', 'op:donor:f2', 'op:donor:f3', 'op:donor:f4'];
const RECIPIENT_FRONT = Array.from({ length: 17 }, (_, index) => `op:recipient:f${index + 1}`);

function brigade(id: string, location: string, personnel = 1000, overrides: Partial<FormationState> = {}): FormationState {
    return {
        id,
        name: id,
        faction: 'RS',
        kind: 'brigade',
        status: 'active',
        created_turn: 0,
        assignment: null,
        corps_id: 'corps_a',
        location_osid: location,
        home_osid: location,
        personnel,
        cohesion: 65,
        morale: 70,
        posture: 'defend',
        entrenchment_turns: 0,
        disrupted_turns: 0,
        ...overrides,
    } as FormationState;
}

function coverageSector(id: string, front: string[], assigned: string[], threat: number): CorpsFrontSector {
    const subSegment: CorpsFrontSubSegment = {
        sub_segment_id: `subseg:${id}`,
        edge_ids: front.map((osid, index) => `${id}:edge:${index}:${osid}`),
        friendly_osids: front,
        enemy_osids: front.map((_, index) => `${id}:enemy:${index}`),
        length_edges: front.length,
        primary_brigade_ids: [],
    };
    return {
        sector_id: id,
        corps_id: 'corps_a',
        faction: 'RS',
        opposing_factions: ['RBiH'],
        edge_ids: [...subSegment.edge_ids],
        sub_segments: [subSegment],
        length_edges: subSegment.length_edges,
        territory_osids: [...front],
        assigned_brigade_ids: [...assigned],
        reserve_brigade_ids: [],
        density: assigned.length / Math.max(1, subSegment.length_edges),
        threat_ratio: threat,
        defensive_power: 0,
        sector_stance: 'defend',
        stance_source: 'bot',
    } as CorpsFrontSector;
}

/** Each donor cell faces an RBiH cell across a war front edge; no defender engagement anywhere (no D3 contact). */
function warFrontEdges() {
    return DONOR_FRONT.map((osid, index) => ({
        edge_id: `wf:${index}`,
        a: osid,
        b: `op:enemy:e${index + 1}`,
        side_a: 'RS',
        side_b: 'RBiH',
    }));
}

function runCoverage(donorBrigades: Record<string, string>, guard: boolean) {
    const recipient = coverageSector('sector:corps_a:recipient', RECIPIENT_FRONT, ['brig_recipient'], 4800);
    const donor = coverageSector('sector:corps_a:donor', DONOR_FRONT, Object.keys(donorBrigades).sort(), 40);
    const formations: Record<FormationId, FormationState> = {
        brig_recipient: brigade('brig_recipient', 'op:recipient:f1', 1200),
    };
    for (const [id, location] of Object.entries(donorBrigades)) formations[id] = brigade(id, location, 1100);
    const adjacency = makeAdjacency<Osid>([
        ['op:donor:f1', 'op:recipient:f2'],
        ['op:donor:f2', 'op:recipient:f3'],
        ['op:donor:f1', 'op:donor:f2'],
        ['op:donor:f2', 'op:donor:f3'],
        ['op:donor:f3', 'op:donor:f4'],
    ] as Array<[Osid, Osid]>);
    const friendlyOsids = new Set<string>([...recipient.territory_osids, ...donor.territory_osids]);
    const componentOf = new Map<string, number>([...friendlyOsids].map((osid) => [osid, 0] as const));
    const readState = {
        meta: { turn: TURN },
        political: { political_controllers: Object.fromEntries([...friendlyOsids].map((osid) => [osid, 'RS'])) },
        military: { formations, war_front_edges_osid: warFrontEdges() },
        factions: [{ id: 'RS' }],
    } as unknown as SectorTopologyNarrowReadState;

    ensureMinimumSectorCoverage(
        [recipient, donor], formations, adjacency, friendlyOsids, componentOf, readState,
        undefined, undefined, undefined, guard,
    );
    const moved = Object.keys(donorBrigades).sort()
        .filter((id) => formations[id]!.location_osid !== donorBrigades[id]);
    return { formations, moved };
}

describe('COVERAGE_DONOR_SOLE_DEFENDER_GUARD', () => {
    it('is off by default (§205.4: ruled before it goes on)', () => {
        expect(COVERAGE_DONOR_SOLE_DEFENDER_GUARD).toBe(false);
    });

    it('refuses a sole defender of an enemy-adjacent non-contact cell as a coverage donor', () => {
        const donors = { brig_front_a: 'op:donor:f1', brig_front_b: 'op:donor:f2', brig_front_c: 'op:donor:f3' };
        // Off: the coverage pass strips a sole defender off its front cell (the measured defect).
        const off = runCoverage(donors, false);
        expect(off.moved.length).toBeGreaterThan(0);
        for (const id of off.moved) expect(off.formations[id]!.location_osid).toMatch(/^op:recipient:/);
        // On: every donor is the last brigade on its front cell, so none moves.
        const on = runCoverage(donors, true);
        expect(on.moved).toEqual([]);
    });

    it('still lets one of two brigades on the same front cell go, and keeps the other', () => {
        const donors = {
            brig_front_a: 'op:donor:f1',
            brig_front_d: 'op:donor:f1',
            brig_front_b: 'op:donor:f2',
            brig_front_c: 'op:donor:f3',
        };
        const on = runCoverage(donors, true);
        expect(on.moved).toHaveLength(1);
        expect(['brig_front_a', 'brig_front_d']).toContain(on.moved[0]);
        expect(on.formations[on.moved[0]!]!.location_osid).toMatch(/^op:recipient:/);
        const left = ['brig_front_a', 'brig_front_d'].filter((id) => id !== on.moved[0]);
        expect(on.formations[left[0]!]!.location_osid).toBe('op:donor:f1');
    });
});

describe('isCoverageDonorSoleFrontDefender', () => {
    const front = buildWarFrontCellsByFaction([
        { edge_id: 'e', a: 'own', b: 'foe', side_a: 'RS', side_b: 'RBiH' },
    ]);

    it('reads each side of a war front edge as that side\'s front cell', () => {
        expect([...(front.get('RS') ?? [])]).toEqual(['own']);
        expect([...(front.get('RBiH') ?? [])]).toEqual(['foe']);
    });

    it('is true for the only brigade on an own front cell, false on a rear cell', () => {
        expect(isCoverageDonorSoleFrontDefender('a', { a: brigade('a', 'own') }, front, {}, {})).toBe(true);
        expect(isCoverageDonorSoleFrontDefender('a', { a: brigade('a', 'rear') }, front, {}, {})).toBe(false);
    });

    it('counts only same-faction active line formations that stay', () => {
        const pair = { a: brigade('a', 'own'), b: brigade('b', 'own') };
        expect(isCoverageDonorSoleFrontDefender('a', pair, front, {}, {})).toBe(false);
        // The other brigade is leaving (movement order) or in transit: it does not stay.
        expect(isCoverageDonorSoleFrontDefender('a', pair, front, {}, { b: { destination_sids: ['x'] } })).toBe(true);
        expect(isCoverageDonorSoleFrontDefender('a', pair, front, { b: { status: 'in_transit' } }, {})).toBe(true);
        // Another faction's or an inactive formation on the cell does not count.
        const mixed = {
            a: brigade('a', 'own'),
            h: brigade('h', 'own', 1000, { faction: 'HRHB' }),
            z: brigade('z', 'own', 1000, { status: 'inactive' }),
        };
        expect(isCoverageDonorSoleFrontDefender('a', mixed, front, {}, {})).toBe(true);
    });

    it('never calls a brigade in transit a sole defender', () => {
        expect(isCoverageDonorSoleFrontDefender('a', { a: brigade('a', 'own') }, front, { a: { status: 'in_transit' } }, {})).toBe(false);
    });
});
