/**
 * Historical international events for the Phase 0 news ticker.
 * These are scripted events tied to specific turns, NOT procedurally generated.
 * They provide atmosphere and educational context about the Yugoslav dissolution.
 *
 * Turn 0 = the week from 1 September 1991; each turn = 1 week. Each row's turn is computed from
 * its real date with `onDate()`.
 */

export interface TickerEvent {
    /** Turn number when this event becomes visible. */
    turn: number;
    /** Short headline text for the scrolling ticker. */
    text: string;
    /** Optional category for styling/filtering. */
    category?: 'international' | 'military' | 'political' | 'humanitarian' | 'bih_international' | 'world' | 'regional';
    /** Live campaign event receipt required before this static historical row may be shown. */
    requiresEventId?: string;
    /** Any one of these live campaign event receipts may unlock the row. */
    requiresAnyEventId?: readonly string[];
    /** Live campaign rupture/cost receipt required before this static historical row may be shown. */
    requiresRuptureId?: string;
    /**
     * Game turn at which `requiresEventId` fires in the historical (hands-off) war. When set,
     * the row moves later by however many weeks the receipt fired after that turn, so a row
     * for an event that fires late in a played war is dated by its own receipt instead of
     * sinking under newer rows. Hands-off the receipt fires on this turn and the row is unmoved.
     */
    receiptAnchorTurn?: number;
}

export interface TickerReceiptContext {
    firedEventIds?: readonly string[];
    ruptureIds?: readonly string[];
    /** Game turn each event last fired (read from `event_last_fired_turn`; never written here). */
    firedEventTurns?: Readonly<Record<string, number>>;
}

const MAX_VISIBLE_EVENTS = 8;

const TICKER_EPOCH_UTC_MS = Date.UTC(1991, 8, 1);
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Ticker turn of the week a real calendar date falls in (turn 0 = the week from 1 September 1991),
 * the epoch `toTickerTurn()` in `warroom_utils.ts` maps game turns onto. Rows are keyed by their real
 * date so a headline never runs ahead of its event: the old four-turns-per-month layout drifted about
 * a week per month and printed Jajce in late August 1992 and Markale in November 1993.
 * Rows that report an outcome the simulation decides (a town falls, a massacre in a siege, a ceasefire)
 * also wait for the matching event receipt. Pure arithmetic on constant arguments; no clock is read.
 */
export function onDate(year: number, month: number, day: number): number {
    return Math.floor((Date.UTC(year, month - 1, day) - TICKER_EPOCH_UTC_MS) / WEEK_MS);
}

/** The ticker turn a row is shown from: its authored turn, moved by a late receipt (see `receiptAnchorTurn`). */
export function effectiveTickerTurn(event: TickerEvent, context?: TickerReceiptContext): number {
    if (event.receiptAnchorTurn == null || !event.requiresEventId) return event.turn;
    const firedTurn = context?.firedEventTurns?.[event.requiresEventId];
    if (typeof firedTurn !== 'number') return event.turn;
    return event.turn + Math.max(0, firedTurn - event.receiptAnchorTurn);
}

function hasReceipt(event: TickerEvent, context?: TickerReceiptContext): boolean {
    if (event.requiresEventId && !context?.firedEventIds?.includes(event.requiresEventId)) return false;
    if (event.requiresAnyEventId && !event.requiresAnyEventId.some((id) => context?.firedEventIds?.includes(id))) return false;
    if (event.requiresRuptureId && !context?.ruptureIds?.includes(event.requiresRuptureId)) return false;
    return true;
}

export function getTickerEventsForTurn(absoluteTurn: number, context?: TickerReceiptContext): TickerEvent[] {
    const eligible = PHASE0_TICKER_EVENTS.filter((event) =>
        effectiveTickerTurn(event, context) <= absoluteTurn && hasReceipt(event, context)
    );

    eligible.sort((a, b) => {
        const turnA = effectiveTickerTurn(a, context);
        const turnB = effectiveTickerTurn(b, context);
        if (turnB !== turnA) return turnB - turnA;
        return a.text < b.text ? -1 : a.text > b.text ? 1 : 0;
    });

    return eligible.slice(0, MAX_VISIBLE_EVENTS);
}

export const PHASE0_TICKER_EVENTS: readonly TickerEvent[] = [
    // September 1991
    { turn: onDate(1991, 9, 1), text: 'FIGHTING INTENSIFIES IN CROATIA AS JNA BACKS SERBIAN REBELS', category: 'military' },
    { turn: onDate(1991, 9, 7), text: 'EC PEACE CONFERENCE OPENS IN THE HAGUE', category: 'international' },
    { turn: onDate(1991, 9, 16), text: 'SERB AUTONOMOUS REGIONS DECLARED IN BOSNIA', category: 'political' },
    { turn: onDate(1991, 9, 23), text: 'JNA NAVAL BLOCKADE OF CROATIAN COAST TIGHTENS', category: 'military' },
    { turn: onDate(1991, 9, 25), text: 'UN SECURITY COUNCIL IMPOSES ARMS EMBARGO ON ALL OF YUGOSLAVIA', category: 'international' },

    // October 1991
    { turn: onDate(1991, 10, 1), text: 'JNA ATTACKS DUBROVNIK — WORLD CONDEMNS SHELLING OF HISTORIC CITY', category: 'military' },
    { turn: onDate(1991, 10, 14), text: 'BOSNIAN PARLIAMENT DEBATES SOVEREIGNTY DECLARATION', category: 'political' },
    { turn: onDate(1991, 10, 14), text: 'RADOVAN KARADZIC WARNS: THIS ROAD LEADS BOSNIA TO HELL', category: 'political' },
    { turn: onDate(1991, 10, 15), text: 'SDS DEPUTIES WALK OUT OF BOSNIAN PARLIAMENT OVER SOVEREIGNTY VOTE', category: 'political' },
    { turn: onDate(1991, 10, 15), text: 'BOSNIAN PARLIAMENT ADOPTS SOVEREIGNTY MEMORANDUM', category: 'political' },
    { turn: onDate(1991, 10, 25), text: 'SIEGE OF VUKOVAR ENTERS THIRD MONTH', category: 'military' },

    // November 1991
    { turn: onDate(1991, 11, 9), text: 'SDS ORGANIZES PLEBISCITE ON REMAINING IN YUGOSLAVIA', category: 'political' },
    { turn: onDate(1991, 11, 18), text: 'VUKOVAR FALLS AFTER 87-DAY SIEGE — MASSIVE CIVILIAN CASUALTIES REPORTED', category: 'military' },
    { turn: onDate(1991, 11, 20), text: 'UN ENVOY CYRUS VANCE VISITS BELGRADE TO NEGOTIATE CEASEFIRE', category: 'international' },
    { turn: onDate(1991, 11, 29), text: 'EC BADINTER COMMISSION RULES ON YUGOSLAV SUCCESSION', category: 'international' },

    // December 1991
    { turn: onDate(1991, 12, 15), text: 'VANCE PLAN FOR CROATIA PROPOSED — UNPROFOR DEPLOYMENT PLANNED', category: 'international' },
    { turn: onDate(1991, 12, 16), text: 'JNA BEGINS REDEPLOYMENT FROM CROATIA TO BOSNIA', category: 'military' },
    { turn: onDate(1991, 12, 20), text: 'BOSNIAN PRESIDENCY REQUESTS EC RECOGNITION AS INDEPENDENT STATE', category: 'political' },
    { turn: onDate(1991, 12, 23), text: 'GERMANY RECOGNIZES CROATIA AND SLOVENIA — DIPLOMATIC EARTHQUAKE', category: 'international' },

    // January 1992
    { turn: onDate(1992, 1, 9), text: 'SERB REPUBLIC OF BOSNIA-HERZEGOVINA PROCLAIMED BY SDS', category: 'political' },
    { turn: onDate(1992, 1, 11), text: 'EC REQUESTS BOSNIA HOLD INDEPENDENCE REFERENDUM', category: 'international' },
    { turn: onDate(1992, 1, 15), text: 'EC RECOGNIZES CROATIA AND SLOVENIA ON JANUARY 15', category: 'international' },
    { turn: onDate(1992, 1, 20), text: 'WEAPONS DISTRIBUTED TO SDS-LOYAL POLICE AND PARAMILITARIES', category: 'military' },
    { turn: onDate(1992, 1, 25), text: 'SDS BOYCOTTS SOVEREIGNTY VOTE — CALLS IT ILLEGAL', category: 'political' },
    { turn: onDate(1992, 1, 25), text: 'INDEPENDENCE REFERENDUM SCHEDULED FOR 29 FEBRUARY AND 1 MARCH', category: 'political' },

    // February 1992
    { turn: onDate(1992, 2, 21), text: 'UNPROFOR ESTABLISHED BY UN SECURITY COUNCIL RESOLUTION 743', category: 'international' },
    { turn: onDate(1992, 2, 22), text: 'LISBON AGREEMENT PROPOSED — ETHNIC CANTONIZATION OF BOSNIA', category: 'international' },

    // March 1992
    { turn: onDate(1992, 3, 1), text: 'REFERENDUM: 99.7% VOTE FOR INDEPENDENCE — SERBS BOYCOTT', category: 'political' },
    { turn: onDate(1992, 3, 1), text: 'SNIPER KILLS WEDDING GUEST IN SARAJEVO — TENSIONS PEAK', category: 'military' },
    { turn: onDate(1992, 3, 2), text: 'SDS BARRICADES GO UP ACROSS SARAJEVO AFTER REFERENDUM', category: 'military' },
    { turn: onDate(1992, 3, 5), text: 'SERB PARAMILITARIES SET UP ROADBLOCKS ACROSS NORTHERN BOSNIA', category: 'military' },
    { turn: onDate(1992, 3, 18), text: 'ALL THREE BOSNIAN PARTIES INITIALLY ACCEPT LISBON PLAN', category: 'political' },
    { turn: onDate(1992, 3, 26), text: 'IZETBEGOVIC WITHDRAWS SIGNATURE FROM LISBON AGREEMENT', category: 'political' },
    { turn: onDate(1992, 3, 26), text: 'FIGHTING ERUPTS IN BOSANSKI BROD — FIRST ARMED CLASHES IN BOSNIA', category: 'military' },

    // April 1992
    { turn: onDate(1992, 4, 1), text: 'FIRST SHOTS IN BIJELJINA — ARKANS TIGERS ATTACK', category: 'military' },
    { turn: onDate(1992, 4, 6), text: 'EC RECOGNIZES BOSNIA AND HERZEGOVINA ON 6 APRIL', category: 'international' },
    { turn: onDate(1992, 4, 7), text: 'UNITED STATES RECOGNIZES BOSNIA AND HERZEGOVINA', category: 'international' },
    { turn: onDate(1992, 4, 8), text: 'FIGHTING SPREADS TO ZVORNIK, FOCA, AND VISEGRAD', category: 'military' },
    { turn: onDate(1992, 4, 8), text: 'BOSNIAN GOVERNMENT DECLARES STATE OF EMERGENCY', category: 'political' },

    // May 1992
    { turn: onDate(1992, 5, 2), text: 'SIEGE OF SARAJEVO BEGINS — JNA SHELLS CITY FROM SURROUNDING HILLS', category: 'military', requiresEventId: 'sarajevo_siege_begins_1992' },
    { turn: onDate(1992, 5, 15), text: 'UN DEMANDS JNA WITHDRAWAL FROM BOSNIA', category: 'bih_international' },
    { turn: onDate(1992, 5, 16), text: 'UNPROFOR HEADQUARTERS LEAVES SARAJEVO FOR ZAGREB', category: 'bih_international' },
    { turn: onDate(1992, 5, 19), text: 'JNA OFFICIALLY WITHDRAWS FROM BOSNIA — EQUIPMENT TRANSFERRED TO VRS', category: 'military' },
    { turn: onDate(1992, 5, 22), text: 'BOSNIA ADMITTED TO THE UNITED NATIONS', category: 'international' },
    { turn: onDate(1992, 5, 22), text: 'JOHNNY CARSON HOSTS FINAL TONIGHT SHOW AFTER 30 YEARS', category: 'world' },
    { turn: onDate(1992, 5, 27), text: 'BREAD LINE MASSACRE IN SARAJEVO — CIVILIANS KILLED WAITING IN LINE', category: 'humanitarian', requiresEventId: 'sarajevo_siege_begins_1992' },
    { turn: onDate(1992, 5, 30), text: 'UN SECURITY COUNCIL IMPOSES SANCTIONS ON SERBIA AND MONTENEGRO', category: 'international' },

    // June 1992
    { turn: onDate(1992, 6, 1), text: 'ETHNIC CLEANSING IN PRIJEDOR REGION — MASS EXPULSIONS REPORTED', category: 'humanitarian', requiresEventId: 'prijedor_takeover_1992' },
    { turn: onDate(1992, 6, 14), text: 'CHICAGO BULLS WIN SECOND NBA TITLE — JORDAN DOMINATES TRAIL BLAZERS', category: 'world' },
    { turn: onDate(1992, 6, 24), text: 'CROATIAN FORCES INTERVENE IN POSAVINA CORRIDOR', category: 'regional' },
    { turn: onDate(1992, 6, 26), text: 'DENMARK STUNS FOOTBALL WORLD — WINS EURO 92 IN SWEDEN', category: 'world' },
    { turn: onDate(1992, 6, 27), text: 'EC LISBON SUMMIT BACKS MILITARY MEANS TO DELIVER AID IF NEEDED', category: 'international' },
    { turn: onDate(1992, 6, 29), text: 'UNPROFOR TAKES CONTROL OF SARAJEVO AIRPORT', category: 'bih_international' },

    // July 1992
    { turn: onDate(1992, 7, 3), text: 'SARAJEVO AIRPORT REOPENED UNDER UN CONTROL FOR AID DELIVERIES', category: 'bih_international' },
    { turn: onDate(1992, 7, 25), text: 'BARCELONA OLYMPICS OPENING CEREMONY — DREAM TEAM ARRIVES', category: 'world' },
    { turn: onDate(1992, 7, 27), text: 'US DREAM TEAM CRUSHES OPPONENTS IN OLYMPIC BASKETBALL', category: 'world' },

    // August 1992
    { turn: onDate(1992, 8, 2), text: 'DISCOVERY OF SERB-RUN CONCENTRATION CAMPS SHOCKS WORLD', category: 'humanitarian', requiresEventId: 'concentration_camps_revealed_1992' },
    { turn: onDate(1992, 8, 6), text: 'OMARSKA AND TRNOPOLJE CAMPS EXPOSED BY BRITISH JOURNALISTS', category: 'humanitarian', requiresEventId: 'concentration_camps_revealed_1992' },
    { turn: onDate(1992, 8, 9), text: 'BARCELONA OLYMPICS CONCLUDE — UNIFIED TEAM TAKES GOLD', category: 'world' },
    { turn: onDate(1992, 8, 13), text: 'UN AUTHORIZES USE OF FORCE TO DELIVER HUMANITARIAN AID', category: 'bih_international' },
    { turn: onDate(1992, 8, 24), text: 'HURRICANE ANDREW DEVASTATES SOUTH FLORIDA — BILLIONS IN DAMAGE', category: 'world' },
    { turn: onDate(1992, 8, 26), text: 'LONDON CONFERENCE ON BOSNIA CONVENES', category: 'international', requiresEventId: 'london_conference_1992' },
    { turn: onDate(1992, 8, 27), text: 'LONDON CONFERENCE DEMANDS END TO ETHNIC CLEANSING', category: 'international', requiresEventId: 'london_conference_1992' },
    { turn: onDate(1992, 8, 28), text: 'UN SPECIAL RAPPORTEUR MAZOWIECKI REPORTS ON DETENTION CAMPS IN BOSNIA', category: 'humanitarian', requiresEventId: 'concentration_camps_revealed_1992' },

    // September 1992
    { turn: onDate(1992, 9, 3), text: 'ITALIAN AID PLANE SHOT DOWN NEAR SARAJEVO', category: 'bih_international' },
    { turn: onDate(1992, 9, 3), text: 'ICFY PEACE NEGOTIATIONS BEGIN IN GENEVA', category: 'international' },
    // Kordić TJ para. 524 (the BiH Constitutional Court annulled the HZ H-B decrees, including its founding decision).
    { turn: onDate(1992, 9, 18), text: 'BOSNIAN CONSTITUTIONAL COURT ANNULS HERCEG-BOSNA\'S FOUNDING DECISION AND RELATED DECREES', category: 'political' },
    { turn: onDate(1992, 9, 22), text: 'YUGOSLAVIA (SERBIA-MONTENEGRO) EXPELLED FROM UN GENERAL ASSEMBLY', category: 'international' },

    // October 1992
    { turn: onDate(1992, 10, 3), text: 'SINEAD O\'CONNOR TEARS UP PHOTO OF POPE ON SATURDAY NIGHT LIVE', category: 'world' },
    { turn: onDate(1992, 10, 6), text: 'UN ESTABLISHES WAR CRIMES COMMISSION FOR YUGOSLAVIA', category: 'international' },
    { turn: onDate(1992, 10, 9), text: 'NO-FLY ZONE DECLARED OVER BOSNIA — UNSCR 781', category: 'bih_international' },
    { turn: onDate(1992, 10, 24), text: 'TORONTO BLUE JAYS WIN WORLD SERIES — FIRST NON-US TEAM', category: 'world' },
    { turn: onDate(1992, 10, 26), text: 'HUMANITARIAN CORRIDOR TO EASTERN BOSNIA DEMANDED BY UN', category: 'bih_international' },
    { turn: onDate(1992, 10, 26), text: 'HVO-ARBIH TENSIONS GROW IN CENTRAL BOSNIA', category: 'military', requiresEventId: 'hvo_arbih_tensions_rise_1992' },
    { turn: onDate(1992, 10, 29), text: 'JAJCE FALLS TO VRS AFTER PROLONGED SIEGE', category: 'military', requiresEventId: 'jajce_falls_1992' },

    // November 1992
    { turn: onDate(1992, 11, 3), text: 'BILL CLINTON ELECTED US PRESIDENT — PROMISES ACTION ON BOSNIA', category: 'international' },
    { turn: onDate(1992, 11, 29), text: 'WHITNEY HOUSTON\'S BODYGUARD TOPS US BOX OFFICE', category: 'world' },

    // December 1992
    { turn: onDate(1992, 12, 9), text: 'PRINCESS DIANA AND PRINCE CHARLES ANNOUNCE SEPARATION', category: 'world' },
    { turn: onDate(1992, 12, 12), text: 'EC SUMMIT DEMANDS CLOSURE OF DETENTION CAMPS', category: 'international' },
    { turn: onDate(1992, 12, 15), text: 'UNHCR REPORTS 1 MILLION BOSNIAN REFUGEES', category: 'humanitarian' },
    { turn: onDate(1992, 12, 18), text: 'UN SECURITY COUNCIL CONDEMNS SYSTEMATIC RAPE OF WOMEN IN BOSNIA', category: 'humanitarian' },
    { turn: onDate(1992, 12, 24), text: 'BUSH WARNS SERBIA OF MILITARY ACTION IF CONFLICT SPREADS TO KOSOVO', category: 'international' },

    // January 1993
    { turn: onDate(1993, 1, 2), text: 'VANCE-OWEN PEACE PLAN PROPOSED — 10 SEMI-AUTONOMOUS PROVINCES', category: 'international', requiresEventId: 'vance_owen_plan_1993' },
    { turn: onDate(1993, 1, 4), text: 'VANCE-OWEN PLAN MAPS PRESENTED — ALL SIDES OBJECT', category: 'international', requiresEventId: 'vance_owen_plan_1993' },
    { turn: onDate(1993, 1, 8), text: 'DEPUTY PM HAKIJA TURAJLIC KILLED AT UN CHECKPOINT IN SARAJEVO', category: 'political' },
    { turn: onDate(1993, 1, 11), text: 'VANCE-OWEN PLAN NEGOTIATIONS CONTINUE IN GENEVA', category: 'international', requiresEventId: 'vance_owen_plan_1993' },
    { turn: onDate(1993, 1, 15), text: 'HVO ULTIMATUM TO ARBIH UNITS IN GORNJI VAKUF', category: 'military', requiresEventId: 'gornji_vakuf_clashes_1993' },
    { turn: onDate(1993, 1, 20), text: 'INAUGURATION OF PRESIDENT CLINTON — PLEDGES ROBUST BOSNIA POLICY', category: 'international' },
    { turn: onDate(1993, 1, 20), text: 'AUDREY HEPBURN DIES AT 63 — WORLD MOURNS SCREEN ICON', category: 'world' },
    { turn: onDate(1993, 1, 25), text: 'NATO PLANS ENFORCEMENT OF NO-FLY ZONE OVER BOSNIA', category: 'bih_international' },
    { turn: onDate(1993, 1, 31), text: 'DALLAS COWBOYS WIN SUPER BOWL XXVII — ROUT BUFFALO BILLS 52-17', category: 'world' },

    // February 1993
    { turn: onDate(1993, 2, 22), text: 'UN WAR CRIMES TRIBUNAL FOR YUGOSLAVIA ESTABLISHED — UNSCR 808', category: 'international' },
    { turn: onDate(1993, 2, 26), text: 'WORLD TRADE CENTER BOMBED IN NEW YORK — 6 KILLED', category: 'world' },
    { turn: onDate(1993, 2, 28), text: 'US BEGINS HUMANITARIAN AIRDROPS TO EASTERN BOSNIA', category: 'bih_international' },

    // March 1993
    { turn: onDate(1993, 3, 1), text: 'SREBRENICA UNDER SIEGE - REFUGEES FLOOD INTO ENCLAVE', category: 'humanitarian', requiresEventId: 'srebrenica_demilitarization_1993' },
    { turn: onDate(1993, 3, 2), text: 'CERSKA ENCLAVE IN EASTERN BOSNIA OVERRUN BY VRS', category: 'military', requiresEventId: 'vrs_cerska_offensive_1993' },
    { turn: onDate(1993, 3, 11), text: 'GENERAL MORILLON ENTERS SREBRENICA - PROMISES PROTECTION', category: 'bih_international', requiresEventId: 'srebrenica_demilitarization_1993' },
    { turn: onDate(1993, 3, 15), text: 'SREBRENICA OFFENSIVE - VRS ADVANCES ON ENCLAVE', category: 'military', requiresEventId: 'srebrenica_demilitarization_1993' },
    { turn: onDate(1993, 3, 22), text: 'DEPECHE MODE RELEASES SONGS OF FAITH AND DEVOTION — TOPS CHARTS', category: 'world' },
    { turn: onDate(1993, 3, 25), text: 'BOSNIAN PRESIDENT IZETBEGOVIC SIGNS VANCE-OWEN PLAN', category: 'political', requiresEventId: 'vance_owen_plan_1993' },
    { turn: onDate(1993, 3, 29), text: 'UNFORGIVEN WINS BEST PICTURE AT ACADEMY AWARDS', category: 'world' },

    // April 1993
    { turn: onDate(1993, 4, 12), text: 'NATO BEGINS ENFORCING NO-FLY ZONE — OPERATION DENY FLIGHT', category: 'bih_international' },
    { turn: onDate(1993, 4, 15), text: 'HVO-ARBIH ALLIANCE BREAKS DOWN IN CENTRAL BOSNIA', category: 'military', requiresEventId: 'croat_bosniak_war_begins_1993', receiptAnchorTurn: 43 },
    // Kordić TJ para. 607; Hadžihasanović TJ paras. 522-524, 553 and 1429 (mujahedin; 3rd Corps and 7th Brigade involvement not proved).
    { turn: onDate(1993, 4, 15), text: 'HVO ZENICA BRIGADE COMMANDER ZIVKO TOTIC ABDUCTED, FOUR ESCORTS AND A PASSER-BY KILLED', category: 'military', requiresEventId: 'croat_bosniak_war_begins_1993', receiptAnchorTurn: 43 },
    { turn: onDate(1993, 4, 16), text: 'SREBRENICA DECLARED SAFE AREA BY UN - UNSCR 819', category: 'bih_international', requiresEventId: 'srebrenica_demilitarization_1993' },
    { turn: onDate(1993, 4, 16), text: 'AHMICI MASSACRE — HVO KILLS BOSNIAK CIVILIANS IN CENTRAL BOSNIA', category: 'humanitarian', requiresEventId: 'ahmici_massacre_1993', receiptAnchorTurn: 54 },

    // trusina_killings_1993 (Court of BiH judgment cited on the card).
    { turn: onDate(1993, 4, 16), text: 'ARBIH TROOPS KILL CROAT CIVILIANS AND HVO PRISONERS AT TRUSINA NEAR KONJIC', category: 'humanitarian', requiresEventId: 'trusina_killings_1993', receiptAnchorTurn: 54 },
    // Prlić AJ paras. 227(3) and 2199; Prlić TJ Vol. 2 para. 609 (HVO attack on Sovići and Doljani from 17 April 1993; some 450 women, children and elderly detained there, besides the men held at the Sovići School).
    { turn: onDate(1993, 4, 17), text: 'HVO ATTACKS BOSNIAK VILLAGES OF SOVICI AND DOLJANI NEAR JABLANICA, DETAINING HUNDREDS OF CIVILIANS', category: 'military', requiresEventId: 'sovici_doljani_attack_1993', receiptAnchorTurn: 54 },
    // Kordić TJ paras. 665-667; Kordić AJ paras. 537, 539 and 543 (Rotilj: attack had a military purpose but civilians were targeted; seven Muslim civilians executed; affirmed). Blaškić AJ para. 557 (Blaškić not responsible).
    { turn: onDate(1993, 4, 18), text: 'HVO ATTACKS BOSNIAK VILLAGES AROUND KISELJAK; SEVEN CIVILIANS EXECUTED AT ROTILJ', category: 'humanitarian', requiresEventId: 'croat_bosniak_war_begins_1993', receiptAnchorTurn: 43 },
    // Hadžihasanović TJ paras. 1068-1102 (four villagers murdered by foreign and local mujahedin from the Poljanice camp; 7th and 306th Brigade involvement not shown); acquittals not appealed (Hadžihasanović AJ paras. 4-5).
    { turn: onDate(1993, 4, 24), text: 'MUJAHEDIN KILL CROAT VILLAGERS AT MILETICI NEAR TRAVNIK', category: 'humanitarian', requiresEventId: 'croat_bosniak_war_begins_1993', receiptAnchorTurn: 43 },
    // Kordić TJ para. 680.
    { turn: onDate(1993, 4, 25), text: 'IZETBEGOVIC AND BOBAN AGREE AN IMMEDIATE CEASEFIRE AT A ZAGREB MEETING', category: 'political', requiresEventId: 'croat_bosniak_war_begins_1993', receiptAnchorTurn: 43 },
    // May 1993
    { turn: onDate(1993, 5, 6), text: 'BOSNIAN SERB ASSEMBLY REJECTS VANCE-OWEN PLAN', category: 'political', requiresEventId: 'rs_assembly_rejects_voplan_1993' },
    { turn: onDate(1993, 5, 6), text: 'FIVE MORE SAFE AREAS DECLARED - SARAJEVO, TUZLA, ZEPA, GORAZDE, BIHAC', category: 'bih_international', requiresEventId: 'un_safe_areas_declared_1993' },
    { turn: onDate(1993, 5, 9), text: 'MOSTAR DIVIDED BETWEEN HVO AND ARBIH', category: 'military', requiresEventId: 'east_mostar_siege_1993' },
    { turn: onDate(1993, 5, 16), text: 'BOSNIAN SERB REFERENDUM REJECTS VANCE-OWEN PLAN', category: 'political', requiresEventId: 'rs_assembly_rejects_voplan_1993' },
    // Hadžihasanović TJ paras. 490 and 522 (17 May 1993 exchange of mujahedin for Totić); Kordić TJ para. 607. Trial findings only.
    { turn: onDate(1993, 5, 17), text: 'HVO COMMANDER ZIVKO TOTIC FREED IN EXCHANGE FOR MUJAHEDIN HELD BY THE HVO', category: 'military', requiresEventId: 'croat_bosniak_war_begins_1993', receiptAnchorTurn: 43 },
    { turn: onDate(1993, 5, 22), text: 'JOINT ACTION PROGRAMME PROPOSED — LIFT AND STRIKE DEBATED', category: 'international' },
    { turn: onDate(1993, 5, 26), text: 'MARSEILLE WINS FIRST CHAMPIONS LEAGUE TITLE IN MUNICH', category: 'world' },

    // June 1993
    // Hadžihasanović TJ paras. 1111-1127, 1148 and 1152 (24 Croat prisoners, HVO soldiers who had surrendered and civilians, taken from the Maline column and killed by local and foreign mujahedin near Bikoši, 8 June 1993; no subordination to the 3rd Corps or effective control established; the court's "massacre committed in Maline").
    { turn: onDate(1993, 6, 8), text: 'MALINE MASSACRE — MUJAHEDIN KILL 24 CROAT PRISONERS NEAR TRAVNIK', category: 'humanitarian', requiresEventId: 'battle_of_travnik_1993', receiptAnchorTurn: 62 },
    // Kordić TJ paras. 705-715 (eight drivers shot and killed at Rankovići; crowds under the control of Kordić and Blaškić, para. 715). Trial finding only; the judgment gives no exact day (after 7 June, before 11 June 1993).
    { turn: onDate(1993, 6, 10), text: 'CONVOY OF JOY BLOCKED AND LOOTED NEAR NOVI TRAVNIK; EIGHT DRIVERS SHOT DEAD', category: 'humanitarian', requiresEventId: 'battle_of_travnik_1993', receiptAnchorTurn: 62 },
    { turn: onDate(1993, 6, 11), text: 'JURASSIC PARK OPENS IN CINEMAS — SHATTERS BOX OFFICE RECORDS', category: 'world' },
    // Kordić TJ paras. 720-723; Kordić AJ paras. 570-571 and 579-580 (Tulica: twelve people in HVO custody killed; Han Ploča: many of the missing killed after capture; affirmed).
    { turn: onDate(1993, 6, 12), text: 'HVO TAKES TULICA AND HAN PLOCA NEAR KISELJAK; VILLAGERS IN ITS CUSTODY KILLED', category: 'humanitarian', requiresEventId: 'vitez_kiseljak_pockets_1993', receiptAnchorTurn: 55 },
    // Kordić TJ para. 716 (ABiH attack from 4 June; Travnik taken by 13 June; large Croat exodus, its causes disputed).
    { turn: onDate(1993, 6, 13), text: 'ARBIH 3RD CORPS TAKES TRAVNIK; LARGE CROAT EXODUS FROM THE AREA', category: 'military', requiresEventId: 'battle_of_travnik_1993', receiptAnchorTurn: 62 },
    { turn: onDate(1993, 6, 20), text: 'CHICAGO BULLS WIN THIRD STRAIGHT NBA TITLE — JORDAN THREE-PEAT', category: 'world' },
    { turn: onDate(1993, 6, 30), text: 'UNPROFOR MANDATE EXTENDED — SAFE AREA PROTECTION REMAINS WEAK', category: 'bih_international' },

    // Prlić AJ para. 371 (ABiH attack on the Tihomir Mišić barracks, 30 June 1993, joined by Muslim HVO deserters; the deserters stay
    // out of the row so that it cannot read as the reason for the arrests below, a justification AJ para. 372 rejects).
    { turn: onDate(1993, 6, 30), text: 'ARBIH ATTACKS THE HVO TIHOMIR MISIC BARRACKS IN NORTH MOSTAR', category: 'military', requiresEventId: 'hvo_detention_camps_1993', receiptAnchorTurn: 63 },
    // Prlić AJ paras. 77, 371-377 and 800 (mass arrests of Muslim men, civilians and HVO members alike, from 30 June 1993; the security justification rejected).
    { turn: onDate(1993, 6, 30), text: 'HVO BEGINS MASS ARRESTS OF BOSNIAK MEN AROUND MOSTAR, CIVILIANS AND ITS OWN BOSNIAK SOLDIERS ALIKE', category: 'humanitarian', requiresEventId: 'hvo_detention_camps_1993', receiptAnchorTurn: 63 },

    // July 1993
    // Hadžihasanović TJ para. 1737 (conflict in Bugojno in July 1993; the ABiH's first arrests of HVO soldiers on 18 July).
    { turn: onDate(1993, 7, 18), text: 'FIGHTING BREAKS OUT BETWEEN ARBIH AND HVO IN BUGOJNO', category: 'military', requiresEventId: 'battle_of_bugojno_1993', receiptAnchorTurn: 67 },
    // Hadžihasanović TJ paras. 1583 and 1737 (100 HVO soldiers and 150 civilians arrested in front of the Kalin Hotel, 24 July 1993; held afterwards at other sites, paras. 1585-1586).
    { turn: onDate(1993, 7, 24), text: 'ARBIH ARRESTS 100 HVO SOLDIERS AND 150 CIVILIANS AT THE KALIN HOTEL IN BUGOJNO', category: 'humanitarian', requiresEventId: 'battle_of_bugojno_1993', receiptAnchorTurn: 67 },
    { turn: onDate(1993, 7, 25), text: 'MIGUEL INDURAIN WINS THIRD CONSECUTIVE TOUR DE FRANCE', category: 'world' },
    { turn: onDate(1993, 7, 30), text: 'OWEN-STOLTENBERG PLAN PROPOSED — UNION OF THREE REPUBLICS', category: 'international', requiresEventId: 'owen_stoltenberg_plan_1993' },

    // August 1993
    { turn: onDate(1993, 8, 1), text: 'VRS OFFENSIVE ON MOUNT IGMAN ABOVE SARAJEVO', category: 'military' },
    { turn: onDate(1993, 8, 2), text: 'NATO THREATENS AIR STRIKES IF VRS DOES NOT WITHDRAW FROM IGMAN', category: 'bih_international' },
    { turn: onDate(1993, 8, 14), text: 'VRS WITHDRAWS FROM IGMAN AND BJELASNICA UNDER NATO PRESSURE', category: 'military' },
    { turn: onDate(1993, 8, 15), text: 'MT IGMAN HANDED TO UN CONTROL AS A DEMILITARIZED ZONE', category: 'bih_international' },
    { turn: onDate(1993, 8, 28), text: 'CROATIAN COMMUNITY OF HERCEG-BOSNA DECLARES ITSELF A REPUBLIC', category: 'political' },

    // September 1993
    { turn: onDate(1993, 9, 7), text: 'NEGOTIATIONS AT GENEVA CONTINUE — EU-UN JOINT MEDIATION', category: 'international' },
    // Halilović TJ paras. 432, 728-729 and 743 (13 Bosnian Croat villagers killed in Grabovica on 8-9 September 1993, seven by members of the 9th Brigade and six by unidentified ABiH soldiers).
    { turn: onDate(1993, 9, 8), text: 'GRABOVICA MASSACRE — ARBIH SOLDIERS KILL CROAT CIVILIANS', category: 'humanitarian', requiresEventId: 'grabovica_uzdol_massacres_1993' },
    { turn: onDate(1993, 9, 14), text: 'HVO-ARBIH FIGHTING INTENSIFIES IN CENTRAL BOSNIA', category: 'military', requiresEventId: 'central_bosnia_fighting_1993' },
    // operation_neretva_93_1993 card; BB2 pp. 434-435.
    { turn: onDate(1993, 9, 14), text: 'ARBIH OPENS NERETVA OFFENSIVE EAST OF PROZOR', category: 'military', requiresEventId: 'operation_neretva_93_1993' },
    // Halilović TJ paras. 551, 581, 587 and 730-731 (25 Bosnian Croat civilians killed in Uzdol on 14 September 1993 by the Prozor Independent Battalion and MUP police under its commander; no finding on the captured HVO soldier Slavko Mendeš, whose murder the Prosecution conceded it had not proved).
    { turn: onDate(1993, 9, 14), text: 'UZDOL MASSACRE — ARBIH TROOPS KILL CROAT CIVILIANS', category: 'humanitarian', requiresEventId: 'grabovica_uzdol_massacres_1993' },
    { turn: onDate(1993, 9, 20), text: 'OWEN-STOLTENBERG NEGOTIATIONS ON HMS INVINCIBLE', category: 'international', requiresEventId: 'owen_stoltenberg_plan_1993' },
    { turn: onDate(1993, 9, 21), text: 'NIRVANA RELEASES IN UTERO — GRUNGE DOMINATES AIRWAVES', category: 'world' },
    { turn: onDate(1993, 9, 27), text: 'UN SECURITY COUNCIL EXTENDS SANCTIONS ON SERBIA', category: 'international' },
    { turn: onDate(1993, 9, 29), text: 'OWEN-STOLTENBERG PLAN REJECTED BY BOSNIAN PARLIAMENT', category: 'political', requiresEventId: 'bosnian_assembly_rejects_os_1993' },

    // October 1993
    { turn: onDate(1993, 10, 6), text: 'MICHAEL JORDAN ANNOUNCES RETIREMENT FROM BASKETBALL', category: 'world' },
    { turn: onDate(1993, 10, 23), text: 'STUPNI DO MASSACRE — HVO KILLS BOSNIAK CIVILIANS', category: 'humanitarian', requiresEventId: 'stupni_do_massacre_1993' },
    { turn: onDate(1993, 10, 23), text: 'TORONTO BLUE JAYS WIN SECOND STRAIGHT WORLD SERIES', category: 'world' },

    // November 1993
    { turn: onDate(1993, 11, 1), text: 'EUROPEAN UNION FORMALLY ESTABLISHED — MAASTRICHT TREATY TAKES EFFECT', category: 'world' },
    { turn: onDate(1993, 11, 3), text: 'ARBIH OFFENSIVE IN CENTRAL BOSNIA PRESSES TOWARD VARES', category: 'military', requiresEventId: 'central_bosnia_fighting_1993' },
    { turn: onDate(1993, 11, 9), text: 'STARI MOST (OLD BRIDGE) IN MOSTAR DESTROYED BY HVO SHELLING', category: 'humanitarian', requiresEventId: 'mostar_bridge_destroyed_1993' },
    { turn: onDate(1993, 11, 17), text: 'INTERNATIONAL CRIMINAL TRIBUNAL FOR YUGOSLAVIA BEGINS WORK', category: 'international' },
    { turn: onDate(1993, 11, 22), text: 'EU ACTION PLAN FOR BOSNIA PROPOSED', category: 'international' },
    { turn: onDate(1993, 11, 30), text: 'SCHINDLER\'S LIST PREMIERES — SPIELBERG FILM ON HOLOCAUST', category: 'world' },

    // December 1993
    { turn: onDate(1993, 12, 6), text: 'HUMANITARIAN AGENCIES WARN OF WINTER CRISIS IN BOSNIA', category: 'humanitarian' },
    { turn: onDate(1993, 12, 10), text: 'DOOM VIDEO GAME RELEASED — SPARKS CONTROVERSY AND CRAZE', category: 'world' },
    { turn: onDate(1993, 12, 14), text: 'NATO REAFFIRMS COMMITMENT TO ENFORCE NO-FLY ZONE', category: 'bih_international' },
    { turn: onDate(1993, 12, 20), text: 'US PUSHES FOR STRONGER NATO ROLE IN BOSNIA', category: 'international' },
    { turn: onDate(1993, 12, 23), text: 'CHRISTMAS CEASEFIRE PROPOSED — LIMITED COMPLIANCE', category: 'bih_international' },

    // January 1994
    { turn: onDate(1994, 1, 6), text: 'NANCY KERRIGAN ATTACKED AT US FIGURE SKATING CHAMPIONSHIPS', category: 'world' },
    { turn: onDate(1994, 1, 11), text: 'NATO SUMMIT REAFFIRMS READINESS FOR AIR STRIKES IN BOSNIA', category: 'bih_international' },
    { turn: onDate(1994, 1, 19), text: 'EU ACTION PLAN NEGOTIATIONS STALL', category: 'international' },
    { turn: onDate(1994, 1, 24), text: 'US-RUSSIA DIPLOMATIC PUSH FOR BOSNIAN PEACE SETTLEMENT', category: 'international' },
    // Kordić TJ para. 93 (BiH letter to the Security Council, 28 January 1994; Croatia replied its troops were in the border area, para. 94).
    { turn: onDate(1994, 1, 28), text: 'BOSNIA TELLS UN SECURITY COUNCIL 12 REGULAR CROATIAN ARMY BRIGADES ARE FIGHTING AROUND MOSTAR, PROZOR AND GORNJI VAKUF', category: 'international', requiresEventId: 'croat_bosniak_war_begins_1993' },
    { turn: onDate(1994, 1, 30), text: 'DALLAS COWBOYS WIN SECOND STRAIGHT SUPER BOWL — BEAT BILLS AGAIN', category: 'world' },

    // February 1994
    { turn: onDate(1994, 2, 5), text: 'MARKALE MARKETPLACE MASSACRE — DOZENS KILLED IN SARAJEVO', category: 'humanitarian', requiresEventId: 'markale_massacre_1994' },
    { turn: onDate(1994, 2, 7), text: 'MICHAEL JORDAN ANNOUNCES BASEBALL CAREER — JOINS MINOR LEAGUES', category: 'world' },
    { turn: onDate(1994, 2, 9), text: 'NATO ULTIMATUM: VRS MUST WITHDRAW HEAVY WEAPONS FROM SARAJEVO OR FACE AIR STRIKES', category: 'bih_international', requiresEventId: 'nato_ultimatum_sarajevo_1994' },
    // BB2 p. 469: Tudjman ordered a diplomatic initiative; on 10 February 1994 Granic and Izetbegovic met in Geneva
    // and called for talks on a ceasefire (game turn 96). The row reports that call, which zagreb_orders_hrhb_ceasefire
    // delivers whatever HRHB answers; the ceasefire itself has its own engine headline (war_headline_templates.ts).
    { turn: onDate(1994, 2, 10), text: 'GRANIC AND IZETBEGOVIC CALL FOR CROAT-BOSNIAK CEASEFIRE TALKS IN GENEVA', category: 'political', requiresEventId: 'zagreb_orders_hrhb_ceasefire', receiptAnchorTurn: 96 },
    { turn: onDate(1994, 2, 12), text: 'LILLEHAMMER WINTER OLYMPICS OPEN IN NORWAY', category: 'world' },
    { turn: onDate(1994, 2, 17), text: 'VRS BEGINS HEAVY WEAPON WITHDRAWAL FROM SARAJEVO EXCLUSION ZONE', category: 'military', requiresEventId: 'sarajevo_exclusion_zone_1994' },
    // Kordić TJ para. 95 (Secretary-General's letter of 17 February 1994).
    { turn: onDate(1994, 2, 17), text: 'UN SECRETARY-GENERAL: ABOUT 5,000 CROATIAN ARMY TROOPS REMAIN IN BOSNIA, SOME SWITCHING TO HVO INSIGNIA; NO FULL CROATIAN BRIGADE IDENTIFIED', category: 'international', requiresEventId: 'croat_bosniak_war_begins_1993' },
    { turn: onDate(1994, 2, 21), text: 'GROWING INTERNATIONAL PRESSURE FOR CROAT-BOSNIAK RECONCILIATION', category: 'international' },
    { turn: onDate(1994, 2, 25), text: 'TONYA HARDING DRAMA DOMINATES LILLEHAMMER — KERRIGAN TAKES SILVER', category: 'world' },
    { turn: onDate(1994, 2, 28), text: 'FIRST NATO COMBAT ACTION — 4 VRS AIRCRAFT SHOT DOWN OVER BANJA LUKA', category: 'bih_international' },

    // March 1994
    { turn: onDate(1994, 3, 18), text: 'WASHINGTON AGREEMENT SIGNED - CROAT-BOSNIAK FEDERATION ESTABLISHED', category: 'international', requiresAnyEventId: ['rbih_washington_agreement_1994', 'hrhb_washington_agreement_1994'] },
    { turn: onDate(1994, 3, 21), text: 'SCHINDLER\'S LIST WINS 7 ACADEMY AWARDS INCLUDING BEST PICTURE', category: 'world' },
    { turn: onDate(1994, 3, 29), text: 'GORAZDE COMES UNDER VRS ATTACK — SAFE AREA THREATENED', category: 'military', requiresEventId: 'gorazde_crisis_1994' },
    { turn: onDate(1994, 3, 30), text: 'FEDERATION OF BOSNIA AND HERZEGOVINA FORMALLY CONSTITUTED', category: 'political', requiresAnyEventId: ['rbih_washington_agreement_1994', 'hrhb_washington_agreement_1994'] },

    // April 1994
    { turn: onDate(1994, 4, 7), text: 'RWANDAN GENOCIDE BEGINS — WORLD ATTENTION DIVERTED', category: 'world' },
    { turn: onDate(1994, 4, 8), text: 'KURT COBAIN FOUND DEAD IN SEATTLE — NIRVANA FRONTMAN WAS 27', category: 'world' },
    { turn: onDate(1994, 4, 10), text: 'NATO LAUNCHES LIMITED AIR STRIKES NEAR GORAZDE', category: 'bih_international', requiresEventId: 'gorazde_crisis_1994' },
    { turn: onDate(1994, 4, 15), text: 'VRS OFFENSIVE ON GORAZDE INTENSIFIES — UNPROFOR PERSONNEL TAKEN HOSTAGE', category: 'military', requiresEventId: 'gorazde_crisis_1994' },
    { turn: onDate(1994, 4, 25), text: 'CONTACT GROUP FORMED — US, UK, FRANCE, GERMANY, RUSSIA', category: 'international' },

    // May 1994
    { turn: onDate(1994, 5, 1), text: 'AYRTON SENNA KILLED IN CRASH AT IMOLA GRAND PRIX', category: 'world' },
    { turn: onDate(1994, 5, 6), text: 'CHANNEL TUNNEL OPENS — BRITAIN AND FRANCE LINKED BY RAIL', category: 'world' },
    { turn: onDate(1994, 5, 10), text: 'NELSON MANDELA INAUGURATED AS PRESIDENT OF SOUTH AFRICA', category: 'world' },
    { turn: onDate(1994, 5, 12), text: 'US SENATE VOTES TO LIFT ARMS EMBARGO ON BOSNIA', category: 'international' },
    { turn: onDate(1994, 5, 13), text: 'CONTACT GROUP SETS 51-49 TERRITORIAL SPLIT FOR BOSNIA', category: 'international', requiresEventId: 'contact_group_plan_1994' },
    { turn: onDate(1994, 5, 19), text: 'SEINFELD SEASON FINALE DRAWS 35 MILLION VIEWERS', category: 'world' },
    { turn: onDate(1994, 5, 20), text: 'FEDERATION FORCES BEGIN JOINT OPERATIONS IN CENTRAL BOSNIA', category: 'military', requiresAnyEventId: ['rbih_washington_agreement_1994', 'hrhb_washington_agreement_1994'] },
    { turn: onDate(1994, 5, 25), text: 'UNPROFOR REINFORCEMENTS DEPLOY TO SAFE AREAS', category: 'bih_international' },

    // June 1994
    { turn: onDate(1994, 6, 17), text: 'O.J. SIMPSON SLOW-SPEED CHASE WATCHED BY 95 MILLION', category: 'world' },
    { turn: onDate(1994, 6, 17), text: 'USA HOSTS WORLD CUP — OPENING CEREMONIES IN CHICAGO', category: 'world' },
    { turn: onDate(1994, 6, 22), text: 'HOUSTON ROCKETS WIN NBA CHAMPIONSHIP — OLAJUWON NAMED MVP', category: 'world' },

    // July 1994
    { turn: onDate(1994, 7, 6), text: 'CONTACT GROUP PLAN PRESENTED TO WARRING PARTIES', category: 'international', requiresEventId: 'contact_group_plan_1994' },
    { turn: onDate(1994, 7, 17), text: 'WORLD CUP FINAL: BRAZIL DEFEATS ITALY ON PENALTIES', category: 'world' },
    { turn: onDate(1994, 7, 18), text: 'FEDERATION ACCEPTS CONTACT GROUP MAP', category: 'political', requiresEventId: 'contact_group_plan_1994' },
    { turn: onDate(1994, 7, 19), text: 'VRS DELAYS RESPONSE TO CONTACT GROUP PLAN', category: 'political', requiresEventId: 'rs_contact_group_response_1994' },
    { turn: onDate(1994, 7, 24), text: 'MIGUEL INDURAIN WINS FOURTH STRAIGHT TOUR DE FRANCE', category: 'world' },

    // August 1994
    { turn: onDate(1994, 8, 3), text: 'BOSNIAN SERBS REJECT CONTACT GROUP PLAN', category: 'political', requiresEventId: 'rs_contact_group_response_1994' },
    { turn: onDate(1994, 8, 4), text: 'MILOSEVIC BREAKS WITH PALE — IMPOSES BLOCKADE ON REPUBLIKA SRPSKA', category: 'international', requiresEventId: 'belgrade_embargo_rs_1994' },
    { turn: onDate(1994, 8, 12), text: 'MAJOR LEAGUE BASEBALL PLAYERS GO ON STRIKE — SEASON IN DOUBT', category: 'world' },
    { turn: onDate(1994, 8, 13), text: 'WOODSTOCK \'94 FESTIVAL DRAWS 350,000 — MARKS 25TH ANNIVERSARY', category: 'world' },

    // September 1994
    { turn: onDate(1994, 9, 14), text: 'SERBIA CLOSES BORDER WITH RS — INTERNATIONAL MONITORS DEPLOYED', category: 'international', requiresEventId: 'belgrade_embargo_rs_1994' },
    { turn: onDate(1994, 9, 14), text: 'WORLD SERIES CANCELLED FOR FIRST TIME IN 90 YEARS — BASEBALL STRIKE CONTINUES', category: 'world' },
    { turn: onDate(1994, 9, 22), text: 'FRIENDS PREMIERES ON NBC — NEW YORK SITCOM DEBUTS', category: 'world' },
    { turn: onDate(1994, 9, 23), text: 'UN EASES SOME SANCTIONS ON SERBIA IN EXCHANGE FOR BORDER MONITORING', category: 'international', requiresEventId: 'belgrade_embargo_rs_1994' },

    // October 1994
    { turn: onDate(1994, 10, 10), text: 'CONTACT GROUP CONSIDERS NEXT STEPS IF PEACE FAILS', category: 'international', requiresEventId: 'contact_group_plan_1994' },
    { turn: onDate(1994, 10, 14), text: 'PULP FICTION PREMIERES — TARANTINO FILM TAKES PALME D\'OR', category: 'world' },
    { turn: onDate(1994, 10, 17), text: 'SERBIA-RS BORDER CLOSURE PROVES POROUS — SMUGGLING CONTINUES', category: 'international', requiresEventId: 'belgrade_embargo_rs_1994' },
    { turn: onDate(1994, 10, 25), text: 'ARBIH 5TH CORPS LAUNCHES OFFENSIVE FROM BIHAC POCKET', category: 'military', requiresEventId: 'bihac_5th_corps_offensive_1994' },
    { turn: onDate(1994, 10, 28), text: 'FIGHTING AROUND BIHAC POCKET INTENSIFIES', category: 'military', requiresEventId: 'bihac_5th_corps_offensive_1994' },

    // November 1994
    { turn: onDate(1994, 11, 1), text: 'ARBIH 5TH CORPS CONTINUES PROBING ATTACKS FROM BIHAC', category: 'military', requiresEventId: 'bihac_5th_corps_offensive_1994' },
    { turn: onDate(1994, 11, 8), text: 'US MID-TERM ELECTIONS — REPUBLICAN CONGRESS PRESSURES CLINTON ON BOSNIA', category: 'international' },
    { turn: onDate(1994, 11, 10), text: 'BIHAC CRISIS — VRS AND RSK FORCES COUNTERATTACK 5TH CORPS', category: 'military', requiresEventId: 'bihac_crisis_1994' },
    { turn: onDate(1994, 11, 15), text: 'REPUBLIKA SRPSKA KRAJINA FORCES AID VRS IN BIHAC REGION', category: 'regional', requiresEventId: 'bihac_crisis_1994' },
    { turn: onDate(1994, 11, 19), text: 'NATO WARNS AGAINST CROSS-BORDER AGGRESSION FROM RSK INTO BIHAC', category: 'bih_international', requiresEventId: 'bihac_crisis_1994' },
    { turn: onDate(1994, 11, 21), text: 'NATO STRIKES UDBINA AIRFIELD IN RSK KRAJINA', category: 'bih_international', requiresEventId: 'bihac_crisis_1994' },
    { turn: onDate(1994, 11, 23), text: 'NATO STRIKES VRS AIR DEFENSES AROUND BIHAC', category: 'bih_international', requiresEventId: 'bihac_crisis_1994' },
    { turn: onDate(1994, 11, 24), text: 'VRS TAKES UNPROFOR HOSTAGES IN RESPONSE TO NATO STRIKES', category: 'bih_international', requiresEventId: 'bihac_crisis_1994' },
    { turn: onDate(1994, 11, 25), text: 'THE LION KING BECOMES HIGHEST-GROSSING ANIMATED FILM EVER', category: 'world' },

    // December 1994
    { turn: onDate(1994, 12, 3), text: 'SONY PLAYSTATION LAUNCHES IN JAPAN — NEW ERA OF GAMING', category: 'world' },
    { turn: onDate(1994, 12, 11), text: 'FIRST CHECHEN WAR BEGINS — RUSSIA INVADES CHECHNYA', category: 'world' },
    { turn: onDate(1994, 12, 15), text: 'RELIEF AGENCIES DELIVER AID TO BIHAC POCKET', category: 'humanitarian', requiresEventId: 'bihac_crisis_1994' },
    { turn: onDate(1994, 12, 19), text: 'JIMMY CARTER VISITS PALE — NEGOTIATES WITH KARADZIC', category: 'international' },
    { turn: onDate(1994, 12, 20), text: 'JIMMY CARTER BROKERS CESSATION OF HOSTILITIES IN SARAJEVO', category: 'international', requiresEventId: 'carter_ceasefire_1994' },
    { turn: onDate(1994, 12, 31), text: 'CESSATION OF HOSTILITIES AGREEMENT SIGNED — 4-MONTH TRUCE', category: 'bih_international', requiresEventId: 'carter_ceasefire_1994' },

    // January 1995
    { turn: onDate(1995, 1, 1), text: 'FOUR-MONTH CEASEFIRE TAKES EFFECT ON 1 JANUARY', category: 'bih_international', requiresEventId: 'coha_ceasefire_begins_1995' },
    { turn: onDate(1995, 1, 15), text: 'CARTER CEASEFIRE HOLDS — FRAGILE PEACE IN BOSNIA', category: 'bih_international', requiresEventId: 'coha_ceasefire_begins_1995' },
    { turn: onDate(1995, 1, 17), text: 'EARTHQUAKE STRIKES KOBE JAPAN — OVER 6000 DEAD', category: 'world' },
    { turn: onDate(1995, 1, 29), text: 'SAN FRANCISCO 49ERS WIN SUPER BOWL XXIX — STEVE YOUNG MVP', category: 'world' },

    // February 1995
    { turn: onDate(1995, 2, 6), text: 'CEASEFIRE LARGELY HOLDS — SOME VIOLATIONS REPORTED', category: 'military', requiresEventId: 'coha_ceasefire_begins_1995' },
    { turn: onDate(1995, 2, 15), text: 'CONTACT GROUP SEEKS FRAMEWORK FOR COMPREHENSIVE SETTLEMENT', category: 'international', requiresEventId: 'contact_group_plan_1994' },

    // March 1995
    { turn: onDate(1995, 3, 10), text: 'CEASEFIRE VIOLATIONS INCREASE — BOTH SIDES REARM', category: 'military', requiresEventId: 'coha_ceasefire_begins_1995' },
    { turn: onDate(1995, 3, 15), text: 'NATO SECRETARY GENERAL WARNS OF RENEWED HOSTILITIES', category: 'international' },
    { turn: onDate(1995, 3, 18), text: 'MICHAEL JORDAN ANNOUNCES RETURN TO BASKETBALL — WEARS NUMBER 45', category: 'world' },
    { turn: onDate(1995, 3, 20), text: 'ARBIH LAUNCHES SPRING OFFENSIVES IN CENTRAL AND NE BOSNIA', category: 'military' },
    { turn: onDate(1995, 3, 20), text: 'SARIN GAS ATTACK ON TOKYO SUBWAY — AUM SHINRIKYO', category: 'world' },
    { turn: onDate(1995, 3, 27), text: 'FORREST GUMP WINS 6 ACADEMY AWARDS INCLUDING BEST PICTURE', category: 'world' },
    { turn: onDate(1995, 3, 28), text: 'MICHAEL JORDAN SCORES 55 IN FIFTH GAME BACK — I\'M BACK', category: 'world' },
    { turn: onDate(1995, 3, 31), text: 'UN PROTECTION FORCE MANDATE RENEWED — UNSCR 982', category: 'bih_international' },

    // April 1995
    { turn: onDate(1995, 4, 7), text: 'FEDERATION FORCES COOPERATE IN OPERATIONS AGAINST VRS', category: 'military', requiresAnyEventId: ['rbih_washington_agreement_1994', 'hrhb_washington_agreement_1994'] },
    { turn: onDate(1995, 4, 14), text: 'FIGHTING AROUND SARAJEVO RESUMES — SNIPING AND SHELLING', category: 'military', requiresEventId: 'sarajevo_siege_begins_1992' },
    { turn: onDate(1995, 4, 19), text: 'ALFRED P. MURRAH BUILDING BOMBING IN OKLAHOMA CITY', category: 'world' },

    // May 1995
    { turn: onDate(1995, 5, 1), text: 'CARTER CEASEFIRE EXPIRES — FIGHTING RESUMES ACROSS BOSNIA', category: 'military', requiresEventId: 'coha_expires_1995' },
    { turn: onDate(1995, 5, 1), text: 'CROATIAN ARMY LAUNCHES OPERATION FLASH — RETAKES WESTERN SLAVONIA', category: 'regional', requiresEventId: 'operation_flash_1995' },
    { turn: onDate(1995, 5, 24), text: 'BRAVEHEART PREMIERES — MEL GIBSON EPIC SET IN SCOTLAND', category: 'world' },
    { turn: onDate(1995, 5, 24), text: 'AJAX AMSTERDAM WINS CHAMPIONS LEAGUE — DUTCH FOOTBALL TRIUMPH', category: 'world' },
    { turn: onDate(1995, 5, 25), text: 'VRS SHELLS SAFE AREA OF TUZLA — 71 YOUNG PEOPLE KILLED', category: 'humanitarian', requiresEventId: 'tuzla_gate_massacre_1995' },
    { turn: onDate(1995, 5, 25), text: 'NATO AIR STRIKES ON VRS AMMUNITION DEPOT NEAR PALE', category: 'bih_international' },
    { turn: onDate(1995, 5, 26), text: 'NATO STRIKES VRS TARGETS — VRS TAKES 370 UNPROFOR HOSTAGES', category: 'bih_international', requiresEventId: 'un_hostage_crisis_1995' },
    { turn: onDate(1995, 5, 27), text: 'UNPROFOR PEACEKEEPERS CHAINED TO MILITARY TARGETS AS HUMAN SHIELDS', category: 'bih_international', requiresEventId: 'un_hostage_crisis_1995' },

    // June 1995
    { turn: onDate(1995, 6, 3), text: 'RAPID REACTION FORCE CONCEPT PROPOSED FOR UNPROFOR', category: 'bih_international' },
    { turn: onDate(1995, 6, 14), text: 'HOUSTON ROCKETS REPEAT AS NBA CHAMPIONS — SWEEP ORLANDO MAGIC', category: 'world' },
    { turn: onDate(1995, 6, 16), text: 'RAPID REACTION FORCE AUTHORIZED FOR BOSNIA — UNSCR 998', category: 'bih_international', requiresEventId: 'rapid_reaction_force_1995' },
    { turn: onDate(1995, 6, 18), text: 'HOSTAGE CRISIS ENDS — UNPROFOR PERSONNEL RELEASED', category: 'bih_international', requiresEventId: 'un_hostage_crisis_1995' },
    { turn: onDate(1995, 6, 26), text: 'WINDOWS 95 HYPE BUILDS — MICROSOFT PREVIEWS NEW OPERATING SYSTEM', category: 'world' },

    // July 1995
    { turn: onDate(1995, 7, 2), text: 'VRS PREPARES OFFENSIVE OPERATIONS IN EASTERN BOSNIA', category: 'military' },
    { turn: onDate(1995, 7, 11), text: 'VRS OVERRUNS SREBRENICA SAFE AREA — DUTCH BATTALION UNABLE TO RESIST', category: 'military', requiresEventId: 'srebrenica_falls_1995' },
    { turn: onDate(1995, 7, 13), text: 'SREBRENICA MASSACRE — OVER 8000 BOSNIAK MEN AND BOYS EXECUTED', category: 'humanitarian', requiresRuptureId: 'srebrenica_genocide_1995' },
    { turn: onDate(1995, 7, 21), text: 'LONDON CONFERENCE — NATO DRAWS LINE AT GORAZDE', category: 'bih_international', requiresEventId: 'srebrenica_falls_1995' },
    { turn: onDate(1995, 7, 23), text: 'RAPID REACTION FORCE DEPLOYS TO MOUNT IGMAN', category: 'bih_international', requiresEventId: 'rapid_reaction_force_1995' },
    { turn: onDate(1995, 7, 23), text: 'MIGUEL INDURAIN WINS FIFTH CONSECUTIVE TOUR DE FRANCE', category: 'world' },
    { turn: onDate(1995, 7, 25), text: 'VRS ATTACKS ZEPA SAFE AREA — ENCLAVE FALLS', category: 'military', requiresEventId: 'zepa_falls_1995' },

    // August 1995
    { turn: onDate(1995, 8, 4), text: 'OPERATION STORM — CROATIAN ARMY RETAKES SERBIAN KRAJINA IN 3 DAYS', category: 'regional', requiresEventId: 'operation_storm_1995' },
    { turn: onDate(1995, 8, 7), text: '200,000 KRAJINA SERBS FLEE — LARGEST REFUGEE COLUMN IN EUROPE', category: 'regional', requiresEventId: 'operation_storm_1995' },
    { turn: onDate(1995, 8, 9), text: 'GRATEFUL DEAD FRONTMAN JERRY GARCIA DIES AT 53', category: 'world' },
    { turn: onDate(1995, 8, 14), text: 'US DIPLOMAT RICHARD HOLBROOKE BEGINS SHUTTLE DIPLOMACY', category: 'international' },
    { turn: onDate(1995, 8, 24), text: 'WINDOWS 95 LAUNCHES WORLDWIDE — ROLLING STONES SOUNDTRACK', category: 'world' },
    { turn: onDate(1995, 8, 28), text: 'SECOND MARKALE MASSACRE — DOZENS KILLED IN SARAJEVO MARKET', category: 'humanitarian', requiresEventId: 'second_markale_massacre_1995' },
    { turn: onDate(1995, 8, 30), text: 'OPERATION DELIBERATE FORCE — NATO BEGINS SUSTAINED AIR CAMPAIGN AGAINST VRS', category: 'bih_international', requiresEventId: 'nato_deliberate_force_1995' },

    // September 1995
    { turn: onDate(1995, 9, 3), text: 'EBAY FOUNDED — ONLINE AUCTION SITE LAUNCHES', category: 'world' },
    { turn: onDate(1995, 9, 6), text: 'CAL RIPKEN JR. BREAKS LOU GEHRIG\'S CONSECUTIVE GAMES RECORD', category: 'world' },
    { turn: onDate(1995, 9, 10), text: 'NATO BOMBING CONTINUES — VRS AIR DEFENSES DESTROYED', category: 'bih_international', requiresEventId: 'nato_deliberate_force_1995' },
    { turn: onDate(1995, 9, 13), text: 'FEDERATION AND HV FORCES LAUNCH GROUND OFFENSIVE IN WESTERN BOSNIA', category: 'military', requiresEventId: 'federation_ground_offensive_1995' },
    { turn: onDate(1995, 9, 14), text: 'VRS AGREES TO CONDITIONS — NATO HALTS BOMBING', category: 'bih_international', requiresEventId: 'nato_deliberate_force_1995' },
    { turn: onDate(1995, 9, 26), text: 'FURTHER AGREED PRINCIPLES FOR PEACE SIGNED IN NEW YORK', category: 'international', requiresEventId: 'dayton_talks_begin_1995' },

    // October 1995
    { turn: onDate(1995, 10, 3), text: 'O.J. SIMPSON FOUND NOT GUILTY — 150 MILLION WATCH VERDICT', category: 'world' },
    { turn: onDate(1995, 10, 5), text: 'PROXIMITY TALKS ANNOUNCED — DAYTON, OHIO', category: 'international', requiresEventId: 'dayton_talks_begin_1995' },
    { turn: onDate(1995, 10, 12), text: 'CEASEFIRE TAKES EFFECT ACROSS BOSNIA ON 12 OCTOBER', category: 'bih_international', requiresEventId: 'ceasefire_1995' },
    { turn: onDate(1995, 10, 12), text: 'FEDERATION OFFENSIVE HALTED AT 51% TERRITORY LINE', category: 'military', requiresEventId: 'us_halts_federation_advance_1995' },
    { turn: onDate(1995, 10, 25), text: 'PARTIES PREPARE FOR PEACE NEGOTIATIONS', category: 'political', requiresEventId: 'dayton_talks_begin_1995' },
    { turn: onDate(1995, 10, 28), text: 'ATLANTA BRAVES WIN WORLD SERIES — FIRST TITLE SINCE 1957', category: 'world' },

    // November 1995
    { turn: onDate(1995, 11, 1), text: 'DAYTON PEACE TALKS BEGIN — WRIGHT-PATTERSON AIR FORCE BASE', category: 'international', requiresEventId: 'dayton_talks_begin_1995' },
    { turn: onDate(1995, 11, 3), text: 'CHICAGO BULLS BEGIN RECORD-BREAKING 72-WIN SEASON', category: 'world' },
    { turn: onDate(1995, 11, 10), text: 'INTENSE NEGOTIATIONS — HOLBROOKE PUSHES FOR AGREEMENT', category: 'international', requiresEventId: 'dayton_talks_begin_1995' },
    { turn: onDate(1995, 11, 15), text: 'TERRITORIAL DISPUTES AND SARAJEVO STATUS DOMINATE DAYTON TALKS', category: 'international', requiresEventId: 'dayton_talks_begin_1995' },
    { turn: onDate(1995, 11, 17), text: 'GOLDENEYE OPENS IN CINEMAS — BOND IS BACK', category: 'world' },
    { turn: onDate(1995, 11, 21), text: 'DAYTON AGREEMENT REACHED ON 21 NOVEMBER — WAR ENDS', category: 'international', requiresEventId: 'dayton_signed_1995' },
    { turn: onDate(1995, 11, 22), text: 'TOY STORY PREMIERES — FIRST FULLY COMPUTER-ANIMATED FEATURE FILM', category: 'world' },

    // December 1995
    { turn: onDate(1995, 12, 4), text: 'BEATLES RELEASE FREE AS A BIRD — FIRST NEW SINGLE IN 25 YEARS', category: 'world' },
    { turn: onDate(1995, 12, 14), text: 'DAYTON AGREEMENT FORMALLY SIGNED IN PARIS ON 14 DECEMBER', category: 'international', requiresEventId: 'dayton_signed_1995' },
    { turn: onDate(1995, 12, 20), text: 'NATO DEPLOYS IFOR - 60,000 TROOPS TO ENFORCE PEACE', category: 'bih_international', requiresEventId: 'dayton_signed_1995' },
    { turn: onDate(1995, 12, 20), text: 'UNPROFOR MANDATE ENDS - REPLACED BY NATO IFOR', category: 'bih_international', requiresEventId: 'dayton_signed_1995' },
    { turn: onDate(1995, 12, 27), text: 'DEMILITARIZED ZONES ESTABLISHED ALONG ENTITY BOUNDARIES', category: 'military', requiresEventId: 'dayton_signed_1995' },
];
