#!/usr/bin/env node
/**
 * Post-run consistency validator — checks internal invariants of a scenario run.
 *
 *   node tools/validate_run_consistency.cjs <run_dir>
 *
 * Checks:
 *  1. Casualty balance: battle-specific taken vs inflicted across factions
 *  2. Peak personnel: no brigade exceeds its historical peak
 *  3. Brigade assignment completeness: canonical final unresolved-sector truth is empty,
 *     or explicitly NOT ESTABLISHED when the transient list is absent from the artifact
 *  4. Ghost paramilitaries: inactive paramilitaries with personnel > 0
 *  5. Offensive intel blindness: after turn 20, at least some intel records show offensive_signs
 *  6. Formation.assignment sync: sector-assigned brigades must have formation.assignment set
 *  7. Reserve cap: no sector has more than 1 reserve brigade
 *  8. Physical sector ownership: every brigade in a sector packet must be on the
 *     sector front, inside its territory, or in its sector-local reserve band
 *  9. War-front edge sector coverage: every persisted war-front edge must be
 *     owned by the sector layer, and sectors must not claim non-war edges
 *  9. Sector geometry: no sector spans disconnected frontline/territory pieces
 * 10. Empty contested sectors: no live sector with front edges is ownerless
 * 11. Sector floor shortfalls: fail only when a below-floor sector had a legal
 *     same-corps donor available under current engine rules; otherwise classify
 *     it as an unavoidable shortfall
 * 12. Undefended front subsegments: no wide gap=true subsegment persists
 * 13. Adjacent uncontested territory: no undefended friendly OSID sits next to
 *     an enemy brigade on a live war edge
 *
 * Exit code 0 = PASS, 1 = FAIL (any hard check fails; casualty gap is informational only).
 */

const fs = require('fs');
const path = require('path');

function resolveRunInput(input) {
    if (!input) {
        throw new Error('Usage: node tools/validate_run_consistency.cjs <run_dir_or_save_json>');
    }

    let finalPath;
    let runLabel;
    if (fs.existsSync(input) && fs.statSync(input).isFile()) {
        finalPath = input;
        runLabel = input;
    } else {
        finalPath = path.join(input, 'final_save.json');
        runLabel = input;
    }
    if (!fs.existsSync(finalPath)) {
        throw new Error(`final_save.json not found at ${finalPath}`);
    }

    return {
        finalPath,
        runLabel,
    };
}

function collectAssignmentCompletenessIssues(state) {
    const formations = state.military?.formations ?? {};
    const unresolved = Array.isArray(state.military?.unresolved_sector_brigades)
        ? [...state.military.unresolved_sector_brigades]
        : [];

    return unresolved
        .sort((a, b) => String(a).localeCompare(String(b)))
        .map((formationId) => {
            const formation = formations[formationId] ?? {};
            return {
                id: formationId,
                corps: formation.corps_id ?? 'unknown',
                faction: formation.faction ?? 'unknown',
            };
        });
}

function inspectAssignmentCompletenessEvidence(state) {
    const evidenceAvailable = Array.isArray(state.military?.unresolved_sector_brigades);
    return {
        evidence_available: evidenceAvailable,
        issues: evidenceAvailable ? collectAssignmentCompletenessIssues(state) : [],
    };
}

function getSectorFrontOsids(sector) {
    const frontOsids = new Set();
    for (const subSegment of sector?.sub_segments || []) {
        for (const osid of subSegment.friendly_osids || []) frontOsids.add(osid);
    }
    return frontOsids;
}

function buildOneHopReserveBand(frontOsids, adjacency, friendlyOsids) {
    const reserveBand = new Set();
    for (const frontOsid of frontOsids) {
        for (const neighbor of adjacency.get(frontOsid) ?? []) {
            if (frontOsids.has(neighbor)) continue;
            if (!friendlyOsids.has(neighbor)) continue;
            reserveBand.add(neighbor);
        }
    }
    return reserveBand;
}

function buildFactionFriendlyOsids(state, faction) {
    const friendlyOsids = new Set();
    for (const [osid, owner] of Object.entries(state.political?.political_controllers ?? {})) {
        if (owner === faction) friendlyOsids.add(osid);
    }
    return friendlyOsids;
}

function buildFactionComponents(adjacency, friendlyOsids) {
    const componentOf = new Map();
    let nextId = 0;
    const sortedFriendly = [...friendlyOsids].sort((a, b) => String(a).localeCompare(String(b)));
    for (const start of sortedFriendly) {
        if (componentOf.has(start)) continue;
        const queue = [start];
        componentOf.set(start, nextId);
        for (let i = 0; i < queue.length; i++) {
            const current = queue[i];
            for (const neighbor of adjacency.get(current) ?? []) {
                if (!friendlyOsids.has(neighbor) || componentOf.has(neighbor)) continue;
                componentOf.set(neighbor, nextId);
                queue.push(neighbor);
            }
        }
        nextId++;
    }
    return componentOf;
}

function getSectorComponent(sector, componentOf) {
    const ownedOsids = new Set(sector?.territory_osids || []);
    for (const osid of getSectorFrontOsids(sector)) ownedOsids.add(osid);
    const componentIds = [...ownedOsids]
        .map((osid) => componentOf.get(osid))
        .filter((componentId) => componentId != null)
        .sort((a, b) => a - b);
    return componentIds.length > 0 ? componentIds[0] : -1;
}

function buildOperationParticipantSet(state) {
    const participants = new Set();
    for (const command of Object.values(state.military?.corps_command ?? {})) {
        for (const operation of command?.active_operations ?? []) {
            for (const brigadeId of operation.participating_brigades ?? []) {
                participants.add(brigadeId);
            }
        }
    }
    return participants;
}

// Mirrors src/sim/combat/contact_cells.ts (defence fix D3): a coverage donor never
// leaves a contact cell, a held cell defended within the commander's recapture window
// (engagement turn in [turn - 8, turn - 1], friction records excluded).
const RECENT_RECAPTURE_WINDOW_TURNS = 8;

function buildContactOsidsByFaction(state) {
    const result = new Map();
    const controllers = state.political?.political_controllers;
    const turn = state.meta?.turn;
    if (!controllers || typeof turn !== 'number') return result;
    const floor = Math.max(0, turn - RECENT_RECAPTURE_WINDOW_TURNS);
    for (const formation of Object.values(state.military?.formations ?? {})) {
        const faction = formation?.faction;
        const engagements = formation?.brigade_history?.engagements;
        if (!faction || !Array.isArray(engagements)) continue;
        for (const engagement of engagements) {
            if (engagement?.role !== 'defender') continue;
            if (engagement.turn < floor || engagement.turn >= turn) continue;
            if (typeof engagement.battle_id === 'string' && engagement.battle_id.includes(':friction:')) continue;
            if (controllers[engagement.osid] !== faction) continue;
            if (!result.has(faction)) result.set(faction, new Set());
            result.get(faction).add(engagement.osid);
        }
    }
    return result;
}

function standsOnContactCell(formation, contactByFaction) {
    if (!formation?.location_osid || !formation?.faction) return false;
    return contactByFaction.get(formation.faction)?.has(formation.location_osid) === true;
}

function countActiveFieldBrigadesByOsid(state) {
    const counts = new Map();
    for (const formation of Object.values(state.military?.formations ?? {})) {
        if (!formation || formation.status !== 'active') continue;
        if (!isFieldBrigadeKind(formation.kind)) continue;
        if (!formation.location_osid) continue;
        counts.set(formation.location_osid, (counts.get(formation.location_osid) ?? 0) + 1);
    }
    return counts;
}

function classifySectorPosition(locationOsid, frontOsids, reserveBand, territoryOsids) {
    if (!locationOsid) return null;
    if (frontOsids.has(locationOsid)) return 'front';
    if (reserveBand.has(locationOsid)) return 'reserve';
    if (territoryOsids.has(locationOsid)) return 'territory';
    return null;
}

function friendlyDistanceToAny(startOsid, targets, adjacency, friendlyOsids, maxHops = 30) {
    if (!startOsid || targets.size === 0) return null;
    if (!friendlyOsids.has(startOsid)) return null;
    if (targets.has(startOsid)) return 0;
    const visited = new Set([startOsid]);
    let frontier = [startOsid];
    for (let hop = 1; hop <= maxHops; hop++) {
        const next = [];
        for (const osid of frontier) {
            for (const neighbor of adjacency.get(osid) ?? []) {
                if (visited.has(neighbor)) continue;
                visited.add(neighbor);
                if (!friendlyOsids.has(neighbor)) continue;
                if (targets.has(neighbor)) return hop;
                next.push(neighbor);
            }
        }
        if (next.length === 0) break;
        frontier = next;
    }
    return null;
}

function graphDistanceToAny(startOsid, targets, adjacency, maxHops = 30) {
    if (!startOsid || targets.size === 0) return null;
    if (targets.has(startOsid)) return 0;
    const visited = new Set([startOsid]);
    let frontier = [startOsid];
    for (let hop = 1; hop <= maxHops; hop++) {
        const next = [];
        for (const osid of frontier) {
            for (const neighbor of adjacency.get(osid) ?? []) {
                if (visited.has(neighbor)) continue;
                visited.add(neighbor);
                if (targets.has(neighbor)) return hop;
                next.push(neighbor);
            }
        }
        if (next.length === 0) break;
        frontier = next;
    }
    return null;
}

function computeNeededFrontBrigades(sector) {
    return Math.max(1, Math.ceil((sector?.length_edges || 0) / 8));
}

const LOCAL_FRONT_RELIEF_MAX_HOPS = 3;
const FRONT_DONOR_HOME_DISTANCE_MAX_HOPS = 4;
const ENCLAVE_TAG = 'enclave';
const FIXED_HOME_OSID_TAG = 'placement:fixed_home_osid';

// Keep synchronized with ENCLAVE_DEFINITIONS in enclave_resilience.ts. This
// standalone CommonJS validator cannot import the TypeScript simulation module;
// validate_run_consistency.test.ts pins exact geometry parity.
const VALIDATOR_ENCLAVE_DEFINITIONS = [
    {
        id: 'bihac_pocket',
        faction: 'RBiH',
        osid_prefixes: [
            'op:bihac:',
            'op:cazin:',
            'op:velika_kladusa:',
            'op:bosanska_krupa:',
        ],
    },
    {
        id: 'srebrenica',
        faction: 'RBiH',
        osid_list: [
            // 11 cells. Synced 2026-09-02 with ENCLAVE_DEFINITIONS: added osmace_2,
            // dropped brezovice_2 and mala_daljegosta_2. See the enclave_resilience.ts
            // comment for the ICTY basis (Oric TJ paras 102/107/148, 594, 600-601, 92/97).
            'op:srebrenica:bostahovine_2',
            'op:srebrenica:donji_potocari_2',
            'op:srebrenica:ljeskovik_2',
            'op:srebrenica:luka_2',
            'op:srebrenica:milacevici',
            'op:srebrenica:obadi',
            'op:srebrenica:osmace_2',
            'op:srebrenica:radovcici',
            'op:srebrenica:srebrenica_2',
            'op:srebrenica:suceska',
            'op:srebrenica:sulice_2',
        ],
    },
    {
        id: 'zepa',
        faction: 'RBiH',
        osid_list: ['op:rogatica:zepa_2'],
    },
    {
        id: 'teocak',
        faction: 'RBiH',
        osid_list: ['op:ugljevik:teocak_krstac_2'],
    },
    {
        id: 'gorazde',
        faction: 'RBiH',
        osid_list: [
            'op:gorazde:bacci',
            'op:gorazde:citluk_2',
            'op:gorazde:faocici_2',
            'op:gorazde:glamoc',
            'op:gorazde:gorazde_2',
            'op:gorazde:hrancici',
            'op:gorazde:kamen',
            'op:gorazde:kola',
            'op:gorazde:kolovarice',
            'op:gorazde:mravinjac_2',
            'op:gorazde:novakovici',
            'op:gorazde:osjecani_2',
            'op:gorazde:semihova_2',
            'op:gorazde:slatina_2',
            'op:gorazde:sopotnica',
            'op:gorazde:ustipraca_2',
            'op:gorazde:zorlaci',
            'op:gorazde:zorovici',
        ],
    },
    {
        id: 'sarajevo',
        faction: 'RBiH',
        osid_prefixes: [
            'op:centar_sarajevo:',
            'op:novi_grad_sarajevo:',
            'op:novo_sarajevo:',
            'op:stari_grad_sarajevo:',
        ],
    },
    {
        id: 'kiseljak',
        faction: 'HRHB',
        osid_list: [
            'op:kiseljak:azapovici_2',
            'op:kiseljak:brnjaci_2',
            'op:kiseljak:gromiljak_2',
            'op:kiseljak:kiseljak_2',
            'op:kresevo:kresevo_2',
            'op:kresevo:polje_2',
        ],
    },
    {
        id: 'lasva_valley',
        faction: 'HRHB',
        osid_list: [
            'op:vitez:vitez_2',
            'op:busovaca:bare_2',
            'op:busovaca:buselji_2',
            'op:busovaca:busovaca_2',
            'op:busovaca:polje_2',
            'op:novi_travnik:rankovici_2',
            'op:novi_travnik:rat_2',
            'op:novi_travnik:ruda_2',
        ],
    },
    {
        id: 'zepce',
        faction: 'HRHB',
        osid_list: [
            'op:zepce:ozimica_2',
            'op:zepce:viniste_2',
            'op:zepce:zepce_2',
        ],
    },
];

function validatorOsidBelongsToEnclave(osid, enclave) {
    if (enclave.osid_list) return enclave.osid_list.includes(osid);
    return (enclave.osid_prefixes || []).some((prefix) => osid.startsWith(prefix));
}

function validatorFormationEnclaveForMovement(formation, originOsid) {
    const tags = formation?.tags || [];
    const isEnclave = tags.includes(ENCLAVE_TAG);
    const isFixedHome = tags.includes(FIXED_HOME_OSID_TAG);
    if (!isEnclave && !isFixedHome) return null;

    for (const anchor of [formation.home_osid, originOsid]) {
        if (!anchor) continue;
        const enclave = VALIDATOR_ENCLAVE_DEFINITIONS.find((definition) =>
            definition.faction === formation.faction
            && validatorOsidBelongsToEnclave(anchor, definition));
        if (enclave) return enclave;
    }
    return null;
}

function validatorEnclaveMovementDestinationAllowed(formation, originOsid, destinationOsid) {
    const enclave = validatorFormationEnclaveForMovement(formation, originOsid);
    if (!enclave) return !(formation?.tags || []).includes(ENCLAVE_TAG);
    return validatorOsidBelongsToEnclave(destinationOsid, enclave);
}

function buildSectorCoverageDonorContext(state) {
    const sectors = Object.values(state.military?.corps_front_sectors ?? {});
    const adjacency = loadOperationalAdjacency(state);
    const byFaction = new Map();
    for (const sector of sectors) {
        const list = byFaction.get(sector.faction) ?? [];
        list.push(sector);
        byFaction.set(sector.faction, list);
    }

    const factionContext = new Map();
    for (const [faction, factionSectors] of byFaction.entries()) {
        const friendlyOsids = buildFactionFriendlyOsids(state, faction);
        const componentOf = buildFactionComponents(adjacency, friendlyOsids);
        const sectorContext = new Map();
        for (const sector of factionSectors) {
            const frontOsids = getSectorFrontOsids(sector);
            const territoryOsids = new Set(sector.territory_osids || []);
            const reserveBand = buildOneHopReserveBand(frontOsids, adjacency, friendlyOsids);
            sectorContext.set(sector.sector_id, {
                frontOsids,
                territoryOsids,
                reserveBand,
                component: getSectorComponent(sector, componentOf),
            });
        }
        factionContext.set(faction, { friendlyOsids, componentOf, sectorContext });
    }

    return {
        sectors,
        formations: state.military?.formations ?? {},
        adjacency,
        opParticipants: buildOperationParticipantSet(state),
        activeCounts: countActiveFieldBrigadesByOsid(state),
        contactByFaction: buildContactOsidsByFaction(state),
        factionContext,
    };
}

function targetPreservesHomeDistance(formation, targetOsid, adjacency) {
    if (!formation?.home_osid) return true;
    const dist = graphDistanceToAny(
        formation.home_osid,
        new Set([targetOsid]),
        adjacency,
        FRONT_DONOR_HOME_DISTANCE_MAX_HOPS,
    );
    return dist != null && dist <= FRONT_DONOR_HOME_DISTANCE_MAX_HOPS;
}

function findLegalReliefTarget(formation, targetOsids, ctx, maxHops = LOCAL_FRONT_RELIEF_MAX_HOPS) {
    for (const targetOsid of targetOsids) {
        if (!targetPreservesHomeDistance(formation, targetOsid, ctx.adjacency)) continue;
        if (!validatorEnclaveMovementDestinationAllowed(
            formation,
            formation.location_osid,
            targetOsid,
        )) continue;
        const dist = friendlyDistanceToAny(
            formation.location_osid,
            new Set([targetOsid]),
            ctx.adjacency,
            ctx.friendlyOsids,
            maxHops,
        );
        if (dist != null) {
            return { target_osid: targetOsid, distance: dist };
        }
    }
    return null;
}

function collectLegalSectorDonorCandidates(state, recipientSector, targetOsids) {
    const strictCompare = (a, b) => String(a).localeCompare(String(b));
    const donorCtx = buildSectorCoverageDonorContext(state);
    const factionCtx = donorCtx.factionContext.get(recipientSector.faction);
    const recipientContext = factionCtx?.sectorContext.get(recipientSector.sector_id);
    if (!factionCtx || !recipientContext) return [];

    const vacantTargets = [...targetOsids]
        .filter((osid) => (donorCtx.activeCounts.get(osid) ?? 0) === 0)
        .sort(strictCompare);
    if (vacantTargets.length === 0) return [];

    const donorCandidates = [];
    const inspectEntry = (entry, donor, donorContext) => {
        const formation = donorCtx.formations[entry.bid];
        if (!formation?.location_osid) return;
        if (formation.status !== 'active') return;
        if (!isFieldBrigadeKind(formation.kind)) return;
        if ((formation.disrupted_turns ?? 0) > 0) return;
        if (donorCtx.opParticipants.has(entry.bid)) return;
        if (standsOnContactCell(formation, donorCtx.contactByFaction)) return;
        if (entry.donorRole === 'front') {
            const claim = classifySectorPosition(
                formation.location_osid,
                donorContext.frontOsids,
                donorContext.reserveBand,
                donorContext.territoryOsids,
            );
            if (claim !== 'front') return;
            if ((donor.assigned_brigade_ids || []).length <= computeNeededFrontBrigades(donor)) return;
        }
        const legalTarget = findLegalReliefTarget(formation, vacantTargets, {
            adjacency: donorCtx.adjacency,
            friendlyOsids: factionCtx.friendlyOsids,
        });
        if (!legalTarget) return;
        donorCandidates.push({
            donor_sector_id: donor.sector_id,
            donor_role: entry.donorRole,
            brigade_id: entry.bid,
            distance: legalTarget.distance,
            target_osid: legalTarget.target_osid,
        });
    };

    const ownEntries = [
        ...((recipientSector.rear_brigade_ids || []).map((bid) => ({ bid, donorRole: 'rear' }))),
        ...((recipientSector.reserve_brigade_ids || []).map((bid) => ({ bid, donorRole: 'reserve' }))),
    ];
    for (const entry of ownEntries) {
        inspectEntry(entry, recipientSector, recipientContext);
    }

    for (const donor of donorCtx.sectors
        .filter((candidate) =>
            candidate.faction === recipientSector.faction
            && candidate.corps_id === recipientSector.corps_id
            && candidate.sector_id !== recipientSector.sector_id)
        .sort((a, b) => strictCompare(a.sector_id, b.sector_id))) {
        const donorContext = factionCtx.sectorContext.get(donor.sector_id);
        if (!donorContext || donorContext.component !== recipientContext.component) continue;
        const donorNeeded = computeNeededFrontBrigades(donor);
        const canDonateFront =
            (donor.length_edges || 0) > 0
            && (donor.assigned_brigade_ids || []).length > donorNeeded
            && (donor.threat_ratio ?? 0) <= 250;
        const entries = [
            ...((donor.rear_brigade_ids || []).map((bid) => ({ bid, donorRole: 'rear' }))),
            ...((donor.reserve_brigade_ids || []).map((bid) => ({ bid, donorRole: 'reserve' }))),
            ...(canDonateFront ? (donor.assigned_brigade_ids || []).map((bid) => ({ bid, donorRole: 'front' })) : []),
        ];
        for (const entry of entries) {
            inspectEntry(entry, donor, donorContext);
        }
    }

    return donorCandidates.sort((a, b) =>
        a.distance - b.distance
        || strictCompare(a.donor_sector_id, b.donor_sector_id)
        || strictCompare(a.brigade_id, b.brigade_id));
}

function collectSectorFloorShortfallIssues(state) {
    const sectors = Object.values(state.military?.corps_front_sectors ?? {});
    if (sectors.length === 0) {
        return { missed_reinforcement: [], unavoidable_shortfall: [] };
    }

    const formations = state.military?.formations ?? {};
    const adjacency = loadOperationalAdjacency(state);
    const opParticipants = buildOperationParticipantSet(state);
    const brigadeMovementState = state.military?.brigade_movement_state ?? {};
    const brigadeMovementOrders = state.military?.brigade_movement_orders ?? {};
    const activeCounts = countActiveFieldBrigadesByOsid(state);
    const contactByFaction = buildContactOsidsByFaction(state);
    const byFaction = new Map();
    for (const sector of sectors) {
        const list = byFaction.get(sector.faction) ?? [];
        list.push(sector);
        byFaction.set(sector.faction, list);
    }

    const factionContext = new Map();
    for (const [faction, factionSectors] of byFaction.entries()) {
        const friendlyOsids = buildFactionFriendlyOsids(state, faction);
        const componentOf = buildFactionComponents(adjacency, friendlyOsids);
        const sectorContext = new Map();
        for (const sector of factionSectors) {
            const frontOsids = getSectorFrontOsids(sector);
            const territoryOsids = new Set(sector.territory_osids || []);
            const reserveBand = buildOneHopReserveBand(frontOsids, adjacency, friendlyOsids);
            sectorContext.set(sector.sector_id, {
                frontOsids,
                territoryOsids,
                reserveBand,
                component: getSectorComponent(sector, componentOf),
            });
        }
        factionContext.set(faction, { friendlyOsids, componentOf, sectorContext });
    }

    const missedReinforcement = [];
    const unavoidableShortfall = [];
    const strictCompare = (a, b) => String(a).localeCompare(String(b));

    for (const sector of sectors
        .filter((candidate) =>
            (candidate.length_edges || 0) > 0
            && !candidate.unstaffed_front
            && (candidate.assigned_brigade_ids || []).length > 0
            && (candidate.assigned_brigade_ids || []).length < computeNeededFrontBrigades(candidate))
        .sort((a, b) => strictCompare(a.sector_id, b.sector_id))) {
        const needed = computeNeededFrontBrigades(sector);
        const assigned = (sector.assigned_brigade_ids || []).length;
        const recipientDensity = assigned / Math.max(1, sector.length_edges || 0);
        const recipientThreat = sector.threat_ratio ?? 0;
        const ctx = factionContext.get(sector.faction);
        const recipientContext = ctx?.sectorContext.get(sector.sector_id);
        if (!ctx || !recipientContext) continue;

        const vacantFrontOsids = [...recipientContext.frontOsids]
            .filter((osid) => (activeCounts.get(osid) ?? 0) === 0)
            .sort(strictCompare);
        if (vacantFrontOsids.length === 0) continue;

        const donorCandidates = [];
        const ownEntries = [
            ...((sector.rear_brigade_ids || []).map((bid) => ({ bid, donorRole: 'rear' }))),
            ...((sector.reserve_brigade_ids || []).map((bid) => ({ bid, donorRole: 'reserve' }))),
        ];
        for (const entry of ownEntries) {
            const formation = formations[entry.bid];
            if (!formation?.location_osid) continue;
            if (formation.status !== 'active') continue;
            if (!isFieldBrigadeKind(formation.kind)) continue;
            if ((formation.disrupted_turns ?? 0) > 0) continue;
            if (opParticipants.has(entry.bid)) continue;
            if (brigadeMovementState[entry.bid]?.status === 'in_transit') continue;
            if (brigadeMovementOrders[entry.bid]) continue;
            if (standsOnContactCell(formation, contactByFaction)) continue;
            const legalTarget = findLegalReliefTarget(
                formation,
                vacantFrontOsids,
                { adjacency, friendlyOsids: ctx.friendlyOsids },
                3,
            );
            if (!legalTarget) continue;
            donorCandidates.push({
                donor_sector_id: sector.sector_id,
                donor_role: entry.donorRole,
                brigade_id: entry.bid,
                distance: legalTarget.distance,
                target_osid: legalTarget.target_osid,
            });
        }

        for (const donor of sectors
            .filter((candidate) =>
                candidate.faction === sector.faction
                && candidate.corps_id === sector.corps_id
                && candidate.sector_id !== sector.sector_id)
            .sort((a, b) => strictCompare(a.sector_id, b.sector_id))) {
            const donorContext = ctx.sectorContext.get(donor.sector_id);
            if (!donorContext || donorContext.component !== recipientContext.component) continue;

            const donorDensity = (donor.assigned_brigade_ids || []).length / Math.max(1, donor.length_edges || 0);
            const donorThreat = donor.threat_ratio ?? 0;
            const donorNeeded = computeNeededFrontBrigades(donor);
            const canDonateFront =
                (donor.length_edges || 0) > 0
                && (donor.assigned_brigade_ids || []).length > donorNeeded
                && donorDensity >= recipientDensity + 0.05
                && donorThreat <= 250
                && recipientThreat >= donorThreat * 1.2;

            const entries = [
                ...((donor.rear_brigade_ids || []).map((bid) => ({ bid, donorRole: 'rear' }))),
                ...((donor.reserve_brigade_ids || []).map((bid) => ({ bid, donorRole: 'reserve' }))),
                ...(canDonateFront ? (donor.assigned_brigade_ids || []).map((bid) => ({ bid, donorRole: 'front' })) : []),
            ];

            for (const entry of entries) {
                const formation = formations[entry.bid];
                if (!formation?.location_osid) continue;
                if (formation.status !== 'active') continue;
                if (!isFieldBrigadeKind(formation.kind)) continue;
                if ((formation.disrupted_turns ?? 0) > 0) continue;
                if (opParticipants.has(entry.bid)) continue;
                if (brigadeMovementState[entry.bid]?.status === 'in_transit') continue;
                if (brigadeMovementOrders[entry.bid]) continue;
                if (standsOnContactCell(formation, contactByFaction)) continue;
                if (entry.donorRole === 'front') {
                    const claim = classifySectorPosition(
                        formation.location_osid,
                        donorContext.frontOsids,
                        donorContext.reserveBand,
                        donorContext.territoryOsids,
                    );
                    if (claim !== 'front') continue;
                    if ((donor.assigned_brigade_ids || []).length <= donorNeeded) continue;
                }
                const legalTarget = findLegalReliefTarget(
                    formation,
                    vacantFrontOsids,
                    { adjacency, friendlyOsids: ctx.friendlyOsids },
                    3,
                );
                if (!legalTarget) continue;
                donorCandidates.push({
                    donor_sector_id: donor.sector_id,
                    donor_role: entry.donorRole,
                    brigade_id: entry.bid,
                    distance: legalTarget.distance,
                    target_osid: legalTarget.target_osid,
                });
            }
        }

        const issue = {
            sector: sector.sector_id,
            corps: sector.corps_id,
            faction: sector.faction,
            assigned,
            needed,
            threat_ratio: recipientThreat,
            donor_candidates: donorCandidates.sort((a, b) =>
                a.distance - b.distance
                || strictCompare(a.donor_sector_id, b.donor_sector_id)
                || strictCompare(a.brigade_id, b.brigade_id)),
        };
        if (donorCandidates.length > 0) {
            missedReinforcement.push(issue);
        } else {
            unavoidableShortfall.push(issue);
        }
    }

    return {
        missed_reinforcement: missedReinforcement,
        unavoidable_shortfall: unavoidableShortfall,
    };
}

function buildAdjacency(edges) {
    const adjacency = new Map();
    for (const edge of edges || []) {
        if (!edge?.a || !edge?.b) continue;
        const left = adjacency.get(edge.a) ?? [];
        if (!left.includes(edge.b)) left.push(edge.b);
        adjacency.set(edge.a, left);

        const right = adjacency.get(edge.b) ?? [];
        if (!right.includes(edge.a)) right.push(edge.a);
        adjacency.set(edge.b, right);
    }
    for (const neighbors of adjacency.values()) {
        neighbors.sort((a, b) => String(a).localeCompare(String(b)));
    }
    return adjacency;
}

function loadOperationalAdjacency(state) {
    if (Array.isArray(state.__contact_graph_edges)) {
        return buildAdjacency(state.__contact_graph_edges);
    }

    const graphPath = path.join(process.cwd(), 'data', 'derived', 'operational', 'operational_contact_graph.json');
    if (!fs.existsSync(graphPath)) return new Map();
    try {
        const graph = JSON.parse(fs.readFileSync(graphPath, 'utf8'));
        return buildAdjacency(graph.edges || []);
    } catch {
        return new Map();
    }
}

function collectPhysicalSectorOwnershipIssues(state) {
    const formations = state.military?.formations ?? {};
    const sectors = state.military?.corps_front_sectors ?? {};
    const adjacency = loadOperationalAdjacency(state);
    const issues = [];

    for (const [sectorId, sec] of Object.entries(sectors).sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
        const frontOsids = new Set();
        for (const subSegment of sec.sub_segments || []) {
            for (const osid of subSegment.friendly_osids || []) frontOsids.add(osid);
        }
        const territoryOsids = new Set(sec.territory_osids || []);
        const reserveBand = new Set();
        for (const frontOsid of frontOsids) {
            for (const neighbor of adjacency.get(frontOsid) ?? []) {
                if (frontOsids.has(neighbor)) continue;
                if (!territoryOsids.has(neighbor)) continue;
                reserveBand.add(neighbor);
            }
        }

        for (const [role, brigadeIds] of [
            ['assigned', sec.assigned_brigade_ids || []],
            ['reserve', sec.reserve_brigade_ids || []],
            ['rear', sec.rear_brigade_ids || []],
        ]) {
            for (const brigadeId of brigadeIds) {
                const location = formations[brigadeId]?.location_osid ?? null;
                const hasClaim =
                    location != null
                    && (frontOsids.has(location) || territoryOsids.has(location) || reserveBand.has(location));
                if (!hasClaim) {
                    issues.push({
                        id: brigadeId,
                        sector: sectorId,
                        role,
                        location,
                    });
                }
            }
        }
    }

    return issues;
}

function collectSectorRoleBucketSyncIssues(state) {
    const formations = state.military?.formations ?? {};
    const sectors = state.military?.corps_front_sectors ?? {};
    const adjacency = loadOperationalAdjacency(state);
    const issues = [];

    for (const [sectorId, sec] of Object.entries(sectors).sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
        const frontOsids = new Set();
        for (const subSegment of sec.sub_segments || []) {
            for (const osid of subSegment.friendly_osids || []) frontOsids.add(osid);
        }
        const territoryOsids = new Set(sec.territory_osids || []);
        const reserveBand = new Set();
        for (const frontOsid of frontOsids) {
            for (const neighbor of adjacency.get(frontOsid) ?? []) {
                if (frontOsids.has(neighbor)) continue;
                if (!territoryOsids.has(neighbor)) continue;
                reserveBand.add(neighbor);
            }
        }

        for (const [bucket, expectedRole, brigadeIds] of [
            ['assigned_brigade_ids', 'front', sec.assigned_brigade_ids || []],
            ['reserve_brigade_ids', 'reserve', sec.reserve_brigade_ids || []],
            ['rear_brigade_ids', 'rear', sec.rear_brigade_ids || []],
        ]) {
            for (const brigadeId of brigadeIds) {
                const formation = formations[brigadeId];
                const assignment = formation?.assignment;
                const location = formation?.location_osid ?? null;
                const assignmentRole = assignment?.kind === 'sector' && assignment?.sector_id === sectorId
                    ? assignment.role
                    : null;
                let physicalRole = null;
                if (location != null) {
                    if (frontOsids.has(location)) physicalRole = 'front';
                    else if (reserveBand.has(location)) physicalRole = 'reserve';
                    else if (territoryOsids.has(location)) physicalRole = 'rear';
                }
                const physicalRoleAllowed = expectedRole === 'rear'
                    ? physicalRole === 'rear' || physicalRole === 'reserve'
                    : physicalRole === expectedRole;
                if (assignmentRole !== expectedRole || !physicalRoleAllowed) {
                    issues.push({
                        id: brigadeId,
                        sector: sectorId,
                        bucket,
                        expected_role: expectedRole,
                        assignment_role: assignmentRole,
                        physical_role: physicalRole,
                        location,
                    });
                }
            }
        }
    }

    return issues;
}

function collectSectorGeometryIssues(state) {
    const sectors = state.military?.corps_front_sectors ?? {};
    const adjacency = loadOperationalAdjacency(state);
    if (adjacency.size === 0) return [];

    const issues = [];

    for (const [sectorId, sec] of Object.entries(sectors).sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
        const ownedOsids = new Set(sec.territory_osids || []);
        for (const subSegment of sec.sub_segments || []) {
            for (const osid of subSegment.friendly_osids || []) {
                ownedOsids.add(osid);
            }
        }

        if (ownedOsids.size <= 1) continue;

        const remaining = new Set([...ownedOsids].sort((a, b) => String(a).localeCompare(String(b))));
        let pieces = 0;

        while (remaining.size > 0) {
            const [start] = remaining;
            const queue = [start];
            remaining.delete(start);
            pieces++;

            for (let i = 0; i < queue.length; i++) {
                const current = queue[i];
                for (const neighbor of adjacency.get(current) ?? []) {
                    if (!ownedOsids.has(neighbor)) continue;
                    if (!remaining.has(neighbor)) continue;
                    remaining.delete(neighbor);
                    queue.push(neighbor);
                }
            }
        }

        if (pieces > 1) {
            issues.push({
                sector: sectorId,
                pieces,
                osids: [...ownedOsids].sort((a, b) => String(a).localeCompare(String(b))),
            });
        }
    }

    return issues;
}

function collectWarFrontSectorCoverageIssues(state) {
    const warFactionSides = new Set();
    for (const edge of state.military?.war_front_edges_osid ?? []) {
        if (!edge || typeof edge === 'string') continue;
        if (typeof edge.edge_id !== 'string' || edge.edge_id.length === 0) continue;
        if (typeof edge.side_a === 'string' && edge.side_a.length > 0) {
            warFactionSides.add(`${edge.side_a}::${edge.edge_id}`);
        }
        if (typeof edge.side_b === 'string' && edge.side_b.length > 0) {
            warFactionSides.add(`${edge.side_b}::${edge.edge_id}`);
        }
    }
    const sectorFactionSides = new Set();

    for (const sector of Object.values(state.military?.corps_front_sectors ?? {})) {
        if (typeof sector?.faction !== 'string' || sector.faction.length === 0) continue;
        for (const edgeId of sector.edge_ids ?? []) {
            if (typeof edgeId === 'string' && edgeId.length > 0) {
                sectorFactionSides.add(`${sector.faction}::${edgeId}`);
            }
        }
    }

    const missing = [...warFactionSides]
        .filter((sideKey) => !sectorFactionSides.has(sideKey))
        .sort((a, b) => String(a).localeCompare(String(b)));
    const extra = [...sectorFactionSides]
        .filter((sideKey) => !warFactionSides.has(sideKey))
        .sort((a, b) => String(a).localeCompare(String(b)));

    return { missing, extra };
}

function activeFieldBrigadesByOsid(state) {
    const byOsid = new Map();
    for (const [id, formation] of Object.entries(state.military?.formations ?? {})) {
        if (!formation || formation.status !== 'active') continue;
        if (!['brigade', 'og', 'operational_group'].includes(formation.kind)) continue;
        if (!formation.location_osid) continue;
        const list = byOsid.get(formation.location_osid) ?? [];
        list.push({ id, formation });
        byOsid.set(formation.location_osid, list);
    }
    for (const list of byOsid.values()) {
        list.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    }
    return byOsid;
}

function isFieldBrigadeKind(kind) {
    return kind === undefined || kind === 'brigade' || kind === 'og' || kind === 'operational_group';
}

function buildSectorCoverageFactions(state) {
    const formations = state.military?.formations ?? {};
    const sectors = state.military?.corps_front_sectors ?? {};
    const covered = new Map();

    for (const [sectorId, sector] of Object.entries(sectors).sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
        void sectorId;
        const brigadeIds = [
            ...(sector.assigned_brigade_ids ?? []),
            ...(sector.reserve_brigade_ids ?? []),
            ...(sector.rear_brigade_ids ?? []),
        ].sort((a, b) => String(a).localeCompare(String(b)));
        const hasActiveCoverage = brigadeIds.some((brigadeId) => {
            const brigade = formations[brigadeId];
            return brigade?.status === 'active' && isFieldBrigadeKind(brigade.kind);
        });
        if (!hasActiveCoverage) continue;

        const osids = new Set(sector.territory_osids ?? []);
        for (const subSegment of sector.sub_segments ?? []) {
            for (const osid of subSegment.friendly_osids ?? []) osids.add(osid);
        }

        for (const osid of osids) {
            const factions = covered.get(osid) ?? new Set();
            factions.add(sector.faction);
            covered.set(osid, factions);
        }
    }

    return covered;
}

function hasCanonicalDefense(faction, osid, physicalByOsid, sectorCoverageFactions) {
    const local = physicalByOsid.get(osid) ?? [];
    if (local.some(({ formation }) => formation.faction === faction)) return true;
    return sectorCoverageFactions.get(osid)?.has(faction) ?? false;
}

/**
 * SE7E-h (2026-11-15): true when a relief is already on its way to one of these front
 * OSIDs, the same test as the engine's `hasPendingReliefForTargets`
 * (src/sim/combat/commander/decide.ts): a movement order or an in-flight movement whose
 * destinations include a target OSID. The engine does not issue a second relief while one
 * is in transit, so the validator must not count that sector as a missed reinforcement.
 */
function findPendingReliefForTargets(state, targetOsids) {
    const military = state.military ?? {};
    const hits = [];
    for (const [brigadeId, order] of Object.entries(military.brigade_movement_orders ?? {}).sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
        if ((order?.destination_sids ?? []).some((osid) => targetOsids.has(osid))) hits.push(brigadeId);
    }
    for (const [brigadeId, movement] of Object.entries(military.brigade_movement_state ?? {}).sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
        if ((movement?.destination_sids ?? []).some((osid) => targetOsids.has(osid)) && !hits.includes(brigadeId)) hits.push(brigadeId);
    }
    return hits;
}

/**
 * §129 SECTOR-REKEY-RELIEF-PENDING (orchestrator 2026-11-30): the largest order age, in turns
 * before the save's turn, at which a relief still counts as on its way. Engine Invariant 14.9's
 * latency is T1 intent -> T2 column order -> T3 movement, so an order issued more than 2 turns
 * before the save is a stalled march, and the sector it names is judged as unrelieved.
 */
const RELIEF_PENDING_MAX_AGE_TURNS = 2;

/**
 * RELIEF-IN-TRANSIT (c3, ruling §162): the longest march ETA, in turns, a relief may be credited
 * for. It mirrors the engine's relief reach bound (`TRUTHFUL_SECTOR_REACHABILITY_MAX_HOPS`,
 * src/sim/combat/brigade_assignment.ts; a test pins the two equal): a donor is chosen only within
 * that many friendly hops, and a column moves one hop per turn.
 */
const RELIEF_MARCH_MAX_ETA_TURNS = 30;

/** Temporal-log turns kept for the order-age test: latency + the longest ETA + 1. */
const RELIEF_EVIDENCE_HORIZON_TURNS = RELIEF_PENDING_MAX_AGE_TURNS + RELIEF_MARCH_MAX_ETA_TURNS + 1;

const reliefRowIndexCache = new WeakMap();
function reliefRowIndex(rows) {
    let index = reliefRowIndexCache.get(rows);
    if (!index) {
        index = new Map();
        index.turns = new Set();
        for (const r of rows) {
            index.set(`${r.brigade_id}|${r.turn}`, r);
            index.turns.add(r.turn);
        }
        reliefRowIndexCache.set(rows, index);
    }
    return index;
}

/**
 * The brigade's unbroken run of temporal-log rows headed into `targetOsids`, ending at `turn`:
 * { age, start_osid, gap }, where age is how many turns before `turn` the run began (0 = ordered
 * this turn; at most RELIEF_EVIDENCE_HORIZON_TURNS) and start_osid is where the brigade stood on the
 * run's first turn (null when the row carries no location). Reads `evidence.recent_turn_rows`.
 * Codex #928: `gap` is the turn before the run when the log holds NO row at all for it (a resumed
 * run's log starts at the resume; a truncated log loses turns), so the march may predate the log
 * and its age is unknown; otherwise null. A turn before 1 is the run's start, never a gap.
 * Returns null when the save turn's row does not show the march (no evidence).
 */
function reliefOrderRun(evidence, brigadeId, targetOsids, turn) {
    const rows = evidence?.recent_turn_rows;
    if (!Array.isArray(rows) || turn == null) return null;
    const index = reliefRowIndex(rows);
    const heading = (t) => (index.get(`${brigadeId}|${t}`)?.mv_destinations ?? []).some((osid) => targetOsids.has(osid));
    if (!heading(turn)) return null;
    let age = 0;
    while (age < RELIEF_EVIDENCE_HORIZON_TURNS && heading(turn - age - 1)) age += 1;
    const before = turn - age - 1;
    const gap = age < RELIEF_EVIDENCE_HORIZON_TURNS && before >= 1 && !index.turns.has(before) ? before : null;
    return { age, start_osid: index.get(`${brigadeId}|${turn - age}`)?.location_osid ?? null, gap };
}

const reliefAdjacencyCache = new WeakMap();
function reliefFriendlyContext(state, faction) {
    let entry = reliefAdjacencyCache.get(state);
    if (!entry) {
        entry = { adjacency: loadOperationalAdjacency(state), friendly: new Map() };
        reliefAdjacencyCache.set(state, entry);
    }
    if (!entry.friendly.has(faction)) entry.friendly.set(faction, buildFactionFriendlyOsids(state, faction));
    return { adjacency: entry.adjacency, friendlyOsids: entry.friendly.get(faction) };
}

/**
 * §129: SE7E-h's pending-relief test for the Undefended Front Subsegments and Adjacent Uncontested
 * checks, narrowed three ways: the relieving brigade belongs to `sector`'s own corps, its movement
 * order or transit into `targetOsids` is live in this save, and its order age is bounded.
 * RELIEF-IN-TRANSIT (c3, ruling §162): the bound follows the march's own ETA, because the engine
 * issues no second relief while one is under way (`hasPendingReliefForTargets`). The window is
 * RELIEF_PENDING_MAX_AGE_TURNS (the T1 -> T2 -> T3 latency) + ETA, where ETA is the friendly hop
 * distance from where the brigade stood when the march began to the nearest target (one hop per
 * turn), capped at RELIEF_MARCH_MAX_ETA_TURNS. With no start position or no friendly path the ETA
 * is 0 (the old 2-turn window), never looser. A transit whose remaining turns would land it after
 * window + 1 is stalled. Returns { credited: [{ brigade_id, age }], not_credited: [{ brigade_id,
 * reason }] }, each sorted by brigade id.
 */
function classifySameCorpsReliefForSector(state, sector, targetOsids, evidence) {
    const formations = state.military?.formations ?? {};
    const turn = state.meta?.turn;
    const credited = [];
    const notCredited = [];
    for (const brigadeId of findPendingReliefForTargets(state, targetOsids)) {
        const formation = formations[brigadeId];
        if (formation?.corps_id !== sector.corps_id) continue;
        const run = reliefOrderRun(evidence, brigadeId, targetOsids, turn);
        if (run === null) {
            notCredited.push({ brigade_id: brigadeId, reason: 'order age unknown (no brigade_temporal_log.jsonl rows)' });
            continue;
        }
        let eta = null;
        if (run.start_osid) {
            const { adjacency, friendlyOsids } = reliefFriendlyContext(state, formation.faction);
            eta = friendlyDistanceToAny(run.start_osid, targetOsids, adjacency, friendlyOsids, RELIEF_MARCH_MAX_ETA_TURNS);
        }
        const window = RELIEF_PENDING_MAX_AGE_TURNS + (eta ?? 0);
        const windowText = eta == null ? '' : `window ${window} = latency ${RELIEF_PENDING_MAX_AGE_TURNS} + ETA ${eta}`;
        const transit = state.military?.brigade_movement_state?.[brigadeId];
        const remaining = transit?.status === 'in_transit' && Number.isFinite(transit.turns_remaining)
            ? transit.turns_remaining : null;
        if (run.age > window) {
            notCredited.push({ brigade_id: brigadeId, reason: `stale (ordered ${window + 1}+ turns before t${turn}${windowText ? `; ${windowText}` : ''})` });
        } else if (run.gap != null) {
            // Codex #928: the visible run fits the window, but the log has no rows before it, so the
            // march may be older (a resume): never credit it as freshly issued.
            notCredited.push({ brigade_id: brigadeId, reason: `order age unknown (no brigade_temporal_log.jsonl rows for t${run.gap}; the march may predate a resume)` });
        } else if (remaining != null && run.age + remaining > window + 1) {
            notCredited.push({ brigade_id: brigadeId, reason: `stalled in transit (ordered ${run.age} turns before t${turn}, ${remaining} turn(s) remaining; ${windowText || `window ${window}`})` });
        } else {
            credited.push({ brigade_id: brigadeId, age: run.age });
        }
    }
    return { credited, not_credited: notCredited };
}

const PHANTOM_KINDS = new Set(['hv_phantom', 'jna_phantom']);

/**
 * §113 (orchestrator 2026-11-29): previous-turn evidence for the "vacated this turn" category.
 * Reads the run dir's `brigade_temporal_log.jsonl` rows for turn - 1 (end-of-turn positions)
 * and `destroyed_brigades.json`. Returns undefined when the temporal log is absent, so a bare
 * save without its run dir is judged exactly as before (no exemption).
 * §129 also keeps the rows of the last RELIEF_EVIDENCE_HORIZON_TURNS + 1 turns (`recent_turn_rows`;
 * RELIEF-IN-TRANSIT c3), from which `reliefOrderRun` reads how long a relief march has been under
 * way and where it began.
 */
function loadVacateEvidence(runDir, turn) {
    if (turn == null || !Number.isFinite(turn)) return undefined;
    const logPath = path.join(runDir, 'brigade_temporal_log.jsonl');
    if (!fs.existsSync(logPath)) return undefined;
    const previousTurn = turn - 1;
    const firstRecentTurn = turn - RELIEF_EVIDENCE_HORIZON_TURNS;
    const previousTurnRows = [];
    const recentTurnRows = [];
    let destroyed = [];
    try {
        for (const line of fs.readFileSync(logPath, 'utf8').split('\n')) {
            if (!line.trim()) continue;
            const row = JSON.parse(line);
            if (row.turn === previousTurn) previousTurnRows.push(row);
            if (row.turn >= firstRecentTurn && row.turn <= turn) recentTurnRows.push(row);
        }
        const destroyedPath = path.join(runDir, 'destroyed_brigades.json');
        destroyed = fs.existsSync(destroyedPath) ? JSON.parse(fs.readFileSync(destroyedPath, 'utf8')) : [];
    } catch (error) {
        // A truncated log (crashed run) must not crash the validator: no evidence, no exemption.
        return {
            previous_turn: previousTurn,
            previous_turn_rows: [],
            destroyed_brigades: [],
            recent_turn_rows: [],
            unavailable: `unreadable run evidence (${error.message})`,
        };
    }
    return {
        previous_turn: previousTurn,
        previous_turn_rows: previousTurnRows,
        destroyed_brigades: Array.isArray(destroyed) ? destroyed : [],
        recent_turn_rows: recentTurnRows,
    };
}

/**
 * §113: an empty sector counts as vacated this turn only when every brigade standing on its
 * ground at the end of the previous turn left IN the checked turn by a scheduled removal:
 *   - elite_loan_return: still exists, now off the ground, with a loan episode ending this turn;
 *   - phantom_withdrawal: a phantom (hv/jna) gone from formations and not destroyed.
 * No previous-turn holder (already empty a turn earlier), any other departure, or a destruction
 * this turn on that ground => null (the sector is judged as before). Returns the holders or null.
 */
function classifySameTurnVacate(state, sector, evidence) {
    if (!evidence || !Array.isArray(evidence.previous_turn_rows)) return null;
    const turn = state.meta?.turn;
    if (turn == null || evidence.previous_turn !== turn - 1) return null;
    const ground = new Set([
        ...(sector.territory_osids ?? []),
        ...(sector.sub_segments ?? []).flatMap((s) => s.friendly_osids ?? []),
    ]);
    const formations = state.military?.formations ?? {};
    const destroyedNow = (evidence.destroyed_brigades ?? []).filter((d) => d.turn_destroyed === turn);
    if (destroyedNow.some((d) => (d.faction == null || d.faction === sector.faction) && ground.has(d.location_osid))) return null;
    const destroyedIds = new Set(destroyedNow.map((d) => d.brigade_id));
    // Every same-faction row on the ground is a holder, whatever its status (sector-expert seat):
    // an inactive brigade that marched off must not be skipped. Positional sector ids re-key each
    // turn, so the ground, not the row's sector_id, decides; a t-1 holder assigned here but
    // standing off this ground is not seen (documented limit).
    const holders = evidence.previous_turn_rows
        .filter((r) => r.faction === sector.faction && ground.has(r.location_osid))
        .sort((a, b) => (String(a.brigade_id) < String(b.brigade_id) ? -1 : String(a.brigade_id) > String(b.brigade_id) ? 1 : 0));
    if (holders.length === 0) return null;
    const vacatedBy = [];
    for (const row of holders) {
        const current = formations[row.brigade_id];
        let reason = null;
        if (!current) {
            // Strict (harness seat): the row must carry withdrawal_turn = turn. Default temporal
            // logs carry no phantom rows, so an unlogged phantom holder is invisible and a sector
            // held only by phantoms at t-1 gets no exemption (it fails, the conservative side).
            if (PHANTOM_KINDS.has(row.kind) && !destroyedIds.has(row.brigade_id) && row.withdrawal_turn === turn) {
                reason = 'phantom_withdrawal';
            }
        } else if (!ground.has(current.location_osid)) {
            const episodes = state.military?.elite_brigade_tracker?.[row.brigade_id]?.episodes ?? [];
            if (episodes.some((e) => e.loan_end_turn === turn && e.corps_id === sector.corps_id)) {
                reason = 'elite_loan_return';
            }
        }
        if (!reason) return null;
        vacatedBy.push({ brigade_id: row.brigade_id, reason, from_osid: row.location_osid });
    }
    return vacatedBy;
}

function collectEmptyContestedSectorIssues(state, evidence) {
    const sectors = state.military?.corps_front_sectors ?? {};
    const missedReinforcement = [];
    const unavoidableEmpty = [];
    const reliefInTransit = [];
    const vacatedThisTurn = [];
    for (const [sectorId, sector] of Object.entries(sectors).sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
        const lengthEdges = sector.length_edges ?? sector.edge_ids?.length ?? 0;
        if (lengthEdges <= 0) continue;
        if (sector.unstaffed_front === true) continue;
        const assigned = sector.assigned_brigade_ids?.length ?? 0;
        const reserve = sector.reserve_brigade_ids?.length ?? 0;
        const rear = sector.rear_brigade_ids?.length ?? 0;
        if (assigned + reserve + rear === 0) {
            const frontOsids = getSectorFrontOsids(sector);
            const relievingBrigades = findPendingReliefForTargets(state, frontOsids);
            if (relievingBrigades.length > 0) {
                reliefInTransit.push({ sector: sectorId, length_edges: lengthEdges, relieving_brigade_ids: relievingBrigades });
                continue;
            }
            const donorCandidates = collectLegalSectorDonorCandidates(state, sector, frontOsids);
            const issue = {
                sector: sectorId,
                length_edges: lengthEdges,
                donor_candidates: donorCandidates,
            };
            if (donorCandidates.length > 0) {
                const vacatedBy = classifySameTurnVacate(state, sector, evidence);
                if (vacatedBy) {
                    vacatedThisTurn.push({ ...issue, vacated_by: vacatedBy });
                } else {
                    missedReinforcement.push(issue);
                }
            } else {
                unavoidableEmpty.push(issue);
            }
        }
    }
    // §113 / sector-expert seat: the engine's relief lets one donor serve at most one sector, so
    // two sectors vacated in the same turn cannot both lean on the same lone donor. Claim donors
    // greedily in sector order (candidate order is the validator's own); a vacated sector left
    // with no unclaimed donor is judged as a missed reinforcement.
    const claimedDonors = new Set();
    const vacatedKept = [];
    for (const issue of vacatedThisTurn) {
        const donor = issue.donor_candidates.find((c) => !claimedDonors.has(c.brigade_id));
        if (donor) {
            claimedDonors.add(donor.brigade_id);
            vacatedKept.push({ ...issue, claimed_donor: donor.brigade_id });
        } else {
            const { vacated_by: _vacatedBy, ...plain } = issue;
            missedReinforcement.push(plain);
        }
    }
    missedReinforcement.sort((a, b) => (a.sector < b.sector ? -1 : a.sector > b.sector ? 1 : 0));
    return {
        missed_reinforcement: missedReinforcement,
        unavoidable_empty: unavoidableEmpty,
        relief_in_transit: reliefInTransit,
        vacated_this_turn: vacatedKept,
    };
}

function collectUndefendedFrontSubsegmentIssues(state, evidence) {
    const sectors = state.military?.corps_front_sectors ?? {};
    const missedReinforcement = [];
    const unavoidableGap = [];
    const staleGap = [];
    const freshGap = [];
    const reliefPending = [];
    const finalTurn = state.meta?.turn;
    const flippedThisTurn = new Set(
        (state.political?.control_events ?? [])
            .filter((e) => finalTurn != null && e.turn === finalTurn)
            .map((e) => e.settlement_id),
    );
    for (const [sectorId, sector] of Object.entries(sectors).sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
        if (sector.unstaffed_front === true) continue;
        for (const subSegment of sector.sub_segments ?? []) {
            const lengthEdges = subSegment.length_edges ?? subSegment.edge_ids?.length ?? 0;
            if (subSegment.gap === true && lengthEdges > 2) {
                const issue = {
                    sector: sectorId,
                    sub_segment_id: subSegment.sub_segment_id ?? 'unknown',
                    length_edges: lengthEdges,
                };
                // "Partially covered" means a brigade actually holds part of this sector's front.
                // A sector whose only brigades sit in reserve or rear holds none of it; whether
                // one of them (or a sibling sector's) could legally be promoted is exactly the
                // donor question below, which already excludes disrupted, operation-bound and
                // non-field brigades — the same bar the engine's zero-assigned rescue applies.
                // Counting reserve/rear here flagged a front whose only brigade had just broken
                // (disrupted) as a stale-gap FAILURE the engine is forbidden to repair (SE7).
                const assigned = sector.assigned_brigade_ids?.length ?? 0;
                if (assigned > 0) {
                    staleGap.push(issue);
                    continue;
                }
                const donorCandidates = collectLegalSectorDonorCandidates(
                    state,
                    sector,
                    new Set(subSegment.friendly_osids || []),
                );
                const classifiedIssue = {
                    ...issue,
                    donor_candidates: donorCandidates,
                };
                // Engine Invariant 14.9 (movement authority: an empty, reachable, same-corps front is
                // "resolved through movement authority rather than a direct location rewrite"):
                // sector construction promotes only the sector's OWN reserve/rear; a sibling
                // sector's brigade reaches an empty front through
                // commander relief (T1 intent -> T2 order -> T3 movement), one turn later. A gap
                // on ground whose control changed THIS turn, with only sibling donors, is that
                // relief not yet due — the saved turn cannot show it as missed (SE7: the Sana '95
                // front redrawn at t187-188 is relieved at t189).
                // RELIEF-IN-TRANSIT (c3 follow-up, ruling §162): an own donor that is moving (a
                // movement order, or a movement state that is not `deployed`) is never an engine
                // relief donor (decide.ts `eligible`), so it does not deny the fresh-flip exemption.
                // The donor list is unchanged.
                const isMovingInSave = (brigadeId) => {
                    if (state.military?.brigade_movement_orders?.[brigadeId]) return true;
                    const movement = state.military?.brigade_movement_state?.[brigadeId];
                    return movement != null && movement.status !== 'deployed';
                };
                const ownDonor = donorCandidates.some((c) => c.donor_sector_id === sector.sector_id
                    && !isMovingInSave(c.brigade_id));
                const touchesFreshFlip = [...(subSegment.friendly_osids || []), ...(subSegment.enemy_osids || [])]
                    .some((osid) => flippedThisTurn.has(osid));
                if (donorCandidates.length > 0 && !ownDonor && touchesFreshFlip) {
                    freshGap.push(classifiedIssue);
                } else if (donorCandidates.length > 0) {
                    // §129: SE7E-h's test, as in Empty Contested Sectors (the same front OSIDs),
                    // narrowed to a live, fresh relief by the sector's own corps.
                    const relief = classifySameCorpsReliefForSector(state, sector, getSectorFrontOsids(sector), evidence);
                    if (relief.credited.length > 0) {
                        reliefPending.push({
                            ...issue,
                            relieving_brigade_ids: relief.credited.map((r) => r.brigade_id),
                            order_ages: relief.credited.map((r) => r.age),
                        });
                    } else {
                        missedReinforcement.push(relief.not_credited.length > 0
                            ? { ...classifiedIssue, relief_not_credited: relief.not_credited }
                            : classifiedIssue);
                    }
                } else {
                    unavoidableGap.push(classifiedIssue);
                }
            }
        }
    }
    return {
        missed_reinforcement: missedReinforcement,
        unavoidable_gap: unavoidableGap,
        stale_gap: staleGap,
        fresh_gap: freshGap,
        relief_pending: reliefPending,
    };
}

function collectAdjacentUncontestedTerritoryIssues(state, evidence) {
    const controllers = state.political?.political_controllers ?? {};
    const byOsid = activeFieldBrigadesByOsid(state);
    const sectorCoverageFactions = buildSectorCoverageFactions(state);
    const sectors = Object.values(state.military?.corps_front_sectors ?? {});
    const grazActive = state.political?.graz_east_herzegovina_active_turn != null;
    const missedDefender = [];
    const unavoidableExposure = [];
    const unownedFront = [];
    const reliefPending = [];
    const seen = new Set();
    const strictCompare = (a, b) => String(a).localeCompare(String(b));

    const candidateSectorsFor = (osid, faction) => sectors
        .filter((sector) =>
            sector.faction === faction
            && (getSectorFrontOsids(sector).has(osid) || (sector.territory_osids || []).includes(osid)))
        .sort((a, b) => strictCompare(a.sector_id, b.sector_id));

    const inspectSide = (friendlyOsid, enemyOsid, friendlyFaction, enemyFaction) => {
        if (!friendlyFaction || !enemyFaction || friendlyFaction === enemyFaction) return;
        if (hasCanonicalDefense(friendlyFaction, friendlyOsid, byOsid, sectorCoverageFactions)) return;
        const enemyBrigades = (byOsid.get(enemyOsid) ?? [])
            .filter(({ formation }) => formation.faction === enemyFaction);
        if (enemyBrigades.length === 0) return;
        const key = `${friendlyOsid}__${enemyOsid}`;
        if (seen.has(key)) return;
        seen.add(key);
        const issue = {
            osid: friendlyOsid,
            faction: friendlyFaction,
            enemy_osid: enemyOsid,
            enemy_faction: enemyFaction,
            enemy_brigades: enemyBrigades.map(({ id }) => id),
        };

        const candidateSectors = candidateSectorsFor(friendlyOsid, friendlyFaction);
        if (candidateSectors.length === 0) {
            unownedFront.push(issue);
            return;
        }

        const donorCandidates = candidateSectors.flatMap((sector) =>
            collectLegalSectorDonorCandidates(state, sector, new Set([friendlyOsid])));
        if (donorCandidates.length > 0) {
            // §129: a live, fresh relief by an owning sector's own corps into that sector's front.
            const reliefs = candidateSectors.map((sector) =>
                classifySameCorpsReliefForSector(state, sector, getSectorFrontOsids(sector), evidence));
            const credited = reliefs.flatMap((r) => r.credited);
            if (credited.length > 0) {
                const byBrigade = new Map(credited.map((r) => [r.brigade_id, r.age]));
                const ids = [...byBrigade.keys()].sort(strictCompare);
                reliefPending.push({
                    ...issue,
                    relieving_brigade_ids: ids,
                    order_ages: ids.map((id) => byBrigade.get(id)),
                });
                return;
            }
            missedDefender.push({
                ...issue,
                donor_candidates: donorCandidates.sort((a, b) =>
                    a.distance - b.distance
                    || strictCompare(a.donor_sector_id, b.donor_sector_id)
                    || strictCompare(a.brigade_id, b.brigade_id)),
            });
            return;
        }

        const serializedCoverageExists = candidateSectors.some((sector) =>
            (sector.assigned_brigade_ids || []).length + (sector.reserve_brigade_ids || []).length > 0);
        if (serializedCoverageExists) {
            missedDefender.push({
                ...issue,
                donor_candidates: [],
            });
            return;
        }

        unavoidableExposure.push({
            ...issue,
            donor_candidates: [],
        });
    };

        for (const edge of state.military?.war_front_edges_osid ?? []) {
        const a = edge.a;
        const b = edge.b;
        if (!a || !b) continue;
        const sideA = edge.side_a ?? controllers[a] ?? null;
        const sideB = edge.side_b ?? controllers[b] ?? null;
        if (grazActive) {
            const pair = [sideA, sideB].filter(Boolean).sort((x, y) => String(x).localeCompare(String(y)));
            if (pair[0] === 'HRHB' && pair[1] === 'RS') continue;
        }
        inspectSide(a, b, sideA, sideB);
        inspectSide(b, a, sideB, sideA);
    }

    const byLocation = (a, b) => strictCompare(a.osid, b.osid) || strictCompare(a.enemy_osid, b.enemy_osid);
    return {
        missed_defender: missedDefender.sort(byLocation),
        unavoidable_exposure: unavoidableExposure.sort(byLocation),
        unowned_front: unownedFront.sort(byLocation),
        relief_pending: reliefPending.sort(byLocation),
    };
}

/** C3 (RB8): ids of active kind-'brigade' formations with no corps_id, sorted. */
function collectCorpslessBrigadeIssues(state) {
    return Object.values(state.military?.formations ?? {})
        .filter((f) => f && f.kind === 'brigade' && f.status === 'active' && !f.corps_id)
        .map((f) => f.id)
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function validateState(state, runLabel, evidence) {
    const lines = [];
    const log = (line = '') => lines.push(line);
    let failures = 0;

    const fail = (msg) => {
        log(`  FAIL: ${msg}`);
        failures++;
    };

    const ok = (msg) => {
        log(`  OK: ${msg}`);
    };

    const formations = state.military?.formations ?? {};
    const fmns = Object.values(formations);
    const sectors = state.military?.corps_front_sectors ?? {};
    const sectorIntel = state.military?.sector_intel ?? {};
    const currentTurn = state.meta?.turn ?? 0;

    log('=== AWWV Run Consistency Validation ===');
    log(`Run: ${runLabel}`);
    log(`Turn: ${currentTurn}`);
    log('');

    // ── 1. Casualty Accounting (informational) ──────────────────────────
    log('--- Casualty Accounting ---');

    const factionStats = {};
    for (const f of fmns) {
        if (f.kind === 'paramilitary' || f.kind === 'militia') continue;
        const faction = f.faction;
        if (!faction) continue;
        if (!factionStats[faction]) factionStats[faction] = { taken: 0, inflicted: 0 };
        const hist = f.brigade_history;
        if (!hist) continue;
        factionStats[faction].taken += hist.total_casualties_taken || 0;
        factionStats[faction].inflicted += hist.total_casualties_inflicted || 0;
    }

    let totalTaken = 0;
    let totalInflicted = 0;
    for (const [faction, stats] of Object.entries(factionStats).sort()) {
        log(`  ${faction.padEnd(6)} taken=${stats.taken}  inflicted=${stats.inflicted}`);
        totalTaken += stats.taken;
        totalInflicted += stats.inflicted;
    }
    const gap = totalTaken - totalInflicted;
    log(`  Total taken: ${totalTaken}  Total inflicted: ${totalInflicted}  Gap: ${gap}`);
    log('  NOTE: Gap includes friction/siege attrition (no opposing brigade)');
    log('');

    // ── 2. Peak Personnel ───────────────────────────────────────────────
    log('--- Peak Personnel ---');
    const peakViolations = [];
    for (const f of fmns) {
        if (f.status !== 'active') continue;
        if (f.kind !== 'brigade') continue;
        const hist = f.brigade_history;
        if (!hist || hist.peak_personnel == null) continue;
        if ((f.personnel || 0) > hist.peak_personnel) {
            peakViolations.push({
                id: f.id,
                personnel: f.personnel,
                peak: hist.peak_personnel,
            });
        }
    }

    if (peakViolations.length === 0) {
        ok('0 violations');
    } else {
        for (const v of peakViolations) {
            fail(`${v.id}: personnel ${v.personnel} > peak ${v.peak}`);
        }
    }
    log('');

    // ── 3. Brigade Assignment Completeness ──────────────────────────────
    log('--- Brigade Assignment ---');
    const assignmentEvidence = inspectAssignmentCompletenessEvidence(state);
    const unresolved = assignmentEvidence.issues;

    if (!assignmentEvidence.evidence_available) {
        log('  ? NOT ESTABLISHED: military.unresolved_sector_brigades is absent from this artifact');
    } else if (unresolved.length === 0) {
        ok('0 unresolved');
    } else {
        for (const u of unresolved) {
            fail(`${u.id} (${u.corps}, ${u.faction}) is canonically unresolved in military.unresolved_sector_brigades`);
        }
    }
    log('');

    // ── 4. Ghost Paramilitaries ─────────────────────────────────────────
    log('--- Ghost Paramilitaries ---');
    const ghosts = [];
    for (const f of fmns) {
        if (f.kind !== 'paramilitary' && f.kind !== 'militia') continue;
        if (f.status === 'active') continue;
        if ((f.personnel || 0) > 0) {
            ghosts.push({ id: f.id, status: f.status, personnel: f.personnel });
        }
    }

    if (ghosts.length === 0) {
        ok('0 ghosts');
    } else {
        for (const g of ghosts) {
            fail(`${g.id}: status=${g.status}, personnel=${g.personnel}`);
        }
    }
    log('');

    // ── 5. Intel System ─────────────────────────────────────────────────
    log('--- Intel System ---');
    let totalIntelRecords = 0;
    let offensiveSignsCount = 0;

    for (const records of Object.values(sectorIntel)) {
        if (!Array.isArray(records)) continue;
        for (const rec of records) {
            totalIntelRecords++;
            if (rec.offensive_signs === true) offensiveSignsCount++;
        }
    }

    log(`  Offensive signs: ${offensiveSignsCount}/${totalIntelRecords} records`);
    // Under the October 1995 general ceasefire no party prepares an offensive, so zero offensive
    // signs is the correct reading, not intel blindness (council fix 3; same predicate as
    // src/sim/combat/oct1995_ceasefire.ts isOct1995CeasefireInForce: flag set and the turn later
    // than the turn the Holbrooke demand fired).
    const ceasefireFiredTurn = state.military?.event_last_fired_turn?.holbrooke_ceasefire_demand_oct95;
    const oct1995CeasefireInForce = state.military?.event_flags?.ceasefire_oct1995_in_force === true
        && (typeof ceasefireFiredTurn !== 'number' || currentTurn > ceasefireFiredTurn);
    if (currentTurn > 20 && totalIntelRecords > 0 && offensiveSignsCount === 0 && oct1995CeasefireInForce) {
        ok(`Intel system functional (turn ${currentTurn}); no offensive signs expected while the October 1995 ceasefire holds`);
    } else if (currentTurn > 20 && totalIntelRecords > 0 && offensiveSignsCount === 0) {
        fail('After turn 20, 0 intel records show offensive_signs — intel system may be broken');
    } else if (currentTurn > 20 && totalIntelRecords === 0) {
        fail('After turn 20, 0 intel records exist — intel system may be broken');
    } else {
        ok(`Intel system functional (turn ${currentTurn})`);
    }
    log('');

    // ── 6. Assignment Sync ──────────────────────────────────────────────
    log('--- Assignment Sync ---');
    const missingAssignment = [];

    for (const [sectorId, sec] of Object.entries(sectors)) {
        for (const bid of (sec.assigned_brigade_ids || [])) {
            const f = formations[bid];
            if (!f) continue;
            if (!f.assignment) {
                missingAssignment.push({ id: bid, sector: sectorId });
            }
        }
    }

    if (missingAssignment.length === 0) {
        ok('0 missing');
    } else {
        for (const m of missingAssignment) {
            fail(`${m.id} in ${m.sector} has no formation.assignment`);
        }
    }
    log('');

    // ── 7. Reserve Cap ───────────────────────────────────────────────────
    log('--- Sector Role Buckets ---');
    const roleBucketIssues = collectSectorRoleBucketSyncIssues(state);
    if (roleBucketIssues.length === 0) {
        ok('sector bucket roles match formation assignment and physical position');
    } else {
        for (const issue of roleBucketIssues) {
            fail(`${issue.id} in ${issue.sector}.${issue.bucket} expected ${issue.expected_role}, formation role=${issue.assignment_role ?? 'null'}, physical role=${issue.physical_role ?? 'null'} at ${issue.location ?? 'null'}`);
        }
    }
    log('');

    log('--- Reserve Cap ---');
    const reserveOverflows = [];
    for (const [sectorId, sec] of Object.entries(sectors)) {
        const reserves = sec.reserve_brigade_ids || [];
        if (reserves.length > 1) {
            reserveOverflows.push({ sector: sectorId, count: reserves.length, ids: reserves });
        }
    }

    if (reserveOverflows.length === 0) {
        ok('0 sectors with >1 reserve');
    } else {
        for (const r of reserveOverflows) {
            fail(`${r.sector}: ${r.count} reserves (${r.ids.join(', ')}) — exceeds 1-reserve-per-sector cap`);
        }
    }
    log('');

    // â”€â”€ 8. Physical Sector Ownership â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    log('--- Physical Sector Ownership ---');
    const falseOwners = collectPhysicalSectorOwnershipIssues(state);

    if (falseOwners.length === 0) {
        ok('0 false owners');
    } else {
        for (const issue of falseOwners) {
            fail(`${issue.id} in ${issue.sector} (${issue.role}) is not physically owned by that sector at ${issue.location ?? 'null'} â€” sector packets may only keep front, territory, or sector-local reserve claims`);
        }
    }
    log('');

    // --- 9. War-Front Faction-Side Coverage ---
    log('--- War-Front Faction-Side Coverage ---');
    const warFrontCoverage = collectWarFrontSectorCoverageIssues(state);

    if (warFrontCoverage.missing.length === 0 && warFrontCoverage.extra.length === 0) {
        ok('sector faction-side coverage exactly matches military.war_front_edges_osid');
    } else {
        for (const sideKey of warFrontCoverage.missing) {
            fail(`war-front faction-side missing from sector layer: ${sideKey}`);
        }
        for (const sideKey of warFrontCoverage.extra) {
            fail(`sector layer claims non-war faction-side: ${sideKey}`);
        }
    }
    log('');

    // --- 10. Sector Geometry ---
    log('--- Sector Geometry ---');
    const geometryIssues = collectSectorGeometryIssues(state);

    if (geometryIssues.length === 0) {
        ok('0 disconnected sectors');
    } else {
        for (const issue of geometryIssues) {
            fail(`${issue.sector} spans ${issue.pieces} disconnected frontline/territory pieces (${issue.osids.join(', ')})`);
        }
    }
    log('');

    // --- 11. Empty Contested Sectors ---
    log('--- Empty Contested Sectors ---');
    const emptyContested = collectEmptyContestedSectorIssues(state, evidence);

    if (emptyContested.missed_reinforcement.length === 0) {
        ok('0 empty contested sectors with missed legal donors');
    } else {
        for (const issue of emptyContested.missed_reinforcement) {
            const donors = issue.donor_candidates
                .map((candidate) =>
                    `${candidate.brigade_id} from ${candidate.donor_sector_id} (${candidate.donor_role}, ${candidate.distance} hop(s))`)
                .join('; ');
            fail(`${issue.sector} is empty with legal donor(s) available across ${issue.length_edges} front edge(s): ${donors}`);
        }
        // §113 never silent: say why the same-turn vacate check could not run.
        const prevTurn = state.meta?.turn != null ? state.meta.turn - 1 : '?';
        if (!evidence) {
            log(`  ~ vacate evidence unavailable (no brigade_temporal_log.jsonl beside the save); §113 not applied`);
        } else if (evidence.unavailable) {
            log(`  ~ vacate evidence unavailable (${evidence.unavailable}); §113 not applied`);
        } else if ((evidence.previous_turn_rows ?? []).length === 0) {
            log(`  ~ vacate evidence unavailable (no t${prevTurn} rows in brigade_temporal_log.jsonl); §113 not applied`);
        }
    }
    if (emptyContested.unavoidable_empty.length === 0) {
        ok('0 unavoidable empty contested sectors');
    } else {
        for (const issue of emptyContested.unavoidable_empty) {
            log(`  ~ ${issue.sector} remains empty with no legal same-corps donor under current rules (${issue.length_edges} front edge(s))`);
        }
    }
    for (const issue of emptyContested.relief_in_transit) {
        log(`  ~ ${issue.sector} is empty but relief is in transit to its front (${issue.relieving_brigade_ids.join(', ')}); the engine issues no second relief (SE7E-h)`);
    }
    for (const issue of emptyContested.vacated_this_turn) {
        const holders = issue.vacated_by
            .map((v) => `${v.brigade_id} (${v.reason} from ${v.from_osid})`)
            .join('; ');
        const donors = issue.donor_candidates.map((c) => c.brigade_id).join(', ');
        log(`  ~ ${issue.sector} vacated this turn by scheduled removal: ${holders}; legal donor candidates: ${donors} (claimed: ${issue.claimed_donor}) (§113)`);
    }
    log('');

    // --- 11. Sector Floor Shortfalls ---
    log('--- Sector Floor Shortfalls ---');
    const floorShortfalls = collectSectorFloorShortfallIssues(state);

    if (floorShortfalls.missed_reinforcement.length === 0) {
        ok('0 below-floor sectors with missed legal donors');
    } else {
        for (const issue of floorShortfalls.missed_reinforcement) {
            const donors = issue.donor_candidates
                .map((candidate) =>
                    `${candidate.brigade_id} from ${candidate.donor_sector_id} (${candidate.donor_role}, ${candidate.distance} hop(s))`)
                .join('; ');
            fail(`${issue.sector} is below floor ${issue.assigned}/${issue.needed} with legal donor(s) available: ${donors}`);
        }
    }
    if (floorShortfalls.unavoidable_shortfall.length === 0) {
        ok('0 unavoidable floor shortfalls');
    } else {
        for (const issue of floorShortfalls.unavoidable_shortfall) {
            log(`  ~ ${issue.sector} remains below floor ${issue.assigned}/${issue.needed} with no legal same-corps donor under current rules`);
        }
    }
    log('');

    // --- 12. Undefended Front Subsegments ---
    log('--- Undefended Front Subsegments ---');
    const undefendedSubsegments = collectUndefendedFrontSubsegmentIssues(state, evidence);

    if (undefendedSubsegments.missed_reinforcement.length === 0) {
        ok('0 wide gap=true subsegments with missed legal donors');
    } else {
        for (const issue of undefendedSubsegments.missed_reinforcement) {
            const donors = issue.donor_candidates
                .map((candidate) =>
                    `${candidate.brigade_id} from ${candidate.donor_sector_id} (${candidate.donor_role}, ${candidate.distance} hop(s))`)
                .join('; ');
            fail(`${issue.sub_segment_id} in ${issue.sector} remains gap=true across ${issue.length_edges} edge(s) with legal donor(s) available: ${donors}`);
            for (const r of issue.relief_not_credited ?? []) {
                log(`        relief by ${r.brigade_id} not credited: ${r.reason} (§129)`);
            }
        }
    }
    if (undefendedSubsegments.stale_gap.length === 0) {
        ok('0 wide gap=true subsegments inside partially covered sectors');
    } else {
        for (const issue of undefendedSubsegments.stale_gap) {
            fail(`${issue.sub_segment_id} in ${issue.sector} remains gap=true across ${issue.length_edges} edge(s) inside a partially covered sector`);
        }
    }
    if (undefendedSubsegments.unavoidable_gap.length === 0) {
        ok('0 unavoidable wide gap=true subsegments');
    } else {
        for (const issue of undefendedSubsegments.unavoidable_gap) {
            log(`  ~ ${issue.sub_segment_id} in ${issue.sector} remains gap=true with no legal same-corps donor under current rules (${issue.length_edges} edge(s))`);
        }
    }
    for (const issue of undefendedSubsegments.fresh_gap) {
        log(`  ~ ${issue.sub_segment_id} in ${issue.sector} opened this turn (${issue.length_edges} edge(s)); sibling relief is due next turn (Engine Invariant 14.9)`);
    }
    for (const issue of undefendedSubsegments.relief_pending) {
        log(`  ~ ${issue.sub_segment_id} in ${issue.sector} remains gap=true (${issue.length_edges} edge(s)) but relief pending by its own corps: ${issue.relieving_brigade_ids.map((id, i) => `${id} (ordered ${issue.order_ages[i]} turn(s) ago)`).join('; ')} (§129)`);
    }
    log('');

    // --- 13. Adjacent Uncontested Territory ---
    log('--- Adjacent Uncontested Territory ---');
    const adjacentUncontested = collectAdjacentUncontestedTerritoryIssues(state, evidence);

    if (
        adjacentUncontested.missed_defender.length === 0
        && adjacentUncontested.unowned_front.length === 0
    ) {
        ok('0 actionable undefended OSIDs adjacent to enemy brigades');
    } else {
        for (const issue of adjacentUncontested.unowned_front) {
            fail(`${issue.osid} (${issue.faction}) has no sector owner while ${issue.enemy_osid} (${issue.enemy_faction}) contains ${issue.enemy_brigades.join(', ')}`);
        }
        for (const issue of adjacentUncontested.missed_defender) {
            if ((issue.donor_candidates || []).length === 0) {
                fail(`${issue.osid} (${issue.faction}) has serialized coverage that is not canonical while ${issue.enemy_osid} (${issue.enemy_faction}) contains ${issue.enemy_brigades.join(', ')}`);
                continue;
            }
            const donors = issue.donor_candidates
                .map((candidate) =>
                    `${candidate.brigade_id} from ${candidate.donor_sector_id} (${candidate.donor_role}, ${candidate.distance} hop(s))`)
                .join('; ');
            fail(`${issue.osid} (${issue.faction}) has no local defender while ${issue.enemy_osid} (${issue.enemy_faction}) contains ${issue.enemy_brigades.join(', ')}`);
            log(`        legal donor(s): ${donors}`);
        }
    }
    if (adjacentUncontested.unavoidable_exposure.length === 0) {
        ok('0 unavoidable adjacent exposures');
    } else {
        for (const issue of adjacentUncontested.unavoidable_exposure) {
            log(`  ~ ${issue.osid} (${issue.faction}) is exposed to ${issue.enemy_osid} (${issue.enemy_faction}) with no legal same-corps donor under current rules`);
        }
    }
    for (const issue of adjacentUncontested.relief_pending) {
        log(`  ~ ${issue.osid} (${issue.faction}) is unheld facing ${issue.enemy_osid} (${issue.enemy_faction}) but relief pending by its own corps: ${issue.relieving_brigade_ids.map((id, i) => `${id} (ordered ${issue.order_ages[i]} turn(s) ago)`).join('; ')} (§129)`);
    }
    log('');

    // ── C3 (RB8) tripwire: an active brigade without a corps can never attack ──
    log('--- Corps-less Brigades (C3) ---');
    const corpsless = collectCorpslessBrigadeIssues(state);
    if (corpsless.length === 0) {
        ok('0 active brigades without a corps');
    } else {
        for (const id of corpsless) fail(`${id} is an active brigade with no corps_id (it can never attack through a CorpsOperation)`);
    }
    log('');

    const result = failures === 0 ? 'PASS' : 'FAIL';
    log(`=== RESULT: ${result} ===`);
    if (failures > 0) {
        log(`${failures} failure(s) detected`);
    }

    return {
        failures,
        lines,
    };
}

function main() {
    let resolved;
    try {
        resolved = resolveRunInput(process.argv[2]);
    } catch (error) {
        console.error(error.message);
        process.exit(1);
    }

    const state = JSON.parse(fs.readFileSync(resolved.finalPath, 'utf8'));
    const evidence = loadVacateEvidence(path.dirname(resolved.finalPath), state.meta?.turn);
    const result = validateState(state, resolved.runLabel, evidence);
    for (const line of result.lines) {
        console.log(line);
    }
    if (result.failures > 0) {
        process.exit(1);
    }
}

if (require.main === module) {
    main();
}

module.exports = {
    collectAssignmentCompletenessIssues,
    inspectAssignmentCompletenessEvidence,
    collectAdjacentUncontestedTerritoryIssues,
    collectCorpslessBrigadeIssues,
    collectEmptyContestedSectorIssues,
    loadVacateEvidence,
    RELIEF_MARCH_MAX_ETA_TURNS,
    collectSectorFloorShortfallIssues,
    collectSectorGeometryIssues,
    collectSectorRoleBucketSyncIssues,
    collectWarFrontSectorCoverageIssues,
    collectUndefendedFrontSubsegmentIssues,
    collectPhysicalSectorOwnershipIssues,
    VALIDATOR_ENCLAVE_DEFINITIONS,
    validatorEnclaveMovementDestinationAllowed,
    resolveRunInput,
    validateState,
};
