import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

import { ENCLAVE_DEFINITIONS } from '../src/sim/combat/enclave_resilience.js';

const require = createRequire(import.meta.url);

type DonorCandidate = {
    brigade_id: string;
    donor_sector_id: string;
    donor_role: string;
    distance: number;
};

type AdjacentIssues = {
    missed_defender: Array<{ osid: string; enemy_osid: string; enemy_brigades: string[]; donor_candidates: DonorCandidate[] }>;
    unavoidable_exposure: Array<{ osid: string; enemy_osid: string; enemy_brigades: string[]; donor_candidates: DonorCandidate[] }>;
    unowned_front: Array<{ osid: string; enemy_osid: string; enemy_brigades: string[] }>;
    relief_pending: Array<{ osid: string; enemy_osid: string; relieving_brigade_ids: string[]; order_ages: number[] }>;
};

type ReliefNotCredited = Array<{ brigade_id: string; reason: string }>;

type EmptyContestedIssues = {
    missed_reinforcement: Array<{ sector: string; length_edges: number; donor_candidates: DonorCandidate[] }>;
    unavoidable_empty: Array<{ sector: string; length_edges: number; donor_candidates: DonorCandidate[] }>;
    relief_in_transit: Array<{ sector: string; length_edges: number; relieving_brigade_ids: string[] }>;
    vacated_this_turn: Array<{ sector: string; length_edges: number; donor_candidates: DonorCandidate[]; vacated_by: Array<{ brigade_id: string; reason: string; from_osid: string }> }>;
};

type SectorFloorIssues = {
    missed_reinforcement: Array<{ sector: string; assigned: number; needed: number; donor_candidates: DonorCandidate[] }>;
    unavoidable_shortfall: Array<{ sector: string; assigned: number; needed: number; donor_candidates: DonorCandidate[] }>;
};

type UndefendedSubsegmentIssues = {
    missed_reinforcement: Array<{ sector: string; sub_segment_id: string; length_edges: number; donor_candidates: DonorCandidate[]; relief_not_credited?: ReliefNotCredited }>;
    unavoidable_gap: Array<{ sector: string; sub_segment_id: string; length_edges: number; donor_candidates: DonorCandidate[] }>;
    stale_gap: Array<{ sector: string; sub_segment_id: string; length_edges: number }>;
    fresh_gap: Array<{ sector: string; sub_segment_id: string; length_edges: number }>;
    relief_pending: Array<{ sector: string; sub_segment_id: string; length_edges: number; relieving_brigade_ids: string[]; order_ages: number[] }>;
};

const {
    collectAssignmentCompletenessIssues,
    inspectAssignmentCompletenessEvidence,
    collectAdjacentUncontestedTerritoryIssues,
    collectEmptyContestedSectorIssues,
    loadVacateEvidence,
    collectSectorFloorShortfallIssues,
    collectSectorGeometryIssues,
    collectWarFrontSectorCoverageIssues,
    collectUndefendedFrontSubsegmentIssues,
    collectPhysicalSectorOwnershipIssues,
    collectSectorRoleBucketSyncIssues,
    VALIDATOR_ENCLAVE_DEFINITIONS,
    validateState,
} = require('../tools/validate_run_consistency.cjs') as {
    collectAssignmentCompletenessIssues: (state: any) => Array<{ id: string; corps: string; faction: string }>;
    inspectAssignmentCompletenessEvidence: (state: any) => {
        evidence_available: boolean;
        issues: Array<{ id: string; corps: string; faction: string }>;
    };
    collectAdjacentUncontestedTerritoryIssues: (state: any, evidence?: any) => AdjacentIssues;
    collectEmptyContestedSectorIssues: (state: any, evidence?: any) => EmptyContestedIssues;
    loadVacateEvidence: (runDir: string, turn: number) => any;
    collectSectorFloorShortfallIssues: (state: any) => SectorFloorIssues;
    collectSectorGeometryIssues: (state: any) => Array<{ sector: string; pieces: number; osids: string[] }>;
    collectWarFrontSectorCoverageIssues: (state: any) => { missing: string[]; extra: string[] };
    collectUndefendedFrontSubsegmentIssues: (state: any, evidence?: any) => UndefendedSubsegmentIssues;
    collectPhysicalSectorOwnershipIssues: (state: any) => Array<{ id: string; sector: string; role: string; location: string | null }>;
    collectSectorRoleBucketSyncIssues: (state: any) => Array<{ id: string; sector: string; bucket: string; expected_role: string; assignment_role: string | null; physical_role: string | null; location: string | null }>;
    VALIDATOR_ENCLAVE_DEFINITIONS: Array<{
        id: string;
        faction: string;
        osid_list?: string[];
        osid_prefixes?: string[];
    }>;
    validateState: (state: any, runLabel: string, evidence?: any) => { failures: number; lines: string[] };
};

function makeBrigade(id: string, overrides: Record<string, unknown> = {}) {
    return {
        id,
        kind: 'brigade',
        status: 'active',
        faction: 'RS',
        corps_id: 'vrs_drina',
        personnel: 1200,
        assignment: null,
        ...overrides,
    };
}

describe('validate_run_consistency assignment completeness', () => {
    it('reports assignment completeness as not established when the serialized save omits canonical evidence', () => {
        const state = {
            meta: { turn: 10 },
            military: {
                formations: {},
                corps_front_sectors: {},
                sector_intel: {},
            },
        };

        expect(inspectAssignmentCompletenessEvidence(state)).toEqual({
            evidence_available: false,
            issues: [],
        });

        const result = validateState(state, 'synthetic-missing-assignment-evidence');
        expect(result.lines).toContain('  ? NOT ESTABLISHED: military.unresolved_sector_brigades is absent from this artifact');
        expect(result.lines).not.toContain('  OK  0 unresolved');
    });

    it('uses canonical final unresolved-sector truth instead of treating every unassigned brigade as a failure', () => {
        const state = {
            meta: { turn: 10 },
            military: {
                formations: {
                    hrhb_travnik_brigade: makeBrigade('hrhb_travnik_brigade', {
                        faction: 'HRHB',
                        corps_id: 'hvo_central_bosnia',
                        location_osid: 'op:novi_travnik:rat_2',
                        home_osid: 'op:novi_travnik:rat_2',
                    }),
                    brig_truthful_unresolved: makeBrigade('brig_truthful_unresolved', {
                        location_osid: 'op:rogatica:rogatica_2',
                    }),
                },
                corps_front_sectors: {
                    'sector:hvo_central_bosnia:0': {
                        sector_id: 'sector:hvo_central_bosnia:0',
                        corps_id: 'hvo_central_bosnia',
                        assigned_brigade_ids: [],
                        reserve_brigade_ids: [],
                    },
                    'sector:vrs_drina:0': {
                        sector_id: 'sector:vrs_drina:0',
                        corps_id: 'vrs_drina',
                        assigned_brigade_ids: [],
                        reserve_brigade_ids: [],
                    },
                },
                unresolved_sector_brigades: ['brig_truthful_unresolved'],
                sector_intel: {
                    'sector:vrs_drina:0': [{ offensive_signs: true }],
                },
            },
        };

        expect(collectAssignmentCompletenessIssues(state)).toEqual([
            {
                id: 'brig_truthful_unresolved',
                corps: 'vrs_drina',
                faction: 'RS',
            },
        ]);

        const result = validateState(state, 'synthetic');
        expect(result.failures).toBeGreaterThanOrEqual(1);
        expect(result.lines.some((line) => line.includes('brig_truthful_unresolved'))).toBe(true);
        expect(result.lines.some((line) => line.includes('hrhb_travnik_brigade'))).toBe(false);
    });

    it('fails when a sector packet keeps a brigade it does not physically own', () => {
        const state = {
            meta: { turn: 10 },
            __contact_graph_edges: [
                { a: 'op:test:front', b: 'op:test:territory' },
                { a: 'op:test:front', b: 'op:test:enemy' },
            ],
            political: {
                political_controllers: {
                    'op:test:front': 'RS',
                    'op:test:territory': 'RS',
                    'op:test:other_sector': 'RS',
                    'op:test:enemy': 'RBiH',
                },
            },
            military: {
                formations: {
                    brig_false_owner: makeBrigade('brig_false_owner', {
                        location_osid: 'op:test:other_sector',
                        assignment: null,
                    }),
                },
                corps_front_sectors: {
                    'sector:vrs_drina:0': {
                        sector_id: 'sector:vrs_drina:0',
                        corps_id: 'vrs_drina',
                        edge_ids: ['op:test:front__op:test:enemy'],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:vrs_drina:0:0',
                            edge_ids: ['op:test:front__op:test:enemy'],
                            friendly_osids: ['op:test:front'],
                            enemy_osids: ['op:test:enemy'],
                            length_edges: 1,
                            primary_brigade_ids: [],
                        }],
                        territory_osids: ['op:test:front', 'op:test:territory'],
                        assigned_brigade_ids: [],
                        reserve_brigade_ids: ['brig_false_owner'],
                        rear_brigade_ids: [],
                    },
                },
                unresolved_sector_brigades: [],
            },
        };

        expect(collectPhysicalSectorOwnershipIssues(state)).toEqual([
            {
                id: 'brig_false_owner',
                sector: 'sector:vrs_drina:0',
                role: 'reserve',
                location: 'op:test:other_sector',
            },
        ]);

        const result = validateState(state, 'synthetic');
        expect(result.failures).toBeGreaterThanOrEqual(1);
        expect(result.lines.some((line) => line.includes('brig_false_owner'))).toBe(true);
        expect(result.lines.some((line) => line.includes('physically own'))).toBe(true);
    });

    it('fails when a sector front bucket serializes a physical reserve as a line holder', () => {
        const state = {
            meta: { turn: 10 },
            __contact_graph_edges: [
                { a: 'op:test:front', b: 'op:test:reserve' },
                { a: 'op:test:front', b: 'op:test:enemy' },
            ],
            political: {
                political_controllers: {
                    'op:test:front': 'RS',
                    'op:test:reserve': 'RS',
                    'op:test:enemy': 'RBiH',
                },
            },
            military: {
                formations: {
                    brig_reserve_as_front: makeBrigade('brig_reserve_as_front', {
                        location_osid: 'op:test:reserve',
                        assignment: { kind: 'sector', sector_id: 'sector:vrs_drina:0', role: 'reserve' },
                    }),
                },
                corps_front_sectors: {
                    'sector:vrs_drina:0': {
                        sector_id: 'sector:vrs_drina:0',
                        corps_id: 'vrs_drina',
                        faction: 'RS',
                        edge_ids: ['op:test:front__op:test:enemy'],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:vrs_drina:0:0',
                            edge_ids: ['op:test:front__op:test:enemy'],
                            friendly_osids: ['op:test:front'],
                            enemy_osids: ['op:test:enemy'],
                            length_edges: 1,
                            primary_brigade_ids: [],
                        }],
                        territory_osids: ['op:test:front', 'op:test:reserve'],
                        assigned_brigade_ids: ['brig_reserve_as_front'],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: [],
                    },
                },
                unresolved_sector_brigades: [],
            },
        };

        expect(collectSectorRoleBucketSyncIssues(state)).toEqual([
            {
                id: 'brig_reserve_as_front',
                sector: 'sector:vrs_drina:0',
                bucket: 'assigned_brigade_ids',
                expected_role: 'front',
                assignment_role: 'reserve',
                physical_role: 'reserve',
                location: 'op:test:reserve',
            },
        ]);

        const result = validateState(state, 'synthetic');
        expect(result.failures).toBeGreaterThanOrEqual(1);
        expect(result.lines.some((line) => line.includes('Sector Role Buckets'))).toBe(true);
        expect(result.lines.some((line) => line.includes('brig_reserve_as_front'))).toBe(true);
    });

    it('allows rear bucket overflow brigades to sit in the one-hop reserve band when formation role is rear', () => {
        const state = {
            meta: { turn: 10 },
            __contact_graph_edges: [
                { a: 'op:test:front', b: 'op:test:reserve' },
                { a: 'op:test:front', b: 'op:test:enemy' },
            ],
            political: {
                political_controllers: {
                    'op:test:front': 'RS',
                    'op:test:reserve': 'RS',
                    'op:test:enemy': 'RBiH',
                },
            },
            military: {
                formations: {
                    brig_rear_overflow: makeBrigade('brig_rear_overflow', {
                        assignment: { kind: 'sector', sector_id: 'sector:vrs_drina:0', role: 'rear' },
                        location_osid: 'op:test:reserve',
                    }),
                },
                war_front_edges_osid: [
                    { edge_id: 'op:test:front__op:test:enemy', a: 'op:test:front', b: 'op:test:enemy', side_a: 'RS', side_b: 'RBiH' },
                ],
                corps_front_sectors: {
                    'sector:vrs_drina:0': {
                        sector_id: 'sector:vrs_drina:0',
                        corps_id: 'vrs_drina',
                        faction: 'RS',
                        edge_ids: ['op:test:front__op:test:enemy'],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:vrs_drina:0:0',
                            edge_ids: ['op:test:front__op:test:enemy'],
                            friendly_osids: ['op:test:front'],
                            enemy_osids: ['op:test:enemy'],
                            length_edges: 1,
                            primary_brigade_ids: [],
                        }],
                        territory_osids: ['op:test:front', 'op:test:reserve'],
                        assigned_brigade_ids: [],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: ['brig_rear_overflow'],
                    },
                },
                unresolved_sector_brigades: [],
            },
        };

        expect(collectSectorRoleBucketSyncIssues(state)).toEqual([]);
    });

    it('fails when a serialized sector spans disconnected frontline/territory pieces', () => {
        const state = {
            meta: { turn: 10 },
            __contact_graph_edges: [
                { a: 'op:test:a', b: 'op:test:b' },
                { a: 'op:test:c', b: 'op:test:d' },
                { a: 'op:test:a', b: 'op:test:enemy_1' },
                { a: 'op:test:c', b: 'op:test:enemy_2' },
            ],
            military: {
                war_front_edges_osid: [
                    { edge_id: 'op:test:a__op:test:enemy_1', a: 'op:test:a', b: 'op:test:enemy_1', side_a: 'RS', side_b: 'RBiH' },
                    { edge_id: 'op:test:c__op:test:enemy_2', a: 'op:test:c', b: 'op:test:enemy_2', side_a: 'RS', side_b: 'RBiH' },
                ],
                corps_front_sectors: {
                    'sector:vrs_drina:0': {
                        sector_id: 'sector:vrs_drina:0',
                        corps_id: 'vrs_drina',
                        faction: 'RS',
                        edge_ids: ['op:test:a__op:test:enemy_1', 'op:test:c__op:test:enemy_2'],
                        sub_segments: [
                            {
                                sub_segment_id: 'subseg:sector:vrs_drina:0:0',
                                edge_ids: ['op:test:a__op:test:enemy_1'],
                                friendly_osids: ['op:test:a'],
                                enemy_osids: ['op:test:enemy_1'],
                                length_edges: 1,
                                primary_brigade_ids: [],
                            },
                            {
                                sub_segment_id: 'subseg:sector:vrs_drina:0:1',
                                edge_ids: ['op:test:c__op:test:enemy_2'],
                                friendly_osids: ['op:test:c'],
                                enemy_osids: ['op:test:enemy_2'],
                                length_edges: 1,
                                primary_brigade_ids: [],
                            },
                        ],
                        territory_osids: ['op:test:a', 'op:test:b', 'op:test:c', 'op:test:d'],
                        assigned_brigade_ids: [],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: [],
                    },
                },
                unresolved_sector_brigades: [],
            },
        };

        expect(collectSectorGeometryIssues(state)).toEqual([
            {
                sector: 'sector:vrs_drina:0',
                pieces: 2,
                osids: ['op:test:a', 'op:test:b', 'op:test:c', 'op:test:d'],
            },
        ]);

        const result = validateState(state, 'synthetic');
        expect(result.failures).toBeGreaterThanOrEqual(1);
        expect(result.lines.some((line) => line.includes('sector:vrs_drina:0'))).toBe(true);
        expect(result.lines.some((line) => line.includes('disconnected frontline/territory pieces'))).toBe(true);
    });

    it('fails when a below-floor sector had a legal same-corps donor available', () => {
        const state = {
            meta: { turn: 40 },
            __contact_graph_edges: [
                { a: 'op:test:donor_front', b: 'op:test:donor_rear' },
                { a: 'op:test:donor_rear', b: 'op:test:recipient_rear' },
                { a: 'op:test:recipient_rear', b: 'op:test:recipient_front_a' },
                { a: 'op:test:recipient_front_b', b: 'op:test:recipient_rear' },
                { a: 'op:test:donor_front', b: 'op:test:enemy_donor' },
                { a: 'op:test:recipient_front_a', b: 'op:test:enemy_recipient_a' },
                { a: 'op:test:recipient_front_b', b: 'op:test:enemy_recipient_b' },
            ],
            political: {
                political_controllers: {
                    'op:test:donor_front': 'RS',
                    'op:test:donor_rear': 'RS',
                    'op:test:recipient_rear': 'RS',
                    'op:test:recipient_front_a': 'RS',
                    'op:test:recipient_front_b': 'RS',
                    'op:test:enemy_donor': 'RBiH',
                    'op:test:enemy_recipient_a': 'RBiH',
                    'op:test:enemy_recipient_b': 'RBiH',
                },
            },
            military: {
                formations: {
                    donor_a: makeBrigade('donor_a', {
                        location_osid: 'op:test:donor_front',
                        assignment: { kind: 'sector', sector_id: 'sector:vrs_drina:0', role: 'front' },
                    }),
                    donor_b: makeBrigade('donor_b', {
                        location_osid: 'op:test:donor_front',
                        assignment: { kind: 'sector', sector_id: 'sector:vrs_drina:0', role: 'front' },
                    }),
                    recipient_only: makeBrigade('recipient_only', {
                        location_osid: 'op:test:recipient_front_a',
                        assignment: { kind: 'sector', sector_id: 'sector:vrs_drina:1', role: 'front' },
                    }),
                },
                corps_command: {},
                unresolved_sector_brigades: [],
                war_front_edges_osid: [
                    { edge_id: 'op:test:donor_front__op:test:enemy_donor', a: 'op:test:donor_front', b: 'op:test:enemy_donor', side_a: 'RS', side_b: 'RBiH' },
                    { edge_id: 'op:test:recipient_front_a__op:test:enemy_recipient_a', a: 'op:test:recipient_front_a', b: 'op:test:enemy_recipient_a', side_a: 'RS', side_b: 'RBiH' },
                    { edge_id: 'op:test:recipient_front_b__op:test:enemy_recipient_b', a: 'op:test:recipient_front_b', b: 'op:test:enemy_recipient_b', side_a: 'RS', side_b: 'RBiH' },
                ],
                corps_front_sectors: {
                    'sector:vrs_drina:0': {
                        sector_id: 'sector:vrs_drina:0',
                        corps_id: 'vrs_drina',
                        faction: 'RS',
                        length_edges: 4,
                        threat_ratio: 10,
                        edge_ids: ['op:test:donor_front__op:test:enemy_donor'],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:vrs_drina:0:0',
                            edge_ids: ['op:test:donor_front__op:test:enemy_donor'],
                            friendly_osids: ['op:test:donor_front'],
                            enemy_osids: ['op:test:enemy_donor'],
                            length_edges: 4,
                            primary_brigade_ids: ['donor_a', 'donor_b'],
                        }],
                        territory_osids: ['op:test:donor_front', 'op:test:donor_rear', 'op:test:recipient_rear', 'op:test:recipient_front_a', 'op:test:recipient_front_b'],
                        assigned_brigade_ids: ['donor_a', 'donor_b'],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: [],
                    },
                    'sector:vrs_drina:1': {
                        sector_id: 'sector:vrs_drina:1',
                        corps_id: 'vrs_drina',
                        faction: 'RS',
                        length_edges: 16,
                        threat_ratio: 300,
                        edge_ids: [
                            'op:test:recipient_front_a__op:test:enemy_recipient_a',
                            'op:test:recipient_front_b__op:test:enemy_recipient_b',
                        ],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:vrs_drina:1:0',
                            edge_ids: [
                                'op:test:recipient_front_a__op:test:enemy_recipient_a',
                                'op:test:recipient_front_b__op:test:enemy_recipient_b',
                            ],
                            friendly_osids: ['op:test:recipient_front_a', 'op:test:recipient_front_b'],
                            enemy_osids: ['op:test:enemy_recipient_a', 'op:test:enemy_recipient_b'],
                            length_edges: 16,
                            primary_brigade_ids: ['recipient_only'],
                        }],
                        territory_osids: ['op:test:recipient_front_a', 'op:test:recipient_front_b', 'op:test:recipient_rear'],
                        assigned_brigade_ids: ['recipient_only'],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: [],
                    },
                },
                sector_intel: {
                    'sector:vrs_drina:1': [{ offensive_signs: true }],
                },
            },
        };

        expect(collectSectorFloorShortfallIssues(state)).toEqual({
            missed_reinforcement: [
                expect.objectContaining({
                    sector: 'sector:vrs_drina:1',
                    assigned: 1,
                    needed: 2,
                    donor_candidates: [
                        expect.objectContaining({
                            brigade_id: 'donor_a',
                            donor_sector_id: 'sector:vrs_drina:0',
                            donor_role: 'front',
                            distance: 3,
                        }),
                        expect.objectContaining({
                            brigade_id: 'donor_b',
                            donor_sector_id: 'sector:vrs_drina:0',
                            donor_role: 'front',
                            distance: 3,
                        }),
                    ],
                }),
            ],
            unavoidable_shortfall: [],
        });

        const result = validateState(state, 'synthetic');
        expect(result.failures).toBeGreaterThanOrEqual(1);
        expect(result.lines.some((line) => line.includes('below floor 1/2'))).toBe(true);
        expect(result.lines.some((line) => line.includes('legal donor'))).toBe(true);
    });

    it('treats an own-sector reachable rear brigade as a missed floor-completion donor', () => {
        const state = {
            meta: { turn: 40 },
            __contact_graph_edges: [
                { a: 'op:test:recipient_front_a', b: 'op:test:recipient_rear' },
                { a: 'op:test:recipient_front_b', b: 'op:test:recipient_rear' },
                { a: 'op:test:recipient_front_a', b: 'op:test:enemy_a' },
                { a: 'op:test:recipient_front_b', b: 'op:test:enemy_b' },
            ],
            political: {
                political_controllers: {
                    'op:test:recipient_front_a': 'RS',
                    'op:test:recipient_front_b': 'RS',
                    'op:test:recipient_rear': 'RS',
                    'op:test:enemy_a': 'RBiH',
                    'op:test:enemy_b': 'RBiH',
                },
            },
            military: {
                formations: {
                    recipient_front: makeBrigade('recipient_front', {
                        location_osid: 'op:test:recipient_front_a',
                        assignment: { kind: 'sector', sector_id: 'sector:vrs_drina:1', role: 'front' },
                    }),
                    recipient_rear: makeBrigade('recipient_rear', {
                        location_osid: 'op:test:recipient_rear',
                        assignment: { kind: 'sector', sector_id: 'sector:vrs_drina:1', role: 'rear' },
                    }),
                },
                corps_command: {},
                unresolved_sector_brigades: [],
                war_front_edges_osid: [
                    { edge_id: 'op:test:recipient_front_a__op:test:enemy_a', a: 'op:test:recipient_front_a', b: 'op:test:enemy_a', side_a: 'RS', side_b: 'RBiH' },
                    { edge_id: 'op:test:recipient_front_b__op:test:enemy_b', a: 'op:test:recipient_front_b', b: 'op:test:enemy_b', side_a: 'RS', side_b: 'RBiH' },
                ],
                corps_front_sectors: {
                    'sector:vrs_drina:1': {
                        sector_id: 'sector:vrs_drina:1',
                        corps_id: 'vrs_drina',
                        faction: 'RS',
                        length_edges: 16,
                        threat_ratio: 20,
                        edge_ids: [
                            'op:test:recipient_front_a__op:test:enemy_a',
                            'op:test:recipient_front_b__op:test:enemy_b',
                        ],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:vrs_drina:1:0',
                            edge_ids: [
                                'op:test:recipient_front_a__op:test:enemy_a',
                                'op:test:recipient_front_b__op:test:enemy_b',
                            ],
                            friendly_osids: ['op:test:recipient_front_a', 'op:test:recipient_front_b'],
                            enemy_osids: ['op:test:enemy_a', 'op:test:enemy_b'],
                            length_edges: 16,
                            primary_brigade_ids: ['recipient_front'],
                        }],
                        territory_osids: ['op:test:recipient_front_a', 'op:test:recipient_front_b', 'op:test:recipient_rear'],
                        assigned_brigade_ids: ['recipient_front'],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: ['recipient_rear'],
                    },
                },
                sector_intel: {
                    'sector:vrs_drina:1': [{ offensive_signs: true }],
                },
            },
        };

        expect(collectSectorFloorShortfallIssues(state)).toEqual({
            missed_reinforcement: [
                expect.objectContaining({
                    sector: 'sector:vrs_drina:1',
                    donor_candidates: [
                        expect.objectContaining({
                            brigade_id: 'recipient_rear',
                            donor_sector_id: 'sector:vrs_drina:1',
                            donor_role: 'rear',
                            distance: 1,
                        }),
                    ],
                }),
            ],
            unavoidable_shortfall: [],
        });
    });

    it.each([
        {
            label: 'in transit',
            movement: {
                brigade_movement_state: {
                    reserve_en_route: {
                        status: 'in_transit',
                        path: ['op:test:reserve', 'op:test:front_b'],
                        turns_remaining: 1,
                    },
                },
            },
        },
        {
            label: 'under a pending movement order',
            movement: {
                brigade_movement_orders: {
                    reserve_en_route: {
                        destination_osid: 'op:test:front_b',
                        stance: 'column',
                    },
                },
            },
        },
    ])('does not count an own-sector reserve $label as an available floor-completion donor', ({ movement }) => {
        const state = {
            meta: { turn: 52 },
            __contact_graph_edges: [
                { a: 'op:test:reserve', b: 'op:test:front_a' },
                { a: 'op:test:front_a', b: 'op:test:front_b' },
                { a: 'op:test:front_a', b: 'op:test:enemy_a' },
                { a: 'op:test:front_b', b: 'op:test:enemy_b' },
            ],
            political: {
                political_controllers: {
                    'op:test:reserve': 'RS',
                    'op:test:front_a': 'RS',
                    'op:test:front_b': 'RS',
                    'op:test:enemy_a': 'RBiH',
                    'op:test:enemy_b': 'RBiH',
                },
            },
            military: {
                ...movement,
                formations: {
                    recipient_front: makeBrigade('recipient_front', {
                        location_osid: 'op:test:front_a',
                        assignment: { kind: 'sector', sector_id: 'sector:vrs_drina:1', role: 'front' },
                    }),
                    reserve_en_route: makeBrigade('reserve_en_route', {
                        location_osid: 'op:test:reserve',
                        assignment: { kind: 'sector', sector_id: 'sector:vrs_drina:1', role: 'reserve' },
                    }),
                },
                corps_command: {},
                unresolved_sector_brigades: [],
                war_front_edges_osid: [
                    { edge_id: 'op:test:front_a__op:test:enemy_a', a: 'op:test:front_a', b: 'op:test:enemy_a', side_a: 'RS', side_b: 'RBiH' },
                    { edge_id: 'op:test:front_b__op:test:enemy_b', a: 'op:test:front_b', b: 'op:test:enemy_b', side_a: 'RS', side_b: 'RBiH' },
                ],
                corps_front_sectors: {
                    'sector:vrs_drina:1': {
                        sector_id: 'sector:vrs_drina:1',
                        corps_id: 'vrs_drina',
                        faction: 'RS',
                        length_edges: 16,
                        threat_ratio: 20,
                        edge_ids: [
                            'op:test:front_a__op:test:enemy_a',
                            'op:test:front_b__op:test:enemy_b',
                        ],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:vrs_drina:1:0',
                            edge_ids: [
                                'op:test:front_a__op:test:enemy_a',
                                'op:test:front_b__op:test:enemy_b',
                            ],
                            friendly_osids: ['op:test:front_a', 'op:test:front_b'],
                            enemy_osids: ['op:test:enemy_a', 'op:test:enemy_b'],
                            length_edges: 16,
                            primary_brigade_ids: ['recipient_front'],
                        }],
                        territory_osids: ['op:test:reserve', 'op:test:front_a', 'op:test:front_b'],
                        assigned_brigade_ids: ['recipient_front'],
                        reserve_brigade_ids: ['reserve_en_route'],
                        rear_brigade_ids: [],
                    },
                },
                sector_intel: {
                    'sector:vrs_drina:1': [{ offensive_signs: true }],
                },
            },
        };

        expect(collectSectorFloorShortfallIssues(state)).toEqual({
            missed_reinforcement: [],
            unavoidable_shortfall: [
                expect.objectContaining({
                    sector: 'sector:vrs_drina:1',
                    assigned: 1,
                    needed: 2,
                    donor_candidates: [],
                }),
            ],
        });
    });

    it('classifies below-floor sectors with no legal donor as unavoidable shortfall instead of missed reinforcement', () => {
        const state = {
            meta: { turn: 40 },
            __contact_graph_edges: [
                { a: 'op:test:isolated_a', b: 'op:test:isolated_b' },
                { a: 'op:test:isolated_a', b: 'op:test:enemy_a' },
                { a: 'op:test:recipient_front', b: 'op:test:recipient_rear' },
                { a: 'op:test:recipient_front_b', b: 'op:test:recipient_rear' },
                { a: 'op:test:recipient_front', b: 'op:test:enemy_b' },
                { a: 'op:test:recipient_front_b', b: 'op:test:enemy_c' },
            ],
            political: {
                political_controllers: {
                    'op:test:isolated_a': 'RS',
                    'op:test:isolated_b': 'RS',
                    'op:test:recipient_front': 'RS',
                    'op:test:recipient_front_b': 'RS',
                    'op:test:recipient_rear': 'RS',
                    'op:test:enemy_a': 'RBiH',
                    'op:test:enemy_b': 'RBiH',
                    'op:test:enemy_c': 'RBiH',
                },
            },
            military: {
                formations: {
                    donor_only: makeBrigade('donor_only', {
                        location_osid: 'op:test:isolated_a',
                        assignment: { kind: 'sector', sector_id: 'sector:vrs_drina:0', role: 'front' },
                    }),
                    recipient_only: makeBrigade('recipient_only', {
                        location_osid: 'op:test:recipient_front',
                        assignment: { kind: 'sector', sector_id: 'sector:vrs_drina:1', role: 'front' },
                    }),
                },
                corps_command: {},
                unresolved_sector_brigades: [],
                war_front_edges_osid: [
                    { edge_id: 'op:test:isolated_a__op:test:enemy_a', a: 'op:test:isolated_a', b: 'op:test:enemy_a', side_a: 'RS', side_b: 'RBiH' },
                    { edge_id: 'op:test:recipient_front__op:test:enemy_b', a: 'op:test:recipient_front', b: 'op:test:enemy_b', side_a: 'RS', side_b: 'RBiH' },
                    { edge_id: 'op:test:recipient_front_b__op:test:enemy_c', a: 'op:test:recipient_front_b', b: 'op:test:enemy_c', side_a: 'RS', side_b: 'RBiH' },
                ],
                corps_front_sectors: {
                    'sector:vrs_drina:0': {
                        sector_id: 'sector:vrs_drina:0',
                        corps_id: 'vrs_drina',
                        faction: 'RS',
                        length_edges: 4,
                        threat_ratio: 10,
                        edge_ids: ['op:test:isolated_a__op:test:enemy_a'],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:vrs_drina:0:0',
                            edge_ids: ['op:test:isolated_a__op:test:enemy_a'],
                            friendly_osids: ['op:test:isolated_a'],
                            enemy_osids: ['op:test:enemy_a'],
                            length_edges: 4,
                            primary_brigade_ids: ['donor_only'],
                        }],
                        territory_osids: ['op:test:isolated_a', 'op:test:isolated_b'],
                        assigned_brigade_ids: ['donor_only'],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: [],
                    },
                    'sector:vrs_drina:1': {
                        sector_id: 'sector:vrs_drina:1',
                        corps_id: 'vrs_drina',
                        faction: 'RS',
                        length_edges: 16,
                        threat_ratio: 300,
                        edge_ids: ['op:test:recipient_front__op:test:enemy_b', 'op:test:recipient_front_b__op:test:enemy_c'],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:vrs_drina:1:0',
                            edge_ids: ['op:test:recipient_front__op:test:enemy_b', 'op:test:recipient_front_b__op:test:enemy_c'],
                            friendly_osids: ['op:test:recipient_front', 'op:test:recipient_front_b'],
                            enemy_osids: ['op:test:enemy_b', 'op:test:enemy_c'],
                            length_edges: 16,
                            primary_brigade_ids: ['recipient_only'],
                        }],
                        territory_osids: ['op:test:recipient_front', 'op:test:recipient_front_b', 'op:test:recipient_rear'],
                        assigned_brigade_ids: ['recipient_only'],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: [],
                    },
                },
                sector_intel: {
                    'sector:vrs_drina:1': [{ offensive_signs: true }],
                },
            },
        };

        expect(collectSectorFloorShortfallIssues(state)).toEqual({
            missed_reinforcement: [],
            unavoidable_shortfall: [
                expect.objectContaining({
                    sector: 'sector:vrs_drina:1',
                    assigned: 1,
                    needed: 2,
                    donor_candidates: [],
                }),
            ],
        });

        const result = validateState(state, 'synthetic');
        expect(result.lines.some((line) => line.includes('below floor 1/2 with no legal same-corps donor'))).toBe(true);
        expect(result.lines.some((line) => line.includes('legal donor(s) available'))).toBe(false);
    });

    it('does not count a reserve as a floor-completion donor when only home-unsafe targets are vacant', () => {
        const state = {
            meta: { turn: 40 },
            __contact_graph_edges: [
                { a: 'op:test:home', b: 'op:test:home_step_1' },
                { a: 'op:test:home_step_1', b: 'op:test:home_step_2' },
                { a: 'op:test:home_step_2', b: 'op:test:front_a' },
                { a: 'op:test:front_a', b: 'op:test:rear' },
                { a: 'op:test:rear', b: 'op:test:front_b' },
                { a: 'op:test:front_a', b: 'op:test:enemy_a' },
                { a: 'op:test:front_b', b: 'op:test:enemy_b' },
            ],
            political: {
                political_controllers: {
                    'op:test:home': 'RS',
                    'op:test:home_step_1': 'RS',
                    'op:test:home_step_2': 'RS',
                    'op:test:front_a': 'RS',
                    'op:test:front_b': 'RS',
                    'op:test:rear': 'RS',
                    'op:test:enemy_a': 'RBiH',
                    'op:test:enemy_b': 'RBiH',
                },
            },
            military: {
                formations: {
                    recipient_front: makeBrigade('recipient_front', {
                        location_osid: 'op:test:front_a',
                        assignment: { kind: 'sector', sector_id: 'sector:vrs_drina:1', role: 'front' },
                    }),
                    reserve_donor: makeBrigade('reserve_donor', {
                        location_osid: 'op:test:front_a',
                        home_osid: 'op:test:home',
                        assignment: { kind: 'sector', sector_id: 'sector:vrs_drina:0', role: 'reserve' },
                    }),
                },
                corps_command: {},
                unresolved_sector_brigades: [],
                war_front_edges_osid: [
                    { edge_id: 'op:test:front_a__op:test:enemy_a', a: 'op:test:front_a', b: 'op:test:enemy_a', side_a: 'RS', side_b: 'RBiH' },
                    { edge_id: 'op:test:front_b__op:test:enemy_b', a: 'op:test:front_b', b: 'op:test:enemy_b', side_a: 'RS', side_b: 'RBiH' },
                ],
                corps_front_sectors: {
                    'sector:vrs_drina:0': {
                        sector_id: 'sector:vrs_drina:0',
                        corps_id: 'vrs_drina',
                        faction: 'RS',
                        length_edges: 1,
                        threat_ratio: 0,
                        edge_ids: ['op:test:front_a__op:test:enemy_a'],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:vrs_drina:0:0',
                            edge_ids: ['op:test:front_a__op:test:enemy_a'],
                            friendly_osids: ['op:test:front_a'],
                            enemy_osids: ['op:test:enemy_a'],
                            length_edges: 1,
                            primary_brigade_ids: [],
                        }],
                        territory_osids: ['op:test:front_a', 'op:test:home', 'op:test:home_step_1', 'op:test:home_step_2'],
                        assigned_brigade_ids: [],
                        reserve_brigade_ids: ['reserve_donor'],
                        rear_brigade_ids: [],
                    },
                    'sector:vrs_drina:1': {
                        sector_id: 'sector:vrs_drina:1',
                        corps_id: 'vrs_drina',
                        faction: 'RS',
                        length_edges: 16,
                        threat_ratio: 300,
                        edge_ids: [
                            'op:test:front_a__op:test:enemy_a',
                            'op:test:front_b__op:test:enemy_b',
                        ],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:vrs_drina:1:0',
                            edge_ids: [
                                'op:test:front_a__op:test:enemy_a',
                                'op:test:front_b__op:test:enemy_b',
                            ],
                            friendly_osids: ['op:test:front_a', 'op:test:front_b'],
                            enemy_osids: ['op:test:enemy_a', 'op:test:enemy_b'],
                            length_edges: 16,
                            primary_brigade_ids: ['recipient_front'],
                        }],
                        territory_osids: ['op:test:front_a', 'op:test:front_b', 'op:test:rear'],
                        assigned_brigade_ids: ['recipient_front'],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: [],
                    },
                },
                sector_intel: {
                    'sector:vrs_drina:1': [{ offensive_signs: true }],
                },
            },
        };

        expect(collectSectorFloorShortfallIssues(state)).toEqual({
            missed_reinforcement: [],
            unavoidable_shortfall: [
                expect.objectContaining({
                    sector: 'sector:vrs_drina:1',
                    assigned: 1,
                    needed: 2,
                    donor_candidates: [],
                }),
            ],
        });
    });

    it('does not count an enclave brigade as a donor for a target outside its enclave', () => {
        const state = {
            meta: { turn: 188 },
            __contact_graph_edges: [
                { a: 'op:gorazde:faocici_2', b: 'op:foca:mazlina' },
                { a: 'op:gorazde:faocici_2', b: 'op:test:enemy_donor' },
                { a: 'op:gorazde:osjecani_2', b: 'op:test:enemy_recipient_a' },
                { a: 'op:foca:mazlina', b: 'op:test:enemy_recipient_b' },
            ],
            political: {
                political_controllers: {
                    'op:gorazde:faocici_2': 'RBiH',
                    'op:gorazde:osjecani_2': 'RBiH',
                    'op:foca:mazlina': 'RBiH',
                    'op:test:enemy_donor': 'RS',
                    'op:test:enemy_recipient_a': 'RS',
                    'op:test:enemy_recipient_b': 'RS',
                },
            },
            military: {
                formations: {
                    enclave_donor: makeBrigade('enclave_donor', {
                        faction: 'RBiH',
                        corps_id: 'arbih_1st_corps',
                        location_osid: 'op:gorazde:faocici_2',
                        home_osid: 'op:gorazde:faocici_2',
                        tags: ['enclave', 'placement:fixed_home_osid'],
                        assignment: {
                            kind: 'sector',
                            sector_id: 'sector:arbih_1st_corps:0',
                            role: 'front',
                        },
                    }),
                    disrupted_donor: makeBrigade('disrupted_donor', {
                        faction: 'RBiH',
                        corps_id: 'arbih_1st_corps',
                        location_osid: 'op:gorazde:faocici_2',
                        home_osid: 'op:gorazde:faocici_2',
                        disrupted_turns: 1,
                        assignment: {
                            kind: 'sector',
                            sector_id: 'sector:arbih_1st_corps:0',
                            role: 'front',
                        },
                    }),
                    recipient_front: makeBrigade('recipient_front', {
                        faction: 'RBiH',
                        corps_id: 'arbih_1st_corps',
                        location_osid: 'op:gorazde:osjecani_2',
                        home_osid: 'op:gorazde:osjecani_2',
                        assignment: {
                            kind: 'sector',
                            sector_id: 'sector:arbih_1st_corps:1',
                            role: 'front',
                        },
                    }),
                },
                corps_command: {},
                unresolved_sector_brigades: [],
                brigade_movement_state: {},
                brigade_movement_orders: {},
                war_front_edges_osid: [
                    {
                        edge_id: 'op:gorazde:faocici_2__op:test:enemy_donor',
                        a: 'op:gorazde:faocici_2',
                        b: 'op:test:enemy_donor',
                        side_a: 'RBiH',
                        side_b: 'RS',
                    },
                    {
                        edge_id: 'op:gorazde:osjecani_2__op:test:enemy_recipient_a',
                        a: 'op:gorazde:osjecani_2',
                        b: 'op:test:enemy_recipient_a',
                        side_a: 'RBiH',
                        side_b: 'RS',
                    },
                    {
                        edge_id: 'op:foca:mazlina__op:test:enemy_recipient_b',
                        a: 'op:foca:mazlina',
                        b: 'op:test:enemy_recipient_b',
                        side_a: 'RBiH',
                        side_b: 'RS',
                    },
                ],
                corps_front_sectors: {
                    'sector:arbih_1st_corps:0': {
                        sector_id: 'sector:arbih_1st_corps:0',
                        corps_id: 'arbih_1st_corps',
                        faction: 'RBiH',
                        length_edges: 8,
                        threat_ratio: 20,
                        edge_ids: ['op:gorazde:faocici_2__op:test:enemy_donor'],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:arbih_1st_corps:0:0',
                            edge_ids: ['op:gorazde:faocici_2__op:test:enemy_donor'],
                            friendly_osids: ['op:gorazde:faocici_2'],
                            enemy_osids: ['op:test:enemy_donor'],
                            length_edges: 8,
                            primary_brigade_ids: ['enclave_donor', 'disrupted_donor'],
                        }],
                        territory_osids: ['op:gorazde:faocici_2'],
                        assigned_brigade_ids: ['enclave_donor', 'disrupted_donor'],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: [],
                    },
                    'sector:arbih_1st_corps:1': {
                        sector_id: 'sector:arbih_1st_corps:1',
                        corps_id: 'arbih_1st_corps',
                        faction: 'RBiH',
                        length_edges: 16,
                        threat_ratio: 300,
                        edge_ids: [
                            'op:gorazde:osjecani_2__op:test:enemy_recipient_a',
                            'op:foca:mazlina__op:test:enemy_recipient_b',
                        ],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:arbih_1st_corps:1:0',
                            edge_ids: [
                                'op:gorazde:osjecani_2__op:test:enemy_recipient_a',
                                'op:foca:mazlina__op:test:enemy_recipient_b',
                            ],
                            friendly_osids: ['op:gorazde:osjecani_2', 'op:foca:mazlina'],
                            enemy_osids: ['op:test:enemy_recipient_a', 'op:test:enemy_recipient_b'],
                            length_edges: 16,
                            primary_brigade_ids: ['recipient_front'],
                        }],
                        territory_osids: ['op:gorazde:osjecani_2', 'op:foca:mazlina'],
                        assigned_brigade_ids: ['recipient_front'],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: [],
                    },
                },
                sector_intel: {},
            },
        };

        expect(collectSectorFloorShortfallIssues(state)).toEqual({
            missed_reinforcement: [],
            unavoidable_shortfall: [
                expect.objectContaining({
                    sector: 'sector:arbih_1st_corps:1',
                    assigned: 1,
                    needed: 2,
                    donor_candidates: [],
                }),
            ],
        });
    });

    it('keeps validator enclave geometry synchronized with the simulation', () => {
        const projectGeometry = (
            definitions: ReadonlyArray<(typeof VALIDATOR_ENCLAVE_DEFINITIONS)[number]>,
        ) =>
            definitions.map((definition) => ({
                id: definition.id,
                faction: definition.faction,
                osid_list: definition.osid_list ? [...definition.osid_list] : undefined,
                osid_prefixes: definition.osid_prefixes
                    ? [...definition.osid_prefixes]
                    : undefined,
            }));

        expect(projectGeometry(VALIDATOR_ENCLAVE_DEFINITIONS)).toEqual(
            projectGeometry(ENCLAVE_DEFINITIONS),
        );
    });

    it('classifies empty contested sectors and wide gaps with no legal donor as unavoidable', () => {
        const state = {
            meta: { turn: 40 },
            political: {
                political_controllers: {
                    'op:test:front': 'RS',
                    'op:test:enemy': 'RBiH',
                },
            },
            military: {
                formations: {},
                corps_command: {},
                corps_front_sectors: {
                    'sector:vrs_drina:0': {
                        sector_id: 'sector:vrs_drina:0',
                        corps_id: 'vrs_drina',
                        faction: 'RS',
                        length_edges: 3,
                        edge_ids: ['e1', 'e2', 'e3'],
                        assigned_brigade_ids: [],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: [],
                        territory_osids: ['op:test:front'],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:vrs_drina:0:0',
                            edge_ids: ['e1', 'e2', 'e3'],
                            friendly_osids: ['op:test:front'],
                            enemy_osids: ['op:test:enemy'],
                            primary_brigade_ids: [],
                            length_edges: 3,
                            gap: true,
                        }],
                    },
                },
                unresolved_sector_brigades: [],
            },
        };

        expect(collectEmptyContestedSectorIssues(state)).toEqual({
            relief_in_transit: [],
            vacated_this_turn: [],
            missed_reinforcement: [],
            unavoidable_empty: [
                expect.objectContaining({
                    sector: 'sector:vrs_drina:0',
                    length_edges: 3,
                    donor_candidates: [],
                }),
            ],
        });
        expect(collectUndefendedFrontSubsegmentIssues(state)).toEqual({
            relief_pending: [],
            missed_reinforcement: [],
            stale_gap: [],
            fresh_gap: [],
            unavoidable_gap: [
                expect.objectContaining({
                    sector: 'sector:vrs_drina:0',
                    sub_segment_id: 'subseg:sector:vrs_drina:0:0',
                    length_edges: 3,
                    donor_candidates: [],
                }),
            ],
        });

        const result = validateState(state, 'synthetic');
        expect(result.lines.some((line) => line.includes('Empty Contested Sectors'))).toBe(true);
        expect(result.lines.some((line) => line.includes('Undefended Front Subsegments'))).toBe(true);
        expect(result.lines.some((line) => line.includes('empty with no legal same-corps donor'))).toBe(true);
        expect(result.lines.some((line) => line.includes('gap=true') && line.includes('no legal same-corps donor'))).toBe(true);
        expect(result.lines.some((line) => line.includes('empty with legal donor(s) available'))).toBe(false);
        expect(result.lines.some((line) => line.includes('inside a partially covered sector'))).toBe(false);
    });

    it('SE7E-h: an empty sector with a relief march already in transit to its front is not a missed reinforcement', () => {
        const state: any = makeEmptyRecipientWithDonorState();
        // donor_a has been ordered to the empty sector's front and is on the road (the engine
        // issues no second relief while this one is in flight: hasPendingReliefForTargets).
        state.military.brigade_movement_state = {
            donor_a: { status: 'in_transit', destination_sids: ['op:test:recipient_front'], path: ['op:test:donor_front', 'op:test:recipient_front'], turns_remaining: 1 },
        };
        expect(collectEmptyContestedSectorIssues(state)).toEqual({
            relief_in_transit: [{ sector: 'sector:vrs_drina:1', length_edges: 3, relieving_brigade_ids: ['donor_a'] }],
            vacated_this_turn: [],
            missed_reinforcement: [],
            unavoidable_empty: [],
        });
        const result = validateState(state, 'synthetic');
        expect(result.lines.some((line) => line.includes('empty with legal donor(s) available'))).toBe(false);
        expect(result.lines.some((line) => line.includes('relief is in transit') && line.includes('donor_a'))).toBe(true);

        // A movement order counts the same way; a march to some other OSID does not.
        const ordered: any = makeEmptyRecipientWithDonorState();
        ordered.military.brigade_movement_orders = { donor_b: { destination_sids: ['op:test:recipient_front'] } };
        expect(collectEmptyContestedSectorIssues(ordered).relief_in_transit).toEqual([
            { sector: 'sector:vrs_drina:1', length_edges: 3, relieving_brigade_ids: ['donor_b'] },
        ]);
        const elsewhere: any = makeEmptyRecipientWithDonorState();
        elsewhere.military.brigade_movement_state = { donor_a: { status: 'in_transit', destination_sids: ['op:test:donor_front'] } };
        expect(collectEmptyContestedSectorIssues(elsewhere).relief_in_transit).toEqual([]);
        expect(collectEmptyContestedSectorIssues(elsewhere).missed_reinforcement).toHaveLength(1);
    });

    it('fails hard on an empty contested sector when a legal same-corps donor exists', () => {
        const state = makeEmptyRecipientWithDonorState();
        expect(collectEmptyContestedSectorIssues(state)).toEqual({
            relief_in_transit: [],
            vacated_this_turn: [],
            missed_reinforcement: [
                expect.objectContaining({
                    sector: 'sector:vrs_drina:1',
                    donor_candidates: [
                        expect.objectContaining({
                            brigade_id: 'donor_a',
                            donor_sector_id: 'sector:vrs_drina:0',
                            donor_role: 'front',
                            distance: 1,
                        }),
                        expect.objectContaining({
                            brigade_id: 'donor_b',
                            donor_sector_id: 'sector:vrs_drina:0',
                            donor_role: 'front',
                            distance: 1,
                        }),
                    ],
                }),
            ],
            unavoidable_empty: [],
        });

        const result = validateState(state, 'synthetic');
        expect(result.failures).toBeGreaterThanOrEqual(1);
        expect(result.lines.some((line) => line.includes('empty with legal donor(s) available'))).toBe(true);
    });


    // §113 (orchestrator 2026-11-29): an empty sector vacated IN THE CHECKED TURN by a scheduled
    // removal (an elite loan ending this turn, or a phantom withdrawal) is a one-turn latency the
    // engine relieves next turn (ah2 emer t188: hvo_tomislavgrad:0 relieved in transit at t189).
    // It is reported, never silent, and it never covers a sector already empty a turn earlier.
    describe('§113 vacated this turn', () => {
        function makeVacatedState(loanEndTurn: number) {
            const state: any = makeEmptyRecipientWithDonorState();
            state.meta.turn = 188;
            state.military.formations.loaned_guard = makeBrigade('loaned_guard', {
                corps_id: 'vrs_main_staff',
                location_osid: 'op:test:home_base',
                home_osid: 'op:test:home_base',
            });
            state.military.elite_brigade_tracker = {
                loaned_guard: {
                    brigade_id: 'loaned_guard',
                    episodes: [{ episode_id: 0, corps_id: 'vrs_drina', loan_start_turn: 175, loan_end_turn: loanEndTurn, recall_reason: 'op_complete' }],
                },
            };
            return state;
        }
        const heldRow = (id: string, extra: Record<string, unknown> = {}) => ({
            turn: 187, brigade_id: id, faction: 'RS', status: 'active', kind: 'brigade', location_osid: 'op:test:recipient_front', ...extra,
        });

        it('the t188 shape (elite loan returns; a logged phantom withdrawal) is reported as vacated, not failed', () => {
            const state = makeVacatedState(188);
            const evidence = {
                previous_turn: 187,
                previous_turn_rows: [heldRow('loaned_guard'), heldRow('phantom_hv', { kind: 'hv_phantom', withdrawal_turn: 188 })],
                destroyed_brigades: [],
            };
            const issues = collectEmptyContestedSectorIssues(state, evidence);
            expect(issues.missed_reinforcement).toEqual([]);
            expect(issues.vacated_this_turn).toEqual([
                expect.objectContaining({
                    sector: 'sector:vrs_drina:1',
                    vacated_by: [
                        { brigade_id: 'loaned_guard', reason: 'elite_loan_return', from_osid: 'op:test:recipient_front' },
                        { brigade_id: 'phantom_hv', reason: 'phantom_withdrawal', from_osid: 'op:test:recipient_front' },
                    ],
                }),
            ]);
            const result = validateState(state, 'synthetic', evidence);
            expect(result.lines.some((line) => line.includes('empty with legal donor(s) available'))).toBe(false);
            const vacLine = result.lines.find((line) => line.includes('vacated this turn'));
            expect(vacLine).toBeDefined();
            expect(vacLine).toContain('sector:vrs_drina:1');
            expect(vacLine).toContain('loaned_guard (elite_loan_return');
            expect(vacLine).toContain('phantom_hv (phantom_withdrawal');
        });

        it('with no same-turn vacate the empty sector still fails', () => {
            const state = makeVacatedState(188);
            // No previous-turn holder on the sector's ground; and no evidence at all.
            for (const evidence of [{ previous_turn: 187, previous_turn_rows: [], destroyed_brigades: [] }, undefined]) {
                const issues = collectEmptyContestedSectorIssues(state, evidence);
                expect(issues.vacated_this_turn).toEqual([]);
                expect(issues.missed_reinforcement).toHaveLength(1);
                expect(validateState(state, 'synthetic', evidence).failures).toBeGreaterThanOrEqual(1);
            }
            // A holder that marched away (no scheduled removal) is not a vacate.
            const marched = makeVacatedState(188);
            delete marched.military.elite_brigade_tracker;
            const ev = { previous_turn: 187, previous_turn_rows: [heldRow('loaned_guard')], destroyed_brigades: [] };
            expect(collectEmptyContestedSectorIssues(marched, ev).missed_reinforcement).toHaveLength(1);
            // A holder destroyed this turn on that ground blocks the exemption.
            const lost = makeVacatedState(188);
            const evLost = {
                previous_turn: 187,
                previous_turn_rows: [heldRow('loaned_guard'), heldRow('phantom_hv', { kind: 'hv_phantom', withdrawal_turn: 188 })],
                destroyed_brigades: [{ brigade_id: 'phantom_hv', faction: 'RS', location_osid: 'op:test:recipient_front', turn_destroyed: 188 }],
            };
            expect(collectEmptyContestedSectorIssues(lost, evLost).vacated_this_turn).toEqual([]);
            expect(collectEmptyContestedSectorIssues(lost, evLost).missed_reinforcement).toHaveLength(1);
        });

        it('a vacate one turn earlier (sector already empty at the previous checked turn) still fails', () => {
            const state = makeVacatedState(187);
            // At t187 the guard had already gone home: nobody stood on the sector's ground.
            const evidence = {
                previous_turn: 187,
                previous_turn_rows: [heldRow('loaned_guard', { location_osid: 'op:test:home_base' })],
                destroyed_brigades: [],
            };
            const issues = collectEmptyContestedSectorIssues(state, evidence);
            expect(issues.vacated_this_turn).toEqual([]);
            expect(issues.missed_reinforcement).toHaveLength(1);
            // A loan that ended a turn earlier does not excuse a holder still logged on the ground.
            const stale = { ...evidence, previous_turn_rows: [heldRow('loaned_guard')] };
            expect(collectEmptyContestedSectorIssues(state, stale).missed_reinforcement).toHaveLength(1);
            expect(validateState(state, 'synthetic', stale).failures).toBeGreaterThanOrEqual(1);
        });

        it('a non-active holder that left without a scheduled removal still blocks the exemption', () => {
            const state = makeVacatedState(188);
            state.military.formations.idle_holder = makeBrigade('idle_holder', { location_osid: 'op:test:home_base' });
            const evidence = {
                previous_turn: 187,
                previous_turn_rows: [heldRow('loaned_guard'), heldRow('idle_holder', { status: 'inactive' })],
                destroyed_brigades: [],
            };
            expect(collectEmptyContestedSectorIssues(state, evidence).vacated_this_turn).toEqual([]);
            expect(collectEmptyContestedSectorIssues(state, evidence).missed_reinforcement).toHaveLength(1);
        });

        it('a vanished phantom without withdrawal_turn = turn does not count as a scheduled removal', () => {
            const state = makeVacatedState(188);
            for (const extra of [{ kind: 'hv_phantom' }, { kind: 'hv_phantom', withdrawal_turn: 187 }]) {
                const evidence = { previous_turn: 187, previous_turn_rows: [heldRow('loaned_guard'), heldRow('phantom_hv', extra)], destroyed_brigades: [] };
                expect(collectEmptyContestedSectorIssues(state, evidence).missed_reinforcement).toHaveLength(1);
            }
        });

        it('a loan episode for another corps does not excuse the departure', () => {
            const state = makeVacatedState(188);
            state.military.elite_brigade_tracker.loaned_guard.episodes[0].corps_id = 'vrs_herzegovina';
            const evidence = { previous_turn: 187, previous_turn_rows: [heldRow('loaned_guard')], destroyed_brigades: [] };
            expect(collectEmptyContestedSectorIssues(state, evidence).missed_reinforcement).toHaveLength(1);
        });

        it('vacated sectors cannot share donors: one donor relieves one sector, the sector left over still fails', () => {
            const state = makeVacatedState(188);
            // Two legal donors (donor_a, donor_b) and three sectors vacated on the same ground.
            for (const n of [2, 3]) {
                const twin = JSON.parse(JSON.stringify(state.military.corps_front_sectors['sector:vrs_drina:1']));
                twin.sector_id = `sector:vrs_drina:${n}`;
                twin.sub_segments[0].sub_segment_id = `subseg:sector:vrs_drina:${n}:0`;
                state.military.corps_front_sectors[`sector:vrs_drina:${n}`] = twin;
            }
            const evidence = { previous_turn: 187, previous_turn_rows: [heldRow('loaned_guard')], destroyed_brigades: [] };
            const issues = collectEmptyContestedSectorIssues(state, evidence);
            expect(issues.vacated_this_turn.map((i) => [i.sector, (i as any).claimed_donor])).toEqual([
                ['sector:vrs_drina:1', 'donor_a'],
                ['sector:vrs_drina:2', 'donor_b'],
            ]);
            expect(issues.missed_reinforcement.map((i) => i.sector)).toEqual(['sector:vrs_drina:3']);
            expect(validateState(state, 'synthetic', evidence).failures).toBeGreaterThanOrEqual(1);
        });

        it('says when vacate evidence is unavailable, and a truncated log does not crash the loader', () => {
            const state = makeVacatedState(188);
            const noRows = validateState(state, 'synthetic', { previous_turn: 187, previous_turn_rows: [], destroyed_brigades: [] });
            expect(noRows.lines.some((l) => l.includes('vacate evidence unavailable (no t187 rows'))).toBe(true);
            const none = validateState(state, 'synthetic', undefined);
            expect(none.lines.some((l) => l.includes('vacate evidence unavailable (no brigade_temporal_log.jsonl'))).toBe(true);
            const os = require('node:os');
            const fs = require('node:fs');
            const path = require('node:path');
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'awwv-vacate-bad-'));
            try {
                fs.writeFileSync(path.join(dir, 'brigade_temporal_log.jsonl'), JSON.stringify(heldRow('b')) + '\n{"turn":187,"brig');
                const ev = loadVacateEvidence(dir, 188);
                expect(ev.previous_turn_rows).toEqual([]);
                expect(ev.unavailable).toContain('unreadable');
                const res = validateState(state, 'synthetic', ev);
                expect(res.failures).toBeGreaterThanOrEqual(1);
                expect(res.lines.some((l) => l.includes('vacate evidence unavailable (unreadable'))).toBe(true);
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        });

        it('loadVacateEvidence reads the previous turn rows and destroyed brigades from a run dir', () => {
            const os = require('node:os');
            const fs = require('node:fs');
            const path = require('node:path');
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'awwv-vacate-'));
            try {
                const rows = [heldRow('a', { turn: 186 }), heldRow('b'), heldRow('c', { turn: 188 })];
                fs.writeFileSync(path.join(dir, 'brigade_temporal_log.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
                fs.writeFileSync(path.join(dir, 'destroyed_brigades.json'), JSON.stringify([{ brigade_id: 'x', turn_destroyed: 188 }]));
                const ev = loadVacateEvidence(dir, 188);
                expect(ev.previous_turn).toBe(187);
                expect(ev.previous_turn_rows.map((r: any) => r.brigade_id)).toEqual(['b']);
                expect(ev.destroyed_brigades).toEqual([{ brigade_id: 'x', turn_destroyed: 188 }]);
                expect(loadVacateEvidence(path.join(dir, 'missing'), 188)).toBeUndefined();
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        });
    });

    function makeEmptyRecipientWithDonorState() {
        return {
            meta: { turn: 40 },
            __contact_graph_edges: [
                { a: 'op:test:donor_front', b: 'op:test:recipient_front' },
                { a: 'op:test:donor_front', b: 'op:test:enemy_a' },
                { a: 'op:test:recipient_front', b: 'op:test:enemy_b' },
            ],
            political: {
                political_controllers: {
                    'op:test:donor_front': 'RS',
                    'op:test:recipient_front': 'RS',
                    'op:test:enemy_a': 'RBiH',
                    'op:test:enemy_b': 'RBiH',
                },
            },
            military: {
                formations: {
                    donor_a: makeBrigade('donor_a', {
                        location_osid: 'op:test:donor_front',
                        home_osid: 'op:test:donor_front',
                        assignment: { kind: 'sector', sector_id: 'sector:vrs_drina:0', role: 'front' },
                    }),
                    donor_b: makeBrigade('donor_b', {
                        location_osid: 'op:test:donor_front',
                        home_osid: 'op:test:donor_front',
                        assignment: { kind: 'sector', sector_id: 'sector:vrs_drina:0', role: 'front' },
                    }),
                },
                corps_command: {},
                unresolved_sector_brigades: [],
                war_front_edges_osid: [
                    { edge_id: 'op:test:donor_front__op:test:enemy_a', a: 'op:test:donor_front', b: 'op:test:enemy_a', side_a: 'RS', side_b: 'RBiH' },
                    { edge_id: 'op:test:recipient_front__op:test:enemy_b', a: 'op:test:recipient_front', b: 'op:test:enemy_b', side_a: 'RS', side_b: 'RBiH' },
                ],
                corps_front_sectors: {
                    'sector:vrs_drina:0': {
                        sector_id: 'sector:vrs_drina:0',
                        corps_id: 'vrs_drina',
                        faction: 'RS',
                        length_edges: 4,
                        threat_ratio: 20,
                        edge_ids: ['op:test:donor_front__op:test:enemy_a'],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:vrs_drina:0:0',
                            edge_ids: ['op:test:donor_front__op:test:enemy_a'],
                            friendly_osids: ['op:test:donor_front'],
                            enemy_osids: ['op:test:enemy_a'],
                            primary_brigade_ids: ['donor_a', 'donor_b'],
                            length_edges: 4,
                        }],
                        territory_osids: ['op:test:donor_front'],
                        assigned_brigade_ids: ['donor_a', 'donor_b'],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: [],
                    },
                    'sector:vrs_drina:1': {
                        sector_id: 'sector:vrs_drina:1',
                        corps_id: 'vrs_drina',
                        faction: 'RS',
                        length_edges: 3,
                        threat_ratio: 30,
                        edge_ids: ['op:test:recipient_front__op:test:enemy_b'],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:vrs_drina:1:0',
                            edge_ids: ['op:test:recipient_front__op:test:enemy_b'],
                            friendly_osids: ['op:test:recipient_front'],
                            enemy_osids: ['op:test:enemy_b'],
                            primary_brigade_ids: [],
                            length_edges: 3,
                            gap: true,
                        }],
                        territory_osids: ['op:test:recipient_front'],
                        assigned_brigade_ids: [],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: [],
                    },
                },
                sector_intel: {
                    'sector:vrs_drina:0': [{ offensive_signs: true }],
                    'sector:vrs_drina:1': [{ offensive_signs: true }],
                },
            },
        };
    }

    it('fails hard on a wide gap in a partially covered sector', () => {
        const state = {
            meta: { turn: 40 },
            military: {
                formations: {
                    front_holder: makeBrigade('front_holder', {
                        location_osid: 'op:test:covered_front',
                        assignment: { kind: 'sector', sector_id: 'sector:vrs_drina:0', role: 'front' },
                    }),
                },
                corps_front_sectors: {
                    'sector:vrs_drina:0': {
                        sector_id: 'sector:vrs_drina:0',
                        corps_id: 'vrs_drina',
                        faction: 'RS',
                        length_edges: 6,
                        edge_ids: ['e1', 'e2', 'e3', 'e4'],
                        assigned_brigade_ids: ['front_holder'],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: [],
                        territory_osids: ['op:test:covered_front', 'op:test:gap_front'],
                        sub_segments: [
                            {
                                sub_segment_id: 'subseg:sector:vrs_drina:0:0',
                                edge_ids: ['e1'],
                                friendly_osids: ['op:test:covered_front'],
                                enemy_osids: ['op:test:enemy_a'],
                                primary_brigade_ids: ['front_holder'],
                                length_edges: 1,
                            },
                            {
                                sub_segment_id: 'subseg:sector:vrs_drina:0:1',
                                edge_ids: ['e2', 'e3', 'e4'],
                                friendly_osids: ['op:test:gap_front'],
                                enemy_osids: ['op:test:enemy_b'],
                                primary_brigade_ids: [],
                                length_edges: 3,
                                gap: true,
                            },
                        ],
                    },
                },
                unresolved_sector_brigades: [],
            },
        };

        expect(collectUndefendedFrontSubsegmentIssues(state)).toEqual({
            relief_pending: [],
            missed_reinforcement: [],
            unavoidable_gap: [],
            stale_gap: [
                { sector: 'sector:vrs_drina:0', sub_segment_id: 'subseg:sector:vrs_drina:0:1', length_edges: 3 },
            ],
            fresh_gap: [],
        });

        const result = validateState(state, 'synthetic');
        expect(result.failures).toBeGreaterThanOrEqual(1);
        expect(result.lines.some((line) => line.includes('partially covered sector'))).toBe(true);
    });

    it('SE7: a front whose only brigade is a disrupted reserve is not a stale partial-cover gap', () => {
        const state = {
            meta: { turn: 188 },
            political: { political_controllers: { 'op:test:front': 'RS', 'op:test:enemy': 'RBiH' }, control_events: [] },
            military: {
                formations: {
                    broken: makeBrigade('broken', { location_osid: 'op:test:front', disrupted_turns: 1 }),
                },
                corps_command: {},
                corps_front_sectors: {
                    'sector:vrs_1st_krajina:0': {
                        sector_id: 'sector:vrs_1st_krajina:0', corps_id: 'vrs_1st_krajina', faction: 'RS',
                        length_edges: 3, edge_ids: ['e1', 'e2', 'e3'],
                        assigned_brigade_ids: [], reserve_brigade_ids: ['broken'], rear_brigade_ids: [],
                        territory_osids: ['op:test:front'],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:vrs_1st_krajina:0:0', edge_ids: ['e1', 'e2', 'e3'],
                            friendly_osids: ['op:test:front'], enemy_osids: ['op:test:enemy'],
                            primary_brigade_ids: [], length_edges: 3, gap: true,
                        }],
                    },
                },
                unresolved_sector_brigades: [],
            },
        };
        const issues = collectUndefendedFrontSubsegmentIssues(state);
        expect(issues.stale_gap).toEqual([]);
        expect(issues.missed_reinforcement).toEqual([]);
        expect(issues.unavoidable_gap).toHaveLength(1);
    });

    it('does not duplicate canonical unstaffed-front packets as empty sectors or wide gaps', () => {
        const state = {
            meta: { turn: 40 },
            military: {
                formations: {},
                corps_front_sectors: {
                    'sector:hvo_central_bosnia:2': {
                        sector_id: 'sector:hvo_central_bosnia:2',
                        corps_id: 'hvo_central_bosnia',
                        faction: 'HRHB',
                        length_edges: 3,
                        edge_ids: ['e1', 'e2', 'e3'],
                        unstaffed_front: true,
                        assigned_brigade_ids: [],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: [],
                        territory_osids: ['op:test:front'],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:hvo_central_bosnia:2:0',
                            edge_ids: ['e1', 'e2', 'e3'],
                            friendly_osids: ['op:test:front'],
                            enemy_osids: ['op:test:enemy'],
                            primary_brigade_ids: [],
                            length_edges: 3,
                            gap: true,
                        }],
                    },
                },
                unresolved_sector_brigades: [],
            },
        };

        expect(collectEmptyContestedSectorIssues(state)).toEqual({
            relief_in_transit: [],
            vacated_this_turn: [],
            missed_reinforcement: [],
            unavoidable_empty: [],
        });
        expect(collectUndefendedFrontSubsegmentIssues(state)).toEqual({
            relief_pending: [],
            missed_reinforcement: [],
            unavoidable_gap: [],
            stale_gap: [],
            fresh_gap: [],
        });
    });

    it('counts a rear brigade as sector ownership and faction-side coverage', () => {
        const state = {
            meta: { turn: 40 },
            political: {
                political_controllers: {
                    'op:test:friendly': 'RBiH',
                    'op:test:rear': 'RBiH',
                    'op:test:enemy': 'RS',
                },
            },
            military: {
                formations: {
                    rbih_rear: makeBrigade('rbih_rear', {
                        faction: 'RBiH',
                        corps_id: 'arbih_1st_corps',
                        location_osid: 'op:test:rear',
                        assignment: { kind: 'sector', sector_id: 'sector:arbih_1st_corps:0', role: 'rear' },
                    }),
                    rs_attacker: makeBrigade('rs_attacker', {
                        faction: 'RS',
                        corps_id: 'vrs_drina',
                        location_osid: 'op:test:enemy',
                    }),
                },
                war_front_edges_osid: [{
                    edge_id: 'op:test:enemy__op:test:friendly',
                    a: 'op:test:enemy',
                    b: 'op:test:friendly',
                    side_a: 'RS',
                    side_b: 'RBiH',
                }],
                corps_front_sectors: {
                    'sector:arbih_1st_corps:0': {
                        sector_id: 'sector:arbih_1st_corps:0',
                        corps_id: 'arbih_1st_corps',
                        faction: 'RBiH',
                        length_edges: 1,
                        edge_ids: ['op:test:enemy__op:test:friendly'],
                        assigned_brigade_ids: [],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: ['rbih_rear'],
                        territory_osids: ['op:test:friendly', 'op:test:rear'],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:arbih_1st_corps:0:0',
                            edge_ids: ['op:test:enemy__op:test:friendly'],
                            friendly_osids: ['op:test:friendly'],
                            enemy_osids: ['op:test:enemy'],
                            primary_brigade_ids: [],
                            length_edges: 1,
                        }],
                    },
                },
                unresolved_sector_brigades: [],
            },
        };

        expect(collectEmptyContestedSectorIssues(state)).toEqual({
            relief_in_transit: [],
            vacated_this_turn: [],
            missed_reinforcement: [],
            unavoidable_empty: [],
        });
        expect(collectAdjacentUncontestedTerritoryIssues(state)).toEqual({
            relief_pending: [],
            missed_defender: [],
            unavoidable_exposure: [],
            unowned_front: [],
        });
    });

    it('fails hard when undefended territory sits adjacent to an enemy brigade on a live war edge', () => {
        const state = {
            meta: { turn: 40 },
            political: {
                political_controllers: {
                    'op:test:friendly': 'RBiH',
                    'op:test:enemy': 'RS',
                },
            },
            military: {
                formations: {
                    rs_attacker: makeBrigade('rs_attacker', {
                        faction: 'RS',
                        corps_id: 'vrs_drina',
                        location_osid: 'op:test:enemy',
                    }),
                },
                war_front_edges_osid: [{
                    edge_id: 'op:test:enemy__op:test:friendly',
                    a: 'op:test:enemy',
                    b: 'op:test:friendly',
                    side_a: 'RS',
                    side_b: 'RBiH',
                }],
                corps_front_sectors: {},
                unresolved_sector_brigades: [],
            },
        };

        expect(collectAdjacentUncontestedTerritoryIssues(state)).toEqual({
            relief_pending: [],
            missed_defender: [],
            unavoidable_exposure: [],
            unowned_front: [
                {
                    osid: 'op:test:friendly',
                    faction: 'RBiH',
                    enemy_osid: 'op:test:enemy',
                    enemy_faction: 'RS',
                    enemy_brigades: ['rs_attacker'],
                },
            ],
        });

        const result = validateState(state, 'synthetic');
        expect(result.failures).toBeGreaterThanOrEqual(1);
        expect(result.lines.some((line) => line.includes('Adjacent Uncontested Territory'))).toBe(true);
        expect(result.lines.some((line) => line.includes('op:test:friendly'))).toBe(true);
    });

    it('classifies adjacent exposure as unavoidable when the owning sector has no legal donor', () => {
        const state = {
            meta: { turn: 40 },
            political: {
                political_controllers: {
                    'op:test:friendly': 'RBiH',
                    'op:test:enemy': 'RS',
                },
            },
            military: {
                formations: {
                    rs_attacker: makeBrigade('rs_attacker', {
                        faction: 'RS',
                        corps_id: 'vrs_drina',
                        location_osid: 'op:test:enemy',
                    }),
                },
                war_front_edges_osid: [{
                    edge_id: 'op:test:enemy__op:test:friendly',
                    a: 'op:test:enemy',
                    b: 'op:test:friendly',
                    side_a: 'RS',
                    side_b: 'RBiH',
                }],
                corps_front_sectors: {
                    'sector:arbih_1st_corps:0': {
                        sector_id: 'sector:arbih_1st_corps:0',
                        corps_id: 'arbih_1st_corps',
                        faction: 'RBiH',
                        length_edges: 1,
                        edge_ids: ['op:test:enemy__op:test:friendly'],
                        assigned_brigade_ids: [],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: [],
                        territory_osids: ['op:test:friendly'],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:arbih_1st_corps:0:0',
                            edge_ids: ['op:test:enemy__op:test:friendly'],
                            friendly_osids: ['op:test:friendly'],
                            enemy_osids: ['op:test:enemy'],
                            primary_brigade_ids: [],
                            length_edges: 1,
                            gap: true,
                        }],
                    },
                    'sector:vrs_drina:0': {
                        sector_id: 'sector:vrs_drina:0',
                        corps_id: 'vrs_drina',
                        faction: 'RS',
                        length_edges: 1,
                        edge_ids: ['op:test:enemy__op:test:friendly'],
                        assigned_brigade_ids: ['rs_attacker'],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: [],
                        territory_osids: ['op:test:enemy'],
                        sub_segments: [{
                            sub_segment_id: 'subseg:sector:vrs_drina:0:0',
                            edge_ids: ['op:test:enemy__op:test:friendly'],
                            friendly_osids: ['op:test:enemy'],
                            enemy_osids: ['op:test:friendly'],
                            primary_brigade_ids: ['rs_attacker'],
                            length_edges: 1,
                        }],
                    },
                },
                unresolved_sector_brigades: [],
            },
        };

        expect(collectAdjacentUncontestedTerritoryIssues(state)).toEqual({
            relief_pending: [],
            missed_defender: [],
            unowned_front: [],
            unavoidable_exposure: [
                expect.objectContaining({
                    osid: 'op:test:friendly',
                    enemy_osid: 'op:test:enemy',
                    enemy_brigades: ['rs_attacker'],
                    donor_candidates: [],
                }),
            ],
        });

        const result = validateState(state, 'synthetic');
        expect(result.lines.some((line) => line.includes('op:test:friendly') && line.includes('no legal same-corps donor'))).toBe(true);
        expect(result.lines.some((line) => line.includes('has no local defender while') && line.includes('op:test:friendly'))).toBe(false);
    });

    it('fails when a live war-edge faction side is missing a same-faction sector owner even if the physical edge exists', () => {
        const state = {
            meta: { turn: 40 },
            military: {
                formations: {},
                war_front_edges_osid: [{
                    edge_id: 'op:test:hrhb_front__op:test:rs_front',
                    a: 'op:test:hrhb_front',
                    b: 'op:test:rs_front',
                    side_a: 'HRHB',
                    side_b: 'RS',
                }],
                corps_front_sectors: {
                    'sector:vrs_1st_krajina:0': {
                        sector_id: 'sector:vrs_1st_krajina:0',
                        corps_id: 'vrs_1st_krajina',
                        faction: 'RS',
                        edge_ids: ['op:test:hrhb_front__op:test:rs_front'],
                        assigned_brigade_ids: [],
                        reserve_brigade_ids: [],
                        rear_brigade_ids: [],
                        territory_osids: ['op:test:rs_front'],
                        sub_segments: [],
                    },
                },
                unresolved_sector_brigades: [],
            },
        };

        expect(collectWarFrontSectorCoverageIssues(state)).toEqual({
            missing: ['HRHB::op:test:hrhb_front__op:test:rs_front'],
            extra: [],
        });

        const result = validateState(state, 'synthetic');
        expect(result.failures).toBeGreaterThanOrEqual(1);
        expect(result.lines.some((line) => line.includes('War-Front Faction-Side Coverage'))).toBe(true);
        expect(result.lines.some((line) => line.includes('war-front faction-side missing from sector layer: HRHB::op:test:hrhb_front__op:test:rs_front'))).toBe(true);
    });

    // §129 SECTOR-REKEY-RELIEF-PENDING (orchestrator 2026-11-30; lane B s52 probe of rsv1 hist t188):
    // a reconstituted brigade re-keys an isolated pocket into another corps's new, empty sector, and
    // that corps orders relief the same turn (Engine Invariant 14.9: no holder can arrive in the turn
    // a sector appears). SE7E-h already exempts the Empty Contested check; Undefended Front
    // Subsegments and Adjacent Uncontested now apply the same test, narrowed: the relieving brigade
    // belongs to the sector's own corps, its order or transit is live in the save, and it was issued
    // no more than 2 turns before the save's turn (read from brigade_temporal_log.jsonl).
    describe('§129 relief pending (same corps, live, fresh)', () => {
        const TURN = 40;
        const row = (brigade_id: string, turn: number, mv_destinations: string[] | null) => ({ brigade_id, turn, mv_destinations });
        const evidenceWith = (rows: any[]) => ({ previous_turn: TURN - 1, previous_turn_rows: [], destroyed_brigades: [], recent_turn_rows: rows });

        function rekeyedState() {
            const state: any = makeEmptyRecipientWithDonorState();
            // An enemy brigade faces the empty recipient front, so Adjacent Uncontested fires too.
            state.military.formations.rbih_x = makeBrigade('rbih_x', { faction: 'RBiH', corps_id: 'arbih_5th_corps', location_osid: 'op:test:enemy_b' });
            return state;
        }
        const orderedFrom = (brigade: string) => {
            const state = rekeyedState();
            state.military.brigade_movement_orders = { [brigade]: { destination_sids: ['op:test:recipient_front'], owner: 'bot_discretionary', stance: 'column' } };
            return state;
        };

        it('the unrelieved shape still FAILs both checks (no order)', () => {
            const state = rekeyedState();
            const ev = evidenceWith([]);
            expect(collectUndefendedFrontSubsegmentIssues(state, ev).missed_reinforcement).toHaveLength(1);
            expect(collectUndefendedFrontSubsegmentIssues(state, ev).relief_pending).toEqual([]);
            expect(collectAdjacentUncontestedTerritoryIssues(state, ev).missed_defender.map((i) => i.osid)).toEqual(['op:test:recipient_front']);
            expect(collectAdjacentUncontestedTerritoryIssues(state, ev).relief_pending).toEqual([]);
            expect(validateState(state, 'synthetic', ev).failures).toBeGreaterThanOrEqual(2);
        });

        it('rsv1 t188 shape: a same-corps relief ordered THIS turn is reported as pending, not failed', () => {
            const state = orderedFrom('donor_a');
            const ev = evidenceWith([row('donor_a', TURN - 1, null), row('donor_a', TURN, ['op:test:recipient_front'])]);
            const sub = collectUndefendedFrontSubsegmentIssues(state, ev);
            expect(sub.missed_reinforcement).toEqual([]);
            expect(sub.relief_pending).toEqual([expect.objectContaining({
                sector: 'sector:vrs_drina:1', sub_segment_id: 'subseg:sector:vrs_drina:1:0',
                relieving_brigade_ids: ['donor_a'], order_ages: [0],
            })]);
            const adj = collectAdjacentUncontestedTerritoryIssues(state, ev);
            expect(adj.missed_defender).toEqual([]);
            expect(adj.relief_pending).toEqual([expect.objectContaining({
                osid: 'op:test:recipient_front', enemy_osid: 'op:test:enemy_b', relieving_brigade_ids: ['donor_a'], order_ages: [0],
            })]);
            const result = validateState(state, 'synthetic', ev);
            expect(result.lines.some((l) => l.includes('remains gap=true') && l.includes('legal donor(s) available'))).toBe(false);
            expect(result.lines.some((l) => l.includes('has no local defender'))).toBe(false);
            expect(result.lines.filter((l) => l.includes('relief pending') && l.includes('§129'))).toHaveLength(2);
        });

        it('an in-transit march issued 2 turns ago is still fresh; 3 turns ago is stale and FAILs', () => {
            const transit = (state: any) => {
                state.military.brigade_movement_state = { donor_a: { status: 'in_transit', destination_sids: ['op:test:recipient_front'], path: ['op:test:donor_front', 'op:test:recipient_front'], turns_remaining: 1 } };
                return state;
            };
            const fresh = evidenceWith([row('donor_a', 37, null), row('donor_a', 38, ['op:test:recipient_front']), row('donor_a', 39, ['op:test:recipient_front']), row('donor_a', 40, ['op:test:recipient_front'])]);
            expect(collectUndefendedFrontSubsegmentIssues(transit(rekeyedState()), fresh).relief_pending[0]).toEqual(expect.objectContaining({ order_ages: [2] }));
            expect(collectAdjacentUncontestedTerritoryIssues(transit(rekeyedState()), fresh).missed_defender).toEqual([]);

            const stale = evidenceWith([37, 38, 39, 40].map((t) => row('donor_a', t, ['op:test:recipient_front'])));
            const sub = collectUndefendedFrontSubsegmentIssues(transit(rekeyedState()), stale);
            expect(sub.relief_pending).toEqual([]);
            expect(sub.missed_reinforcement).toEqual([expect.objectContaining({ relief_not_credited: [{ brigade_id: 'donor_a', reason: 'stale (ordered 3+ turns before t40)' }] })]);
            expect(collectAdjacentUncontestedTerritoryIssues(transit(rekeyedState()), stale).missed_defender).toHaveLength(1);
            const result = validateState(transit(rekeyedState()), 'synthetic', stale);
            expect(result.failures).toBeGreaterThanOrEqual(2);
            expect(result.lines.some((l) => l.includes('not credited') && l.includes('stale'))).toBe(true);
        });

        it('Codex #928: after a resume (no log rows before the march) the order age is unknown, never fresh', () => {
            // The resumed log starts at t39: the march shows on t39-t40, but t38 has no rows at all.
            const resumed = evidenceWith([row('donor_a', 39, ['op:test:recipient_front']), row('donor_a', 40, ['op:test:recipient_front'])]);
            const sub = collectUndefendedFrontSubsegmentIssues(orderedFrom('donor_a'), resumed);
            expect(sub.relief_pending).toEqual([]);
            expect(sub.missed_reinforcement).toEqual([expect.objectContaining({
                relief_not_credited: [{ brigade_id: 'donor_a', reason: 'order age unknown (no brigade_temporal_log.jsonl rows for t38; the march may predate a resume)' }],
            })]);
            expect(collectAdjacentUncontestedTerritoryIssues(orderedFrom('donor_a'), resumed).missed_defender).toHaveLength(1);

            // Control: t38 is logged (another brigade has a row) and donor_a has none there, so the march began
            // at t39 and is credited at age 1, as before.
            const logged = evidenceWith([row('other', 38, null), ...resumed.recent_turn_rows]);
            expect(collectUndefendedFrontSubsegmentIssues(orderedFrom('donor_a'), logged).relief_pending[0]).toEqual(expect.objectContaining({ order_ages: [1] }));
        });

        it("another corps's order never exempts the sector", () => {
            const state = orderedFrom('other_corps');
            state.military.formations.other_corps = makeBrigade('other_corps', { corps_id: 'vrs_herzegovina', location_osid: 'op:test:donor_front' });
            const ev = evidenceWith([row('other_corps', TURN, ['op:test:recipient_front'])]);
            expect(collectUndefendedFrontSubsegmentIssues(state, ev).relief_pending).toEqual([]);
            expect(collectUndefendedFrontSubsegmentIssues(state, ev).missed_reinforcement).toHaveLength(1);
            expect(collectAdjacentUncontestedTerritoryIssues(state, ev).relief_pending).toEqual([]);
            expect(collectAdjacentUncontestedTerritoryIssues(state, ev).missed_defender).toHaveLength(1);
        });

        it('without run evidence (a bare save) the order age is unknown and nothing is exempted', () => {
            const state = orderedFrom('donor_a');
            expect(collectUndefendedFrontSubsegmentIssues(state).relief_pending).toEqual([]);
            expect(collectUndefendedFrontSubsegmentIssues(state).missed_reinforcement).toEqual([
                expect.objectContaining({ relief_not_credited: [{ brigade_id: 'donor_a', reason: 'order age unknown (no brigade_temporal_log.jsonl rows)' }] }),
            ]);
            expect(collectAdjacentUncontestedTerritoryIssues(state).missed_defender).toHaveLength(1);
            // An order whose save-turn row is missing from the log is not credited either.
            const noRow = evidenceWith([row('donor_a', TURN - 1, ['op:test:recipient_front'])]);
            expect(collectUndefendedFrontSubsegmentIssues(state, noRow).relief_pending).toEqual([]);
        });

        it('loadVacateEvidence keeps the temporal rows back to the relief horizon (latency 2 + max ETA 30 + 1 = 33 turns)', () => {
            const os = require('node:os');
            const fs = require('node:fs');
            const path = require('node:path');
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'awwv-relief-age-'));
            try {
                const rows = Array.from({ length: 40 }, (_, i) => row('donor_a', i + 1, null));
                fs.writeFileSync(path.join(dir, 'brigade_temporal_log.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
                const ev = loadVacateEvidence(dir, 40);
                expect(ev.recent_turn_rows.map((r: any) => r.turn)).toEqual(Array.from({ length: 34 }, (_, i) => i + 7));
                expect(ev.previous_turn_rows.map((r: any) => r.turn)).toEqual([39]);
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        });

        // RELIEF-IN-TRANSIT (c3, ruling §162): the engine issues no second relief while one is under
        // way (`hasPendingReliefForTargets`), so a same-corps relief is credited while its order age
        // is within latency 2 + the march's own ETA (friendly hops from where the brigade stood when
        // the march began to the nearest target cell; columns move one hop per turn). A transit whose
        // remaining turns overrun that window, or an order past it, is stalled and still FAILs. With
        // no start position or no friendly path the window is the old 2 turns, never looser.
        describe('c3: the pending window follows the march ETA', () => {
            const at = (brigade_id: string, turn: number, location_osid: string, heading: boolean) => ({
                brigade_id, turn, location_osid, mv_destinations: heading ? ['op:test:recipient_front'] : null,
            });
            // A 3-hop approach: far - mid - donor_front - recipient_front.
            function farState(turnsRemaining: number | null) {
                const state: any = rekeyedState();
                state.__contact_graph_edges.push({ a: 'op:test:far', b: 'op:test:mid' }, { a: 'op:test:mid', b: 'op:test:donor_front' });
                state.political.political_controllers['op:test:far'] = 'RS';
                state.political.political_controllers['op:test:mid'] = 'RS';
                state.military.formations.donor_a.location_osid = 'op:test:far';
                if (turnsRemaining == null) {
                    state.military.brigade_movement_orders = { donor_a: { destination_sids: ['op:test:recipient_front'], owner: 'bot_discretionary', stance: 'column' } };
                } else {
                    state.military.brigade_movement_state = { donor_a: {
                        status: 'in_transit', stance: 'column', destination_sids: ['op:test:recipient_front'],
                        path: ['op:test:far', 'op:test:mid', 'op:test:donor_front', 'op:test:recipient_front'], turns_remaining: turnsRemaining,
                    } };
                }
                return state;
            }
            const run = (from: number, start: string) => evidenceWith([
                at('donor_a', from - 1, start, false),
                ...Array.from({ length: TURN - from + 1 }, (_, i) => at('donor_a', from + i, start, true)),
            ]);

            it('credits a slow but live 3-hop march ordered 4 turns ago (window 5)', () => {
                const ev = run(36, 'op:test:far');
                const sub = collectUndefendedFrontSubsegmentIssues(farState(2), ev);
                expect(sub.missed_reinforcement).toEqual([]);
                expect(sub.relief_pending).toEqual([expect.objectContaining({ relieving_brigade_ids: ['donor_a'], order_ages: [4] })]);
                expect(collectAdjacentUncontestedTerritoryIssues(farState(2), ev).missed_defender).toEqual([]);
                const result = validateState(farState(2), 'synthetic', ev);
                expect(result.lines.some((l) => l.includes('remains gap=true') && l.includes('legal donor(s) available'))).toBe(false);
            });

            it('a 1-hop march ordered 6 turns ago is stalled (window 3) and FAILs', () => {
                const state = rekeyedState();
                state.military.brigade_movement_orders = { donor_a: { destination_sids: ['op:test:recipient_front'], owner: 'bot_discretionary', stance: 'column' } };
                const ev = run(34, 'op:test:donor_front');
                const sub = collectUndefendedFrontSubsegmentIssues(state, ev);
                expect(sub.relief_pending).toEqual([]);
                expect(sub.missed_reinforcement).toEqual([expect.objectContaining({ relief_not_credited: [{
                    brigade_id: 'donor_a', reason: 'stale (ordered 4+ turns before t40; window 3 = latency 2 + ETA 1)',
                }] })]);
            });

            it('a transit whose remaining turns overrun the window is stalled and FAILs', () => {
                const ev = run(36, 'op:test:far');
                const sub = collectUndefendedFrontSubsegmentIssues(farState(3), ev);
                expect(sub.relief_pending).toEqual([]);
                expect(sub.missed_reinforcement).toEqual([expect.objectContaining({ relief_not_credited: [{
                    brigade_id: 'donor_a', reason: 'stalled in transit (ordered 4 turns before t40, 3 turn(s) remaining; window 5 = latency 2 + ETA 3)',
                }] })]);
            });

            it('without a start position the window stays 2 turns', () => {
                const ev = evidenceWith([36, 37, 38, 39, 40].map((t) => row('donor_a', t, ['op:test:recipient_front'])));
                const sub = collectUndefendedFrontSubsegmentIssues(farState(2), ev);
                expect(sub.relief_pending).toEqual([]);
                expect(sub.missed_reinforcement[0].relief_not_credited).toEqual([{ brigade_id: 'donor_a', reason: 'stale (ordered 3+ turns before t40)' }]);
            });

            it('a bare save credits nothing, and another corps is never credited', () => {
                expect(collectUndefendedFrontSubsegmentIssues(farState(2)).relief_pending).toEqual([]);
                const state = farState(2);
                state.military.formations.donor_a.corps_id = 'vrs_herzegovina';
                expect(collectUndefendedFrontSubsegmentIssues(state, run(36, 'op:test:far')).relief_pending).toEqual([]);
            });

            it('a march older than the horizon is never credited', () => {
                const ev = evidenceWith(Array.from({ length: TURN }, (_, i) => at('donor_a', i + 1, 'op:test:far', true)));
                expect(collectUndefendedFrontSubsegmentIssues(farState(2), ev).relief_pending).toEqual([]);
            });

            // c3 follow-up (seats sector-expert + scenario-harness-engineer): the fresh-flip exemption
            // (EI 14.9, relief due next turn) is denied only by an own donor the engine could use. A
            // brigade under a movement order, or whose movement state is not `deployed`, is never an
            // engine relief donor (decide.ts `eligible`), so it does not deny it. pl2 emer w167: Mistral's
            // captures opened the Drvar front after the commander's pass, and the own reserve (5th
            // Glamoc) was in transit elsewhere.
            function freshFlipWithOwnReserve(moving: 'transit' | 'order' | 'none', flip = true) {
                const state: any = makeEmptyRecipientWithDonorState();
                state.military.formations.own_reserve = makeBrigade('own_reserve', {
                    location_osid: 'op:test:donor_front', home_osid: 'op:test:donor_front',
                    assignment: { kind: 'sector', sector_id: 'sector:vrs_drina:1', role: 'reserve' },
                });
                state.military.corps_front_sectors['sector:vrs_drina:1'].reserve_brigade_ids = ['own_reserve'];
                if (moving === 'transit') {
                    state.military.brigade_movement_state = { own_reserve: { status: 'in_transit', stance: 'column', destination_sids: ['op:test:elsewhere'], turns_remaining: 2 } };
                } else if (moving === 'order') {
                    state.military.brigade_movement_orders = { own_reserve: { destination_sids: ['op:test:elsewhere'], stance: 'column' } };
                }
                if (flip) state.political.control_events = [{ turn: TURN, settlement_id: 'op:test:recipient_front', from: 'RBiH', to: 'RS' }];
                return state;
            }

            it('a fresh flip whose only own donor is in transit elsewhere is a fresh gap', () => {
                const sub = collectUndefendedFrontSubsegmentIssues(freshFlipWithOwnReserve('transit'), evidenceWith([]));
                expect(sub.missed_reinforcement).toEqual([]);
                expect(sub.fresh_gap).toEqual([expect.objectContaining({ sub_segment_id: 'subseg:sector:vrs_drina:1:0' })]);
            });

            it('an own donor with only a movement order counts as moving', () => {
                const sub = collectUndefendedFrontSubsegmentIssues(freshFlipWithOwnReserve('order'), evidenceWith([]));
                expect(sub.missed_reinforcement).toEqual([]);
                expect(sub.fresh_gap).toHaveLength(1);
            });

            it('a fresh flip with a free (deployed) own donor still FAILs', () => {
                const sub = collectUndefendedFrontSubsegmentIssues(freshFlipWithOwnReserve('none'), evidenceWith([]));
                expect(sub.fresh_gap).toEqual([]);
                expect(sub.missed_reinforcement).toHaveLength(1);
            });

            it('a moving own donor without a fresh flip still FAILs', () => {
                const sub = collectUndefendedFrontSubsegmentIssues(freshFlipWithOwnReserve('transit', false), evidenceWith([]));
                expect(sub.fresh_gap).toEqual([]);
                expect(sub.missed_reinforcement).toHaveLength(1);
            });

            it('the max ETA equals the engine relief reach bound', async () => {
                const { TRUTHFUL_SECTOR_REACHABILITY_MAX_HOPS } = await import('../src/sim/combat/brigade_assignment.js');
                expect(require('../tools/validate_run_consistency.cjs').RELIEF_MARCH_MAX_ETA_TURNS).toBe(TRUTHFUL_SECTOR_REACHABILITY_MAX_HOPS);
            });
        });
    });
});
