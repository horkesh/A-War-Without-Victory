/**
 * BILATERAL-OBJECTIVE-RANK (Fable consult 19 appendix A; orchestrator rulings §148.1).
 *
 * On the Croat-Bosniak front every enemy cell is a campaign objective, so the purpose rank
 * cannot choose between them and `selectOpportunityTargets` fell through to the approach
 * count and then the name. hv4 (t42) chose Gornja Rovna, held by the 303rd (1,800 men),
 * while nine of sixteen reachable cells had no defender, and the HVO's 1993 initiative died
 * on `defender_too_strong`. A bilateral plan now orders its candidates by the engine's own
 * defence estimate, weakest first; approach count and name only break ties. Nothing is priced:
 * the launch floor, the threshold and §75's unpriced fire term are untouched.
 */
import { describe, expect, it, vi } from 'vitest';
import type { FactionId, FormationState, GameState } from '../../src/state/game_state.js';
import type { SpatialContext } from '../../src/sim/spatial_context.js';
import type { CommanderBriefing, ZoneAssessment } from '../../src/sim/combat/commander/commander_state.js';
import * as operationPreparation from '../../src/sim/combat/operation_preparation.js';
import { selectOpportunityTargets } from '../../src/sim/combat/commander/plan.js';

const ATTACKER: FactionId = 'HRHB';
const DEFENDER: FactionId = 'RBiH';

// The hv4 week-42 situation on the Lašva front, reduced to three cells with the real names:
// Gornja Rovna has the most approaches and the earliest name and is held by the 303rd (1,800);
// Preočica has no defender; Kaćuni is held by the 733rd (426).
const GORNJA_ROVNA = 'op:busovaca:gornja_rovna';
const PREOCICA = 'op:vitez:preocica_3';
const KACUNI = 'op:busovaca:kacuni_2';
// RBiH-held depth behind all three cells: a chain longer than the isolated-position bound (6),
// so none of them is a bounded isolated position and only a campaign objective has a purpose.
const REAR_CHAIN = Array.from({ length: 7 }, (_, i) => `op:zenica:rear_${i}`);
const REAR = REAR_CHAIN[0]!;
const STAGING = ['op:busovaca:s1', 'op:busovaca:s2', 'op:busovaca:s3', 'op:busovaca:s4'];

const brigade = (id: string, faction: FactionId, loc: string, personnel: number): FormationState => ({
    id, faction, name: id, created_turn: 0, status: 'active', assignment: null, kind: 'brigade',
    personnel, cohesion: 60, tags: [], location_osid: loc, home_osid: loc, hq_sid: 'S1',
} as unknown as FormationState);

function makeState(defenders: Record<string, FormationState>): GameState {
    const pc: Record<string, FactionId> = { [GORNJA_ROVNA]: DEFENDER, [PREOCICA]: DEFENDER, [KACUNI]: DEFENDER };
    for (const s of STAGING) pc[s] = ATTACKER;
    for (const r of REAR_CHAIN) pc[r] = DEFENDER;
    return {
        meta: { turn: 42, phase: 'war' },
        factions: [{ id: ATTACKER }, { id: DEFENDER }],
        military: { formations: defenders },
        political: { political_controllers: pc, control_events: [] },
    } as unknown as GameState;
}

// approaches: Gornja Rovna 4, Preočica 3, Kaćuni 2.
function makeAdjacency(): Map<string, readonly string[]> {
    return new Map<string, readonly string[]>([
        [GORNJA_ROVNA, [...STAGING, REAR]],
        [PREOCICA, [...STAGING.slice(0, 3), REAR]],
        [KACUNI, [...STAGING.slice(0, 2), REAR]],
        [REAR, [GORNJA_ROVNA, PREOCICA, KACUNI, REAR_CHAIN[1]!]],
        ...REAR_CHAIN.slice(1).map((r, i) => [r, [REAR_CHAIN[i]!, ...(REAR_CHAIN[i + 2] ? [REAR_CHAIN[i + 2]!] : [])]] as const),
        [STAGING[0]!, [GORNJA_ROVNA, PREOCICA, KACUNI]],
        [STAGING[1]!, [GORNJA_ROVNA, PREOCICA, KACUNI]],
        [STAGING[2]!, [GORNJA_ROVNA, PREOCICA]],
        [STAGING[3]!, [GORNJA_ROVNA]],
    ]);
}

function makeBriefing(overrides: Partial<CommanderBriefing> = {}, state?: GameState): CommanderBriefing {
    const adjacency = makeAdjacency();
    const spatial = {
        adjacency,
        sharedBoundaryAdjacency: adjacency,
        friendlyOsidsByFaction: new Map([[ATTACKER, new Set(STAGING)]]),
        componentsByFaction: new Map(),
        computedAtTurn: 42,
        phase: 'pre-combat',
    } as unknown as SpatialContext;
    return {
        corps_id: 'hvo_central_bosnia',
        faction: ATTACKER,
        turn: 42,
        spatial,
        sectors: [],
        brigades: [],
        supply_by_osid: null,
        ethnic_map: null,
        graph_analysis: null,
        front_geometry: { own_salients: [], enemy_salients: [], line_shortening_scores: new Map(), critical_holds: [] },
        intel_data: null,
        doctrine_stance: 'offensive',
        corps_stance: 'offensive',
        corps_exhaustion: 0,
        faction_war_exhaustion: 0,
        avg_fatigue_pct: 0,
        brigades_above_fatigue_threshold: 0,
        enemy_equipment_summary: { tanks: 0, artillery: 0, infantry_only: true },
        adjacent_corps: [],
        officer_personality: { aggression: 0.6, caution: 0.2, initiative: 0.7, competence: 0.7 },
        pre_planned_ops: [],
        previous_state: null,
        active_operations: [],
        must_hold_osids: [],
        campaign_role: null,
        campaign_offensive_targets: [GORNJA_ROVNA, PREOCICA, KACUNI],
        campaign_hold_targets: [],
        campaign_stance_ceiling: null,
        campaign_sync_role: null,
        campaign_sync_targets: [],
        bilateral_offensive: true,
        state_ref: state ?? makeState({
            b303: brigade('arbih_303rd', DEFENDER, GORNJA_ROVNA, 1800),
            b733: brigade('arbih_733rd', DEFENDER, KACUNI, 426),
        }),
        ...overrides,
    } as CommanderBriefing;
}

function makeZone(enemy: string[] = [GORNJA_ROVNA, PREOCICA, KACUNI]): ZoneAssessment {
    return {
        zone_id: 'zone:hvo_central_bosnia:lasva' as ZoneAssessment['zone_id'],
        corps_id: 'hvo_central_bosnia',
        faction: ATTACKER,
        osids: STAGING,
        front_edge_count: 6,
        depth: 3,
        corridor_width: 3,
        population_value: 50000,
        strategic_value: 5,
        posture: 'projecting',
        commitment_ratio: 1,
        garrison_budget: 1,
        assigned_brigades: [],
        surplus_brigades: [],
        deficit: 0,
        is_main_body: true,
        enemy_adjacent_osids: enemy,
        is_must_hold: false,
    };
}

describe('BILATERAL-OBJECTIVE-RANK: a bilateral plan attacks the weakest objective first', () => {
    it('the hv4 week-42 fixture: the choice is not Gornja Rovna (the undefended Preočica leads)', () => {
        const picked = selectOpportunityTargets(makeZone(), 2, makeBriefing());
        expect(picked[0]).not.toBe(GORNJA_ROVNA);
        expect(picked).toEqual([PREOCICA]);
    });

    it('two defended candidates: the weaker is chosen over the stronger with more approaches and the earlier name', () => {
        const picked = selectOpportunityTargets(makeZone([GORNJA_ROVNA, KACUNI]), 4, makeBriefing());
        expect(picked).toEqual([KACUNI, GORNJA_ROVNA]);
    });

    it('equal estimates: today\'s order holds (approach count, then name)', () => {
        const state = makeState({
            b303: brigade('arbih_303rd', DEFENDER, GORNJA_ROVNA, 900),
            b733: brigade('arbih_733rd', DEFENDER, KACUNI, 900),
        });
        const picked = selectOpportunityTargets(makeZone([KACUNI, GORNJA_ROVNA]), 4, makeBriefing({}, state));
        expect(picked).toEqual([GORNJA_ROVNA, KACUNI]);
    });

    it('a non-bilateral briefing keeps today\'s order and never computes the estimate', () => {
        const spy = vi.spyOn(operationPreparation, 'estimateSectorDefensePower');
        const picked = selectOpportunityTargets(makeZone(), 4, makeBriefing({ bilateral_offensive: false }));
        expect(picked).toEqual([GORNJA_ROVNA, PREOCICA]);
        expect(spy).not.toHaveBeenCalled();
        // Positive control: the spy does see the planner's calls (so the line above is not vacuous),
        // and the estimate is computed once per candidate, not once per comparison.
        selectOpportunityTargets(makeZone(), 4, makeBriefing());
        expect(spy).toHaveBeenCalledTimes(3);
        spy.mockRestore();
    });

    it('a purpose-null cell stays vetoed: weakest-first does not shop past the primary-proposal veto', () => {
        // Only Gornja Rovna is a campaign objective. The undefended Preočica sorts after it on the
        // campaign key, so the primary proposal keeps its purpose; Preočica has none and is dropped.
        const picked = selectOpportunityTargets(
            makeZone([GORNJA_ROVNA, PREOCICA]), 4,
            makeBriefing({ campaign_offensive_targets: [GORNJA_ROVNA] }),
        );
        expect(picked).toEqual([GORNJA_ROVNA]);
    });

    it('is deterministic: the same inputs give the same order whatever the candidate order', () => {
        const a = selectOpportunityTargets(makeZone([GORNJA_ROVNA, PREOCICA, KACUNI]), 6, makeBriefing());
        const b = selectOpportunityTargets(makeZone([KACUNI, PREOCICA, GORNJA_ROVNA]), 6, makeBriefing());
        expect(a).toEqual(b);
        expect(a).toEqual([PREOCICA, KACUNI, GORNJA_ROVNA]);
    });
});
