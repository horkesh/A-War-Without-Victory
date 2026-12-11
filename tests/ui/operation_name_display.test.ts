// @vitest-environment jsdom

/**
 * OS-1: calibration operations carry a " (Model)" tag in their engine name
 * ("Bijela Raid 1994 (Model)"). The name lives in saved, hashed game state and is the
 * join key for IPC and history, so it is never renamed; every player-visible surface
 * shows it through `displayOperationName` (directly or via getPlayerSafeOperationName).
 */

import React from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { displayOperationName, getPlayerSafeOperationName } from '../../src/ui/map/utils/playerSafeText.js';
import { parseGameState } from '../../src/ui/map/data/GameStateAdapter.js';
import { buildPresidentialDecisionRoomView } from '../../src/ui/map/data/presidentialDecisionRoom.js';
import { DirectiveCard } from '../../src/ui/map/components/army_hq/DirectiveCard';
import { AutonomyPanel } from '../../src/ui/map/components/AutonomyPanel.js';
import { OperationHistoryPanel } from '../../src/ui/map/components/OperationHistoryPanel.js';
import { deriveInboxItems } from '../../src/ui/map/data/inboxItems.js';
import { deriveOperationOpportunityProposals } from '../../src/ui/map/data/operationOpportunityDossiers.js';
import { deriveOperationOpportunityRecords } from '../../src/ui/map/data/operationOpportunityLedger.js';
import { buildBackTheOfficerViews } from '../../src/ui/map/data/backTheOfficer.js';
import { deriveActiveOps } from '../../src/ui/map/data/generalsDigest.js';
import { buildForcedOpReceipts } from '../../src/ui/map/data/forcedOpReceipts.js';
import { generateChronicleEntries } from '../../src/ui/map/components/chronicle/generateChronicleEntries.js';
import { setLocale } from '../../src/ui/map/i18n/index.js';
import { useGameStore } from '../../src/ui/map/store/gameStore';
import type { LoadedGameState } from '../../src/ui/map/data/types.js';
import type { GameState } from '../../src/state/game_state.js';

const MODEL_NAME = 'Bijela Raid 1994 (Model)';
const SHOWN_NAME = 'Bijela Raid 1994';
const CORPS_ID = 'arbih_2nd_corps';

function expectShown(text: string | null | undefined): void {
    expect(text ?? '').toContain(SHOWN_NAME);
    expect(text ?? '').not.toMatch(/\(model\)/i);
}

function aar(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        operation_id: `${CORPS_ID}:${MODEL_NAME}:t120`,
        operation_name: MODEL_NAME,
        corps_id: CORPS_ID,
        faction: 'RBiH',
        type: 'sector_attack',
        started_turn: 120,
        ended_turn: 123,
        outcome: 'partial',
        objectives_targeted: ['op:brcko:bijela'],
        objectives_captured: ['op:brcko:bijela'],
        duration_turns: 3,
        total_attacks: 4,
        casualties_suffered: { killed: 20, wounded: 40 },
        casualties_inflicted: { killed: 30, wounded: 50 },
        equipment_lost: { tanks: 0, artillery: 0 },
        equipment_destroyed: { tanks: 0, artillery: 0 },
        equipment_captured: { tanks: 0, artillery: 0 },
        participating_brigades: ['arbih_brigade'],
        initial_strength: 3000,
        final_strength: 2900,
        grade: { stars: 3, verdict: 'partial', factors: {} },
        weekly_log: [],
        commander_name: 'Commander Example',
        ...overrides,
    };
}

function rawState(): Record<string, unknown> {
    return {
        meta: { turn: 124, phase: 'war', player_faction: 'RBiH' },
        political: { political_controllers: {}, initial_political_controllers: {} },
        military: {
            formations: {
                [CORPS_ID]: { id: CORPS_ID, faction: 'RBiH', name: '2nd Corps', kind: 'corps', readiness: 'ready', status: 'active' },
                arbih_brigade: {
                    id: 'arbih_brigade', faction: 'RBiH', name: '1st Brigade', kind: 'brigade',
                    readiness: 'ready', status: 'active', corps_id: CORPS_ID, personnel: 1200, cohesion: 70,
                },
            },
            corps_command: {
                [CORPS_ID]: {
                    active_operations: [{
                        name: MODEL_NAME,
                        type: 'sector_attack',
                        phase: 'execution',
                        participating_brigades: ['arbih_brigade'],
                        objectives: ['op:brcko:bijela'],
                        started_turn: 120,
                    }],
                },
            },
            sector_intel: {},
        },
        operation_history: [aar()],
    };
}

function loadedStub(overrides: Partial<LoadedGameState> = {}): LoadedGameState {
    return {
        label: 'test',
        turn: 124,
        phase: 'war',
        player_faction: 'RBiH',
        formations: [],
        militiaPools: [],
        controlBySettlement: {},
        statusBySettlement: {},
        brigadeAorByFormationId: {},
        attackOrders: [],
        aorOrders: [],
        recentControlEvents: [],
        allControlEvents: [],
        displacementEventLog: [],
        battlesByOsid: {},
        movementsByOsid: {},
        supplyTransitionsByOsid: {},
        historicalEventsByTurn: [],
        pressureWarning: false,
        latestTurnSummary: null,
        turnSummaries: [],
        ...overrides,
    } as LoadedGameState;
}

function historicalReview() {
    return {
        id: 'rev_bijela',
        turn: 124,
        faction: 'RBiH',
        domain: 'ops' as const,
        description: `${MODEL_NAME} - staff requests authorization to proceed.`,
        proposed_action: `HISTORICAL_OP:preplanned:${CORPS_ID}:${MODEL_NAME}`,
        current_value: 'awaiting_authorization',
        proposed_value: 'authorize',
    };
}

function opportunityRaw(status: string) {
    return {
        meta: { turn: 124, player_faction: 'RBiH', pending_proposal_reviews: [{
            id: 'rev_opp', turn: 124, faction: 'RBiH', domain: 'ops',
            description: `${MODEL_NAME} — staff recommends authorization.`,
            proposed_action: 'OPPORTUNITY:proposal_bijela',
            proposed_value: 'approve',
        }] },
        military: {
            formations: { [CORPS_ID]: { id: CORPS_ID, faction: 'RBiH', name: '2nd Corps' } },
            named_officer_data: [{ id: 'officer', name: 'Commander Example' }],
            operation_opportunities: [{
                proposal_id: 'proposal_bijela', opportunity_id: 'bijela_raid_1994', approver_faction: 'RBiH',
                primary_corps: CORPS_ID, status, response_turn: 123, executed_op_id: MODEL_NAME,
                last_axis_evaluation: [],
            }],
            operation_opportunity_resolutions: status === 'approved'
                ? [{ proposal_id: 'proposal_bijela', opportunity_id: 'bijela_raid_1994', response: 'approve',
                    response_turn: 123, executed_op_name: MODEL_NAME }]
                : [],
            corps_command: { [CORPS_ID]: { active_operations: [{
                name: MODEL_NAME, started_turn: 123, phase: 'execution', commander_officer_id: 'officer',
                tg_id: 'tg:bijela', tg_commander_officer_id: 'officer',
            }] } },
        },
    };
}

afterEach(() => {
    cleanup();
    setLocale('en');
    Reflect.deleteProperty(window, 'awwv');
    useGameStore.setState(useGameStore.getInitialState());
    vi.restoreAllMocks();
});

describe('displayOperationName', () => {
    it('strips a trailing " (Model)" tag', () => {
        expect(displayOperationName(MODEL_NAME)).toBe(SHOWN_NAME);
        expect(displayOperationName('Paklarevo Local Concentration (Model)')).toBe('Paklarevo Local Concentration');
    });

    it('ignores case and surrounding whitespace around the tag', () => {
        expect(displayOperationName('Bijela Raid 1994 (model)')).toBe(SHOWN_NAME);
        expect(displayOperationName('Bijela Raid 1994 (MODEL)')).toBe(SHOWN_NAME);
        expect(displayOperationName('Bijela Raid 1994   ( Model )  ')).toBe(SHOWN_NAME);
        expect(displayOperationName('Bijela Raid 1994(Model)')).toBe(SHOWN_NAME);
    });

    it('leaves names without the tag unchanged', () => {
        expect(displayOperationName('Operation Sana')).toBe('Operation Sana');
        expect(displayOperationName('probe_arbih_1st_corps_t12')).toBe('probe_arbih_1st_corps_t12');
        expect(displayOperationName('')).toBe('');
    });

    it('leaves "Model" in the middle of a name alone', () => {
        expect(displayOperationName('Model Farm Attack')).toBe('Model Farm Attack');
        expect(displayOperationName('Raid (Model) on Bijela')).toBe('Raid (Model) on Bijela');
        expect(displayOperationName('Bijela Raid Model')).toBe('Bijela Raid Model');
        expect(displayOperationName('Emergency Defense (arbih_1st_corps)')).toBe('Emergency Defense (arbih_1st_corps)');
    });

    it('keeps a name that is only the tag rather than showing an empty title', () => {
        expect(displayOperationName('(Model)')).toBe('(Model)');
    });
});

describe('operation name display across player surfaces', () => {
    it('shared formatter getPlayerSafeOperationName drops the tag in English and Bosnian', () => {
        expect(getPlayerSafeOperationName(MODEL_NAME, CORPS_ID)).toBe(SHOWN_NAME);
        expect(getPlayerSafeOperationName('Brcko Corridor Counterpressure (Model)')).toBe('Brčko Corridor Counterpressure');
        setLocale('bcs');
        expect(getPlayerSafeOperationName(MODEL_NAME, CORPS_ID)).toBe(SHOWN_NAME);
    });

    it('state adapter: live operation display_name and AAR display name, raw name kept as the key', () => {
        const loaded = parseGameState(rawState());
        const op = loaded.operations?.find((o) => o.corps_id === CORPS_ID);
        expect(op?.name).toBe(MODEL_NAME);
        expect(op?.display_name).toBe(SHOWN_NAME);
        const history = loaded.operationHistory?.[0];
        expect(history?.operation_name).toBe(MODEL_NAME);
        expect(history?.operation_display_name).toBe(SHOWN_NAME);
    });

    it.each(['en', 'bcs'] as const)('decision room stop-op card (%s) shows the display name; directive payload stays raw', (locale) => {
        setLocale(locale);
        const loaded = parseGameState(rawState());
        const view = buildPresidentialDecisionRoomView({ state: loaded });
        const card = view.cards.find((c) => c.id === `command:stop-op:${CORPS_ID}:${MODEL_NAME}`);
        expect(card).toBeDefined();
        expectShown(card?.title);
        expectShown(card?.explanation);
        expect(card?.directive?.payload).toEqual({ corpsId: CORPS_ID, opName: MODEL_NAME });
    });

    it('directive card caption shows the display name for a stop-op directive', () => {
        const loaded = parseGameState(rawState());
        const view = buildPresidentialDecisionRoomView({ state: loaded });
        const card = view.cards.find((c) => c.id === `command:stop-op:${CORPS_ID}:${MODEL_NAME}`);
        Object.defineProperty(window, 'awwv', { configurable: true, value: { stageOpHaltOrder: vi.fn(async () => ({ ok: true })) } });
        const gameState = {
            turn: 124,
            phase: 'war',
            formations: [{ id: CORPS_ID, faction: 'RBiH', name: '2nd Corps', kind: 'corps' }],
            commandAuthority: { current: 60, max: 100, spentThisTurn: 0, recoveryPerTurn: 2 },
            namedOfficerData: [],
        } as unknown as LoadedGameState;
        const { container } = render(React.createElement(DirectiveCard, { directive: card!.directive!, gameState }));
        expectShown(container.textContent);
    });

    it.each(['en', 'bcs'] as const)('decision room historical-operation card title (%s)', (locale) => {
        setLocale(locale);
        const view = buildPresidentialDecisionRoomView({
            state: loadedStub({ pendingProposalReviews: [historicalReview()] }),
        });
        const card = view.cards.find((c) => c.id === 'command:review-proposal:rev_bijela');
        expect(card).toBeDefined();
        expect(card?.title).toBe(SHOWN_NAME);
    });

    it.each(['en', 'bcs'] as const)('inbox historical-operation item title (%s)', (locale) => {
        setLocale(locale);
        const items = deriveInboxItems(loadedStub({ pendingProposalReviews: [historicalReview()] }), null);
        const item = items.find((i) => i.id === 'command:review-proposal:rev_bijela');
        expect(item?.title).toBe(SHOWN_NAME);
    });

    it('opportunity dossier and inbox opportunity item show the display name', () => {
        const proposals = deriveOperationOpportunityProposals(opportunityRaw('eligible_pending_review'), 'RBiH');
        expect(proposals?.[0]?.display_name).toBe(SHOWN_NAME);

        const items = deriveInboxItems(loadedStub({
            operationOpportunityProposals: proposals,
            pendingProposalReviews: [{
                id: 'rev_opp', turn: 124, faction: 'RBiH', domain: 'ops',
                description: `${MODEL_NAME} — staff recommends authorization.`,
                proposed_action: 'OPPORTUNITY:proposal_bijela',
                proposed_value: 'approve',
            }],
        }), null);
        const item = items.find((i) => i.type === 'operation_opportunity');
        expect(item?.title).toBe(SHOWN_NAME);
    });

    it.each(['en', 'bcs'] as const)('decision room launched-opportunity receipt (%s) shows the display name', (locale) => {
        setLocale(locale);
        const raw = opportunityRaw('approved');
        const proposals = deriveOperationOpportunityProposals(raw, 'RBiH');
        expect(proposals?.[0]?.launch?.op_name).toBe(MODEL_NAME);
        const view = buildPresidentialDecisionRoomView({
            state: loadedStub({ operationOpportunityProposals: proposals }),
        });
        const receipt = view.cards.find((c) => c.explanation.includes(SHOWN_NAME));
        expect(receipt).toBeDefined();
        expectShown(receipt?.explanation);
    });

    it('opportunity ledger record shows the display name', () => {
        const records = deriveOperationOpportunityRecords(opportunityRaw('approved'), 'RBiH');
        expect(records?.[0]?.display_name).toBe(SHOWN_NAME);
        expect(records?.[0]?.executed_op_name).toBe(MODEL_NAME);
    });

    it('back-the-officer view shows the display name', () => {
        const views = buildBackTheOfficerViews(opportunityRaw('approved'), [
            { id: 'officer', name: 'Commander Example', rank: 'corps_commander', status: 'active' },
        ]);
        expect(views[0]?.op_name).toBe(SHOWN_NAME);
        expect(views[0]?.framing ?? '').not.toMatch(/\(model\)/i);
    });

    it.each(['en', 'bcs'] as const)('generals digest active-op line (%s)', (locale) => {
        setLocale(locale);
        const ops = deriveActiveOps({ [CORPS_ID]: { active_operations: [{ name: MODEL_NAME, phase: 'execution' }] } }, 'RBiH');
        expect(ops[0]?.opName).toBe(SHOWN_NAME);
    });

    it('forced-operation receipt (turn aftermath) shows the display name', () => {
        const state = {
            meta: { player_faction: 'RBiH' },
            operation_history: [aar({ force_launched: true, ca_cost_at_launch: 15, commander_assessment_at_launch: 'abort' })],
        } as unknown as GameState;
        expect(buildForcedOpReceipts(state)[0]?.opName).toBe(SHOWN_NAME);
    });

    it.each(['en', 'bcs'] as const)('chronicle operation entry (%s) shows the display name', (locale) => {
        setLocale(locale);
        const state = {
            player_faction: 'RBiH',
            turn: 124,
            turnSummaries: [],
            operationHistory: [aar()],
        };
        const entries = generateChronicleEntries(state as any);
        const entry = entries.find((e) => e.metadata?.operationAarId === `${CORPS_ID}:${MODEL_NAME}:t120`);
        expect(entry).toBeDefined();
        expectShown(entry?.title);
        expect(entry?.metadata?.operationName).toBe(SHOWN_NAME);
    });

    it('operation history panel (AAR) renders the display name', () => {
        const loaded = parseGameState(rawState());
        useGameStore.setState({ loadedGameState: loaded });
        const { container } = render(React.createElement(OperationHistoryPanel, { isOpen: true, onClose: vi.fn(), embedded: true }));
        expectShown(container.textContent);
    });

    it('autonomy panel shows the review description with the display name', async () => {
        Object.defineProperty(window, 'awwv', {
            configurable: true,
            value: {
                getAutonomyState: vi.fn(async () => ({ autonomy_level: 1, pending_proposal_reviews: [historicalReview()] })),
                setAutonomyLevel: vi.fn(async () => ({ ok: true })),
            },
        });
        const { container } = render(React.createElement(AutonomyPanel, { onClose: vi.fn(), playerFaction: 'RBiH' }));
        await waitFor(() => expect(container.textContent).toContain('staff requests authorization'));
        expectShown(container.textContent);
    });
});
