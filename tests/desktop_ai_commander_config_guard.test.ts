// BC10 guard (orchestrator ruling §204.3). Optional AI command ownership is parked for a
// post-1.0 add-on: the shipped desktop app runs cadet only, and no save or IPC call can
// start paid network calls or carry an API key. A state with no config keeps its bytes.
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';

import { loadStateFromPath } from '../src/desktop/desktop_sim.js';
import { deserializeState, serializeState } from '../src/state/serialize.js';
import { withoutComments } from './helpers/sourceComments.js';

const require = createRequire(import.meta.url);
const { guardAiCommanderConfig, cadetConfigFor, publicAiCommanderConfig } = require(
    '../src/desktop/ai_commander_config_guard.cjs',
) as {
    guardAiCommanderConfig: (state: unknown) => boolean;
    cadetConfigFor: (previous: unknown) => { mode: string; session_cost_estimate: number };
    publicAiCommanderConfig: (config: unknown) => { mode: string; session_cost_estimate: number };
};

const STARTUP_SAVE = resolve(process.cwd(), 'data/derived/startup/apr_1992_initial_save.json');
const FAKE_KEY = 'sk-ant-test-not-a-real-key';
const temporaryDirectories: string[] = [];

afterEach(async () => {
    await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function writeSaveWithConfig(config: unknown): Promise<string> {
    const save = JSON.parse(await readFile(STARTUP_SAVE, 'utf8'));
    save.meta.ai_commander_config = config;
    const dir = await mkdtemp(join(tmpdir(), 'awwv-bc10-guard-'));
    temporaryDirectories.push(dir);
    const path = join(dir, 'crafted_save.json');
    await writeFile(path, JSON.stringify(save));
    return path;
}

describe('BC10 guard: desktop runs cadet only and stores no API key', () => {
    it('a save carrying a non-cadet config with a key loads as cadet with no key', async () => {
        const savePath = await writeSaveWithConfig({
            mode: 'commander',
            anthropic_api_key: FAKE_KEY,
            session_cost_estimate: 1.25,
        });
        // The desktop load path: loadStateFromPath, then setCurrentStateSnapshots runs the guard.
        const { state } = await loadStateFromPath(savePath, process.cwd());
        expect(state.meta.ai_commander_config?.mode).toBe('commander');

        expect(guardAiCommanderConfig(state)).toBe(true);
        expect(state.meta.ai_commander_config).toEqual({ mode: 'cadet', session_cost_estimate: 1.25 });
        expect(state.meta.ai_commander_config).not.toHaveProperty('anthropic_api_key');

        const savedAgain = serializeState(state);
        expect(savedAgain).not.toContain(FAKE_KEY);
        expect(savedAgain).not.toContain('anthropic_api_key');
        expect(deserializeState(savedAgain).meta.ai_commander_config).toEqual({
            mode: 'cadet',
            session_cost_estimate: 1.25,
        });
    });

    it('drops a key stored beside a cadet mode, and resets malformed configs', () => {
        const keyed = { meta: { ai_commander_config: { mode: 'cadet', anthropic_api_key: FAKE_KEY, session_cost_estimate: 0 } } };
        expect(guardAiCommanderConfig(keyed)).toBe(true);
        expect(keyed.meta.ai_commander_config).toEqual({ mode: 'cadet', session_cost_estimate: 0 });

        for (const bad of ['commander', ['officer'], { mode: 'recruit', session_cost_estimate: -3 }, { mode: 'officer', session_cost_estimate: Number.NaN }]) {
            const state = { meta: { ai_commander_config: bad } };
            expect(guardAiCommanderConfig(state)).toBe(true);
            expect(state.meta.ai_commander_config).toEqual({ mode: 'cadet', session_cost_estimate: 0 });
        }
    });

    it('leaves a state with no config, or a clean cadet config, byte-identical', () => {
        const source = readFileSync(STARTUP_SAVE, 'utf8');
        const state = deserializeState(source);
        const before = serializeState(state);
        expect(guardAiCommanderConfig(state)).toBe(false);
        expect(state.meta).not.toHaveProperty('ai_commander_config');
        expect(serializeState(state)).toBe(before);

        const cadet = { meta: { ai_commander_config: { mode: 'cadet', session_cost_estimate: 2 } } };
        expect(guardAiCommanderConfig(cadet)).toBe(false);
        expect(cadet.meta.ai_commander_config).toEqual({ mode: 'cadet', session_cost_estimate: 2 });
        expect(guardAiCommanderConfig({})).toBe(false);
        expect(guardAiCommanderConfig(null)).toBe(false);
    });

    it('the IPC set stores cadet with no key, and the get never returns a key', () => {
        expect(cadetConfigFor({ mode: 'commander', anthropic_api_key: FAKE_KEY, session_cost_estimate: 4 })).toEqual({
            mode: 'cadet',
            session_cost_estimate: 4,
        });
        expect(cadetConfigFor(undefined)).toEqual({ mode: 'cadet', session_cost_estimate: 0 });
        expect(publicAiCommanderConfig({ mode: 'officer', anthropic_api_key: FAKE_KEY, session_cost_estimate: 1 })).toEqual({
            mode: 'cadet',
            session_cost_estimate: 1,
        });
        expect(publicAiCommanderConfig(null)).toEqual({ mode: 'cadet', session_cost_estimate: 0 });
    });

    it('electron-main routes every runtime state and the set/get IPC through the guard', () => {
        const main = withoutComments(readFileSync(resolve(process.cwd(), 'src/desktop/electron-main.cjs'), 'utf8'));
        const snapshots = main.slice(main.indexOf('function setCurrentStateSnapshots('));
        expect(snapshots.slice(0, snapshots.indexOf('\n}\n'))).toContain('guardAiCommanderConfig(state);');
        // setCurrentStateSnapshots is the only writer of the runtime state outside its own rollback.
        const writers = main.match(/currentGameStateJson = (?!null|previousGameStateJson)/g) ?? [];
        expect(writers).toHaveLength(1);

        const setHandler = main.slice(main.indexOf("ipcMain.handle('set-ai-commander-config'"));
        const setBody = setHandler.slice(0, setHandler.indexOf('\n  });\n'));
        expect(setBody).toContain('cadetConfigFor(state.meta.ai_commander_config)');
        expect(setBody).not.toContain('anthropic_api_key');

        const getHandler = main.slice(main.indexOf("ipcMain.handle('get-ai-commander-config'"));
        const getBody = getHandler.slice(0, getHandler.indexOf('\n  });\n'));
        expect(getBody).toContain('publicAiCommanderConfig(');
    });
});
