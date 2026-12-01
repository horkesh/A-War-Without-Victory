/**
 * S2 (rulings §1, §134.2a, §142.6): the in-sim peace phase is retired. Every scenario starts in
 * war (the loader refuses `start_lifecycle_phase: "peace"`), and only 'war' is ever written to
 * `meta.phase`. A pre-v40 save can still hold phase 'peace'; the desktop game refuses to advance
 * it ("Unknown phase"). The runner kept a peace branch (runOneTurn plus a second OOB creation)
 * that would play such a save on. Runner equals game (§136): it refuses it too.
 *
 * The saved fields (`PhaseName` 'peace', `meta.peace_scheduled_*`) and the UI's phase-0 views of
 * an old peace save go with THE SWEEP's migration (schema 45), not here.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { loadStateFromPath } from '../src/desktop/desktop_sim.js';
import { runScenario } from '../src/scenario/scenario_runner.js';
import { getStartupSnapshotPath } from '../src/scenario/startup_snapshot.js';
import { serializeState } from '../src/state/serialize.js';

const ROOT = process.cwd();
const HIST = 'data/scenarios/apr1992_definitive_188w.json';

describe('S2: the scenario runner has no peace phase', () => {
    it('the runner source holds no peace-phase turn path', async () => {
        const source = await readFile(join(ROOT, 'src/scenario/scenario_runner.ts'), 'utf8');
        expect(source).not.toMatch(/meta\.phase === 'peace'/);
        expect(source).not.toMatch(/\brunOneTurn\b/);
    });

    it('refuses to play on a peace-phase save, as the desktop game does', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'awwv-peace-retired-'));
        try {
            const { state } = await loadStateFromPath(getStartupSnapshotPath(ROOT, 'apr_1992'), ROOT);
            // Schema 45 (THE SWEEP): migration v45 refuses a peace-phase state, so the canonical serializer
            // cannot write one; a hand-edited file is the only way to hold such a save.
            expect(() => serializeState({ ...state, meta: { ...state.meta, phase: 'peace' as never } })).toThrow(/peace phase/);
            state.meta.phase = 'peace' as never;
            const savePath = join(dir, 'peace_save.json');
            await writeFile(savePath, JSON.stringify(state), 'utf8');
            await expect(runScenario({
                scenarioPath: join(ROOT, HIST),
                baseDir: ROOT,
                weeksOverride: 1,
                outDirOverride: join(dir, 'runner'),
                consoleDiagnostics: false,
                resumeFromSavePath: savePath,
                resumeFromWeekIndex: 0,
            })).rejects.toThrow(/meta.phase must be one of: war|peace phase/);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    }, 600_000);
});
