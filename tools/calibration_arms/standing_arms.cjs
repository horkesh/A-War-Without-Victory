#!/usr/bin/env node
// The standing control-arm pair for the calibration pass (rulings §172, §173.5-6; Fable consult 24).
//
// These two arms are one-line edits, applied to a THROWAWAY worktree and never committed. Each reproduces a
// measured fire of the eastern row EASTERN-1995-BALANCE (an RBiH 2nd Corps capture of Lopare Selo 2):
//   k_rate  emer: src/sim/early_war/pool_population.ts, REINFORCEMENT_RATE_SUSTAINED 0.01 -> 0.0101 (fires t161)
//   k_bfsd  hist: src/sim/combat/bot_brigade_context.ts, .reverse() on the neighbour order in
//                 findNearestFriendlyOsidDestination (Lopare Selo 2 falls at t105)
// Each calibration row runs both arms from w0 and reports its reads (eastern_score.cjs). With no row applied,
// each arm lands on its pinned final_state_hash below.
//
// Usage (from the repo root of a throwaway worktree):
//   node tools/calibration_arms/standing_arms.cjs list
//   node tools/calibration_arms/standing_arms.cjs check <arm> [--root <dir>]   exactly one anchor, or exit 2
//   node tools/calibration_arms/standing_arms.cjs apply <arm> [--root <dir>]   edit in place; revert with git checkout
// Then run, e.g.:
//   node node_modules/tsx/dist/cli.mjs tools/scenario_runner/run_scenario_with_preflight.ts \
//     --scenario <pair.scenario> --unique --out <dir>
// with AWWV_DEBUG_REASON_CODES=corps_plan,commander_creation, and compare final_state_hash with pair.final_state_hash.
// The emer scenario (apr1992_definitive_188w_emergent_local.json) is git-excluded: copy it in before running.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ARMS = Object.freeze({
    k_rate: Object.freeze({
        file: 'src/sim/early_war/pool_population.ts',
        from: 'const REINFORCEMENT_RATE_SUSTAINED = 0.01;',
        to: 'const REINFORCEMENT_RATE_SUSTAINED = 0.0101;',
    }),
    k_bfsd: Object.freeze({
        file: 'src/sim/combat/bot_brigade_context.ts',
        from: '        if (targetOsids.has(osid)) return osid;\n        const neighbors = adjacency.get(osid) ?? [];\n        for (const n of [...neighbors].sort(strictCompare)) {',
        to: '        if (targetOsids.has(osid)) return osid;\n        const neighbors = adjacency.get(osid) ?? [];\n        for (const n of [...neighbors].sort(strictCompare).reverse()) {',
    }),
});

// Measured by lane B s59 on the freeze candidate 2475e148b (hash-equal through aebd6c257), every run from w0.
const STANDING_PAIR = Object.freeze([
    Object.freeze({
        arm: 'k_rate',
        mode: 'emer',
        scenario: 'data/scenarios/apr1992_definitive_188w_emergent_local.json',
        final_state_hash: '9d0720467f97b433',
        fire: 't161 lopare:lopare_selo_2, arbih_225th_muslim_mountain (2nd Corps)',
        rescore_saves: [104, 156],
    }),
    Object.freeze({
        arm: 'k_bfsd',
        mode: 'hist',
        scenario: 'data/scenarios/apr1992_definitive_188w.json',
        final_state_hash: '4b1cdcd09977ac74',
        fire: 't105 lopare:lopare_selo_2 (2nd Majevica 800 -> 223 at t104, falls at 6.50 at t105)',
        rescore_saves: [104, 156],
    }),
]);

function armOf(name) {
    const a = ARMS[name];
    if (!a) throw new Error(`unknown arm ${name}; known: ${Object.keys(ARMS).join(', ')}`);
    return a;
}

/** Number of times the arm's anchor occurs in src. */
function countAnchor(src, name) {
    return src.split(armOf(name).from).length - 1;
}

/** Return src with the arm applied; throws unless the anchor occurs exactly once. */
function applyArm(src, name) {
    const n = countAnchor(src, name);
    if (n !== 1) throw new Error(`arm ${name}: ${n} anchor occurrences (need exactly 1)`);
    const a = armOf(name);
    return src.replace(a.from, a.to);
}

function main(argv) {
    const [cmd, name] = argv;
    const ri = argv.indexOf('--root');
    const root = ri >= 0 ? argv[ri + 1] : process.cwd();
    if (cmd === 'list') {
        for (const p of STANDING_PAIR) console.log(`${p.arm} ${p.mode} ${p.final_state_hash} ${p.scenario} | ${p.fire}`);
        return 0;
    }
    if (cmd !== 'check' && cmd !== 'apply') {
        console.error('usage: standing_arms.cjs list | check <arm> | apply <arm> [--root <dir>]');
        return 2;
    }
    let a;
    try {
        a = armOf(name);
    } catch (e) {
        console.error(e.message);
        return 2;
    }
    const f = path.join(root, a.file);
    const src = fs.readFileSync(f, 'utf8');
    const n = countAnchor(src, name);
    if (n !== 1) {
        console.error(`arm ${name}: ${n} anchor occurrences in ${a.file} (need exactly 1)`);
        return 2;
    }
    if (cmd === 'check') {
        console.log(`arm ${name}: anchor found once in ${a.file}`);
        return 0;
    }
    fs.writeFileSync(f, applyArm(src, name), 'utf8');
    console.log(`arm ${name} applied to ${a.file}; revert with: git checkout -- ${a.file}`);
    return 0;
}

module.exports = { ARMS, STANDING_PAIR, countAnchor, applyArm };

if (require.main === module) process.exit(main(process.argv.slice(2)));
