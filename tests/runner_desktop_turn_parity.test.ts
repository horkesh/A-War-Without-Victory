/**
 * RUNNER-PARITY (rulings §135-§136, lane B s54): the scenario runner must equal the desktop game
 * by construction. The runner is the calibration instrument; the game the player plays
 * (`desktop_sim.advanceTurn` from the startup snapshot) is the reference.
 *
 * Measured before the fix (main c424f72e0): the two agreed at t0 and split at t1 in both modes,
 * through two runner-only writes:
 *  - A: `use_harness_bots` injected a Phase H `baseline_ops` action every week (scenario_loader),
 *    and the runner added exhaustion and displacement for it after each turn;
 *  - B: a loop-local `oobCreated` ignored setup's `createOobFormations`, so it ran AGAIN after
 *    week 1 (recruitment re-initialised, bot recruitment re-run, brigades re-spread).
 * With both gone the runner equalled the desktop path at 0 differing leaves for t1-t110.
 *
 * This guard runs both paths from t0 for 3 turns, historical and emergent, and asserts the
 * canonical saves are byte-identical each turn, and that setup's OOB creation is the only one.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { advanceTurn, loadStateFromPath } from '../src/desktop/desktop_sim.js';
import { normalizeScenario } from '../src/scenario/scenario_loader.js';
import { runScenario } from '../src/scenario/scenario_runner.js';
import { getStartupSnapshotPath } from '../src/scenario/startup_snapshot.js';
import * as recruitment from '../src/sim/recruitment_engine.js';
import { serializeState } from '../src/state/serialize.js';

const ROOT = process.cwd();
const TURNS = 3;
const HIST = 'data/scenarios/apr1992_definitive_188w.json';

afterEach(() => vi.restoreAllMocks());

/** First differing leaves of two JSON documents (arrays by index), for a readable failure. */
function firstDifferingLeaves(a: unknown, b: unknown, path = '', out: string[] = [], max = 12): string[] {
    if (out.length >= max || JSON.stringify(a) === JSON.stringify(b)) return out;
    if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
        const keys = [...new Set([...Object.keys(a as object), ...Object.keys(b as object)])].sort();
        for (const key of keys) {
            firstDifferingLeaves((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], `${path}.${key}`, out, max);
        }
        return out;
    }
    out.push(`${path}: runner ${JSON.stringify(a)?.slice(0, 120)} | desktop ${JSON.stringify(b)?.slice(0, 120)}`);
    return out;
}

describe('RUNNER-PARITY: the scenario runner equals the desktop game turn by turn', () => {
    it('the definitive scenario applies no harness-only baseline_ops', async () => {
        const raw = JSON.parse(await readFile(join(ROOT, HIST), 'utf8'));
        expect(raw.use_harness_bots).toBeUndefined();
        const scenario = normalizeScenario(raw);
        expect((scenario.turns ?? []).some((t) => t.actions.some((a) => a.type === 'baseline_ops'))).toBe(false);
    });

    it('the runner makes no post-turn staff pass of its own (the pipeline step is the only one)', async () => {
        // §139 (C): a post-turn autoResolveOpportunityProposalReviews + applyBotOpportunityDecisions
        // approved an opportunity the pipeline had left pending (emer t178), which the game never does.
        // A 3-turn byte check cannot reach that week, so the runner's source is pinned instead.
        const source = await readFile(join(ROOT, 'src/scenario/scenario_runner.ts'), 'utf8');
        expect(source).not.toMatch(/\bapplyBotOpportunityDecisions\b/);
        expect(source).not.toMatch(/\bautoResolveOpportunityProposalReviews\b/);
    });

    it.each(['historical', 'emergent'] as const)('%s: runner and desktop saves are identical for the first 3 turns', async (mode) => {
        const dir = await mkdtemp(join(tmpdir(), 'awwv-runner-parity-'));
        try {
            // The emergent twin is the historical scenario plus decision_mode (it is a local file).
            let scenarioPath = join(ROOT, HIST);
            if (mode === 'emergent') {
                const raw = JSON.parse(await readFile(scenarioPath, 'utf8'));
                raw.scenario_id = `${raw.scenario_id}_emergent_local`;
                raw.decision_mode = 'emergent';
                scenarioPath = join(dir, 'apr1992_definitive_188w_emergent_local.json');
                await writeFile(scenarioPath, JSON.stringify(raw));
            }

            const recruitmentInits = vi.spyOn(recruitment, 'initializeRecruitmentResources');
            const runner: string[] = [];
            await runScenario({
                scenarioPath,
                baseDir: ROOT,
                weeksOverride: TURNS,
                outDirOverride: join(dir, 'runner'),
                consoleDiagnostics: false,
                diagnosticTurnBoundaryObserver: ({ state }) => runner.push(serializeState(state)),
            });
            // Setup's createOobFormations is the only one: it initialises recruitment once.
            expect(recruitmentInits).toHaveBeenCalledTimes(1);
            recruitmentInits.mockRestore();
            expect(runner).toHaveLength(TURNS);

            let state = (await loadStateFromPath(getStartupSnapshotPath(ROOT, 'apr_1992'), ROOT)).state;
            if (mode === 'emergent') state.meta.decision_mode = 'emergent';
            for (let turn = 1; turn <= TURNS; turn += 1) {
                const result = await advanceTurn(state, ROOT);
                expect(result.error).toBeUndefined();
                state = result.state;
                const desktop = serializeState(state);
                const runnerSave = runner[turn - 1]!;
                if (runnerSave !== desktop) {
                    const diff = firstDifferingLeaves(JSON.parse(runnerSave), JSON.parse(desktop));
                    expect.fail(`${mode} t${turn}: runner != desktop\n  ${diff.join('\n  ')}`);
                }
            }
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    }, 600_000);
});
