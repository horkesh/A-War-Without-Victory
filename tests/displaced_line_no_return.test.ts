/**
 * DISPLACED-LINE-NO-RETURN (DLNR): the corps commander recalls a displaced brigade to its home
 * sector when the home sector needs it (the deficit gate).
 *
 * Authority:
 *   - Fable consult 15 (`fable_consults/15_displaced_line.md`), appendix A (the build) and
 *     appendix B (tests 2-6; test 1's renewal is the multi-turn march test here).
 *   - Orchestrator ruling §90 (the trigger, the three design changes, the correction exemption,
 *     `empty_sector_relief` reused with no new field).
 *   - Fable consult 16 appendix B / ruling §97 (the amended release of a LINE brigade): released
 *     when its source is above its minimum line and at or under threat 250 (as ruled), OR when the
 *     home sector is over threat 250, the source is at or under 250 and the source keeps at least
 *     one other line brigade.
 *
 * The fixture is one corps with two sectors on one friendly chain:
 *
 *   source:f1 - source:f2 - source:rear - route:r1 - route:r2 - route:r3 - nearby:f1 - hometown:f1
 *   [ source sector front ]                                               [ home sector front  ]
 *
 * The home sector's nearest front cell (`nearby:f1`) is outside the recalled brigade's home
 * municipality (`hometown`): the Birač shape (Fable 15 measurement 4).
 *
 * Ruling §99 (j) / §100 (Fable 16 follow-up 1): the recall is SECTOR-ID-FREE. Its entry carries
 * `home_recall: true` (with `empty_sector_relief: true`), and every consumer (both Rule 5b2 sites,
 * the dig-in release, the scope authority, the correction step) derives the target from the
 * brigade: its corps's front cells in its home municipality. `to_sector_id` is never read for a
 * recall, because sector ids are re-numbered after corps orders. An empty-sector relief (no
 * `home_recall`) keeps its sector target as ERC-3 measured it.
 *
 * The multi-turn loop runs each turn in the war-phase order: T3 column movement, the roster
 * rebuild (a brigade belongs to the sector whose front cell it stands on, otherwise it keeps its
 * roster; a column does not move the brigade until it arrives), T1 decide + emit (the directive is
 * rebuilt every turn), T2 sector march for a brigade with no order and no transit, then both
 * correction functions.
 */
import { describe, expect, it } from 'vitest';

import { makeDecisions } from '../src/sim/combat/commander/decide.js';
import { emitCommanderOutput } from '../src/sim/combat/commander/emit.js';
import { _ALL_PRE_PLANNED } from '../src/sim/combat/pre_planned_operations.js';
import { evaluateFrontCoverage, evaluateSectorMarch } from '../src/sim/combat/bot_brigade_eval_front.js';
import {
    homeRecallTargetOsids,
    isEmptySectorReliefColumnOrder,
    isMovementAuthorizedByCorpsReassignment,
} from '../src/sim/combat/brigade_routine_scope.js';
import type { BrigadeEvaluationContext } from '../src/sim/combat/bot_brigade_eval_types.js';
import { correctMarchOrders, correctTransitStates } from '../src/sim/combat/commander_march_correction.js';
import { createColumnMovementOrder } from '../src/sim/combat/brigade_movement_order_helpers.js';
import { processOsidColumnMovement } from '../src/sim/combat/osid_column_movement.js';
import type { OperationalToCanonicalReverseMap } from '../src/data/operational_data.js';
import type { EdgeRecord } from '../src/map/settlements.js';
import type { TerrainScalarsData, TerrainScalars } from '../src/map/terrain_scalars.js';
import type {
    CorpsFrontSector,
    CorpsFrontSubSegment,
    FormationState,
    GameState,
} from '../src/state/game_state.js';
import type { Osid } from '../src/sim/combat/osid_adjacency.js';

const CORPS_ID = 'corps_a';
const FACTION = 'RS';

const SRC_F1 = 'op:source:f1';
const SRC_F2 = 'op:source:f2';
const SRC_REAR = 'op:source:rear';
const R1 = 'op:route:r1';
const R2 = 'op:route:r2';
const R3 = 'op:route:r3';
const NEAR_F1 = 'op:nearby:f1';
const HOME_F1 = 'op:hometown:f1';
const CHAIN = [SRC_F1, SRC_F2, SRC_REAR, R1, R2, R3, NEAR_F1, HOME_F1];

const SOURCE_ID = 'sector:corps_a:source';
const HOME_ID = 'sector:corps_a:home';
const SOURCE_SUB = 'subseg:source';
const HOME_SUB = 'subseg:home';

type Tier = 'assigned' | 'reserve' | 'rear';
type BrigadeSpec = {
    id: string;
    at: string;
    home: string;
    sector: typeof SOURCE_ID | typeof HOME_ID;
    tier?: Tier;
    posture?: string;
    digIn?: number;
};
type WorldSpec = {
    brigades: BrigadeSpec[];
    sourceThreat?: number;
    homeThreat?: number;
    /** length_edges of the source sector: 2 → minimum line 1; 9 → minimum line 2. */
    sourceLength?: number;
    homeLength?: number;
};

function makeSubSegment(id: string, friendlyOsids: string[], lengthEdges: number): CorpsFrontSubSegment {
    return {
        sub_segment_id: id,
        edge_ids: friendlyOsids.map((osid, index) => `${id}:edge:${index}:${osid}`),
        friendly_osids: friendlyOsids,
        enemy_osids: friendlyOsids.map((_, index) => `${id}:enemy:${index}`),
        length_edges: lengthEdges,
        primary_brigade_ids: [],
    };
}

function makeSector(sectorId: string, subId: string, front: string[], lengthEdges: number, threat: number): CorpsFrontSector {
    const sub = makeSubSegment(subId, front, lengthEdges);
    return {
        sector_id: sectorId,
        corps_id: CORPS_ID,
        faction: FACTION,
        opposing_factions: ['RBiH'],
        edge_ids: [...sub.edge_ids],
        sub_segments: [sub],
        length_edges: lengthEdges,
        territory_osids: [...front],
        assigned_brigade_ids: [],
        reserve_brigade_ids: [],
        rear_brigade_ids: [],
        density: 0,
        threat_ratio: threat,
        defensive_power: 0,
        sector_stance: 'defend',
        stance_source: 'bot',
    } as CorpsFrontSector;
}

function makeFormation(spec: BrigadeSpec): FormationState {
    return {
        id: spec.id,
        name: spec.id,
        faction: FACTION,
        kind: 'brigade',
        status: 'active',
        created_turn: 1,
        assignment: null,
        corps_id: CORPS_ID,
        location_osid: spec.at,
        home_osid: spec.home,
        personnel: 1200,
        cohesion: 70,
        morale: 75,
        disrupted_turns: 0,
        assigned_sub_segment_id: spec.sector === SOURCE_ID ? SOURCE_SUB : HOME_SUB,
        ...(spec.posture ? { posture: spec.posture } : {}),
        ...(spec.digIn != null ? { dig_in_progress: spec.digIn } : {}),
    } as FormationState;
}

function makeAdjacency(chain: string[]): Map<Osid, Osid[]> {
    const adjacency = new Map<string, string[]>();
    for (let i = 0; i < chain.length - 1; i++) {
        adjacency.set(chain[i]!, [...(adjacency.get(chain[i]!) ?? []), chain[i + 1]!]);
        adjacency.set(chain[i + 1]!, [...(adjacency.get(chain[i + 1]!) ?? []), chain[i]!]);
    }
    return new Map([...adjacency.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([osid, neighbours]) => [osid as Osid, [...neighbours].sort() as Osid[]] as const));
}

function makeWorld(spec: WorldSpec) {
    const source = makeSector(SOURCE_ID, SOURCE_SUB, [SRC_F1, SRC_F2], spec.sourceLength ?? 2, spec.sourceThreat ?? 40);
    const home = makeSector(HOME_ID, HOME_SUB, [NEAR_F1, HOME_F1], spec.homeLength ?? 2, spec.homeThreat ?? 0);
    const sectorById = { [SOURCE_ID]: source, [HOME_ID]: home } as Record<string, CorpsFrontSector>;
    for (const b of spec.brigades) {
        const sector = sectorById[b.sector]!;
        const tier = b.tier ?? 'assigned';
        if (tier === 'assigned') sector.assigned_brigade_ids.push(b.id);
        else if (tier === 'reserve') sector.reserve_brigade_ids.push(b.id);
        else sector.rear_brigade_ids!.push(b.id);
    }
    const formations = Object.fromEntries(spec.brigades.map((b) => [b.id, makeFormation(b)]));
    const adjacency = makeAdjacency(CHAIN);
    const friendlyOsids = new Set(CHAIN);
    const state = {
        meta: { turn: 20, phase: 'war', schema_version: 1, scenario_id: 'dlnr-contract' },
        factions: [{ id: FACTION }, { id: 'RBiH' }, { id: 'HRHB' }],
        military: {
            formations,
            corps_front_sectors: { [HOME_ID]: home, [SOURCE_ID]: source },
            brigade_movement_orders: {},
            brigade_movement_state: {},
            brigade_posture_orders: [],
            corps_command: {},
        },
        political: { political_controllers: Object.fromEntries(CHAIN.map((osid) => [osid, FACTION])) },
        displacement: {},
    } as unknown as GameState;
    const edges = CHAIN.slice(1).map((osid, i) => ({ a: CHAIN[i]!, b: osid }) as EdgeRecord);
    const flat: TerrainScalars = {
        road_access_index: 0.5,
        river_crossing_penalty: 0,
        elevation_mean_m: 200,
        elevation_stddev_m: 10,
        slope_index: 0.1,
        terrain_friction_index: 0.1,
    };
    const terrain: TerrainScalarsData = { by_sid: Object.fromEntries(CHAIN.map((osid) => [osid, flat])) };
    const reverseMap: OperationalToCanonicalReverseMap = new Map(CHAIN.map((osid) => [osid, [osid]]));
    return { state, source, home, sectors: [home, source], adjacency, friendlyOsids, edges, terrain, reverseMap };
}
type World = ReturnType<typeof makeWorld>;

function makeBriefing(world: World) {
    return {
        corps_id: CORPS_ID,
        faction: FACTION,
        turn: world.state.meta.turn,
        sectors: world.sectors,
        brigades: Object.values(world.state.military.formations!),
        state_ref: world.state,
        must_hold_osids: [],
        active_operations: [],
        current_state: null,
        previous_state: null,
        sector_activity: [],
        officer_personality: { aggression: 0.5, caution: 0.3, competence: 0.6, loyalty: 0.7, independence: 0.4 },
        spatial: {
            adjacency: world.adjacency,
            friendlyOsidsByFaction: new Map([[FACTION, world.friendlyOsids]]),
            componentsByFaction: new Map([[FACTION, new Map([...world.friendlyOsids].map((osid) => [osid, 0]))]]),
        },
    } as any;
}

const NO_THREATS = { threatened_zones: [], enemy_concentration_zones: [], recent_losses: [], global_threat_level: 'low' } as any;

type ReassignEntry = { brigade_id: string; to_sector_id: string; empty_sector_relief?: true; home_recall?: true };

/** T1: decide + emit from the current state; returns the directive (not yet written to state). */
function buildDirective(world: World) {
    const briefing = makeBriefing(world);
    const decisions = makeDecisions(briefing, [], NO_THREATS, [], null, null, null);
    const output = emitCommanderOutput(
        briefing,
        [] as any,
        { total_brigades: Object.keys(world.state.military.formations!).length } as any,
        { zones: [], garrison_locks: [], surplus_pool: [] } as any,
        { plan: null, action: 'none', reason: 'dlnr contract', alternatives: [] } as any,
        decisions,
        NO_THREATS,
        null,
    );
    return output.directive;
}

function reassignments(world: World): ReassignEntry[] {
    return (buildDirective(world).sector_reassignment_orders ?? []) as ReassignEntry[];
}

function makeMarchContext(world: World, brigadeId: string, directive: unknown): BrigadeEvaluationContext {
    const brigade = world.state.military.formations![brigadeId] as FormationState;
    const sector = world.sectors.find((s) =>
        s.assigned_brigade_ids.includes(brigadeId) || s.reserve_brigade_ids.includes(brigadeId)) ?? null;
    const frontOsids = new Set(sector ? sector.sub_segments.flatMap((ss) => ss.friendly_osids) : []);
    return {
        state: world.state,
        faction: FACTION as any,
        brigade,
        loc: brigade.location_osid!,
        corpsId: CORPS_ID,
        cmd: null,
        directive: directive as any,
        corpsStance: 'defensive',
        activeOp: null,
        isActiveSectorOperationParticipant: false,
        adjEnemy: [],
        isAlliedWithRBiH: false,
        targetAdjacentCount: new Map(),
        corpsReserve: new Map(),
        chosenTargets: new Map(),
        columnAssignments: new Map(),
        counterAttackTarget: null,
        brigadeSupplyState: 'adequate',
        isHoldBrigade: false,
        sectorRecentRetreats: new Map(),
        sectorCounterAttackCount: new Map(),
        sectorAssignment: sector
            ? { sector, isReserve: sector.reserve_brigade_ids.includes(brigadeId), frontOsids }
            : null,
        assignedSectorFrontOsids: frontOsids,
        adjacency: world.adjacency as Map<Osid, Osid[]>,
        reverseMap: new Map(),
        terrainCache: {} as any,
        graphAnalysis: { osid_analysis: new Map() } as BrigadeEvaluationContext['graphAnalysis'],
        result: {
            posture_orders: [],
            attack_orders: {},
            attack_scores: {},
            movement_orders: {},
            column_march_orders: {},
            eligible_attackers_by_corps: {},
        },
    } as BrigadeEvaluationContext;
}

/**
 * Turn-boundary roster rebuild: a brigade standing on a sector's front cell is that sector's line
 * brigade (with its sub-segment); any other brigade keeps the roster it had.
 */
function rebuildRosters(world: World): void {
    const formations = world.state.military.formations!;
    for (const id of Object.keys(formations).sort()) {
        const f = formations[id]!;
        const onFront = world.sectors.find((s) => s.sub_segments.some((ss) => ss.friendly_osids.includes(f.location_osid!)));
        if (!onFront) continue;
        for (const s of world.sectors) {
            s.assigned_brigade_ids = s.assigned_brigade_ids.filter((b) => b !== id);
            s.reserve_brigade_ids = s.reserve_brigade_ids.filter((b) => b !== id);
            s.rear_brigade_ids = (s.rear_brigade_ids ?? []).filter((b) => b !== id);
        }
        onFront.assigned_brigade_ids = [...onFront.assigned_brigade_ids, id].sort();
        f.assigned_sub_segment_id = onFront.sub_segments[0]!.sub_segment_id;
    }
}

/**
 * Sector ids do not survive a turn (they are re-numbered after corps orders): with `renumber`, the
 * directive's recall entries name a sector id that no longer resolves by the time T2/T3 read them.
 */
let renumberRecalls = false;

/** One war-phase turn (see the file header). Returns a one-line trail for the brigades named. */
function runTurn(world: World, first: boolean, watch: string[]): string {
    const { state } = world;
    if (!first) {
        state.meta.turn += 1;
        processOsidColumnMovement(state, world.edges, world.reverseMap, world.terrain, world.adjacency);
    }
    rebuildRosters(world);
    const directive = buildDirective(world);
    if (renumberRecalls) {
        directive.sector_reassignment_orders = (directive.sector_reassignment_orders ?? []).map((entry: ReassignEntry) =>
            (entry.home_recall ? { ...entry, to_sector_id: `sector:corps_a:renumbered:${state.meta.turn}` } : entry));
    }
    state.military.corps_command = { [CORPS_ID]: { directive } } as any;
    for (const entry of (directive.sector_reassignment_orders ?? []) as ReassignEntry[]) {
        const id = entry.brigade_id;
        if (state.military.brigade_movement_orders?.[id]) continue;
        if (state.military.brigade_movement_state?.[id]?.status === 'in_transit') continue;
        const ctx = makeMarchContext(world, id, directive);
        if (!evaluateSectorMarch(ctx)) continue;
        const destination = ctx.result.column_march_orders[id];
        if (!destination) continue;
        // As bot_brigade_ai_osid.ts merges a column march: tagged bot output.
        state.military.brigade_movement_orders = {
            ...state.military.brigade_movement_orders,
            [id]: { ...createColumnMovementOrder(destination), owner: 'bot_discretionary' },
        };
    }
    correctMarchOrders(state, world.adjacency as Map<string, string[]>);
    correctTransitStates(state, world.adjacency as Map<string, string[]>);
    const entries = ((directive.sector_reassignment_orders ?? []) as ReassignEntry[])
        .map((e) => `${e.brigade_id}->${e.to_sector_id}${e.empty_sector_relief ? '*' : ''}${e.home_recall ? '^' : ''}`).join(',');
    return `t${state.meta.turn} [${entries}] ` + watch.map((id) => {
        const f = state.military.formations![id]!;
        const order = state.military.brigade_movement_orders?.[id]?.destination_sids?.[0] ?? '-';
        const transit = state.military.brigade_movement_state?.[id];
        const transitText = transit ? `${transit.status}:${transit.destination_sids?.[0]}` : '-';
        return `${id}@${f.location_osid} order=${order} transit=${transitText} posture=${f.posture ?? '-'}`;
    }).join(' ');
}

function runUntil(world: World, brigadeId: string, target: string, maxTurns: number, watch = [brigadeId]): string[] {
    const trail: string[] = [];
    for (let i = 0; i < maxTurns; i++) {
        trail.push(runTurn(world, i === 0, watch));
        if (world.state.military.formations![brigadeId]!.location_osid === target) break;
    }
    return trail;
}

const recalled = { brigade_id: 'b_home', to_sector_id: HOME_ID, empty_sector_relief: true as const, home_recall: true as const };
const emptyRelief = { brigade_id: 'b_home', to_sector_id: HOME_ID, empty_sector_relief: true as const };

// A surplus line brigade of the source (2 of a line of 1, quiet), home sector at its line (1 of 1).
const surplusLineWorld = (extra: Partial<WorldSpec> = {}) => makeWorld({
    brigades: [
        { id: 'b_home', at: SRC_F1, home: HOME_F1, sector: SOURCE_ID },
        { id: 'b_src', at: SRC_F2, home: SRC_F2, sector: SOURCE_ID },
        { id: 'b_h', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
    ],
    ...extra,
});

// The 2nd Ozren shape (Fable 16 measurement 6): source exactly at its line (2 of 2) and quiet;
// the home sector over threat 250 with the home cell vacant.
const ozrenWorld = (extra: Partial<WorldSpec> = {}) => makeWorld({
    brigades: [
        { id: 'b_home', at: SRC_F1, home: HOME_F1, sector: SOURCE_ID },
        { id: 'b_src', at: SRC_F2, home: SRC_F2, sector: SOURCE_ID },
        { id: 'b_h', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
    ],
    sourceLength: 9,
    sourceThreat: 60,
    homeThreat: 503,
    ...extra,
});

describe('DISPLACED-LINE-NO-RETURN: the deficit-gate recall of a displaced brigade (§90, §97)', () => {
    it('recalls a releasable home brigade with a flagged entry when its home sector is at its line', () => {
        expect(reassignments(surplusLineWorld())).toEqual([recalled]);
    });

    it('renewal (test 1 shape): a line brigade standing on its front marches two or more turns, T1 rebuilt and both corrections run every turn, and it arrives', () => {
        const world = surplusLineWorld();
        const trail = runUntil(world, 'b_home', HOME_F1, 12);
        const text = trail.join('\n');
        expect(world.state.military.formations!.b_home!.location_osid, text).toBe(HOME_F1);
        // Two or more turns between the order and the arrival.
        expect(trail.filter((line) => line.includes('b_home@op:source:f1 order=- transit=in_transit')).length, text)
            .toBeGreaterThanOrEqual(1);
        expect(trail.length, text).toBeGreaterThanOrEqual(3);
        // The entry is renewed on every turn until arrival.
        for (const line of trail.slice(0, -1)) expect(line, text).toContain(`b_home->${HOME_ID}*`);
    });

    it('one recall per home sector at a time: a second releasable home brigade waits while the first marches', () => {
        const world = makeWorld({
            brigades: [
                { id: 'b_home', at: SRC_F1, home: HOME_F1, sector: SOURCE_ID },
                { id: 'b_home2', at: SRC_F1, home: HOME_F1, sector: SOURCE_ID },
                { id: 'b_src', at: SRC_F2, home: SRC_F2, sector: SOURCE_ID },
                { id: 'b_h', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
            ],
            homeThreat: 400,
        });
        const trail = runUntil(world, 'b_home', HOME_F1, 12, ['b_home', 'b_home2']);
        const text = trail.join('\n');
        expect(world.state.military.formations!.b_home!.location_osid, text).toBe(HOME_F1);
        for (const line of trail.slice(0, -1)) expect(line, text).not.toContain('b_home2->');
    });

    it('test 2 (off-front donor): a rear brigade carrying a sub-segment id keeps its recall march through the correction step', () => {
        const world = makeWorld({
            brigades: [
                { id: 'b_home', at: SRC_REAR, home: HOME_F1, sector: SOURCE_ID, tier: 'rear' },
                { id: 'b_src', at: SRC_F2, home: SRC_F2, sector: SOURCE_ID },
                { id: 'b_h', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
            ],
        });
        expect(world.state.military.formations!.b_home!.assigned_sub_segment_id).toBe(SOURCE_SUB);
        const trail = runUntil(world, 'b_home', HOME_F1, 12);
        expect(world.state.military.formations!.b_home!.location_osid, trail.join('\n')).toBe(HOME_F1);
    });

    it('test 2 (unit): correctTransitStates keeps an off-front recall transit the directive authorizes', () => {
        const world = makeWorld({
            brigades: [
                { id: 'b_home', at: SRC_REAR, home: HOME_F1, sector: SOURCE_ID, tier: 'rear' },
                { id: 'b_src', at: SRC_F2, home: SRC_F2, sector: SOURCE_ID },
                { id: 'b_h', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
            ],
        });
        const { state } = world;
        state.military.corps_command = {
            [CORPS_ID]: { directive: { sector_reassignment_orders: [recalled] } },
        } as any;
        state.military.brigade_movement_state = {
            b_home: {
                status: 'in_transit',
                stance: 'column',
                destination_sids: [HOME_F1],
                path: [SRC_REAR, R1, R2, R3, NEAR_F1, HOME_F1],
                turns_remaining: 2,
                owner: 'bot_discretionary',
            },
        } as any;
        correctTransitStates(state, world.adjacency as Map<string, string[]>);
        expect(state.military.brigade_movement_state?.b_home?.destination_sids).toEqual([HOME_F1]);
        expect(state.military.brigade_movement_orders?.b_home).toBeUndefined();

        // The exemption is that authority only: with no directive entry the stale transit is
        // still cancelled and re-routed to the brigade's own front.
        state.military.corps_command = { [CORPS_ID]: { directive: { sector_reassignment_orders: [] } } } as any;
        correctTransitStates(state, world.adjacency as Map<string, string[]>);
        expect(state.military.brigade_movement_state?.b_home).toBeUndefined();
        expect(state.military.brigade_movement_orders?.b_home?.destination_sids?.[0]).toBe(SRC_F2);
    });

    it('test 3 (dug in): a dug-in candidate starts its march and arrives with posture defend', () => {
        const world = makeWorld({
            brigades: [
                { id: 'b_home', at: SRC_F1, home: HOME_F1, sector: SOURCE_ID, posture: 'dig_in', digIn: 0.8 },
                { id: 'b_src', at: SRC_F2, home: SRC_F2, sector: SOURCE_ID },
                { id: 'b_h', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
            ],
        });
        const trail = runUntil(world, 'b_home', HOME_F1, 12);
        const text = trail.join('\n');
        const brigade = world.state.military.formations!.b_home!;
        expect(brigade.location_osid, text).toBe(HOME_F1);
        expect(brigade.posture, text).toBe('defend');
    });

    it('test 4 (no strip, original rule): a sole holder and a brigade of a source at its minimum line are never recalled', () => {
        // Sole holder of the source, home at its line and quiet.
        expect(reassignments(makeWorld({
            brigades: [
                { id: 'b_home', at: SRC_F1, home: HOME_F1, sector: SOURCE_ID },
                { id: 'b_h', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
            ],
        }))).toEqual([]);
        // Source at its minimum line (2 of 2), home at its line and quiet (at or under 250).
        expect(reassignments(ozrenWorld({ homeThreat: 250 }))).toEqual([]);
        // A sole holder is not released by the amendment either, home over 250.
        expect(reassignments(makeWorld({
            brigades: [
                { id: 'b_home', at: SRC_F1, home: HOME_F1, sector: SOURCE_ID },
                { id: 'b_h', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
            ],
            homeThreat: 503,
        }))).toEqual([]);
    });

    it('no recall when the home sector does not need the brigade (above its line, threat at or under 250)', () => {
        expect(reassignments(makeWorld({
            brigades: [
                { id: 'b_home', at: SRC_F1, home: HOME_F1, sector: SOURCE_ID },
                { id: 'b_src', at: SRC_F2, home: SRC_F2, sector: SOURCE_ID },
                { id: 'b_h', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
                { id: 'b_h2', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
            ],
            homeThreat: 250,
        }))).toEqual([]);
    });

    it('test 5 (home municipality): the march goes to the home municipality cell, not the nearest home-sector front cell', () => {
        const world = surplusLineWorld();
        const directive = { sector_reassignment_orders: [recalled] };
        const ctx = makeMarchContext(world, 'b_home', directive);
        expect(evaluateSectorMarch(ctx)).toBe(true);
        expect(ctx.result.column_march_orders.b_home).toBe(HOME_F1);

        // An unflagged reassignment keeps the whole target sector (nearest cell).
        const plain = makeMarchContext(world, 'b_home', { sector_reassignment_orders: [{ brigade_id: 'b_home', to_sector_id: HOME_ID }] });
        expect(evaluateSectorMarch(plain)).toBe(true);
        expect(plain.result.column_march_orders.b_home).toBe(NEAR_F1);

        // So does an empty-sector relief (no `home_recall`): ERC-3's sector target, not narrowed.
        const relief = makeMarchContext(world, 'b_home', { sector_reassignment_orders: [emptyRelief] });
        expect(evaluateSectorMarch(relief)).toBe(true);
        expect(relief.result.column_march_orders.b_home).toBe(NEAR_F1);

        // And the full loop arrives on the home municipality cell.
        const trail = runUntil(world, 'b_home', HOME_F1, 12);
        expect(world.state.military.formations!.b_home!.location_osid, trail.join('\n')).toBe(HOME_F1);
    });

    it('test 6 (stable): after arrival the trigger is off and nothing sends the brigade back for 10 turns', () => {
        const world = ozrenWorld();
        const trail = runUntil(world, 'b_home', HOME_F1, 12, ['b_home', 'b_src', 'b_h']);
        expect(world.state.military.formations!.b_home!.location_osid, trail.join('\n')).toBe(HOME_F1);
        for (let i = 0; i < 10; i++) {
            const line = runTurn(world, false, ['b_home', 'b_src', 'b_h']);
            trail.push(line);
            const text = trail.join('\n');
            expect(world.state.military.formations!.b_home!.location_osid, text).toBe(HOME_F1);
            expect(world.state.military.brigade_movement_orders?.b_home, text).toBeUndefined();
            expect(world.state.military.brigade_movement_state?.b_home, text).toBeUndefined();
            expect(line, text).not.toContain('b_home->');
            // The source keeps its other line brigade.
            expect(world.state.military.formations!.b_src!.location_osid, text).toBe(SRC_F2);
        }
    });

    describe('the amended release of a line brigade (Fable 16 appendix B, §97)', () => {
        it('(i) the 2nd Ozren shape: source at its line and quiet, home over 250 with the home cell vacant: recalled to the home cell', () => {
            const world = ozrenWorld();
            expect(Object.values(world.state.military.formations!).some((f) => f.location_osid === HOME_F1)).toBe(false);
            expect(reassignments(world)).toEqual([recalled]);
            const trail = runUntil(world, 'b_home', HOME_F1, 12);
            expect(world.state.military.formations!.b_home!.location_osid, trail.join('\n')).toBe(HOME_F1);
        });

        it('(ii) a source that would be emptied is refused', () => {
            expect(reassignments(ozrenWorld({
                brigades: [
                    { id: 'b_home', at: SRC_F1, home: HOME_F1, sector: SOURCE_ID },
                    { id: 'b_h', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
                ],
            }))).toEqual([]);
        });

        it('(iii) a source over threat 250 is refused', () => {
            expect(reassignments(ozrenWorld({ sourceThreat: 251 }))).toEqual([]);
            expect(reassignments(ozrenWorld({ sourceThreat: 250 }))).toEqual([recalled]);
        });

        it('the home sector must be over 250, not at it', () => {
            expect(reassignments(ozrenWorld({ homeThreat: 250 }))).toEqual([]);
            expect(reassignments(ozrenWorld({ homeThreat: 251 }))).toEqual([recalled]);
        });
    });

    it('rear and reserve brigades are recalled before line brigades', () => {
        const world = makeWorld({
            brigades: [
                { id: 'a_line', at: SRC_F1, home: HOME_F1, sector: SOURCE_ID },
                { id: 'b_src', at: SRC_F2, home: SRC_F2, sector: SOURCE_ID },
                { id: 'b_src2', at: SRC_F2, home: SRC_F2, sector: SOURCE_ID },
                { id: 'z_reserve', at: SRC_REAR, home: HOME_F1, sector: SOURCE_ID, tier: 'reserve' },
                { id: 'b_h', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
            ],
        });
        expect(reassignments(world)).toEqual([{ brigade_id: 'z_reserve', to_sector_id: HOME_ID, empty_sector_relief: true, home_recall: true }]);
    });

    it('excludes a player-pinned brigade, an operation participant, a disrupted brigade and a brigade on loan', () => {
        const cases: Array<[string, (world: World) => void]> = [
            ['pinned', (w) => { (w.state.military as any).brigade_sector_override = { b_home: SOURCE_ID }; }],
            ['operation', (w) => {
                w.state.military.corps_command = {
                    [CORPS_ID]: { active_operations: [{ type: 'attack', phase: 'execution', participating_brigades: ['b_home'] }] },
                } as any;
            }],
            ['disrupted', (w) => { (w.state.military.formations!.b_home as any).disrupted_turns = 1; }],
            ['loan', (w) => { (w.state.military.formations!.b_home as any).elite_loan_state = { on_loan: true }; }],
        ];
        for (const [label, mutate] of cases) {
            const world = surplusLineWorld();
            mutate(world);
            expect(reassignments(world), label).toEqual([]);
        }
    });

    it('the empty-sector relief keeps first call on a shared donor', () => {
        // The home sector is empty and the home brigade is the nearest donor: the empty-sector
        // relief takes it, and the recall chooses no one else for that sector.
        const world = makeWorld({
            brigades: [
                { id: 'b_home', at: SRC_F2, home: HOME_F1, sector: SOURCE_ID },
                { id: 'b_src', at: SRC_F1, home: SRC_F1, sector: SOURCE_ID },
            ],
        });
        expect(reassignments(world)).toEqual([emptyRelief]);
    });

    it('never empties a source in one pass: a line brigade the empty-sector relief already took counts as gone', () => {
        // The empty-sector relief takes the nearer b_src from a source of 2 (line 1). The home
        // brigade would leave the source with no line brigade, so it is not recalled.
        const world = makeWorld({
            brigades: [
                { id: 'b_home', at: SRC_F1, home: HOME_F1, sector: SOURCE_ID },
                { id: 'b_src', at: SRC_F2, home: SRC_F2, sector: SOURCE_ID },
            ],
            homeThreat: 503,
        });
        expect(reassignments(world)).toEqual([{ brigade_id: 'b_src', to_sector_id: HOME_ID, empty_sector_relief: true }]);
    });

    it('creates no attack and no operation: only sector reassignment entries change', () => {
        const before = buildDirective(makeWorld({
            brigades: [
                { id: 'b_home', at: SRC_F1, home: HOME_F1, sector: SOURCE_ID },
                { id: 'b_src', at: SRC_F2, home: SRC_F2, sector: SOURCE_ID },
                { id: 'b_h', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
                { id: 'b_h2', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
            ],
        }));
        const after = buildDirective(surplusLineWorld());
        const strip = (d: any) => ({ ...d, sector_reassignment_orders: undefined });
        expect(after.offensive_targets).toEqual(before.offensive_targets);
        expect(strip(after).priority_sector_id).toEqual(strip(before).priority_sector_id);
        expect(after.sector_reassignment_orders).toEqual([recalled]);
    });

    describe('§99 (j) / §100: the recall is sector-id-free; every consumer derives its target from the brigade', () => {
        const MISSING = 'sector:corps_a:renumbered';
        const withId = (id: string) => ({ ...recalled, to_sector_id: id });
        const directiveOf = (entry: ReassignEntry) => ({ sector_reassignment_orders: [entry] });

        it('the target is the corps\'s front cells in the home municipality, across its sectors, and no other corps\'s', () => {
            const world = surplusLineWorld();
            expect([...homeRecallTargetOsids(world.state, world.state.military.formations!.b_home!)]).toEqual([HOME_F1]);
            // A second own-corps sector with a front cell in the home municipality joins the target.
            world.source.sub_segments[0]!.friendly_osids.push('op:hometown:f2');
            // Another corps's cell in the same municipality does not.
            const other = makeSector('sector:corps_b:x', 'subseg:b', ['op:hometown:f3'], 2, 0);
            (other as any).corps_id = 'corps_b';
            world.state.military.corps_front_sectors!['sector:corps_b:x'] = other;
            expect([...homeRecallTargetOsids(world.state, world.state.military.formations!.b_home!)].sort())
                .toEqual([HOME_F1, 'op:hometown:f2'].sort());
            // No home cell, no corps, or no home: empty.
            const nomad = { ...world.state.military.formations!.b_home!, home_osid: 'op:elsewhere:x' } as FormationState;
            expect(homeRecallTargetOsids(world.state, nomad).size).toBe(0);
            expect(homeRecallTargetOsids(world.state, { ...nomad, home_osid: undefined } as FormationState).size).toBe(0);
            expect(homeRecallTargetOsids(world.state, { ...world.state.military.formations!.b_home!, corps_id: undefined } as FormationState).size).toBe(0);
        });

        it('Rule 5b2 (sector march): a recall entry naming a re-numbered or another sector still marches to the home cell', () => {
            for (const id of [HOME_ID, MISSING, SOURCE_ID]) {
                const world = surplusLineWorld();
                const ctx = makeMarchContext(world, 'b_home', directiveOf(withId(id)));
                expect(evaluateSectorMarch(ctx), id).toBe(true);
                expect(ctx.result.column_march_orders.b_home, id).toBe(HOME_F1);
            }
        });

        it('Rule 5b2 (front coverage): the outcome does not depend on the sector id a recall entry names', () => {
            // The off-front rear brigade reaches Rule 5b2; whatever earlier rule acts, the recall's
            // sector id never changes the result.
            const outcome = (id: string) => {
                const world = makeWorld({
                    brigades: [
                        { id: 'b_home', at: SRC_REAR, home: HOME_F1, sector: SOURCE_ID, tier: 'rear' },
                        { id: 'b_src', at: SRC_F2, home: SRC_F2, sector: SOURCE_ID },
                        { id: 'b_h', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
                    ],
                });
                const ctx = makeMarchContext(world, 'b_home', directiveOf(withId(id)));
                const acted = evaluateFrontCoverage(ctx);
                return JSON.stringify([acted, ctx.result.column_march_orders, ctx.result.movement_orders, ctx.result.posture_orders]);
            };
            expect(outcome(MISSING)).toBe(outcome(HOME_ID));
            expect(outcome(SOURCE_ID)).toBe(outcome(HOME_ID));
        });

        it('a recall with no own-corps front cell in the home municipality has no target: no march and no authority', () => {
            const world = surplusLineWorld();
            world.state.military.formations!.b_home!.home_osid = 'op:elsewhere:x';
            const ctx = makeMarchContext(world, 'b_home', directiveOf(recalled));
            evaluateSectorMarch(ctx);
            expect(ctx.result.column_march_orders.b_home).toBeUndefined();
            world.state.military.corps_command = { [CORPS_ID]: { directive: directiveOf(recalled) } } as any;
            const brigade = world.state.military.formations!.b_home!;
            expect(isMovementAuthorizedByCorpsReassignment(world.state, brigade, SRC_REAR, world.adjacency as Map<string, string[]>)).toBe(false);
        });

        it('scope authority and dig-in release: toward the home cell only, whatever sector id the entry names', () => {
            for (const id of [HOME_ID, MISSING, SOURCE_ID]) {
                const world = makeWorld({
                    brigades: [
                        { id: 'b_home', at: SRC_REAR, home: HOME_F1, sector: SOURCE_ID, tier: 'rear' },
                        { id: 'b_src', at: SRC_F2, home: SRC_F2, sector: SOURCE_ID },
                        { id: 'b_h', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
                    ],
                });
                world.state.military.corps_command = { [CORPS_ID]: { directive: directiveOf(withId(id)) } } as any;
                const brigade = world.state.military.formations!.b_home!;
                const adjacency = world.adjacency as Map<string, string[]>;
                expect(isMovementAuthorizedByCorpsReassignment(world.state, brigade, R1, adjacency), id).toBe(true);
                expect(isMovementAuthorizedByCorpsReassignment(world.state, brigade, SRC_F2, adjacency), id).toBe(false);
                expect(isEmptySectorReliefColumnOrder(world.state, brigade, R1, adjacency), id).toBe(true);
            }
        });

        it('an empty-sector relief (no home_recall) still reads its sector id: a re-numbered id gives it no authority', () => {
            const world = makeWorld({
                brigades: [
                    { id: 'b_home', at: SRC_REAR, home: HOME_F1, sector: SOURCE_ID, tier: 'rear' },
                    { id: 'b_src', at: SRC_F2, home: SRC_F2, sector: SOURCE_ID },
                ],
            });
            const brigade = world.state.military.formations!.b_home!;
            const adjacency = world.adjacency as Map<string, string[]>;
            world.state.military.corps_command = { [CORPS_ID]: { directive: directiveOf(emptyRelief) } } as any;
            expect(isMovementAuthorizedByCorpsReassignment(world.state, brigade, R1, adjacency)).toBe(true);
            world.state.military.corps_command = { [CORPS_ID]: { directive: directiveOf({ ...emptyRelief, to_sector_id: MISSING }) } } as any;
            expect(isMovementAuthorizedByCorpsReassignment(world.state, brigade, R1, adjacency)).toBe(false);
        });

        it('correction step: an off-front recall transit is kept although its entry names a re-numbered sector', () => {
            const world = makeWorld({
                brigades: [
                    { id: 'b_home', at: SRC_REAR, home: HOME_F1, sector: SOURCE_ID, tier: 'rear' },
                    { id: 'b_src', at: SRC_F2, home: SRC_F2, sector: SOURCE_ID },
                    { id: 'b_h', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
                ],
            });
            const { state } = world;
            state.military.corps_command = { [CORPS_ID]: { directive: directiveOf(withId(MISSING)) } } as any;
            state.military.brigade_movement_state = {
                b_home: {
                    status: 'in_transit',
                    stance: 'column',
                    destination_sids: [HOME_F1],
                    path: [SRC_REAR, R1, R2, R3, NEAR_F1, HOME_F1],
                    turns_remaining: 2,
                    owner: 'bot_discretionary',
                },
            } as any;
            correctTransitStates(state, world.adjacency as Map<string, string[]>);
            expect(state.military.brigade_movement_state?.b_home?.destination_sids).toEqual([HOME_F1]);
            expect(state.military.brigade_movement_orders?.b_home).toBeUndefined();
        });

        it('the full loop arrives on the home cell when every recall entry names a sector id that no longer resolves', () => {
            renumberRecalls = true;
            try {
                for (const make of [surplusLineWorld, ozrenWorld]) {
                    const world = make();
                    const trail = runUntil(world, 'b_home', HOME_F1, 12);
                    const text = trail.join('\n');
                    expect(world.state.military.formations!.b_home!.location_osid, text).toBe(HOME_F1);
                    for (const line of trail.slice(0, -1)) expect(line, text).toMatch(/b_home->sector:corps_a:renumbered:\d+\*\^/);
                }
                // A dug-in line brigade too (the dig-in release reads the same derived target).
                const dug = makeWorld({
                    brigades: [
                        { id: 'b_home', at: SRC_F1, home: HOME_F1, sector: SOURCE_ID, posture: 'dig_in', digIn: 0.8 },
                        { id: 'b_src', at: SRC_F2, home: SRC_F2, sector: SOURCE_ID },
                        { id: 'b_h', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
                    ],
                });
                const trail = runUntil(dug, 'b_home', HOME_F1, 12);
                expect(dug.state.military.formations!.b_home!.location_osid, trail.join('\n')).toBe(HOME_F1);
            } finally {
                renumberRecalls = false;
            }
        });

        it('renewal is by purpose: only last turn\'s RECALL entry is renewed, not an empty-sector relief heading home', () => {
            const inTransitHome = (prior: ReassignEntry) => {
                const world = surplusLineWorld();
                world.state.military.corps_command = { [CORPS_ID]: { directive: directiveOf(prior) } } as any;
                world.state.military.brigade_movement_state = {
                    b_home: {
                        status: 'in_transit', stance: 'column', destination_sids: [HOME_F1],
                        path: [SRC_F1, SRC_F2, SRC_REAR, R1, R2, R3, NEAR_F1, HOME_F1], turns_remaining: 3, owner: 'bot_discretionary',
                    },
                } as any;
                return world;
            };
            expect(reassignments(inTransitHome(withId(MISSING)))).toEqual([recalled]);
            // A prior empty-sector relief to home is not renewed as a recall, and no one else is chosen
            // while it marches (one at a time).
            expect(reassignments(inTransitHome(emptyRelief))).toEqual([]);
        });
    });

    it('determinism: the same input twice gives identical orders and an identical march', () => {
        expect(JSON.stringify(reassignments(ozrenWorld()))).toBe(JSON.stringify(reassignments(ozrenWorld())));
        const a = ozrenWorld();
        const b = ozrenWorld();
        const trailA = runUntil(a, 'b_home', HOME_F1, 12, ['b_home', 'b_src']);
        const trailB = runUntil(b, 'b_home', HOME_F1, 12, ['b_home', 'b_src']);
        expect(trailA).toEqual(trailB);
        expect(JSON.stringify(a.state.military)).toBe(JSON.stringify(b.state.military));
    });
});

describe('PRESTAGE-OWNED-GUARD x DLNR (rulings §105.4, §111.2): a brigade a live dated prestage holds at staging is never recalled', () => {
    // A real dated prestage: Lukavac 93 (prestage_from 62, no enqueue date). Its first axis's
    // first brigade stands on that axis's staging cell, which the fixture links to the source's
    // rear so the recall target is reachable. A prestage holding a brigade at staging gives it NO
    // order (its at-staging branch only `continue`s), so DLNR's "under no order and not moving"
    // filter alone would recall it, and the next prestage would pull it back (§105).
    const LUKAVAC = _ALL_PRE_PLANNED.find((def) => def.name === 'Operation Lukavac 93');
    if (!LUKAVAC || LUKAVAC.prestage_from == null) throw new Error('Lukavac 93 lost its dated prestage');
    const AXIS = LUKAVAC.axes.find((axis) => axis.staging_osid && axis.brigades.length > 0);
    if (!AXIS) throw new Error('Lukavac 93 lost its staged axis');
    const ELITE = [...AXIS.brigades].sort()[0]!;
    const STAGE = AXIS.staging_osid!;
    const PRESTAGE = LUKAVAC.prestage_from;

    const prestageWorld = (turn: number) => {
        const world = makeWorld({
            brigades: [
                { id: ELITE, at: SRC_REAR, home: HOME_F1, sector: SOURCE_ID, tier: 'rear' },
                { id: 'b_src', at: SRC_F2, home: SRC_F2, sector: SOURCE_ID },
                { id: 'b_h', at: NEAR_F1, home: NEAR_F1, sector: HOME_ID },
            ],
        });
        world.state.meta.turn = turn;
        world.state.military.formations![ELITE]!.location_osid = STAGE;
        world.adjacency.set(STAGE as Osid, [SRC_REAR as Osid]);
        world.adjacency.set(SRC_REAR as Osid, [...(world.adjacency.get(SRC_REAR as Osid) ?? []), STAGE as Osid].sort() as Osid[]);
        world.friendlyOsids.add(STAGE);
        world.state.political.political_controllers![STAGE] = FACTION;
        return world;
    };
    const recalledElite = { brigade_id: ELITE, to_sector_id: HOME_ID, empty_sector_relief: true, home_recall: true };

    it('control: before the prestage date the brigade at the staging cell is recalled', () => {
        expect(reassignments(prestageWorld(PRESTAGE - 1))).toEqual([recalledElite]);
    });

    it('from the prestage date, the brigade the prestage holds at staging is not recalled', () => {
        expect(reassignments(prestageWorld(PRESTAGE))).toEqual([]);
    });

    it('a moot operation (every objective owned, no live op) holds nothing, so its brigade is recalled', () => {
        const world = prestageWorld(PRESTAGE);
        for (const osid of LUKAVAC.axes.flatMap((axis) => axis.objectives)) {
            world.state.political.political_controllers![osid] = LUKAVAC.faction;
        }
        expect(reassignments(world)).toEqual([recalledElite]);
    });

    it('a brigade of the roster standing off its staging cell is not held, so it is recalled', () => {
        const world = prestageWorld(PRESTAGE);
        world.state.military.formations![ELITE]!.location_osid = SRC_REAR;
        expect(reassignments(world)).toEqual([recalledElite]);
    });
});
