/**
 * DISPLACED-LINE-NO-RETURN receipt (Fable consult 15 appendix B, amended by rulings §104 and §105).
 *
 * Reads a save and counts, per faction, rostered line brigades that stand displaced from their
 * home front while that home front needs them AND their source can spare them. A non-zero count
 * after a pair means the recall left a brigade it should have brought home.
 *
 * §104: a candidate counts only when DLNR's own reachability admits it. Some home recall cell
 * must pass the enclave/siege rule (`isEnclaveMovementDestinationAllowed`) and lie on a friendly
 * route within `TRUTHFUL_SECTOR_REACHABILITY_MAX_HOPS` (`spatialFriendlyDistance`), as in
 * `decide.ts`. A brigade whose home front it cannot reach (the Hadžići brigades inside the
 * Sarajevo siege) is not a recall candidate. The home sector is chosen as DLNR's
 * `homeSectorOf` chooses it.
 *
 * §105: a save is written after the turn's last commander step, so a need that first appears in
 * that turn's final reconcile has had no commander turn. With `--prev <save of the turn before>`,
 * a brigade counts as a miss only if it is a candidate on BOTH saves; one that is a candidate only
 * on the later save is listed apart ("need arose after the last commander step") and not counted.
 *
 * Appendix B's bar: the counted reading is 0 in both modes on the pair's week-188 saves (with
 * the week-187 saves as `--prev`). Brigades already on the march home are listed apart and do not
 * count.
 *
 * Read-only. Usage:
 *   node node_modules/tsx/dist/cli.mjs tools/dlnr_recall_receipt.ts <save.json> [--prev <save.json>] [--list]
 */
import { readFileSync } from 'node:fs';
import { loadOperationalEdges } from '../src/data/operational_data.js';
import { buildOsidAdjacency } from '../src/sim/combat/osid_adjacency.js';
import { spatialFriendlyDistance } from '../src/sim/spatial_context.js';
import { isEnclaveMovementDestinationAllowed } from '../src/sim/combat/enclave_resilience.js';
import { TRUTHFUL_SECTOR_REACHABILITY_MAX_HOPS } from '../src/sim/combat/brigade_assignment.js';
import { homeRecallTargetOsidsFromSectors } from '../src/sim/combat/brigade_routine_scope.js';
import { dlnrReceiptSpare } from './lib/dlnr_release.js';
import { strictCompare } from '../src/state/validateGameState.js';

type Any = any;

interface Tot {
    rostered: number; displaced: number; needAndSpare: number; onMarch: number; unreachable: number;
    byTier: number[]; spareOnly: number; needOnly: number; arose: number;
}
interface Census { turn: number; mode: string; totals: Record<string, Tot>; candidates: Map<string, string>; onMarch: string[]; excluded: string[] }

const munOf = (osid: string | undefined): string => (osid ?? '').split(':')[1] ?? '';
const isLine = (f: Any): boolean =>
    f && f.status === 'active'
    && (f.kind === undefined || f.kind === 'brigade' || f.kind === 'og' || f.kind === 'operational_group');

function census(save: Any, adjacency: ReadonlyMap<string, readonly string[]>): Census {
    const formations: Record<string, Any> = save.military.formations ?? {};
    const sectorsById: Record<string, Any> = save.military.corps_front_sectors ?? {};
    const sectorList = Object.values(sectorsById);

    const opParticipants = new Set<string>();
    for (const corps of Object.values<Any>(save.military.corps_command ?? {})) {
        for (const op of corps.active_operations ?? []) for (const b of op.participating_brigades ?? []) opParticipants.add(b);
    }

    interface Sec { id: string; s: Any; front: Set<string>; frontMuns: Set<string>; min: number }
    const sectors: Sec[] = Object.entries(sectorsById).sort(([a], [b]) => strictCompare(a, b)).map(([id, s]) => {
        const front = new Set<string>();
        for (const ss of s.sub_segments ?? []) for (const o of ss.friendly_osids ?? []) front.add(o);
        return { id, s, front, frontMuns: new Set([...front].map(munOf)), min: Math.max(1, Math.ceil((s.length_edges ?? 0) / 8)) };
    });

    // Roster placement: rear, then reserve, then line (tiers 0/1/2), as census2.
    const place = new Map<string, { x: Sec; tier: number }>();
    for (const x of sectors) for (const b of x.s.rear_brigade_ids ?? []) if (!place.has(b)) place.set(b, { x, tier: 0 });
    for (const x of sectors) for (const b of x.s.reserve_brigade_ids ?? []) {
        const p = place.get(b);
        if (!p || p.tier > 1) place.set(b, { x, tier: 1 });
    }
    for (const x of sectors) for (const b of x.s.assigned_brigade_ids ?? []) if (!place.has(b)) place.set(b, { x, tier: 2 });

    // DLNR's reachability (decide.ts): friendly own-faction territory, full OSID adjacency.
    const controllers: Record<string, string | null> = save.political?.political_controllers ?? {};
    const friendlyCache = new Map<string, Set<string>>();
    const friendlyOf = (faction: string): Set<string> => {
        let set = friendlyCache.get(faction);
        if (!set) {
            set = new Set(Object.entries(controllers).filter(([, c]) => c === faction).map(([o]) => o));
            friendlyCache.set(faction, set);
        }
        return set;
    };
    const reachDistance = (f: Any): number => {
        const origin = f.location_osid as string | undefined;
        if (!origin) return -1;
        const ctx = { adjacency, friendlyOsidsByFaction: new Map([[f.faction, friendlyOf(f.faction)]]) } as Any;
        let best = -1;
        for (const target of [...homeRecallTargetOsidsFromSectors(sectorList, f)].sort(strictCompare)) {
            if (!isEnclaveMovementDestinationAllowed(f, origin, target)) continue;
            const d = spatialFriendlyDistance(ctx, f.faction, origin, target, TRUTHFUL_SECTOR_REACHABILITY_MAX_HOPS);
            if (d >= 0 && (best < 0 || d < best)) best = d;
        }
        return best;
    };

    const totals: Record<string, Tot> = {};
    const candidates = new Map<string, string>();
    const onMarch: string[] = [];
    const excluded: string[] = [];
    for (const [id, f] of Object.entries(formations).sort(([a], [b]) => strictCompare(a, b))) {
        if (!isLine(f) || !f.corps_id || !f.home_osid) continue;
        const p = place.get(id);
        if (!p) continue;
        const t = (totals[f.faction] ??= { rostered: 0, displaced: 0, needAndSpare: 0, onMarch: 0, unreachable: 0, byTier: [0, 0, 0], spareOnly: 0, needOnly: 0, arose: 0 });
        t.rostered++;
        const hm = munOf(f.home_osid);
        if (p.x.frontMuns.has(hm)) continue;
        const countHome = (x: Sec) => [...x.front].filter((o) => munOf(o) === hm).length;
        // DLNR's home sector (`homeSectorOf`, decide.ts): most home-municipality front cells; on an
        // exact tie the higher threat, then the lower id.
        let home: Sec | undefined;
        for (const x of sectors) {
            if (x.s.corps_id !== f.corps_id) continue;
            const n = countHome(x);
            if (n === 0) continue;
            if (!home || n > countHome(home)
                || (n === countHome(home) && (x.s.threat_ratio ?? 0) > (home.s.threat_ratio ?? 0))) home = x;
        }
        if (!home) continue;
        t.displaced++;
        const homeLine = (home.s.assigned_brigade_ids ?? []).length;
        const need = homeLine <= home.min || (home.s.threat_ratio ?? 0) > 250;
        const srcLine = (p.x.s.assigned_brigade_ids ?? []).length;
        // Codex #919: includes the §97 line-donor release (home threat over 250, one line brigade stays).
        const spare = dlnrReceiptSpare({ tier: p.tier, sourceLine: srcLine, sourceMin: p.x.min, sourceThreat: p.x.s.threat_ratio ?? 0, homeThreat: home.s.threat_ratio ?? 0 });
        const free = !opParticipants.has(id) && !(f.disrupted_turns > 0) && !f.elite_loan_state?.on_loan;
        if (free && need && spare) {
            const short = (s: string) => s.replace('sector:', '');
            const line = `${f.faction} ${id} (${['rear', 'reserve', 'line'][p.tier]}, ${f.personnel} men, ${f.posture}) at ${f.location_osid} `
                + `${short(p.x.id)} ${srcLine}/${p.x.min} thr ${Math.round(p.x.s.threat_ratio ?? 0)} -> ${short(home.id)} ${homeLine}/${home.min} thr ${Math.round(home.s.threat_ratio ?? 0)}`;
            const dist = reachDistance(f);
            const cells = homeRecallTargetOsidsFromSectors(sectorList, f);
            const order = save.military.brigade_movement_orders?.[id];
            const transit = save.military.brigade_movement_state?.[id];
            const marching = (order?.destination_sids ?? []).some((o: string) => cells.has(o))
                || (transit?.status === 'in_transit' && (transit.destination_sids ?? []).some((o: string) => cells.has(o)));
            if (dist >= 0 && marching) {
                t.onMarch++;
                onMarch.push(`${line} [on the march home]`);
                continue;
            }
            if (dist < 0) {
                t.unreachable++;
                excluded.push(`${line} [no DLNR route]`);
                continue;
            }
            t.needAndSpare++;
            t.byTier[p.tier]++;
            candidates.set(id, `${line} [route ${dist} hops]`);
        } else if (free && spare) t.spareOnly++;
        else if (free && need) t.needOnly++;
    }
    return { turn: save.meta.turn, mode: save.meta.decision_mode ?? 'historical', totals, candidates, onMarch, excluded };
}

const args = process.argv.slice(2);
const savePath = args[0];
const prevIndex = args.indexOf('--prev');
const prevPath = prevIndex >= 0 ? args[prevIndex + 1] : undefined;
if (!savePath || savePath.startsWith('--') || (prevIndex >= 0 && !prevPath)) {
    console.error('usage: dlnr_recall_receipt.ts <save.json> [--prev <save.json>] [--list]');
    process.exit(2);
}
const adjacency = buildOsidAdjacency(await loadOperationalEdges(process.cwd()));
const load = (p: string): Any => JSON.parse(readFileSync(p, 'utf8'));
const now = census(load(savePath), adjacency);
const prev = prevPath ? census(load(prevPath), adjacency) : null;

const arose: string[] = [];
if (prev) {
    for (const [id, line] of [...now.candidates].sort(([a], [b]) => strictCompare(a, b))) {
        if (prev.candidates.has(id)) continue;
        now.candidates.delete(id);
        const faction = line.split(' ')[0];
        const t = now.totals[faction];
        t.needAndSpare--;
        t.arose++;
        arose.push(`${line} [need arose after the last commander step]`);
    }
}

console.log('turn', now.turn, now.mode, prev ? `(two-save rule, previous save turn ${prev.turn})` : '(single save)');
for (const [k, t] of Object.entries(now.totals).sort(([a], [b]) => strictCompare(a, b))) {
    console.log(` ${k}: rostered ${t.rostered} | displaced ${t.displaced} | MISSED (needs, spares, reachable${prev ? ', on both saves' : ''}) ${t.needAndSpare}`
        + (prev ? ` | need arose after the last commander step ${t.arose}` : '')
        + ` | on the march home ${t.onMarch} | excluded, no DLNR route ${t.unreachable}`
        + ` | source spares, home does not need ${t.spareOnly} | home needs, source cannot spare ${t.needOnly}`);
}
if (args.includes('--list')) {
    for (const r of now.candidates.values()) console.log('   missed: ' + r);
    for (const r of arose) console.log('   ' + r);
    for (const r of now.onMarch) console.log('   ' + r);
    for (const r of now.excluded) console.log('   excluded: ' + r);
}
