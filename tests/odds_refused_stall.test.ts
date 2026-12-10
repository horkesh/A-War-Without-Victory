import { afterEach, describe, expect, it } from 'vitest';
import {
    ODDS_REFUSED_STALL_TURNS,
    isOddsRefusedStallEnabled,
    setOddsRefusedStallOverride,
} from '../src/sim/combat/odds_refused_stall.js';
import { updateSectorOffensiveResults } from '../src/sim/combat/sector_offensive.js';
import { deriveOperationEndRule } from '../src/scenario/operation_end_rule.js';
import type { CorpsOperation, FormationState, GameState, OperationAxis } from '../src/state/game_state.js';
import { CURRENT_SCHEMA_VERSION } from '../src/state/game_state.js';

// ODDS-REFUSED-STALL (§584): an axis whose brigades all stand in contact with the objective and
// neither attack nor move stalls after ODDS_REFUSED_STALL_TURNS idle turns instead of four.

const OBJ = 'op:target:obj';
const FRONT = 'op:front:approach';
const REAR = 'op:rear:staging';

function brigade(id: string, loc: string): FormationState {
    return {
        id, faction: 'RBiH', corps_id: 'c5', name: id, created_turn: 1, status: 'active',
        assignment: null, kind: 'brigade', personnel: 1000, cohesion: 80, hq_sid: 'S1',
        location_osid: loc, posture: 'defend', tags: [],
    } as unknown as FormationState;
}

function axis(brigades: string[]): OperationAxis {
    return {
        axis_id: 'main', name: 'Main', assigned_brigades: brigades, objectives: [OBJ],
        current_objective_index: 0, status: 'executing', failure_count: 0,
        consecutive_failures_on_current: 0, momentum: 0, attack_attempt_count: 0,
        objective_capture_count: 0, movement_only_execution_turns: 0, idle_execution_turn_streak: 0,
    };
}

function makeState(locs: Record<string, string>, type: 'sector_attack' | 'probe' = 'sector_attack'): GameState {
    const formations: Record<string, FormationState> = {
        c5: { id: 'c5', faction: 'RBiH', name: 'Corps', created_turn: 1, status: 'active', assignment: null, kind: 'corps', personnel: 50, cohesion: 80, hq_sid: 'S1', tags: [] } as unknown as FormationState,
    };
    for (const [id, loc] of Object.entries(locs)) formations[id] = brigade(id, loc);
    return {
        schema_version: CURRENT_SCHEMA_VERSION,
        meta: { turn: 30, phase: 'war', seed: 'odds-refused-stall' } as any,
        military: {
            formations,
            corps_front_sectors: {},
            corps_command: {
                c5: {
                    command_span: 5, subordinate_count: 2, og_slots: 1, active_ogs: [], corps_exhaustion: 0,
                    stance: 'offensive',
                    active_operations: [{
                        name: 'Test Op', type, phase: 'execution', started_turn: 25, phase_started_turn: 28,
                        participating_brigades: Object.keys(locs), objectives: [OBJ], current_objective_index: 0,
                        attack_attempt_count: 0, objective_capture_count: 0, movement_only_execution_turns: 0,
                        idle_execution_turn_streak: 0, failure_count: 0, consecutive_failures_on_current: 0,
                        axes: [axis(Object.keys(locs))],
                    }],
                },
            },
            war_front_edges_osid: [{ a: FRONT, b: OBJ }],
        } as any,
        political: { political_controllers: { [FRONT]: 'RBiH', [REAR]: 'RBiH', [OBJ]: 'RS' } } as any,
    } as unknown as GameState;
}

function runTurns(state: GameState, n: number): OperationAxis {
    for (let i = 0; i < n; i++) {
        updateSectorOffensiveResults(state);
        state.meta!.turn = (state.meta!.turn ?? 0) + 1;
    }
    return (state.military.corps_command as any).c5.active_operations[0].axes[0] as OperationAxis;
}

afterEach(() => setOddsRefusedStallOverride(null));

describe('ODDS-REFUSED-STALL flag', () => {
    it('is ON by default (env unset, §585) and OFF only on an explicit off value', () => {
        const prev = process.env.AWWV_ODDS_REFUSED_STALL;
        delete process.env.AWWV_ODDS_REFUSED_STALL;
        try {
            expect(isOddsRefusedStallEnabled()).toBe(true);
            process.env.AWWV_ODDS_REFUSED_STALL = '0';
            expect(isOddsRefusedStallEnabled()).toBe(false);
            delete process.env.AWWV_ODDS_REFUSED_STALL;
        } finally {
            if (prev !== undefined) process.env.AWWV_ODDS_REFUSED_STALL = prev;
        }
    });

    it('ON: an axis idle in contact stalls after the shortened threshold', () => {
        setOddsRefusedStallOverride(true);
        const state = makeState({ b1: FRONT, b2: FRONT });
        expect(runTurns(state, ODDS_REFUSED_STALL_TURNS - 1).status).toBe('executing');
        const ax = runTurns(state, 1);
        expect(ax.status).toBe('stalled');
        expect(ax.idle_execution_turn_streak).toBe(ODDS_REFUSED_STALL_TURNS);
    });

    it('OFF: the same axis keeps the four-turn idle threshold', () => {
        setOddsRefusedStallOverride(false);
        const state = makeState({ b1: FRONT, b2: FRONT });
        expect(runTurns(state, 3).status).toBe('executing');
        expect(runTurns(state, 1).status).toBe('stalled');
    });

    it('ON: one brigade not yet in contact keeps the march grace for the whole axis', () => {
        setOddsRefusedStallOverride(true);
        const state = makeState({ b1: FRONT, b2: REAR });
        expect(runTurns(state, 3).status).toBe('executing');
        expect(runTurns(state, 1).status).toBe('stalled');
    });

    it('ON: the end rule names the shortened stall; OFF reads it as unattributed', () => {
        const ended = {
            name: 'Op Test', type: 'sector_attack', phase: 'recovery', started_turn: 10, phase_started_turn: 30,
            participating_brigades: ['b1'], planning_phase_started_turn: 12, recovery_reason: 'no_logged_attempt',
            axes: [{ ...axis(['b1']), status: 'stalled', idle_execution_turn_streak: ODDS_REFUSED_STALL_TURNS, failure_count: ODDS_REFUSED_STALL_TURNS }],
        } as unknown as CorpsOperation;
        const ctx = { turn: 30, prior: { phase: 'execution' as const, phase_started_turn: 20 } };
        setOddsRefusedStallOverride(true);
        expect(deriveOperationEndRule(ended, ctx).end_rule).toBe('axis_odds_refused_stall');
        setOddsRefusedStallOverride(false);
        expect(deriveOperationEndRule(ended, ctx).end_rule).not.toBe('axis_odds_refused_stall');
    });
});
