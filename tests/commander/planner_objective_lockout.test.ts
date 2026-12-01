/**
 * PLANNER-LOCKOUT (Fable consult 20 appendix A; orchestrator rulings §158.1).
 *
 * When an operation fails twice at a cell, the corps books a lockout on it
 * (`recordFailedObjectives`, sector_offensive.ts). The bot builder already honours the lockout
 * (emit.ts, RF-AI2), but the planner did not: the corps planned the locked cell, concentrated
 * for weeks, reported "launched", and the builder then dropped every objective (`no_objectives`).
 * On main 45e40fca7 (historical) 80 of 183 plan cycles that reached launch built nothing; the
 * ARBiH 5th Corps planned Ripač and Gornja Suvaja 18 times for nothing.
 *
 * The planner now applies the builder's own test (`cooldown_until_turn > briefing.turn` drops the
 * cell) after the contain filter, with no fallback. The writer, the threshold, the lockout lengths,
 * the catastrophic cooldown (which keeps its fallback) and the builder are unchanged.
 */
import { describe, expect, it } from 'vitest';
import type { FactionId, FormationState } from '../../src/state/game_state.js';
import type { SpatialContext } from '../../src/sim/spatial_context.js';
import type {
    BrigadeEvaluation,
    CommanderBriefing,
    ZoneAssessment,
} from '../../src/sim/combat/commander/commander_state.js';
import { createOpportunityPlan } from '../../src/sim/combat/commander/plan.js';

const FACTION: FactionId = 'RBiH';
// Main's week-57 situation (the plan that launched at week 59 and built nothing), reduced to
// real cell names. At week 56 the 5th Corps' ledger reads Ripač and Gornja Suvaja at
// failure_count 2, cooldown_until_turn 64 (main hist, resumed from lane C s52's sw2 save_w39).
const RIPAC = 'op:bihac:ripac';
const GORNJA_SUVAJA = 'op:bosanska_krupa:gornja_suvaja';
const OPEN_CELL = 'op:bihac:open_cell';
const STAGING_ZONE = 'zone:arbih_5th_corps:op:bihac:bihac_2' as ZoneAssessment['zone_id'];
const TURN = 57;
const LOCKED_UNTIL = 64;

const BRIGADE_IDS = ['test_5c_b1', 'test_5c_b2', 'test_5c_b3', 'test_5c_b4'];

const brigade = (id: string): FormationState => ({
    id, faction: FACTION, name: id, created_turn: 0, status: 'active', assignment: null, kind: 'brigade',
    personnel: 1500, cohesion: 60, tags: [], location_osid: 'op:bihac:bihac_2', home_osid: 'op:bihac:bihac_2', hq_sid: 'S1',
} as unknown as FormationState);

const evaluation = (id: string, fitness: number): BrigadeEvaluation => ({
    brigade_id: id,
    fitness_offense: fitness,
    fitness_defense: 1,
    fitness_garrison: 1,
    equipment_class: undefined,
    equipment_priority: 0,
    tier: 'main_effort',
    is_combat_effective: true,
    is_disrupted: false,
    is_on_loan: false,
    is_home_defense: false,
    morale: 80,
    current_zone: STAGING_ZONE,
});

const POOL: BrigadeEvaluation[] = BRIGADE_IDS.map((id, i) => evaluation(id, 10 - i));

function makeBriefing(
    failed: CommanderBriefing['failed_offensive_objectives'],
    overrides: Partial<CommanderBriefing> = {},
): CommanderBriefing {
    return {
        corps_id: 'arbih_5th_corps',
        faction: FACTION,
        turn: TURN,
        // No adjacency: the reachability helpers pass candidates through (their unit-test contract),
        // so the lockout is the only filter that differs between the cases below.
        spatial: {} as unknown as SpatialContext,
        sectors: [],
        brigades: BRIGADE_IDS.map(brigade),
        supply_by_osid: null,
        ethnic_map: null,
        graph_analysis: null,
        front_geometry: { own_salients: [], enemy_salients: [], line_shortening_scores: new Map(), critical_holds: [] },
        intel_data: null,
        doctrine_stance: 'offensive',
        corps_stance: 'balanced',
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
        campaign_offensive_targets: [RIPAC, GORNJA_SUVAJA, OPEN_CELL],
        campaign_hold_targets: [],
        campaign_stance_ceiling: null,
        campaign_sync_role: null,
        campaign_sync_targets: [],
        bilateral_offensive: false,
        state_ref: undefined,
        failed_offensive_objectives: failed,
        ...overrides,
    } as unknown as CommanderBriefing;
}

function makeZone(enemy: string[]): ZoneAssessment {
    return {
        zone_id: STAGING_ZONE,
        corps_id: 'arbih_5th_corps',
        faction: FACTION,
        osids: ['op:bihac:bihac_2'],
        front_edge_count: 4,
        depth: 3,
        corridor_width: 3,
        population_value: 50000,
        strategic_value: 5,
        posture: 'balanced',
        commitment_ratio: 1,
        garrison_budget: 1,
        assigned_brigades: [],
        surplus_brigades: [...BRIGADE_IDS],
        deficit: 0,
        is_main_body: true,
        enemy_adjacent_osids: enemy,
        is_must_hold: false,
    } as unknown as ZoneAssessment;
}

const LOCKED = { cooldown_until_turn: LOCKED_UNTIL, failure_count: 2 };

function plan(enemy: string[], failed: CommanderBriefing['failed_offensive_objectives'], overrides: Partial<CommanderBriefing> = {}, isLocal = false) {
    return createOpportunityPlan(makeBriefing(failed, overrides), makeZone(enemy), POOL, 4, TURN, isLocal);
}

describe('PLANNER-LOCKOUT: the planner does not plan a cell the builder has locked out', () => {
    it("main's week-57 fixture: with Ripač and Gornja Suvaja locked, the 5th Corps does not plan Ripač", () => {
        const before = plan([RIPAC, GORNJA_SUVAJA], {});
        expect(before?.plan?.target_osids).toContain(RIPAC); // positive control: unlocked, it is planned
        const after = plan([RIPAC, GORNJA_SUVAJA], { [RIPAC]: LOCKED, [GORNJA_SUVAJA]: LOCKED });
        expect(after).toBeNull();
    });

    it('a locked first candidate: the next candidate is planned', () => {
        const decision = plan([RIPAC, OPEN_CELL], { [RIPAC]: LOCKED });
        expect(decision?.plan?.target_osids).toEqual([OPEN_CELL]);
    });

    it('every candidate locked: no plan forms (no fallback)', () => {
        expect(plan([RIPAC, GORNJA_SUVAJA, OPEN_CELL], {
            [RIPAC]: LOCKED, [GORNJA_SUVAJA]: LOCKED, [OPEN_CELL]: LOCKED,
        })).toBeNull();
        // The local (besieged) call goes through the same filter.
        expect(plan([RIPAC], { [RIPAC]: LOCKED }, {}, true)).toBeNull();
    });

    it('no lockout in force: the plan is byte-identical', () => {
        const none = plan([RIPAC, GORNJA_SUVAJA, OPEN_CELL], {});
        const absent = plan([RIPAC, GORNJA_SUVAJA, OPEN_CELL], undefined);
        // Lapsed lockouts and a lockout that ends this very turn (the builder's `<=` test) do not filter.
        const lapsed = plan([RIPAC, GORNJA_SUVAJA, OPEN_CELL], {
            [RIPAC]: { cooldown_until_turn: TURN, failure_count: 2 },
            [GORNJA_SUVAJA]: { cooldown_until_turn: TURN - 5, failure_count: 3 },
            // A failure below the threshold carries no lockout (cooldown 0).
            [OPEN_CELL]: { cooldown_until_turn: 0, failure_count: 1 },
        });
        expect(none).not.toBeNull();
        expect(JSON.stringify(absent)).toBe(JSON.stringify(none));
        expect(JSON.stringify(lapsed)).toBe(JSON.stringify(none));
    });

    it('a lockout ending next turn still filters (strict >, as the builder)', () => {
        const decision = plan([RIPAC, OPEN_CELL], { [RIPAC]: { cooldown_until_turn: TURN + 1, failure_count: 2 } });
        expect(decision?.plan?.target_osids).toEqual([OPEN_CELL]);
    });

    it('reads the briefing turn, as the builder does', () => {
        // The builder tests `cooldown_until_turn <= briefing.turn`; the planner reads the same turn.
        const decision = createOpportunityPlan(
            makeBriefing({ [RIPAC]: { cooldown_until_turn: 60, failure_count: 2 } }, { turn: 60 }),
            makeZone([RIPAC]), POOL, 4, TURN, false,
        );
        expect(decision?.plan?.target_osids).toEqual([RIPAC]);
    });

    it('the catastrophic cooldown keeps its fallback', () => {
        // Every candidate lost in a recent operation: the catastrophic set falls back to the full
        // list (unchanged), so a plan still forms when no failed-objective lockout is in force.
        const previous = {
            operation_history: [{ osids_lost: [RIPAC, OPEN_CELL], ended_turn: TURN - 1 }],
        } as unknown as CommanderBriefing['previous_state'];
        const decision = plan([RIPAC, OPEN_CELL], {}, { previous_state: previous });
        expect(decision?.plan?.target_osids).toContain(RIPAC);
    });

    it('a bilateral plan passes through the same filter', () => {
        const state = {
            meta: { turn: TURN, phase: 'war' },
            factions: [{ id: FACTION }, { id: 'HRHB' }],
            political: {
                political_controllers: { [RIPAC]: 'HRHB', [OPEN_CELL]: 'HRHB' },
                control_events: [],
            },
        } as unknown as CommanderBriefing['state_ref'];
        const overrides: Partial<CommanderBriefing> = {
            bilateral_offensive: true,
            state_ref: state,
            campaign_offensive_targets: [RIPAC, OPEN_CELL],
        };
        const open = plan([RIPAC, OPEN_CELL], {}, overrides);
        expect(open?.plan?.target_osids).toContain(RIPAC);
        const decision = plan([RIPAC, OPEN_CELL], { [RIPAC]: LOCKED }, overrides);
        expect(decision?.plan?.target_osids).toEqual([OPEN_CELL]);
        expect(plan([RIPAC], { [RIPAC]: LOCKED }, overrides)).toBeNull();
    });
});
