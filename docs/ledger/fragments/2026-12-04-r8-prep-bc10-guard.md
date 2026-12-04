## 2026-12-04 — R8 prep: BC10 parked behind a cadet-only guard; R8-PACKAGE-SHAKEDOWN notes rewritten (hash-neutral)

- **Rulings:** §204.3 and §204.6(b), on lane B s82's R8 intake. Lane B s83.
- **The BC10 guard:** `src/desktop/ai_commander_config_guard.cjs`.
  - Every state that enters the desktop runtime goes through `setCurrentStateSnapshots`, which now resets a non-cadet `ai_commander_config` to cadet and drops any `anthropic_api_key`. That covers save load, scenario load, Resume, a new campaign and every turn.
  - The `set-ai-commander-config` IPC stores cadet with no key, whatever the payload asks for. `get-ai-commander-config` never returns a key.
  - A state with no config is untouched, so ordinary saves keep their exact bytes.
  - The module ships in `app.asar` (package.json `build.files` and `tests/desktop_packaging_contract.test.ts`).
- **Nothing is deleted.** The panels, the AI modules and the SDK stay for a post-1.0 add-on. The `narrative_queue` enqueue in `attack_resolution_osid.ts` is unchanged.
- **The test:** `tests/desktop_ai_commander_config_guard.test.ts`. A save carrying a `commander` config and a key loads through `loadStateFromPath` and the guard as cadet with no key, and its re-serialized bytes hold no key. A save with no config stays byte-identical, and electron-main routes every runtime state and the set/get IPC through the guard.
- **`docs/open_gates.yml`:**
  - R8-OPTIONAL-AI-OWNERSHIP closes as "PARKED for a post-1.0 add-on: unreachable in 1.0; latent path guarded".
  - R8-PACKAGE-SHAKEDOWN gets a dated paragraph settling intake rows 1a-1e and moves from blocked to open. It stays open until R8 runs 1-4 pass on one fresh unpacked package from the frozen tree. The older notes are kept as history.
- **No sim code changes.** CI's Baseline pins are the proof: hist `a0eb0cc6afa217b0`, emer `8fbae11e973f14f2`, KR `cb7a26ef2aa6fea0`, KB `82887211a9f52ef2`.
