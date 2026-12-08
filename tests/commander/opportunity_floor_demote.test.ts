/**
 * OPPORTUNITY-FLOOR-DEMOTE (§205.4 flag, rulings §388.2 route (b) and §391.4, S1). With the flag
 * on, a cell this plan's own launch floor would refuse now sorts last, ahead of every existing
 * key; nothing is dropped. Off, the order is today's and the estimate is never read. The launch
 * estimate is stubbed per objective; pure cases pass the flag explicitly; the last cases pin the
 * floor and the shipped value.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CorpsOperation, FactionId, FormationState, GameState } from '../../src/state/game_state.js';
import type { SpatialContext } from '../../src/sim/spatial_context.js';
import type { CommanderBriefing, ZoneAssessment } from '../../src/sim/combat/commander/commander_state.js';
import * as operationPreparation from '../../src/sim/combat/operation_preparation.js';
import { OPPORTUNITY_LAUNCH_FLOOR, selectOpportunityTargets } from '../../src/sim/combat/commander/plan.js';
import { OPPORTUNITY_FLOOR_DEMOTE } from '../../src/sim/combat/bot_constants.js';
import { MIN_LAUNCH_FORCE_RATIO_FLOOR } from '../../src/sim/combat/sector_offensive.js';

const ATTACKER: FactionId = 'RBiH';
const DEFENDER: FactionId = 'RS';
// Strong: most approaches, earliest name. Today's order is STRONG, EMPTY, WEAK.
const STRONG = 'op:ilidza:a_strong';
const EMPTY = 'op:ilidza:b_empty';
const WEAK = 'op:ilidza:c_weak';
const REAR_CHAIN = Array.from({ length: 7 }, (_, i) => `op:ilidza:rear_${i}`);
const REAR = REAR_CHAIN[0]!;
const STAGING = ['op:hadzici:s1', 'op:hadzici:s2', 'op:hadzici:s3', 'op:hadzici:s4'];
const PLAN_BRIGADES = ['arbih_102', 'arbih_152', 'arbih_17_muslim'];

const brigade = (id: string, faction: FactionId, loc: string, personnel: number): FormationState => ({
    id, faction, name: id, created_turn: 0, status: 'active', assignment: null, kind: 'brigade',
    personnel, cohesion: 60, tags: [], location_osid: loc, home_osid: loc, hq_sid: 'S1',
} as unknown as FormationState);

function makeState(): GameState {
    const pc: Record<string, FactionId> = { [STRONG]: DEFENDER, [EMPTY]: DEFENDER, [WEAK]: DEFENDER };
    for (const s of STAGING) pc[s] = ATTACKER;
    for (const r of REAR_CHAIN) pc[r] = DEFENDER;
    return {
        meta: { turn: 93, phase: 'war' },
        factions: [{ id: ATTACKER }, { id: DEFENDER }],
        military: { formations: { s: brigade('rs_strong', DEFENDER, STRONG, 2000) } },
        political: { political_controllers: pc, control_events: [] },
    } as unknown as GameState;
}

function makeBriefing(overrides: Partial<CommanderBriefing> = {}): CommanderBriefing {
    const adjacency = new Map<string, readonly string[]>([
        [STRONG, [...STAGING, REAR]],
        [EMPTY, [...STAGING.slice(0, 3), REAR]],
        [WEAK, [...STAGING.slice(0, 2), REAR]],
        [REAR, [STRONG, EMPTY, WEAK, REAR_CHAIN[1]!]],
        ...REAR_CHAIN.slice(1).map((r, i) => [r, [REAR_CHAIN[i]!, ...(REAR_CHAIN[i + 2] ? [REAR_CHAIN[i + 2]!] : [])]] as const),
        [STAGING[0]!, [STRONG, EMPTY, WEAK]],
        [STAGING[1]!, [STRONG, EMPTY, WEAK]],
        [STAGING[2]!, [STRONG, EMPTY]],
        [STAGING[3]!, [STRONG]],
    ]);
    const spatial = {
        adjacency,
        sharedBoundaryAdjacency: adjacency,
        friendlyOsidsByFaction: new Map([[ATTACKER, new Set(STAGING)]]),
        componentsByFaction: new Map(),
        computedAtTurn: 93,
        phase: 'pre-combat',
    } as unknown as SpatialContext;
    return {
        corps_id: 'arbih_1st_corps',
        faction: ATTACKER,
        turn: 93,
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
        campaign_offensive_targets: [STRONG, EMPTY, WEAK],
        campaign_hold_targets: [],
        campaign_stance_ceiling: null,
        campaign_sync_role: null,
        campaign_sync_targets: [],
        bilateral_offensive: false,
        state_ref: makeState(),
        ...overrides,
    } as CommanderBriefing;
}

function makeZone(enemy: string[] = [STRONG, EMPTY, WEAK]): ZoneAssessment {
    return {
        zone_id: 'zone:arbih_1st_corps:hadzici' as ZoneAssessment['zone_id'],
        corps_id: 'arbih_1st_corps',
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

/** Stub the launch estimate: ratio per objective (default 1.0). */
function stubRatios(byObjective: Record<string, number>) {
    return vi.spyOn(operationPreparation, 'estimateForceRatio').mockImplementation(
        (_state: GameState, op: CorpsOperation) => byObjective[op.objectives?.[0] ?? ''] ?? 1.0,
    );
}

afterEach(() => vi.restoreAllMocks());

describe('OPPORTUNITY_FLOOR_DEMOTE', () => {
    it('1. off: today\'s order, and the launch estimate is never read', () => {
        const spy = stubRatios({ [STRONG]: 0.1 });
        expect(selectOpportunityTargets(makeZone(), 6, makeBriefing(), PLAN_BRIGADES, false)).toEqual([STRONG, EMPTY, WEAK]);
        expect(spy).not.toHaveBeenCalled();
    });

    it('2. on: the refused top cell sorts last; the rest keep their order', () => {
        stubRatios({ [STRONG]: 0.2 });
        expect(selectOpportunityTargets(makeZone(), 6, makeBriefing(), PLAN_BRIGADES, true)).toEqual([EMPTY, WEAK, STRONG]);
    });

    it('3. on: with no refusal the order is today\'s', () => {
        stubRatios({});
        expect(selectOpportunityTargets(makeZone(), 6, makeBriefing(), PLAN_BRIGADES, true)).toEqual([STRONG, EMPTY, WEAK]);
    });

    it('4. on: nothing is dropped, even when every cell is refused (order then today\'s)', () => {
        stubRatios({ [STRONG]: 0.1, [EMPTY]: 0.1, [WEAK]: 0.1 });
        expect(selectOpportunityTargets(makeZone(), 6, makeBriefing(), PLAN_BRIGADES, true)).toEqual([STRONG, EMPTY, WEAK]);
    });

    it('5. on: a ratio at the floor is not refused', () => {
        stubRatios({ [STRONG]: OPPORTUNITY_LAUNCH_FLOOR });
        expect(selectOpportunityTargets(makeZone(), 6, makeBriefing(), PLAN_BRIGADES, true)[0]).toBe(STRONG);
    });

    it('6. on: the purpose veto reads today\'s primary, so no plan is dropped; a refused only-purposed cell is kept', () => {
        stubRatios({ [STRONG]: 0.2 });
        const onlyStrong = makeBriefing({ campaign_offensive_targets: [STRONG] });
        // WEAK has no purpose here: today's list is [STRONG]; demotion cannot drop it or the plan.
        expect(selectOpportunityTargets(makeZone([STRONG, WEAK]), 6, onlyStrong, PLAN_BRIGADES, false)).toEqual([STRONG]);
        expect(selectOpportunityTargets(makeZone([STRONG, WEAK]), 6, onlyStrong, PLAN_BRIGADES, true)).toEqual([STRONG]);
        // Both purposed: the refused campaign cell goes last; unrefused, it keeps its rank.
        const both = makeBriefing({ campaign_offensive_targets: [STRONG, WEAK] });
        expect(selectOpportunityTargets(makeZone([STRONG, WEAK]), 6, both, PLAN_BRIGADES, true)).toEqual([WEAK, STRONG]);
        stubRatios({});
        expect(selectOpportunityTargets(makeZone([STRONG, WEAK]), 6, both, PLAN_BRIGADES, true)).toEqual([STRONG, WEAK]);
    });

    it('7. on: the estimate reads the plan\'s brigades against one candidate at a time, once each', () => {
        const spy = stubRatios({});
        selectOpportunityTargets(makeZone(), 6, makeBriefing(), PLAN_BRIGADES, true);
        expect(spy).toHaveBeenCalledTimes(3);
        const ops = spy.mock.calls.map((call) => call[1] as CorpsOperation);
        expect(ops.map((op) => op.objectives)).toEqual([[STRONG], [EMPTY], [WEAK]]);
        for (const op of ops) expect(op.participating_brigades).toEqual(PLAN_BRIGADES);
    });

    it('8. on: without plan brigades the order is today\'s', () => {
        stubRatios({ [STRONG]: 0.1 });
        expect(selectOpportunityTargets(makeZone(), 6, makeBriefing(), undefined, true)).toEqual([STRONG, EMPTY, WEAK]);
    });

    it('9. the plan-time floor is the launch floor', () => {
        expect(OPPORTUNITY_LAUNCH_FLOOR).toBe(MIN_LAUNCH_FORCE_RATIO_FLOOR);
    });

    it('10. the shipped value is off', () => {
        expect(OPPORTUNITY_FLOOR_DEMOTE).toBe(false);
    });
});
