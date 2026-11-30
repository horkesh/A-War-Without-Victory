/**
 * INTEL-RESET (§85 fix (a), 2026-11-28): a capture that removes the enemy sector's lowest edge
 * changes that sector's stable key. The SE9 re-key then found no sector of the enemy corps holding
 * the old key's edge and dropped the record, so intel on the same enemy body, in contact with the
 * same own sector, restarted at the faction floor (measured: the 3rd Corps on Gornja Bočinja,
 * 1.0 at t163, ~0.07 at t165; again at t179 under Farz).
 *
 * The fix: an orphaned record (own key resolves, enemy key resolves to no sector of its corps)
 * goes to the current sector of the same enemy corps that faces the same own sector and holds
 * the ground the record observed. No new state.
 */
import { describe, expect, it } from 'vitest';

import { deriveSectorIntel, rekeySectorIntelToCurrentSectors, stableSectorKey } from '../src/sim/combat/sector_intel.js';
import type { CorpsFrontSector, GameState, SectorIntelRecord } from '../src/state/game_state.js';

const OWN = 'arbih_3rd_corps';
const OTHER_OWN = 'arbih_2nd_corps';
const ENEMY = 'vrs_1st_krajina';

// Real edge ids from the t164 case. Lexicographic order puts the banovici edges below the maglaj ones.
const E_BRIJESNICA = 'op:banovici:seona__op:lukavac:brijesnica_donja_2'; // the enemy min edge until t163
const E_VOZUCA = 'op:banovici:seona__op:zavidovici:vozuca_2'; // the enemy min edge from t164
const E_OWN_1 = 'op:maglaj:donja_bocinja_2__op:maglaj:lijesnica'; // the own min edge, unchanged
const E_OWN_2 = 'op:maglaj:gornja_bocinja__op:maglaj:cinovici';
const TARGET = 'op:maglaj:gornja_bocinja';

function sector(
    sectorId: string,
    corpsId: string,
    faction: string,
    edgeIds: string[],
    ground: string[],
    facing: string[] = [],
): CorpsFrontSector {
    return {
        sector_id: sectorId,
        corps_id: corpsId as never,
        faction: faction as never,
        opposing_factions: [],
        edge_ids: edgeIds,
        sub_segments: [{
            sub_segment_id: `subseg:${sectorId}:0`,
            edge_ids: edgeIds,
            friendly_osids: ground,
            enemy_osids: facing,
            primary_brigade_ids: [],
            length_edges: edgeIds.length,
        }],
        length_edges: edgeIds.length,
        territory_osids: ground,
        assigned_brigade_ids: [],
        reserve_brigade_ids: [],
        density: 1,
        threat_ratio: 1,
        defensive_power: 100,
        sector_stance: 'defend',
        stance_source: 'bot' as const,
    } as CorpsFrontSector;
}

function stateWith(sectors: Record<string, CorpsFrontSector>): GameState {
    return {
        meta: { turn: 160, phase: 'war', scenario_id: 'test' },
        military: { formations: {}, corps_front_sectors: sectors, sector_intel: {} },
        political: { political_controllers: {} },
    } as unknown as GameState;
}

function bySector(list: CorpsFrontSector[]): Record<string, CorpsFrontSector> {
    return Object.fromEntries(list.map((s) => [s.sector_id, s]));
}

/** t163: the 3rd Corps sector faces one 1st Krajina sector whose lowest edge is Brijesnica Donja's. */
function t163(): GameState {
    const own = sector(`sector:${OWN}:1`, OWN, 'RBiH', [E_OWN_1, E_OWN_2], ['op:maglaj:cinovici'], [TARGET]);
    const other = sector(`sector:${OTHER_OWN}:0`, OTHER_OWN, 'RBiH', [E_BRIJESNICA, E_VOZUCA], ['op:lukavac:x'], []);
    const enemy = sector(`sector:${ENEMY}:4`, ENEMY, 'RS',
        [E_BRIJESNICA, E_VOZUCA, E_OWN_1, E_OWN_2], [TARGET, 'op:maglaj:donja_bocinja_2', 'op:zavidovici:vozuca_2']);
    const state = stateWith(bySector([own, other, enemy]));
    for (let t = 150; t <= 163; t += 1) deriveSectorIntel(state, t);
    return state;
}

/** t164: the 2nd Corps took Brijesnica Donja, so its edge is gone and the enemy sector re-keys on Vozuća. */
function t164Sectors(): Record<string, CorpsFrontSector> {
    const own = sector(`sector:${OWN}:1`, OWN, 'RBiH', [E_OWN_1, E_OWN_2], ['op:maglaj:cinovici'], [TARGET]);
    const other = sector(`sector:${OTHER_OWN}:0`, OTHER_OWN, 'RBiH', [E_VOZUCA], ['op:lukavac:x'], []);
    const enemy = sector(`sector:${ENEMY}:3`, ENEMY, 'RS',
        [E_VOZUCA, E_OWN_1, E_OWN_2], [TARGET, 'op:maglaj:donja_bocinja_2', 'op:zavidovici:vozuca_2']);
    return bySector([own, other, enemy]);
}

function ownRecord(state: GameState): SectorIntelRecord | undefined {
    return (state.military.sector_intel?.[`sector:${OWN}:1`] ?? []).find((r) => r.enemy_corps_id === ENEMY);
}

describe('INTEL-RESET: the re-key keeps an orphaned record on the same enemy body', () => {
    it('reproduces t164: the enemy min edge moves brijesnica_donja_2 -> vozuca_2 and the record is kept', () => {
        const state = t163();
        const before = ownRecord(state)!;
        expect(before.turns_in_contact).toBe(14);
        expect(before.enemy_stable_key).toBe(`${ENEMY}|${E_BRIJESNICA}`);

        state.military.corps_front_sectors = t164Sectors();
        rekeySectorIntelToCurrentSectors(state);

        const kept = ownRecord(state)!;
        expect(kept).toBeDefined();
        expect(kept.enemy_sector_id).toBe(`sector:${ENEMY}:3`);
        expect(kept.enemy_stable_key).toBe(`${ENEMY}|${E_VOZUCA}`);
        expect(kept.own_stable_key).toBe(before.own_stable_key);
        // Nothing about what the corps knows changes; only the identity of the pair.
        expect(kept.confidence).toBe(before.confidence);
        expect(kept.turns_in_contact).toBe(14);
        expect(kept.osid_confidence).toEqual(before.osid_confidence);

        // The end-of-turn derivation now carries it on instead of restarting at the floor.
        deriveSectorIntel(state, 164);
        const after = ownRecord(state)!;
        expect(after.turns_in_contact).toBe(15);
        expect(after.enemy_stable_key).toBe(`${ENEMY}|${E_VOZUCA}`);
    });

    it('without a sector holding the observed ground, the orphan is dropped as before', () => {
        const state = t163();
        const sectors = t164Sectors();
        // The facing 1st Krajina sector is a different body: none of the observed OSIDs are its ground.
        const enemy = sectors[`sector:${ENEMY}:3`]!;
        enemy.territory_osids = ['op:elsewhere:a'];
        enemy.sub_segments[0]!.friendly_osids = ['op:elsewhere:a'];
        state.military.corps_front_sectors = sectors;
        rekeySectorIntelToCurrentSectors(state);
        expect(ownRecord(state)).toBeUndefined();
    });

    it('never moves to another enemy corps', () => {
        const state = t163();
        const sectors = t164Sectors();
        const enemy = sectors[`sector:${ENEMY}:3`]!;
        enemy.corps_id = 'vrs_east_bosnia' as never;
        state.military.corps_front_sectors = sectors;
        rekeySectorIntelToCurrentSectors(state);
        expect(state.military.sector_intel?.[`sector:${OWN}:1`]).toBeUndefined();
    });

    it('never moves to a sector the own sector does not face', () => {
        const state = t163();
        const sectors = t164Sectors();
        const enemy = sectors[`sector:${ENEMY}:3`]!;
        enemy.edge_ids = [E_VOZUCA]; // no edge shared with the 3rd Corps sector
        state.military.corps_front_sectors = sectors;
        rekeySectorIntelToCurrentSectors(state);
        expect(ownRecord(state)).toBeUndefined();
    });

    it('split: the claimant holding more of the observed ground takes the record, and only one does', () => {
        const state = t163();
        const before = ownRecord(state)!;
        // Observe two OSIDs, so the overlap can differ between the two halves.
        before.osid_confidence = [
            { osid: 'op:maglaj:donja_bocinja_2', confidence: 1, sources: ['passive_contact'] },
            { osid: TARGET, confidence: 1, sources: ['passive_contact'] },
        ];
        const own = sector(`sector:${OWN}:1`, OWN, 'RBiH', [E_OWN_1, E_OWN_2], ['op:maglaj:cinovici'], [TARGET]);
        const other = sector(`sector:${OTHER_OWN}:0`, OTHER_OWN, 'RBiH', [E_VOZUCA], ['op:lukavac:x'], []);
        // The old sector splits; neither half keeps the old min edge. Half :1 (lower id and key) holds
        // one observed OSID, half :2 holds both.
        const halfLow = sector(`sector:${ENEMY}:1`, ENEMY, 'RS', [E_VOZUCA, E_OWN_1], ['op:maglaj:donja_bocinja_2']);
        const halfHigh = sector(`sector:${ENEMY}:2`, ENEMY, 'RS', [E_OWN_2], [TARGET, 'op:maglaj:donja_bocinja_2']);
        state.military.corps_front_sectors = bySector([own, other, halfLow, halfHigh]);
        rekeySectorIntelToCurrentSectors(state);

        const records = (state.military.sector_intel?.[`sector:${OWN}:1`] ?? []).filter((r) => r.enemy_corps_id === ENEMY);
        expect(records).toHaveLength(1);
        expect(records[0]!.enemy_sector_id).toBe(`sector:${ENEMY}:2`);
        expect(records[0]!.enemy_stable_key).toBe(stableSectorKey(halfHigh));
        expect(records[0]!.confidence).toBe(before.confidence);
    });

    it('split with equal overlap: the lowest current stable key takes it (strictCompare)', () => {
        const state = t163();
        const own = sector(`sector:${OWN}:1`, OWN, 'RBiH', [E_OWN_1, E_OWN_2], ['op:maglaj:cinovici'], [TARGET]);
        const other = sector(`sector:${OTHER_OWN}:0`, OTHER_OWN, 'RBiH', [E_VOZUCA], ['op:lukavac:x'], []);
        const halfA = sector(`sector:${ENEMY}:7`, ENEMY, 'RS', [E_OWN_2], [TARGET]);
        const halfB = sector(`sector:${ENEMY}:1`, ENEMY, 'RS', [E_VOZUCA, E_OWN_1], [TARGET]);
        state.military.corps_front_sectors = bySector([own, other, halfA, halfB]);
        rekeySectorIntelToCurrentSectors(state);
        const records = (state.military.sector_intel?.[`sector:${OWN}:1`] ?? []).filter((r) => r.enemy_corps_id === ENEMY);
        expect(records).toHaveLength(1);
        // stableSectorKey(halfB) = corps|E_VOZUCA < corps|E_OWN_2 = stableSectorKey(halfA)
        expect(records[0]!.enemy_sector_id).toBe(`sector:${ENEMY}:1`);
    });

    it('merge: two orphans claim one sector; the higher confidence wins', () => {
        const state = t163();
        const prev = ownRecord(state)!;
        const weaker: SectorIntelRecord = {
            ...structuredClone(prev),
            enemy_sector_id: `sector:${ENEMY}:9`,
            enemy_stable_key: `${ENEMY}|op:banovici:aaa_gone`,
            confidence: 0.2,
            turns_in_contact: 3,
        };
        state.military.sector_intel![`sector:${OWN}:1`]!.push(weaker);
        state.military.corps_front_sectors = t164Sectors();
        rekeySectorIntelToCurrentSectors(state);
        const records = (state.military.sector_intel?.[`sector:${OWN}:1`] ?? []).filter((r) => r.enemy_corps_id === ENEMY);
        expect(records).toHaveLength(1);
        expect(records[0]!.confidence).toBe(prev.confidence);
        expect(records[0]!.turns_in_contact).toBe(14);
    });

    it('merge with equal confidence: the lowest old enemy key wins (strictCompare)', () => {
        const state = t163();
        const prev = ownRecord(state)!;
        const twin: SectorIntelRecord = {
            ...structuredClone(prev),
            enemy_sector_id: `sector:${ENEMY}:9`,
            enemy_stable_key: `${ENEMY}|op:banovici:aaa_gone`, // below E_BRIJESNICA
            turns_in_contact: 2,
        };
        state.military.sector_intel![`sector:${OWN}:1`]!.push(twin);
        state.military.corps_front_sectors = t164Sectors();
        rekeySectorIntelToCurrentSectors(state);
        const records = (state.military.sector_intel?.[`sector:${OWN}:1`] ?? []).filter((r) => r.enemy_corps_id === ENEMY);
        expect(records).toHaveLength(1);
        expect(records[0]!.turns_in_contact).toBe(2);
    });

    it('an orphan never displaces a record whose key still resolves', () => {
        const state = t163();
        const prev = ownRecord(state)!;
        const sectors = t164Sectors();
        // A record that resolves exactly to the t164 enemy sector already exists (lower confidence).
        const resolving: SectorIntelRecord = {
            ...structuredClone(prev),
            enemy_sector_id: `sector:${ENEMY}:0`,
            enemy_stable_key: stableSectorKey(sectors[`sector:${ENEMY}:3`]!),
            confidence: 0.05,
            turns_in_contact: 1,
        };
        state.military.sector_intel![`sector:${OWN}:1`]!.push(resolving);
        state.military.corps_front_sectors = sectors;
        rekeySectorIntelToCurrentSectors(state);
        const records = (state.military.sector_intel?.[`sector:${OWN}:1`] ?? []).filter((r) => r.enemy_corps_id === ENEMY);
        expect(records).toHaveLength(1);
        expect(records[0]!.confidence).toBe(0.05);
        expect(records[0]!.turns_in_contact).toBe(1);
    });

    it('is a pure function of state: the order of the previous map and its records does not matter', () => {
        const a = t163();
        const prev = ownRecord(a)!;
        const twin: SectorIntelRecord = {
            ...structuredClone(prev),
            enemy_sector_id: `sector:${ENEMY}:9`,
            enemy_stable_key: `${ENEMY}|op:banovici:aaa_gone`,
            turns_in_contact: 2,
        };
        a.military.sector_intel![`sector:${OWN}:1`]!.push(twin);
        const b = structuredClone(a);
        // Reverse both the key order and each list.
        const reversed: Record<string, SectorIntelRecord[]> = {};
        for (const key of Object.keys(b.military.sector_intel!).reverse()) {
            reversed[key] = [...b.military.sector_intel![key]!].reverse();
        }
        b.military.sector_intel = reversed;
        a.military.corps_front_sectors = t164Sectors();
        b.military.corps_front_sectors = t164Sectors();
        rekeySectorIntelToCurrentSectors(a);
        rekeySectorIntelToCurrentSectors(b);
        expect(JSON.stringify(b.military.sector_intel)).toBe(JSON.stringify(a.military.sector_intel));
    });

    it('resume across the re-key turn: a saved t163 state continued through t164 equals the uninterrupted run', () => {
        const uninterrupted = t163();
        const saved = JSON.parse(JSON.stringify(t163())) as GameState; // serialize / load at the turn boundary
        for (const state of [uninterrupted, saved]) {
            state.military.corps_front_sectors = t164Sectors();
            rekeySectorIntelToCurrentSectors(state);
            deriveSectorIntel(state, 164);
            rekeySectorIntelToCurrentSectors(state);
            deriveSectorIntel(state, 165);
        }
        expect(JSON.stringify(saved.military.sector_intel)).toBe(JSON.stringify(uninterrupted.military.sector_intel));
        expect(ownRecord(saved)!.turns_in_contact).toBe(16);
    });
});
