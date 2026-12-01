/**
 * ANCHOR-GARRISON (Fable consult 21; orchestrator rulings §161; companion to PLANNER-LOCKOUT §158.1).
 *
 * An authored opportunity operation leaves each of its OWN pocket-survival cells (the set its launch
 * predicate already requires held) its strongest brigade. On pl1 (the lockout build), APWB Pressure's
 * draw at week 113 took the 517th (1,800) out of Bihać town, leaving the HVO 101st (720) alone, and the
 * VRS took the town at week 120. The rule lives in the roster draw beside SOLE-DEFENDER-STRIP and
 * reuses its SOFT form: the brigade is deferred, a later roster entry substitutes, and it is
 * re-admitted (its cell recorded, §82) when an axis or the operation would fall under its floor, so a
 * launch is never blocked. Ranking: deployed line brigades of the candidate's own corps still standing
 * on the cell (brigades already drawn in this selection are gone), personnel then id.
 */
import { describe, expect, it } from 'vitest';

import {
    applyOpportunityDecision,
    buildProposalId,
    OPERATION_OPPORTUNITY_CATALOG,
    preflightOpportunityAdmission,
    runOpportunityEvaluationStep,
    type AxisPredicate,
    type OperationOpportunityDef,
} from '../src/sim/combat/operation_opportunities.js';
import {
    APWB_PRESSURE_94_OPPORTUNITY,
    BREZA_94_OPPORTUNITY,
    FIFTH_CORPS_OPPORTUNITIES,
    GRMEC_94_OPPORTUNITY,
    PAUK_94_95_OPPORTUNITY,
    SANA_95_OPPORTUNITY,
    TIGAR_SLOBODA_94_OPPORTUNITY,
    UNA_94_OPPORTUNITY,
} from '../src/sim/combat/operation_opportunity_catalog_5th_corps.js';
import type { CorpsCommandState, CorpsOperation, GameState } from '../src/state/game_state.js';

const CORPS = 'arbih_5th_corps';
const X = 'op:m:anchor';   // own rear cell, a pocket-survival anchor (no enemy contact)
const B = 'op:m:stage';    // staging, touches the objective
const T = 'op:m:target';   // objective (RS)
const R = 'op:m:rear';
const R2 = 'op:m:rear2';
const R3 = 'op:m:rear3';

type Spec = { loc: string; men?: number; corps?: string };

function buildState(specs: Record<string, Spec>, turn = 175): GameState {
    const cmd: CorpsCommandState = {
        command_span: 8, subordinate_count: 8, og_slots: 1, active_ogs: [], corps_exhaustion: 0,
        stance: 'defensive', active_operations: [],
    };
    return {
        schema_version: 0,
        meta: { turn, seed: 'test', phase: 'war' as const },
        factions: [],
        military: {
            formations: Object.fromEntries(Object.entries(specs).map(([id, s]) => [id, {
                id, name: id, kind: 'brigade', status: 'active', faction: 'RBiH',
                corps_id: s.corps ?? CORPS, personnel: s.men ?? 1000, location_osid: s.loc, home_osid: s.loc,
            }])),
            front_segments: {}, front_posture: {}, front_posture_regions: {}, front_pressure: {}, militia_pools: {},
            corps_command: { [CORPS]: cmd },
            war_front_edges_osid: [{ a: B, b: T }],
        },
        political: {
            political_controllers: { [X]: 'RBiH', [B]: 'RBiH', [R]: 'RBiH', [R2]: 'RBiH', [R3]: 'RBiH', [T]: 'RS' },
        } as unknown as GameState['political'],
        displacement: {} as GameState['displacement'],
    } as unknown as GameState;
}

const green: AxisPredicate = () => ({ green: true, reason: 'satisfied' });
const GREEN_EVALUATORS = {
    date_window: green, political_authorization: green, corps_readiness: green, logistics: green,
    staging_access: green, weather_season: green, commander_confidence: green, enemy_weakness: green,
    alliance_context: green, force_quality: green,
};

function fixtureDef(brigades: string[], survival?: string[], staging = B): OperationOpportunityDef {
    return {
        opportunity_id: 'fixture_anchor', name: 'Fixture Anchor', tier: 'T1', faction: 'RBiH',
        primary_corps: CORPS, family: 'fifth_corps',
        axes: [{ axis_id: 'main', name: 'Main', corps: CORPS, brigades, objectives: [T] }],
        staging_osid: staging, planning_duration: 3, citations: ['fixture'], historical_exit_class: 'partial_success',
        prerequisites: {
            date_window: 'required', political_authorization: 'n_a', corps_readiness: 'required', logistics: 'optional',
            staging_access: 'required', weather_season: 'n_a', commander_confidence: 'n_a', enemy_weakness: 'optional',
            alliance_context: 'n_a', force_quality: 'n_a', min_optional_axes: 0,
        },
        evaluators: GREEN_EVALUATORS,
        staff_recommendation: 'approve',
        ...(survival ? { pocket_survival_osids: survival } : {}),
    } as unknown as OperationOpportunityDef;
}

function approve(state: GameState, def: OperationOpportunityDef, turn = 175, commitment?: 'minimum' | 'standard'): CorpsOperation {
    runOpportunityEvaluationStep(state, turn, [def]);
    applyOpportunityDecision(
        state, turn, buildProposalId(def.opportunity_id, turn), 'approve', [def],
        commitment ? { commitment_profile: commitment } : {},
    );
    const op = state.military.corps_command![def.primary_corps]!.active_operations.find((o) => o.name === def.name);
    expect(op).toBeDefined();
    return op!;
}

describe('ANCHOR-GARRISON: the draw leaves an operation\'s own survival cell its strongest brigade', () => {
    it('defers the strongest brigade on an anchor; a later roster entry takes its place', () => {
        const state = buildState({ s: { loc: X, men: 1800 }, w: { loc: X, men: 720 }, y: { loc: R }, z: { loc: R2 }, q: { loc: R3 } });
        const op = approve(state, fixtureDef(['s', 'y', 'z', 'q'], [X]), 175, 'minimum');
        expect(op.participating_brigades).toEqual(['y', 'z']);
        expect(state.military.formations!.s!.location_osid).toBe(X);
    });

    it('draws a weaker brigade on the same anchor; exactly one brigade stays', () => {
        const state = buildState({ s: { loc: X, men: 1800 }, w: { loc: X, men: 720 }, y: { loc: R } });
        expect(approve(state, fixtureDef(['w', 's', 'y'], [X])).participating_brigades).toEqual(['w', 'y']);
        const other = buildState({ s: { loc: X, men: 1800 }, w: { loc: X, men: 720 }, y: { loc: R } });
        expect(approve(other, fixtureDef(['s', 'w', 'y'], [X])).participating_brigades).toEqual(['w', 'y']);
    });

    it('holds the next-strongest when the strongest was drawn earlier in the same selection', () => {
        // s stands on the staging cell's twin? No: s is drawn on another axis first (exempt by staging there).
        const state = buildState({ s: { loc: X, men: 1800 }, w: { loc: X, men: 720 }, y: { loc: R }, z: { loc: R2 } });
        const def = fixtureDef(['w', 'y', 'z'], [X]);
        const twoAxes: OperationOpportunityDef = {
            ...def,
            axes: [
                { axis_id: 'first', name: 'First', corps: CORPS, brigades: ['s'], objectives: [T], staging_osid: X },
                def.axes[0]!,
            ],
        };
        const op = approve(state, twoAxes);
        expect(op.axes!.map((a) => [a.axis_id, a.assigned_brigades])).toEqual([['first', ['s']], ['main', ['y', 'z']]]);
    });

    it('draws as today from the staging cell or a cell beside an objective', () => {
        const staged = buildState({ s: { loc: X, men: 1800 }, y: { loc: R }, z: { loc: R2 } });
        expect(approve(staged, fixtureDef(['s', 'y', 'z'], [X], X)).participating_brigades).toEqual(['s', 'y', 'z']);
        const beside = buildState({ s: { loc: B, men: 1800 }, y: { loc: R }, z: { loc: R2 } });
        expect(approve(beside, fixtureDef(['s', 'y', 'z'], [B], R3)).participating_brigades).toEqual(['s', 'y', 'z']);
    });

    it('re-admits the anchor brigade under the floor and records its cell (§82); no launch is blocked', () => {
        const state = buildState({ s: { loc: X, men: 1800 }, y: { loc: R }, z: { loc: R2 } });
        state.military.formations!.z!.disrupted_turns = 2;
        const def = fixtureDef(['s', 'y', 'z'], [X]);
        expect(preflightOpportunityAdmission(state, def, def.axes, 'standard', 175)).toMatchObject({
            admitted: true, selected_participants: 2,
        });
        const op = approve(state, def);
        expect(op.participating_brigades).toEqual(['s', 'y']);
        expect(op.drawn_sole_defender_cells).toEqual({ s: X });
    });

    it('a definition with no survival set draws byte-identically', () => {
        const a = approve(buildState({ s: { loc: X, men: 1800 }, y: { loc: R }, z: { loc: R2 } }), fixtureDef(['s', 'y', 'z']));
        const b = approve(buildState({ s: { loc: X, men: 1800 }, y: { loc: R }, z: { loc: R2 } }), fixtureDef(['s', 'y', 'z'], []));
        expect(a.participating_brigades).toEqual(['s', 'y', 'z']);
        expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    });

    it('ranks within the brigade\'s own corps: a stronger brigade of another corps does not take its place', () => {
        const state = buildState({ s: { loc: X, men: 1000 }, o: { loc: X, men: 2500, corps: 'arbih_7th_corps' }, y: { loc: R }, z: { loc: R2 } });
        expect(approve(state, fixtureDef(['s', 'y', 'z'], [X])).participating_brigades).toEqual(['y', 'z']);
    });

    it('breaks a personnel tie by id', () => {
        const state = buildState({ b2: { loc: X, men: 1500 }, b1: { loc: X, men: 1500 }, y: { loc: R } });
        // b1 sorts first, so b1 is the anchor's brigade: b2 is drawn, b1 deferred.
        expect(approve(state, fixtureDef(['b1', 'b2', 'y'], [X])).participating_brigades).toEqual(['b2', 'y']);
    });

    it('a brigade with a movement order is not standing on the anchor and is not ranked', () => {
        const state = buildState({ s: { loc: X, men: 1800 }, w: { loc: X, men: 720 }, y: { loc: R }, z: { loc: R2 } });
        state.military.brigade_movement_orders = {
            s: { destination_sids: [R3], stance: 'column' },
        } as unknown as GameState['military']['brigade_movement_orders'];
        // s is leaving, so w is the brigade that stays: w is deferred.
        expect(approve(state, fixtureDef(['w', 'y', 'z'], [X])).participating_brigades).toEqual(['y', 'z']);
    });

    it('preflight and spawn agree, and the draw is deterministic', () => {
        const mk = () => buildState({ s: { loc: X, men: 1800 }, y: { loc: R }, z: { loc: R2 }, q: { loc: R3 } });
        const def = fixtureDef(['s', 'y', 'z', 'q'], [X]);
        const pre = preflightOpportunityAdmission(mk(), def, def.axes, 'standard', 175);
        const op = approve(mk(), def);
        expect(pre).toMatchObject({ admitted: true, selected_participants: op.participating_brigades.length });
        expect(JSON.stringify(approve(mk(), def))).toBe(JSON.stringify(op));
    });
});

describe('ANCHOR-GARRISON: the data', () => {
    it('every 5th Corps definition whose launch predicate reads a survival set carries it; no other definition does', () => {
        const withSet = [SANA_95_OPPORTUNITY, TIGAR_SLOBODA_94_OPPORTUNITY, APWB_PRESSURE_94_OPPORTUNITY,
            UNA_94_OPPORTUNITY, BREZA_94_OPPORTUNITY, PAUK_94_95_OPPORTUNITY, GRMEC_94_OPPORTUNITY];
        for (const def of withSet) {
            expect(def.pocket_survival_osids?.length ?? 0, def.opportunity_id).toBeGreaterThan(0);
            expect(def.pocket_survival_osids, def.opportunity_id).toContain('op:bihac:bihac_2');
        }
        const ids = new Set(withSet.map((d) => d.opportunity_id));
        for (const def of [...OPERATION_OPPORTUNITY_CATALOG, ...FIFTH_CORPS_OPPORTUNITIES]) {
            if (!ids.has(def.opportunity_id)) expect(def.pocket_survival_osids, def.opportunity_id).toBeUndefined();
        }
    });

    it("pl1's week-113 fixture: APWB Pressure does not draw the 517th out of Bihać town", () => {
        // Positions at t112 on pl1 hist (597b739b8), the turn before the draw; personnel as logged.
        const at: Record<string, Spec> = {
            arbih_502nd_vitezka_mountain: { loc: 'op:bihac:brekovica_2', men: 1800 },
            arbih_503rd_slavna_mountain: { loc: 'op:bosanska_krupa:otoka_2', men: 1129 },
            arbih_505th_vitezka_mountain: { loc: 'op:bihac:brekovica_2', men: 1800 },
            arbih_506th_mountain: { loc: 'op:bosanska_krupa:veliki_badic', men: 996 },
            arbih_510th_bosnian_liberation: { loc: 'op:bihac:brekovica_2', men: 1800 },
            arbih_517th_light: { loc: 'op:bihac:bihac_2', men: 1800 },
            hvo_101st_bihac: { loc: 'op:bihac:bihac_2', men: 720 },
        };
        const mk = (): GameState => {
            const s = buildState(at, 113);
            const pc = s.political!.political_controllers as Record<string, string>;
            for (const spec of Object.values(at)) pc[spec.loc] = 'RBiH';
            pc['op:cazin:cazin_2'] = 'RBiH';
            for (const o of APWB_PRESSURE_94_OPPORTUNITY.axes[0]!.objectives) pc[o] = 'RBiH';
            s.military.war_front_edges_osid = [];
            return s;
        };
        const real: OperationOpportunityDef = { ...APWB_PRESSURE_94_OPPORTUNITY, evaluators: GREEN_EVALUATORS };
        const withRule = approve(mk(), real, 113, 'standard');
        expect(withRule.participating_brigades).not.toContain('arbih_517th_light');
        expect(withRule.participating_brigades.length).toBeGreaterThan(0);
        // Positive control: without the survival set the same draw takes the 517th.
        const { pocket_survival_osids: _omit, ...noSet } = real;
        const without = approve(mk(), noSet as OperationOpportunityDef, 113, 'standard');
        expect(without.participating_brigades).toContain('arbih_517th_light');
    });
});
