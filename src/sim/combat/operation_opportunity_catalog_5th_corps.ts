/**
 * operation_opportunity_catalog_5th_corps.ts — LANE B Phase 3 (Operation
 * Opportunity MVP): the first-content family — ARBiH 5th Corps / Bihać
 * pocket → Sana 95 exploitation opportunity.
 *
 * Family design: docs/plans/late-war-5th-corps-opportunities-design.md
 * Generic substrate: src/sim/combat/operation_opportunities.ts
 *
 * This is the MVP opportunity. It models the historical ARBiH 5th Corps
 * post-Storm/Oluja exploitation south-east into Una-Sana valley
 * (Sep–Oct 1995, BB1 pp.417, 419-420). Per the design doc:
 *
 *   - 5th Corps must be modelled as an isolated pocket family, not a generic
 *     ARBiH late-war buff.
 *   - Sana must be unlocked by THEATER, not by calendar.
 *   - Pocket survival, Storm-opened theater, corps readiness, staging access,
 *     and live enemy posture are the gating signals.
 *   - The opportunity may fail, stall, or be declined. Historical success is
 *     not forced.
 *
 * ═══════════════════════════════════════════════════════════════
 * OWNERSHIP: Single owner of the Operation Sana opportunity.
 *            The legacy scripted Sana entry in `triggered_operations.ts`
 *            was REMOVED in this same Phase 3 commit so this file is the
 *            unique owner — there is no calendar-only fallback.
 * ═══════════════════════════════════════════════════════════════
 *
 * READS:     state.meta.turn, Operation Storm event/theater truth,
 *            state.political.political_controllers,
 *            state.military.formations[*].cohesion (for enemy_weakness proxy),
 *            corps_operation_readiness for arbih_5th_corps.
 * WRITES:    Nothing — only catalog.
 * MUST NOT:  Force the historical outcome. Override controllers. Rely on a
 *            painted-target signal. Add atrocity / sensitive-history levers.
 */

import type { GameState } from '../../state/game_state.js';
import type { FormationId } from '../../state/game_state.js';
import { getPoliticalControllerOSID } from '../../state/settlement_control.js';
import type {
    AxisPredicate,
    OperationOpportunityDef,
    OpportunityAxisDef,
} from './operation_opportunities.js';
import { computeCorpsOperationReadiness } from './corps_operation_readiness.js';
import { evaluateDefenderTrajectoryWeakness } from './operation_opportunity_defender_weakness.js';
import { isPreStormWesternTheater, isWesternTheaterRuptured } from './operation_storm_theater.js';
import { getFactionLiveSupplyPressure } from './supply_condition.js';

const PRIMARY_CORPS = 'arbih_5th_corps';
const VRS_KRAJINA_DEFENDER_CORPS = 'vrs_2nd_krajina' as FormationId;
// 2026-05-22: lowered 0.40 → 0.20 per Wave 3B Wave B (forensics memo
// docs/40_reports/audits/20260522_FORENSICS_5_BLOCKED_ARBIH_OPS.md §3 sana_95).
// At n1956, vrs_2nd_krajina has corps_exhaustion=0 + 5 active subordinates;
// the composite weakness formula `0.5·collapse + 0.3·(1−readiness) + 0.2·equipWeak`
// stays sub-0.40 across the late-war window, blocking sana_95 + sana_95_follow_on
// from ever firing. The historical Aug-1995 Sana 95 launch happened under VRS
// 2nd Krajina conditions that the engine's force-quality substrate captures
// correctly in shape (per audit 20260510_FORCE_QUALITY_TRAJECTORY_REASSESSMENT.md
// — VRS w188 morale 12.6/cohesion 26.5 vs RBiH 89.5/73.6) but with a magnitude
// the predicate floor doesn't see. 0.20 is a calibrated middle ground: still
// requires meaningful trajectory weakness (well above 0), but doesn't demand
// the 40% collapse-susceptibility number that the current substrate can never
// produce. Re-tune empirically against painted Oct 1995 once 188w deltas land.
const SANA_DEFENDER_WEAKNESS_FLOOR = 0.20;

// ─── Staging anchors (5th Corps holds these throughout the pocket arc) ──────
const STAGING_BIHAC = 'op:bihac:bihac_2';
const STAGING_KRUPA_OTOKA = 'op:bosanska_krupa:otoka_2';
// ivanjska_2 is adjacent to donji_dubovik_2. The Krupa axis captures it
// three turns before donji_dubovik_2 in the measured run, allowing the
// dedicated 506th/517th to march toward the Sanski corridor sooner.
const STAGING_IVANJSKA = 'op:bosanska_krupa:ivanjska_2';

// ─── Sana objectives (BB1 pp.417, 419-420; identical roster to legacy
//     scripted Sana in triggered_operations.ts so painted-truth comparison
//     remains apples-to-apples). ────────────────────────────────────────────
// Bosanski Novi Krupa-axis extension (panel-GO 2026-06-11, re-floor 651→658):
// Appends krslje_2 and matavazi_2 to the sana_krupa axis objectives.
// Both OSIDs had no catalog op owner. They are directly adjacent to donji_dubovik_2
// (confirmed from operational_contact_graph.json edges:
//   donji_dubovik_2 adj krslje_2: YES, donji_dubovik_2 adj matavazi_2: YES,
//   krslje_2 adj matavazi_2: YES). The Krupa axis captures donji_dubovik_2 giving
// a live front edge into Bosanski Novi territory. Historical: 5th Corps swept the
// Una-Sana valley to Bosanski Novi by ~10 Oct 1995 (BB1 p.420); krslje_2 and
// matavazi_2 are the strip between Bosanska Krupa and Bosanski Novi that passed to
// Federation control. oct1995 painted=RBiH. §6 risk: none (western).
// Proposal: docs/40_reports/proposals/20260611_western_krajina_next_levers.md §B.
const KRUPA_VALLEY_OBJECTIVES = [
    'op:bosanska_krupa:ivanjska_2',
    'op:bosanska_krupa:arapusa_2',
    'op:bosanska_krupa:donji_dubovik_2',
    // Calibration 2026-11-06: Vranjska, Jasenica, Gornja Suvaja and Krnjeusa moved to the
    // 505th Veliki Badic axis (below). The 505th took Veliki Badic at t180 and then stood
    // idle to t188, while this serial axis reached the Bosanski Novi strip only at t187-188.
    // Bosanski Novi extension — adjacent to donji_dubovik_2 (live axis terminus):
    // calib2 oct1995 W2 (rulings §287.4; orchestrator order 2026-12-06): calibration assumption (owner directive
    // 2026-11-05), not a sourced roster. Matavaži before Krslje so the walk ends on Krslje,
    // which borders Budimlić Japra; the axis then turns into the Sanski Most valley instead
    // of standing idle from t181 (all graph-adjacent: donji_dubovik_2 - matavazi_2 - krslje_2 -
    // budimlic_japra_2 - stari_majdan - sanski_most_2). Cells another axis takes first are
    // skipped as friendly.
    'op:bosanski_novi:matavazi_2', // adj donji_dubovik_2 ✓
    'op:bosanski_novi:krslje_2',   // adj donji_dubovik_2 + matavazi_2 ✓
    'op:sanski_most:budimlic_japra_2', // adj krslje_2 ✓
    'op:sanski_most:stari_majdan',     // adj budimlic_japra_2 ✓
    'op:sanski_most:sanski_most_2',    // adj stari_majdan ✓
];

// R15 (2026-05-25): removed trubar from the sequence — trubar is NOT adjacent
// to vrtoce (confirmed from operational_contact_graph.json), so the prior chain
// orasac_2 → trubar → vrtoce was geometrically broken. When trubar took 3
// consecutive failed attacks MAX_CONSECUTIVE_FAILURES_ON_CURRENT skip fired,
// jumping the objective to vrtoce while trubar was still RS; brigades at
// orasac_2 then attacked trubar as an intermediate, accumulating spurious vrtoce
// failure counts and stalling the axis before the Petrovac cluster could be
// reached. Fix: vrtoce placed directly after orasac_2 (orasac_2→vrtoce IS
// adjacent). Trubar is therefore not restored between Orašac and Vrtoče; its
// lawful cleanup placement is the direct Vodjenica-adjacent tail below.
// Krnjeusa is explicit on the
// sana_krupa flank because the 188w closeout proved consolidation can leave it
// as an undefended RS island after gornja_suvaja/jasenica_2 fall. Verified
// Petrovac corridor adjacency chain (all ✓):
//   orasac_2 → vrtoce → prkosi → vodjenica → kolonic_2 →
//   bosanski_petrovac_2 → dobro_selo_2 → jasenovac_2
// 2026-06-11 (panel-GO Ključ re-root, +2 OSID 649→651): the interior-3 Ključ
// OSIDs (hadzici/kljuc_2/krasulje_2) are appended here as a direct extension of
// the Petrovac axis (jasenovac_2 → hadzici is a 17-segment border, 1 hop).
// Historical basis (ICTY / BB1 Ch.91-93): Ključ fell 17 Sep 1995 to the 5th
// Corps 501st+510th advancing FROM Bosanski Petrovac (south), not from the
// Sanski Most belt (2-3 hops via jelasinovci, used by the depleted 506th/517th).
// Candidate: preserve the n25-matching approach cells on a disjoint-roster
// consolidation axis while the 501st+510th take the shorter Petrovac pursuit.
const BIHAC_PETROVAC_OBJECTIVES = [
    'op:bihac:ripac',
    'op:bihac:racic',
    'op:bosanski_petrovac:vrtoce',
    'op:bosanski_petrovac:dobro_selo_2',
    'op:bosanski_petrovac:bosanski_petrovac_2',
    'op:bosanski_petrovac:kolonic_2',
    // calib2 oct1995 part 4, bundle X (§230): calibration assumption (owner directive 2026-11-05),
    // not a sourced roster. After the 510th's Dobro Selo hand-off, the 501st reaches Kolonić at t183
    // and stands idle at the t184 stand-down, as the cells behind it fall to the 510th. Trubar
    // (adj kolonic_2 ✓; on the approach axis tail, which reaches it after the cap) is its next cell.
    'op:bihac:trubar',
    'op:bosanski_petrovac:jasenovac_2',
    // Ključ interior extension — Petrovac axis (1-hop from jasenovac_2):
    'op:kljuc:hadzici',
    'op:kljuc:kljuc_2',
    'op:kljuc:krasulje_2',
];

// calib2 oct1995 A (ruling §291 A): calibration assumption (owner directive 2026-11-05), not a
// sourced roster. Vrtoče, Prkosi and Vođenica come before Orašac: on the line Prkosi became
// current only at t184 with Orašac ahead of it. Contiguous walk (all adjacent in the operational
// contact graph): racic → vrtoce → prkosi → vodjenica → trubar → orasac_2.
const BIHAC_PETROVAC_APPROACH_OBJECTIVES = [
    'op:bihac:ripac',
    'op:bihac:racic',
    'op:bosanski_petrovac:vrtoce',
    'op:bosanski_petrovac:prkosi',
    'op:bosanski_petrovac:vodjenica',
    // Bounded cleanup tail. This is a model objective, not a claim that these
    // axis brigades historically captured the represented settlement.
    'op:bihac:trubar', // adj vodjenica ✓
    'op:bihac:orasac_2', // adj trubar ✓
];

// Owner-approved 510th-only post-Ključ handoff. This is a model of the sourced west-Sana
// push, not a claim that the 510th individually captured each represented settlement.
// The path is contiguous in the operational contact graph (430 geometry evidence).
// Calibration 2026-11-06: Ilidza before Kljevci (sanica_2 adj ilidza_2 ✓, ilidza_2 adj
// kljevci ✓, kljevci adj sanski_most_2 ✓, sanski_most_2 adj ostra_luka ✓). The 510th reached
// Sanica at t187 and took Kljevci at t188 while the 506th stalled on Ilidza alone; the 517th
// (Jelasinovci, adj kljevci) still has Kljevci next on its own axis.
// Calibration 2026-12-06 (Oct 1995, §230): calibration assumption (owner directive
// 2026-11-05), not a sourced roster. The 510th now leaves the Petrovac axis at Dobro Selo
// and walks the Ključ tail itself (dobro_selo_2 adj jasenovac_2 ✓, jasenovac_2 adj hadzici ✓,
// hadzici adj kljuc_2 ✓, kljuc_2 adj krasulje_2 ✓, krasulje_2 adj sanica_2 ✓) while the 501st
// keeps Bosanski Petrovac. Before this, the Petrovac axis held both brigades and stood at
// Jasenovac at the ceasefire, so the Kljuc gate never opened.
const WEST_SANA_HANDOFF_OBJECTIVES = [
    'op:bosanski_petrovac:jasenovac_2',
    'op:kljuc:hadzici',
    'op:kljuc:kljuc_2',
    'op:kljuc:krasulje_2',
    'op:kljuc:sanica_2',
    'op:sanski_most:ilidza_2',
    'op:sanski_most:kljevci',
    'op:sanski_most:sanski_most_2',
    'op:sanski_most:ostra_luka',
];

// 2026-06-07: re-ordered into a single verified front-edge adjacency walk
// rooted at the Krupa-axis corridor (ivanjska_2). Every step below is adjacent to
// its predecessor per data/derived/operational/operational_contact_graph.json
// (validated walk: ivanjska_2 → donji_dubovik_2 → budimlic_japra_2 → lusci_palanka_2 →
// jelasinovci → skucani_vakuf_2 → stari_majdan → sanski_most_2 → ostra_luka →
// ilidza_2 → kljevci → sanica_2 → hadzici → kljuc_2 → krasulje_2). The prior
// order opened with lusci_palanka_2 then jumped to non-adjacent sanski_most_2,
// which stalled the chain on a broken intermediate link. A contiguous walk lets
// the axis advance one front-edge hop per capture without spurious skip-fires.
// jelasinovci is taken EARLY (right after lusci_palanka_2, both adjacent) rather
// than late: in the first lever-(b) run it was the last Sanski-Most objective
// and got stranded as a 1-OSID RS island once the axis fanned past it into the
// town center, tripping a disconnected_sector_territory critical on
// vrs_1st_krajina:2. Pulling it forward keeps the captured belt contiguous.
// 2026-08-11: hadzici/kljuc_2/krasulje_2 RESTORED here (additive, not removed
// from BIHAC_PETROVAC_OBJECTIVES). The panel-GO 2026-06-11 re-route moved
// them onto the Bihać-Petrovac axis alone, citing 501st+510th historically
// advancing on Ključ from the south (BB1). Under this session's launch
// timing (op fires t175, not the earlier calibration context the re-root
// was tuned against), that axis is saturated — 5 brigades sequentially
// walking Bihać(3)+Krupa-tail+all of Petrovac(7) before ever reaching
// Ključ — and never gets there by t188 (confirmed via operation_diagnostics
// trace, n201: still on bosanski_petrovac_2/kljevci at the final turn).
// This axis (506th/517th, dedicated fresh brigades, no shared-roster
// recovery-phase exhaustion) finishes its own 10-objective Sanski Most list
// with turns to spare in the same run. Appending the verified adjacency
// tail here (per the walk documented above: ...kljevci → sanica_2 →
// hadzici → kljuc_2 → krasulje_2) gives Ključ a second, faster path without
// touching the historically-cited axis at all — whichever axis's combat
// tempo actually reaches it first captures it; the other's copy is filtered
// as friendly-controlled once taken (spawnCorpsOperationFromOpportunity).
// Calibration 2026-12-06 (Oct 1995, bundle T, §230): calibration assumption (owner directive
// 2026-11-05), not a sourced roster. The Sanski Most axis gets its own road. Before this it walked
// the Krupa axis's cells (ivanjska_2, donji_dubovik_2, budimlic_japra_2, stari_majdan, sanski_most_2).
// The Krupa lead took each cell and moved in, while this axis attacked from the cell behind and
// spent two turns moving after each capture, one cell per three turns. At the t184 ceasefire cap it
// stood on lusci_palanka_2. The Krupa axis keeps those cells. Walk (contact graph): bosanska_krupa adj
// vranjska_2 ✓, adj jasenica_2 ✓, adj lusci_palanka_2 ✓, adj skucani_vakuf_2 ✓, adj sanski_most_2 ✓,
// adj ilidza_2 ✓, adj kljevci ✓, adj sanica_2 ✓, adj hadzici ✓, adj kljuc_2 ✓, adj krasulje_2 ✓.
// Staging otoka_2 is adjacent to the gateway. Cells another axis takes first are skipped.
const SANSKI_KLJUC_OBJECTIVES = [
    'op:bosanska_krupa:ivanjska_2',
    'op:bosanska_krupa:vranjska_2',
    'op:bosanska_krupa:jasenica_2',
    'op:sanski_most:lusci_palanka_2',
    'op:sanski_most:skucani_vakuf_2',
    'op:sanski_most:sanski_most_2',
    'op:sanski_most:ilidza_2',
    'op:sanski_most:kljevci',
    'op:kljuc:sanica_2',
    'op:kljuc:hadzici',
    'op:kljuc:kljuc_2',
    'op:kljuc:krasulje_2',
];

/** Sana pocket-survival anchors. If any one is RS-controlled, the pocket
 *  has structurally collapsed and the opportunity should not surface. */
const POCKET_SURVIVAL_OSIDS: readonly string[] = [
    STAGING_BIHAC,
    'op:bihac:bihac_3',
    'op:cazin:cazin_2',
    'op:bosanska_krupa:bosanska_krupa_2',
    STAGING_KRUPA_OTOKA,
];

/** Petrovac/Sanski/Ključ approach OSIDs — used as the enemy_weakness proxy. */
const VRS_HELD_TARGETS_FOR_WEAKNESS: readonly string[] = [
    'op:bosanski_petrovac:bosanski_petrovac_2',
    'op:bosanski_petrovac:vrtoce',
    'op:sanski_most:sanski_most_2',
    'op:kljuc:kljuc_2',
];

// ─── Axis definitions. Initial Sana owns all reachable breakthrough axes,
//     including the interior Sanski Most + Ključ liberation as its third axis
//     (staged on the Krupa axis, front-edge-gated until that axis captures its
//     approach). The redundant `sana_95_follow_on` duplicate of
//     this axis was retired 2026-06-08 (#284, owner-approved): it was a latent
//     corridor-gated copy that never surfaced once the third axis folded the
//     interior into the initial op.
const SANA_AXES: readonly OpportunityAxisDef[] = [
    {
        axis_id: 'sana_krupa',
        name: 'Krupa Una Valley',
        corps: PRIMARY_CORPS,
        // Ključ-first candidate: 503rd replaces the historically Petrovac-bound
        // 510th on Krupa, preserving the Krupa axis's three-brigade mass.
        brigades: [
            'arbih_511th_slavna_mountain' as FormationId,
            'arbih_505th_vitezka_mountain' as FormationId,
            'arbih_503rd_slavna_mountain' as FormationId,
        ],
        objectives: KRUPA_VALLEY_OBJECTIVES,
        staging_osid: STAGING_KRUPA_OTOKA,
    },
    {
        axis_id: 'sana_veliki_badic_505th',
        name: 'Veliki Badić Cleanup (505th handoff)',
        corps: PRIMARY_CORPS,
        // Intentionally empty at launch: the already-admitted 505th remains on
        // the three-brigade Krupa axis until this exact Operation Sana instance
        // owns and still holds Ivanjska. This modeled detachment does not claim
        // that the 505th was the historical captor of Veliki Badić.
        brigades: [],
        objectives: [
            'op:bosanska_krupa:veliki_badic',
            'op:bosanska_krupa:gornja_suvaja', // adj veliki_badic ✓
            'op:bosanski_petrovac:krnjeusa',   // adj gornja_suvaja ✓
            'op:bosanska_krupa:jasenica_2',    // adj krnjeusa ✓
            'op:bosanska_krupa:vranjska_2',    // adj jasenica_2 ✓
        ],
        staging_osid: STAGING_IVANJSKA,
        preserve_objective_sequence: true,
        phase_gate: {
            main_axis_id: 'sana_krupa',
            requires_operation_captures: ['op:bosanska_krupa:ivanjska_2'],
            handoff: {
                brigade_id: 'arbih_505th_vitezka_mountain' as FormationId,
                source_axis_id: 'sana_krupa',
            },
        },
    },
    {
        axis_id: 'sana_veliki_badic_503rd_late',
        name: 'Veliki Badić Late 503rd (modeled, post-Gornja Suvaja)',
        corps: PRIMARY_CORPS,
        // MODELED late allocation only: the 503rd may detach after the main axis
        // captures Gornja Suvaja. This does not claim the 503rd was the historical
        // captor of Veliki Badić.
        brigades: [],
        objectives: ['op:bosanska_krupa:veliki_badic'],
        staging_osid: STAGING_IVANJSKA,
        preserve_objective_sequence: true,
        phase_gate: {
            main_axis_id: 'sana_krupa',
            requires_operation_captures: ['op:bosanska_krupa:gornja_suvaja'],
            handoff: {
                brigade_id: 'arbih_503rd_slavna_mountain' as FormationId,
                source_axis_id: 'sana_krupa',
            },
        },
    },
    {
        axis_id: 'sana_bihac_petrovac',
        name: 'Bihać–Petrovac Corridor',
        corps: PRIMARY_CORPS,
        // Ključ-first candidate: BB1 p.419 Petrovac pursuit roster is 501st +
        // 510th. The remaining eligible Petrovac participants retain the
        // matching approach cells on the separate axis below.
        brigades: [
            'arbih_501st_slavna_mountain' as FormationId,
            'arbih_510th_bosnian_liberation' as FormationId,
        ],
        objectives: BIHAC_PETROVAC_OBJECTIVES,
        staging_osid: STAGING_BIHAC,
        // calib2 oct1995 part 6 (§315): calibration assumption (owner directive 2026-11-05), not a
        // sourced roster. On a costly capture (Račić, t179) the 510th follows the 501st in instead of
        // marching two turns behind. Read only while LEAD_AXIS_SUPPORT_ON_COSTLY is on.
        support_moves_on_costly: true,
    },
    {
        axis_id: 'sana_west_sana_510th',
        name: 'West Sana Push (510th handoff)',
        corps: PRIMARY_CORPS,
        // Intentionally empty at launch: phase_gate.handoff transfers the already-admitted
        // 510th from the Petrovac/Ključ source axis only after that exact operation owns and
        // still holds the Dobro Selo capture (Kljuc until 2026-12-06, §230). The 501st remains
        // on the source axis.
        brigades: [],
        objectives: WEST_SANA_HANDOFF_OBJECTIVES,
        staging_osid: 'op:bosanski_petrovac:dobro_selo_2',
        preserve_objective_sequence: true,
        phase_gate: {
            main_axis_id: 'sana_bihac_petrovac',
            requires_operation_captures: ['op:bosanski_petrovac:dobro_selo_2'],
            handoff: {
                brigade_id: 'arbih_510th_bosnian_liberation' as FormationId,
                source_axis_id: 'sana_bihac_petrovac',
            },
        },
    },
    {
        axis_id: 'sana_bihac_petrovac_approach',
        name: 'Bihać–Petrovac Approach Consolidation',
        corps: PRIMARY_CORPS,
        brigades: [
            'arbih_502nd_vitezka_mountain' as FormationId,
            'arbih_504th_cazin_light' as FormationId,
            'hvo_101st_bihac' as FormationId,
        ],
        objectives: BIHAC_PETROVAC_APPROACH_OBJECTIVES,
        staging_osid: STAGING_BIHAC,
        // calib2 oct1995 part 6 (§300.4): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. Ripac is objective 0 of this axis and of the Petrovac main axis; when
        // the main axis's lead takes it, this axis moves in instead of marching two turns behind.
        // Read only while TRAILING_AXIS_MOVE_IN is on.
        move_in_on_shared_capture: true,
    },
    {
        // Calibration 2026-12-07 (Oct 1995, part 7, O2, §230/§319): calibration assumption (owner
        // directive 2026-11-05), not a sourced roster. The 15th Bihać falls back into Orašac from Račić
        // at t179 and nothing attacks it after that: the approach axis walks Prkosi and Vodjenica. In
        // history the 511th stands outside the operation at Bihać and Brekovica t175-t181. Here it takes
        // Račić and then Orašac. It is listed after the Krupa axis, so where Krupa admits it
        // (improvising) exclusive rosters keep it there and this axis stays empty.
        // Variant O2b: the axis starts at Račić and keeps its sequence, so the 511th waits for a lawful
        // approach (Ripac, taken by the Petrovac lead) instead of joining the Ripac and Račić battles.
        // With it as a fourth attacker Račić resolved as a plain victory at t179 (O2), so neither the
        // decisive follow nor the costly support moved the 510th in and the Ključ chain was lost.
        // Walk: racic adj orasac_2 ✓.
        axis_id: 'sana_bihac_orasac_511th',
        name: 'Orašac (511th)',
        corps: PRIMARY_CORPS,
        brigades: [
            'arbih_511th_slavna_mountain' as FormationId,
        ],
        objectives: [
            'op:bihac:racic',
            'op:bihac:orasac_2',
        ],
        staging_osid: STAGING_BIHAC,
        preserve_objective_sequence: true,
    },
    {
        // Calibration 2026-12-06 (Oct 1995, §230/§297): calibration assumption (owner
        // directive 2026-11-05), not a sourced roster. A second, eastern road to Petrovac
        // for brigades standing on the Krupa line at the t175 spawn. There the sole-defender
        // gate turns them away from the Bihać-staged axes (otoka_2 and jezerski_2 are not
        // their staging or approach cells); on this axis otoka_2 is the staging cell and
        // jezerski_2 touches veliki_badic, so they are admitted. Placed after the approach
        // axis so brigades the earlier axes draw stay there. Walk: veliki_badic adj
        // gornja_suvaja ✓, adj krnjeusa ✓, adj vrtoce ✓, adj dobro_selo_2 ✓, adj
        // bosanski_petrovac_2 ✓, adj kolonic_2 ✓. Cells other axes take first are skipped.
        axis_id: 'sana_petrovac_east_krupa_line',
        name: 'Petrovac East Road (Krupa line)',
        corps: PRIMARY_CORPS,
        brigades: [
            'arbih_501st_slavna_mountain' as FormationId,
            'arbih_504th_cazin_light' as FormationId,
            'arbih_502nd_vitezka_mountain' as FormationId,
        ],
        objectives: [
            'op:bosanska_krupa:veliki_badic',
            'op:bosanska_krupa:gornja_suvaja',
            'op:bosanski_petrovac:krnjeusa',
            'op:bosanski_petrovac:vrtoce',
            'op:bosanski_petrovac:dobro_selo_2',
            'op:bosanski_petrovac:bosanski_petrovac_2',
            'op:bosanski_petrovac:kolonic_2',
        ],
        staging_osid: STAGING_KRUPA_OTOKA,
        preserve_objective_sequence: true,
    },
    {
        // 2026-06-07 (Sana follow-on timing fix — lever (b)): the Sanski Most +
        // Ključ interior is folded into the INITIAL Sana op as a third axis so it
        // launches with the op at w175 instead of being corridor-gated into a
        // separate follow-on that only reached execution ~w184 with the shared
        // 5th Corps brigades already in recovery (→ 2/13). Root cause proven in
        // 188w n2: the follow-on's 9-brigade roster was 7 of the SAME line
        // brigades that captured Krupa+Petrovac; by the time the corridor opened
        // they were recovery-phase exhausted, so pulling planning_duration 3→1
        // (execution t186→t184) still delivered only 2/13.
        //
        // This third axis instead commits the TWO 5th Corps brigades NOT used by
        // the initial Krupa (3) / Bihać-Petrovac (5) axes — 506th + 517th — so it
        // fights at full strength. 5th Corps holds exactly 10 line brigades; 8 are
        // on the two working axes (16/16), leaving 506th/517th free. The axis
        // candidate stages at friendly otoka_2 and opens on hostile ivanjska_2,
        // which is also the Krupa axis's gateway objective. Once either axis
        // captures that shared cell, the other advances through the verified
        // contiguous adjacency walk (SANSKI_KLJUC_OBJECTIVES) without ever
        // entering a recovery break, because it lives inside the one
        // continuously-active Sana op. No global threshold, no combat math,
        // and no corridor predicate touched. Historical mass: the
        // 5th Corps committed its operational groups en masse Sep-Oct 1995
        // (Ključ ~17 Sep, Sanski Most ~10 Oct; BB1 pp.417, 419-420).
        axis_id: 'sana_sanski_most_kljuc',
        name: 'Sanski Most + Ključ Liberation',
        corps: PRIMARY_CORPS,
        brigades: [
            'arbih_506th_mountain' as FormationId,
            'arbih_517th_light' as FormationId,
        ],
        objectives: SANSKI_KLJUC_OBJECTIVES,
        staging_osid: STAGING_KRUPA_OTOKA,
        preserve_objective_sequence: true,
        // calib2 oct1995 part 6 (§300.4): calibration assumption (owner directive 2026-11-05),
        // not a sourced roster. Ivanjska is the gateway of this axis and of the Krupa axis; when the
        // Krupa lead takes it, this axis moves in instead of marching two turns behind.
        // Read only while TRAILING_AXIS_MOVE_IN is on.
        move_in_on_shared_capture: true,
    },
    {
        // Calibration assumption (oct1995): once Sanski Most is taken (was Lušci Palanka until
        // calibration stage 2 W2) the two brigades of
        // the Sanski Most axis split. The 506th keeps the town walk; the 517th turns east
        // along Jelašinovci - Kljevci - Ilidža (a contiguous graph walk). Measured: on one
        // axis the pair moves together and Ilidža falls one week after the oct1995 checkpoint.
        // The split itself is a model choice, not a sourced order.
        axis_id: 'sana_jelasinovci_517th',
        name: 'Jelašinovci - Ilidža (517th split)',
        corps: PRIMARY_CORPS,
        brigades: [],
        objectives: [
            // Bundle T (§230, calibration assumption): the split turns to Sanica first, so it does
            // not walk the main axis's next cells (ilidza_2, kljevci). jelasinovci adj sanica_2 ✓,
            // adj kljevci ✓ (kljevci adj ilidza_2 ✓).
            'op:sanski_most:jelasinovci',
            'op:kljuc:sanica_2',
            'op:sanski_most:kljevci',
            'op:sanski_most:ilidza_2',
        ],
        preserve_objective_sequence: true,
        phase_gate: {
            main_axis_id: 'sana_sanski_most_kljuc',
            // Calibration stage 2 W2: the 517th splits off only after the town falls, so the
            // 506th does not walk into Sanski Most alone (5th Corps took it 10 Oct 1995, BB1 p.428).
            requires_operation_captures: ['op:sanski_most:sanski_most_2'],
            handoff: {
                brigade_id: 'arbih_517th_light' as FormationId,
                source_axis_id: 'sana_sanski_most_kljuc',
            },
        },
    },
];

// ─── Predicates (read live state only) ──────────────────────────────────────

/** date_window: late summer / autumn 1995. Wide enough that delay is meaningful. */
const dateWindowSana: AxisPredicate = (_state, turn) => {
    const min = 175;
    const max = 200;
    if (turn < min) return { green: false, reason: 'late-summer 1995 window not yet open' };
    if (turn > max) return { green: false, reason: 'autumn 1995 exploitation window has closed' };
    return { green: true, reason: 'within Aug–Oct 1995 exploitation window' };
};

/** alliance_context: Operation Storm event has opened the HV/HVO western theater. */
const allianceContextSana: AxisPredicate = (state) => {
    if (isWesternTheaterRuptured(state)) {
        return { green: true, reason: 'Operation Storm has opened the western theater' };
    }
    return { green: false, reason: 'western theater not yet opened (Operation Storm pending)' };
};

/** staging_access: 5th Corps still holds Bihać pocket staging anchors (pocket survived). */
const stagingAccessSana: AxisPredicate = (state) => {
    for (const osid of POCKET_SURVIVAL_OSIDS) {
        const ctrl = getPoliticalControllerOSID(state, osid, undefined);
        if (ctrl !== null && ctrl !== 'RBiH') {
            return { green: false, reason: 'Bihać pocket integrity has broken (anchor lost)' };
        }
    }
    return { green: true, reason: 'Bihać pocket staging anchors held by 5th Corps' };
};

/** corps_readiness: 5th Corps operation_readiness clears the soft floor. */
const SANA_READINESS_FLOOR = 0.40;
const corpsReadinessSana: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[PRIMARY_CORPS]) {
        return { green: false, reason: '5th Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, PRIMARY_CORPS);
    if (traits.operation_readiness < SANA_READINESS_FLOOR) {
        return {
            green: false,
            reason: '5th Corps operational readiness below threshold for an exploitation push',
        };
    }
    return {
        green: true,
        reason: '5th Corps operational readiness sufficient for an exploitation push',
    };
};

/** enemy_weakness: VRS Krajina still holds the operational targets but the
 *  front exists — at least one Petrovac/Sanski/Ključ anchor is RS-controlled
 *  (something to liberate) AND at least one is RBiH-controlled (front exists). */
const enemyWeaknessSana: AxisPredicate = (state, turn) => {
    let rs = 0;
    let rbih = 0;
    for (const osid of VRS_HELD_TARGETS_FOR_WEAKNESS) {
        const ctrl = getPoliticalControllerOSID(state, osid, undefined);
        if (ctrl === 'RS') rs++;
        else if (ctrl === 'RBiH') rbih++;
    }
    if (rs === 0) {
        return { green: false, reason: 'no operational targets remain in enemy hands' };
    }
    const trajectory = evaluateDefenderTrajectoryWeakness(state, {
        defenderCorpsId: VRS_KRAJINA_DEFENDER_CORPS,
        defenderFaction: 'RS',
        currentTurn: turn,
        weaknessFloor: SANA_DEFENDER_WEAKNESS_FLOOR,
        label: 'VRS Krajina',
    });
    if (trajectory.available) {
        return { green: trajectory.green, reason: trajectory.reason };
    }
    return {
        green: true,
        reason: 'enemy western posture stretched — exploitation targets still in enemy hands',
    };
};

/** logistics: optional. 5th Corps faction supply pressure not in the bottom band. */
const logisticsSana: AxisPredicate = (state) => {
    const pressure = getFactionLiveSupplyPressure(state, 'RBiH');
    if (pressure >= 90) {
        return { green: false, reason: 'RBiH supply pressure critical for Sana logistics' };
    }
    return { green: true, reason: 'RBiH supply pressure within acceptable band' };
};

/** commander_confidence: optional. Soft check that 5th Corps has a commander state. */
const commanderConfidenceSana: AxisPredicate = (state) => {
    const cs = state.military.corps_command?.[PRIMARY_CORPS]?.commander_state;
    if (!cs) {
        return { green: false, reason: 'no 5th Corps commander state available' };
    }
    return { green: true, reason: '5th Corps commander state present' };
};

/** Always-green stub for axes the family marks n_a. Predicates must exist
 *  per evaluator contract; n_a mode skips the result. */
const alwaysGreen: AxisPredicate = () => ({ green: true, reason: 'not applicable for this family' });

// ─── Catalog entry ──────────────────────────────────────────────────────────

export const SANA_95_OPPORTUNITY: OperationOpportunityDef = {
    opportunity_id: 'sana_95',
    // ANCHOR-GARRISON (rulings §161): the set stagingAccessSana requires held.
    pocket_survival_osids: POCKET_SURVIVAL_OSIDS,
    name: 'Operation Sana',
    tier: 'T1',
    faction: 'RBiH',
    primary_corps: PRIMARY_CORPS,
    family: 'fifth_corps',
    axes: SANA_AXES,
    staging_osid: STAGING_BIHAC,
    planning_duration: 5,
    min_attack_outcome: 'repulsed',
    // Calibration 2026-12-06 (Oct 1995, §230): calibration assumption (owner directive
    // 2026-11-05), not a sourced roster. A decisive breach pulls one supporting brigade of the
    // same axis into the taken cell, so followers stop trailing two turns per hop.
    coordinated_advance: true,
    citations: [
        'BB1 pp.417, 419-420 — Sana 95 mission, operational groups, rapid Petrovac/Kljuc/Krupa gains',
        'docs/plans/late-war-5th-corps-opportunities-design.md §4.7 (Sana 95)',
    ],
    historical_exit_class: 'partial_success',
    prerequisites: {
        date_window: 'required',
        political_authorization: 'n_a',
        corps_readiness: 'required',
        logistics: 'optional',
        staging_access: 'required',
        weather_season: 'n_a',
        commander_confidence: 'optional',
        enemy_weakness: 'required',
        alliance_context: 'required',
        force_quality: 'n_a',                    // LANE E: Sana already has commander_confidence as optional partner
        min_optional_axes: 1,
    },
    evaluators: {
        date_window: dateWindowSana,
        political_authorization: alwaysGreen,
        corps_readiness: corpsReadinessSana,
        logistics: logisticsSana,
        staging_access: stagingAccessSana,
        weather_season: alwaysGreen,
        commander_confidence: commanderConfidenceSana,
        enemy_weakness: enemyWeaknessSana,
        alliance_context: allianceContextSana,
        force_quality: alwaysGreen,
    },
    staff_recommendation: 'approve',
};

// NOTE (#284, 2026-06-08, owner-approved): the redundant
// `SANA_95_FOLLOW_ON_OPPORTUNITY` was retired here. It was a latent
// corridor-gated duplicate of the interior Sanski Most + Ključ axis that
// `sana_95` carries as its third axis (`sana_sanski_most_kljuc`). The 2026-06-08
// retirement was territory-flat in its then-current 188w comparison. The axis
// now stages at ivanjska_2 to support the late Sanski Most advance.

// ═════════════════════════════════════════════════════════════════════════════
// Operation Tigar-Sloboda 94 — LANE C Phase 2.
//
// Family doc §4.1. Citation: BB2 pp.532-534, 541, 555.
//
// Historical anchor: 7-10 July 1994, Atif Dudaković's 5th Corps mounts a
// deception-and-thrust against APWB armed formations along the Cazin southern
// flank. Real-world arc: mid-Jan 1994 Skokovi → 16 Feb APWB+VRS counterattack
// (5th Corps "near critical") → 2-22 June 5th Corps advance to Pecigrad
// outskirts → 7-10 July deception → 4 Aug Pecigrad falls. Captured ~3000
// small arms + 200,000 rounds.
//
// Engine framing — pure military: APWB armed formations on the Cazin southern
// flank. The 21-22 Aug 1994 refugee column is OUT OF SCOPE here (Phase 3 AMBER
// territory, not this T1 surface).
//
// Substrate primitive consumed: `targets_friendly_overrides`. APWB rides as
// RS-aligned auxiliary per late-war design §10; the southern Cazin OSIDs
// painted RBiH in jan1993 are in APWB control during this arc, so the
// override exempts them from the friendly-controller filter at the
// `buildCorpsOperation` seam (scope-restricted to T1 + family `fifth_corps`).
// ═════════════════════════════════════════════════════════════════════════════

const TIGAR_DATE_MIN = 113;
const TIGAR_DATE_MAX = 122;
const TIGAR_READINESS_FLOOR = 0.30;
const TIGAR_LOGISTICS_PRESSURE_CEILING = 95;

/** Cazin southern-flank objectives toward the historical Pecigrad approach.
 *  All four are painted RBiH in jan1993 baseline (lines 169-172 of
 *  data/source/calibration/painted_control_jan1993.json) yet historically sit
 *  inside the APWB-held southern Cazin pocket during the Tigar-Sloboda arc.
 *  All four are present in data/derived/operational/operational_contact_graph.json
 *  and form a connected approach via the contact graph. */
const TIGAR_SLOBODA_OBJECTIVES: readonly string[] = [
    'op:cazin:coralici',     // Northern flank toward Velika Kladuša (adjacent to cazin_2, mutnik_2, vejinac_2, zboriste_2)
    'op:cazin:liskovac_2',   // Mid-flank approach (adjacent to coralici, mutnik_2, sturlic_2, vejinac_2)
    'op:cazin:mutnik_2',     // Southern flank toward Pecigrad (adjacent to coralici, sturlic_2, liskovac_2)
    'op:cazin:sturlic_2',    // Šturlić — historical anchor of the Pecigrad approach (adjacent to mutnik_2, liskovac_2, vejinac_2)
];

/** Bihać pocket survival anchors for Tigar-Sloboda (subset of the Sana set —
 *  same architectural meaning: if any one is RS-controlled, the pocket has
 *  structurally collapsed and the opportunity should not surface). */
const TIGAR_POCKET_SURVIVAL_OSIDS: readonly string[] = [
    'op:bihac:bihac_2',
    'op:cazin:cazin_2',
    'op:bosanska_krupa:bosanska_krupa_2',
    'op:velika_kladusa:velika_kladusa_2',
];

const TIGAR_SLOBODA_AXES: readonly OpportunityAxisDef[] = [
    {
        axis_id: 'tigar_cazin_salient',
        name: 'Cazin Salient — Tigar-Sloboda',
        corps: PRIMARY_CORPS,
        // Brigade IDs cross-referenced against data/source/oob_brigades.json:
        //   arbih_501st_slavna_mountain     (oob line 1099) — 5th Corps, home Bihać
        //   arbih_502nd_vitezka_mountain    (oob line 1117) — 5th Corps, home Brekovica
        //   arbih_503rd_slavna_mountain     (oob line 1134) — 5th Corps, home Cazin
        //   arbih_505th_vitezka_mountain    (oob line 1152) — 5th Corps, home Bužim/Otoka
        //   arbih_510th_bosnian_liberation  (oob line 1185) — 5th Corps, home Cazin
        //   arbih_517th_light               (oob line 1218) — 5th Corps, home Šturlić/Cazin
        // (Note: prompt suggested *_bihac_mountain / *_cazin_mountain /
        // *_buzim_motorized / *_first names. OOB-canonical names are above.)
        brigades: [
            'arbih_501st_slavna_mountain' as FormationId,
            'arbih_502nd_vitezka_mountain' as FormationId,
            'arbih_503rd_slavna_mountain' as FormationId,
            'arbih_505th_vitezka_mountain' as FormationId,
            'arbih_510th_bosnian_liberation' as FormationId,
            'arbih_517th_light' as FormationId,
        ],
        objectives: TIGAR_SLOBODA_OBJECTIVES,
        staging_osid: 'op:cazin:cazin_2',
    },
];

// ─── Predicates ─────────────────────────────────────────────────────────────

/** date_window: w113 ≈ early Jul 1994, w122 ≈ early Aug 1994 (10-week arc
 *  covers the historical 7-10 July deception → early Aug Pecigrad fall). */
const dateWindowTigar: AxisPredicate = (_state, turn) => {
    if (turn < TIGAR_DATE_MIN) return { green: false, reason: 'July 1994 deception window not yet open' };
    if (turn > TIGAR_DATE_MAX) return { green: false, reason: 'July–early August 1994 window has closed' };
    return { green: true, reason: 'within Jul–early Aug 1994 deception window' };
};

/** pocket_survival → maps to staging_access axis (same architectural axis
 *  Sana uses for the Bihać pocket integrity check). */
const pocketSurvivalTigar: AxisPredicate = (state) => {
    for (const osid of TIGAR_POCKET_SURVIVAL_OSIDS) {
        const ctrl = getPoliticalControllerOSID(state, osid, undefined);
        if (ctrl !== null && ctrl !== 'RBiH') {
            return { green: false, reason: 'Bihać pocket integrity has broken (anchor lost)' };
        }
    }
    return { green: true, reason: 'Bihać pocket anchors held by 5th Corps' };
};

/** corps_readiness: 5th Corps still hardening — lower floor (0.30) than Sana's
 *  (0.40) because Tigar-Sloboda is a deception-heavy thrust needing fewer
 *  ready brigades than a deep exploitation advance. */
const corpsReadinessTigar: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[PRIMARY_CORPS]) {
        return { green: false, reason: '5th Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, PRIMARY_CORPS);
    if (traits.operation_readiness < TIGAR_READINESS_FLOOR) {
        return {
            green: false,
            reason: '5th Corps operational readiness below the deception-thrust floor',
        };
    }
    return {
        green: true,
        reason: '5th Corps operational readiness sufficient for a deception thrust',
    };
};

/** commander_confidence: models Dudaković's deception-doctrine premise — the
 *  op only makes sense if the corps has a live commander state. */
const commanderConfidenceTigar: AxisPredicate = (state) => {
    const cs = state.military.corps_command?.[PRIMARY_CORPS]?.commander_state;
    if (!cs) {
        return { green: false, reason: 'no 5th Corps commander state available' };
    }
    return { green: true, reason: '5th Corps commander state present' };
};

/** logistics: the June 1994 BiH-VRS ceasefire frees 5th Corps reserves; the
 *  axis goes red only if RBiH supply pressure is critical (>= 95). */
const logisticsTigar: AxisPredicate = (state) => {
    const pressure = getFactionLiveSupplyPressure(state, 'RBiH');
    if (pressure >= TIGAR_LOGISTICS_PRESSURE_CEILING) {
        return { green: false, reason: 'RBiH supply pressure critical for the deception thrust' };
    }
    return { green: true, reason: 'RBiH supply pressure compatible with the June 1994 ceasefire dividend' };
};

/** force_quality: institutional staging-reliability signal distinct from
 *  `corps_readiness` (which gates on `operation_readiness` — gross capability).
 *  This axis becomes green when the corps's staging chain is reliable enough
 *  to capitalize on the deception thrust even if logistics is strained. The
 *  axis exists to break LANE D's railroad-by-omission topology: under a
 *  saturated supply substrate, `logistics` would otherwise be the only
 *  optional axis with `min_optional_axes: 1`, locking eligibility to a single
 *  saturating signal. */
const TIGAR_STAGING_RELIABILITY_FLOOR = 0.30;
const forceQualityTigar: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[PRIMARY_CORPS]) {
        return { green: false, reason: '5th Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, PRIMARY_CORPS);
    if (traits.staging_reliability < TIGAR_STAGING_RELIABILITY_FLOOR) {
        return {
            green: false,
            reason: '5th Corps staging reliability below the deception-thrust floor',
        };
    }
    return {
        green: true,
        reason: '5th Corps staging chain reliable enough to reinforce the deception thrust',
    };
};

// ─── Catalog entry ──────────────────────────────────────────────────────────

export const TIGAR_SLOBODA_94_OPPORTUNITY: OperationOpportunityDef = {
    opportunity_id: 'tigar_sloboda_94',
    // ANCHOR-GARRISON (rulings §161): the set pocketSurvivalTigar requires held.
    pocket_survival_osids: TIGAR_POCKET_SURVIVAL_OSIDS,
    name: 'Operation Tigar-Sloboda',
    tier: 'T1',
    faction: 'RBiH',
    primary_corps: PRIMARY_CORPS,
    family: 'fifth_corps',
    axes: TIGAR_SLOBODA_AXES,
    staging_osid: 'op:cazin:cazin_2',
    planning_duration: 3,
    min_attack_outcome: 'repulsed',
    citations: [
        'BB2 pp.532-534, 541, 555 — Atif Dudaković, 7-10 July 1994 Bihać deception, ~3000 small arms + 200,000 rounds captured, Pecigrad fall 4 Aug 1994',
        'docs/plans/late-war-5th-corps-opportunities-design.md §4.1 (Tigar-Sloboda 94)',
    ],
    historical_exit_class: 'partial_success',
    // CANONICAL: per late-war design §10, APWB rides as RS-aligned auxiliary;
    // these Cazin southern-flank OSIDs are RBiH-painted in jan1993 baseline
    // (lines 169-172 of painted_control_jan1993.json) yet are in APWB control
    // during the Tigar-Sloboda arc. The override exempts them from the
    // friendly-controller filter inside spawnCorpsOperationFromOpportunity.
    // Scope-restricted: the substrate honors this only when tier === 'T1' AND
    // family === 'fifth_corps' (both true here).
    targets_friendly_overrides: TIGAR_SLOBODA_OBJECTIVES,
    // CANONICAL prerequisite mapping — design-doc §4.1 prereq wishlist mapped
    // to the 9-axis substrate vocabulary:
    //   - "pocket_survival" (design wishlist)  → staging_access REQUIRED
    //     (Sana 95 uses the same architectural mapping; the staging_access
    //     predicate here checks the Bihać pocket anchor set, which is the
    //     pocket-survival signal.)
    //   - "logistics"                          → logistics OPTIONAL
    //     (Models the June 1994 BiH-VRS ceasefire as a soft dividend, not a
    //     hard gate. RBiH ≥95 supply pressure flips it red. Demoted from
    //     REQUIRED so min_optional_axes:1 has a real axis to count against —
    //     the prompt's prereq wishlist had no genuine OPTIONAL axes.)
    //   - "staging_access" (design wishlist)   → folded into the same axis as
    //     pocket-survival per Sana's architectural pattern (single axis carries
    //     pocket integrity; redundant Cazin-staging echo would double-count).
    // Other axes per prompt: n_a where the family doc says n_a; required where
    // the prompt marks REQUIRED.
    prerequisites: {
        date_window: 'required',
        political_authorization: 'n_a',          // intra-Bosniak; no Sarajevo gating
        corps_readiness: 'required',
        logistics: 'optional',                   // June 1994 BiH-VRS ceasefire dividend (soft)
        staging_access: 'required',              // pocket-survival (Sana mirror)
        weather_season: 'n_a',
        commander_confidence: 'required',        // Dudaković deception-doctrine premise
        enemy_weakness: 'n_a',                   // APWB cohesion not modelable through controller-faction signals
        alliance_context: 'n_a',                 // not gated on Storm/Oluja
        force_quality: 'optional',               // LANE E: second optional so logistics-saturation alone cannot block
        min_optional_axes: 1,
    },
    evaluators: {
        date_window: dateWindowTigar,
        political_authorization: alwaysGreen,
        corps_readiness: corpsReadinessTigar,
        logistics: logisticsTigar,
        staging_access: pocketSurvivalTigar,
        weather_season: alwaysGreen,
        commander_confidence: commanderConfidenceTigar,
        enemy_weakness: alwaysGreen,
        alliance_context: alwaysGreen,
        force_quality: forceQualityTigar,
    },
    staff_recommendation: 'approve',
};

// ═════════════════════════════════════════════════════════════════════════════
// Operation APWB Pressure 94 — LANE C Phase 3.
//
// Family doc §4.2. Citation: BB2 pp.534-535.
//
// Historical anchor — STRICT MILITARY FRAMING:
//   - 13 June 1994: 5th Corps reaches Pecigrad outskirts.
//   - 4 August 1994: Pecigrad falls to 5th Corps.
//   - 9 August 1994: Trzac and Šturlić sectors fall.
//   - 21 August 1994: Velika Kladuša overrun.
// 5th Corps reduces APWB armed formations along the Pecigrad–Šturlić–Trzac–
// Velika Kladuša axis after the Tigar-Sloboda deception thrust opens the
// southern Cazin flank.
//
// AMBER scope (per canon-compliance Phase 0 verdict):
//   - Pure military containment of APWB armed formations / Abdić's brigades.
//   - The August 21-22 1994 non-combatant outflow does NOT meet T4 rupture
//     criteria; this is a T1 territorial reduction.
//   - The non-combatant outflow vocabulary set (per the AMBER guardrail test
//     in operation_opportunities_apwb_pressure_94.test.ts) MUST NOT appear in
//     any player-facing surface — description prose, predicate reasons, axis
//     names, or proposal text.
//   - Non-combatant outflow is a Ring 1 consequence handled by the existing
//     displacement.ts pipeline — NOT a proposal payoff term.
//   - Citations: BB2 pp.534-535 ONLY. No ICTY-related non-combatant narrative.
//
// Substrate primitive consumed: `targets_friendly_overrides`. APWB rides as
// RS-aligned auxiliary per late-war design §10; the Cazin/VK axis OSIDs are
// RBiH-painted in jan1993 baseline (lines 169-172 + 632-635 of
// painted_control_jan1993.json) yet are in APWB control during this arc, so
// the override exempts them from the friendly-controller filter at the
// `buildCorpsOperation` seam (scope-restricted to T1 + family `fifth_corps`).
//
// Emergent dependency on Tigar-Sloboda 94: NO hardcoded prerequisite chain.
// The dependency emerges through (a) overlapping `op:cazin:sturlic_2` in both
// opportunities' target sets, and (b) the same 5th Corps brigade pool being
// drawn against in both — so one-shot guard + brigade scarcity make these
// opportunities serialize naturally without a railroad.
// ═════════════════════════════════════════════════════════════════════════════

const APWB_DATE_MIN = 113;
const APWB_DATE_MAX = 130;
const APWB_READINESS_FLOOR = 0.40;
const APWB_LOGISTICS_PRESSURE_CEILING = 95;

/** Pecigrad–Šturlić–Trzac–Velika Kladuša axis objectives. All five are
 *  RBiH-painted in jan1993 baseline yet are in APWB armed-formation control
 *  during this arc. Adjacency was verified against
 *  data/derived/operational/operational_contact_graph.json:
 *    sturlic_2 ↔ vejinac_2 (cross-municipality entry)
 *    vejinac_2 ↔ poljana_2 ↔ velika_kladusa_2 (VK drive path)
 *    vejinac_2 ↔ zboriste_2 (northern flank)
 *  Note: Pecigrad and Trzac have no separate operational OSIDs (absent from
 *  the contact graph and canonical-to-operational map). Their geographic
 *  function is carried by `op:cazin:sturlic_2` (Šturlić) — the historical
 *  anchor of the Pecigrad approach per BB2 p.534. The Šturlić target is
 *  intentionally REUSED from Tigar-Sloboda's set; the overlap is the
 *  architectural hook that makes one-shot guard + brigade-pool scarcity
 *  serialize the two opportunities emergently. */
const APWB_PRESSURE_OBJECTIVES: readonly string[] = [
    'op:cazin:sturlic_2',                    // Šturlić — Pecigrad-approach anchor (REUSED FROM TIGAR-SLOBODA)
    'op:velika_kladusa:vejinac_2',           // Cross-municipality entry from Cazin southern flank
    'op:velika_kladusa:zboriste_2',          // Northern axis flank
    'op:velika_kladusa:poljana_2',           // Adjacency to VK center; arbih_506th home OSID
    'op:velika_kladusa:velika_kladusa_2',    // Final axis objective
];

/** Bihać pocket survival anchors for APWB Pressure (matches Tigar-Sloboda's
 *  set — the architectural meaning is identical: pocket integrity check). */
const APWB_POCKET_SURVIVAL_OSIDS: readonly string[] = [
    'op:bihac:bihac_2',
    'op:cazin:cazin_2',
    'op:bosanska_krupa:bosanska_krupa_2',
    'op:velika_kladusa:velika_kladusa_2',
];

const APWB_PRESSURE_AXES: readonly OpportunityAxisDef[] = [
    {
        axis_id: 'apwb_pecigrad_kladusa',
        name: 'Pecigrad – Velika Kladuša Drive',
        corps: PRIMARY_CORPS,
        // Brigade IDs cross-referenced against data/source/oob_brigades.json:
        //   arbih_501st_slavna_mountain     (oob line 1099) — 5th Corps, home Bihać
        //   arbih_502nd_vitezka_mountain    (oob line 1117) — 5th Corps, home Brekovica
        //   arbih_503rd_slavna_mountain     (oob line 1134) — 5th Corps, home Cazin
        //   arbih_505th_vitezka_mountain    (oob line 1152) — 5th Corps, home Otoka
        //   arbih_506th_mountain            (verified)      — 5th Corps, home Poljana (VK municipality)
        //   arbih_510th_bosnian_liberation  (oob line 1185) — 5th Corps, home Ćoralići
        //   arbih_517th_light               (oob line 1218) — 5th Corps, home Ćoralići
        // Same brigade pool as Tigar-Sloboda + arbih_506th_mountain (the VK-axis
        // brigade by home_osid). Pool overlap is intentional: it makes one-shot
        // + brigade scarcity serialize the two opportunities emergently.
        brigades: [
            'arbih_501st_slavna_mountain' as FormationId,
            'arbih_502nd_vitezka_mountain' as FormationId,
            'arbih_503rd_slavna_mountain' as FormationId,
            'arbih_505th_vitezka_mountain' as FormationId,
            'arbih_506th_mountain' as FormationId,
            'arbih_510th_bosnian_liberation' as FormationId,
            'arbih_517th_light' as FormationId,
        ],
        objectives: APWB_PRESSURE_OBJECTIVES,
        staging_osid: 'op:cazin:cazin_2',
    },
];

// ─── Predicates ─────────────────────────────────────────────────────────────

/** date_window: w113 ≈ early Jul 1994 (5th Corps approaches Pecigrad);
 *  w130 widens past w125 (~late Aug 1994, VK overrun) to absorb post-VK
 *  consolidation operations. */
const dateWindowApwb: AxisPredicate = (_state, turn) => {
    if (turn < APWB_DATE_MIN) return { green: false, reason: 'mid-1994 reduction window not yet open' };
    if (turn > APWB_DATE_MAX) return { green: false, reason: 'mid-1994 reduction window has closed' };
    return { green: true, reason: 'within Jul–Aug 1994 reduction window' };
};

/** staging_access — same architectural axis Sana and Tigar use: Bihać pocket
 *  integrity check against the canonical anchor set. PLUS the southern-flank
 *  approaches must be RBiH-controlled (Tigar-Sloboda historically captured
 *  these first). The southern-flank requirement is the live signal of the
 *  emergent Tigar-Sloboda dependency — no hardcoded prerequisite chain, just
 *  "the approaches must actually be ours." */
const TIGAR_APPROACH_OSIDS: readonly string[] = [
    'op:cazin:coralici',
    'op:cazin:liskovac_2',
    'op:cazin:mutnik_2',
    'op:cazin:sturlic_2',
];
const stagingAccessApwb: AxisPredicate = (state) => {
    for (const osid of APWB_POCKET_SURVIVAL_OSIDS) {
        const ctrl = getPoliticalControllerOSID(state, osid, undefined);
        if (ctrl !== null && ctrl !== 'RBiH') {
            return { green: false, reason: 'Bihać pocket integrity has broken (anchor lost)' };
        }
    }
    for (const osid of TIGAR_APPROACH_OSIDS) {
        const ctrl = getPoliticalControllerOSID(state, osid, undefined);
        if (ctrl !== null && ctrl !== 'RBiH') {
            return { green: false, reason: 'southern Cazin flank approaches not yet secured by 5th Corps' };
        }
    }
    return { green: true, reason: 'Bihać pocket anchors held and southern Cazin flank secured' };
};

/** corps_readiness: 5th Corps operational readiness clears 0.40 — sustained-
 *  drive floor (higher than Tigar-Sloboda's 0.30 deception floor). */
const corpsReadinessApwb: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[PRIMARY_CORPS]) {
        return { green: false, reason: '5th Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, PRIMARY_CORPS);
    if (traits.operation_readiness < APWB_READINESS_FLOOR) {
        return {
            green: false,
            reason: '5th Corps operational readiness below the sustained-drive floor',
        };
    }
    return {
        green: true,
        reason: '5th Corps operational readiness sufficient for a sustained drive',
    };
};

/** commander_confidence: live 5th Corps commander state present. */
const commanderConfidenceApwb: AxisPredicate = (state) => {
    const cs = state.military.corps_command?.[PRIMARY_CORPS]?.commander_state;
    if (!cs) {
        return { green: false, reason: 'no 5th Corps commander state available' };
    }
    return { green: true, reason: '5th Corps commander state present' };
};

/** logistics: optional. June 1994 BiH-VRS ceasefire in effect → only flips
 *  red if RBiH supply pressure is critical (>= 95). */
const logisticsApwb: AxisPredicate = (state) => {
    const pressure = getFactionLiveSupplyPressure(state, 'RBiH');
    if (pressure >= APWB_LOGISTICS_PRESSURE_CEILING) {
        return { green: false, reason: 'RBiH supply pressure critical for the sustained drive' };
    }
    return { green: true, reason: 'RBiH supply pressure compatible with the June 1994 ceasefire dividend' };
};

/** force_quality: institutional `failure_recovery` signal. APWB Pressure is a
 *  sustained drive across multiple axes; the corps's ability to absorb a
 *  stalled axis and continue is the relevant force-quality trait (distinct
 *  from `corps_readiness` which gates on `operation_readiness`). LANE E
 *  second-optional so logistics-saturation alone cannot block. */
const APWB_FAILURE_RECOVERY_FLOOR = 0.40;
const forceQualityApwb: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[PRIMARY_CORPS]) {
        return { green: false, reason: '5th Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, PRIMARY_CORPS);
    if (traits.failure_recovery < APWB_FAILURE_RECOVERY_FLOOR) {
        return {
            green: false,
            reason: '5th Corps failure-recovery below threshold for a sustained multi-axis drive',
        };
    }
    return {
        green: true,
        reason: '5th Corps failure-recovery sufficient to sustain the drive through a stalled axis',
    };
};

// ─── Catalog entry ──────────────────────────────────────────────────────────

export const APWB_PRESSURE_94_OPPORTUNITY: OperationOpportunityDef = {
    opportunity_id: 'apwb_pressure_94',
    // ANCHOR-GARRISON (rulings §161): the set stagingAccessApwb requires held.
    pocket_survival_osids: APWB_POCKET_SURVIVAL_OSIDS,
    name: 'Operation APWB Pressure',
    tier: 'T1',
    faction: 'RBiH',
    primary_corps: PRIMARY_CORPS,
    family: 'fifth_corps',
    axes: APWB_PRESSURE_AXES,
    staging_osid: 'op:cazin:cazin_2',
    planning_duration: 4,
    min_attack_outcome: 'repulsed',
    citations: [
        // AMBER scope: BB2 pp.534-535 ONLY. NO ICTY-related non-combatant narrative.
        // Historical scope is the Pecigrad–Šturlić–Trzac–Velika Kladuša axis
        // reduction of APWB armed formations (13 Jun → 21 Aug 1994).
        'BB2 pp.534-535 — 5th Corps reduction of APWB armed formations along the Pecigrad–Šturlić–Trzac–Velika Kladuša axis (13 Jun – 21 Aug 1994)',
        'docs/plans/late-war-5th-corps-opportunities-design.md §4.2 (APWB / Velika Kladuša pressure)',
    ],
    historical_exit_class: 'decisive_success',
    // CANONICAL: per late-war design §10, APWB rides as RS-aligned auxiliary;
    // these Cazin/VK axis OSIDs are RBiH-painted in jan1993 baseline (lines
    // 169-172 + 632-635 of painted_control_jan1993.json) yet are in APWB
    // control during the Pressure arc. The override exempts them from the
    // friendly-controller filter inside spawnCorpsOperationFromOpportunity.
    // Scope-restricted: substrate honors this only when tier === 'T1' AND
    // family === 'fifth_corps' (both true here).
    targets_friendly_overrides: APWB_PRESSURE_OBJECTIVES,
    // CANONICAL prerequisite mapping — design-doc §4.2 prereq wishlist mapped
    // to the 9-axis substrate vocabulary:
    //   - "pocket_survival" (design wishlist)  → folded into staging_access
    //     REQUIRED (matches Sana / Tigar architectural pattern; the
    //     staging_access predicate carries pocket integrity AND southern-flank
    //     approach control — the latter is the live signal of the emergent
    //     Tigar-Sloboda dependency, not a hardcoded prerequisite).
    //   - "logistics"                          → logistics OPTIONAL (June 1994
    //     ceasefire dividend modeled as soft; satisfies min_optional_axes:1).
    //   - "enemy_weakness"                     → n_a (APWB cohesion not
    //     modelable through controller-faction signals; the historian-noted
    //     dependency on Tigar-Sloboda success is captured architecturally
    //     through overlapping `targets_friendly_overrides` + brigade-pool
    //     scarcity, NOT through an explicit predicate — see design doc §4.2).
    //   - political_authorization, weather_season, alliance_context: n_a per
    //     prompt (intra-Bosniak; year-round; not Storm-gated).
    prerequisites: {
        date_window: 'required',
        political_authorization: 'n_a',          // intra-Bosniak; no Sarajevo gating
        corps_readiness: 'required',
        logistics: 'optional',                   // June 1994 BiH-VRS ceasefire dividend (soft)
        staging_access: 'required',              // pocket-survival + southern-flank approaches secured
        weather_season: 'n_a',
        commander_confidence: 'required',
        enemy_weakness: 'n_a',                   // see comment block above
        alliance_context: 'n_a',                 // not Storm-gated
        force_quality: 'optional',               // LANE E: failure_recovery as second optional
        min_optional_axes: 1,
    },
    evaluators: {
        date_window: dateWindowApwb,
        political_authorization: alwaysGreen,
        corps_readiness: corpsReadinessApwb,
        logistics: logisticsApwb,
        staging_access: stagingAccessApwb,
        weather_season: alwaysGreen,
        commander_confidence: commanderConfidenceApwb,
        enemy_weakness: alwaysGreen,
        alliance_context: alwaysGreen,
        force_quality: forceQualityApwb,
    },
    staff_recommendation: 'approve',
};

// ═════════════════════════════════════════════════════════════════════════════
// T3 DEFENSIVE-CRISIS TRIAD — LANE C Phase 4
//
// Three catalog entries — `una_94`, `breza_94`, `pauk_94_95` — that consume the
// Phase 1 T3 substrate early-return branch in `applyOpportunityDecision`
// (operation_opportunities.ts ~lines 692-703). Per design doc §§4.3, 4.4, 4.6:
//
//   - Tier `T3`. Approve = "commit reserves to defend, accept the strain."
//     Resolution row gets `executed_op_aar_id = undefined`,
//     `exit_class = 't3_authorized_no_offensive'`. NO `CorpsOperation` is
//     spawned at the catalog level; the existing reactive defense / sector
//     morale chain handles outcome.
//   - Decline = "do not formally commit." Behaves identically to T1 decline.
//   - The defender-polarity problem (no `enemy_concentration_required` axis):
//     resolved by using `date_window` + `pocket_survival` (folded into
//     staging_access) + `corps_readiness` (defender baseline) + `logistics`
//     (defender supply not collapsed). The historical date window IS the
//     "enemy pressure" signal — the crisis surfacing on its date is itself
//     the structured player-decision moment.
//   - `alliance_context` REQUIRED for all three: Operation Storm event has not fired
//     (pre-Storm only). Pauk historically impossible after Oluja (historian);
//     Una and Breza are also pre-Storm by date_window but the alliance_context
//     hedge makes it explicit.
//   - `brigades_committed` documents the reserves the player is authorizing if
//     they Approve. Phase 1 T3 branch skips `buildCorpsOperation` so this list
//     is documentation, not consumed at catalog level.
// ═════════════════════════════════════════════════════════════════════════════

// ─── Shared T3 inputs ────────────────────────────────────────────────────────

/** Bihać pocket survival anchors used across all three T3 entries. Identical to
 *  Tigar-Sloboda / APWB Pressure pocket sets — same architectural meaning. */
const T3_POCKET_SURVIVAL_OSIDS: readonly string[] = [
    'op:bihac:bihac_2',
    'op:cazin:cazin_2',
    'op:bosanska_krupa:bosanska_krupa_2',
    'op:velika_kladusa:velika_kladusa_2',
];

/** Full 5th Corps brigade pool authorized as defending reserves on T3 approve.
 *  Cross-referenced against data/source/oob_brigades.json (lines 1099–1247): all
 *  nine 5th Corps brigades + the post-w18 504th. T3 substrate skips
 *  buildCorpsOperation so this roster is documentation, not consumed for
 *  axes-build at the catalog level. */
const T3_FIFTH_CORPS_DEFENDING_RESERVES: readonly FormationId[] = [
    'arbih_501st_slavna_mountain' as FormationId,
    'arbih_502nd_vitezka_mountain' as FormationId,
    'arbih_503rd_slavna_mountain' as FormationId,
    'arbih_504th_cazin_light' as FormationId,
    'arbih_505th_vitezka_mountain' as FormationId,
    'arbih_506th_mountain' as FormationId,
    'arbih_510th_bosnian_liberation' as FormationId,
    'arbih_511th_slavna_mountain' as FormationId,
    'arbih_517th_light' as FormationId,
];

const T3_LOGISTICS_PRESSURE_CEILING = 95;

/** Shared pocket-survival predicate for the three T3 entries (folded into
 *  staging_access per Sana / Tigar / APWB pattern). */
const pocketSurvivalT3: AxisPredicate = (state) => {
    for (const osid of T3_POCKET_SURVIVAL_OSIDS) {
        const ctrl = getPoliticalControllerOSID(state, osid, undefined);
        if (ctrl !== null && ctrl !== 'RBiH') {
            return { green: false, reason: 'Bihać pocket integrity has broken (anchor lost)' };
        }
    }
    return { green: true, reason: 'Bihać pocket anchors held by 5th Corps' };
};

/** LANE E (T3 topology fix): Bihać pocket THREAT RING — the band of OSIDs
 *  immediately outside the pocket where VRS / SVK / APWB held territory in
 *  1992-1995. The defensive-crisis opportunities (Una / Breza / Pauk) only
 *  fire when at least one of these is hostile-controlled — i.e. the pocket
 *  is actually under live pressure, not just calendar-eligible.
 *
 *  Curated from the historical anchor sectors in BB2 pp.534, 540-542, 556:
 *    - Grabež plateau (Bihać east) — Una/Breza axis
 *    - Bosanska Otoka — Breza/Pauk axis
 *    - Bosanski Petrovac flank — VRS 2nd Krajina staging
 *    - Buzim approaches — Breza/Pauk axis
 *    - Velika Kladuša ring — APWB pressure
 *  These OSIDs are RS-painted in jan1993 baseline and remain RS-controlled
 *  through 1994 in any historically-tracking run; if 5th Corps somehow
 *  liberates the entire ring, the defensive-crisis surface correctly
 *  disappears (no enemy left to defend against). */
const T3_BIHAC_THREAT_RING: readonly string[] = [
    'op:bihac:vrtoce_2',                  // Bihać east — Grabež approach
    'op:bihac:papari_2',                  // Bihać east — Grabež staging
    'op:bosanski_petrovac:bosanski_petrovac_2',  // VRS 2nd Krajina anchor
    'op:bosanski_petrovac:vedro_polje_2', // Petrovac approach
    'op:bosanska_krupa:arapusa_2',        // Otoka–Krupa axis
    'op:bosanska_krupa:donji_dubovik_2',  // Otoka approach
];

/** LANE E (T3 topology fix): live threat-pressure predicate. Replaces the
 *  prior `logistics: required` hard blocker on the T3 triad — a defensive
 *  crisis isn't gated on supply (you defend with what you have) but on
 *  whether the enemy is actually pressing. Predicate goes red when every
 *  threat-ring OSID is RBiH-controlled (the pocket has won outright; no
 *  crisis to authorize) and goes green when at least one ring OSID is
 *  hostile-controlled (the historical pressure is live). */
const threatPressureT3: AxisPredicate = (state) => {
    let hostile = 0;
    for (const osid of T3_BIHAC_THREAT_RING) {
        const ctrl = getPoliticalControllerOSID(state, osid, undefined);
        if (ctrl !== null && ctrl !== 'RBiH') hostile++;
    }
    if (hostile === 0) {
        return {
            green: false,
            reason: 'Bihać threat ring fully recovered — no hostile pressure on the pocket',
        };
    }
    return {
        green: true,
        reason: 'hostile pressure live on Bihać pocket perimeter — defensive commit is warranted',
    };
};

/** Shared logistics predicate: defender supply not collapsed.
 *
 *  LANE E: this axis is now OPTIONAL on the T3 triad (was REQUIRED). The
 *  player/bot still sees the pressure level in the dossier as a severity/risk
 *  signal — high RBiH supply pressure means the defensive commit will hurt
 *  the corps more — but it does NOT gate eligibility. A defensive crisis is
 *  authorized on whether the threat is real (see `threatPressureT3`), not on
 *  whether the supply pipeline is in good shape. */
const logisticsT3: AxisPredicate = (state) => {
    const pressure = getFactionLiveSupplyPressure(state, 'RBiH');
    if (pressure >= T3_LOGISTICS_PRESSURE_CEILING) {
        return { green: false, reason: 'RBiH supply pressure critical — defensive commit will hurt' };
    }
    return { green: true, reason: 'RBiH supply pressure within sustainable defensive band' };
};

/** Shared alliance_context predicate: pre-Storm only. Pauk historically
 *  impossible after Oluja (historian); Una and Breza by date but explicit. */
const allianceContextPreStorm: AxisPredicate = (state) => {
    if (!isPreStormWesternTheater(state)) {
        return { green: false, reason: 'western theater rupture has overtaken this pre-Storm crisis' };
    }
    return { green: true, reason: 'pre-Storm western theater configuration in effect' };
};

// ═════════════════════════════════════════════════════════════════════════════
// Operation Una 94 Defense — T3.
//
// Family doc §4.3. Citation: BB2 p.534.
//
// Historical anchor: 11-15 July 1994. VRS 2nd Krajina probe along the Grabež
// plateau, repulsed by 5th Corps. AWWV window: w113-w115 (3-turn window — short
// crisis). T3 = "commit reserves to stiffen Bihać/Cazin/Krupa/Otoka against
// early VRS pressure."
//
// Readiness floor 0.25 (defender baseline; lower than Tigar-Sloboda's 0.30
// offensive thrust floor — Una is the stiffening of an existing posture, not a
// new offensive).
// ═════════════════════════════════════════════════════════════════════════════

const UNA_DATE_MIN = 113;
const UNA_DATE_MAX = 115;
const UNA_READINESS_FLOOR = 0.25;

const UNA_DEFENSIVE_AXES: readonly OpportunityAxisDef[] = [
    {
        axis_id: 'una_grabez_stiffening',
        name: 'Grabež Plateau Stiffening',
        corps: PRIMARY_CORPS,
        brigades: T3_FIFTH_CORPS_DEFENDING_RESERVES,
        // T3 substrate skips buildCorpsOperation; the empty objective list is
        // a deliberate signal that this is a defensive-commitment authorization,
        // not a target list. (T3 substrate does not iterate objectives.)
        objectives: [],
        staging_osid: 'op:bihac:bihac_2',
    },
];

const dateWindowUna: AxisPredicate = (_state, turn) => {
    if (turn < UNA_DATE_MIN) return { green: false, reason: 'July 1994 VRS probe window not yet open' };
    if (turn > UNA_DATE_MAX) return { green: false, reason: 'July 1994 VRS probe window has closed' };
    return { green: true, reason: 'within 11-15 July 1994 VRS probe window' };
};

const corpsReadinessUna: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[PRIMARY_CORPS]) {
        return { green: false, reason: '5th Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, PRIMARY_CORPS);
    if (traits.operation_readiness < UNA_READINESS_FLOOR) {
        return {
            green: false,
            reason: '5th Corps operational readiness below the defensive-stiffening floor',
        };
    }
    return {
        green: true,
        reason: '5th Corps operational readiness sufficient to stiffen Grabež defenses',
    };
};

export const UNA_94_OPPORTUNITY: OperationOpportunityDef = {
    opportunity_id: 'una_94',
    // ANCHOR-GARRISON (rulings §161): the set pocketSurvivalT3 requires held.
    pocket_survival_osids: T3_POCKET_SURVIVAL_OSIDS,
    name: 'Operation Una 94 Defense',
    tier: 'T3',
    faction: 'RBiH',
    primary_corps: PRIMARY_CORPS,
    family: 'fifth_corps',
    axes: UNA_DEFENSIVE_AXES,
    staging_osid: 'op:bihac:bihac_2',
    planning_duration: 1,
    citations: [
        'BB2 p.534 — VRS 2nd Krajina probe along the Grabež plateau, 11-15 July 1994 (repulsed by 5th Corps)',
        'docs/plans/late-war-5th-corps-opportunities-design.md §4.3 (Una 94 / Grabež pressure, T3 defensive crisis)',
    ],
    historical_exit_class: 'partial_success',
    prerequisites: {
        date_window: 'required',
        political_authorization: 'n_a',
        corps_readiness: 'required',
        // LANE E: was 'required' (hard blocker against saturated supply
        // pressure); demoted to 'optional' as severity/risk signal — a
        // defensive crisis isn't gated on supply, you defend with what you
        // have. The new required gate is `enemy_weakness` (threat pressure).
        logistics: 'optional',
        staging_access: 'required',           // pocket-survival (Sana mirror)
        weather_season: 'n_a',
        commander_confidence: 'n_a',
        // LANE E: was 'n_a' with the comment "defender-polarity inverse not
        // modelable." Repurposed: enemy_weakness now reads the inverse — live
        // hostile-controller presence on the Bihać threat ring. Eligibility
        // requires that the enemy is actually pressing the pocket; if 5th
        // Corps somehow cleared every threat-ring OSID, the defensive crisis
        // surface correctly disappears.
        enemy_weakness: 'required',
        alliance_context: 'required',         // pre-Storm only
        force_quality: 'n_a',                 // LANE E: T3 has no offensive lifecycle to gate
        min_optional_axes: 0,
    },
    evaluators: {
        date_window: dateWindowUna,
        political_authorization: alwaysGreen,
        corps_readiness: corpsReadinessUna,
        logistics: logisticsT3,
        staging_access: pocketSurvivalT3,
        weather_season: alwaysGreen,
        commander_confidence: alwaysGreen,
        enemy_weakness: threatPressureT3,
        alliance_context: allianceContextPreStorm,
        force_quality: alwaysGreen,
    },
    staff_recommendation: 'approve',
};

// ═════════════════════════════════════════════════════════════════════════════
// Operation Breza 94 Defense — T3.
//
// Family doc §4.4. Citation: BB2 pp.540-542.
//
// Historical anchor: 31 August - ~15 September 1994. Three-axis VRS-SVK
// offensive: Grabež plateau (2nd Krajina), Bosanska Otoka (1st Krajina), Buzim
// (1st Krajina "Panthers" + SVK 33rd Dvor). 12 Sept ARBiH counterattack nearly
// captures Mladić. AWWV window: w125-w130. T3 = "commit reserves to defend
// three-axis pressure."
//
// Readiness floor 0.30 (slightly higher than Una — three-axis Breza fight
// requires more reserves to stiffen all three sectors simultaneously).
// ═════════════════════════════════════════════════════════════════════════════

const BREZA_DATE_MIN = 125;
const BREZA_DATE_MAX = 130;
const BREZA_READINESS_FLOOR = 0.30;

const BREZA_DEFENSIVE_AXES: readonly OpportunityAxisDef[] = [
    {
        axis_id: 'breza_three_axis_defense',
        name: 'Grabež – Otoka – Buzim Defense',
        corps: PRIMARY_CORPS,
        brigades: T3_FIFTH_CORPS_DEFENDING_RESERVES,
        objectives: [],
        staging_osid: 'op:bihac:bihac_2',
    },
];

const dateWindowBreza: AxisPredicate = (_state, turn) => {
    if (turn < BREZA_DATE_MIN) return { green: false, reason: 'late-Aug–Sep 1994 Breza window not yet open' };
    if (turn > BREZA_DATE_MAX) return { green: false, reason: 'Sep 1994 Breza window has closed' };
    return { green: true, reason: 'within 31 Aug – mid-Sep 1994 Breza window' };
};

const corpsReadinessBreza: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[PRIMARY_CORPS]) {
        return { green: false, reason: '5th Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, PRIMARY_CORPS);
    if (traits.operation_readiness < BREZA_READINESS_FLOOR) {
        return {
            green: false,
            reason: '5th Corps operational readiness below the three-axis-defense floor',
        };
    }
    return {
        green: true,
        reason: '5th Corps operational readiness sufficient to stiffen all three Breza sectors',
    };
};

export const BREZA_94_OPPORTUNITY: OperationOpportunityDef = {
    opportunity_id: 'breza_94',
    // ANCHOR-GARRISON (rulings §161): the set pocketSurvivalT3 requires held.
    pocket_survival_osids: T3_POCKET_SURVIVAL_OSIDS,
    name: 'Operation Breza 94 Defense',
    tier: 'T3',
    faction: 'RBiH',
    primary_corps: PRIMARY_CORPS,
    family: 'fifth_corps',
    axes: BREZA_DEFENSIVE_AXES,
    staging_osid: 'op:bihac:bihac_2',
    planning_duration: 1,
    citations: [
        'BB2 pp.540-542 — Breza 94 plan (Grabež / Otoka / Buzim three-axis), 31 Aug – ~15 Sep 1994; 12 Sep ARBiH counterattack near-capture of Mladić',
        'docs/plans/late-war-5th-corps-opportunities-design.md §4.4 (Breza 94, T3 major defensive crisis)',
    ],
    historical_exit_class: 'partial_success',
    prerequisites: {
        date_window: 'required',
        political_authorization: 'n_a',
        corps_readiness: 'required',
        logistics: 'optional',                // LANE E: severity/risk only (was required)
        staging_access: 'required',           // pocket-survival (Sana mirror)
        weather_season: 'n_a',
        commander_confidence: 'n_a',
        enemy_weakness: 'required',           // LANE E: live threat-pressure on Bihać ring
        alliance_context: 'required',         // pre-Storm only
        force_quality: 'n_a',                 // LANE E: T3 has no offensive lifecycle to gate
        min_optional_axes: 0,
    },
    evaluators: {
        date_window: dateWindowBreza,
        political_authorization: alwaysGreen,
        corps_readiness: corpsReadinessBreza,
        logistics: logisticsT3,
        staging_access: pocketSurvivalT3,
        weather_season: alwaysGreen,
        commander_confidence: alwaysGreen,
        enemy_weakness: threatPressureT3,
        alliance_context: allianceContextPreStorm,
        force_quality: alwaysGreen,
    },
    staff_recommendation: 'approve',
};

// ═════════════════════════════════════════════════════════════════════════════
// Operation Spider Defense (Pauk 94/95) — T3.
//
// Family doc §4.6. Citations: BB1 p.417, BB2 p.556.
//
// Historical anchor: ~25 November 1994 - Spring 1995. VRS+SVK+APWB-restored
// joint pressure following Grmeč 94 overextension; up to ~25,000 enemy vs
// ~15,000 5th Corps. AWWV window: w135-w145 (10-turn window — sustained siege
// phase). T3 = "endure the broadest siege phase."
//
// alliance_context: REQUIRED — Pauk historically impossible after Oluja
// (historian: "Pauk impossible after Oluja"). The pre-Storm gate is the
// hardest constraint of the three T3 entries.
// ═════════════════════════════════════════════════════════════════════════════

const PAUK_DATE_MIN = 135;
const PAUK_DATE_MAX = 145;
const PAUK_READINESS_FLOOR = 0.30;

const PAUK_DEFENSIVE_AXES: readonly OpportunityAxisDef[] = [
    {
        axis_id: 'pauk_siege_endurance',
        name: 'Pocket-Wide Siege Endurance',
        corps: PRIMARY_CORPS,
        brigades: T3_FIFTH_CORPS_DEFENDING_RESERVES,
        objectives: [],
        staging_osid: 'op:bihac:bihac_2',
    },
];

const dateWindowPauk: AxisPredicate = (_state, turn) => {
    if (turn < PAUK_DATE_MIN) return { green: false, reason: 'late-1994 Pauk siege window not yet open' };
    if (turn > PAUK_DATE_MAX) return { green: false, reason: 'spring 1995 Pauk siege window has closed' };
    return { green: true, reason: 'within Nov 1994 – spring 1995 Pauk siege window' };
};

const corpsReadinessPauk: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[PRIMARY_CORPS]) {
        return { green: false, reason: '5th Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, PRIMARY_CORPS);
    if (traits.operation_readiness < PAUK_READINESS_FLOOR) {
        return {
            green: false,
            reason: '5th Corps operational readiness below the siege-endurance floor',
        };
    }
    return {
        green: true,
        reason: '5th Corps operational readiness sufficient to endure sustained siege pressure',
    };
};

export const PAUK_94_95_OPPORTUNITY: OperationOpportunityDef = {
    opportunity_id: 'pauk_94_95',
    // ANCHOR-GARRISON (rulings §161): the set pocketSurvivalT3 requires held.
    pocket_survival_osids: T3_POCKET_SURVIVAL_OSIDS,
    name: 'Operation Spider Defense',
    tier: 'T3',
    faction: 'RBiH',
    primary_corps: PRIMARY_CORPS,
    family: 'fifth_corps',
    axes: PAUK_DEFENSIVE_AXES,
    staging_osid: 'op:bihac:bihac_2',
    planning_duration: 1,
    citations: [
        'BB1 p.417 — Pauk/Shield siege of the Bihać pocket, ~25 Nov 1994 – spring 1995 (VRS+SVK+APWB-restored joint pressure)',
        'BB2 p.556 — siege scale: ~25,000 enemy vs ~15,000 5th Corps following Grmeč 94 overextension',
        'docs/plans/late-war-5th-corps-opportunities-design.md §4.6 (Pauk / Shield 94, T3 defensive crisis)',
    ],
    historical_exit_class: 'partial_success',
    prerequisites: {
        date_window: 'required',
        political_authorization: 'n_a',
        corps_readiness: 'required',
        logistics: 'optional',                // LANE E: severity/risk only (was required)
        staging_access: 'required',           // pocket-survival (Sana mirror)
        weather_season: 'n_a',
        commander_confidence: 'n_a',
        enemy_weakness: 'required',           // LANE E: live threat-pressure on Bihać ring
        alliance_context: 'required',         // pre-Storm only — Pauk impossible after Oluja
        force_quality: 'n_a',                 // LANE E: T3 has no offensive lifecycle to gate
        min_optional_axes: 0,
    },
    evaluators: {
        date_window: dateWindowPauk,
        political_authorization: alwaysGreen,
        corps_readiness: corpsReadinessPauk,
        logistics: logisticsT3,
        staging_access: pocketSurvivalT3,
        weather_season: alwaysGreen,
        commander_confidence: alwaysGreen,
        enemy_weakness: threatPressureT3,
        alliance_context: allianceContextPreStorm,
        force_quality: alwaysGreen,
    },
    staff_recommendation: 'approve',
};

// ═════════════════════════════════════════════════════════════════════════════
// Operation Grmeč 94 — LANE C Phase 5.
//
// Family doc §4.5. Citation: BB2 pp.546-547, 555.
//
// Historical anchor: 25 October 1994 surprise breakout from the Bihać pocket.
// 5th Corps under Atif Dudaković attacks south-east, capturing the Grabež
// plateau barracks day 1 and Kulen Vakuf within days; Bosanska Krupa is
// encircled but not captured by 31 Oct. High-water territorial gain ≈ 250 km²
// roughly 30 km SE of Bihać. Spearheaded by 501st & 502nd Bihać Mountain
// brigades with assault sub-units; supported by 503rd Cazin Mountain, 511th
// Bos.Krupa Mountain, 505th Buzim Motorized, 1st Bosnian Liberation. VRS
// counter under Milovanović from late Oct onward; territory progressively
// rolled back through December.
//
// AWWV mapping: 25 Oct 1994 ≈ w133 (Apr 1992 = w0, ~7 days/turn). Counter
// begins late Oct ≈ w134-138. Window w133-w138 (6-turn breakout-to-high-water
// arc). Historical exit class is `partial_success` — the territorial gain
// will likely not hold, but the AAR records partial_success at the time of
// closure; the subsequent VRS counter / Pauk crisis surfaces emergently via
// the existing combat pipeline + the Phase 4 `pauk_94_95` entry whose window
// opens at w135 (overlapping by design).
//
// Vanilla T1 offensive — NO substrate change. All six target OSIDs are
// RS-painted in jan1993 baseline (verified against
// data/source/calibration/painted_control_jan1993.json), so the standard
// friendly-controller filter is the right behavior; no
// `targets_friendly_overrides` is set.
//
// Emergent dependency on Pauk 94/95 (NOT hardcoded):
//   - Both this entry and `pauk_94_95` exist in the same `fifth_corps` family
//     and overlap by one turn (Grmeč w133-w138 vs Pauk w135-w145).
//   - Both consume the same 5th Corps brigade pool, so Grmeč's brigade
//     commitment naturally degrades `corps_readiness` for any subsequent
//     post-Grmeč op (including Pauk's defensive readiness floor).
//   - Pauk's pocket-survival predicate is a live-state check; Grmeč
//     overextension that historically cost Krupa is captured as actual
//     pocket-anchor erosion at the live-state level.
// No "grmec_completed → pauk_eligible" predicate exists. Emergent only.
// ═════════════════════════════════════════════════════════════════════════════

const GRMEC_DATE_MIN = 133;        // 25 Oct 1994 surprise breakout
const GRMEC_DATE_MAX = 138;        // VRS counter consolidates; high-water window closes
const GRMEC_READINESS_FLOOR = 0.40;        // deep-advance floor (mirrors Sana 95's exploitation depth)
const GRMEC_LOGISTICS_PRESSURE_CEILING = 90;        // tighter than Tigar-Sloboda (95) — deep advances need supply margin

/** Grmeč ridge breakout objectives (RS-painted in jan1993 baseline; verified
 *  via lines 13-16, 51-53, 89, 100-103, 111 of painted_control_jan1993.json).
 *  All six are present in data/derived/operational/operational_contact_graph.json
 *  and form a connected Bihać → Grabež plateau → Krupa-southern advance. */
const GRMEC_OBJECTIVES: readonly string[] = [
    'op:bihac:ripac',                            // Grabež plateau approach east of Bihać (adj bihac_2 ← staging anchor)
    'op:bihac:racic',                            // Grabež crest center (adj ripac, orasac_2, krnjeusa, gornja_suvaja)
    'op:bihac:orasac_2',                         // Grabež SE shoulder, BB2 p.546 day-1 capture
    'op:bosanski_petrovac:vodjenica',            // Petrovac approach (historian-cited target)
    'op:bosanski_petrovac:prkosi',               // Ridge spur (historian-cited target)
    'op:bosanska_krupa:gornja_suvaja',           // Krupa southern-flank encirclement axis
];

/** Pocket-survival anchors (matches the Tigar-Sloboda / APWB / T3 set —
 *  identical architectural meaning: pocket integrity check). */
const GRMEC_POCKET_SURVIVAL_OSIDS: readonly string[] = [
    'op:bihac:bihac_2',
    'op:cazin:cazin_2',
    'op:bosanska_krupa:bosanska_krupa_2',
    'op:velika_kladusa:velika_kladusa_2',
];

const GRMEC_AXES: readonly OpportunityAxisDef[] = [
    {
        axis_id: 'grmec_ridge_breakout',
        name: 'Grmeč Ridge Breakout',
        corps: PRIMARY_CORPS,
        // Brigade IDs cross-referenced against data/source/oob_brigades.json
        // (lines 1099-1247): the BB2 p.546-547 spearhead pair (501st/502nd) plus
        // depth brigades the historian roster cites (503rd Cazin, 505th Buzim,
        // 510th Bosnian Liberation, 511th Bos.Krupa). The 504th/506th/517th are
        // intentionally excluded from this offensive — the historical Grmeč 94
        // committed Bihać/Cazin/VK garrisons only thinly (one of the structural
        // causes of the post-Grmeč Pauk overextension). That exclusion is the
        // architectural hook for the emergent Pauk dependency: brigade-pool
        // scarcity + live-state pocket-anchor drift, NOT a hardcoded chain.
        brigades: [
            'arbih_501st_slavna_mountain' as FormationId,        // Spearhead (BB2 p.546)
            'arbih_502nd_vitezka_mountain' as FormationId,       // Spearhead (BB2 p.546)
            'arbih_503rd_slavna_mountain' as FormationId,        // Depth (BB2 p.547)
            'arbih_505th_vitezka_mountain' as FormationId,       // Depth (BB2 p.547)
            'arbih_510th_bosnian_liberation' as FormationId,     // Depth (BB2 p.547)
            'arbih_511th_slavna_mountain' as FormationId,        // Krupa axis depth (BB2 p.547)
        ],
        objectives: GRMEC_OBJECTIVES,
        staging_osid: 'op:bihac:bihac_2',
    },
];

// ─── Predicates ─────────────────────────────────────────────────────────────

/** date_window: w133 ≈ 25 Oct 1994 (surprise breakout), w138 ≈ early Nov 1994
 *  (VRS counter consolidates; high-water territorial window closes). */
const dateWindowGrmec: AxisPredicate = (_state, turn) => {
    if (turn < GRMEC_DATE_MIN) return { green: false, reason: 'late-October 1994 breakout window not yet open' };
    if (turn > GRMEC_DATE_MAX) return { green: false, reason: 'late-October 1994 high-water window has closed' };
    return { green: true, reason: 'within late Oct – early Nov 1994 breakout window' };
};

/** staging_access: pocket integrity (mirrors Sana / Tigar / APWB pattern). */
const stagingAccessGrmec: AxisPredicate = (state) => {
    for (const osid of GRMEC_POCKET_SURVIVAL_OSIDS) {
        const ctrl = getPoliticalControllerOSID(state, osid, undefined);
        if (ctrl !== null && ctrl !== 'RBiH') {
            return { green: false, reason: 'Bihać pocket integrity has broken (anchor lost)' };
        }
    }
    return { green: true, reason: 'Bihać pocket anchors held by 5th Corps' };
};

/** corps_readiness: 5th Corps operational readiness clears 0.40 — deep-advance
 *  floor (mirrors Sana 95's exploitation depth, higher than Tigar-Sloboda's
 *  0.30 deception floor). */
const corpsReadinessGrmec: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[PRIMARY_CORPS]) {
        return { green: false, reason: '5th Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, PRIMARY_CORPS);
    if (traits.operation_readiness < GRMEC_READINESS_FLOOR) {
        return {
            green: false,
            reason: '5th Corps operational readiness below the deep-advance floor',
        };
    }
    return {
        green: true,
        reason: '5th Corps operational readiness sufficient for a deep ridge breakout',
    };
};

/** enemy_weakness: at least one Grmeč ridge target OSID is RS-controlled
 *  (live state). If VRS already lost Grmeč to other emergent causes, the
 *  opportunity disappears — this is a real signal, not a calendar surface. */
const enemyWeaknessGrmec: AxisPredicate = (state) => {
    let rs = 0;
    for (const osid of GRMEC_OBJECTIVES) {
        const ctrl = getPoliticalControllerOSID(state, osid, undefined);
        if (ctrl === 'RS') rs++;
    }
    if (rs === 0) {
        return { green: false, reason: 'no Grmeč ridge targets remain in enemy hands' };
    }
    return { green: true, reason: 'Grmeč ridge targets still in enemy hands — breakout windows remain' };
};

/** commander_confidence: live 5th Corps commander state present (Dudaković's
 *  surprise-doctrine premise — the op only makes sense if the corps has a
 *  live commander state). */
const commanderConfidenceGrmec: AxisPredicate = (state) => {
    const cs = state.military.corps_command?.[PRIMARY_CORPS]?.commander_state;
    if (!cs) {
        return { green: false, reason: 'no 5th Corps commander state available' };
    }
    return { green: true, reason: '5th Corps commander state present' };
};

/** logistics: optional. Tighter ceiling (90) than Tigar-Sloboda's 95 — a deep
 *  advance into the Grmeč ridge needs supply margin. Satisfies
 *  min_optional_axes:1. */
const logisticsGrmec: AxisPredicate = (state) => {
    const pressure = getFactionLiveSupplyPressure(state, 'RBiH');
    if (pressure >= GRMEC_LOGISTICS_PRESSURE_CEILING) {
        return { green: false, reason: 'RBiH supply pressure too high for a deep ridge breakout' };
    }
    return { green: true, reason: 'RBiH supply pressure within deep-advance margin' };
};

/** force_quality: institutional `axis_coordination` signal. Grmeč 94 commits
 *  6 of 9 brigades along a single deep-advance axis with 501st/502nd
 *  spearhead and 503rd/505th/510th/511th in depth — multi-brigade
 *  coordination on one axis is the relevant force-quality trait (distinct
 *  from `corps_readiness` which gates on `operation_readiness`). LANE E
 *  second-optional so logistics-saturation alone cannot block. */
const GRMEC_AXIS_COORDINATION_FLOOR = 0.40;
const forceQualityGrmec: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[PRIMARY_CORPS]) {
        return { green: false, reason: '5th Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, PRIMARY_CORPS);
    if (traits.axis_coordination < GRMEC_AXIS_COORDINATION_FLOOR) {
        return {
            green: false,
            reason: '5th Corps axis-coordination below threshold for a six-brigade deep advance',
        };
    }
    return {
        green: true,
        reason: '5th Corps axis-coordination sufficient to mass spearhead + depth across one axis',
    };
};

// ─── Catalog entry ──────────────────────────────────────────────────────────

export const GRMEC_94_OPPORTUNITY: OperationOpportunityDef = {
    opportunity_id: 'grmec_94',
    // ANCHOR-GARRISON (rulings §161): the set stagingAccessGrmec requires held.
    pocket_survival_osids: GRMEC_POCKET_SURVIVAL_OSIDS,
    name: 'Operation Grmeč 94',
    tier: 'T1',
    faction: 'RBiH',
    primary_corps: PRIMARY_CORPS,
    family: 'fifth_corps',
    axes: GRMEC_AXES,
    staging_osid: 'op:bihac:bihac_2',
    planning_duration: 4,
    min_attack_outcome: 'repulsed',
    citations: [
        'BB2 pp.546-547, 555 — 25 Oct 1994 5th Corps surprise breakout from Bihać pocket; Grabež plateau barracks captured day 1; Kulen Vakuf taken; Bosanska Krupa encircled but not captured by 31 Oct; ~250 km² high-water gain SE of Bihać; spearheaded by 501st/502nd with 503rd/505th/510th/511th in support; VRS counter under Milovanović from late Oct',
        'docs/plans/late-war-5th-corps-opportunities-design.md §4.5 (Grmeč 94 precursor)',
    ],
    historical_exit_class: 'partial_success',
    // CANONICAL prerequisite mapping — design-doc §4.5 prereq wishlist mapped
    // to the 9-axis substrate vocabulary:
    //   - "pocket_survival" (design wishlist)  → folded into staging_access
    //     REQUIRED (matches Sana / Tigar / APWB architectural pattern).
    //   - "corps_readiness"                    → required (deep-advance floor 0.40).
    //   - "enemy_weakness"                     → required (at least one ridge target
    //     RS-controlled — real live signal, not calendar gate).
    //   - "commander_confidence"               → required (Dudaković surprise-doctrine
    //     premise; commander_state must be present).
    //   - "logistics"                          → optional (deep-advance supply margin;
    //     satisfies min_optional_axes:1).
    //   - "alliance_context"                   → n_a (Grmeč 94 is pre-Storm and does
    //     NOT depend on Storm/Oluja unlike Sana 95 — historian: Grmeč is the precursor
    //     that historically triggers Pauk crisis).
    //   - political_authorization, weather_season: n_a per prompt.
    prerequisites: {
        date_window: 'required',
        political_authorization: 'n_a',
        corps_readiness: 'required',
        logistics: 'optional',
        staging_access: 'required',           // pocket-survival (Sana mirror)
        weather_season: 'n_a',
        commander_confidence: 'required',
        enemy_weakness: 'required',
        alliance_context: 'n_a',              // pre-Storm precursor; not Storm-gated
        force_quality: 'optional',            // LANE E: axis_coordination as second optional
        min_optional_axes: 1,
    },
    evaluators: {
        date_window: dateWindowGrmec,
        political_authorization: alwaysGreen,
        corps_readiness: corpsReadinessGrmec,
        logistics: logisticsGrmec,
        staging_access: stagingAccessGrmec,
        weather_season: alwaysGreen,
        commander_confidence: commanderConfidenceGrmec,
        enemy_weakness: enemyWeaknessGrmec,
        alliance_context: alwaysGreen,
        force_quality: forceQualityGrmec,
    },
    staff_recommendation: 'approve',
};

/** Catalog export for this family. Sana 95 (Phase 3) + Tigar-Sloboda 94
 *  (LANE C Phase 2) + APWB Pressure 94 (LANE C Phase 3) + T3 defensive triad
 *  Una 94 / Breza 94 / Pauk 94/95 (LANE C Phase 4) + Grmeč 94 precursor
 *  (LANE C Phase 5) are live. */
export const FIFTH_CORPS_OPPORTUNITIES: readonly OperationOpportunityDef[] = [
    SANA_95_OPPORTUNITY,
    TIGAR_SLOBODA_94_OPPORTUNITY,
    APWB_PRESSURE_94_OPPORTUNITY,
    UNA_94_OPPORTUNITY,
    BREZA_94_OPPORTUNITY,
    PAUK_94_95_OPPORTUNITY,
    GRMEC_94_OPPORTUNITY,
];
