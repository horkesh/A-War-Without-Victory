/**
 * Sector-facing intelligence system.
 *
 * deriveSectorIntel: runs each turn after partition-corps-front-sectors,
 *   before generate-bot-corps-orders. Builds per-friendly-sector intel records
 *   for each facing enemy sector.
 *
 * updateSectorIntelFromCombat: called after each attack engagement to set
 *   confidence to 1.0 (recon by force).
 *
 * Deterministic: sorted iteration via strictCompare, no Math.random().
 */

import type {
    CorpsFrontSector,
    CorpsOperation,
    FactionId,
    FormationId,
    GameState,
    SectorIntelRecord,
    SectorIntelSource,
    SectorStrengthCategory,
    SectorPostureObserved,
} from '../../state/game_state.js';
import {
    FACTION_RECON_PROFILES,
    FACTION_INITIAL_INTEL_CONFIDENCE,
    CONFIDENCE_ROUGH_STRENGTH,
    CONFIDENCE_FRONT_BRIGADES,
    CONFIDENCE_FULL_STRENGTH,
    CONFIDENCE_DEEP_INTEL,
    SECTOR_INTEL_SOURCE_CONFIDENCE_BONUS,
} from './sector_intel_constants.js';
import { strictCompare } from '../../state/validateGameState.js';
import { beginOpsecBuildupTrace, createOpsecSectorPredicate, traceOpsecBuildupPair } from './opsec_from_ops.js';

// ===============================================================
// Main Derivation
// ===============================================================

/**
 * Derive sector-facing intelligence for the current turn.
 * Reads corps_front_sectors (already computed this turn).
 * Writes to state.sector_intel.
 */
export function deriveSectorIntel(state: GameState, turn: number): void {
    // OPSEC-STALE-POSITIONAL-IDS (opsec_from_ops.ts, default ON since §684): trace is measurement only, stdout.
    const opsecTrace = beginOpsecBuildupTrace(state, turn);
    const sectors = state.military.corps_front_sectors;
    if (!sectors || Object.keys(sectors).length === 0) {
        state.military.sector_intel = {};
        return;
    }

    const edgeToSectors = buildEdgeToSectorsMap(sectors);
    // OFF: reads `opsec_sectors` per pair exactly as before. ON: operation marks + player marks.
    const isOpsecSector = createOpsecSectorPredicate(state);
    const prevIntel = state.military.sector_intel ?? {};
    const nextIntel: Record<string, SectorIntelRecord[]> = {};
    const sectorIds = Object.keys(sectors).sort(strictCompare);

    for (const sectorId of sectorIds) {
        const sector = sectors[sectorId];
        if (!sector.faction) continue;
        const profile = FACTION_RECON_PROFILES[sector.faction as NonNullable<FactionId>];
        if (!profile) continue;

        const enemySectorEdgeCounts = findEnemySectorEdgeCounts(sector, edgeToSectors, sectors);

        // ── STABLE-IDENTITY CARRY-FORWARD (2026-08-26) ────────────────────────────────────────
        // `prevIntel[sectorId]` and `rec.enemy_sector_id` are BOTH positional indices re-minted
        // this turn, so the old lookup failed on both sides whenever the front re-partitioned and
        // silently reinstated FACTION_INITIAL_INTEL_CONFIDENCE. Measured consequence: median
        // `turns_in_contact` of 1-2 after 188 weeks of continuous contact, against a threshold
        // needing ~18 — intel was unreachable by construction.
        //
        // We now match on CONTENT. Positional lookup is retained as a fallback so saves written
        // before this change (no stable keys on their records) behave exactly as before.
        const ownStable = stableSectorKey(sector);
        const prevRecords = collectPreviousRecords(prevIntel, sectorId, ownStable);
        const prevByEnemySector = new Map<string, SectorIntelRecord>();
        for (const rec of prevRecords) {
            // Prefer the stable enemy key; fall back to the positional one for legacy records.
            prevByEnemySector.set(rec.enemy_stable_key ?? rec.enemy_sector_id, rec);
        }

        const newRecords: SectorIntelRecord[] = [];
        const enemySectorIds = [...enemySectorEdgeCounts.keys()].sort(strictCompare);
        const initialFloor = FACTION_INITIAL_INTEL_CONFIDENCE[sector.faction as NonNullable<FactionId>] ?? 0;

        for (const enemySectorId of enemySectorIds) {
            const edgeCount = enemySectorEdgeCounts.get(enemySectorId) ?? 0;
            const enemySector = sectors[enemySectorId];
            if (!enemySector) continue;
            const enemyStable = stableSectorKey(enemySector);
            const prev = prevByEnemySector.get(enemyStable) ?? prevByEnemySector.get(enemySectorId);
            const record = buildCurrentContactRecord(
                state, sector, enemySectorId, enemySector, edgeCount, turn, profile, initialFloor, isOpsecSector, prev,
            );
            newRecords.push(record);
            if (opsecTrace) {
                traceOpsecBuildupPair(
                    opsecTrace,
                    `${sectorId}->${enemySectorId}`,
                    enemySectorId,
                    prev?.confidence ?? initialFloor,
                    record.confidence,
                );
            }
        }

        // NO OUT-OF-CONTACT CARRY (ghost loop RETIRED 2026-11-24, game-designer + historian
        // sitting, F/laneb_ghost_p6_ruling.md). Only pairs in contact this turn keep a record.
        // When two sectors lose contact their record is dropped, and a later re-contact restarts
        // at the faction floor (FACTION_INITIAL_INTEL_CONFIDENCE). The retired loop looked ghosts
        // up by stable key in maps keyed by positional sector id, so it never kept a record (main
        // 211a4b517: 89 / 97 would-be ghosts per 188w run, 0 kept); deleting it is hash-neutral.
        // A carried ghost would have beaten the floor on only 11-14 re-contacts a run and rests on
        // unsourced decay constants. If P3 needs a stronger 1st Corps picture of the Sarajevo
        // ring at re-contact, the remedy is a floor change in data, not a decay loop.

        newRecords.sort((a, b) => strictCompare(a.enemy_sector_id, b.enemy_sector_id));
        nextIntel[sectorId] = newRecords;
    }

    state.military.sector_intel = nextIntel;
}

/**
 * Return the intel record for one current, facing sector pair. When absent, create the
 * pre-derivation record at the existing faction initial floor. The normal later
 * deriveSectorIntel call owns this turn's passive buildup, decay, concentration check,
 * and first contact increment; doing any of those here would double-tick the pair.
 */
export function ensureCurrentSectorIntelRecord(
    state: GameState,
    friendlySectorId: string,
    enemySectorId: string,
    turn: number,
): SectorIntelRecord | null {
    const sectors = state.military.corps_front_sectors;
    if (!sectors) return null;
    const friendlySector = sectors[friendlySectorId];
    const enemySector = sectors[enemySectorId];
    if (!friendlySector?.faction || !enemySector?.faction) return null;
    if (friendlySector.faction === enemySector.faction) return null;

    const profile = FACTION_RECON_PROFILES[friendlySector.faction as NonNullable<FactionId>];
    if (!profile) return null;
    const enemyEdges = new Set(enemySector.edge_ids);
    const edgeCount = friendlySector.edge_ids.reduce(
        (count, edgeId) => count + (enemyEdges.has(edgeId) ? 1 : 0),
        0,
    );
    if (edgeCount === 0) return null;

    const intel = state.military.sector_intel ?? (state.military.sector_intel = {});
    const existing = lookupSectorPairRecord(intel, friendlySectorId, friendlySector, enemySectorId, enemySector);
    if (existing) return existing;

    const positional = intel[friendlySectorId] ?? [];
    const initialFloor = FACTION_INITIAL_INTEL_CONFIDENCE[friendlySector.faction as NonNullable<FactionId>] ?? 0;
    const created = buildRecord(
        friendlySector,
        enemySectorId,
        enemySector,
        edgeCount,
        initialFloor,
        0,
        turn,
        state,
        profile.recon_range,
    );
    positional.push(created);
    positional.sort((a, b) => strictCompare(a.enemy_sector_id, b.enemy_sector_id));
    intel[friendlySectorId] = positional;
    return created;
}

/**
 * Number of front edge ids two task groups share. A pair "faces" (is in contact) when this is
 * at least 1: the same test `ensureCurrentSectorIntelRecord` and `deriveSectorIntel` use before a
 * record may exist. Pure; order-free.
 */
export function countSharedFrontEdges(a: CorpsFrontSector, b: CorpsFrontSector): number {
    const bEdges = new Set(b.edge_ids);
    return a.edge_ids.reduce((count, edgeId) => count + (bEdges.has(edgeId) ? 1 : 0), 0);
}

/**
 * READ-ONLY twin of `ensureCurrentSectorIntelRecord` (OP-SECTOR-INTEL-MISMATCH, §676): the record
 * for one current, facing sector pair, or null. Same preconditions and the same lookup (stable
 * keys on both sides first, then the legacy positional record), so a reader addresses exactly the
 * record a probe credit would write. It NEVER creates a record and never initialises
 * `sector_intel`.
 */
export function findCurrentSectorIntelRecord(
    state: GameState,
    friendlySectorId: string,
    enemySectorId: string,
): SectorIntelRecord | null {
    const sectors = state.military.corps_front_sectors;
    if (!sectors) return null;
    const friendlySector = sectors[friendlySectorId];
    const enemySector = sectors[enemySectorId];
    if (!friendlySector?.faction || !enemySector?.faction) return null;
    if (friendlySector.faction === enemySector.faction) return null;
    if (!FACTION_RECON_PROFILES[friendlySector.faction as NonNullable<FactionId>]) return null;
    if (countSharedFrontEdges(friendlySector, enemySector) === 0) return null;
    const intel = state.military.sector_intel;
    if (!intel) return null;
    return lookupSectorPairRecord(intel, friendlySectorId, friendlySector, enemySectorId, enemySector);
}

/** Shared pure lookup of `ensureCurrentSectorIntelRecord` and `findCurrentSectorIntelRecord`. */
function lookupSectorPairRecord(
    intel: Record<string, SectorIntelRecord[]>,
    friendlySectorId: string,
    friendlySector: CorpsFrontSector,
    enemySectorId: string,
    enemySector: CorpsFrontSector,
): SectorIntelRecord | null {
    const ownStable = stableSectorKey(friendlySector);
    const enemyStable = stableSectorKey(enemySector);
    for (const key of Object.keys(intel).sort(strictCompare)) {
        for (const rec of intel[key] ?? []) {
            if (rec.own_stable_key === ownStable && rec.enemy_stable_key === enemyStable) return rec;
        }
    }

    // Save compatibility: a legacy positional record may omit either stable key.
    // A present, conflicting key is authoritative and must never match positionally.
    const positional = intel[friendlySectorId] ?? [];
    const legacy = positional.find(rec => rec.enemy_sector_id === enemySectorId
        && (rec.own_stable_key === undefined || rec.own_stable_key === ownStable)
        && (rec.enemy_stable_key === undefined || rec.enemy_stable_key === enemyStable));
    return legacy ?? null;
}

// ===============================================================
// Recon-by-Force Update
// ===============================================================

/**
 * Called after a combat engagement to set confidence = 1.0 for the
 * sector pair involved (recon by force).
 */
export function updateSectorIntelFromCombat(
    state: GameState,
    attackerOsid: string,
    defenderOsid: string,
    turn: number
): void {
    const sectors = state.military.corps_front_sectors;
    if (!sectors) return;
    const intel = state.military.sector_intel;
    if (!intel) return;

    const friendlySectorId = findSectorByFriendlyOsid(sectors, attackerOsid);
    if (!friendlySectorId) return;
    const enemySectorId = findSectorByFriendlyOsid(sectors, defenderOsid);
    if (!enemySectorId) return;

    const friendlySector = sectors[friendlySectorId];
    const enemySector = sectors[enemySectorId];
    if (!friendlySector || !enemySector) return;
    if (friendlySector.faction === enemySector.faction) return;

    const records = intel[friendlySectorId];
    if (!records) return;
    const rec = records.find(r => r.enemy_sector_id === enemySectorId);
    if (!rec) return;

    const profile = FACTION_RECON_PROFILES[friendlySector.faction as NonNullable<FactionId>];
    if (!profile) return;

    rec.confidence = 1.0;
    rec.last_updated_turn = turn;
    rec.strength_category = computeStrengthCategory(enemySector, 1.0);
    rec.posture_observed = computePosture(friendlySector, enemySector, state, 1.0);
    rec.offensive_signs = computeOffensiveSigns(friendlySector, enemySector, state, 1.0, profile.recon_range);
    rec.visible_brigade_ids = computeVisibleBrigades(enemySector, 1.0, profile.recon_range).sort(strictCompare);
    rec.osid_confidence = [{
        osid: defenderOsid,
        confidence: 1,
        sources: ['combat'],
    }];
}

// ===============================================================
// Record Construction and Derivations
// ===============================================================

function buildRecord(
    friendlySector: CorpsFrontSector,
    enemySectorId: string,
    enemySector: CorpsFrontSector,
    edgeCount: number,
    confidence: number,
    turnsInContact: number,
    turn: number,
    state: GameState,
    reconRange: number
): SectorIntelRecord {
    return {
        enemy_sector_id: enemySectorId,
        enemy_faction: enemySector.faction,
        enemy_corps_id: enemySector.corps_id,
        front_edge_count: edgeCount,
        strength_category: computeStrengthCategory(enemySector, confidence),
        posture_observed: computePosture(friendlySector, enemySector, state, confidence),
        offensive_signs: computeOffensiveSigns(friendlySector, enemySector, state, confidence, reconRange),
        confidence,
        turns_in_contact: turnsInContact,
        visible_brigade_ids: computeVisibleBrigades(enemySector, confidence, reconRange).sort(strictCompare),
        osid_confidence: computeOsidConfidence(friendlySector, enemySector, confidence, reconRange),
        last_updated_turn: turn,
        // Content-derived identity for BOTH sides of the pair, so next turn's carry-forward can
        // find this record after the front is renumbered. See SectorIntelRecord's header.
        own_stable_key: stableSectorKey(friendlySector),
        enemy_stable_key: stableSectorKey(enemySector),
    };
}

function buildCurrentContactRecord(
    state: GameState,
    friendlySector: CorpsFrontSector,
    enemySectorId: string,
    enemySector: CorpsFrontSector,
    edgeCount: number,
    turn: number,
    profile: (typeof FACTION_RECON_PROFILES)[NonNullable<FactionId>],
    initialFloor: number,
    isOpsecSector: (sectorId: string) => boolean,
    previous?: SectorIntelRecord,
): SectorIntelRecord {
    const previousConfidence = previous?.confidence ?? initialFloor;
    const passiveBuildup = isOpsecSector(enemySectorId)
        ? profile.passive_buildup_per_turn * 0.5
        : profile.passive_buildup_per_turn;
    // Intel goes stale even in contact. New records start at the faction floor,
    // then receive the same first passive/decay tick as the full derivation.
    let confidence = Math.min(
        1.0,
        Math.max(0, previousConfidence + passiveBuildup - profile.confidence_decay_per_turn),
    );
    if ((enemySector.reserve_brigade_ids?.length ?? 0) >= 2) {
        confidence = Math.min(1.0, confidence + 0.10);
    }
    return buildRecord(
        friendlySector,
        enemySectorId,
        enemySector,
        edgeCount,
        confidence,
        (previous?.turns_in_contact ?? 0) + 1,
        turn,
        state,
        profile.recon_range,
    );
}

function computeOsidConfidence(
    friendlySector: CorpsFrontSector,
    enemySector: CorpsFrontSector,
    confidence: number,
    reconRange: number,
): SectorIntelRecord['osid_confidence'] {
    const enemyOsidSet = new Set<string>([
        ...(enemySector.territory_osids ?? []),
        ...enemySector.sub_segments.flatMap(sub => sub.friendly_osids),
    ]);
    const observed = new Set<string>();
    for (const sub of friendlySector.sub_segments) {
        for (const osid of sub.enemy_osids) {
            if (enemyOsidSet.has(osid)) {
                observed.add(osid);
            }
        }
    }
    const osids = [...observed].sort(strictCompare);
    if (osids.length === 0) return [];

    const sources = computeIntelSources(friendlySector, reconRange);
    const sourceBonus = sources.reduce(
        (sum, source) => sum + SECTOR_INTEL_SOURCE_CONFIDENCE_BONUS[source],
        0,
    );
    const osidConfidence = Math.min(1, Math.max(0, confidence + sourceBonus));
    return osids.map(osid => ({
        osid,
        confidence: osidConfidence,
        sources: [...sources],
    }));
}

function computeIntelSources(
    friendlySector: CorpsFrontSector,
    reconRange: number,
): SectorIntelSource[] {
    const sources: SectorIntelSource[] = ['passive_contact'];
    if (friendlySector.sector_stance === 'screening' || friendlySector.sector_stance === 'active_defense') {
        sources.push('patrol');
    }
    if (reconRange >= 2) {
        sources.push('scout');
    }
    return sources;
}

function computeStrengthCategory(sector: CorpsFrontSector, confidence: number): SectorStrengthCategory {
    if (confidence < CONFIDENCE_ROUGH_STRENGTH) return 'unknown';
    const density = sector.density;
    if (density < 0.5) return 'thin';
    if (density < 1.0) return 'moderate';
    if (density < 2.0) return 'dense';
    return 'fortress';
}

/**
 * D1-5 / SE11 (rulings §134.2c, §142.2): "offensive prep" is local to the observing OG,
 * the same test as SE4's offensive signs (`isOperationOppositeSector`). Until 2026-11-30 any
 * attack, feint or probe the enemy corps ran anywhere marked every sector of that corps.
 * No sim code reads `posture_observed` (player-facing label only).
 */
export function computePosture(
    friendlySector: CorpsFrontSector,
    sector: CorpsFrontSector,
    state: GameState,
    confidence: number,
): SectorPostureObserved {
    if (confidence < CONFIDENCE_FULL_STRENGTH) return 'unknown';
    const corpsCommand = state.military.corps_command?.[sector.corps_id];
    if (corpsCommand?.active_operations?.some(op =>
        (op.type === 'sector_attack' || op.type === 'feint' || op.type === 'probe')
        && isOperationOppositeSector(op, friendlySector, state),
    )) {
        return 'offensive_prep';
    }
    if (sector.density >= 1.5) return 'entrenched';
    return 'defensive';
}

function computeOffensiveSigns(
    friendlySector: CorpsFrontSector,
    sector: CorpsFrontSector,
    state: GameState,
    confidence: number,
    _reconRange: number,
): boolean {
    // Offensive signs are rough contact intelligence, not full strength/posture truth.
    // Late-war attack sectors can remain below CONFIDENCE_FULL_STRENGTH because intel
    // decays even in contact, but defenders should still notice staging pressure.
    if (confidence < CONFIDENCE_ROUGH_STRENGTH) return false;
    const corpsCommand = state.military.corps_command?.[sector.corps_id];
    // SE4: only an offensive OPPOSITE this OG is a sign here. Until 2026-11-13 any attack,
    // feint or probe the enemy corps ran anywhere on its front marked every OG facing that
    // corps as "enemy massing", so whole fronts fortified for one distant operation.
    return corpsCommand?.active_operations?.some(op =>
        (op.type === 'sector_attack' || op.type === 'feint' || op.type === 'probe')
        && isOperationOppositeSector(op, friendlySector, state),
    ) ?? false;
}

/**
 * Is an enemy operation visibly aimed at, or assembling opposite, this friendly OG?
 *  - an objective (flat list, any axis, target settlement or probe target) lies in the OG's ground;
 *  - its staging OSID (operation or axis) lies on the enemy ground the OG faces;
 *  - one of its participating brigades stands on the enemy ground the OG faces.
 */
export function isOperationOppositeSector(
    op: CorpsOperation,
    friendlySector: CorpsFrontSector,
    state: GameState,
): boolean {
    const ownGround = new Set<string>(friendlySector.territory_osids ?? []);
    const facing = new Set<string>();
    for (const sub of friendlySector.sub_segments) {
        for (const osid of sub.friendly_osids) ownGround.add(osid);
        for (const osid of sub.enemy_osids) facing.add(osid);
    }
    const objectives: string[] = [
        ...(op.objectives ?? []),
        ...(op.target_settlements ?? []),
        ...(op.axes ?? []).flatMap(axis => axis.objectives ?? []),
    ];
    if (op.active_probe?.target_osid) objectives.push(op.active_probe.target_osid);
    if (objectives.some(osid => ownGround.has(osid))) return true;
    const staging = [op.staging_osid, ...(op.axes ?? []).map(axis => axis.staging_osid)];
    if (staging.some(osid => osid != null && facing.has(osid))) return true;
    const formations = state.military.formations ?? {};
    return op.participating_brigades.some(bid => {
        const loc = (formations[bid] as { location_osid?: string } | undefined)?.location_osid;
        return loc != null && facing.has(loc);
    });
}

function computeVisibleBrigades(sector: CorpsFrontSector, confidence: number, reconRange: number): FormationId[] {
    if (confidence < CONFIDENCE_FRONT_BRIGADES) return [];
    const assigned = sector.assigned_brigade_ids;
    if (confidence >= CONFIDENCE_DEEP_INTEL && reconRange >= 2) {
        return [...assigned, ...sector.reserve_brigade_ids];
    }
    if (confidence >= CONFIDENCE_FULL_STRENGTH) {
        return [...assigned];
    }
    const fraction = (confidence - CONFIDENCE_FRONT_BRIGADES) / (CONFIDENCE_FULL_STRENGTH - CONFIDENCE_FRONT_BRIGADES);
    const count = Math.max(1, Math.round(fraction * assigned.length));
    return assigned.slice(0, count);
}

// ===============================================================
// Utility Helpers
// ===============================================================

/**
 * A sector identity derived from CONTENT rather than position, so it survives the per-turn
 * renumbering in `corps_front_sectors.ts`.
 *
 * The lexicographically smallest edge id is the anchor: `edge_ids` is sector content, and taking
 * the min under `strictCompare` is deterministic and independent of iteration order (napkin: a
 * stable key must never be derived from iteration order). Corps id is included so two corps that
 * happen to share an edge id cannot collide.
 *
 * LIMIT, stated rather than discovered later: when a sector SPLITS, only the half retaining the
 * old minimum edge inherits the intel; the other half starts fresh. That is strictly better than
 * today, where BOTH halves start fresh along with every later sector of that corps — but it is not
 * a full re-partition match, and if split-heavy fronts turn out to matter, the upgrade is
 * edge-overlap matching, not a different anchor.
 */
export function stableSectorKey(sector: CorpsFrontSector): string {
    let min: string | null = null;
    for (const edgeId of sector.edge_ids) {
        if (min === null || strictCompare(edgeId, min) < 0) min = edgeId;
    }
    // A sector with no edges has no content to key on; fall back to its positional id so the
    // caller degrades to old behaviour rather than colliding every edgeless sector onto one key.
    return min === null ? `noedge:${sector.sector_id}` : `${sector.corps_id}|${min}`;
}

/**
 * RE-KEY SECTOR INTEL TO THIS TURN'S SECTORS (SE9, 2026-11-15).
 *
 * `partition-corps-front-sectors` re-mints every positional sector id early in the turn, but
 * `deriveSectorIntel` re-keys `sector_intel` only at the END of the turn. Every read in between
 * (the commander briefing, attack intel, the probe/launch confidence gate) looked up THIS turn's
 * ids in LAST turn's map, so it read another sector's intel. Measured on main 16fc0a62f: 44% of
 * reads in t2-26 found the sector's own intel filed under another id (17% in t182-188).
 *
 * This runs right after the partition and moves each record to its sector's new id on both sides,
 * matching on the stable keys the records already carry (the same match `deriveSectorIntel` makes).
 * No confidence, age or contact count is touched. Mid-turn readers get the right sector's intel
 * instead of a stranger's.
 * - SE9 v2 (2026-11-24): a key that no longer exists exactly (a lower edge joined the sector when
 *   the front moved) resolves to the same corps's current sector that still holds the key's edge.
 *   The record follows its ground and takes the current stable keys, so the end-of-turn derivation
 *   carries it on instead of restarting the sector at the faction floor. Measured on C2: Farz's own
 *   Ozren record, 1.00 at t179, read 0.00 at t180 and climbed 0.02 a week, so the op never passed
 *   its intel gate. A moved record never displaces an exact one; between moved records for one
 *   pair, the higher confidence wins.
 * - A record whose own edge is held by no sector of that corps cannot be placed and is dropped.
 * - INTEL-RESET (§85, 2026-11-28): a record whose ENEMY edge is held by no sector of that corps (a
 *   capture removed the enemy sector's lowest edge) goes to the current sector of the same enemy
 *   corps that faces the same own sector and holds the ground it observed; otherwise it is dropped.
 *   The split and merge rule is written at `resolveOrphanedIntel`.
 * - Legacy records with no stable keys (pre-2026-08-26 saves) keep the old positional lookup.
 */
export function rekeySectorIntelToCurrentSectors(state: GameState): void {
    const sectors = state.military.corps_front_sectors;
    const prevIntel = state.military.sector_intel;
    if (!sectors || !prevIntel) return;

    const sortedSectorIds = Object.keys(sectors).sort(strictCompare);
    const currentIdByStable = new Map<string, string>();
    // Ground lookup (SE9 v2, 2026-11-24): corps|edge -> the first current sector (strictCompare) of
    // that corps holding the edge. A stable key is corps|lowest edge id, so when the front moves and
    // a lower edge joins a sector, its key changes although it is the same ground.
    const currentIdByCorpsEdge = new Map<string, string>();
    for (const sectorId of sortedSectorIds) {
        const sector = sectors[sectorId]!;
        currentIdByStable.set(stableSectorKey(sector), sectorId);
        for (const edgeId of sector.edge_ids) {
            const corpsEdge = `${sector.corps_id}|${edgeId}`;
            if (!currentIdByCorpsEdge.has(corpsEdge)) currentIdByCorpsEdge.set(corpsEdge, sectorId);
        }
    }
    const resolve = (stableKey: string): { id: string; exact: boolean } | undefined => {
        const exactId = currentIdByStable.get(stableKey);
        if (exactId !== undefined) return { id: exactId, exact: true };
        const movedId = currentIdByCorpsEdge.get(stableKey); // a stable key is corps|edge
        return movedId === undefined ? undefined : { id: movedId, exact: false };
    };

    const nextIntel: Record<string, SectorIntelRecord[]> = {};
    const place = (sectorId: string, rec: SectorIntelRecord): void => {
        (nextIntel[sectorId] ??= []).push(rec);
    };
    const pairKey = (ownId: string, enemyId: string): string => `${ownId}\u0000${enemyId}`;
    const exactPairs = new Set<string>();
    const moved = new Map<string, { ownId: string; rec: SectorIntelRecord }>();
    const orphans: Array<{ ownId: string; rec: SectorIntelRecord }> = [];
    for (const key of Object.keys(prevIntel).sort(strictCompare)) {
        for (const rec of prevIntel[key] ?? []) {
            if (rec.own_stable_key === undefined || rec.enemy_stable_key === undefined) {
                // Legacy record: positional, as before this change.
                if (sectors[key]) place(key, rec);
                continue;
            }
            const own = resolve(rec.own_stable_key);
            if (own === undefined) continue;
            const enemy = resolve(rec.enemy_stable_key);
            if (enemy === undefined) {
                // INTEL-RESET: the enemy key's edge is gone (a capture removed it). Resolved below.
                orphans.push({ ownId: own.id, rec });
                continue;
            }
            if (own.exact && enemy.exact) {
                exactPairs.add(pairKey(own.id, enemy.id));
                place(own.id, enemy.id === rec.enemy_sector_id ? rec : { ...rec, enemy_sector_id: enemy.id });
                continue;
            }
            // Moved with its ground: new ids and the current stable keys, so the stable-key readers
            // (the preparation gate, the end-of-turn carry-forward) find it. Confidence, age and
            // contact count are unchanged.
            const pk = pairKey(own.id, enemy.id);
            const held = moved.get(pk);
            if (held !== undefined && held.rec.confidence >= rec.confidence) continue;
            moved.set(pk, {
                ownId: own.id,
                rec: {
                    ...rec,
                    enemy_sector_id: enemy.id,
                    own_stable_key: stableSectorKey(sectors[own.id]!),
                    enemy_stable_key: stableSectorKey(sectors[enemy.id]!),
                },
            });
        }
    }
    // A moved record never displaces one whose keys matched exactly; between moved records for the
    // same pair, the higher confidence wins (ties: the first in sorted source order).
    const placedPairs = new Set<string>(exactPairs);
    for (const pk of [...moved.keys()].sort(strictCompare)) {
        if (exactPairs.has(pk)) continue;
        const { ownId, rec } = moved.get(pk)!;
        place(ownId, rec);
        placedPairs.add(pk);
    }
    // INTEL-RESET: an orphan never displaces an exact or moved record (it fills free pairs only).
    const claimed = resolveOrphanedIntel(sectors, sortedSectorIds, orphans, placedPairs, pairKey);
    for (const pk of [...claimed.keys()].sort(strictCompare)) {
        const { ownId, enemyId, rec } = claimed.get(pk)!;
        place(ownId, {
            ...rec,
            enemy_sector_id: enemyId,
            own_stable_key: stableSectorKey(sectors[ownId]!),
            enemy_stable_key: stableSectorKey(sectors[enemyId]!),
        });
    }
    for (const sectorId of Object.keys(nextIntel)) {
        nextIntel[sectorId]!.sort((a, b) => strictCompare(a.enemy_sector_id, b.enemy_sector_id));
    }
    state.military.sector_intel = nextIntel;
}

/**
 * INTEL-RESET (§85 fix (a), 2026-11-28): place records whose ENEMY key no longer resolves.
 *
 * A capture that removes an enemy sector's lowest edge changes that sector's stable key, and no
 * sector of the enemy corps holds the old key's edge any more, so the SE9 re-key used to drop the
 * record. The same enemy body, in contact with the same own sector and brigades, then restarted
 * at FACTION_INITIAL_INTEL_CONFIDENCE (measured: the 3rd Corps on Gornja Bočinja, 1.0 at t163,
 * dropped at t164 and again at t179, so Farz 95 started its intel clock from ~0.01).
 *
 * THE RULE (a pure function of this turn's sectors and last turn's records; no new state):
 * 1. An ORPHAN is a keyed record whose own key resolves (exactly or by ground) and whose enemy key
 *    resolves to no current sector of that corps.
 * 2. Its CLAIMANTS are current sectors that (a) belong to the record's `enemy_corps_id` and not to
 *    the own sector's faction, (b) share
 *    at least one front edge with the record's current own sector, (c) hold at least one OSID the
 *    record observed (`osid_confidence`, matched against territory_osids and sub-segment
 *    friendly_osids, the ground `computeOsidConfidence` reads), and (d) have no exact or moved
 *    record for that pair this turn. An orphan never displaces a record whose key still resolves.
 * 3. SPLIT (one old sector, several claimants): the orphan goes to ONE claimant, the one holding
 *    the most observed OSIDs; ties go to the lowest current stable key, then the lowest sector id
 *    (strictCompare). It is not copied: the other halves start fresh, as SE9 already does for the
 *    half that does not keep the old min edge.
 * 4. MERGE (several orphans choose one pair): the highest confidence wins; ties go to the lowest
 *    previous enemy stable key, then the lowest previous enemy sector id (strictCompare). Losers
 *    are dropped, not re-offered to a second-choice claimant.
 * 5. No claimant: dropped, as before. Confidence, contact count and observations are unchanged;
 *    only the pair's identity (ids and stable keys) is updated to this turn's sectors.
 * Legacy records (no stable keys) never reach here. `deriveSectorIntel`'s carry-forward then finds
 * the record by its current enemy key, so the fix sits where the record was being lost.
 */
function resolveOrphanedIntel(
    sectors: Record<string, CorpsFrontSector>,
    sortedSectorIds: readonly string[],
    orphans: ReadonlyArray<{ ownId: string; rec: SectorIntelRecord }>,
    placedPairs: ReadonlySet<string>,
    pairKey: (ownId: string, enemyId: string) => string,
): Map<string, { ownId: string; enemyId: string; rec: SectorIntelRecord }> {
    const claimed = new Map<string, { ownId: string; enemyId: string; rec: SectorIntelRecord }>();
    if (orphans.length === 0) return claimed;

    const groundOf = new Map<string, Set<string>>();
    const ground = (sectorId: string): Set<string> => {
        let set = groundOf.get(sectorId);
        if (set === undefined) {
            const s = sectors[sectorId]!;
            set = new Set<string>([...(s.territory_osids ?? []), ...s.sub_segments.flatMap(sub => sub.friendly_osids)]);
            groundOf.set(sectorId, set);
        }
        return set;
    };
    // Is `b` the better merge winner than `a`? (rule 4)
    const beats = (b: SectorIntelRecord, a: SectorIntelRecord): boolean => {
        if (b.confidence !== a.confidence) return b.confidence > a.confidence;
        const byKey = strictCompare(b.enemy_stable_key ?? '', a.enemy_stable_key ?? '');
        if (byKey !== 0) return byKey < 0;
        return strictCompare(b.enemy_sector_id, a.enemy_sector_id) < 0;
    };

    for (const { ownId, rec } of orphans) {
        const own = sectors[ownId];
        if (!own) continue;
        const observed = (rec.osid_confidence ?? []).map(entry => entry.osid);
        if (observed.length === 0) continue;
        const ownEdges = new Set(own.edge_ids);
        let best: { id: string; key: string; overlap: number } | undefined;
        for (const sectorId of sortedSectorIds) {
            const candidate = sectors[sectorId]!;
            if (candidate.corps_id !== rec.enemy_corps_id) continue;
            if (candidate.faction === own.faction) continue;
            if (!candidate.edge_ids.some(edgeId => ownEdges.has(edgeId))) continue;
            if (placedPairs.has(pairKey(ownId, sectorId))) continue;
            const held = ground(sectorId);
            let overlap = 0;
            for (const osid of observed) if (held.has(osid)) overlap += 1;
            if (overlap === 0) continue;
            const key = stableSectorKey(candidate);
            const better = best === undefined
                || overlap > best.overlap
                || (overlap === best.overlap && (strictCompare(key, best.key) < 0
                    || (key === best.key && strictCompare(sectorId, best.id) < 0)));
            if (better) best = { id: sectorId, key, overlap };
        }
        if (best === undefined) continue;
        const pk = pairKey(ownId, best.id);
        const held = claimed.get(pk);
        if (held !== undefined && !beats(rec, held.rec)) continue;
        claimed.set(pk, { ownId, enemyId: best.id, rec });
    }
    return claimed;
}

/**
 * Previous-turn records for this sector, matched on stable identity with a positional fallback.
 *
 * The fallback is what keeps pre-2026-08-26 saves behaving exactly as before: their records carry
 * no `own_stable_key`, so nothing matches on content and the positional lookup is used unchanged.
 */
function collectPreviousRecords(
    prevIntel: Record<string, SectorIntelRecord[]>,
    positionalId: string,
    ownStable: string,
): SectorIntelRecord[] {
    const byStable: SectorIntelRecord[] = [];
    // Deterministic: iterate the previous map in sorted key order.
    for (const key of Object.keys(prevIntel).sort(strictCompare)) {
        for (const rec of prevIntel[key] ?? []) {
            if (rec.own_stable_key === ownStable) byStable.push(rec);
        }
    }
    if (byStable.length > 0) return byStable;
    return prevIntel[positionalId] ?? [];
}

function buildEdgeToSectorsMap(sectors: Record<string, CorpsFrontSector>): Map<string, string[]> {
    const map = new Map<string, string[]>();
    for (const [sectorId, sector] of Object.entries(sectors)) {
        for (const edgeId of sector.edge_ids) {
            let list = map.get(edgeId);
            if (!list) { list = []; map.set(edgeId, list); }
            list.push(sectorId);
        }
    }
    return map;
}

function findEnemySectorEdgeCounts(
    sector: CorpsFrontSector,
    edgeToSectors: Map<string, string[]>,
    allSectors: Record<string, CorpsFrontSector>
): Map<string, number> {
    const counts = new Map<string, number>();
    for (const edgeId of sector.edge_ids) {
        const sectorsForEdge = edgeToSectors.get(edgeId) ?? [];
        for (const otherId of sectorsForEdge) {
            if (otherId === sector.sector_id) continue;
            const other = allSectors[otherId];
            if (!other || other.faction === sector.faction) continue;
            counts.set(otherId, (counts.get(otherId) ?? 0) + 1);
        }
    }
    return counts;
}

function findSectorByFriendlyOsid(sectors: Record<string, CorpsFrontSector>, osid: string): string | null {
    for (const [sectorId, sector] of Object.entries(sectors)) {
        for (const sub of sector.sub_segments) {
            if (sub.friendly_osids.includes(osid)) return sectorId;
        }
    }
    return null;
}

// ===============================================================
// Intel Gate Helpers
// ===============================================================

/**
 * Get the mean intel confidence for a friendly sector
 * across all its facing enemy sector records.
 * Returns 0 if no intel data exists.
 */
export function getSectorIntelConfidence(state: GameState, sectorId: string): number {
    const records = state.military.sector_intel?.[sectorId];
    if (!records || records.length === 0) return 0;
    let sum = 0;
    for (const rec of records) {
        sum += rec.confidence;
    }
    return sum / records.length;
}

/**
 * Get the LOWEST (stalest) intel confidence across all enemy sector records
 * for a friendly sector. This is the blind spot — the sector pair where
 * intelligence is most outdated.
 *
 * n1194: Used for probe decisions instead of the mean. A probe refreshes ONE
 * enemy sector pair. If we check the mean, probing one pair doesn't raise
 * the mean above threshold → triggers redundant probes.
 */
export function getStalestSectorIntelConfidence(state: GameState, sectorId: string): number {
    const records = state.military.sector_intel?.[sectorId];
    if (!records || records.length === 0) return 0;
    // EDGELESS GHOSTS ARE EXCLUDED (2026-08-26). `deriveSectorIntel` retains a decaying record for
    // an enemy sector this one no longer shares any front edge with. Those describe ground the
    // corps has NO FRONT AGAINST, yet this is a MINIMUM, so a single ghost pinned the whole
    // sector's staleness down and drove the launch gate. Measured across three 188-week runs:
    // 27-31% of all intel records are edgeless. A corps is not "blind on this front" because it
    // has a fading memory of a front it no longer holds.
    //
    // Falls back to including them only if EVERY record is edgeless — otherwise a sector that has
    // just lost all contact would report 0 and read as maximum ignorance rather than no front.
    let min = Infinity;
    for (const rec of records) {
        if (rec.front_edge_count === 0) continue;
        if (rec.confidence < min) min = rec.confidence;
    }
    if (min === Infinity) {
        for (const rec of records) {
            if (rec.confidence < min) min = rec.confidence;
        }
    }
    return min === Infinity ? 0 : min;
}

/**
 * Get intel confidence for a specific attacker OSID vs a specific defender sector.
 *
 * Finds which friendly sector the attackerOsid belongs to, then looks up the
 * SectorIntelRecord for the given enemy sector ID.
 * Returns 0 if no intel data exists (blind — no sector match or no record).
 */
export function getSectorPairIntelConfidence(
    state: GameState,
    attackerOsid: string,
    defenderSectorId: string,
): number {
    const sectors = state.military.corps_front_sectors;
    if (!sectors) return 0;
    const friendlySectorId = findSectorByFriendlyOsid(sectors, attackerOsid);
    if (!friendlySectorId) return 0;
    const records = state.military.sector_intel?.[friendlySectorId];
    if (!records) return 0;
    const rec = records.find(r => r.enemy_sector_id === defenderSectorId);
    return rec?.confidence ?? 0;
}
