/**
 * SEAL-RETIRE (ruling §144.3): `final_save.json` IS the game's last-turn state.
 *
 * The runner used to re-derive sector truth after the last turn (a full-geometry
 * `reconcileFinalSectorTruth` plus `sealFinalSectorTruthFromCurrentSectors`) and write that
 * sealed view into `final_save.json`. The desktop game never runs that seal, so the file held
 * states the game never has: on row B's rb3 hist it rewrote 339 `corps_front_sectors` leaves and
 * 30 `formations` leaves, and created two consistency failures the in-loop t188 save does not
 * have (§144.1). §136's principle is that the runner equals the game, so the seal is retired:
 * the final save is the state the last turn left, byte for byte, and `final_state_hash` hashes it.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { runScenario } from '../src/scenario/scenario_runner.js';
import { serializeState } from '../src/state/serialize.js';

const ROOT = process.cwd();
const TURNS = 3;
const HIST = 'data/scenarios/apr1992_definitive_188w.json';

describe('SEAL-RETIRE: the runner writes the game state as its final save', () => {
    it('the final-save block re-derives no sector truth', async () => {
        const source = await readFile(join(ROOT, 'src/scenario/scenario_runner.ts'), 'utf8');
        const start = source.indexOf("const finalSavePath = join(outDir, 'final_save.json');");
        const end = source.indexOf('const finalSerialized =', start);
        expect(start).toBeGreaterThanOrEqual(0);
        expect(end).toBeGreaterThan(start);
        const block = source.slice(start, end);
        expect(block).not.toMatch(/\breconcileFinalSectorTruth\b/);
        expect(block).not.toMatch(/\bsealFinalSectorTruthFromCurrentSectors\b/);
        expect(block).not.toMatch(/\bcomputeFrontEdgesOsid\b/);
        expect(block).not.toMatch(/\bcreateFinalSectorReconciliationSession\b/);
    });

    it(`final_save.json equals the state the last turn left, and final_state_hash hashes it (${TURNS} turns)`, async () => {
        const dir = await mkdtemp(join(tmpdir(), 'awwv-seal-retire-'));
        try {
            let lastTurnState: string | null = null;
            const outDir = join(dir, 'runner');
            const result = await runScenario({
                scenarioPath: join(ROOT, HIST),
                baseDir: ROOT,
                weeksOverride: TURNS,
                outDirOverride: outDir,
                consoleDiagnostics: false,
                diagnosticTurnBoundaryObserver: ({ state }) => {
                    lastTurnState = serializeState(state);
                },
            });
            expect(lastTurnState).not.toBeNull();
            const finalSave = await readFile(join(outDir, 'final_save.json'), 'utf8');
            expect(finalSave === lastTurnState).toBe(true);
            const hash = createHash('sha256').update(lastTurnState!, 'utf8').digest('hex').slice(0, 16);
            const summary = JSON.parse(await readFile(join(outDir, 'run_summary.json'), 'utf8'));
            expect(summary.final_state_hash).toBe(hash);
            expect(result).toBeDefined();
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    }, 600_000);
});
