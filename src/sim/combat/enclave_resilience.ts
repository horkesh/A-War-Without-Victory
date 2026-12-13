/**
 * B4 + Phase C: Enclave resilience system.
 *
 * Known enclaves that sustained themselves under prolonged isolation:
 * RBiH: Bihać pocket, Goražde, Sarajevo (1992-1995)
 * HRHB: Kiseljak, Lašva Valley (Vitez/Busovača), Žepče (April 1993 – March 1994)
 *
 * `teocak` is registered below but is deliberately NOT in that list — it is the tip of the
 * connected Sapna salient, held overland via the rastošnica corridor, and its entry says so
 * (grep `CALIBRATION-PIN`). It is a pin for the 188w anchor, not an enclave.
 *
 * ⚠ SREBRENICA AND ŽEPA ALSO CARRY RESILIENCE, AND THEY DID NOT HOLD. They fell in July 1995.
 * This list said "enclaves that historically held" and named them among the survivors until
 * 2026-08-26, when a §6 panel caught it: the sentence justifying the whole protection cited as
 * its examples the two enclaves that fell. Resilience models the *capacity to endure siege* —
 * smuggling, local production, tunnels, accumulated defensive expertise — which Srebrenica and
 * Žepa genuinely had for three years. It does not model, and must never be read as modelling,
 * an outcome. Their fall is EVENT-OWNED per canon H1.8, and the defending formations are removed
 * by `applyEnclaveFormationDisplacement` (grep `enclave_formation_displacement` in
 * `src/sim/events/apply_effects.ts`) — not by anything in this file.
 *
 * Mechanics:
 * - Resilience value [0, MAX_ENCLAVE_RESILIENCE] per enclave, grows under isolation, decays under adequate supply.
 * - Defense bonus: 1.0 + resilience × 0.005 (max 1.15 = +15% at 30). Hardened: × (1 + HARDENING_DEFENSE_BONUS).
 * - Cohesion recovery: +1/turn per 10 resilience (max +3/turn at 30).
 * - Hardening: after HARDENING_THRESHOLD consecutive isolation turns, defense bonus boosted.
 * - Exhaustion reduction: up to MAX_ENCLAVE_RESILIENCE × RESILIENCE_EFFECT_SCALE (30%) for faction with enclaves.
 *
 * Historical rationale: Besieged populations adapted — smuggling, local production
 * (Zenica steelworks ammunition), tunnel construction (Sarajevo), defensive expertise.
 *
 * Deterministic: sorted iteration, pure arithmetic.
 */

import type { EnclaveResilienceEntry, FactionId, FormationState, GameState } from '../../state/game_state.js';
import type { SectorTopologyWorkingFormation } from './sector_topology_narrow_formation.js';
import type { SupplyStateByOsidReport } from '../../state/supply_state_derivation.js';
import type { SupplyReachabilityOsidReport } from '../../state/supply_reachability_osid.js';
import {
    HARDENING_DEFENSE_BONUS,
    HARDENING_THRESHOLD,
    MAX_ENCLAVE_RESILIENCE,
    RESILIENCE_DECAY_ADEQUATE,
    RESILIENCE_GROWTH_CRITICAL,
    RESILIENCE_GROWTH_STRAINED,
} from '../../state/enclave_resilience_constants.js';
import { ENCLAVE_MAX_PERSONNEL } from '../../state/formation_constants.js';
import { SARAJEVO_CITY_CORE_MUN_IDS } from '../../state/enclave_integrity.js';
import { strictCompare } from '../../state/validateGameState.js';
import { isSafeAreaRsRestraintEnabled } from './safe_area_restraint.js';
import { isFixedHomeEnclaveLockEnabled } from './fixed_home_enclave_lock.js';
import { ENCLAVE_ENTRY_LOCK_ENCLAVE_IDS, isEnclaveEntryLockEnabled } from './enclave_entry_lock.js';

/** Canonical tag string used to identify enclave brigades in formation tags. */
export const ENCLAVE_TAG = 'enclave';
export const FIXED_HOME_OSID_TAG = 'placement:fixed_home_osid';

/** Check whether a formation is tagged as an enclave brigade. */
export function isEnclaveBrigade(f: { tags?: string[] }): boolean {
    return f.tags?.includes(ENCLAVE_TAG) === true;
}

/**
 * SINGLE SOURCE OF TRUTH for "may this brigade join an operation against these objectives?"
 *
 * WHY THIS EXISTS (2026-08-26). The enclave rule — a besieged brigade may widen its own
 * perimeter but may not march across the map — was implemented ONLY inside
 * `sector_offensive.ts`, and the engine has FIVE places that build a `sector_attack`. The
 * commander pipeline (`corps_operation_helpers.buildCommanderOperation`, axis id `cmd_*`)
 * had no enclave awareness of any kind.
 *
 * Measured consequence: after Srebrenica fell, `arbih_284th_east_bosnian_light` — a 28th
 * Division survivor displaced to the Tuzla basin — joined 2nd Corps operations that took
 * Lopare, Priboj, Jablanica and Šekovići. All four are RS in EVERY painted checkpoint the
 * project holds; both towns were VRS brigade HQs in 1995. A §6 panel ruled the result
 * NON-COMPLIANT: the destruction of the enclave was converting into offensive capacity on
 * ground that never changed hands. 14 of the run's 60 axes take the unfiltered path.
 *
 * ⚠ THE TRAP THIS FUNCTION EXISTS TO CLOSE: tightening the filter at its old site would
 * have looked exactly like a fix and changed NOTHING, because the offending operations were
 * never created there. A rule that lives in one caller is not a rule — it is a coincidence
 * of which path ran. Every creation site must ask this function.
 *
 * Not a railroad: it names no OSID, no municipality, no brigade and no faction, and it holds
 * symmetrically for any enclave, any destination and any war.
 */
export function isBrigadeEligibleForOperationObjectives(
    brigade: { tags?: string[]; location_osid?: string } | undefined,
    objectives: readonly string[],
): boolean {
    if (!brigade) return false;
    if (!isEnclaveBrigade(brigade)) return true; // non-enclave brigades: always eligible
    const loc = brigade.location_osid;
    if (!loc) return true;
    // No declared objectives => this predicate CANNOT assess the question it was asked, and a
    // silent `false` here would exclude every enclave brigade from any op built with `[]`
    // (the retired corridor-breach ops did). An operation with no objectives captures nothing, so there is no §6
    // exposure in answering true. Declining to answer is honest; guessing false is not.
    if (objectives.length === 0) return true;
    // Enclave brigade: eligible only if at least one objective lies in its own enclave.
    return objectives.some((obj) => isOsidInSameEnclave(loc, obj));
}

/**
 * §450 / §452 SAFE-AREA RESTRAINT (Fable consult 27, appendix A1; §205.4 flag
 * `AWWV_SAFE_AREA_RS_RESTRAINT`, DEFAULT ON since §456; 'false' or '0' turns it off).
 *
 * A UN safe-area town is attacked only on the Supreme Command's order; a commander never
 * chooses it. The bot Supreme Command's order is the 1995 fall events; authored operations
 * (pre_planned_operations.ts, triggered_operations.ts) are orders and are exempt.
 *
 * "Closed to initiative" when ALL hold:
 *   - the flag is ON;
 *   - the cell is the `capital_osid` of Srebrenica or Žepa (scope §450.3; not Goražde/Bihać);
 *   - the asking faction is not the enclave's defender;
 *   - the defender holds the cell;
 *   - the enclave's declaration event has fired (the fired-event record, not a turn constant);
 *   - the enclave's fell flag is unset.
 * No end date: the 1995 fall card sets the fell flag and so ends it.
 *
 * Asked at every site that builds an op from a commander's own choice (bot side or a played
 * side's own staff alike; it never asks who is playing). NOT asked in `planDirectiveOperation`
 * (the President's order; owner, §452.1). The parked authored-op injection refuses with its own
 * reason. `tests/safe_area_restraint.test.ts` pins every operation-factory caller.
 *
 * Pure read of state + one env flag. Deterministic. Flag OFF ('false' or '0') => false everywhere.
 */
const SAFE_AREA_RESTRAINT_ENCLAVES: Readonly<Record<string, { declaration_event: string; fell_flag: string }>> = {
    srebrenica: { declaration_event: 'un_resolution_819_srebrenica_1993', fell_flag: 'srebrenica_fell' },
    zepa: { declaration_event: 'un_safe_areas_declared_1993', fell_flag: 'zepa_fell' },
};

export const SAFE_AREA_RESTRAINT_ENCLAVE_IDS: readonly string[] = Object.keys(SAFE_AREA_RESTRAINT_ENCLAVES).sort(strictCompare);

function eventHasFired(state: GameState, eventId: string): boolean {
    const military = state.military ?? ({} as GameState['military']);
    const fired = military.fired_event_ids;
    if (Array.isArray(fired) && fired.includes(eventId)) return true;
    if ((military.event_fire_counts?.[eventId] ?? 0) > 0) return true;
    return military.event_last_fired_turn?.[eventId] != null;
}

export function isSafeAreaCapitalClosedToInitiative(
    state: GameState | undefined | null,
    faction: FactionId | string | undefined | null,
    osid: string,
): boolean {
    if (!state || !faction) return false;
    if (!isSafeAreaRsRestraintEnabled()) return false;
    for (const enclave of ENCLAVE_DEFINITIONS) {
        if (enclave.capital_osid !== osid) continue;
        const rule = SAFE_AREA_RESTRAINT_ENCLAVES[enclave.id];
        if (!rule) return false;
        if (faction === enclave.faction) return false;
        if (state.political?.political_controllers?.[osid] !== enclave.faction) return false;
        if (!eventHasFired(state, rule.declaration_event)) return false;
        if (state.military?.event_flags?.[rule.fell_flag] === true) return false;
        return true;
    }
    return false;
}

export function getFormationEnclaveForMovement(
    formation: SectorTopologyWorkingFormation,
    originOsid: string,
): EnclaveDefinition | null {
    const isFixedHome = formation.tags?.includes(FIXED_HOME_OSID_TAG) === true;
    const isEnclave = isEnclaveBrigade(formation);
    if (!isEnclave && !isFixedHome) return null;

    // FIXED-HOME-ENCLAVE-LOCK (§513, flag default OFF): a fixed-home brigade that is not tagged
    // `enclave` is locked only by its own home, never by the cell it happens to stand on.
    const anchors = !isEnclave && isFixedHomeEnclaveLockEnabled()
        ? [formation.home_osid]
        : [formation.home_osid, originOsid];
    for (const anchor of anchors) {
        if (!anchor) continue;
        const enclave = ENCLAVE_DEFINITIONS.find(definition => (
            definition.faction === formation.faction
            && osidBelongsToEnclave(anchor, definition)
        ));
        if (enclave) return enclave;
    }
    return null;
}

export function isEnclaveMovementDestinationAllowed(
    formation: SectorTopologyWorkingFormation,
    originOsid: string,
    destinationOsid: string,
): boolean {
    const enclave = getFormationEnclaveForMovement(formation, originOsid);
    if (!enclave) {
        if (isEnclaveBrigade(formation)) return false;
        // ENCLAVE-ENTRY-LOCK (§523; JOINED §525, flag default ON): no entry from outside into an own-faction
        // srebrenica / zepa / gorazde enclave. A brigade already inside may move within and leave.
        if (isEnclaveEntryLockEnabled()) {
            for (const definition of ENCLAVE_DEFINITIONS) {
                if (!ENCLAVE_ENTRY_LOCK_ENCLAVE_IDS.includes(definition.id)) continue;
                if (definition.faction !== formation.faction) continue;
                if (!osidBelongsToEnclave(destinationOsid, definition)) continue;
                if (!osidBelongsToEnclave(originOsid, definition)) return false;
            }
        }
        return true;
    }
    return osidBelongsToEnclave(destinationOsid, enclave);
}

// ── Enclave definitions ─────────────────────────────────────────────────────

interface EnclaveDefinition {
    id: string;
    faction: FactionId;
    /** OSID prefixes that belong to this enclave (municipality-wide enclaves like Bihać, Sarajevo). */
    osid_prefixes?: string[];
    /** Explicit OSID list for enclaves scoped to painted January 1993 territory only.
     *  Takes precedence over osid_prefixes when present. */
    osid_list?: string[];
    /** Turn before which resilience does not grow. Enclaves formed gradually through
     *  1992 as VRS advanced — they weren't "resilient enclaves" from day one. */
    resilience_start_turn?: number;
    /** Initial resilience value at game start. Sarajevo had organized defense from
     *  March 1 1992 (barricades, TDF activation, Patriotic League). */
    initial_resilience?: number;
    /** The OSID that serves as the enclave capital — defenders retreat toward this OSID
     *  and fight to the last here. BB2 p.479: concentric retreat toward Goražde town. */
    capital_osid?: string;
}

/** Multiplier for garrison power at the enclave capital OSID.
 *  The capital concentrates defense — more fighters, better organization. */
export const CAPITAL_GARRISON_MULT = 2.0;

/**
 * Known enclaves — hard-coded OSID prefix sets.
 * These are areas that historically resisted siege despite supply isolation.
 *
 * SARAJEVO_ID_SET_ENGINE_GEOMETRY_CANON
 *
 * docs/plans/2026-05-17-sarajevo-special-casing-canon-plan.md;
 * docs/10_canon/SENSITIVE_HISTORY_DESIGN_GATE.md Section 1.
 *
 * ID-set membership is engine geometry. Not scenario-author tunable.
 * Numeric siege parameters are tunable via `scenario.sarajevo_overrides`;
 * ID-sets are not.
 */
export const ENCLAVE_DEFINITIONS: readonly EnclaveDefinition[] = [
    {
        id: 'bihac_pocket',
        faction: 'RBiH',
        osid_prefixes: ['op:bihac:', 'op:cazin:', 'op:velika_kladusa:', 'op:bosanska_krupa:'],
        resilience_start_turn: 20,  // Pocket crystallized after initial VRS Krajina offensive
    },
    {
        id: 'srebrenica',
        faction: 'RBiH',
        // Painted January 1993 RBiH OSIDs only — not entire municipality.
        //
        // osmace_2 omitted PENDING THE ENCLAVE-DEFINITION LANE, not because it was
        // Serb-held. The previous comment here claimed "VRS captured it before Jan 1993
        // (painted RS in calibration data)" and that was false twice over: painted
        // jan1993 records op:srebrenica:osmace_2 = RBiH, and Osmače fell on 24 MARCH
        // 1993 (BB2 p.407 — VRS 65th Protection Regiment and VJ 63rd Airborne "finally
        // stormed the village on 24 March"; Mladić calls it "a big Muslim base",
        // BB2 p.416 fn.31). Corrected on §6 historian-seat ruling, 2026-09-01.
        //
        // obadi and osmace_2 in fact share a history — ARBiH-held at Jan 1993, both lost
        // in the VRS Final Push of 20 March – 18 April 1993 — so under the stated rule
        // BOTH belong and the honest count is 86. They are not interchangeable in the
        // engine, which is why only obadi was added: obadi is RS at turn 0 and at t188
        // and self-neutralises (both live consumers enumerate the enclave faction's own
        // reports, so an RS-held member drops out), whereas osmace_2 is RBiH at initial
        // control and is never written to RS — a known holdout that should have fallen.
        // Granting it resilience would be floor-moving in the wrong direction.
        //
        // The set also fails its own rule in the other direction: brezovice_2 and
        // mala_daljegosta_2 are painted RS at Jan 1993 and are members anyway. Resolving
        // the rule is docs/plans/2026-08-31-srebrenica-enclave-definition-defect.md and
        // needs a floor measurement, not a comment edit.
        // 11 cells. Corrected 2026-09-01 to satisfy the rule this set states, in BOTH
        // directions. Two independent routes converged on exactly this membership:
        //   (1) the stated rule applied symmetrically to painted_control_jan1993, and
        //   (2) the Historian seat's ICTY ruling (Oric TJ, IT-03-68-T).
        // Added osmace_2: Oric TJ para 102 names Osmace among Bosnian-Muslim-held land for
        //   most of 1992; para 107 places it "in the southeast of the enclave" when the
        //   Feb-Mar 1993 Serb offensive reached it; para 148 bases the 4th Osmace and 5th
        //   Skenderovici battalions and the 3rd Karacici Brigade there — three of this
        //   cell's six constituents. BB2 p.407 dates the storming to 24 March 1993.
        // Dropped brezovice_2: painted RS at jan1993, and ICTY does NOT support ARBiH
        //   control. Oric TJ para 594 finds Ratkovici "exclusively Bosnian Serb"; paras
        //   600-601 make 21 June 1992 a raid with a Serb counter-attack the same afternoon.
        //   The cell merges both sides of a described local ethnic frontier (Ratkovici vs
        //   Mocevici/Poznanovici, 2-4 km apart across the Grabovicka Rijeka valley), so it
        //   is NOT RESOLVABLE at this granularity — a merge artefact, not a sourced call.
        // Dropped mala_daljegosta_2: painted RS at EVERY snapshot including initial. Skelani
        //   was proclaimed a Serb municipality 27 Feb 1992 (para 92) and forcibly taken
        //   11 April 1992 (para 97), with no finding of recapture. BB2 p.405 has Oric halted
        //   "within a kilometer of Skelani" on 16 Jan 1993.
        // NOT the historically ideal rule — see the plan doc. The entity that actually
        // "resisted siege despite supply isolation" is the UN safe area of 16 Apr 1993 -
        // 11 Jul 1995 (Oric TJ para 107: under 20 km diameter, Potocari to Zeleni Jadar),
        // which is ~8 cells. That needs an external boundary source before it becomes code.
        // "ARBiH-held at any point" was considered and REJECTED: para 106's January
        // contiguity would sweep in Kravica, Konjevic Polje, Cerska and Glogova.
        osid_list: [
            'op:srebrenica:bostahovine_2',
            'op:srebrenica:donji_potocari_2',
            'op:srebrenica:ljeskovik_2',
            'op:srebrenica:luka_2', 'op:srebrenica:milacevici',
            'op:srebrenica:obadi', 'op:srebrenica:osmace_2',
            'op:srebrenica:radovcici',
            'op:srebrenica:srebrenica_2', 'op:srebrenica:suceska',
            'op:srebrenica:sulice_2',
        ],
        resilience_start_turn: 16,  // Enclave formed after Drina valley offensive (spring-summer 1992)
        capital_osid: 'op:srebrenica:srebrenica_2',
    },
    {
        id: 'zepa',
        faction: 'RBiH',
        // Single painted RBiH OSID in Žepa area
        osid_list: ['op:rogatica:zepa_2'],
        resilience_start_turn: 16,  // Same timeline as Srebrenica
        capital_osid: 'op:rogatica:zepa_2',
    },
    {
        id: 'teocak',
        faction: 'RBiH',
        // Teočak (op:ugljevik:teocak_krstac_2) is the tip of the ARBiH-held
        // Sapna salient — NOT an isolated enclave. It is CONNECTED overland to
        // the 2nd Corps / Tuzla landmass through the `op:zvornik:rastosnica_2`
        // corridor, which the scenario's `osid_control_overrides` paints RBiH
        // (the deliberate corridor bridge). The in-game supply/collapse BFS
        // reaches the ~81-OSID RBiH component via rastosnica_2 → kalesija →
        // tuzla, so the salient is topologically attached, not surrounded.
        // Historically held overland by the 255th Slavna ("Hajrudin Mesić")
        // Mountain Brigade — a brigade of the 25th Division (HQ Tuzla),
        // reinforced from the divisional pool (BB1 p.439 fn.141). The Žepa
        // analogy is wrong: Žepa was a genuinely surrounded Drina enclave;
        // Teočak was a reinforced salient tip.
        //
        // CALIBRATION-PIN, NOT A TRUE ENCLAVE:
        // This entry currently uses the enclave-resilience mechanics purely as
        // a PIN to hold the Teočak 188w anchor (which regressed to RS after the
        // headless player_faction change; see
        // tests/teocak_enclave_singleton.test.ts header). Applying Žepa-class
        // enclave-resilience bonuses here is topologically UNJUSTIFIED while the
        // rastosnica_2 corridor is open — the salient should be held by ordinary
        // garrison/defense over corridor supply, not enclave isolation bonuses.
        // The proper (calibration-coupled) remodel is scoped in
        // docs/40_reports/proposals/20260610_TEOCAK_SALIENT_REMODEL_SCOPE.md.
        // The prior "(BB1 p.509)" citation was a miscitation: p.509 is an OOB
        // table that says nothing about isolation; the narrative is p.439.
        // Single painted RBiH OSID (singleton pin).
        osid_list: ['op:ugljevik:teocak_krstac_2'],
        resilience_start_turn: 16,  // Formed during 1992 VRS Drina/Majevica offensives
        capital_osid: 'op:ugljevik:teocak_krstac_2',
    },
    {
        id: 'gorazde',
        faction: 'RBiH',
        // Painted January 1993 RBiH OSIDs only — not entire municipality (20 total, 16 RBiH)
        // glamoc, kamen, sopotnica added 2026-03-24: historically RBiH-held approaches, never ethnically cleansed
        osid_list: [
            'op:gorazde:bacci', 'op:gorazde:citluk_2',
            'op:gorazde:faocici_2', 'op:gorazde:glamoc',
            'op:gorazde:gorazde_2',
            'op:gorazde:hrancici',
            'op:gorazde:kamen',
            'op:gorazde:kola', 'op:gorazde:kolovarice',
            'op:gorazde:mravinjac_2', 'op:gorazde:novakovici',
            'op:gorazde:osjecani_2', 'op:gorazde:semihova_2',
            'op:gorazde:slatina_2', 'op:gorazde:sopotnica',
            'op:gorazde:ustipraca_2',
            'op:gorazde:zorlaci', 'op:gorazde:zorovici',
        ],
        resilience_start_turn: 0,   // BB2 p.478: organized TDF defense from April 1992
        initial_resilience: 15,     // ~37k prewar pop; less than Sarajevo but significant
        capital_osid: 'op:gorazde:gorazde_2',
    },
    {
        id: 'sarajevo',
        faction: 'RBiH',
        osid_prefixes: SARAJEVO_CITY_CORE_MUN_IDS.map((munId) => `op:${munId}:`),
        resilience_start_turn: 0,   // Sarajevo barricades went up March 1 1992 — defense from day one
        initial_resilience: 20,     // Pre-organized defense: Patriotic League, TDF, barricades, urban terrain knowledge
        capital_osid: 'op:centar_sarajevo:centar_sarajevo',
    },
    // ── HRHB enclaves (Bosniak-Croat conflict, April 1993+) ─────────────────
    // Kiseljak and Vitez/Busovaca pockets formed when ARBiH severed the
    // Fojnica corridor. Žepče was an isolated northern HVO pocket. All three
    // held until the Washington Agreement (March 1994).
    {
        id: 'kiseljak',
        faction: 'HRHB',
        osid_list: [
            'op:kiseljak:azapovici_2',
            'op:kiseljak:brnjaci_2', 'op:kiseljak:gromiljak_2',
            'op:kiseljak:kiseljak_2',
            'op:kresevo:kresevo_2', 'op:kresevo:polje_2',
        ],
        resilience_start_turn: 40,  // Pocket forms after Bosniak-Croat war starts (~April 1993)
        capital_osid: 'op:kiseljak:kiseljak_2',
    },
    {
        id: 'lasva_valley',
        faction: 'HRHB',
        osid_list: [
            'op:vitez:vitez_2',
            'op:busovaca:bare_2', 'op:busovaca:buselji_2',
            'op:busovaca:busovaca_2', 'op:busovaca:polje_2',
            'op:novi_travnik:rankovici_2', 'op:novi_travnik:rat_2',
            'op:novi_travnik:ruda_2',
        ],
        resilience_start_turn: 40,
        capital_osid: 'op:vitez:vitez_2',
    },
    {
        id: 'zepce',
        faction: 'HRHB',
        osid_list: [
            'op:zepce:ozimica_2', 'op:zepce:viniste_2',
            'op:zepce:zepce_2',
        ],
        // Lowered 40→30 (Wave 18): first ARBiH probe arrives t36 historically;
        // resilience bonus must be active before then. Pairs with the
        // hrhb_111th_brigade `enclave` tag in oob_brigades.json so the existing
        // enclave-defense bonus + local-reinforcement infrastructure actually
        // applies to the Žepče HVO formation.
        resilience_start_turn: 30,
        capital_osid: 'op:zepce:zepce_2',
    },
] as const;

/**
 * Per-enclave max resilience and growth rate modifiers.
 * Differentiates enclaves based on historical factors:
 *   - Size, terrain, UN presence, supply corridors, internal organization.
 * Zepa was most vulnerable (smallest, most isolated).
 * Sarajevo was most resilient (largest, tunnel, international attention).
 */
const ENCLAVE_CONFIG: Record<string, { max_resilience: number; growth_mult: number; max_personnel: number }> = {
    bihac_pocket: { max_resilience: 40, growth_mult: 0.55, max_personnel: 1500 },  // Large pocket, supply routes
    srebrenica: { max_resilience: 25, growth_mult: 0.35, max_personnel: 600 },     // Small, isolated, ~8k pop in enclave
    zepa: { max_resilience: 20, growth_mult: 0.30, max_personnel: 400 },           // Tiny, most isolated, ~3k pop
    teocak: { max_resilience: 20, growth_mult: 0.30, max_personnel: 400 },         // CALIBRATION-PIN (not a true enclave): tip of the connected Sapna salient, held overland by the 255th Slavna via the rastosnica_2 corridor; values pin the 188w anchor — remodel scoped in docs/40_reports/proposals/20260610_TEOCAK_SALIENT_REMODEL_SCOPE.md
    gorazde: { max_resilience: 35, growth_mult: 0.45, max_personnel: 800 },        // Medium, besieged, ~37k prewar but under siege
    sarajevo: { max_resilience: 45, growth_mult: 0.60, max_personnel: 1500 },      // Largest, tunnel supply, 300k pop
    // HRHB enclaves — smaller, less organized than RBiH equivalents, but held until Washington Agreement
    kiseljak: { max_resilience: 20, growth_mult: 0.30, max_personnel: 500 },      // ~25k Croat pop, isolated, Nikola Subic-Zrinski + Ban Jelacic
    lasva_valley: { max_resilience: 25, growth_mult: 0.35, max_personnel: 700 },  // Vitez/Busovaca, HVO command hub, ~30k Croat pop
    zepce: { max_resilience: 15, growth_mult: 0.25, max_personnel: 400 },         // Smallest, most isolated northern pocket
};

// ── Helpers ─────────────────────────────────────────────────────────────────

/** Extract resilience number from a bare number or structured EnclaveResilienceEntry. */
export function readResilience(entry: number | EnclaveResilienceEntry | undefined): number {
    if (entry === undefined) return 0;
    if (typeof entry === 'number') return entry;
    return entry.resilience;
}

/** Extract full structured entry, migrating bare number if needed. */
function readEntry(entry: number | EnclaveResilienceEntry | undefined): EnclaveResilienceEntry {
    if (entry === undefined) return { resilience: 0, isolation_turns: 0, hardening_active: false };
    if (typeof entry === 'number') return { resilience: entry, isolation_turns: 0, hardening_active: false };
    return entry;
}

/** Check if an OSID belongs to an enclave. Explicit osid_list takes precedence over prefix matching. */
export function osidBelongsToEnclave(osid: string, enclave: EnclaveDefinition): boolean {
    if (enclave.osid_list) {
        return enclave.osid_list.includes(osid);
    }
    if (enclave.osid_prefixes) {
        for (const prefix of enclave.osid_prefixes) {
            if (osid.startsWith(prefix)) return true;
        }
    }
    return false;
}

/**
 * Enclaves known to be besieged from game start.
 * Sarajevo was under siege from April 5 1992 — supply never "adequate".
 * Even when technically connected, the siege created severe supply constraints.
 */
const ALWAYS_BESIEGED_ENCLAVES: ReadonlySet<string> = new Set(['sarajevo', 'gorazde']);

/** Get the supply state of the majority of an enclave's OSIDs for a faction. */
function getEnclaveSupplyState(
    enclave: EnclaveDefinition,
    supplyByOsid: SupplyStateByOsidReport | undefined | null
): 'critical' | 'strained' | 'adequate' {
    if (!supplyByOsid?.factions) {
        // No supply data — besieged enclaves default to strained, others to adequate
        return ALWAYS_BESIEGED_ENCLAVES.has(enclave.id) ? 'strained' : 'adequate';
    }
    const facEntry = supplyByOsid.factions.find(f => f.faction_id === enclave.faction);
    if (!facEntry?.by_osid) {
        return ALWAYS_BESIEGED_ENCLAVES.has(enclave.id) ? 'strained' : 'adequate';
    }

    let critical = 0;
    let strained = 0;
    let adequate = 0;

    for (const entry of facEntry.by_osid) {
        if (!osidBelongsToEnclave(entry.osid, enclave)) continue;
        if (entry.state === 'critical') critical++;
        else if (entry.state === 'strained') strained++;
        else adequate++;
    }

    const total = critical + strained + adequate;
    if (total === 0) {
        return ALWAYS_BESIEGED_ENCLAVES.has(enclave.id) ? 'strained' : 'adequate';
    }

    // Majority rule: if most OSIDs are critical, enclave is critical
    if (critical >= strained && critical >= adequate) return 'critical';
    if (strained >= critical && strained >= adequate) return 'strained';

    // Besieged enclaves never read as "adequate" — siege is always at least strained
    if (ALWAYS_BESIEGED_ENCLAVES.has(enclave.id)) return 'strained';
    return 'adequate';
}

// ── Public API ──────────────────────────────────────────────────────────────

export interface EnclaveResilienceReport {
    enclaves_updated: number;
    by_enclave: Record<string, {
        resilience: number;
        supply_state: string;
        delta: number;
        isolation_turns: number;
        hardening_active: boolean;
    }>;
}

/**
 * Update enclave resilience values based on supply state.
 * Pipeline step: runs after supply-osid derivation.
 * Mutates state.enclave_resilience. Stores EnclaveResilienceEntry per enclave.
 */
export function updateEnclaveResilience(
    state: GameState,
    supplyByOsid?: SupplyStateByOsidReport | null
): EnclaveResilienceReport {
    const report: EnclaveResilienceReport = { enclaves_updated: 0, by_enclave: {} };

    if (!state.political.enclave_resilience) {
        (state as GameState & { enclave_resilience: Record<string, number | EnclaveResilienceEntry> }).political.enclave_resilience = {};
    }
    const resilience = state.political.enclave_resilience!;

    const sortedEnclaves = [...ENCLAVE_DEFINITIONS].sort((a, b) => strictCompare(a.id, b.id));

    const currentTurn = state.meta?.turn ?? 0;

    for (const enclave of sortedEnclaves) {
        let current = readEntry(resilience[enclave.id]);
        // Seed initial resilience on first encounter (turn 1 or when enclave
        // hasn't been tracked yet). Sarajevo had organized defense from day one.
        if (current.resilience === 0 && current.isolation_turns === 0 && enclave.initial_resilience) {
            current = { ...current, resilience: enclave.initial_resilience };
        }
        const supplyState = getEnclaveSupplyState(enclave, supplyByOsid);

        // Resilience doesn't grow before the enclave historically formed
        const tooEarly = enclave.resilience_start_turn != null && currentTurn < enclave.resilience_start_turn;

        let delta: number;
        let isolated: boolean;
        switch (supplyState) {
            case 'critical':
                delta = tooEarly ? 0 : RESILIENCE_GROWTH_CRITICAL;
                isolated = !tooEarly;
                break;
            case 'strained':
                delta = tooEarly ? 0 : RESILIENCE_GROWTH_STRAINED;
                isolated = !tooEarly;
                break;
            default:
                delta = -RESILIENCE_DECAY_ADEQUATE;
                isolated = false;
                break;
        }

        const config = ENCLAVE_CONFIG[enclave.id];
        const maxResilience = config?.max_resilience ?? MAX_ENCLAVE_RESILIENCE;
        const growthMult = config?.growth_mult ?? 1.0;
        const scaledDelta = delta > 0 ? delta * growthMult : delta;  // Only scale growth, not decay
        const nextResilience = Math.max(0, Math.min(maxResilience, current.resilience + scaledDelta));
        const nextIsolation = isolated ? current.isolation_turns + 1 : 0;
        const nextHardening = nextIsolation >= HARDENING_THRESHOLD;

        const entry: EnclaveResilienceEntry = {
            resilience: nextResilience,
            isolation_turns: nextIsolation,
            hardening_active: nextHardening,
        };
        resilience[enclave.id] = entry;
        report.enclaves_updated++;
        report.by_enclave[enclave.id] = {
            resilience: nextResilience,
            supply_state: supplyState,
            delta,
            isolation_turns: nextIsolation,
            hardening_active: nextHardening,
        };
    }

    return report;
}

/**
 * Get defense bonus multiplier for an OSID based on enclave resilience.
 * Base: 1.0 + resilience × 0.02 (at resilience 20: 1.40, at max 45: 1.90).
 * Hardened: × (1.0 + HARDENING_DEFENSE_BONUS) = ×1.05. Max combined: ~2.0.
 * Used in attack_resolution_osid.ts to boost defender power.
 *
 * Historically, Sarajevo's urban terrain + organized defense made it
 * 2-3× harder to assault than open terrain. Goražde's canyon terrain
 * provided similar advantage. The resilience scaling represents not just
 * fortifications but local knowledge, tunnel systems, sniping positions,
 * and determination born from siege.
 */
export function getEnclaveDefenseBonus(state: GameState, osid: string): number {
    const resilience = state.political.enclave_resilience;
    if (!resilience) return 1.0;

    for (const enclave of ENCLAVE_DEFINITIONS) {
        if (osidBelongsToEnclave(osid, enclave)) {
            const entry = readEntry(resilience[enclave.id]);
            const base = 1.0 + entry.resilience * 0.02; // At 20: 1.40, at 45: 1.90
            return entry.hardening_active ? base * (1.0 + HARDENING_DEFENSE_BONUS) : base;
        }
    }
    return 1.0;
}

// ── Enclave garrison constants ──────────────────────────────────────────────

/**
 * Fraction of OSID population that forms the enclave garrison.
 * Represents Patriotic League, TDF, police, Green Berets, and civilian volunteers.
 * Historical: Sarajevo had 30-40k fighters from ~300k population (~10-13%).
 * Other enclaves: lower mobilization rate, smaller but still significant.
 */
const ENCLAVE_GARRISON_MOBILIZATION = 0.05;

/**
 * Effectiveness of garrison fighters relative to regular brigade personnel.
 * Garrison fighters are motivated but poorly equipped/trained.
 * Regular brigade basePower ≈ personnel × 0.5 × exp × cohesion ≈ pers × 0.3.
 * Garrison: pers × GARRISON_EFFECTIVENESS ≈ pers × 0.15.
 */
const GARRISON_EFFECTIVENESS = 0.15;

/**
 * Get enclave garrison defense power for an OSID.
 * Represents organized civilian defense (TDF, Patriotic League, police, volunteers)
 * that fights alongside regular brigades in besieged enclaves.
 *
 * This is ADDED to regular defense — it's not a multiplier but raw power.
 * Scales with:
 *   - OSID population (more people = more defenders)
 *   - Enclave resilience (organized defense improves over siege)
 *   - Urban terrain (buildings, cover, knowledge of terrain)
 *
 * Historical rationale: Sarajevo's defense was never just the 4 brigades
 * of the 1st Corps. Tens of thousands of armed civilians manned barricades,
 * sniping positions, and strongpoints throughout the city. The Patriotic League
 * had ~37,000 members across BiH, concentrated in Sarajevo. TDF had organized
 * units. Police numbered ~3-5k. Even in April 1992, there were 10-15k fighters.
 *
 * @param state - Game state (for enclave resilience data)
 * @param osid - Target OSID being attacked
 * @param osidPopulation - Population of the target OSID
 * @param attackerFaction - The attacking side. The garrison is the enclave's own
 *   civilian defence, so it never fights the enclave's own army (calib2 s7,
 *   §205.4 engine fix: an RS-held Srebrenica cell, Obadi, drew the Srebrenica
 *   garrison against the ARBiH and forecast power ratio 0.15 for a lone attack).
 * @returns Raw defense power from garrison, or 0 if not in an enclave
 */
export function getEnclaveGarrisonPower(
    state: GameState,
    osid: string,
    osidPopulation: number,
    attackerFaction?: FactionId,
): number {
    const resilience = state.political.enclave_resilience;

    for (const enclave of ENCLAVE_DEFINITIONS) {
        if (osidBelongsToEnclave(osid, enclave)) {
            if (attackerFaction != null && attackerFaction === enclave.faction) return 0;
            const entry = resilience ? readEntry(resilience[enclave.id]) : readEntry(undefined);
            // At resilience 0 (no siege adaptation): garrison still forms but at base effectiveness
            // At resilience 20 (initial Sarajevo): 1.0 + 20*0.02 = 1.4× garrison effectiveness
            // At resilience 45 (max Sarajevo): 1.0 + 45*0.02 = 1.9× garrison effectiveness
            const resilienceMult = 1.0 + entry.resilience * 0.02;
            // Capital OSID gets extra garrison power — defense concentrates at the capital
            const capitalMult = (enclave.capital_osid && osid === enclave.capital_osid)
                ? CAPITAL_GARRISON_MULT : 1.0;
            return osidPopulation * ENCLAVE_GARRISON_MOBILIZATION * GARRISON_EFFECTIVENESS * resilienceMult * capitalMult;
        }
    }
    return 0;
}

/**
 * Get the enclave capital OSID for an OSID if it belongs to an enclave with a capital.
 * Used by retreat logic: retreating brigades in enclaves prefer moving toward the capital.
 * BB2 p.479: beaten units fell back concentrically toward Goražde town.
 */
export function getEnclaveCapitalOsid(osid: string): string | null {
    for (const enclave of ENCLAVE_DEFINITIONS) {
        if (osidBelongsToEnclave(osid, enclave) && enclave.capital_osid) {
            return enclave.capital_osid;
        }
    }
    return null;
}

/**
 * Check if two OSIDs belong to the same enclave.
 * Used by retreat logic: enclave brigades must not retreat outside their pocket.
 */
export function isOsidInSameEnclave(a: string, b: string): boolean {
    for (const enclave of ENCLAVE_DEFINITIONS) {
        if (osidBelongsToEnclave(a, enclave) && osidBelongsToEnclave(b, enclave)) {
            return true;
        }
    }
    return false;
}

/**
 * Check if an OSID is an enclave capital.
 * Defenders at the capital get "last stand" behavior.
 */
export function isEnclaveCapital(osid: string): boolean {
    for (const enclave of ENCLAVE_DEFINITIONS) {
        if (enclave.capital_osid === osid) return true;
    }
    return false;
}

/**
 * Get cohesion recovery bonus for a formation at an OSID based on enclave resilience.
 * Returns +1 per 10 resilience (per-enclave max: +4/turn for Sarajevo at resilience 45).
 * Used in cohesion_drift.ts to boost enclave formation recovery.
 */
export function getEnclaveCohesionRecovery(state: GameState, osid: string | undefined): number {
    if (!osid) return 0;
    const resilience = state.political.enclave_resilience;
    if (!resilience) return 0;

    for (const enclave of ENCLAVE_DEFINITIONS) {
        if (osidBelongsToEnclave(osid, enclave)) {
            const val = readResilience(resilience[enclave.id]);
            return Math.floor(val / 10); // 0, 1, 2, or 3
        }
    }
    return 0;
}

/**
 * Get per-enclave max personnel cap. Uses ENCLAVE_CONFIG if the enclave is known,
 * falls back to ENCLAVE_MAX_PERSONNEL for unknown enclaves.
 * Used by formation_spawn.ts to differentiate enclave reinforcement caps.
 */
export function getEnclaveMaxPersonnel(enclaveId: string): number {
    return ENCLAVE_CONFIG[enclaveId]?.max_personnel ?? ENCLAVE_MAX_PERSONNEL;
}

/**
 * Map an OSID to its enclave ID, or null if the OSID is not in any enclave.
 * Used by formation_spawn.ts to determine which enclave cap applies.
 */
export function getEnclaveIdForOsid(osid: string): string | null {
    for (const enclave of ENCLAVE_DEFINITIONS) {
        if (osidBelongsToEnclave(osid, enclave)) return enclave.id;
    }
    return null;
}

/**
 * Map an OSID to its full enclave definition, or null if not in any enclave.
 * Like getEnclaveIdForOsid but returns faction/capital/resilience_start_turn too —
 * needed by the contain predicate (which keys off enclave.faction).
 */
export function getEnclaveDefForOsid(osid: string): EnclaveDefinition | null {
    for (const enclave of ENCLAVE_DEFINITIONS) {
        if (osidBelongsToEnclave(osid, enclave)) return enclave;
    }
    return null;
}

// ── Contain predicate (faction-agnostic enclave-containment) ─────────────────

/**
 * `isEnclaveContainable(state, osid, besiegingFaction, supplyReach)` — the
 * unified faction-agnostic enclave-containment predicate (contain Lane 1).
 *
 * Design: docs/plans/2026-06-07-contain-enclave-faction-agnostic-design.md §1.
 *
 * Returns true when ALL of the following hold (reads ONLY existing data —
 * ENCLAVE_DEFINITIONS geometry + the already-computed BFS isolation report;
 * no new fields, no scenario tuning, no OSID override):
 *
 *   (a) `osid` belongs to an enclave whose `faction` ≠ `besiegingFaction`
 *       (faction-agnostic by construction: reads enclave.faction, takes
 *       besiegingFaction → identical path serves (RS, srebrenica_2) and
 *       (RBiH, zepce_2));
 *   (b) the enclave faction's BFS report lists THIS pocket OSID as isolated
 *       (the encirclement signal — already computed by
 *       computeSupplyReachabilityOsid, currently unread by targeting);
 *   (c) the current turn is past the enclave's `resilience_start_turn`
 *       (Žepče t30, Srebrenica/Žepa t16, Kiseljak/Lašva t40);
 *   (d) [release predicate] — for Lane 1 this is treated as NEVER-released,
 *       i.e. only (a)+(b)+(c) are evaluated. Lane A/V add the release gate.
 *
 * PURE: takes the BFS report as a parameter (no recompute, no state mutation).
 * Deterministic: no RNG, no wall-clock; set membership only.
 *
 * Lane 1 contract: this predicate is wired into NOTHING that affects sim
 * output. It feeds only the per-turn contain diagnostic (contain_diagnostic.ts).
 */
export function isEnclaveContainable(
    state: GameState,
    osid: string,
    besiegingFaction: FactionId,
    supplyReach: SupplyReachabilityOsidReport | undefined | null,
): boolean {
    // (a) OSID belongs to an enclave whose faction is NOT the besieger.
    const enclave = getEnclaveDefForOsid(osid);
    if (!enclave) return false;
    if (enclave.faction === besiegingFaction) return false;

    // (c) Past the enclave's historical formation turn (resilience_start_turn).
    //     Default 0 (always active) when unspecified.
    const currentTurn = state.meta?.turn ?? 0;
    const startTurn = enclave.resilience_start_turn ?? 0;
    if (currentTurn < startTurn) return false;

    // (b) The enclave faction's BFS report lists this OSID as isolated.
    if (!supplyReach?.factions) return false;
    const facEntry = supplyReach.factions.find((f) => f.faction_id === enclave.faction);
    if (!facEntry) return false;
    if (!facEntry.isolated_osids.includes(osid)) return false;

    // (d) Release predicate — Lane 1: never released. (a)+(b)+(c) suffice.
    return true;
}

// ── Contain-posture release predicate + contained-OSID set (contain Lane V) ──

/**
 * Turn-number BACKSTOP for the VRS contain-posture release. Once the war reaches
 * this turn, RS-vs-eastern-enclave containment is LIFTED unconditionally — even
 * if the scripted `srebrenica_falls_1995` event has not yet fired — so the bot's
 * own Krivaja-95 / organic targeting is NEVER throttled inside the historical
 * 1995 fall window. Set below the `srebrenica_falls_1995` event window floor
 * (turn_min 169, data/scenarios/events/war_1995.json) and at the `zepa_falls_1995`
 * floor (turn_min 160), so contain releases BEFORE either fall window opens.
 *
 * §6: this backstop is the guarantee that contain can only ever delay an
 * AHISTORICAL early fall, never prevent the historical one.
 */
export const CONTAIN_RELEASE_TURN_BACKSTOP = 160;

/**
 * `isEnclaveContainmentReleased(state, enclave)` — has the pivot release fired
 * for this enclave's containment? When true, the besieger is free to target the
 * enclave again (the historical fall — or freeze — proceeds through the normal
 * paths the rupture/alliance predicates key on).
 *
 * THE RELEASE IS FACTION/ENCLAVE-PAIR-AWARE (the §6 split, design §2):
 *
 * - **RBiH enclaves** (Srebrenica/Žepa/Goražde/… besieged by VRS — contain
 *   Lane V): the 1995-PIVOT release fires when EITHER (deterministic,
 *   event-preferred over turn-number):
 *     1. the scripted Srebrenica fall has fired (`event_flags.srebrenica_fell`)
 *        — the canonical pivot signal; OR
 *     2. the war has reached `CONTAIN_RELEASE_TURN_BACKSTOP` (the event-window
 *        floor) — a turn-number backstop guaranteeing release inside the fall
 *        window regardless of event timing.
 *   §6: this guarantees Srebrenica/Žepa STILL FALL and the genocide rupture
 *   STILL RECORDS. Goražde has no `*_falls_1995` event; the backstop releases
 *   it at t≥160 but it then stays held by ordinary resilience defence + the
 *   absence of any Goražde-fall op/event (historically correct).
 *
 * - **HRHB enclaves** (Žepče/Lašva/Kiseljak besieged by ARBiH — contain Lane A):
 *   the WASHINGTON-AGREEMENT release fires when
 *   `state.political.rbih_hrhb_state.washington_signed` is true. Before
 *   Washington, ARBiH contains the HVO pockets; at Washington the existing
 *   alliance/ceasefire machinery FREEZES the RBiH↔HRHB war so the pockets stay
 *   HVO-held — matching painted Oct-1995. NOT keyed on the VRS turn≥160 /
 *   srebrenica_fell backstop (that pivot is irrelevant to the Bosniak-Croat war).
 *
 * The release only LIFTS the assault suppression; it does not itself flip
 * control.
 *
 * PURE: reads only event_flags + turn + washington_signed. No mutation, no RNG,
 * no wall-clock.
 */
export function isEnclaveContainmentReleased(
    state: GameState,
    enclave: EnclaveDefinition,
): boolean {
    // HRHB enclaves (ARBiH besieger): Washington-Agreement freeze release.
    if (enclave.faction === 'HRHB') {
        return state.political?.rbih_hrhb_state?.washington_signed === true;
    }
    // RBiH enclaves (VRS besieger): 1995-pivot release (event flag OR backstop).
    const eventFlags = state.military?.event_flags ?? {};
    if (eventFlags.srebrenica_fell === true) return true;
    const turn = state.meta?.turn ?? 0;
    return turn >= CONTAIN_RELEASE_TURN_BACKSTOP;
}

/**
 * Compute the set of OSIDs that `besiegingFaction` should CONTAIN (withhold its
 * organic assault target-generation against) this turn — contain Lane V.
 *
 * An OSID is contained when `isEnclaveContainable(...)` holds (enemy enclave +
 * BFS-isolated + past resilience_start_turn) AND the 1995-pivot release has NOT
 * fired for that enclave. This is the consumer-facing set; the suppression site
 * (commander/plan.ts) drops these OSIDs from organic opportunity candidates.
 *
 * §6 SAFETY: because the release fires at the latest by t160 (the event-window
 * floor) and the historical fall is owned by the `srebrenica_falls_1995` /
 * `zepa_falls_1995` event receipts, this set is EMPTY for the eastern enclaves
 * throughout the fall window. Krivaja-95/Stupčanica-95 triggered operations are
 * chronology/AAR context only and must not become fallback fall-delivery
 * mechanics if the event receipt path misses.
 *
 * Deterministic: sorted iteration (enclave id, then OSID); set membership only.
 *
 * @returns sorted array of contained OSIDs, or `[]` when nothing is contained.
 */
export function computeContainedOsidsForFaction(
    state: GameState,
    besiegingFaction: FactionId,
    supplyReach: SupplyReachabilityOsidReport | undefined | null,
): string[] {
    if (!supplyReach?.factions) return [];

    const contained: string[] = [];
    const sortedEnclaves = [...ENCLAVE_DEFINITIONS].sort((a, b) => strictCompare(a.id, b.id));

    for (const enclave of sortedEnclaves) {
        // Only enemy enclaves are containable by this besieger.
        if (enclave.faction === besiegingFaction) continue;
        // 1995-pivot release: once fired, the enclave is no longer contained —
        // the bot is free to target it so the historical fall proceeds.
        if (isEnclaveContainmentReleased(state, enclave)) continue;

        const facEntry = supplyReach.factions.find((f) => f.faction_id === enclave.faction);
        if (!facEntry) continue;

        // Candidate OSIDs: explicit list, else the BFS-isolated members under the
        // enclave's prefixes (Sarajevo/Bihać are prefix-scoped).
        const memberOsids = enclave.osid_list ?? [];
        const candidateOsids = memberOsids.length > 0
            ? memberOsids
            : facEntry.isolated_osids.filter((osid) => osidBelongsToEnclave(osid, enclave));

        for (const osid of [...candidateOsids].sort(strictCompare)) {
            if (isEnclaveContainable(state, osid, besiegingFaction, supplyReach)) {
                contained.push(osid);
            }
        }
    }

    contained.sort(strictCompare);
    return contained;
}

/**
 * Get max enclave resilience across all enclaves for a faction.
 * Used by exhaustion system: higher enclave resilience reduces exhaustion growth.
 * Only RBiH has enclaves → only RBiH benefits.
 */
export function getMaxEnclaveResilienceForFaction(state: GameState, factionId: FactionId): number {
    const resilience = state.political.enclave_resilience;
    if (!resilience) return 0;

    let max = 0;
    for (const enclave of ENCLAVE_DEFINITIONS) {
        if (enclave.faction !== factionId) continue;
        const val = readResilience(resilience[enclave.id]);
        if (val > max) max = val;
    }
    return max;
}
