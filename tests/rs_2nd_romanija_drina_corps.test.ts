import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runScenario } from '../src/scenario/scenario_runner.js';
import { loadOobBrigades } from '../src/scenario/oob_loader.js';
import { loadCorpsReorganisationEvents } from '../src/sim/corps_reorganisation.js';
import type { GameState } from '../src/state/game_state.js';

const root = process.cwd();
const scenario = join(root, 'data/scenarios/apr1992_definitive_188w.json');

// calib-oct95af §399.5 (B1′). The 2nd Romanija Motorized Brigade served the Drina Corps in
// the Olovo-Kladanj, Rogatica-Goražde and Han Pijesak-Žepa areas and was never deployed
// around Sarajevo (BB2 p.352; BB1 p.168; BB2 p.288 n37; BB1 p.465 lists it under the Drina
// Corps). Its OOB row carries corps vrs_drina from spawn. It is absent at t0
// (oob_t0_spawn_completeness) and spawns on turn 1 as the generated F_RS_0002, taking its
// corps from the OOB row. The dated corps_transfer route (§398) was dropped (§399.3): a
// transfer relabels a brigade without moving it.
describe('2nd Romanija under the Drina Corps from spawn', () => {
    it('the OOB row places it in the Drina Corps, home Sokolac', async () => {
        const row = (await loadOobBrigades(root)).find((b) => b.id === 'rs_2nd_romanija_brigade');
        expect(row).toMatchObject({ corps: 'vrs_drina', home_mun: 'sokolac' });
    });

    it('no dated corps transfer names it', async () => {
        const events = await loadCorpsReorganisationEvents(root);
        expect(events.filter((e) => e.type === 'corps_transfer' && e.formation_ids.includes('F_RS_0002'))).toEqual([]);
    });

    it('F_RS_0002 is the 2nd Romanija after turn 1, under the Drina Corps', async () => {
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
            expect(f?.corps_id).toBe('vrs_drina');
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    }, 600_000);
});
