/**
 * Guard: campaign chapters are a presentation and decision frame, never a simulation setting
 * (Fable consult 5, risk 1 "calendar-fitting"; owner 2026-11-16).
 *
 * Fails if any simulation, state, scenario, desktop-main or scenario-tool module imports the
 * chapter module, if GameState gains a chapter field, or if the chapter module itself reaches
 * into the simulation. A chapter must never become the hook where dated tuning is added.
 * Source is read with comments stripped, so a comment cannot hide or fake an import.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { withoutComments } from '../helpers/sourceComments';

const ROOT = join(__dirname, '..', '..');
const SIM_SIDE_DIRS = ['src/sim', 'src/state', 'src/scenario', 'src/desktop', 'src/map', 'tools/scenario_runner'];
const CHAPTER_MODULE = 'src/ui/map/data/campaignChapters.ts';

function walk(dir: string, out: string[] = []): string[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of names.sort()) {
    if (name === 'node_modules') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx|cjs|mjs|js)$/.test(name)) out.push(path);
  }
  return out;
}

describe('campaign chapters never reach the simulation', () => {
  it('no simulation-side module imports the chapter module', () => {
    const offenders: string[] = [];
    for (const dir of SIM_SIDE_DIRS) {
      for (const file of walk(join(ROOT, dir))) {
        const text = withoutComments(readFileSync(file, 'utf8'));
        if (/campaignChapters|ChapterCardModal/.test(text)) offenders.push(relative(ROOT, file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('GameState carries no chapter field', () => {
    const gameState = withoutComments(readFileSync(join(ROOT, 'src/state/game_state.ts'), 'utf8'));
    expect(gameState).not.toMatch(/chapter/i);
  });

  it('the chapter module imports nothing from the simulation, state or scenario layers', () => {
    const text = withoutComments(readFileSync(join(ROOT, CHAPTER_MODULE), 'utf8'));
    const imports = [...text.matchAll(/^import[^;]*from\s+'([^']+)'/gm)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(0);
    // The only allowed exception is the dependency-free war-weariness band leaf (read-only cuts).
    const LEAF = '../../../state/war_weariness_bands.js';
    for (const spec of imports.filter((s) => s !== LEAF)) {
      expect(spec, spec).not.toMatch(/\/(sim|state|scenario|desktop)\//);
    }
    // Every other import is type-only: no runtime dependency on anything else.
    for (const line of text.split('\n').filter((l) => l.startsWith('import ') && !l.includes(LEAF))) {
      expect(line, line).toMatch(/^import type /);
    }
    const leafText = withoutComments(readFileSync(join(ROOT, 'src/state/war_weariness_bands.ts'), 'utf8'));
    expect(leafText).not.toMatch(/^import /m);
  });
});
