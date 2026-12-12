/**
 * operation_opportunity_catalog_central_bosnia.ts
 *
 * Phase 2 operation-opportunity family: Central Bosnia / Konjic / Vlasic / Kupres.
 *
 * Non-sensitive Ring 1 territorial operation family. The proposal authorizes
 * ARBiH 1st/3rd/4th Corps and HRHB/HVO/HV territorial military operations in Central
 * Bosnia. It does not add civilian-harm levers, new rupture behavior, or
 * combat math.
 */

import type { GameState, FormationId } from '../../state/game_state.js';
import { getPoliticalControllerOSID } from '../../state/settlement_control.js';
import { isFederationHeldDependencyAnchor } from './federation_held_anchor.js';
import type {
    AxisPredicate,
    OperationOpportunityDef,
    OpportunityAxisDef,
} from './operation_opportunities.js';
import { computeCorpsOperationReadiness } from './corps_operation_readiness.js';
import { findBrigadeLiveOperationAnywhere } from './corps_operation_helpers.js';
import { isWesternTheaterRuptured } from './operation_storm_theater.js';
import { getFactionLiveSupplyPressure } from './supply_condition.js';
import { isEligibleOperationFormation, MIN_ATTACK_PERSONNEL } from '../../state/formation_constants.js';
import { MAX_EXHAUSTION_FOR_OPERATION } from './bot_constants.js';

// The Travnik/Vlašić and Bugojno/Donji Vakuf operations belong to the ARBiH 7th Corps
// (Alagić, Travnik), formed 26 Feb 1994 from the western half of the 3rd Corps. Its
// brigades move to it at week 99 (formation_lifecycle_events.json corps_reorganisation),
// before any operation here opens, so the catalog hosts them where the live brigades and
// sector truth are; a host corps that does not own the brigades would be stripped empty
// by final operation reconciliation.
const PRIMARY_CORPS = 'arbih_7th_corps';
/** Zenica brigades kept on the Vlašić ridge as a 3rd Corps supporting axis. */
const VLASIC_SUPPORT_CORPS = 'arbih_3rd_corps';
const DONJI_VAKUF_PRIMARY_CORPS = 'arbih_7th_corps';
const KUPRES_CINCAR_PRIMARY_CORPS = 'hvo_tomislavgrad';
const BEHAR_I_PRIMARY_CORPS = 'arbih_1st_corps';

const BEHAR_I_STAGING_BUDOZELJE = 'op:vares:budozelje_2';
const BEHAR_I_OBJECTIVE_TOLJENAK = 'op:vares:toljenak';
const BEHAR_I_READINESS_FLOOR = 0.36;
const BEHAR_I_AXIS_COORDINATION_FLOOR = 0.35;
const BEHAR_I_SUPPLY_PRESSURE_CEILING = 90;

// Source facts: BB1 printed pp.239 / PDF pp.276 records the 4th Corps main
// offensive on 11-12 September 1994, Bijela occupied on 15 September, and the
// renewed Borci-Glavaticevo line offensive on 23 September. BB2 printed
// pp.495-497 / PDF pp.514-516 lists the 443rd (Suad Alic) and 450th light in
// the Konjic OOB. Model assumptions, not source claims: preparation from turn
// 127, allocation of these three brigades, the Bijela then Glavaticevo
// OSID sequence, and Glavaticevo as regional coverage. Exact town-capture date
// and exclusive participation are not proved.
const KONJIC_PRIMARY_CORPS = 'arbih_4th_corps';
const KONJIC_STAGING = 'op:konjic:konjic_2';
const KONJIC_OBJECTIVES: readonly string[] = [
    'op:konjic:bijela_2',
    'op:konjic:glavaticevo_2',
    // Calibration assumption (apr1995/oct1995): Ljuta, south of Glavaticevo on the
    // same Borci-Glavaticevo line, is painted RS through apr1994 and RBiH from apr1995.
    // Its capture in this offensive is a model placement; the date is not sourced.
    'op:konjic:ljuta',
];
const KONJIC_READINESS_FLOOR = 0.36;
const KONJIC_AXIS_COORDINATION_FLOOR = 0.35;
const KONJIC_SUPPLY_PRESSURE_CEILING = 90;

const KONJIC_AXES: readonly OpportunityAxisDef[] = [{
    axis_id: 'bijela_glavaticevo',
    name: 'Bijela-Glavaticevo Line',
    corps: KONJIC_PRIMARY_CORPS,
    // Model allocation: the 443rd and 450th are the authored core. BBII printed
    // pp.495-497 / PDF pp.514-516 states the 43rd and 49th were probably
    // reinforced by corps-level reserves including at least the 4th Muslimski.
    // This supports likely reinforcement, not proved exact brigade participation
    // or an exclusive roster.
    // Calibration assumption (owner directive 2026-11-05), not a sourced roster: the 443rd is
    // left off this axis. In the model it stands at Goražde Faočići in September 1994 and, once
    // assigned, fights its way west through Foča and Kalinovik cells painted RS at April 1995.
    // calib-oct95bc KA (rulings §471 item 4): calibration assumption (owner directive
    // 2026-11-05), not a sourced roster. The 448th Liberation, idle at Mostar Istok in no op from
    // t0 to t136 in both modes, adds weight: in h the axis's forecast stayed 1.20-1.36 against the
    // 1.5 opening gate at t128-132 and the offensive never fought. A catalog opportunity is dated
    // by its window, so nothing is reserved before t127 (§337, §453).
    brigades: [
        'arbih_450th_light' as FormationId,
        'arbih_4th_muslim_light' as FormationId,
        'arbih_448th_liberation' as FormationId,
    ],
    objectives: KONJIC_OBJECTIVES,
    staging_osid: KONJIC_STAGING,
}];

const BEHAR_I_AXES: readonly OpportunityAxisDef[] = [{
    axis_id: 'nisici_plateau',
    name: 'Nišići Plateau',
    corps: BEHAR_I_PRIMARY_CORPS,
    // These are current-model allocations for the Vareš/Breza predecessor force
    // pool. Their displayed later formation names are not claims that a historical
    // 162nd, 164th, or 126th Brigade captured Toljenak in November 1994.
    // Calibration assumption (owner directive 2026-11-05), not a sourced roster: the 164th
    // stays on Župča (painted RBiH at April 1995); taking it onto this axis at t133 left
    // Župča to the SRK at t136 (calib2 apr1995 P8). The Toljenak Attack (Model) takes the hill.
    brigades: [
        'arbih_162nd_mountain' as FormationId,
    ],
    objectives: [BEHAR_I_OBJECTIVE_TOLJENAK],
    staging_osid: BEHAR_I_STAGING_BUDOZELJE,
}];

const STAGING_TRAVNIK = 'op:travnik:travnik_2';
const STAGING_TURBE = 'op:travnik:turbe_2';
const STAGING_CUKLE = 'op:travnik:cukle_2';

// Wave 24C (2026-05-23): ordered for OSID-adjacency reachability per the
// catalog-sweep audit (docs/40_reports/audits/20260523_CATALOG_ADJACENCY_SWEEP.md
// §c-vlasic). gornje_krcevine has no baseline-HRHB/RBiH neighbor, so starting
// there would abort the axis at step 1 with 0 captures. paklarevo is adjacent to
// STAGING_TURBE and is therefore the first target; its capture advances the axis
// to gornje_krcevine.
//
// 2026-09-28 owner-approved scope correction (PROJECT_LEDGER.md "Owner approval
// for March Vlašić objective scope"; 2026-09-02 Historian ruling
// docs/PROJECT_LEDGER_ARCHIVE_2026Q3.md:8714-8781): removed `op:travnik:varosluk`
// (Komar). Domet-1 (20-24 Mar 1995) took the Vlašić massif and stopped at
// Sečevo/Kostolac (inside paklarevo) plus Vitovlje (inside gornje_krcevine);
// Komar belongs to the September 1995 Donji Vakuf advance and is NOT re-homed here.
const VLASIC_TRAVNIK_RIDGE_OBJECTIVES: readonly string[] = [
    'op:travnik:paklarevo',
    'op:travnik:gornje_krcevine',
];

const VLASIC_STAGING_ANCHORS: readonly string[] = [
    STAGING_TRAVNIK,
    STAGING_TURBE,
    STAGING_CUKLE,
];

const VLASIC_ENEMY_TARGETS: readonly string[] = [
    ...VLASIC_TRAVNIK_RIDGE_OBJECTIVES,
];

const VLASIC_READINESS_FLOOR = 0.36;
const VLASIC_AXIS_COORDINATION_FLOOR = 0.35;
const VLASIC_SUPPLY_PRESSURE_CEILING = 90;
const FEDERATION_ALLIANCE_FLOOR = 0.50;

const DONJI_VAKUF_STAGING_GRACANICA = 'op:bugojno:gracanica';
const DONJI_VAKUF_STAGING_KOPCIC = 'op:bugojno:kopcic_2';
const DONJI_VAKUF_STAGING_TURBE = 'op:travnik:turbe_2';
const DONJI_VAKUF_STAGING_ANCHORS: readonly string[] = [
    DONJI_VAKUF_STAGING_TURBE,
    DONJI_VAKUF_STAGING_GRACANICA,
    DONJI_VAKUF_STAGING_KOPCIC,
];

// Calibration 2026-11-06: Oborci (adj donji_vakuf_2 and babin_potok_2) moved from tenth to
// third, and Korenici + Jemanlici moved to a parallel 707th axis (below). As the tail of a
// ten-objective serial axis they fell at t186-188 and missed October 1995 when it ran late.
const DONJI_VAKUF_OBJECTIVES: readonly string[] = [
    'op:donji_vakuf:komar_2',
    'op:donji_vakuf:donji_vakuf_2',
    'op:donji_vakuf:oborci_2',
    'op:donji_vakuf:babin_potok_2',
    'op:donji_vakuf:kutanja',
    'op:donji_vakuf:torlakovac_2',
    'op:donji_vakuf:pribraca_2',
    'op:donji_vakuf:prusac_2',
];

const DONJI_VAKUF_EAST_OBJECTIVES: readonly string[] = [
    'op:donji_vakuf:korenici',  // adj donji_vakuf_2 ✓
    'op:donji_vakuf:jemanlici', // adj donji_vakuf_2 + korenici ✓
    // calib2 oct1995 part 4, bundle X (§230): calibration assumption (owner directive 2026-11-05),
    // not a sourced roster. The 707th holds Jemanlići at t183 and stands idle at the t184 stand-down,
    // while the Komar line reaches Pribrača one turn after it. Pribrača (adj jemanlici ✓) is its next cell.
    'op:donji_vakuf:pribraca_2',
];

const DONJI_VAKUF_READINESS_FLOOR = 0.36;
const DONJI_VAKUF_AXIS_COORDINATION_FLOOR = 0.35;
const DONJI_VAKUF_SUPPLY_PRESSURE_CEILING = 90;

const KUPRES_CINCAR_STAGING_LIVNO = 'op:livno:livno_2';
const KUPRES_CINCAR_STAGING_TOMISLAVGRAD = 'op:duvno:tomislavgrad_2';
// Retained as identifiers (referenced by axis `staging_osid` fields below) but
// deliberately NOT in the precondition anchors list — see comment on
// KUPRES_CINCAR_STAGING_ANCHORS.
const KUPRES_CINCAR_STAGING_KUPRES = 'op:kupres:kupres_2';
const KUPRES_CINCAR_STAGING_GORAVCI = 'op:kupres:goravci';
void KUPRES_CINCAR_STAGING_GORAVCI;

// 2026-05-22 Wave 3B-A.1 (forensics memo
// docs/40_reports/audits/20260522_FORENSICS_5_BLOCKED_ARBIH_OPS.md §3 kupres_cincar_94):
// previously the anchors list also included op:kupres:kupres_2 and op:kupres:goravci,
// but those are RS-held targets the op is supposed to take — listing them as
// REQUIRED-HRHB-HELD precondition staging anchors creates a circular precondition.
// Trimmed to the genuine HVO/HV western-Herzegovina staging spine (Livno +
// Tomislavgrad). The Kupres identifier is still used as axis `staging_osid` for
// the axis that converges on Kupres area — that field accepts non-Federation-held
// OSIDs because it's about route geometry, not pre-held precondition.
const KUPRES_CINCAR_STAGING_ANCHORS: readonly string[] = [
    KUPRES_CINCAR_STAGING_LIVNO,
    KUPRES_CINCAR_STAGING_TOMISLAVGRAD,
];

// 2026-05-22 Wave 7 cascade unblock (forensics memo
// docs/40_reports/audits/20260522_WAVE_7_OPS_NO_FIRE_N1966.md §4 + Option B
// recommendation, and proposal memo
// docs/40_reports/proposals/20260522_KUPRES_CINCAR_FIX.md):
// Added op:kupres:kupres_2 as an explicit objective so a successful Cincar
// actually flips the Kupres-town anchor that gates the downstream
// staging_access predicate of mistral_1_95 and jajce_95. The historical
// Operation Cincar (Nov 1994) DID take Kupres town itself per BB Vol. I
// p. 243 (Kupres fell 3 Nov 1994; Donji Malovan 1 Nov) and Vol. II Annex 58,
// pp. 507-511 — the previous three-objective shoulder-only definition was a
// calibration artefact, not a historical reconstruction. Insertion order
// (bucovaca → kupres_2 → donji_malovan → novo_selo_2) follows the axis in
// BB Vol. I p. 243 (Sujica - Donji Malovan - Kupres). Bučovača as a named
// objective is a game-data choice, not a BB toponym.
// Wave 22 (2026-05-23): reordered for OSID-adjacency reachability.
// docs/40_reports/audits/20260523_SUBSEGMENT_REFRESH_INVESTIGATION.md verified
// sub-segment refresh works correctly after bucovaca capture, but bucovaca and
// kupres_2 are NOT OSID-adjacent per operational_contact_graph.json — they
// share donji_malovan + goravci as common neighbors but no direct edge. The
// previous [bucovaca, kupres_2, ...] order put an unreachable objective second,
// the per-axis brigade brain returned no_approach_osid every turn, axis idle-
// stalled → max_failures abort after 8 turns with only bucovaca captured.
// New order targets bucovaca-adjacent OSIDs first (donji_malovan, goravci),
// then kupres_2 (now adjacent via either captured shoulder), then novo_selo_2.
const KUPRES_CINCAR_OBJECTIVES: readonly string[] = [
    'op:kupres:bucovaca',
    'op:kupres:donji_malovan',
    'op:kupres:kupres_2',
    'op:kupres:novo_selo_2',
    // Calibration stage 2 (W1): goravci last. ARBiH's 7th Corps contests it from
    // 20 Oct 1994 (BB2 Annex 58); after Washington an ally-taken current objective
    // ends the operation as political_blocked before Kupres falls (S0.7 read).
    'op:kupres:goravci',
];

const KUPRES_CINCAR_GLAMOC_SHOULDER_OBJECTIVES: readonly string[] = [
    'op:glamoc:glamoc_2',
    'op:glamoc:pribelja',
    'op:glamoc:vidimlije_2',
];

const KUPRES_CINCAR_READINESS_FLOOR = 0.34;
const KUPRES_CINCAR_AXIS_COORDINATION_FLOOR = 0.34;
const KUPRES_CINCAR_SUPPLY_PRESSURE_CEILING = 90;

const VLASIC_AXES: readonly OpportunityAxisDef[] = [
    {
        axis_id: 'vlasic_travnik_ridge',
        name: 'Travnik Ridge Line',
        corps: PRIMARY_CORPS,
        // The 712th, 737th and 705th moved here from the deleted 'vlasic_skender_vakuf'
        // axis. They fought in DOMET-1 — BB2 puts ~10 brigades / 20,900-24,500 men under
        // Alagic on this operation — so deleting them outright was historically wrong, and
        // measurably so: the first cut of this fix (188w n3) LOST op:travnik:gornje_krcevine,
        // which contains VITOVLJE, the VRS "Vlasic" Operational Group headquarters that
        // Domet-1 demonstrably took. The ridge axis could not reach it three brigades light.
        // They belong on the ridge, which is where the operation actually went.
        brigades: [
            'arbih_17th_vitezka_mountain' as FormationId,
            'arbih_706th_muslim_mountain' as FormationId,
            'arbih_727th_slavna' as FormationId,
            'arbih_712th_mountain' as FormationId,
            'arbih_737th_muslim_light' as FormationId,
            'arbih_705th_slavna_mountain' as FormationId,
            // MODELED theater allocation under owner paint-calibration
            // authority, not a documented March 1995 order. The 717th is a
            // 7th Corps reserve unit; the Guards are a General Staff loan.
            'arbih_guards_brigade' as FormationId,
            'arbih_717th_slavna_mountain' as FormationId,
        ],
        objectives: VLASIC_TRAVNIK_RIDGE_OBJECTIVES,
        staging_osid: STAGING_TURBE,
    },
    {
        // The Zenica brigades of the modeled allocation stay in the 3rd Corps when the 7th
        // forms, so they support the ridge from their own corps (cross-corps axis, as in the
        // Ozren continuation). Same objectives and staging. Splitting the former single axis
        // of 11 keeps the minimum commitment at 5 (floor(8/2) + floor(3/2)).
        axis_id: 'vlasic_zenica_support',
        name: 'Zenica Support',
        corps: VLASIC_SUPPORT_CORPS,
        brigades: [
            'arbih_7th_vitezka_muslim_liberation' as FormationId,
            'arbih_314th_slavna_liberation' as FormationId,
            'arbih_303rd_vitezka_mountain' as FormationId,
        ],
        objectives: VLASIC_TRAVNIK_RIDGE_OBJECTIVES,
        staging_osid: STAGING_TURBE,
    },
];

// REMOVED 2026-09-02: the 'vlasic_skender_vakuf' ("Skender Vakuf Shoulder") axis, whose
// objectives were op:skender_vakuf:{donji_koricani, imljani_2, javorani_2, knezevo_2}.
//
// THE ARBiH NEVER HELD ANY OF THEM, AT ANY DATE. Knezevo IS Skender Vakuf town: the VRS
// 22nd Infantry Bde HQ *and* 1st Knezevo Light Infantry Bde HQ for the whole war
// (BB2 Annex 55, KB p.493), an SDS-declared Serb municipality from 12 April 1991
// (Karadzic TJ, D1889), and secure Serb rear area in August 1992 — the Trnopolje convoy
// drove THROUGH it to reach the line of separation before the Koricanske Stijene massacre
// (Karadzic TJ paras 1833-1841). All three villages are in Knezevo municipality, RS, today.
// The one event that looks like a capture is not one: UN reporting has 1,200+ Serb civilians
// EVACUATING Imljani by 25 March 1995 — civilians fleeing an offensive 12 km away, not a
// front line moving. All four cells are painted RS at ALL FOUR checkpoints.
//
// The real operation is DOMET-1 (04:30 20 March – 24 March 1995, ARBiH 7th Corps under
// Brig. Gen. Mehmed Alagic), and its recorded terminal line ends at Secevo/Kostolac — which
// is inside op:travnik:paklarevo, an objective the RIDGE axis correctly retains. Domet-1
// took the Vlasic massif and stopped; it did not cross the Ugar into Skender Vakuf. The
// post-Dayton IEBL follows the Ugar here, splitting the pre-war municipality into Knezevo
// (RS) and Dobretici (Federation).
//
// MEASURED COST OF LEAVING IT IN, from the 188w pair on 2026-09-02: imljani_2 t159,
// javorani_2 t160 and knezevo_2 t161 each captured a cell painted RS at oct1995 (-3), and
// donji_koricani t156 did the same at apr1995 (-1).
//
// UPDATE 2026-09-28: the Komar misattribution is corrected — op:travnik:varosluk is no
// longer an objective of the ridge axis (see VLASIC_TRAVNIK_RIDGE_OBJECTIVES above and
// PROJECT_LEDGER.md "Owner approval for March Vlašić objective scope"). Re-homing Komar to
// the SEPTEMBER 1995 Donji Vakuf advance (~w180) still is not done here. Retiming the ridge
// axis to Domet-1 (~w152) is a separate candidate and is likewise not part of this change:
// this change only narrows the March target set.
//
// donji_koricani carries one caveat: the Historian seat marked its wartime control NOT
// ESTABLISHED. It is Croat-majority (5,088/5,566), painted RS at oct1995, and Federation
// post-Dayton — consistent under the repo rule that oct1995 is the ceasefire line and not the
// IEBL, but no source was found either way. It is removed here because the painted reference
// says RS, not because its history is settled.
//
// The 712th, 737th and 705th brigades DID take part in Domet-1 (BB2 lists ~10 brigades).
// Re-committing them to the ridge axis is a brigade-weighting question for the 1995 lane;
// this change only stops the operation attacking ground it never took.

const VLASIC_RIDGE_PROBE_AXES: readonly OpportunityAxisDef[] = [
    {
        axis_id: 'vlasic_ridge_probe',
        name: 'Travnik Ridge Probe',
        corps: PRIMARY_CORPS,
        brigades: [
            'arbih_17th_vitezka_mountain' as FormationId,
            'arbih_706th_muslim_mountain' as FormationId,
            'arbih_727th_slavna' as FormationId,
        ],
        objectives: VLASIC_TRAVNIK_RIDGE_OBJECTIVES,
        staging_osid: STAGING_TURBE,
    },
];

const DONJI_VAKUF_AXES: readonly OpportunityAxisDef[] = [
    {
        axis_id: 'donji_vakuf_komar_line',
        name: 'Donji Vakuf Komar Line',
        corps: DONJI_VAKUF_PRIMARY_CORPS,
        brigades: [
            'arbih_17th_vitezka_mountain' as FormationId,
            'arbih_705th_slavna_mountain' as FormationId,
            'arbih_706th_muslim_mountain' as FormationId,
            'arbih_707th_slavna_mountain' as FormationId,
            'arbih_727th_slavna' as FormationId,
        ],
        objectives: DONJI_VAKUF_OBJECTIVES,
        staging_osid: DONJI_VAKUF_STAGING_TURBE,
    },
    {
        // MODELED allocation (calibration 2026-11-06): the 707th detaches once the Komar
        // line holds Donji Vakuf town. It does not claim the 707th took these villages.
        axis_id: 'donji_vakuf_east_707th',
        name: 'Donji Vakuf East (707th handoff)',
        corps: DONJI_VAKUF_PRIMARY_CORPS,
        brigades: [],
        objectives: DONJI_VAKUF_EAST_OBJECTIVES,
        staging_osid: 'op:donji_vakuf:donji_vakuf_2',
        preserve_objective_sequence: true,
        phase_gate: {
            main_axis_id: 'donji_vakuf_komar_line',
            requires_operation_captures: ['op:donji_vakuf:donji_vakuf_2'],
            handoff: {
                brigade_id: 'arbih_707th_slavna_mountain' as FormationId,
                source_axis_id: 'donji_vakuf_komar_line',
            },
        },
    },
    {
        // Calibration assumption (oct1995): Varošluk, removed from the March ridge axis by
        // owner approval (painted RS at apr1995), is painted RBiH at oct1995. It is placed in
        // the September 1995 Donji Vakuf advance, which takes the adjacent Komar line. The
        // 737th held the Paklarevo shoulder after Domet-1. Exact date and actor are not sourced.
        axis_id: 'donji_vakuf_varosluk',
        name: 'Paklarevo - Varošluk',
        corps: DONJI_VAKUF_PRIMARY_CORPS,
        brigades: ['arbih_737th_muslim_light' as FormationId],
        objectives: ['op:travnik:varosluk'],
        staging_osid: 'op:travnik:paklarevo',
    },
];

// 2026-05-22 Wave 7 cascade unblock: brigade pool widened from 4 → 6 brigades.
// SCRT diagnostic (docs/40_reports/audits/20260522_WAVE_7_OPS_NO_FIRE_N1966.md)
// shows only 2 brigades launched at t=132 (kreimir_iv + tomislav, total 3600
// personnel, force_ratio_estimate=0.127, total_attacks=0, recovery_reason=
// defender_power_too_high). Root cause: hv_5th_guards_karlovac and
// hv_7th_guards_varazdin were both status=inactive at runtime (HVO undelivery
// investigation 20260522_HVO_UNDELIVERY_INVESTIGATION.md), and hv_4th_guards_split
// — HV loan brigade, a scenario choice. BB Vol. I p. 243 says only that the HV
// probably helped plan and execute Cincar; the 4th Guards is documented in
// Skok-2 (BB Vol. I pp. 299-300) and Ljeto 95 (pp. 364-367)
// — was never in the catalog pool at all. Pool now includes 4 historically
// attestable ACTIVE-at-t=132 brigades plus the two legacy HV entries (kept for
// when HV undelivery is fixed):
//   - hrhb_kralj_petar_kreimir_iv_brigade — HVO Tomislavgrad, af=0 (OOB data;
//     not named in BB. BB names the 1st-3rd HVO Guards for Cincar: Vol. II
//     Annex 58, p. 511.)
//   - hrhb_kralj_tomislav_brigade — HVO Tomislavgrad, af=8 (OOB data; not
//     named in BB. BB names the 1st-3rd HVO Guards for Cincar: Vol. II
//     Annex 58, p. 511.)
//   - hvo_rama_brigade — HVO Tomislavgrad, af=0 (OOB/ICTY Prlić; not in BB:
//     Rama covered Prozor-Kupres approach for the Cincar axis; ICTY Prlić
//     IT-04-74-T trial record on HVO Tomislavgrad operative group composition)
//   - hv_4th_guards_split — HV loan brigade, hvo_tomislavgrad after
//     HV_PREPARATION_DELAY. Its retained-n13 four-turn lead before the t132
//     Cincar window is a scenario choice anchored to BB1 printed p.243, which
//     dates Cincar beginning 1 Nov 1994 and says Croatian Army forces almost
//     certainly helped plan and probably execute it. ICTY Gotovina IT-06-90-T
//     §44-58 confirms HV 4th Guards
//     cross-border employment on the Livno-Kupres-Grahovo axis from late 1994)
//   - hv_5th_guards_karlovac, hv_7th_guards_varazdin — retained for plausibility
//     symmetry; currently inactive at runtime but become available once HV
//     activation undelivery is resolved.
const KUPRES_CINCAR_AXES: readonly OpportunityAxisDef[] = [
    {
        axis_id: 'kupres_cincar_line',
        name: 'Kupres Line',
        corps: KUPRES_CINCAR_PRIMARY_CORPS,
        brigades: [
            // engine audit 17c §631 C1 (sourced): BB2 Annex 58 (printed pp. 508-511, Chart 2)
            // names the 1st HVO Guards Brigade (it stayed at Kupres after Cincar-94) and the
            // 2nd (-) and 3rd (-) HVO Guards: "three of the four Guards brigades" were the
            // backbone, with HVO corps-level artillery (p. 508; BB1 p. 243). Main-staff reserves:
            // named here they join by elite loan at spawn (in window), so nothing is held earlier.
            'hvo_1st_guard_abb' as FormationId,
            'hvo_2nd_guard_mechanized' as FormationId,
            'hvo_3rd_guard_jastrebovi' as FormationId,
            'hrhb_kralj_petar_kreimir_iv_brigade' as FormationId,
            'hrhb_kralj_tomislav_brigade' as FormationId,
            'hvo_rama_brigade' as FormationId,
            'hv_4th_guards_split' as FormationId,
            'hv_5th_guards_karlovac' as FormationId,
            'hv_7th_guards_varazdin' as FormationId,
        ],
        objectives: KUPRES_CINCAR_OBJECTIVES,
        staging_osid: KUPRES_CINCAR_STAGING_LIVNO,
    },
];

// 2026-05-22 Wave 7: HRHB-only (no HV loan) variant now includes hvo_rama_brigade
// alongside the two HVO Tomislavgrad core brigades. HVO-alone composition:
// the 1st-3rd HVO Guards, 60th Bn, special police and corps artillery per
// BB Vol. I p. 243 and Vol. II Annex 58 p. 511; the Tomislavgrad brigades are
// the game's OOB proxy, before the HV cross-border integration; with this
// addition the variant carries 3 brigades and is a more credible fallback when the HV pool is unavailable.
const KUPRES_LINE_ONLY_AXES: readonly OpportunityAxisDef[] = [
    {
        axis_id: 'kupres_cincar_line_only',
        name: 'Kupres Line Only',
        corps: KUPRES_CINCAR_PRIMARY_CORPS,
        brigades: [
            'hrhb_kralj_petar_kreimir_iv_brigade' as FormationId,
            'hrhb_kralj_tomislav_brigade' as FormationId,
            'hvo_rama_brigade' as FormationId,
        ],
        objectives: KUPRES_CINCAR_OBJECTIVES,
        staging_osid: KUPRES_CINCAR_STAGING_LIVNO,
    },
];

const KUPRES_GLAMOC_SHOULDER_AXES: readonly OpportunityAxisDef[] = [
    {
        axis_id: 'kupres_glamoc_shoulder',
        name: 'Glamoc Shoulder',
        corps: KUPRES_CINCAR_PRIMARY_CORPS,
        brigades: [
            'hv_5th_guards_karlovac' as FormationId,
            'hv_7th_guards_varazdin' as FormationId,
        ],
        objectives: KUPRES_CINCAR_GLAMOC_SHOULDER_OBJECTIVES,
        staging_osid: KUPRES_CINCAR_STAGING_KUPRES,
    },
];

// Calibrated allocation choice: 146 is the last measured free week before
// Strijela claims the 712th/727th at 147. This reserves the existing authored
// ridge force; it is not a sourced historical preparation date.
const dateWindowVlasic: AxisPredicate = (_state, turn) => {
    if (turn < 146) return { green: false, reason: 'February 1995 planning window for spring Central Bosnia operation not yet open' };
    if (turn > 166) return { green: false, reason: 'spring 1995 Central Bosnia operation window has closed' };
    if (turn < 150) return { green: true, reason: 'within calibrated advance-preparation window for spring Central Bosnia operation' };
    return { green: true, reason: 'within February 1995 planning / spring Central Bosnia operation window' };
};

const allianceContextVlasic: AxisPredicate = (state) => {
    const alliance = state.political?.war_alliance_rbih_hrhb ?? 0;
    if (alliance < FEDERATION_ALLIANCE_FLOOR) {
        return { green: false, reason: 'post-Washington Federation coordination below threshold' };
    }
    return { green: true, reason: 'post-Washington Federation coordination holds' };
};

const stagingAccessVlasic: AxisPredicate = (state) => {
    // 2026-05-22 Wave 3B-C (forensics memo
    // docs/40_reports/audits/20260522_FORENSICS_5_BLOCKED_ARBIH_OPS.md §3
    // vlasic_ridge_95): accept either RBiH OR HRHB as Federation-held staging.
    // After the Stupni Do flip (Nov 1993) and Washington Agreement (Mar 1994),
    // central-Bosnia Federation operations stage from a mix of RBiH-held and
    // HRHB-held OSIDs in the Travnik/Vitez corridor. The original predicate
    // rejected HRHB-held cukle_2 as "not 3rd Corps" — pre-Federation logic
    // that no longer matches the post-Washington alliance reality. Also: use
    // `!= null` to catch both null (unpainted) and undefined (paint-gap) OSIDs.
    for (const osid of VLASIC_STAGING_ANCHORS) {
        const ctrl = getPoliticalControllerOSID(state, osid, undefined);
        if (ctrl != null && ctrl !== 'RBiH' && ctrl !== 'HRHB') {
            return { green: false, reason: 'Travnik staging anchor no longer Federation-held' };
        }
    }
    return { green: true, reason: 'Travnik staging anchors Federation-held' };
};

const enemyWeaknessVlasic: AxisPredicate = (state) => {
    let enemyHeld = 0;
    for (const osid of VLASIC_ENEMY_TARGETS) {
        const ctrl = getPoliticalControllerOSID(state, osid, undefined);
        if (ctrl === 'RS') enemyHeld++;
    }
    if (enemyHeld === 0) {
        return { green: false, reason: 'no Vlasic ridge objectives remain in enemy hands' };
    }
    return { green: true, reason: 'Vlasic ridge objectives remain in enemy hands' };
};

const corpsReadinessVlasic: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[PRIMARY_CORPS]) {
        return { green: false, reason: '7th Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, PRIMARY_CORPS as FormationId);
    if (traits.operation_readiness < VLASIC_READINESS_FLOOR) {
        return { green: false, reason: '7th Corps readiness below Central Bosnia operation floor' };
    }
    return { green: true, reason: '7th Corps readiness sufficient for Central Bosnia operation' };
};

const logisticsVlasic: AxisPredicate = (state) => {
    const pressure = getFactionLiveSupplyPressure(state, 'RBiH');
    if (pressure >= VLASIC_SUPPLY_PRESSURE_CEILING) {
        return { green: false, reason: 'RBiH supply pressure too high for sustained ridge operation' };
    }
    return { green: true, reason: 'RBiH supply pressure within ridge-operation margin' };
};

const commanderConfidenceVlasic: AxisPredicate = (state) => {
    const commanderState = state.military.corps_command?.[PRIMARY_CORPS]?.commander_state;
    if (!commanderState) {
        return { green: false, reason: '7th Corps commander state unavailable' };
    }
    return { green: true, reason: '7th Corps commander state present' };
};

const forceQualityVlasic: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[PRIMARY_CORPS]) {
        return { green: false, reason: '7th Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, PRIMARY_CORPS as FormationId);
    if (traits.axis_coordination < VLASIC_AXIS_COORDINATION_FLOOR) {
        return { green: false, reason: '7th Corps axis coordination below two-axis ridge threshold' };
    }
    return { green: true, reason: '7th Corps axis coordination supports a two-axis ridge operation' };
};

const weatherSeasonVlasic: AxisPredicate = (_state, turn) => {
    if (turn < 154) return { green: false, reason: 'late-winter mountain conditions still constrain ridge action' };
    return { green: true, reason: 'spring mountain conditions are acceptable for ridge action' };
};

// ─── Paklarevo local concentration model ─────────────────────────────────────
// MODELED allocation, not an attested historical order. The retained trace has
// the ridge's first Paklarevo fall at155 with nine attackers and no force
// shortage; the published profile had already taken Paklarevo at113 through a
// generated operation. This bounded local model tests whether the existing
// supplied 3rd Corps trio can deliver the same target at the first fresh
// post-exhaustion eligibility, without reserving them earlier or changing any
// force, supply, intel or combat rule.
const PAKLAREVO_MODEL_OBJECTIVE = 'op:travnik:paklarevo';
const PAKLAREVO_MODEL_STAGING = STAGING_TURBE;
const PAKLAREVO_MODEL_TRIO = [
    'arbih_712th_mountain',
    'arbih_727th_slavna',
    'arbih_770th_slavna_mountain',
] as const;
const PAKLAREVO_MODEL_READINESS_FLOOR = 0.36;
const PAKLAREVO_MODEL_SUPPLY_CEILING = 90;
const PAKLAREVO_MODEL_AXES: readonly OpportunityAxisDef[] = [{
    axis_id: 'paklarevo_local_concentration',
    name: 'Paklarevo Local Concentration',
    corps: PRIMARY_CORPS,
    // Exact local trio only. 708th is deliberately excluded: it is the sole
    // Medini defender against six RS formations in Komar. This is a modeled
    // local allocation, not a named historical offensive or order.
    brigades: [...PAKLAREVO_MODEL_TRIO] as FormationId[],
    objectives: [PAKLAREVO_MODEL_OBJECTIVE],
    staging_osid: PAKLAREVO_MODEL_STAGING,
}];

// 2026-11-06 re-timing (calibration assumption, not a sourced date). The old
// single turn 123 never fired: Operacija Ihlas (123-128) and Sjena (128-133)
// held the 712th. 139 is the last turn before Operacija Slap claims the 712th at
// 140 (measured: first eligible at 139, Paklarevo falls 142 = 19-25 Dec 1994).
// Narrowed from 133-139 to 139 after the camps rebalance merge: the 3rd Corps
// became eligible at 137, opened before the 770th reached Turbe, and the 712th's
// lone attacks were repulsed (188w n43). Opening at 139 restores the joint attack.
//
// Why Gornje Krcevine needs this: the COHA exception admits Operation Vlasic
// Ridge at receipt 155 only, and its serial axis can take one objective per
// week. Starting from an RS Paklarevo it takes Paklarevo at 155 and only the
// 17th is in Paklarevo at 156; its lone attack is morale-absorbed and the rest
// of the group arrives at 158, so Gornje Krcevine waits for COHA expiry (161).
// With Paklarevo already held, Vlasic planning stages the group INTO Paklarevo
// and the 155 opening takes Gornje Krcevine (Vitovlje) in the Domet-1 week.
const PAKLAREVO_MODEL_FIRST_TURN = 139;
const PAKLAREVO_MODEL_LAST_TURN = 139;
const dateWindowPaklarevoModel: AxisPredicate = (_state, turn) => {
    if (turn < PAKLAREVO_MODEL_FIRST_TURN) return { green: false, reason: 'Paklarevo local model window not yet open' };
    if (turn > PAKLAREVO_MODEL_LAST_TURN) return { green: false, reason: 'Paklarevo local model window has closed' };
    return { green: true, reason: 'within the turn-139 Paklarevo local model window' };
};

const stagingAccessPaklarevoModel: AxisPredicate = (state) => {
    const controller = getPoliticalControllerOSID(state, PAKLAREVO_MODEL_STAGING, undefined);
    return controller === 'RBiH'
        ? { green: true, reason: 'Turbe remains an ordinary friendly assembly approach' }
        : { green: false, reason: 'Turbe is not friendly-held for the local Paklarevo assembly' };
};

const enemyWeaknessPaklarevoModel: AxisPredicate = (state) => {
    const controller = getPoliticalControllerOSID(state, PAKLAREVO_MODEL_OBJECTIVE, undefined);
    return controller === 'RS'
        ? { green: true, reason: 'Paklarevo remains in enemy hands' }
        : { green: false, reason: 'Paklarevo is no longer an enemy-held objective' };
};

const corpsReadinessPaklarevoModel: AxisPredicate = (state) => {
    const cmd = state.military.corps_command?.[PRIMARY_CORPS];
    if (!cmd) return { green: false, reason: '7th Corps command not present in this scenario' };
    if (cmd.corps_exhaustion > MAX_EXHAUSTION_FOR_OPERATION) {
        return { green: false, reason: `7th Corps exhaustion ${cmd.corps_exhaustion} above ordinary operation threshold ${MAX_EXHAUSTION_FOR_OPERATION}` };
    }
    const traits = computeCorpsOperationReadiness(state, PRIMARY_CORPS as FormationId);
    if (traits.operation_readiness < PAKLAREVO_MODEL_READINESS_FLOOR) {
        return { green: false, reason: '7th Corps readiness below Paklarevo local operation floor' };
    }
    return { green: true, reason: '7th Corps exhaustion and readiness permit ordinary local preparation' };
};

const logisticsPaklarevoModel: AxisPredicate = (state) => {
    const pressure = getFactionLiveSupplyPressure(state, 'RBiH');
    return pressure >= PAKLAREVO_MODEL_SUPPLY_CEILING
        ? { green: false, reason: 'RBiH supply pressure too high for the Paklarevo local operation' }
        : { green: true, reason: 'RBiH supply pressure within the ordinary Paklarevo margin' };
};

const forceQualityPaklarevoModel: AxisPredicate = (state) => {
    const cmd = state.military.corps_command?.[PRIMARY_CORPS];
    if (!cmd) return { green: false, reason: '7th Corps command not present in this scenario' };
    if (cmd.og_slots > 0 && cmd.active_ogs.length >= cmd.og_slots) {
        return { green: false, reason: 'No ordinary operational-group slot remains for the Paklarevo model' };
    }
    for (const brigadeId of PAKLAREVO_MODEL_TRIO) {
        const formation = state.military.formations?.[brigadeId as FormationId];
        if (!formation) return { green: false, reason: `${brigadeId} is missing` };
        if (formation.faction !== 'RBiH') return { green: false, reason: `${brigadeId} is not RBiH` };
        const owner = formation.corps_id ?? (formation as { own_corps_cmd?: string }).own_corps_cmd;
        if (owner !== PRIMARY_CORPS) return { green: false, reason: `${brigadeId} is not a 7th Corps formation` };
        if (!isEligibleOperationFormation(formation)) return { green: false, reason: `${brigadeId} is not eligible for an operation` };
        if ((formation.personnel ?? 0) < MIN_ATTACK_PERSONNEL) return { green: false, reason: `${brigadeId} is below the ordinary attack floor` };
        if ((formation.disrupted_turns ?? 0) > 0) return { green: false, reason: `${brigadeId} is disrupted` };
        const movement = state.military.brigade_movement_state?.[brigadeId as FormationId]?.status;
        if (movement === 'in_transit' || movement === 'packing') {
            return { green: false, reason: `${brigadeId} is already moving` };
        }
        if (findBrigadeLiveOperationAnywhere(state, brigadeId as FormationId)) {
            return { green: false, reason: `${brigadeId} is already committed to a live operation` };
        }
    }
    return { green: true, reason: 'All exact local trio formations are available and unconflicted' };
};

const dateWindowDonjiVakuf: AxisPredicate = (_state, turn) => {
    // Balkan Battlegrounds I printed p.382 (notes680-681/685-688, p.420):
    // earlier 24 July and 12 August attacks failed; renewed 7th Corps attacks
    // around Donji Vakuf/Komar began 10 September, with town entry/capture
    // 13-14 September. A local retrospective places initial fighting on 9
    // September, the same modeled week. Completed turn179 covers 4-10 September.
    // Lower bound178 is only a weekly approximation allowing ordinary earliest
    // execution on179; it does not assert a historical preparation day, force
    // execution, or change the upper bound, planning_duration, evaluators,
    // readiness/logistics gates, 7th Corps hosting or any other field.
    if (turn < 178) return { green: false, reason: 'September 1995 Donji Vakuf window not yet open' };
    if (turn > 180) return { green: false, reason: 'September 1995 Donji Vakuf window has closed' };
    return { green: true, reason: 'within September 1995 Donji Vakuf operation window' };
};

const allianceContextDonjiVakuf: AxisPredicate = (state) => {
    if (!isWesternTheaterRuptured(state)) {
        return { green: false, reason: 'Operation Storm theater rupture has not opened the western collapse window' };
    }
    return { green: true, reason: 'Operation Storm theater rupture opens the western collapse window' };
};

const stagingAccessDonjiVakuf: AxisPredicate = (state) => {
    for (const osid of DONJI_VAKUF_STAGING_ANCHORS) {
        const ctrl = getPoliticalControllerOSID(state, osid, undefined);
        if (ctrl !== null && ctrl !== 'RBiH') {
            return { green: false, reason: 'Bugojno staging anchor no longer held by 7th Corps' };
        }
    }
    return { green: true, reason: 'Bugojno staging anchors held for the Donji Vakuf operation' };
};

const enemyWeaknessDonjiVakuf: AxisPredicate = (state) => {
    let enemyHeld = 0;
    for (const osid of [...DONJI_VAKUF_OBJECTIVES, ...DONJI_VAKUF_EAST_OBJECTIVES]) {
        const ctrl = getPoliticalControllerOSID(state, osid, undefined);
        if (ctrl === 'RS') enemyHeld++;
    }
    if (enemyHeld === 0) {
        return { green: false, reason: 'no Donji Vakuf objectives remain in enemy hands' };
    }
    return { green: true, reason: 'Donji Vakuf objectives remain in enemy hands' };
};

const corpsReadinessDonjiVakuf: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[DONJI_VAKUF_PRIMARY_CORPS]) {
        return { green: false, reason: '7th Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, DONJI_VAKUF_PRIMARY_CORPS as FormationId);
    if (traits.operation_readiness < DONJI_VAKUF_READINESS_FLOOR) {
        return { green: false, reason: '7th Corps readiness below Donji Vakuf operation floor' };
    }
    return { green: true, reason: '7th Corps readiness sufficient for Donji Vakuf operation' };
};

const logisticsDonjiVakuf: AxisPredicate = (state) => {
    const pressure = getFactionLiveSupplyPressure(state, 'RBiH');
    if (pressure >= DONJI_VAKUF_SUPPLY_PRESSURE_CEILING) {
        return { green: false, reason: 'RBiH supply pressure too high for Donji Vakuf operation' };
    }
    return { green: true, reason: 'RBiH supply pressure within Donji Vakuf margin' };
};

const commanderConfidenceDonjiVakuf: AxisPredicate = (state) => {
    const commanderState = state.military.corps_command?.[DONJI_VAKUF_PRIMARY_CORPS]?.commander_state;
    if (!commanderState) {
        return { green: false, reason: '7th Corps commander state unavailable' };
    }
    return { green: true, reason: '7th Corps commander state present' };
};

const forceQualityDonjiVakuf: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[DONJI_VAKUF_PRIMARY_CORPS]) {
        return { green: false, reason: '7th Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, DONJI_VAKUF_PRIMARY_CORPS as FormationId);
    if (traits.axis_coordination < DONJI_VAKUF_AXIS_COORDINATION_FLOOR) {
        return { green: false, reason: '7th Corps axis coordination below Donji Vakuf threshold' };
    }
    return { green: true, reason: '7th Corps axis coordination supports Donji Vakuf' };
};

const weatherSeasonDonjiVakuf: AxisPredicate = () => (
    { green: true, reason: 'September conditions are acceptable for Donji Vakuf' }
);

const dateWindowKupresCincar: AxisPredicate = (_state, turn) => {
    if (turn < 132) return { green: false, reason: 'autumn 1994 Kupres/Cincar window not yet open' };
    if (turn > 142) return { green: false, reason: 'autumn 1994 Kupres/Cincar window has closed' };
    return { green: true, reason: 'within autumn 1994 Kupres/Cincar operation window' };
};

const allianceContextKupresCincar: AxisPredicate = (state) => {
    const alliance = state.political?.war_alliance_rbih_hrhb ?? 0;
    if (alliance < FEDERATION_ALLIANCE_FLOOR) {
        return { green: false, reason: 'post-Washington Federation coordination below Kupres/Cincar threshold' };
    }
    return { green: true, reason: 'post-Washington Federation coordination supports Kupres/Cincar' };
};

const stagingAccessKupresCincar: AxisPredicate = (state) => {
    // Required rear-area anchors must be explicitly HRHB-held. Missing
    // controller data cannot satisfy a historical staging precondition.
    for (const osid of KUPRES_CINCAR_STAGING_ANCHORS) {
        const ctrl = getPoliticalControllerOSID(state, osid, undefined);
        if (ctrl !== 'HRHB') {
            return { green: false, reason: 'Livno-Tomislavgrad staging anchors are not Federation-held' };
        }
    }
    return { green: true, reason: 'Livno-Tomislavgrad staging anchors are Federation-held' };
};

const enemyWeaknessKupresCincar: AxisPredicate = (state) => {
    let enemyHeld = 0;
    for (const osid of KUPRES_CINCAR_OBJECTIVES) {
        const ctrl = getPoliticalControllerOSID(state, osid, undefined);
        if (ctrl === 'RS') enemyHeld++;
    }
    if (enemyHeld === 0) {
        return { green: false, reason: 'no Kupres/Cincar objectives remain in enemy hands' };
    }
    return { green: true, reason: 'Kupres/Cincar objectives remain in enemy hands' };
};

const corpsReadinessKupresCincar: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[KUPRES_CINCAR_PRIMARY_CORPS]) {
        return { green: false, reason: 'HVO Tomislavgrad command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, KUPRES_CINCAR_PRIMARY_CORPS as FormationId);
    if (traits.operation_readiness < KUPRES_CINCAR_READINESS_FLOOR) {
        return { green: false, reason: 'HVO Tomislavgrad readiness below Kupres/Cincar operation floor' };
    }
    return { green: true, reason: 'HVO Tomislavgrad readiness sufficient for Kupres/Cincar operation' };
};

const logisticsKupresCincar: AxisPredicate = (state) => {
    const pressure = getFactionLiveSupplyPressure(state, 'HRHB');
    if (pressure >= KUPRES_CINCAR_SUPPLY_PRESSURE_CEILING) {
        return { green: false, reason: 'HRHB supply pressure too high for sustained Kupres/Cincar operation' };
    }
    return { green: true, reason: 'HRHB supply pressure within Kupres/Cincar margin' };
};

const commanderConfidenceKupresCincar: AxisPredicate = (state) => {
    const commanderState = state.military.corps_command?.[KUPRES_CINCAR_PRIMARY_CORPS]?.commander_state;
    if (!commanderState) {
        return { green: false, reason: 'HVO Tomislavgrad commander state unavailable' };
    }
    return { green: true, reason: 'HVO Tomislavgrad commander state present' };
};

const forceQualityKupresCincar: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[KUPRES_CINCAR_PRIMARY_CORPS]) {
        return { green: false, reason: 'HVO Tomislavgrad command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, KUPRES_CINCAR_PRIMARY_CORPS as FormationId);
    if (traits.axis_coordination < KUPRES_CINCAR_AXIS_COORDINATION_FLOOR) {
        return { green: false, reason: 'HVO Tomislavgrad axis coordination below Kupres/Cincar threshold' };
    }
    return { green: true, reason: 'HVO Tomislavgrad axis coordination supports Kupres/Cincar' };
};

const weatherSeasonKupresCincar: AxisPredicate = (_state, turn) => {
    if (turn < 136) return { green: false, reason: 'early-autumn mountain conditions still constrain Kupres/Cincar' };
    return { green: true, reason: 'autumn mountain conditions are acceptable for Kupres/Cincar' };
};

const alwaysGreen: AxisPredicate = () => ({ green: true, reason: 'not applicable for this family' });

// One admission week keeps the canonical earliest-ready boundary at t134 and,
// on the retained-like two-proxy route, delivers both brigades for t135 execution.
const dateWindowBeharI: AxisPredicate = (_state, turn) => {
    if (turn < 133) return { green: false, reason: 'BEHAR-I preparation window not yet open' };
    if (turn > 133) return { green: false, reason: 'BEHAR-I preparation window has closed' };
    return { green: true, reason: 'within the bounded BEHAR-I preparation window' };
};

const stagingAccessBeharI: AxisPredicate = (state) => {
    return getPoliticalControllerOSID(state, BEHAR_I_STAGING_BUDOZELJE, undefined) === 'RBiH'
        ? { green: true, reason: 'Budoželje assembly area remains RBiH-held' }
        : { green: false, reason: 'Budoželje assembly area is not RBiH-held' };
};

const enemyWeaknessBeharI: AxisPredicate = (state) => {
    return getPoliticalControllerOSID(state, BEHAR_I_OBJECTIVE_TOLJENAK, undefined) === 'RS'
        ? { green: true, reason: 'Toljenak remains an RS-held objective' }
        : { green: false, reason: 'Toljenak is no longer an RS-held objective' };
};

const corpsReadinessBeharI: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[BEHAR_I_PRIMARY_CORPS]) {
        return { green: false, reason: '1st Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, BEHAR_I_PRIMARY_CORPS as FormationId);
    return traits.operation_readiness >= BEHAR_I_READINESS_FLOOR
        ? { green: true, reason: '1st Corps readiness sufficient for BEHAR-I allocation' }
        : { green: false, reason: '1st Corps readiness below BEHAR-I operation floor' };
};

const logisticsBeharI: AxisPredicate = (state) => {
    const pressure = getFactionLiveSupplyPressure(state, 'RBiH');
    return pressure < BEHAR_I_SUPPLY_PRESSURE_CEILING
        ? { green: true, reason: 'RBiH live supply pressure within ordinary operation margin' }
        : { green: false, reason: 'RBiH live supply pressure too high for BEHAR-I allocation' };
};

const commanderConfidenceBeharI: AxisPredicate = (state) => {
    return state.military.corps_command?.[BEHAR_I_PRIMARY_CORPS]?.commander_state
        ? { green: true, reason: '1st Corps commander state present' }
        : { green: false, reason: '1st Corps commander state unavailable' };
};

const forceQualityBeharI: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[BEHAR_I_PRIMARY_CORPS]) {
        return { green: false, reason: '1st Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, BEHAR_I_PRIMARY_CORPS as FormationId);
    return traits.axis_coordination >= BEHAR_I_AXIS_COORDINATION_FLOOR
        ? { green: true, reason: '1st Corps axis coordination supports BEHAR-I allocation' }
        : { green: false, reason: '1st Corps axis coordination below BEHAR-I threshold' };
};

const allianceContextBeharI: AxisPredicate = (state) => {
    return (state.political?.war_alliance_rbih_hrhb ?? 0) >= FEDERATION_ALLIANCE_FLOOR
        ? { green: true, reason: 'post-Washington Federation context holds' }
        : { green: false, reason: 'post-Washington Federation context below threshold' };
};

const weatherSeasonBeharI: AxisPredicate = () => ({
    green: true,
    reason: 'bounded October-November mountain operation window',
});

export const BEHAR_I_94_OPPORTUNITY: OperationOpportunityDef = {
    opportunity_id: 'behar_i_94',
    name: 'Operation Behar-I',
    tier: 'T1',
    faction: 'RBiH',
    primary_corps: BEHAR_I_PRIMARY_CORPS,
    family: 'central_bosnia_vlasic',
    axes: BEHAR_I_AXES,
    staging_osid: BEHAR_I_STAGING_BUDOZELJE,
    planning_duration: 3,
    citations: [
        'docs/40_reports/implemented/20261023_BEHAR_I_TOLJENAK_CANDIDATE.md - medium-confidence Nišići/Toljenak regional allocation; current-model predecessor allocation only, with no exact capturing formation claim',
        'Prvi korpus ARBiH, printed p.279 / PDF p.281 - 5-6 November Nišići plateau offensive and Toljenak result',
        'Rasim Delić vol. 2 pp.68-69 - BEHAR-I, 6-7 November, Toljenak among captured places',
        'Balkan Battlegrounds vol. 1, printed pp.237-238 / PDF pp.274-275 - regional offensive and retained gains',
    ],
    historical_exit_class: 'partial_success',
    prerequisites: {
        date_window: 'required',
        political_authorization: 'n_a',
        corps_readiness: 'required',
        logistics: 'optional',
        staging_access: 'required',
        weather_season: 'optional',
        commander_confidence: 'optional',
        enemy_weakness: 'required',
        alliance_context: 'required',
        force_quality: 'optional',
        min_optional_axes: 2,
    },
    evaluators: {
        date_window: dateWindowBeharI,
        political_authorization: alwaysGreen,
        corps_readiness: corpsReadinessBeharI,
        logistics: logisticsBeharI,
        staging_access: stagingAccessBeharI,
        weather_season: weatherSeasonBeharI,
        commander_confidence: commanderConfidenceBeharI,
        enemy_weakness: enemyWeaknessBeharI,
        alliance_context: allianceContextBeharI,
        force_quality: forceQualityBeharI,
    },
    staff_recommendation: 'approve',
};

export const KUPRES_CINCAR_94_OPPORTUNITY: OperationOpportunityDef = {
    opportunity_id: 'kupres_cincar_94',
    name: 'Operation Cincar / Kupres',
    tier: 'T1',
    faction: 'HRHB',
    primary_corps: KUPRES_CINCAR_PRIMARY_CORPS,
    family: 'central_bosnia_vlasic',
    axes: KUPRES_CINCAR_AXES,
    staging_osid: KUPRES_CINCAR_STAGING_LIVNO,
    planning_duration: 4,
    min_attack_outcome: 'repulsed',
    citations: [
        'docs/research/2026-05-01-late-war-operation-opportunity-research.md - Central Bosnia / Vlasic / Kupres candidates',
        'docs/plans/late-war-central-bosnia-vlasic-kupres-design.md - Central Bosnia family sensitive-history boundary',
        'src/sim/combat/triggered_operations.ts - legacy Mistral note that Cincar/Kupres is the dependency node for later Glamac/Western Bosnia logic',
    ],
    historical_exit_class: 'partial_success',
    prerequisites: {
        date_window: 'required',
        political_authorization: 'n_a',
        corps_readiness: 'required',
        logistics: 'optional',
        staging_access: 'required',
        weather_season: 'optional',
        commander_confidence: 'optional',
        enemy_weakness: 'required',
        alliance_context: 'required',
        force_quality: 'optional',
        min_optional_axes: 2,
    },
    evaluators: {
        date_window: dateWindowKupresCincar,
        political_authorization: alwaysGreen,
        corps_readiness: corpsReadinessKupresCincar,
        logistics: logisticsKupresCincar,
        staging_access: stagingAccessKupresCincar,
        weather_season: weatherSeasonKupresCincar,
        commander_confidence: commanderConfidenceKupresCincar,
        enemy_weakness: enemyWeaknessKupresCincar,
        alliance_context: allianceContextKupresCincar,
        force_quality: forceQualityKupresCincar,
    },
    variants: [
        {
            variant_id: 'kupres_line_only',
            name: 'Kupres Line Only',
            axes: KUPRES_LINE_ONLY_AXES,
            staging_osid: KUPRES_CINCAR_STAGING_LIVNO,
        },
        {
            variant_id: 'glamoc_shoulder',
            name: 'Glamoc Shoulder',
            axes: KUPRES_GLAMOC_SHOULDER_AXES,
            staging_osid: KUPRES_CINCAR_STAGING_KUPRES,
        },
    ],
    staff_recommendation: 'approve',
};

export const VLASIC_RIDGE_95_OPPORTUNITY: OperationOpportunityDef = {
    opportunity_id: 'vlasic_ridge_95',
    name: 'Operation Vlasic Ridge',
    tier: 'T1',
    faction: 'RBiH',
    primary_corps: PRIMARY_CORPS,
    family: 'central_bosnia_vlasic',
    axes: VLASIC_AXES,
    staging_osid: STAGING_TRAVNIK,
    // 2026-09-28 timing candidate: planning 4→2 so a t152-approved Vlašić
    // operation can begin executing in the week completed by receipt 155
    // (20-26 March 1995, the documented Domet-1 opening) rather than waiting
    // out a 4-turn planning window. The two-turn preparation is an explicit
    // model assumption, not a sourced historical preparation period.
    planning_duration: 2,
    min_attack_outcome: 'repulsed',
    // a10 A95 re-close (§638; §230 op data, calibration assumption, not a sourced value). Read only
    // while CATALOG-EXECUTION-MULT is ON (catalog_execution_mult.ts, default OFF). On the R1 line
    // the one COHA-exception week (t155) reads 0.69 (i, five brigades) against the 19th Krajina
    // on Paklarevo, and h ends in planning on its estimate (defender_too_strong). The pre-planned
    // Paklarevo Attack (Model) on the same ridge already runs at the 3.0 cap.
    execution_attack_power_mult: 3.0,
    citations: [
        'docs/research/2026-05-01-late-war-operation-opportunity-research.md - Central Bosnia / Vlasic-Kupres family backlog',
        'docs/plans/late-war-operation-opportunity-system-design.md - T1 opportunity proposal contract and failure model',
        'data/source/calibration/painted_control_apr1995.json + oct1995.json - Travnik/Vlasic ridge dated-control references',
    ],
    historical_exit_class: 'partial_success',
    prerequisites: {
        date_window: 'required',
        political_authorization: 'n_a',
        corps_readiness: 'required',
        logistics: 'optional',
        staging_access: 'required',
        weather_season: 'optional',
        commander_confidence: 'optional',
        enemy_weakness: 'required',
        alliance_context: 'required',
        force_quality: 'optional',
        min_optional_axes: 2,
    },
    evaluators: {
        date_window: dateWindowVlasic,
        political_authorization: alwaysGreen,
        corps_readiness: corpsReadinessVlasic,
        logistics: logisticsVlasic,
        staging_access: stagingAccessVlasic,
        weather_season: weatherSeasonVlasic,
        commander_confidence: commanderConfidenceVlasic,
        enemy_weakness: enemyWeaknessVlasic,
        alliance_context: allianceContextVlasic,
        force_quality: forceQualityVlasic,
    },
    variants: [
        {
            variant_id: 'ridge_probe',
            name: 'Ridge Probe',
            axes: VLASIC_RIDGE_PROBE_AXES,
            staging_osid: STAGING_TURBE,
        },
    ],
    staff_recommendation: 'approve',
};

// Explicit model-only baseline. `did_not_launch` records that no sourced named
// historical offensive is being claimed here; it is NOT evidence that local
// combat did not occur around Paklarevo.
export const PAKLAREVO_LOCAL_94_MODEL_OPPORTUNITY: OperationOpportunityDef = {
    opportunity_id: 'paklarevo_local_94_model',
    name: 'Paklarevo Local Concentration (Model)',
    tier: 'T1',
    faction: 'RBiH',
    primary_corps: PRIMARY_CORPS,
    family: 'central_bosnia_vlasic',
    axes: PAKLAREVO_MODEL_AXES,
    staging_osid: PAKLAREVO_MODEL_STAGING,
    planning_duration: 2,
    citations: [],
    historical_exit_class: 'did_not_launch',
    prerequisites: {
        date_window: 'required',
        political_authorization: 'n_a',
        corps_readiness: 'required',
        logistics: 'required',
        staging_access: 'required',
        weather_season: 'n_a',
        commander_confidence: 'n_a',
        enemy_weakness: 'required',
        alliance_context: 'n_a',
        force_quality: 'required',
        min_optional_axes: 0,
    },
    evaluators: {
        date_window: dateWindowPaklarevoModel,
        political_authorization: alwaysGreen,
        corps_readiness: corpsReadinessPaklarevoModel,
        logistics: logisticsPaklarevoModel,
        staging_access: stagingAccessPaklarevoModel,
        weather_season: alwaysGreen,
        commander_confidence: alwaysGreen,
        enemy_weakness: enemyWeaknessPaklarevoModel,
        alliance_context: alwaysGreen,
        force_quality: forceQualityPaklarevoModel,
    },
    staff_recommendation: 'approve',
};

export const DONJI_VAKUF_95_OPPORTUNITY: OperationOpportunityDef = {
    opportunity_id: 'donji_vakuf_95',
    name: 'Operation Donji Vakuf 95',
    tier: 'T1',
    faction: 'RBiH',
    primary_corps: DONJI_VAKUF_PRIMARY_CORPS,
    family: 'central_bosnia_vlasic',
    axes: DONJI_VAKUF_AXES,
    staging_osid: DONJI_VAKUF_STAGING_TURBE,
    planning_duration: 3,
    min_attack_outcome: 'repulsed',
    citations: [
        'docs/40_reports/audits/20260521_OPERATIONS_EXPERT_BB_CODE_GAPS.md - Donji Vakuf 1995 ARBiH 7th Corps catalog gap',
        'data/source/calibration/painted_control_apr1995.json + oct1995.json - Donji Vakuf dated-control references',
        'docs/40_reports/audits/20260522_OPS_FORCE_TRAJECTORY_GATING.md - lowest-risk catalog-fill recommendation after opportunity lifecycle tracing',
    ],
    historical_exit_class: 'partial_success',
    prerequisites: {
        date_window: 'required',
        political_authorization: 'n_a',
        corps_readiness: 'required',
        logistics: 'optional',
        staging_access: 'required',
        weather_season: 'optional',
        commander_confidence: 'optional',
        enemy_weakness: 'required',
        alliance_context: 'required',
        force_quality: 'optional',
        min_optional_axes: 2,
    },
    evaluators: {
        date_window: dateWindowDonjiVakuf,
        political_authorization: alwaysGreen,
        corps_readiness: corpsReadinessDonjiVakuf,
        logistics: logisticsDonjiVakuf,
        staging_access: stagingAccessDonjiVakuf,
        weather_season: weatherSeasonDonjiVakuf,
        commander_confidence: commanderConfidenceDonjiVakuf,
        enemy_weakness: enemyWeaknessDonjiVakuf,
        alliance_context: allianceContextDonjiVakuf,
        force_quality: forceQualityDonjiVakuf,
    },
    staff_recommendation: 'approve',
};

const dateWindowKonjic: AxisPredicate = (_state, turn) => {
    if (turn < 127) return { green: false, reason: 'September 1994 Konjic operation window not yet open' };
    if (turn > 130) return { green: false, reason: 'September 1994 Konjic operation window has closed' };
    return { green: true, reason: 'within September 1994 Konjic operation window' };
};

const allianceContextKonjic: AxisPredicate = (state) => {
    const alliance = state.political?.war_alliance_rbih_hrhb ?? 0;
    if (alliance < FEDERATION_ALLIANCE_FLOOR) {
        return { green: false, reason: 'post-Washington Federation coordination below Konjic threshold' };
    }
    return { green: true, reason: 'post-Washington Federation coordination supports the Konjic operation' };
};

const stagingAccessKonjic: AxisPredicate = (state) => {
    const control = getPoliticalControllerOSID(state, KONJIC_STAGING, undefined);
    return control === 'RBiH'
        ? { green: true, reason: 'Konjic assembly area remains RBiH-held' }
        : { green: false, reason: 'Konjic assembly area is not RBiH-held' };
};

const enemyWeaknessKonjic: AxisPredicate = (state) => {
    const enemyHeld = KONJIC_OBJECTIVES.filter(
        (osid) => getPoliticalControllerOSID(state, osid, undefined) === 'RS',
    ).length;
    return enemyHeld > 0
        ? { green: true, reason: 'Bijela-Glavaticevo objectives remain in enemy hands' }
        : { green: false, reason: 'no Bijela-Glavaticevo objectives remain in enemy hands' };
};

const corpsReadinessKonjic: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[KONJIC_PRIMARY_CORPS]) {
        return { green: false, reason: '4th Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, KONJIC_PRIMARY_CORPS as FormationId);
    if (traits.operation_readiness < KONJIC_READINESS_FLOOR) {
        return { green: false, reason: '4th Corps readiness below Konjic operation floor' };
    }
    return { green: true, reason: '4th Corps readiness sufficient for the Konjic operation' };
};

const logisticsKonjic: AxisPredicate = (state) => {
    const pressure = getFactionLiveSupplyPressure(state, 'RBiH');
    if (pressure >= KONJIC_SUPPLY_PRESSURE_CEILING) {
        return { green: false, reason: 'RBiH supply pressure too high for the Konjic operation' };
    }
    return { green: true, reason: 'RBiH supply pressure within Konjic operation margin' };
};

const commanderConfidenceKonjic: AxisPredicate = (state) => {
    const commanderState = state.military.corps_command?.[KONJIC_PRIMARY_CORPS]?.commander_state;
    if (!commanderState) {
        return { green: false, reason: '4th Corps commander state unavailable' };
    }
    return { green: true, reason: '4th Corps commander state present' };
};

const forceQualityKonjic: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[KONJIC_PRIMARY_CORPS]) {
        return { green: false, reason: '4th Corps command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, KONJIC_PRIMARY_CORPS as FormationId);
    if (traits.axis_coordination < KONJIC_AXIS_COORDINATION_FLOOR) {
        return { green: false, reason: '4th Corps axis coordination below Konjic threshold' };
    }
    return { green: true, reason: '4th Corps axis coordination supports the Konjic operation' };
};

const weatherSeasonKonjic: AxisPredicate = () => ({
    green: true,
    reason: 'bounded September conditions are acceptable for the Konjic operation',
});

export const KONJIC_SEPTEMBER_94_OPPORTUNITY: OperationOpportunityDef = {
    opportunity_id: 'konjic_september_94',
    name: 'Konjic September Offensive',
    tier: 'T1',
    faction: 'RBiH',
    primary_corps: KONJIC_PRIMARY_CORPS,
    family: 'central_bosnia_vlasic',
    axes: KONJIC_AXES,
    staging_osid: KONJIC_STAGING,
    planning_duration: 2,
    // §619 re-close A95 (engine audit 17c): calibration assumption (§230), the catalog floor
    // other catalog entries use. Unset it defaulted to costly_victory: in h188_RC5r
    // (AWWV_DEBUG_AXIS_READINESS=Konjic) all three axis brigades stand adjacent to Bijela at t132,
    // the staged forecast reads 1.47 and the morale downgrade makes it a stalemate, so the op
    // ended opening_readiness:zero_eligible_axis at t133 without an attack.
    min_attack_outcome: 'repulsed',
    // Existing authored option only: after a decisive actual capture, advance
    // at most one same-axis supporter. This is a model coordination choice for
    // the concentration problem, not proved exact historical orders. It does
    // not change power, outcomes, occupation permissions, or other-axis units.
    coordinated_advance: true,
    citations: [
        'Balkan Battlegrounds I printed pp.239 / PDF pp.276 - 4th Corps main offensive 11-12 Sep 1994, Bijela occupied 15 Sep, renewed Borci-Glavaticevo line offensive 23 Sep',
        'Balkan Battlegrounds II printed pp.495-497 / PDF pp.514-516 - 443rd (Suad Alic) and 450th light in the Konjic OOB; the 43rd and 49th were probably reinforced by corps-level reserves including at least the 4th Muslimski (likely reinforcement, not proved exact brigade participation or an exclusive roster)',
        'Model assumptions only: turn 127 preparation, the three-brigade allocation, the Bijela then Glavaticevo OSID sequence and Glavaticevo regional coverage are calibration choices; exact town-capture date and exclusive participation are not proved',
    ],
    historical_exit_class: 'partial_success',
    prerequisites: {
        date_window: 'required',
        political_authorization: 'n_a',
        corps_readiness: 'required',
        logistics: 'optional',
        staging_access: 'required',
        weather_season: 'optional',
        commander_confidence: 'optional',
        enemy_weakness: 'required',
        alliance_context: 'required',
        force_quality: 'optional',
        min_optional_axes: 2,
    },
    evaluators: {
        date_window: dateWindowKonjic,
        political_authorization: alwaysGreen,
        corps_readiness: corpsReadinessKonjic,
        logistics: logisticsKonjic,
        staging_access: stagingAccessKonjic,
        weather_season: weatherSeasonKonjic,
        commander_confidence: commanderConfidenceKonjic,
        enemy_weakness: enemyWeaknessKonjic,
        alliance_context: allianceContextKonjic,
        force_quality: forceQualityKonjic,
    },
    staff_recommendation: 'approve',
};

// Calibration assumption (oct1995): Sitnik and Golubići are painted RS through apr1995
// and RBiH at oct1995, and no other operation targets them. This is a bounded model of the
// 4th Corps' summer 1995 pressure on the Treskavica approaches (the June 1995 ARBiH
// offensive window), not an attested operation, date or roster. The 4th Muslim already
// probes Sitnik from Bijela; the 443rd takes Ljuta in the September 1994 Konjic offensive.
// It is a catalog opportunity, not a pre-planned op, because a pre-planned op reserves its
// named brigades from turn 0 (getReservedPrePlannedBrigadeIds), which moved two Brčko cells
// at t105-108 when measured. Control changes only through ordinary combat.
const TRESKAVICA_STAGING = 'op:konjic:ljuta';
const TRESKAVICA_OBJECTIVES: readonly string[] = ['op:konjic:sitnik', 'op:kalinovik:golubici_2'];

const TRESKAVICA_AXES: readonly OpportunityAxisDef[] = [
    {
        axis_id: 'treskavica_sitnik',
        name: 'Treskavica Sitnik',
        corps: KONJIC_PRIMARY_CORPS,
        brigades: ['arbih_4th_muslim_light' as FormationId],
        objectives: ['op:konjic:sitnik'],
        staging_osid: 'op:konjic:bijela_2',
    },
    {
        axis_id: 'treskavica_golubici',
        name: 'Treskavica Golubići',
        corps: KONJIC_PRIMARY_CORPS,
        brigades: ['arbih_443rd_mountain' as FormationId],
        objectives: ['op:kalinovik:golubici_2'],
        staging_osid: TRESKAVICA_STAGING,
    },
];

const dateWindowTreskavica: AxisPredicate = (_state, turn) => {
    if (turn < 167) return { green: false, reason: 'June 1995 Treskavica window not yet open' };
    if (turn > 175) return { green: false, reason: 'summer 1995 Treskavica window has closed' };
    return { green: true, reason: 'within the June-July 1995 Treskavica window' };
};

const stagingAccessTreskavica: AxisPredicate = (state) => (
    getPoliticalControllerOSID(state, TRESKAVICA_STAGING, undefined) === 'RBiH'
        ? { green: true, reason: 'Ljuta assembly area is RBiH-held' }
        : { green: false, reason: 'Ljuta assembly area is not RBiH-held' }
);

const enemyWeaknessTreskavica: AxisPredicate = (state) => (
    TRESKAVICA_OBJECTIVES.some((osid) => getPoliticalControllerOSID(state, osid, undefined) === 'RS')
        ? { green: true, reason: 'Treskavica approach objectives remain in enemy hands' }
        : { green: false, reason: 'no Treskavica approach objectives remain in enemy hands' }
);

export const TRESKAVICA_95_OPPORTUNITY: OperationOpportunityDef = {
    opportunity_id: 'treskavica_95',
    name: 'Treskavica 95 (Model)',
    tier: 'T1',
    faction: 'RBiH',
    primary_corps: KONJIC_PRIMARY_CORPS,
    family: 'central_bosnia_vlasic',
    axes: TRESKAVICA_AXES,
    staging_osid: TRESKAVICA_STAGING,
    planning_duration: 2,
    citations: [
        'Model assumption only: painted RS at apr1995 and RBiH at oct1995 for Sitnik and Golubici; the June 1995 window, the two-brigade allocation and the axis split are calibration choices, not sourced facts',
    ],
    historical_exit_class: 'partial_success',
    prerequisites: {
        date_window: 'required',
        political_authorization: 'n_a',
        corps_readiness: 'required',
        logistics: 'optional',
        staging_access: 'required',
        weather_season: 'optional',
        commander_confidence: 'optional',
        enemy_weakness: 'required',
        alliance_context: 'required',
        force_quality: 'optional',
        min_optional_axes: 2,
    },
    evaluators: {
        date_window: dateWindowTreskavica,
        political_authorization: alwaysGreen,
        corps_readiness: corpsReadinessKonjic,
        logistics: logisticsKonjic,
        staging_access: stagingAccessTreskavica,
        weather_season: weatherSeasonKonjic,
        commander_confidence: commanderConfidenceKonjic,
        enemy_weakness: enemyWeaknessTreskavica,
        alliance_context: allianceContextKonjic,
        force_quality: forceQualityKonjic,
    },
    staff_recommendation: 'approve',
};

// ═══════════════════════════════════════════════════════════════════════════
// KUPRES_PHASE_2_94 — Operation Cincar Phase 2 / Kupres Town (Nov 1994)
//
// Historical record: BB Vol. I pp. 242-244 and Vol. II Annex 58 pp. 507-511,
// and Historija.ba "Početak
// operacije Cincar" (https://historija.ba/d/188-pocetak-operacije-cincar)
// document Cincar/Kupres-94 as a multi-step HVO-Tomislavgrad campaign:
//   - 3 Nov 1994: HVO Tomislavgrad takes the Bučovača-Kupres shoulder
//     (modelled by KUPRES_CINCAR_94_OPPORTUNITY above; n1968 confirmed this
//     captured op:kupres:bucovaca as a 4-star Solid Victory at t138).
//   - 3-7 Nov 1994: follow-on push from the captured shoulder into Kupres
//     town and the surrounding Goravci / Donji Malovan / Novo Selo ring.
//     HV cross-border reinforcement (4th Guards Split) is a model assumption
//     for Cincar; BB Vol. I p. 243 says only that the HV probably helped;
//     ICTY Gotovina IT-06-90-T §44-58 is the cite for the HV 4th Guards.
//
// Catalog rationale: n1968 (audit memo
// docs/40_reports/audits/20260522_WAVE_8_CASCADE_N1968.md) showed Cincar
// fired, captured bucovaca, then stalled 6 turns (t141-146, zero attacks)
// trying to push directly into Kupres town within the same opportunity, and
// aborted at max_failures with kupres_2 / donji_malovan / novo_selo_2 still
// RS-held. Mistral 1 (t160) and Jajce 95 (t178) both require kupres_2 = HRHB
// as a staging-dependency anchor, so the entire late-war HRHB cascade
// brick-walls at the Kupres-town garrison.
//
// Strategy B (this op) authors the historical Phase 2 follow-on as a SEPARATE
// opportunity gated on Cincar's bucovaca capture. Distinct from Strategy A
// (widening Cincar's pool) because: (1) per-axis MAX_TOTAL_FAILURES counter
// resets on a new op; (2) RECOVERY_DURATION = 3 lets brigades regenerate
// cohesion/morale; (3) forward-staging from the captured bucovaca shoulder
// gives short planning (2 turns) versus another long Livno-Tomislavgrad
// march; (4) preserves Cincar's working Wave 7B brigade pool untouched;
// (5) matches the BB Vol. I p. 243 sequence (Donji Malovan 1 Nov, Kupres
// 3 Nov) rather than collapsing
// a multi-day campaign into one mass push.
//
// Window: t148-t158. Lower bound = Cincar recovery completes t149 (per n1968
// AAR ended_turn). Upper bound = before Mistral 1's t160 window opens; since
// Phase 2 RECOVERY_DURATION = 3, brigades return to the corps pool by t161
// at latest, giving Mistral 1 a clean t160 launch.
//
// Citations:
//   - Balkan Battlegrounds Vol. I pp. 242-244; Vol. II Annex 58, pp. 507-511
//     (OOB chart p. 511) — Cincar/Kupres narrative and HVO OOB; sequencing
//     per BB Vol. I p. 243 (1-3 Nov).
//   - Historija.ba "Početak operacije Cincar"
//     (https://historija.ba/d/188-pocetak-operacije-cincar) — 3-7 Nov
//     campaign timeline.
//   - ICTY Prosecutor v. Gotovina et al., IT-06-90-T, Judgment 15 Apr 2011,
//     §44-58 — HV cross-border employment on Livno-Kupres-Grahovo axis.
//   - docs/40_reports/audits/20260522_WAVE_8_CASCADE_N1968.md — n1968 Cincar
//     stall AAR and Phase 2 recommendation.
//   - docs/research/2026-05-01-late-war-operation-opportunity-research.md
//     §6 — Cincar/Kupres as dependency node, Mistral/Summer/Storm should
//     not solve missing 1994 control alone.
// ═══════════════════════════════════════════════════════════════════════════

const KUPRES_PHASE_2_PRIMARY_CORPS = 'hvo_tomislavgrad';
const KUPRES_PHASE_2_STAGING_BUCOVACA = 'op:kupres:bucovaca';
const KUPRES_PHASE_2_READINESS_FLOOR = 0.30;
const KUPRES_PHASE_2_AXIS_COORDINATION_FLOOR = 0.30;
const KUPRES_PHASE_2_SUPPLY_PRESSURE_CEILING = 92;

// Phase 1 dependency: Cincar's captured shoulder MUST be HRHB-held. If RS has
// somehow retaken bucovaca, Phase 2 is geometrically impossible. Wave 9C
// inlined this check into stagingAccessKupresPhase2 — an anchor-array
// formulation caused the engine to route Phase 2 brigades toward bucovaca
// as a corridor waypoint instead of forward to the actual objectives.
// The constant is retained for cross-reference but no longer enumerated as
// an anchor array.

// Standard HVO Tomislavgrad rear staging spine (carried forward from Cincar
// for supply / commander headquarters access). Treat unpainted (null/undefined)
// as pass-through per Wave 3B-A.1 paint-gap pattern.
const KUPRES_PHASE_2_REAR_STAGING_ANCHORS: readonly string[] = [
    KUPRES_CINCAR_STAGING_LIVNO,
    KUPRES_CINCAR_STAGING_TOMISLAVGRAD,
];

const KUPRES_PHASE_2_SOUTHERN_OBJECTIVES: readonly string[] = [
    'op:kupres:donji_malovan',
    'op:kupres:kupres_2',
];

const KUPRES_PHASE_2_NORTHERN_OBJECTIVES: readonly string[] = [
    'op:kupres:goravci',
    'op:kupres:kupres_2',
    'op:kupres:novo_selo_2',
];

const KUPRES_PHASE_2_TARGETS: readonly string[] = [
    'op:kupres:donji_malovan',
    'op:kupres:goravci',
    'op:kupres:kupres_2',
    'op:kupres:novo_selo_2',
];

const KUPRES_PHASE_2_AXES: readonly OpportunityAxisDef[] = [
    {
        axis_id: 'kupres_phase_2_southern',
        name: 'Donji Malovan Thrust',
        corps: KUPRES_PHASE_2_PRIMARY_CORPS,
        brigades: [
            'hrhb_kralj_petar_kreimir_iv_brigade' as FormationId,
            'hvo_rama_brigade' as FormationId,
        ],
        objectives: KUPRES_PHASE_2_SOUTHERN_OBJECTIVES,
        staging_osid: KUPRES_CINCAR_STAGING_LIVNO,
    },
    {
        axis_id: 'kupres_phase_2_northern',
        name: 'Goravci Thrust',
        corps: KUPRES_PHASE_2_PRIMARY_CORPS,
        brigades: [
            'hrhb_kralj_tomislav_brigade' as FormationId,
            'hv_4th_guards_split' as FormationId,
            'hvo_1st_guard_abb' as FormationId,
        ],
        objectives: KUPRES_PHASE_2_NORTHERN_OBJECTIVES,
        staging_osid: KUPRES_CINCAR_STAGING_LIVNO,
    },
];

const KUPRES_PHASE_2_SOUTHERN_ONLY_AXES: readonly OpportunityAxisDef[] = [
    {
        axis_id: 'kupres_phase_2_southern',
        name: 'Donji Malovan Thrust (single-axis fallback)',
        corps: KUPRES_PHASE_2_PRIMARY_CORPS,
        brigades: [
            'hrhb_kralj_petar_kreimir_iv_brigade' as FormationId,
            'hvo_rama_brigade' as FormationId,
            'hrhb_kralj_tomislav_brigade' as FormationId,
        ],
        objectives: [
            'op:kupres:donji_malovan',
            'op:kupres:kupres_2',
            'op:kupres:novo_selo_2',
        ],
        staging_osid: KUPRES_CINCAR_STAGING_LIVNO,
    },
];

const dateWindowKupresPhase2: AxisPredicate = (_state, turn) => {
    if (turn < 148) return { green: false, reason: 'Cincar Phase 2 window not yet open (Cincar recovery still in progress)' };
    if (turn > 158) return { green: false, reason: 'Cincar Phase 2 window has closed (Mistral 1 t160 window approaching)' };
    return { green: true, reason: 'within Cincar Phase 2 Nov 1994 operation window' };
};

const allianceContextKupresPhase2: AxisPredicate = (state) => {
    const alliance = state.political?.war_alliance_rbih_hrhb ?? 0;
    if (alliance < FEDERATION_ALLIANCE_FLOOR) {
        return { green: false, reason: 'post-Washington Federation coordination below Cincar Phase 2 threshold' };
    }
    return { green: true, reason: 'post-Washington Federation coordination supports Cincar Phase 2' };
};

const stagingAccessKupresPhase2: AxisPredicate = (state) => {
    // Phase 1 dependency: Bučovača MUST be held by the Federation: the HRHB, or RBiH while the
    // engine's Federation state holds (MISTRAL-STAGING-FEDERATION, rulings §160.2). This is the
    // hard gate distinguishing Phase 2 from any standalone Kupres push — Phase 2 only makes sense
    // once Cincar's captured shoulder is locked in. Inlined here (Wave 9C) to avoid the engine
    // treating an anchor array as a routing waypoint list.
    {
        const bucovacaCtrl = getPoliticalControllerOSID(state, KUPRES_PHASE_2_STAGING_BUCOVACA, undefined);
        if (!isFederationHeldDependencyAnchor(state, bucovacaCtrl)) {
            return { green: false, reason: 'Bučovača (Cincar Phase 1 capture) is not HRHB-held — Phase 2 precondition fails' };
        }
    }
    // Rear staging spine: pass-through for unpainted OSIDs (Wave 3B-A.1
    // paint-gap pattern); only reject if a known-non-HRHB controller is set.
    for (const osid of KUPRES_PHASE_2_REAR_STAGING_ANCHORS) {
        const ctrl = getPoliticalControllerOSID(state, osid, undefined);
        if (ctrl != null && ctrl !== 'HRHB') {
            return { green: false, reason: 'Livno-Tomislavgrad rear staging anchors are not Federation-held' };
        }
    }
    return { green: true, reason: 'Bučovača and rear staging anchors are HRHB-held for Cincar Phase 2' };
};

const enemyWeaknessKupresPhase2: AxisPredicate = (state) => {
    let enemyHeld = 0;
    for (const osid of KUPRES_PHASE_2_TARGETS) {
        const ctrl = getPoliticalControllerOSID(state, osid, undefined);
        if (ctrl === 'RS') enemyHeld++;
    }
    if (enemyHeld === 0) {
        return { green: false, reason: 'no Cincar Phase 2 objectives remain in enemy hands' };
    }
    return { green: true, reason: 'Cincar Phase 2 objectives remain in enemy hands' };
};

const corpsReadinessKupresPhase2: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[KUPRES_PHASE_2_PRIMARY_CORPS]) {
        return { green: false, reason: 'HVO Tomislavgrad command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, KUPRES_PHASE_2_PRIMARY_CORPS as FormationId);
    if (traits.operation_readiness < KUPRES_PHASE_2_READINESS_FLOOR) {
        return { green: false, reason: 'HVO Tomislavgrad readiness below Cincar Phase 2 floor (post-Cincar exhaustion)' };
    }
    return { green: true, reason: 'HVO Tomislavgrad readiness sufficient for Cincar Phase 2' };
};

const logisticsKupresPhase2: AxisPredicate = (state) => {
    const pressure = getFactionLiveSupplyPressure(state, 'HRHB');
    if (pressure >= KUPRES_PHASE_2_SUPPLY_PRESSURE_CEILING) {
        return { green: false, reason: 'HRHB supply pressure too high for Cincar Phase 2 push' };
    }
    return { green: true, reason: 'HRHB supply pressure within Cincar Phase 2 margin' };
};

const commanderConfidenceKupresPhase2: AxisPredicate = (state) => {
    const commanderState = state.military.corps_command?.[KUPRES_PHASE_2_PRIMARY_CORPS]?.commander_state;
    if (!commanderState) {
        return { green: false, reason: 'HVO Tomislavgrad commander state unavailable for Cincar Phase 2' };
    }
    return { green: true, reason: 'HVO Tomislavgrad commander state present for Cincar Phase 2' };
};

const forceQualityKupresPhase2: AxisPredicate = (state) => {
    if (!state.military.corps_command?.[KUPRES_PHASE_2_PRIMARY_CORPS]) {
        return { green: false, reason: 'HVO Tomislavgrad command not present in this scenario' };
    }
    const traits = computeCorpsOperationReadiness(state, KUPRES_PHASE_2_PRIMARY_CORPS as FormationId);
    if (traits.axis_coordination < KUPRES_PHASE_2_AXIS_COORDINATION_FLOOR) {
        return { green: false, reason: 'HVO Tomislavgrad axis coordination below Cincar Phase 2 pincer threshold' };
    }
    return { green: true, reason: 'HVO Tomislavgrad axis coordination supports Cincar Phase 2 pincer' };
};

const weatherSeasonKupresPhase2: AxisPredicate = (_state, turn) => {
    // November 1994 mountain conditions: same regime as Cincar Phase 1 (t136+
    // permissive). Phase 2's t148+ floor is well past that threshold.
    if (turn < 148) {
        return { green: false, reason: 'autumn mountain conditions still degrading from Cincar Phase 1 weather' };
    }
    return { green: true, reason: 'autumn mountain conditions are acceptable for Cincar Phase 2' };
};

export const KUPRES_PHASE_2_94_OPPORTUNITY: OperationOpportunityDef = {
    opportunity_id: 'kupres_phase_2_94',
    name: 'Operation Cincar Phase 2 / Kupres Town',
    tier: 'T1',
    faction: 'HRHB',
    primary_corps: KUPRES_PHASE_2_PRIMARY_CORPS,
    family: 'central_bosnia_vlasic',
    axes: KUPRES_PHASE_2_AXES,
    // staging_osid is Livno (rear area where Phase 1 brigades home), NOT bucovaca:
    // brigades do not auto-relocate to a captured objective. bucovaca remains a
    // corridor anchor (validated by stagingAccessKupresPhase2's
    // KUPRES_PHASE_2_CINCAR_DEPENDENCY_ANCHORS check). planning_duration bumped
    // 2→4 to give brigades movement time from Livno toward donji_malovan/goravci.
    staging_osid: KUPRES_CINCAR_STAGING_LIVNO,
    planning_duration: 4,
    min_attack_outcome: 'repulsed',
    citations: [
        'Balkan Battlegrounds v2 ch. 28 (pp.529-530) — Kupres / Cincar OOB and multi-day campaign sequencing',
        'Historija.ba — Početak operacije Cincar (https://historija.ba/d/188-pocetak-operacije-cincar) — 3-7 Nov 1994 timeline',
        'ICTY Prosecutor v. Gotovina et al., IT-06-90-T, Judgment 15 Apr 2011, §44-58 — HV 4th Guards Split cross-border employment',
        'docs/40_reports/audits/20260522_WAVE_8_CASCADE_N1968.md — n1968 Cincar stall AAR and Phase 2 recommendation',
        'docs/40_reports/proposals/20260522_WAVE_9_CINCAR_PHASE_2.md — full strategy memo and implementation notes',
        'docs/research/2026-05-01-late-war-operation-opportunity-research.md §6 — Cincar/Kupres as dependency node',
    ],
    historical_exit_class: 'partial_success',
    prerequisites: {
        date_window: 'required',
        political_authorization: 'n_a',
        corps_readiness: 'required',
        logistics: 'optional',
        staging_access: 'required',
        weather_season: 'optional',
        commander_confidence: 'optional',
        enemy_weakness: 'required',
        alliance_context: 'required',
        force_quality: 'optional',
        min_optional_axes: 2,
    },
    evaluators: {
        date_window: dateWindowKupresPhase2,
        political_authorization: alwaysGreen,
        corps_readiness: corpsReadinessKupresPhase2,
        logistics: logisticsKupresPhase2,
        staging_access: stagingAccessKupresPhase2,
        weather_season: weatherSeasonKupresPhase2,
        commander_confidence: commanderConfidenceKupresPhase2,
        enemy_weakness: enemyWeaknessKupresPhase2,
        alliance_context: allianceContextKupresPhase2,
        force_quality: forceQualityKupresPhase2,
    },
    variants: [
        {
            variant_id: 'kupres_phase_2_southern_only',
            name: 'Donji Malovan Thrust Only',
            axes: KUPRES_PHASE_2_SOUTHERN_ONLY_AXES,
            staging_osid: KUPRES_CINCAR_STAGING_LIVNO,
        },
    ],
    staff_recommendation: 'approve',
};

// 2026-05-22 Wave 11 (proposal memo
// docs/40_reports/proposals/20260522_WAVE_11_PHASE2_DISABLE_JAJCE_EDGES.md §"Problem 1"):
// KUPRES_PHASE_2_94_OPPORTUNITY is intentionally UNENUMERATED here. The op def
// + constants + predicates are retained above for forensic reference and possible
// future re-enablement once HVO undelivery / Cincar Phase 1 expansion can land
// kupres_2. As authored in Wave 9 it captured 0 OSIDs across n1969-n1972 (then
// n1973), and its brigade pool overlaps 5/5 with Mistral 1's pool — Phase 2
// running t148-156 leaves Mistral 1 (t160) launching with zero active participants
// (recovery_reason='brigade_attrition'). Sacred Rule #2 in operations-expert
// SKILL.md ("NEVER share brigades between ops on different corps. The first op
// grabs them; the second runs empty") explicitly forbids this configuration.
// Removing the array entry is the smallest surface-area fix; re-enable by
// reintroducing one identifier in the array.
export const CENTRAL_BOSNIA_VLASIC_OPPORTUNITIES: readonly OperationOpportunityDef[] = [
    BEHAR_I_94_OPPORTUNITY,
    KUPRES_CINCAR_94_OPPORTUNITY,
    VLASIC_RIDGE_95_OPPORTUNITY,
    DONJI_VAKUF_95_OPPORTUNITY,
    KONJIC_SEPTEMBER_94_OPPORTUNITY,
    PAKLAREVO_LOCAL_94_MODEL_OPPORTUNITY,
    TRESKAVICA_95_OPPORTUNITY,
];
