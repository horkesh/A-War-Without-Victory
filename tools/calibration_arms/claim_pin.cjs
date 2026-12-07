#!/usr/bin/env node
// CLAIM-SET-FLIP's claim-pin hook: a SCREEN tool (ruling §176.6; §171.4; Fable consult 25 appendix A row 14).
//
// TARGET: canonicalizeSameFactionEdgeOwnership, src/sim/combat/corps_front_sectors.ts (its call at :742), as frozen
// at tag engine-freeze-20261202 (aebd6c257). The patch refuses to apply unless the file's sha256 equals FROZEN_SHA256,
// so it fails loudly if the file drifts. Re-pinned (§333/§334) to the file as of calib2/guard-line c76013ffa: the
// coverage donor sole-defender roster fix is the first change to it since the freeze; both anchors are untouched.
//
// Like the standing arms (standing_arms.cjs, #948), the patch is applied ONLY to a throwaway worktree and reverted with
// git checkout. Nothing under src/ is ever committed. The pin never lands as code: if row 14 finds CLAIM-SET-FLIP
// closes only with the pin in the engine, the row stops and goes to a cause-clause sitting (default: accept as final).
//
// With the patch applied and AWWV_CALIB_CLAIM_PIN unset (the default), the engine is unchanged: lane B s60 measured
// the frozen pair's hashes on both modes. With it set to "<sector_id>|<scope>|<from_turn>", from that turn every
// same-faction edge contest that the named sector takes part in, whose friendly endpoint is in scope, is won by the
// named sector. Scope is a comma list of OSIDs (containing ':') and municipality slugs. Each pinned contest prints a
// "CLAIM-PIN t<turn> <edge> -> <sector> (over <losers>)" line on stderr. Example (§171.4's clearing measurement):
//   AWWV_CALIB_CLAIM_PIN='vrs_2nd_krajina:0|titov_drvar,op:mrkonjic_grad:gerzovo_2|163'
//
// Usage (from the repo root of a throwaway worktree):
//   node tools/calibration_arms/claim_pin.cjs check [--root <dir>]   the file is frozen and each anchor occurs once, or exit 2
//   node tools/calibration_arms/claim_pin.cjs apply [--root <dir>]   edit in place; revert with git checkout
// step_record.cjs run --claim-pin [--hook <spec>] applies it for the step and reverts it after.
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const FILE = 'src/sim/combat/corps_front_sectors.ts';
// The tag names the engine freeze; the hash is the file as of calib2/guard-line c76013ffa (§333/§334).
const FROZEN_TAG = 'engine-freeze-20261202';
const FROZEN_SHA256 = '4b102a71ff85c13aa618b4f6f329cfeaad7a665d2f099b438a9fc11a23f86500';
const ENV = 'AWWV_CALIB_CLAIM_PIN';

const EDITS = Object.freeze([
    Object.freeze({
        name: 'call site: record the turn',
        from: '        const emptied = canonicalizeSameFactionEdgeOwnership(result, formations, globalEdgeMeta, spatial);',
        to: '        __claimPinTurn = state.meta.turn; const emptied = canonicalizeSameFactionEdgeOwnership(result, formations, globalEdgeMeta, spatial);',
    }),
    Object.freeze({
        name: 'canonicalizeSameFactionEdgeOwnership: the pinned sector wins its contests',
        from: '        const winner = [...owners].sort((a, b) => compareSameFactionEdgeOwners(a, b, edgeId, formations, edgeMeta, spatial))[0]!;',
        to: '        let winner = [...owners].sort((a, b) => compareSameFactionEdgeOwners(a, b, edgeId, formations, edgeMeta, spatial))[0]!; const __pinned = __claimPinWinner(owners, edgeId, edgeMeta); if (__pinned) winner = __pinned;',
    }),
]);

const TAIL = `
// CALIB-CLAIM-PIN: tools/calibration_arms/claim_pin.cjs (ruling §176.6). THROWAWAY WORKTREE ONLY: never commit.
let __claimPinTurn = 0;
const __CLAIM_PIN = (() => {
    const spec = typeof process !== 'undefined' ? process.env.${ENV} : undefined;
    if (!spec) return null;
    const [sector, scope, from] = spec.split('|');
    const items = (scope ?? '').split(',').filter(Boolean);
    return { sector, cells: new Set(items.filter((x) => x.includes(':'))), muns: new Set(items.filter((x) => !x.includes(':'))), from: Number(from) };
})();
function __claimPinWinner(
    owners: CorpsFrontSector[],
    edgeId: string,
    edgeMeta: Map<string, { a: string; b: string; side_a: string | null; side_b: string | null }>,
): CorpsFrontSector | null {
    const pin = __CLAIM_PIN;
    if (!pin || !(__claimPinTurn >= pin.from)) return null;
    const pinned = owners.find((o) => o.sector_id === pin.sector);
    if (!pinned) return null;
    const meta = edgeMeta.get(edgeId) ?? parseEdgeId(edgeId);
    if (!meta) return null;
    const endpoint = getFriendlyEndpointForSector(meta, pinned.faction);
    if (!endpoint || (!pin.cells.has(endpoint) && !pin.muns.has(endpoint.split(':')[1] ?? ''))) return null;
    console.error(\`CLAIM-PIN t\${__claimPinTurn} \${edgeId} -> \${pin.sector} (over \${owners.filter((o) => o !== pinned).map((o) => o.sector_id).join(',')})\`);
    return pinned;
}
`;

const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

/** Problems that stop the patch: a drifted file or an anchor that is missing or repeated. Empty when it applies. */
function problems(src) {
    const out = [];
    if (sha256(src) !== FROZEN_SHA256) out.push(`${FILE} is not the file frozen at ${FROZEN_TAG} (sha256 ${sha256(src).slice(0, 16)}, want ${FROZEN_SHA256.slice(0, 16)})`);
    for (const e of EDITS) {
        const n = src.split(e.from).length - 1;
        if (n !== 1) out.push(`${e.name}: ${n} anchor occurrences (need exactly 1)`);
    }
    return out;
}

/** Return src with the claim pin applied; throws on any problem. */
function applyPin(src) {
    const p = problems(src);
    if (p.length) throw new Error(`claim pin: ${p.join('; ')}`);
    let out = src;
    for (const e of EDITS) out = out.replace(e.from, e.to);
    return `${out.replace(/\n*$/, '\n')}${TAIL}`;
}

function main(argv) {
    const cmd = argv[0];
    const ri = argv.indexOf('--root');
    const root = ri >= 0 ? argv[ri + 1] : process.cwd();
    if (cmd !== 'check' && cmd !== 'apply') {
        console.error('usage: claim_pin.cjs check | apply [--root <dir>]');
        return 2;
    }
    const f = path.join(root, FILE);
    const src = fs.readFileSync(f, 'utf8');
    const p = problems(src);
    if (p.length) {
        for (const x of p) console.error(x);
        return 2;
    }
    if (cmd === 'check') {
        console.log(`claim pin: ${FILE} is frozen at ${FROZEN_TAG}; ${EDITS.length} anchors found once each`);
        return 0;
    }
    fs.writeFileSync(f, applyPin(src), 'utf8');
    console.log(`claim pin applied to ${FILE} (off unless ${ENV} is set); revert with: git checkout -- ${FILE}`);
    return 0;
}

module.exports = { FILE, FROZEN_TAG, FROZEN_SHA256, ENV, EDITS, problems, applyPin };

if (require.main === module) process.exit(main(process.argv.slice(2)));
