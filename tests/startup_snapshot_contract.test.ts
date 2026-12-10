import assert from 'node:assert';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'vitest';

import { loadOperationalEdges } from '../src/data/operational_data.js';
import { startNewCampaign } from '../src/desktop/desktop_sim.js';
import {
    buildStartupSnapshotPayload,
    loadStartupSnapshotPayload,
    loadStartupSnapshotState,
    validateStartupSnapshot,
} from '../src/scenario/startup_snapshot.js';
import {
    brigadeRequiresSectorAssignment,
    buildOneHopReserveBand,
} from '../src/sim/combat/brigade_assignment.js';
import { buildCorpsFrontSectors } from '../src/sim/combat/corps_front_sectors.js';
import { isSectorAssignmentExemptCorpsId } from '../src/sim/combat/corps_front_sectors_constants.js';
import { buildOsidAdjacency } from '../src/sim/combat/osid_adjacency.js';
import { isSectorRosterEligibleFormation } from '../src/sim/combat/sector_roster_eligibility.js';
import { auditSectorTruth } from '../src/sim/combat/sector_truth_audit.js';
import { getSectorFrontOsids } from '../src/sim/combat/sector_utils.js';
import { getSeasonalModifiers } from '../src/sim/combat/seasonal_effects.js';
import {
    isSrkStranglePostureEnabled,
    resetSrkStranglePostureGate,
} from '../src/sim/combat/contain_posture_gate.js';
import { computeSrkStrangleOsids } from '../src/sim/combat/srk_strangle.js';
import { deserializeState, serializeState } from '../src/state/serialize.js';
import { parseGameState } from '../src/ui/map/data/GameStateAdapter.js';
import { turnToISODate } from '../src/ui/map/utils/formatters.js';
import { resolveCorpsCommanderDisplay } from '../src/ui/map/utils/officerUtils.js';

test('baked April 1992 startup artifact matches canonical builder truth after checkout normalization', async () => {
    const baseDir = process.cwd();
    const [artifactPayload, builderPayload] = await Promise.all([
        loadStartupSnapshotPayload(baseDir, 'apr_1992'),
        buildStartupSnapshotPayload(baseDir, 'apr_1992'),
    ]);

    assert.strictEqual(
        artifactPayload,
        builderPayload,
        'baked startup artifact should remain a one-way derived copy of canonical builder truth',
    );
}, 120_000);

test('baked April 1992 startup command formations preserve source HQ OSID anchors', async () => {
    const baseDir = process.cwd();
    const [state, rawCorps] = await Promise.all([
        loadStartupSnapshotState(baseDir, 'apr_1992'),
        readFile(resolve(baseDir, 'data/source/oob_corps.json'), 'utf8'),
    ]);
    const parsedCorps = JSON.parse(rawCorps) as { corps?: Array<{ id: string; hq_osid?: string }> };
    const sourceRows = parsedCorps.corps ?? [];
    const expectedAnchors = new Map(
        sourceRows
            .filter((row) => typeof row.hq_osid === 'string' && row.hq_osid.length > 0)
            .map((row) => [row.id, row.hq_osid!]),
    );
    const issues: string[] = [];

    for (const [id, expected] of [...expectedAnchors.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        const formation = state.military.formations[id];
        if (!formation || formation.status !== 'active') continue;
        if (formation.kind !== 'army_hq' && formation.kind !== 'corps_asset') continue;
        if ((formation as { hq_osid?: string }).hq_osid !== expected) {
            issues.push(`${id}:${(formation as { hq_osid?: string }).hq_osid ?? 'missing'}!=${expected}`);
        }
        if (formation.location_osid !== undefined) {
            issues.push(`${id}:unexpected-location:${formation.location_osid}`);
        }
    }

    assert.deepStrictEqual(issues, []);
}, 120_000);

test('baked April 1992 startup artifact stays in canonical loaded-save form', async () => {
    const state = await loadStartupSnapshotState(process.cwd(), 'apr_1992');
    const payload = serializeState(state);

    assert.strictEqual(
        serializeState(deserializeState(payload)),
        payload,
        'baked startup artifact should already be in canonical save/load form',
    );
});

test('baked April 1992 startup date uses the engine 0-indexed April anchor', async () => {
    const state = await loadStartupSnapshotState(process.cwd(), 'apr_1992');

    assert.deepStrictEqual(
        state.meta.scenario_start_date,
        { year: 1992, month: 3, day: 6 },
        'scenario_start_date.month is 0-indexed, so month=3 is April',
    );
    assert.strictEqual(turnToISODate(0), '1992-04-06');
    assert.strictEqual(getSeasonalModifiers(0, state.meta.scenario_start_date).season_label, 'spring');
    assert.strictEqual(getSeasonalModifiers(0, state.meta.scenario_start_date).attack_share_mult, 1);
});

test('browser fallback April startup uses the same 0-indexed calendar anchor', async () => {
    const source = await readFile(resolve(process.cwd(), 'src', 'ui', 'warroom', 'warroom.ts'), 'utf8');

    assert.match(
        source,
        /this\.gameState\.meta\.scenario_start_date = \{ year: 1992, month: 3, day: 6 \};/,
        'legacy browser fallback must not drift from the baked April 6 1992 war-start anchor',
    );
    assert.doesNotMatch(source, /scenario_start_date = \{ year: 1992, month: 4, day: 1 \};/);
});

test('desktop new campaign consumes the baked April 1992 startup artifact path', async () => {
    const source = await readFile(
        resolve(process.cwd(), 'src', 'desktop', 'desktop_sim.ts'),
        'utf8',
    );
    const startCampaignStart = source.indexOf('export async function startNewCampaign(');
    const startCampaignEnd = source.indexOf('export async function loadStateFromPath', startCampaignStart);
    const startCampaignBody = source.slice(startCampaignStart, startCampaignEnd === -1 ? undefined : startCampaignEnd);

    assert.ok(startCampaignStart >= 0, 'startNewCampaign should exist');
    assert.match(
        startCampaignBody,
        /const state = key === 'apr_1992'\s*\? await loadStartupSnapshotState\(baseDir, key\)\s*:\s*await createStateFromScenario\(scenarioPath, baseDir\);/s,
        'desktop apr_1992 startup should consume the baked startup artifact while non-baked scenarios keep the builder path',
    );
});

test('desktop new campaign overlays remain canonical after loading the baked artifact', async () => {
    const baseDir = process.cwd();
    const bakedState = await loadStartupSnapshotState(baseDir, 'apr_1992');
    const { state } = await startNewCampaign(baseDir, 'RBiH', 'apr_1992');

    // The baked/headless artifact keeps player_faction unset; desktop
    // startNewCampaign overlays the faction passed by the user.
    assert.strictEqual(bakedState.meta.player_faction, undefined);
    assert.strictEqual(state.meta.player_faction, 'RBiH');
    assert.ok(state.military.recruitment_state, 'desktop new campaign should still inject recruitment_state over the baked artifact');
    assert.strictEqual(
        serializeState(deserializeState(serializeState(state))),
        serializeState(state),
        'desktop overlays over the baked artifact should remain canonical after save/load',
    );
}, 120_000);

test('baked April 1992 startup materializes default-on SRK strangle containment', async () => {
    resetSrkStranglePostureGate();
    const prev = process.env.AWWV_SRK_STRANGLE_POSTURE;
    delete process.env.AWWV_SRK_STRANGLE_POSTURE;
    try {
        const state = await loadStartupSnapshotState(process.cwd(), 'apr_1992');
        const expected = computeSrkStrangleOsids(state);

        assert.strictEqual(isSrkStranglePostureEnabled(), true);
        assert.strictEqual(expected.length, 4, 'startup should expose the four RBiH-held Sarajevo urban-core OSIDs');
        assert.deepStrictEqual(state.political.last_contained_osids_by_faction?.RS, expected);
    } finally {
        if (prev !== undefined) process.env.AWWV_SRK_STRANGLE_POSTURE = prev;
        else delete process.env.AWWV_SRK_STRANGLE_POSTURE;
        resetSrkStranglePostureGate();
    }
}, 120_000);

test('baked April 1992 opening corps command display does not mutate sim officer state', async () => {
    const state = await loadStartupSnapshotState(process.cwd(), 'apr_1992');
    const activeCommandedCorps = new Set(
        Object.values(state.military.named_officers ?? {})
            .filter((officer) => officer.status === 'active' && officer.assigned_corps_id)
            .map((officer) => officer.assigned_corps_id!),
    );

    const openingCorpsIds = [
        'vrs_drina',
        'arbih_3rd_corps',
        'arbih_4th_corps',
    ];

    for (const corpsId of openingCorpsIds) {
        const corps = state.military.formations[corpsId];
        const activeBrigades = Object.values(state.military.formations)
            .filter((formation) => formation.status === 'active' && formation.corps_id === corpsId);

        assert.ok(corps, `${corpsId} should exist in the baked startup artifact`);
        assert.strictEqual(corps.status, 'active', `${corpsId} should be an active opening corps asset`);
        assert.ok(activeBrigades.length > 0, `${corpsId} should have active opening brigades`);
        assert.ok(!activeCommandedCorps.has(corpsId), `${corpsId} should not be seated into sim-active command at turn 0`);
    }
}, 120_000);

test('baked April 1992 UI read model shows opening commanders without backdating official arrivals', async () => {
    const state = await loadStartupSnapshotState(process.cwd(), 'apr_1992');
    const view = parseGameState(state);
    const officers = state.military.named_officers ?? {};

    // Commander attribution PR 2b (#800, panel ruling): brigade, OG and division officers are
    // tactical commanders, so Andrić, Pandurević, Blagojević and Obrenović (all home vrs_drina)
    // are no longer corps-rank candidates. The only corps-rank Drina officers are Živanović
    // (from t30, when the corps formed in November 1992) and Krstić (from t171). The opening read
    // model therefore names no Drina commander at t0 rather than backdating Živanović or showing
    // a brigade commander as the corps commander.
    assert.strictEqual(resolveCorpsCommanderDisplay('vrs_drina', 'RS', view), null);
    // Same rule: Cikotić (an OG commander) is a tactical commander now, so the opening read model
    // falls to the 3rd Corps' corps-rank deputy commander, Merdan. Hujdur never held corps rank
    // (deputy commander of the Mostar Battalion; Prlić TJ Vol.2 fn 1441), and Pašalić arrives at
    // t24, so the 4th Corps has no opening commander at t0.
    assert.deepStrictEqual(resolveCorpsCommanderDisplay('arbih_3rd_corps', 'RBiH', view), {
        name: 'Džemal Merdan',
        acting: true,
        source: 'opening_read_model',
    });
    assert.strictEqual(resolveCorpsCommanderDisplay('arbih_4th_corps', 'RBiH', view), null);
    assert.deepStrictEqual(resolveCorpsCommanderDisplay('jna_herzegovina_command', 'RS', view), {
        name: 'JNA forward command staff',
        acting: false,
        source: 'synthetic',
    });

    assert.strictEqual(officers.vrs_zivanovic, undefined, 'Živanović remains a later Drina arrival, not a turn-0 backdate');
    assert.strictEqual(officers.arbih_hadzihasanovic, undefined, 'Hadžihasanović remains a later 3rd Corps arrival, not a turn-0 backdate');
    assert.strictEqual(officers.arbih_pasalic, undefined, 'Pašalić remains a later 4th Corps arrival, not a turn-0 backdate');
}, 120_000);

test('baked April 1992 startup has no false turn-0 combat control history', async () => {
    const state = await loadStartupSnapshotState(process.cwd(), 'apr_1992');
    const turnZeroCombatEvents = (state.political.control_events ?? [])
        .filter((event) => event.turn === 0 && event.mechanism === 'combat');

    assert.deepStrictEqual(turnZeroCombatEvents, []);

    const jnaSetupControlOsids = [
        'op:stolac:stolac_2',
        'op:stolac:rotimlja_2',
        'op:stolac:pjesivac_kula_2',
        'op:capljina:tasovcici_2',
        'op:mostar:hodbina_2',
        'op:kupres:goravci',
        'op:kupres:kupres_2',
    ];

    for (const osid of jnaSetupControlOsids) {
        assert.strictEqual(state.political.political_controllers?.[osid], 'RS');
        assert.strictEqual(state.political.initial_political_controllers?.[osid], 'RS');
    }
}, 120_000);

test('baked April 1992 startup active formations resolve their command parents', async () => {
    const state = await loadStartupSnapshotState(process.cwd(), 'apr_1992');
    const missingParents = Object.values(state.military.formations)
        .filter((formation) => formation.status === 'active' && formation.corps_id)
        .filter((formation) => !state.military.formations[formation.corps_id!])
        .map((formation) => `${formation.id}->${formation.corps_id}`)
        .sort();

    assert.deepStrictEqual(missingParents, []);
    assert.strictEqual(state.military.formations.vrs_main_staff?.kind, 'army_hq');
}, 120_000);

test('baked April 1992 startup sectors do not duplicate same-faction edge ownership', async () => {
    const state = await loadStartupSnapshotState(process.cwd(), 'apr_1992');
    const ownerByFactionEdge = new Map<string, string>();
    const duplicates: string[] = [];

    for (const sector of Object.values(state.military.corps_front_sectors ?? {})) {
        for (const edgeId of sector.edge_ids ?? []) {
            const key = `${sector.faction}::${edgeId}`;
            const existing = ownerByFactionEdge.get(key);
            if (existing && existing !== sector.sector_id) {
                duplicates.push(`${key} => ${existing} / ${sector.sector_id}`);
            } else {
                ownerByFactionEdge.set(key, sector.sector_id);
            }
        }
    }

    assert.deepStrictEqual(duplicates.sort(), []);
}, 120_000);

test('baked April 1992 startup sector truth audits clean without rebuilt-state mutation', async () => {
    const savedState = await loadStartupSnapshotState(process.cwd(), 'apr_1992');
    const rebuiltState = deserializeState(serializeState(savedState));
    const edges = await loadOperationalEdges();

    const savedAudit = auditSectorTruth(
        savedState,
        Object.values(savedState.military.corps_front_sectors ?? {}),
        edges,
    );
    const rebuiltSectors = Object.values(buildCorpsFrontSectors(rebuiltState, edges, null));
    const rebuiltAudit = auditSectorTruth(rebuiltState, rebuiltSectors, edges);
    const expectedAuditCounts = {
        reserve_only_live_sectors: 0,
        stale_density_sectors: 0,
        same_corps_front_overlaps: 0,
        untruthful_assigned_brigades: 0,
        edge_front_mismatches: 0,
        unresolved_sector_brigades: 0,
        active_formations_in_enemy_territory: 0,
    };
    assert.deepStrictEqual(savedAudit.counts, expectedAuditCounts);
    assert.strictEqual(savedAudit.ok, true);
    // Since the Engine Invariants 14.9 no-teleport construction (054da07e7) a zero-assigned
    // sector no longer borrows a sibling sector's brigade. With the coverage donor sole-defender
    // guard shipped ON (§329) and its roster rule (§332: a brigade the guard keeps on a front cell
    // stays rostered to the task group whose front cell it holds), no task group is reserve-only at
    // startup. East Bosnian:0 is honestly flagged unstaffed_front with nobody rostered: Semberija
    // stands alone on East Bosnian:2's front cell and stays that task group's front brigade, in place.
    assert.deepStrictEqual(
        savedAudit.issues.reserve_only_live_sectors.map((issue) => issue.sector_id),
        [],
        'no task group is reserve-only at startup once a held front cell keeps its brigade on the roster (§332)',
    );
    const eastBosnianSector = savedState.military.corps_front_sectors?.['sector:vrs_east_bosnian:0'];
    assert.ok(eastBosnianSector, 'East Bosnian diagnostic sector must exist');
    assert.strictEqual(eastBosnianSector.unstaffed_front, true);
    assert.deepStrictEqual(eastBosnianSector.assigned_brigade_ids, []);
    assert.deepStrictEqual(eastBosnianSector.reserve_brigade_ids, []);
    const semberija = savedState.military.formations['rs_2nd_semberija_light_infantry'];
    assert.strictEqual(
        semberija?.location_osid,
        'op:bijeljina:cadjavica_gornja_2',
        'the Semberija brigade stays where it is; construction must not relocate it',
    );
    assert.deepStrictEqual(semberija?.assignment, { kind: 'sector', role: 'front', sector_id: 'sector:vrs_east_bosnian:2' });

    // 2nd Krajina:0's front cell Račić is held by the 15th Bihać, which stays its front brigade
    // (§332); the 9th Grahovo stands on 2nd Krajina:2's front.
    const drvarSector = savedState.military.corps_front_sectors?.['sector:vrs_2nd_krajina:0'];
    assert.ok(drvarSector, '2nd Krajina sector must exist');
    assert.notStrictEqual(drvarSector.unstaffed_front, true);
    assert.deepStrictEqual(drvarSector.assigned_brigade_ids, ['rs_15th_biha_infantry']);
    assert.deepStrictEqual(drvarSector.reserve_brigade_ids, ['rs_1st_drvar_light_infantry']);

    const drvarBrigade = savedState.military.formations['rs_1st_drvar_light_infantry'];
    assert.ok(drvarBrigade, 'reserve donor brigade must exist');
    assert.strictEqual(drvarBrigade.location_osid, 'op:titov_drvar:drvar_2');

    const takeover = savedState.military.corps_command?.vrs_2nd_krajina?.active_operations
        .find((operation) => operation.name === 'Bosanska Krupa Takeover');
    assert.ok(takeover, 'Bosanska Krupa Takeover must belong to vrs_2nd_krajina');
    assert.strictEqual(takeover.phase, 'planning');
    assert.ok(
        takeover.participating_brigades.includes('rs_1st_drvar_light_infantry'),
        '1st Drvar Light Infantry must participate in that exact planning operation',
    );
    assert.strictEqual(
        rebuiltAudit.counts.untruthful_assigned_brigades,
        0,
        'rebuilt sector diagnostics must not mutate saved-state brigade locations before the saved audit runs',
    );
}, 120_000);

test('baked April 1992 HVO Bosnian Posavina frontage is not claimed by Central Bosnia', async () => {
    const state = await loadStartupSnapshotState(process.cwd(), 'apr_1992');
    const samplePosavinaEdge = 'op:bosanski_brod:brod__op:bosanski_brod:donja_vrela';
    const owners = Object.values(state.military.corps_front_sectors ?? {})
        .filter((sector) => sector.faction === 'HRHB' && (sector.edge_ids ?? []).includes(samplePosavinaEdge))
        .map((sector) => ({
            sector_id: sector.sector_id,
            corps_id: sector.corps_id,
        }));

    assert.deepStrictEqual(owners, [
        {
            sector_id: 'sector:hvo_northwest_bosnia:5',
            corps_id: 'hvo_northwest_bosnia',
        },
    ]);
}, 120_000);

test('rebuilt April 1992 Bosanska Krupa frontage belongs to 2nd Krajina Corps', async () => {
    const savedState = await loadStartupSnapshotState(process.cwd(), 'apr_1992');
    const rebuiltState = deserializeState(serializeState(savedState));
    const edges = await loadOperationalEdges();
    const sectors = Object.values(buildCorpsFrontSectors(rebuiltState, edges, null));
    const bosanskaKrupaTargetEdges = [
        'op:bosanska_krupa:gornja_suvaja__op:bosanska_krupa:veliki_badic',
        'op:bosanska_krupa:ivanjska_2__op:bosanska_krupa:otoka_2',
        'op:bosanska_krupa:ivanjska_2__op:bosanska_krupa:veliki_badic',
        'op:bosanska_krupa:veliki_badic__op:bosanska_krupa:vranjska_2',
    ];

    const owners = bosanskaKrupaTargetEdges.map((edgeId) => {
        const owner = sectors.find((sector) =>
            sector.faction === 'RS' && (sector.edge_ids ?? []).includes(edgeId));
        return `${edgeId}:${owner?.corps_id ?? 'missing'}`;
    });

    assert.deepStrictEqual(
        owners,
        bosanskaKrupaTargetEdges.map((edgeId) => `${edgeId}:vrs_2nd_krajina`),
        'the local Krupa brigade and its home-area front must not be assigned to an empty 1st Krajina Corps sector',
    );
}, 120_000);

test('baked April 1992 startup sector roster and sectorless brigades are structurally explicit', async () => {
    const state = await loadStartupSnapshotState(process.cwd(), 'apr_1992');
    const edges = await loadOperationalEdges();
    const adjacency = buildOsidAdjacency(edges);
    const sectors = Object.values(state.military.corps_front_sectors ?? {});
    const sectorById = new Map(sectors.map((sector) => [sector.sector_id, sector]));
    const unresolvedSectorBrigades = new Set(state.military.unresolved_sector_brigades ?? []);
    const brigades = Object.values(state.military.formations)
        .filter((formation) => formation.kind === 'brigade');
    const rosterLifecycleIssues: string[] = [];
    const sectorBucketIssues: string[] = [];
    const sectorPhysicalBucketIssues: string[] = [];
    const sectorlessHqReserveIds: string[] = [];
    const interiorOrAlliedIds: string[] = [];
    const unresolvedIds: string[] = [];
    const missingSectorClassification: string[] = [];

    const activeMissingParent = brigades
        .filter((formation) => formation.status === 'active' && (!formation.corps_id || !state.military.formations[formation.corps_id]))
        .map((formation) => formation.id)
        .sort();
    const activeMissingLocation = brigades
        .filter((formation) => formation.status === 'active' && !formation.location_osid && !formation.home_osid && !formation.hq_sid)
        .map((formation) => formation.id)
        .sort();

    for (const sector of sectors) {
        const frontSet = getSectorFrontOsids(sector);
        const oneHopBehind = buildOneHopReserveBand(
            frontSet,
            adjacency,
            new Set<string>([...sector.territory_osids, ...frontSet]),
        );
        for (const [role, bucket] of [
            ['front', sector.assigned_brigade_ids ?? []],
            ['reserve', sector.reserve_brigade_ids ?? []],
            ['rear', sector.rear_brigade_ids ?? []],
        ] as const) {
            for (const brigadeId of bucket) {
                const formation = state.military.formations[brigadeId];
                if (!isSectorRosterEligibleFormation(formation)) {
                    rosterLifecycleIssues.push(`${sector.sector_id}:${role}:${brigadeId}:${formation?.status ?? 'missing'}:${formation?.readiness ?? 'missing'}`);
                    continue;
                }
                const locationOsid = formation.location_osid ?? '';
                if (role === 'front' && !frontSet.has(locationOsid)) {
                    sectorPhysicalBucketIssues.push(`${sector.sector_id}:front:${brigadeId}:${locationOsid || 'missing-location'}`);
                } else if (role === 'reserve' && !oneHopBehind.has(locationOsid)) {
                    sectorPhysicalBucketIssues.push(`${sector.sector_id}:reserve:${brigadeId}:${locationOsid || 'missing-location'}`);
                } else if (role === 'rear' && (frontSet.has(locationOsid) || !sector.territory_osids.includes(locationOsid))) {
                    sectorPhysicalBucketIssues.push(`${sector.sector_id}:rear:${brigadeId}:${locationOsid || 'missing-location'}`);
                }
            }
        }
    }

    for (const formation of brigades) {
        if (!isSectorRosterEligibleFormation(formation) || !formation.corps_id) continue;
        const persisted = formation as typeof formation & {
            assignment?: { kind?: string | null; role?: string | null; sector_id?: string | null };
            sector_id?: string | null;
            sectorOverrideId?: string | null;
        };
        const assignmentSectorId = persisted.assignment?.sector_id ?? persisted.sector_id ?? persisted.sectorOverrideId ?? null;
        if (assignmentSectorId) {
            const sector = sectorById.get(assignmentSectorId);
            if (!sector) {
                sectorBucketIssues.push(`${formation.id}:missing-sector:${assignmentSectorId}`);
                continue;
            }
            const role = persisted.assignment?.role === 'rear'
                ? 'rear'
                : persisted.assignment?.role === 'reserve'
                    ? 'reserve'
                    : 'front';
            const bucket = role === 'rear'
                ? (sector.rear_brigade_ids ?? [])
                : role === 'reserve'
                    ? (sector.reserve_brigade_ids ?? [])
                    : (sector.assigned_brigade_ids ?? []);
            if (!bucket.includes(formation.id)) {
                sectorBucketIssues.push(`${formation.id}:${assignmentSectorId}:${role}:not-in-sector-bucket`);
            }
            continue;
        }
        if (isSectorAssignmentExemptCorpsId(formation.corps_id)) {
            sectorlessHqReserveIds.push(formation.id);
            continue;
        }
        if (unresolvedSectorBrigades.has(formation.id)) {
            unresolvedIds.push(formation.id);
            continue;
        }
        if (!brigadeRequiresSectorAssignment(formation, sectors, adjacency, edges)) {
            interiorOrAlliedIds.push(formation.id);
            continue;
        }
        missingSectorClassification.push(formation.id);
    }

    assert.deepStrictEqual(activeMissingParent, []);
    assert.deepStrictEqual(activeMissingLocation, []);
    assert.deepStrictEqual(rosterLifecycleIssues.sort(), []);
    assert.deepStrictEqual(sectorBucketIssues.sort(), []);
    assert.deepStrictEqual(sectorPhysicalBucketIssues.sort(), []);
    assert.deepStrictEqual(sectorlessHqReserveIds.sort(), [
        'rs_1st_guards_motorized',
        'rs_65th_protection_motorized_regiment',
    ]);
    // Engine audit 11 (rulings §550.2): in the snapshot rebaked with the HVO Central Bosnia OOB
    // bundle, Tomašević (Novi Travnik), Viteška (Vitez) and Zrinski (Busovača, now a t0 brigade
    // that carries the retired Francetić slot) join Frankopan as interior at t0.
    assert.deepStrictEqual(interiorOrAlliedIds.sort(), [
        'hrhb_herceg_stjepan_brigade',
        'hrhb_stjepan_tomaevi_brigade',
        'hrhb_travnik_brigade',
        'hrhb_vitezovi_brigade_vitez',
        'hvo_nikola_subic_zrinski_brigade',
    ]);
    assert.deepStrictEqual(unresolvedIds.sort(), []);
    // RESOLVED by the Engine Invariants 14.9 no-teleport construction (054da07e7):
    // arbih_443rd_mountain now stays at op:konjic:brdjani as a reserve of
    // sector:arbih_4th_corps:3, so no startup brigade is left without a sector classification.
    // Historical note on the former orphan, kept for context:
    // ensureMinimumSectorCoverage used to
    // move this brigade op:konjic:brdjani -> op:trnovo:trnovo to staff the 8-OSID
    // Foca/Kalinovik/Trnovo front of sector:arbih_4th_corps:0 (3 hops, inside
    // LOCAL_FRONT_RELIEF_MAX_HOPS). The sector it was last rostered into is then deleted by
    // canonicalizeSameFactionEdgeOwnership (corps_front_sectors.ts:741-744), and no rehome
    // pass runs after that delete, so the final sync correctly clears a stale assignment and
    // leaves it rosterless.
    //
    // The engine DOES flag it: collectUnresolvedSectorBrigades (corps_front_sectors.ts:1919)
    // writes it to military.unresolved_sector_brigades. That field is TRANSIENT
    // (serializeGameState.ts:36-50 deletes it before every serialize, per Engine Invariants
    // section 13), so it cannot reach the baked artifact — which is why the unresolvedIds
    // bucket above is unreachable on a loaded save rather than merely empty.
    //
    // Self-healing: turn 1's partition-corps-front-sectors rosters it into
    // sector:arbih_4th_corps:0 as `front`, so no live run sees the orphan past t0.
    // Surfaced by acd637f13 rebuilding the snapshot on the rebased base (the Foca takeover
    // reshaped that front), NOT by the militia/schema-v38 work.
    //
    // Any brigade orphaning at startup now turns this red.
    assert.deepStrictEqual(missingSectorClassification.sort(), []);
    const brigade443 = state.military.formations['arbih_443rd_mountain'];
    assert.strictEqual(brigade443?.location_osid, 'op:konjic:brdjani');
}, 120_000);

test('desktop new campaign preserves default-on SRK strangle containment at birth', async () => {
    resetSrkStranglePostureGate();
    const prev = process.env.AWWV_SRK_STRANGLE_POSTURE;
    delete process.env.AWWV_SRK_STRANGLE_POSTURE;
    try {
        const { state } = await startNewCampaign(process.cwd(), 'RBiH', 'apr_1992');
        const expected = computeSrkStrangleOsids(state);

        assert.strictEqual(isSrkStranglePostureEnabled(), true);
        assert.strictEqual(expected.length, 4, 'desktop birth state should expose the four RBiH-held Sarajevo urban-core OSIDs');
        assert.deepStrictEqual(state.political.last_contained_osids_by_faction?.RS, expected);
    } finally {
        if (prev !== undefined) process.env.AWWV_SRK_STRANGLE_POSTURE = prev;
        else delete process.env.AWWV_SRK_STRANGLE_POSTURE;
        resetSrkStranglePostureGate();
    }
}, 120_000);

test('startup snapshot validator reports the committed artifact as current', async () => {
    const result = await validateStartupSnapshot(process.cwd(), 'apr_1992');
    assert.strictEqual(result.matches, true);
}, 120_000);
