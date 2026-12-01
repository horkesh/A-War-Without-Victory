import { describe, expect, it } from 'vitest';

import { computeEmptySectorReliefReassignments } from '../../src/sim/combat/commander/decide.js';

function makeSector(
    sectorId: string,
    frontOsid: string,
    buckets: { assigned?: string[]; reserve?: string[]; rear?: string[] } = {},
) {
    return {
        sector_id: sectorId,
        corps_id: 'test_corps',
        faction: 'RBiH',
        edge_ids: [`${frontOsid}__enemy`],
        length_edges: 1,
        territory_osids: [frontOsid],
        assigned_brigade_ids: buckets.assigned ?? [],
        reserve_brigade_ids: buckets.reserve ?? [],
        rear_brigade_ids: buckets.rear ?? [],
        sub_segments: [{
            sub_segment_id: `${sectorId}:sub`,
            edge_ids: [`${frontOsid}__enemy`],
            friendly_osids: [frontOsid],
            enemy_osids: [`${frontOsid}:enemy`],
            primary_brigade_ids: buckets.assigned ?? [],
            length_edges: 1,
        }],
        density: 0,
        threat_ratio: 2,
        defensive_power: 0,
        sector_stance: 'defend',
        stance_source: 'bot',
    };
}

function makeBriefing(options: {
    enclave?: boolean;
    donorPosture?: string;
    homeDefense?: boolean;
    movementStatus?: 'deployed' | 'packing' | 'in_transit' | 'unpacking';
} = {}) {
    const chain = ['op:test:rear', 'op:test:a', 'op:test:b', 'op:test:c', 'op:test:front'];
    const adjacency = new Map<string, string[]>();
    for (let index = 0; index < chain.length - 1; index++) {
        const left = chain[index]!;
        const right = chain[index + 1]!;
        adjacency.set(left, [...(adjacency.get(left) ?? []), right]);
        adjacency.set(right, [...(adjacency.get(right) ?? []), left]);
    }
    const donor = {
        id: 'relief_brigade',
        name: 'Relief Brigade',
        kind: 'brigade',
        faction: 'RBiH',
        corps_id: 'test_corps',
        status: 'active',
        readiness: 'active',
        created_turn: 0,
        assignment: null,
        location_osid: 'op:test:rear',
        home_osid: options.enclave ? 'op:gorazde:ustipraca_2' : 'op:test:rear',
        posture: options.donorPosture ?? 'hold',
        home_defense_active: options.homeDefense ?? false,
        tags: options.enclave ? ['enclave'] : [],
    };
    const sectors = [
        makeSector('sector:test:donor', 'op:test:rear', { rear: [donor.id] }),
        makeSector('sector:test:empty', 'op:test:front'),
    ];
    const state = {
        meta: { turn: 12 },
        military: {
            formations: { [donor.id]: donor },
            corps_front_sectors: Object.fromEntries(sectors.map((sector) => [sector.sector_id, sector])),
            corps_command: {},
            brigade_movement_orders: {},
            brigade_movement_state: options.movementStatus
                ? { [donor.id]: { status: options.movementStatus } }
                : {},
            brigade_posture_orders: [],
        },
    };
    return {
        corps_id: 'test_corps',
        faction: 'RBiH',
        turn: 12,
        sectors,
        brigades: [donor],
        state_ref: state,
        must_hold_osids: [],
        spatial: {
            adjacency,
            friendlyOsidsByFaction: new Map([['RBiH', new Set(chain)]]),
            componentsByFaction: new Map(),
        },
    } as any;
}

describe('empty-sector relief reassignment', () => {
    it('emits strategic intent for a distant rear donor without moving it', () => {
        const briefing = makeBriefing({ homeDefense: true, movementStatus: 'deployed' });
        const before = structuredClone(briefing.state_ref.military.formations.relief_brigade);

        const result = computeEmptySectorReliefReassignments(briefing);

        expect(result).toEqual([{
            brigade_id: 'relief_brigade',
            to_sector_id: 'sector:test:empty',
            reason: 'empty front sector requires corps relief',
        }]);
        expect(briefing.state_ref.military.formations.relief_brigade).toEqual(before);
    });

    it('does not send an enclave-locked formation outside its enclave', () => {
        const briefing = makeBriefing({ enclave: true });

        expect(computeEmptySectorReliefReassignments(briefing)).toEqual([]);
    });

    it('takes a dug-in donor when it is the only legal one (package P2 step 1: moving forfeits dig-in)', () => {
        const briefing = makeBriefing({ donorPosture: 'dig_in' });

        expect(computeEmptySectorReliefReassignments(briefing).map((r) => r.brigade_id)).toEqual(['relief_brigade']);
    });

    it('does not issue competing intent for a donor already in transit', () => {
        const briefing = makeBriefing({ movementStatus: 'in_transit' });

        expect(computeEmptySectorReliefReassignments(briefing)).toEqual([]);
    });

    it('emits intent for a plain legal rear donor', () => {
        const briefing = makeBriefing();
        const donor = briefing.state_ref.military.formations.relief_brigade;
        const before = structuredClone(donor);

        expect(computeEmptySectorReliefReassignments(briefing)).toEqual([{
            brigade_id: 'relief_brigade',
            to_sector_id: 'sector:test:empty',
            reason: 'empty front sector requires corps relief',
        }]);
        expect(donor).toEqual(before);
    });

    it('does not issue intent for a donor with a manual movement order', () => {
        const briefing = makeBriefing();
        briefing.state_ref.military.brigade_movement_orders = {
            relief_brigade: { destination_sids: ['op:test:b'], stance: 'column' },
        };

        expect(computeEmptySectorReliefReassignments(briefing)).toEqual([]);
        expect(briefing.state_ref.military.formations.relief_brigade.location_osid)
            .toBe('op:test:rear');
    });

    it('takes a donor with a pending dig-in order when it is the only legal one, as intent only', () => {
        const briefing = makeBriefing();
        briefing.state_ref.military.brigade_posture_orders = [
            { brigade_id: 'relief_brigade', posture: 'dig_in' },
        ];

        expect(computeEmptySectorReliefReassignments(briefing).map((r) => r.brigade_id)).toEqual(['relief_brigade']);
        expect(briefing.state_ref.military.formations.relief_brigade.location_osid)
            .toBe('op:test:rear');
    });

    it('does not issue intent for an active-operation participant', () => {
        const briefing = makeBriefing();
        briefing.state_ref.military.corps_command = {
            test_corps: {
                active_operations: [{
                    type: 'attack',
                    phase: 'execution',
                    participating_brigades: ['relief_brigade'],
                }],
            },
        };

        expect(computeEmptySectorReliefReassignments(briefing)).toEqual([]);
        expect(briefing.state_ref.military.formations.relief_brigade.location_osid)
            .toBe('op:test:rear');
    });

    it('does not issue intent for an elite-loaned donor', () => {
        const briefing = makeBriefing();
        briefing.state_ref.military.formations.relief_brigade.elite_loan_state = {
            on_loan: true,
            loaned_to_corps: 'other_corps',
            loan_start_turn: 1,
        };

        expect(computeEmptySectorReliefReassignments(briefing)).toEqual([]);
        expect(briefing.state_ref.military.formations.relief_brigade.location_osid)
            .toBe('op:test:rear');
    });

    it('does not issue intent for a line donor that is only at its own floor', () => {
        const briefing = makeBriefing();
        const donorSector = briefing.sectors.find(
            (sector: { sector_id: string }) => sector.sector_id === 'sector:test:donor',
        );
        donorSector.rear_brigade_ids = [];
        donorSector.assigned_brigade_ids = ['relief_brigade'];
        donorSector.length_edges = 8;
        donorSector.threat_ratio = 100;

        expect(computeEmptySectorReliefReassignments(briefing)).toEqual([]);
        expect(briefing.state_ref.military.formations.relief_brigade.location_osid)
            .toBe('op:test:rear');
    });

    it('emits intent for a line donor above its own floor and below the pressure threshold', () => {
        const briefing = makeBriefing();
        const rear2 = 'op:test:rear_2';
        briefing.spatial.adjacency.set(rear2, ['op:test:rear']);
        briefing.spatial.adjacency.set('op:test:rear', [
            ...(briefing.spatial.adjacency.get('op:test:rear') ?? []),
            rear2,
        ]);
        briefing.spatial.friendlyOsidsByFaction.get('RBiH')!.add(rear2);

        const second = structuredClone(
            briefing.state_ref.military.formations.relief_brigade,
        );
        second.id = 'brig_second';
        second.name = 'brig_second';
        second.location_osid = rear2;
        second.home_osid = rear2;
        briefing.state_ref.military.formations.brig_second = second;
        briefing.brigades.push(second);

        const donorSector = briefing.sectors.find(
            (sector: { sector_id: string }) => sector.sector_id === 'sector:test:donor',
        );
        donorSector.rear_brigade_ids = [];
        donorSector.assigned_brigade_ids = ['relief_brigade', 'brig_second'];
        donorSector.length_edges = 8;
        donorSector.threat_ratio = 100;

        expect(computeEmptySectorReliefReassignments(briefing)).toEqual([{
            brigade_id: 'relief_brigade',
            to_sector_id: 'sector:test:empty',
            reason: 'empty front sector requires corps relief',
        }]);
    });

    it('does not issue intent when the only friendly route is hostile', () => {
        const briefing = makeBriefing();
        briefing.spatial.friendlyOsidsByFaction.get('RBiH')!.delete('op:test:b');

        expect(computeEmptySectorReliefReassignments(briefing)).toEqual([]);
        expect(briefing.state_ref.military.formations.relief_brigade.location_osid)
            .toBe('op:test:rear');
    });

    describe('SE7E: a frontless sector that still lists its own reserve/rear', () => {
        // Chain: rear - a - b - c - front (empty sector's front). A deeper node hangs off rear.
        // Construction's zero-assigned rescue reaches 3 hops and skips dug-in brigades; the bot
        // sector march moves assigned and reserve brigades only. Before SE7E a frontless sector
        // that listed any own reserve/rear was not "truly empty", so T1 never acted and an
        // eligible own rear brigade beyond 3 hops never moved.
        function addDeepNode(briefing: any, osid: string) {
            briefing.spatial.adjacency.set(osid, ['op:test:rear']);
            briefing.spatial.adjacency.set('op:test:rear', [
                ...(briefing.spatial.adjacency.get('op:test:rear') ?? []),
                osid,
            ]);
            briefing.spatial.friendlyOsidsByFaction.get('RBiH')!.add(osid);
        }
        function addOwn(
            briefing: any,
            id: string,
            locationOsid: string,
            bucket: 'rear' | 'reserve',
            posture = 'defend',
        ) {
            const own = structuredClone(briefing.state_ref.military.formations.relief_brigade);
            own.id = id;
            own.name = id;
            own.location_osid = locationOsid;
            own.home_osid = locationOsid;
            own.posture = posture;
            briefing.state_ref.military.formations[id] = own;
            briefing.brigades.push(own);
            const empty = briefing.sectors.find(
                (sector: { sector_id: string }) => sector.sector_id === 'sector:test:empty',
            );
            const key = bucket === 'rear' ? 'rear_brigade_ids' : 'reserve_brigade_ids';
            empty[key] = [...(empty[key] ?? []), id];
            return own;
        }
        const relief = (brigadeId: string, sectorId = 'sector:test:empty') => ({
            brigade_id: brigadeId,
            to_sector_id: sectorId,
            reason: 'empty front sector requires corps relief',
        });

        it('commits its own eligible rear brigade beyond the construction radius, not a closer sibling', () => {
            const briefing = makeBriefing();
            // Sibling rear donor at op:test:rear: 4 hops. Own rear at op:test:deep: 5 hops.
            addDeepNode(briefing, 'op:test:deep');
            const own = addOwn(briefing, 'own_far_rear', 'op:test:deep', 'rear');
            const before = structuredClone(own);

            expect(computeEmptySectorReliefReassignments(briefing)).toEqual([relief('own_far_rear')]);
            expect(own).toEqual(before); // intent only: no location or posture write
        });

        it('commits its own rear when its own reserve is dug in', () => {
            const briefing = makeBriefing();
            addOwn(briefing, 'own_dug_in_reserve', 'op:test:c', 'reserve', 'dig_in');
            addOwn(briefing, 'own_rear', 'op:test:a', 'rear');

            expect(computeEmptySectorReliefReassignments(briefing)).toEqual([relief('own_rear')]);
        });

        it('leaves a sector with an eligible own reserve to the reserve sector march', () => {
            const briefing = makeBriefing();
            addOwn(briefing, 'own_reserve', 'op:test:c', 'reserve');
            addOwn(briefing, 'own_rear', 'op:test:a', 'rear');

            expect(computeEmptySectorReliefReassignments(briefing)).toEqual([]);
        });

        it('commits its own dug-in rear rather than borrowing a sibling (dug-in donors are legal)', () => {
            const briefing = makeBriefing();
            const own = addOwn(briefing, 'own_dug_in_rear', 'op:test:c', 'rear', 'dig_in');
            const ownBefore = structuredClone(own);

            expect(computeEmptySectorReliefReassignments(briefing)).toEqual([relief('own_dug_in_rear')]);
            expect(own).toEqual(ownBefore); // intent only: no location or posture write
        });

        it('breaks a tie between equal own rear brigades by formation id', () => {
            const briefing = makeBriefing();
            addOwn(briefing, 'own_zulu', 'op:test:b', 'rear');
            addOwn(briefing, 'own_alpha', 'op:test:b', 'rear');

            expect(computeEmptySectorReliefReassignments(briefing)).toEqual([relief('own_alpha')]);
        });

        it('leaves a sector with a front brigade alone, whatever its reserve/rear lists say', () => {
            const briefing = makeBriefing();
            addOwn(briefing, 'own_rear', 'op:test:a', 'rear');
            const empty = briefing.sectors.find(
                (sector: { sector_id: string }) => sector.sector_id === 'sector:test:empty',
            );
            empty.assigned_brigade_ids = ['line_holder'];

            expect(computeEmptySectorReliefReassignments(briefing)).toEqual([]);
        });

        it('skips a frontless sector whose own rear brigade already stands on its front', () => {
            const briefing = makeBriefing();
            addOwn(briefing, 'own_on_front', 'op:test:front', 'rear');

            // Held in fact; only the buckets lag. No relief, and no sibling is borrowed.
            expect(computeEmptySectorReliefReassignments(briefing)).toEqual([]);
        });

        // A second, fully empty sector on the same front (no own pool).
        function addFullyEmpty(briefing: any, sectorId: string, threat = 2) {
            const other = structuredClone(
                briefing.sectors.find((s: { sector_id: string }) => s.sector_id === 'sector:test:empty'),
            );
            other.sector_id = sectorId;
            other.reserve_brigade_ids = [];
            other.rear_brigade_ids = [];
            other.threat_ratio = threat;
            other.sub_segments[0].sub_segment_id = `${sectorId}:sub`;
            briefing.sectors.push(other);
        }

        it('is additive: a sector with no own pool keeps first call, even on the frontless sector\'s rear', () => {
            // The frontless sector sorts first (higher threat), but the fully empty sector is
            // served first, exactly as before SE7E. Its nearest legal donor is the frontless
            // sector's own rear (2 hops; the sibling donor is 4), so it takes it and the
            // frontless sector, with no free own rear left, waits.
            const briefing = makeBriefing();
            addOwn(briefing, 'own_rear', 'op:test:b', 'rear');
            briefing.sectors.find((s: { sector_id: string }) => s.sector_id === 'sector:test:empty')
                .threat_ratio = 5;
            addFullyEmpty(briefing, 'sector:test:empty_2', 2);

            expect(computeEmptySectorReliefReassignments(briefing)).toEqual([
                relief('own_rear', 'sector:test:empty_2'),
            ]);
        });

        it('commits a free own rear after the fully empty sector is served, never reusing a donor', () => {
            // Own rear 5 hops out, sibling donor 4 hops: the fully empty sector takes the sibling,
            // and the frontless sector then commits its own (still free) rear.
            const briefing = makeBriefing();
            addDeepNode(briefing, 'op:test:deep');
            addOwn(briefing, 'own_far_rear', 'op:test:deep', 'rear');
            addFullyEmpty(briefing, 'sector:test:empty_2');

            expect(computeEmptySectorReliefReassignments(briefing)).toEqual([
                relief('relief_brigade', 'sector:test:empty_2'),
                relief('own_far_rear'),
            ]);
        });

        // RELIEF-IN-TRANSIT (c1a, ruling §162): a frontless sector whose every listed own reserve
        // and rear brigade is moving elsewhere (a movement order, or a movement state that is not
        // `deployed`) can never commit its own pool this pass. It is served by the general rule,
        // exactly as a sector with no own pool (vrs_2nd_krajina:0, w167-171: the 5th Glamoc and
        // 7th Krajina marched to another sector while 5 line brigades held 3 quiet edges).
        const marchElsewhere = (briefing: any, id: string, how: 'order' | 'transit') => {
            if (how === 'order') {
                briefing.state_ref.military.brigade_movement_orders[id] = {
                    destination_sids: ['op:test:elsewhere'], stance: 'column',
                };
            } else {
                briefing.state_ref.military.brigade_movement_state[id] = {
                    status: 'in_transit', stance: 'column', destination_sids: ['op:test:elsewhere'], turns_remaining: 2,
                };
            }
        };

        it('c1a: borrows a legal sibling donor when every own reserve and rear brigade is moving elsewhere', () => {
            const briefing = makeBriefing();
            addOwn(briefing, 'own_reserve', 'op:test:c', 'reserve');
            addOwn(briefing, 'own_rear', 'op:test:a', 'rear');
            marchElsewhere(briefing, 'own_reserve', 'transit');
            marchElsewhere(briefing, 'own_rear', 'order');

            expect(computeEmptySectorReliefReassignments(briefing)).toEqual([relief('relief_brigade')]);
        });

        it('c1a: borrows a surplus sibling line brigade when the own pool is moving', () => {
            const briefing = makeBriefing();
            addOwn(briefing, 'own_rear', 'op:test:a', 'rear');
            marchElsewhere(briefing, 'own_rear', 'transit');
            const second = structuredClone(briefing.state_ref.military.formations.relief_brigade);
            second.id = 'brig_second';
            briefing.state_ref.military.formations.brig_second = second;
            briefing.brigades.push(second);
            const donorSector = briefing.sectors.find((s: { sector_id: string }) => s.sector_id === 'sector:test:donor');
            donorSector.rear_brigade_ids = [];
            donorSector.assigned_brigade_ids = ['brig_second', 'relief_brigade'];
            donorSector.length_edges = 8;
            donorSector.threat_ratio = 100;

            expect(computeEmptySectorReliefReassignments(briefing)).toEqual([relief('brig_second')]);
        });

        it('c1a: never takes a sibling line brigade at its own floor, even when the own pool is moving', () => {
            const briefing = makeBriefing();
            addOwn(briefing, 'own_rear', 'op:test:a', 'rear');
            marchElsewhere(briefing, 'own_rear', 'transit');
            const donorSector = briefing.sectors.find((s: { sector_id: string }) => s.sector_id === 'sector:test:donor');
            donorSector.rear_brigade_ids = [];
            donorSector.assigned_brigade_ids = ['relief_brigade'];
            donorSector.length_edges = 8;
            donorSector.threat_ratio = 100;

            expect(computeEmptySectorReliefReassignments(briefing)).toEqual([]);
        });

        it('c1a: commits a free own rear when only the own reserve is moving', () => {
            const briefing = makeBriefing();
            addOwn(briefing, 'own_reserve', 'op:test:c', 'reserve');
            addOwn(briefing, 'own_rear', 'op:test:b', 'rear');
            marchElsewhere(briefing, 'own_reserve', 'order');

            expect(computeEmptySectorReliefReassignments(briefing)).toEqual([relief('own_rear')]);
        });

        it('c1a: still waits when an own pool brigade is disrupted rather than moving', () => {
            const briefing = makeBriefing();
            addOwn(briefing, 'own_reserve', 'op:test:c', 'reserve');
            const rear = addOwn(briefing, 'own_rear', 'op:test:a', 'rear');
            marchElsewhere(briefing, 'own_reserve', 'transit');
            rear.disrupted_turns = 2;

            expect(computeEmptySectorReliefReassignments(briefing)).toEqual([]);
        });

        it('c1a: still waits when its own rear was taken by a sector with no own pool this pass', () => {
            const briefing = makeBriefing();
            addOwn(briefing, 'own_reserve', 'op:test:c', 'reserve');
            addOwn(briefing, 'own_rear', 'op:test:b', 'rear');
            marchElsewhere(briefing, 'own_reserve', 'transit');
            briefing.sectors.find((s: { sector_id: string }) => s.sector_id === 'sector:test:empty').threat_ratio = 5;
            addFullyEmpty(briefing, 'sector:test:empty_2', 2);

            // The fully empty sector keeps first call and takes the nearer own rear (2 hops; the
            // sibling is 4). The rear is reserved, not moving, so the frontless sector waits.
            expect(computeEmptySectorReliefReassignments(briefing)).toEqual([
                relief('own_rear', 'sector:test:empty_2'),
            ]);
        });

        it('c1a: issues no second relief while a march into its front is pending', () => {
            const briefing = makeBriefing();
            addOwn(briefing, 'own_rear', 'op:test:a', 'rear');
            marchElsewhere(briefing, 'own_rear', 'transit');
            const other = structuredClone(briefing.state_ref.military.formations.relief_brigade);
            other.id = 'marching_in';
            briefing.state_ref.military.formations.marching_in = other;
            briefing.brigades.push(other);
            briefing.state_ref.military.brigade_movement_state.marching_in = {
                status: 'in_transit', stance: 'column', destination_sids: ['op:test:front'], turns_remaining: 3,
            };

            expect(computeEmptySectorReliefReassignments(briefing)).toEqual([]);
        });
    });

    it('does not issue intent when the friendly route is disconnected', () => {
        const briefing = makeBriefing();
        briefing.spatial.adjacency.delete('op:test:b');

        expect(computeEmptySectorReliefReassignments(briefing)).toEqual([]);
        expect(briefing.state_ref.military.formations.relief_brigade.location_osid)
            .toBe('op:test:rear');
    });
});

// RELIEF-IN-TRANSIT (c2-iii, ruling §162): a committed relief whose target cells now belong to
// another corps's sector is not renewed. The corps has no frontless sector there, so nothing is
// owed; the correction step then ends the march (pl2 emer w174, 1st Drvar). Pinned, not changed.
describe('empty-sector relief: target cells re-keyed to another corps (c2-iii)', () => {
    it('does not renew a committed relief once its target front belongs to another corps', () => {
        const briefing = makeBriefing();
        const empty = briefing.sectors.find((s: { sector_id: string }) => s.sector_id === 'sector:test:empty');
        empty.corps_id = 'other_corps';
        empty.sector_id = 'sector:other_corps:4';
        empty.assigned_brigade_ids = ['other_1', 'other_2'];
        briefing.state_ref.military.corps_command = {
            test_corps: { directive: { sector_reassignment_orders: [{
                brigade_id: 'relief_brigade', to_sector_id: 'sector:test:empty', empty_sector_relief: true,
            }] } },
        };
        briefing.state_ref.military.brigade_movement_state = {
            relief_brigade: { status: 'in_transit', stance: 'column', destination_sids: ['op:test:front'], turns_remaining: 2 },
        };

        expect(computeEmptySectorReliefReassignments(briefing)).toEqual([]);
    });
});
