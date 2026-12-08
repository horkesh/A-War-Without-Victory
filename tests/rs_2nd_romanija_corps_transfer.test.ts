import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runScenario } from '../src/scenario/scenario_runner.js';
import { loadCorpsReorganisationEvents } from '../src/sim/corps_reorganisation.js';
import type { GameState } from '../src/state/game_state.js';

const root = process.cwd();
const scenario = join(root, 'data/scenarios/apr1992_definitive_188w.json');

// calib-oct95af §398.1, §405 (turn 30 = 1 Nov 1992). Dated corps transfers look formations up by STATE id, with no
// oob alias step, so an unknown id is silently a no-op. The 2nd Romanija is absent at t0
// (oob_t0_spawn_completeness) and spawns on turn 1 under a generated id. This pins that id
// to the brigade: if spawn order ever changes, this fails instead of the transfer moving
// the wrong brigade or nothing.
describe('2nd Romanija transfer to the Drina Corps', () => {
    it('ships a t30 transfer of F_RS_0002 to vrs_drina', async () => {
        const events = await loadCorpsReorganisationEvents(root);
        expect(events.find((e) => e.id === 'rs_2nd_romanija_to_drina_corps')).toMatchObject({
            type: 'corps_transfer', trigger_turn: 30, target_corps_id: 'vrs_drina', formation_ids: ['F_RS_0002'],
        });
    });

    it('F_RS_0002 is the 2nd Romanija after turn 1, under the SRK', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'awwv-2nd-romanija-'));
        try {
            let last: GameState | null = null;
            await runScenario({
                scenarioPath: scenario,
                baseDir: root,
                weeksOverride: 1,
                outDirOverride: join(dir, 'runner'),
                consoleDiagnostics: false,
                diagnosticTurnBoundaryObserver: ({ state }) => { last = state; },
            });
            const formations = (last as GameState | null)?.military.formations ?? {};
            const f = formations.F_RS_0002;
            expect(f?.tags ?? []).toContain('oob:rs_2nd_romanija_brigade');
            expect(f?.corps_id).toBe('vrs_sarajevo_romanija');
            expect(formations.vrs_drina).toBeDefined();
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    }, 600_000);
});
