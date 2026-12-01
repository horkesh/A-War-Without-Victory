import { describe, expect, it } from 'vitest';
import type { EdgeRecord } from '../src/map/settlements.js';
import { runNamedPhase, runTurn, type TurnContext } from '../src/sim/turn_pipeline.js';
import { missingSettlementEdges } from '../src/sim/turn_pipeline_types.js';
import type { GameState } from '../src/state/game_state.js';
import { CURRENT_SCHEMA_VERSION } from '../src/state/game_state.js';

function minimalWarState(seed = 'pipeline-skip-diagnostics'): GameState {
    return {
        schema_version: CURRENT_SCHEMA_VERSION,
        meta: {
            turn: 20,
            seed,
            phase: 'war',
            referendum_held: true,
            referendum_turn: 6,
            war_start_turn: 10,
        },
        factions: [
            { id: 'RBiH', profile: { authority: 10, legitimacy: 10, control: 10, logistics: 10, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] },
            { id: 'RS', profile: { authority: 10, legitimacy: 10, control: 10, logistics: 10, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] },
            { id: 'HRHB', profile: { authority: 10, legitimacy: 10, control: 10, logistics: 10, exhaustion: 0 }, areasOfResponsibility: [], supply_sources: [] },
        ],
        military: {
            formations: {},
            front_segments: {},
            front_posture: {},
            front_posture_regions: {},
            front_pressure: {},
            militia_pools: {},
        } as any,
        political: {
            political_controllers: { S1: 'RBiH', S2: 'RS' },
        } as any,
        displacement: {} as any,
    };
}

describe('phase pipeline skip diagnostics', () => {
    it('records a missing prerequisite skip in the turn report', async () => {
        // The last war step with a skipIf (sync-front-segments) retired with SD2 (schema 45, rulings §151);
        // the plumbing is proved on a synthetic step.
        let ran = false;
        const context = { state: minimalWarState(), input: { seed: 'missing-edges' }, report: { phases: [] } } as unknown as TurnContext;
        await runNamedPhase(context, { name: 'synthetic-needs-edges', skipIf: [missingSettlementEdges], run: () => { ran = true; } }, 'war');

        expect(ran).toBe(false);
        expect((context.report as any).phase_skip_diagnostics).toContainEqual({
            phase: 'war',
            step: 'synthetic-needs-edges',
            skip_reason: 'missing_settlement_edges',
        });
    });

    it('keeps normal war-phase diagnostic output deterministic', async () => {
        const edges: EdgeRecord[] = [{ a: 'S1', b: 'S2' }];
        const first = await runTurn(minimalWarState('normal-war'), { seed: 'normal-war', settlementEdges: edges });
        const second = await runTurn(minimalWarState('normal-war'), { seed: 'normal-war', settlementEdges: edges });

        expect(first.report.phases).toEqual(second.report.phases);
        expect((first.report as any).phase_skip_diagnostics).toEqual((second.report as any).phase_skip_diagnostics);
        expect((first.report as any).phase_skip_diagnostics ?? []).not.toContainEqual({
            phase: 'war',
            step: 'sync-front-segments',
            skip_reason: 'missing_settlement_edges',
        });
    });
});
