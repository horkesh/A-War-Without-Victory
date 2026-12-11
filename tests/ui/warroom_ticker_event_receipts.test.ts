import { describe, expect, it } from 'vitest';

import {
    getTickerEventsForTurn,
    onDate,
    PHASE0_TICKER_EVENTS,
} from '../../src/ui/warroom/content/ticker_events.js';
import { generateTickerWarEvents } from '../../src/ui/warroom/content/ticker_war_events.js';

/** Ticker turn of the row whose headline starts with `prefix` (rows are keyed by real date via onDate). */
const turnOf = (prefix: string): number => {
    const row = PHASE0_TICKER_EVENTS.find((event) => event.text.startsWith(prefix));
    if (!row) throw new Error(`no ticker row starts with ${prefix}`);
    return row.turn;
};

describe('Warroom ticker rows are keyed by their real dates', () => {
    it('maps a date to the week it falls in from 1 September 1991', () => {
        expect(onDate(1991, 9, 1)).toBe(0);
        expect(onDate(1991, 9, 7)).toBe(0);
        expect(onDate(1991, 9, 8)).toBe(1);
    });

    it('lists rows in date order, so no row sits ahead of a later one', () => {
        for (let i = 1; i < PHASE0_TICKER_EVENTS.length; i++) {
            expect(PHASE0_TICKER_EVENTS[i].turn, PHASE0_TICKER_EVENTS[i].text).toBeGreaterThanOrEqual(PHASE0_TICKER_EVENTS[i - 1].turn);
        }
    });

    it('never prints Jajce or Markale before the real week, and only with their event receipts', () => {
        expect(turnOf('JAJCE FALLS')).toBe(onDate(1992, 10, 29));
        expect(turnOf('MARKALE MARKETPLACE MASSACRE')).toBe(onDate(1994, 2, 5));
        const jajceEve = getTickerEventsForTurn(onDate(1992, 10, 29) - 1, { firedEventIds: ['jajce_falls_1992'] });
        expect(jajceEve.map((event) => event.text).join('\n')).not.toContain('JAJCE FALLS');
        expect(getTickerEventsForTurn(onDate(1992, 10, 29), {}).map((event) => event.text).join('\n')).not.toContain('JAJCE FALLS');
        expect(getTickerEventsForTurn(onDate(1994, 2, 5), {}).map((event) => event.text).join('\n')).not.toContain('MARKALE');
        expect(getTickerEventsForTurn(onDate(1994, 2, 5), { firedEventIds: ['markale_massacre_1994'] })
            .map((event) => event.text).join('\n')).toContain('MARKALE MARKETPLACE MASSACRE');
    });
});

describe('Warroom ticker event-owned safe-area receipts', () => {
    it('does not publish Srebrenica and Zepa fall headlines without live event receipts', () => {
        const events = getTickerEventsForTurn(turnOf('VRS ATTACKS ZEPA SAFE AREA'), {});
        const headlines = events.map((event) => event.text).join('\n');

        expect(headlines).not.toContain('VRS OVERRUNS SREBRENICA SAFE AREA');
        expect(headlines).not.toContain('SREBRENICA MASSACRE');
        expect(headlines).not.toContain('VRS ATTACKS ZEPA SAFE AREA');
    });

    it('publishes safe-area fall headlines only when the matching receipts exist', () => {
        const events = getTickerEventsForTurn(turnOf('VRS ATTACKS ZEPA SAFE AREA'), {
            firedEventIds: ['srebrenica_falls_1995', 'zepa_falls_1995'],
            ruptureIds: ['srebrenica_genocide_1995'],
        });
        const headlines = events.map((event) => event.text).join('\n');

        expect(headlines).toContain('VRS OVERRUNS SREBRENICA SAFE AREA');
        expect(headlines).toContain('SREBRENICA MASSACRE');
        expect(headlines).toContain('VRS ATTACKS ZEPA SAFE AREA');
    });

    it('marks every live safe-area fall ticker row with a receipt requirement', () => {
        const liveFallRows = PHASE0_TICKER_EVENTS.filter((event) =>
            event.text.includes('SREBRENICA MASSACRE')
            || event.text.includes('VRS OVERRUNS SREBRENICA SAFE AREA')
            || event.text.includes('VRS ATTACKS ZEPA SAFE AREA')
        );

        expect(liveFallRows).toHaveLength(3);
        expect(liveFallRows.every((event) =>
            event.requiresEventId === 'srebrenica_falls_1995'
            || event.requiresEventId === 'zepa_falls_1995'
            || event.requiresRuptureId === 'srebrenica_genocide_1995'
        )).toBe(true);
    });

    it('does not publish peace-plan and Dayton headlines without live event receipts', () => {
        expect(getTickerEventsForTurn(turnOf('VANCE-OWEN PEACE PLAN PROPOSED'), {}).map((event) => event.text).join('\n'))
            .not.toContain('VANCE-OWEN');
        expect(getTickerEventsForTurn(turnOf('OWEN-STOLTENBERG PLAN PROPOSED'), {}).map((event) => event.text).join('\n'))
            .not.toContain('OWEN-STOLTENBERG');
        expect(getTickerEventsForTurn(turnOf('CONTACT GROUP PLAN PRESENTED'), {}).map((event) => event.text).join('\n'))
            .not.toContain('CONTACT GROUP PLAN');
        expect(getTickerEventsForTurn(turnOf('DAYTON PEACE TALKS BEGIN'), {}).map((event) => event.text).join('\n'))
            .not.toContain('DAYTON');
        expect(getTickerEventsForTurn(turnOf('DAYTON AGREEMENT FORMALLY SIGNED'), {}).map((event) => event.text).join('\n'))
            .not.toContain('DAYTON');
    });

    it('publishes peace-plan and Dayton headlines only when the matching receipts exist', () => {
        expect(getTickerEventsForTurn(turnOf('VANCE-OWEN PEACE PLAN PROPOSED'), {
            firedEventIds: ['vance_owen_plan_1993'],
        }).map((event) => event.text).join('\n')).toContain('VANCE-OWEN PEACE PLAN PROPOSED');

        expect(getTickerEventsForTurn(turnOf('OWEN-STOLTENBERG PLAN PROPOSED'), {
            firedEventIds: ['owen_stoltenberg_plan_1993'],
        }).map((event) => event.text).join('\n')).toContain('OWEN-STOLTENBERG PLAN PROPOSED');

        expect(getTickerEventsForTurn(turnOf('CONTACT GROUP PLAN PRESENTED'), {
            firedEventIds: ['contact_group_plan_1994'],
        }).map((event) => event.text).join('\n')).toContain('CONTACT GROUP PLAN PRESENTED');

        expect(getTickerEventsForTurn(turnOf('DAYTON PEACE TALKS BEGIN'), {
            firedEventIds: ['dayton_talks_begin_1995'],
        }).map((event) => event.text).join('\n')).toContain('DAYTON PEACE TALKS BEGIN');

        expect(getTickerEventsForTurn(turnOf('DAYTON AGREEMENT FORMALLY SIGNED'), {
            firedEventIds: ['dayton_talks_begin_1995', 'dayton_signed_1995'],
        }).map((event) => event.text).join('\n')).toContain('DAYTON AGREEMENT FORMALLY SIGNED');
    });

    it('marks every live peace-plan ticker row with a receipt requirement', () => {
        const livePeaceRows = PHASE0_TICKER_EVENTS.filter((event) =>
            event.text.includes('VANCE-OWEN')
            || event.text.includes('OWEN-STOLTENBERG')
            || event.text.includes('CONTACT GROUP PLAN')
            || event.text.includes('CONTACT GROUP MAP')
            || event.text.includes('VRS DELAYS RESPONSE TO CONTACT GROUP')
            || event.text.includes('BOSNIAN SERBS REJECT CONTACT GROUP')
            || event.text.includes('CONTACT GROUP CONSIDERS NEXT STEPS')
            || event.text.includes('CONTACT GROUP SEEKS FRAMEWORK')
            || event.text.includes('FURTHER AGREED PRINCIPLES')
            || event.text.includes('PROXIMITY TALKS')
            || event.text.includes('DAYTON PEACE TALKS')
            || event.text.includes('DAYTON TALKS')
            || event.text.includes('DAYTON AGREEMENT')
            || event.text.includes('PARTIES PREPARE FOR PEACE NEGOTIATIONS')
        );

        expect(livePeaceRows.length).toBeGreaterThan(12);
        expect(livePeaceRows.every((event) => Boolean(event.requiresEventId ?? event.requiresAnyEventId))).toBe(true);
    });

    it('does not publish safe-area setup headlines without live event receipts', () => {
        const headlines = [turnOf('SREBRENICA UNDER SIEGE'), turnOf('SREBRENICA OFFENSIVE'), turnOf('GENERAL MORILLON ENTERS'), turnOf('SREBRENICA DECLARED SAFE AREA'), turnOf('FIVE MORE SAFE AREAS')]
            .flatMap((turn) => getTickerEventsForTurn(turn, {}).map((event) => event.text))
            .join('\n');

        expect(headlines).not.toContain('SREBRENICA UNDER SIEGE');
        expect(headlines).not.toContain('SREBRENICA OFFENSIVE');
        expect(headlines).not.toContain('GENERAL MORILLON ENTERS SREBRENICA');
        expect(headlines).not.toContain('SREBRENICA DECLARED SAFE AREA');
        expect(headlines).not.toContain('FIVE MORE SAFE AREAS DECLARED');
        expect(headlines).not.toContain('ZEPA');
    });

    it('publishes safe-area setup headlines only when matching receipts exist', () => {
        expect(getTickerEventsForTurn(turnOf('SREBRENICA DECLARED SAFE AREA'), {
            firedEventIds: ['srebrenica_demilitarization_1993'],
        }).map((event) => event.text).join('\n')).toContain('SREBRENICA DECLARED SAFE AREA');

        expect(getTickerEventsForTurn(turnOf('FIVE MORE SAFE AREAS'), {
            firedEventIds: ['un_safe_areas_declared_1993'],
        }).map((event) => event.text).join('\n')).toContain('FIVE MORE SAFE AREAS DECLARED');
    });

    it('does not publish Washington and Dayton-adjacent endgame headlines without receipts', () => {
        const headlines = [turnOf('WASHINGTON AGREEMENT SIGNED'), turnOf('GRANIC AND IZETBEGOVIC CALL'), turnOf('FEDERATION OF BOSNIA AND HERZEGOVINA'), turnOf('CEASEFIRE TAKES EFFECT ACROSS'), turnOf('FEDERATION OFFENSIVE HALTED'), turnOf('NATO DEPLOYS IFOR'), turnOf('UNPROFOR MANDATE ENDS'), turnOf('DEMILITARIZED ZONES')]
            .flatMap((turn) => getTickerEventsForTurn(turn, {}).map((event) => event.text))
            .join('\n');

        expect(headlines).not.toContain('WASHINGTON AGREEMENT');
        expect(headlines).not.toContain('CEASEFIRE TALKS IN GENEVA');
        expect(headlines).not.toContain('FEDERATION OF BOSNIA AND HERZEGOVINA');
        expect(headlines).not.toContain('CEASEFIRE TAKES EFFECT ACROSS BOSNIA');
        expect(headlines).not.toContain('51% TERRITORY LINE');
        expect(headlines).not.toContain('NATO DEPLOYS IFOR');
        expect(headlines).not.toContain('UNPROFOR MANDATE ENDS');
        expect(headlines).not.toContain('ENTITY BOUNDARIES');
    });

    it('publishes Washington and Dayton-adjacent endgame headlines only with matching receipts', () => {
        expect(getTickerEventsForTurn(turnOf('FEDERATION OF BOSNIA AND HERZEGOVINA'), {
            firedEventIds: ['hrhb_washington_agreement_1994'],
        }).map((event) => event.text).join('\n')).toContain('FEDERATION OF BOSNIA AND HERZEGOVINA');

        expect(getTickerEventsForTurn(turnOf('GRANIC AND IZETBEGOVIC CALL'), {
            firedEventIds: ['zagreb_orders_hrhb_ceasefire'],
        }).map((event) => event.text).join('\n')).toContain('GRANIC AND IZETBEGOVIC CALL FOR CROAT-BOSNIAK CEASEFIRE TALKS IN GENEVA');

        expect(getTickerEventsForTurn(turnOf('CEASEFIRE TAKES EFFECT ACROSS'), {
            firedEventIds: ['ceasefire_1995'],
        }).map((event) => event.text).join('\n')).toContain('CEASEFIRE TAKES EFFECT ACROSS BOSNIA');

        expect(getTickerEventsForTurn(turnOf('FEDERATION OFFENSIVE HALTED'), {
            firedEventIds: ['us_halts_federation_advance_1995'],
        }).map((event) => event.text).join('\n')).toContain('51% TERRITORY LINE');

        expect(getTickerEventsForTurn(turnOf('DEMILITARIZED ZONES'), {
            firedEventIds: ['dayton_signed_1995'],
        }).map((event) => event.text).join('\n')).toContain('ENTITY BOUNDARIES');
    });

    it('marks every live enclave, Washington, and endgame ticker row with a receipt requirement', () => {
        const sensitiveRows = PHASE0_TICKER_EVENTS.filter((event) =>
            event.text.includes('SREBRENICA UNDER SIEGE')
            || event.text.includes('SREBRENICA OFFENSIVE')
            || event.text.includes('GENERAL MORILLON ENTERS SREBRENICA')
            || event.text.includes('SREBRENICA DECLARED SAFE AREA')
            || event.text.includes('FIVE MORE SAFE AREAS DECLARED')
            || event.text.includes('WASHINGTON AGREEMENT SIGNED')
            || event.text.includes('CEASEFIRE TALKS IN GENEVA')
            || event.text.includes('FEDERATION OF BOSNIA AND HERZEGOVINA')
            || event.text.includes('CEASEFIRE TAKES EFFECT ACROSS BOSNIA')
            || event.text.includes('51% TERRITORY LINE')
            || event.text.includes('NATO DEPLOYS IFOR')
            || event.text.includes('UNPROFOR MANDATE ENDS')
            || event.text.includes('ENTITY BOUNDARIES')
        );

        expect(sensitiveRows).toHaveLength(13);
        expect(sensitiveRows.every((event) => Boolean(event.requiresEventId ?? event.requiresAnyEventId ?? event.requiresRuptureId))).toBe(true);
    });

    it('does not expose raw settlement or operation ids in dynamic war ticker fallbacks', () => {
        const rows = generateTickerWarEvents([
            {
                type: 'control_flip',
                faction: 'RBiH',
                turn: 1,
                settlement: 'S100013',
                visibility: 1,
                details: { isOwnGain: true },
            } as any,
            {
                type: 'control_flip',
                faction: 'RBiH',
                turn: 1,
                settlement: 'op:srebrenica:srebrenica_2',
                visibility: 1,
                details: { isOwnLoss: true },
            } as any,
        ], 'RBiH');
        const text = rows.join('\n');

        expect(text).toContain('A REPORTED SECTOR');
        expect(text).not.toMatch(/\bS?\d{4,}\b|op:srebrenica|srebrenica_2/i);
    });
});
