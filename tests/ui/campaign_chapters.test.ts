// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import {
  CAMPAIGN_CHAPTERS,
  buildChapterCardView,
  buildChapterCloseRecord,
  chapterById,
  chapterCrossedByAdvance,
  chapterForTurn,
  chapterSubtitleKey,
  settlementsHeldAtTurn,
} from '../../src/ui/map/data/campaignChapters';
import { ChapterCardBody } from '../../src/ui/map/components/ChapterCardModal';
import { setLocale, t } from '../../src/ui/map/i18n';
import { enMessages } from '../../src/ui/map/i18n/messages.en';

afterEach(() => {
  cleanup();
  setLocale('en');
});

function baseState(overrides: Record<string, unknown> = {}): any {
  return {
    turn: 54,
    player_faction: 'RBiH',
    initialControlBySettlement: { a: 'RBiH', b: 'RBiH', c: 'RS', d: 'HRHB' },
    controlBySettlement: { a: 'RBiH', b: 'RS', c: 'RS', d: 'HRHB' },
    allControlEvents: [{ turn: 20, settlementId: 'b', from: 'RBiH', to: 'RS', mechanism: 'battle' }],
    displacementEventLog: [
      { turn: 10, displaced: 1200, killed: 30, fled_abroad: 0, settled: 0 },
      { turn: 60, displaced: 500, killed: 5, fled_abroad: 0, settled: 0 },
    ],
    turnSummaries: [
      { turn: 30, battles: [], formation_destructions: [{ formation_id: 'f9', formation_name: 'X', faction: 'RBiH' }, { formation_id: 'r1', formation_name: 'Y', faction: 'RS' }] },
    ],
    formations: [
      { id: 'f1', faction: 'RBiH', kind: 'brigade', status: 'active', createdTurn: 0 },
      { id: 'f2', faction: 'RBiH', kind: 'brigade', status: 'active', createdTurn: 12 },
      { id: 'r2', faction: 'RS', kind: 'brigade', status: 'active', createdTurn: 12 },
    ],
    supplySummaryByFaction: { RBiH: { adequate_count: 10, strained_count: 1, critical_count: 0, corridor_open_count: 0, corridor_brittle_count: 0, corridor_cut_count: 0 } },
    warPhaseExhaustion: { RBiH: 50 },
    firedEvents: [],
    ...overrides,
  };
}

describe('campaign chapter frame', () => {
  it('starts at weeks 0 / 54 / 102 / 154 with the owner\'s titles', () => {
    expect(CAMPAIGN_CHAPTERS.map((c) => c.startTurn)).toEqual([0, 54, 102, 154]);
    expect(CAMPAIGN_CHAPTERS.map((c) => t(c.titleKey))).toEqual([
      'The Lines Are Drawn', 'Who Is the Enemy?', 'War of Attrition', 'Who Breaks First?',
    ]);
    setLocale('bcs');
    expect(CAMPAIGN_CHAPTERS.map((c) => t(c.titleKey))).toEqual([
      'Linije su povučene', 'Ko je neprijatelj?', 'Rat iscrpljivanja', 'Ko će prvi popustiti?',
    ]);
    expect(t('chapters.II.subtitle.warWithinWar')).toBe('Rat unutar rata');
  });

  it('maps every week to its chapter', () => {
    expect(chapterForTurn(0).id).toBe('I');
    expect(chapterForTurn(53).id).toBe('I');
    expect(chapterForTurn(54).id).toBe('II');
    expect(chapterForTurn(101).id).toBe('II');
    expect(chapterForTurn(102).id).toBe('III');
    expect(chapterForTurn(154).id).toBe('IV');
    expect(chapterForTurn(400).id).toBe('IV');
    expect(chapterForTurn(undefined).id).toBe('I');
  });

  it('arms a card only when an Advance crosses a chapter start', () => {
    expect(chapterCrossedByAdvance(53, 54)?.id).toBe('II');
    expect(chapterCrossedByAdvance(101, 102)?.id).toBe('III');
    expect(chapterCrossedByAdvance(153, 154)?.id).toBe('IV');
    expect(chapterCrossedByAdvance(54, 55)).toBeNull();
    expect(chapterCrossedByAdvance(0, 1)).toBeNull();
    expect(chapterCrossedByAdvance(54, 54)).toBeNull();
    expect(chapterCrossedByAdvance(null, 54)).toBeNull();
  });

  it('picks Chapter II\'s subtitle from the map: the ARBiH-HVO war or the alliance', () => {
    const II = chapterById('II');
    expect(chapterSubtitleKey(II, baseState())).toBe('chapters.II.subtitle.allianceHolds');
    const war = baseState({ allControlEvents: [{ turn: 50, settlementId: 'd', from: 'HRHB', to: 'RBiH', mechanism: 'battle' }] });
    expect(chapterSubtitleKey(II, war)).toBe('chapters.II.subtitle.warWithinWar');
    const onset = baseState({ firedEvents: [{ id: 'croat_bosniak_war_begins_1993', turn: 53 }] });
    expect(chapterSubtitleKey(II, onset)).toBe('chapters.II.subtitle.warWithinWar');
    expect(chapterSubtitleKey(chapterById('I'), war)).toBeNull();
    expect(chapterSubtitleKey(chapterById('IV'), war)).toBeNull();
  });

  it('picks Chapter III\'s subtitle: two fronts, former allies, or the alliance held', () => {
    const III = chapterById('III');
    const battle = (turn: number) => ({ turn, battles: [{ attacker_faction: 'HRHB', defender_faction: 'RBiH' }], formation_destructions: [] });
    expect(chapterSubtitleKey(III, baseState({ turn: 102 }))).toBe('chapters.III.subtitle.allianceHeld');
    expect(chapterSubtitleKey(III, baseState({ turn: 102, turnSummaries: [battle(99)] }))).toBe('chapters.III.subtitle.twoFronts');
    expect(chapterSubtitleKey(III, baseState({ turn: 102, turnSummaries: [battle(70)] }))).toBe('chapters.III.subtitle.formerAllies');
  });

  it('replays control to count the ground held at a chapter start', () => {
    const state = baseState();
    expect(settlementsHeldAtTurn(state, 'RBiH', 0)).toBe(2);
    expect(settlementsHeldAtTurn(state, 'RBiH', 54)).toBe(1);
  });

  it('closes a chapter with a record of the player\'s own side, not a grade', () => {
    const record = buildChapterCloseRecord(chapterById('I'), baseState())!;
    expect(record).toMatchObject({
      startTurn: 0, endTurn: 53,
      settlementsAtStart: 2, settlementsAtEnd: 1,
      formationsRaised: 1, formationsLost: 1,
      civiliansDisplaced: 1200, civiliansKilled: 30,
    });
    expect(buildChapterCloseRecord(chapterById('II'), baseState())).toBeNull();
  });

  it('builds an assessment from own-side state and the faction\'s question', () => {
    const view = buildChapterCardView(chapterById('II'), baseState())!;
    const keys = view.assessment.map((l) => l.key);
    expect(keys).toContain('chapters.assessment.ground.lost');
    expect(keys).toContain('chapters.assessment.forces');
    expect(keys).toContain('chapters.assessment.supply.adequate');
    expect(keys).toContain('chapters.assessment.exhaustion.mid');
    expect(keys[keys.length - 1]).toBe('chapters.II.question.RBiH');
    expect(view.closeRecord?.chapter.id).toBe('I');
    expect(view.endTurn).toBe(101);
    expect(buildChapterCardView(chapterById('IV'), baseState({ turn: 154 }))!.endTurn).toBeNull();
  });

  it('every assessment and question line has an English string', () => {
    for (const faction of ['RBiH', 'RS', 'HRHB']) {
      for (const chapter of CAMPAIGN_CHAPTERS) {
        expect(enMessages).toHaveProperty(`chapters.${chapter.id}.question.${faction}`);
        expect(enMessages).toHaveProperty(chapter.cardLineKey);
      }
    }
  });

  it('keeps result words and the Srebrenica/Žepa link out of the chapter copy', () => {
    const copy = Object.entries(enMessages).filter(([k]) => k.startsWith('chapters.')).map(([, v]) => v).join('\n');
    expect(copy).not.toMatch(/Srebrenica|Žepa|Zepa|collapse|victory|defeat|genocide|sector/i);
  });

  it('renders the card: title, subtitle, dates, card line, assessment and the record', () => {
    const view = buildChapterCardView(chapterById('II'), baseState({ allControlEvents: [
      { turn: 20, settlementId: 'b', from: 'RBiH', to: 'RS', mechanism: 'battle' },
      { turn: 50, settlementId: 'd', from: 'HRHB', to: 'RBiH', mechanism: 'battle' },
    ] }))!;
    render(createElement(ChapterCardBody, { view }));
    expect(screen.getByTestId('chapter-card-eyebrow').textContent).toBe('Chapter II');
    expect(screen.getByTestId('chapter-card-title').textContent).toBe('Who Is the Enemy?');
    expect(screen.getByTestId('chapter-card-subtitle').textContent).toBe('War Within the War');
    expect(screen.getByTestId('chapter-card-dates').textContent).toBe('19 Apr 1993 to 14 Mar 1994');
    expect(screen.getByTestId('chapter-card-assessment').textContent).toContain('Assessment of the Situation');
    expect(screen.getByTestId('chapter-card-record').textContent).toContain('Record of Chapter I: The Lines Are Drawn');
    expect(screen.getByTestId('chapter-card-record').textContent).toContain('A record, not a verdict.');
  });
});
