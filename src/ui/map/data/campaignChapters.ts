/**
 * Campaign chapters: the owner's four-part frame of the war (2026-11-16; Fable consult 5).
 *
 * WHAT THIS IS, AND WHAT IT MUST NEVER BECOME.
 * A presentation and decision frame only. The date picks the chapter; the state of this
 * campaign picks the subtitle, the Chief of Staff's assessment and the closing record. Nothing
 * here is read by the simulation, and nothing here writes GameState: no chapter id, no chapter
 * setting, no per-chapter tuning. `tests/ui/campaign_chapters_frame_guard.test.ts` fails if a
 * simulation, state, scenario or desktop-main module imports this file, or if this file imports
 * the simulation. Chapters must never become the place where dated settings are added.
 *
 * Starts: weeks 0 / 54 / 102 (the Washington week) / 154, the same for every side, off the weeks
 * where the dated curves step (52, 104, 105).
 *
 * Copy rules (TITLES_FINAL.md): titles are questions, never results; a chapter closes with a
 * record, not a grade; Chapter IV is never linked to Srebrenica or Žepa; the card names what an
 * army can still do, never the enemy's dead; only what the map shows is stated in present tense.
 *
 * Canonical owner: src/ui/map/data/campaignChapters.ts
 */

import type { LoadedGameState } from './types';
import type { MessageKey } from '../i18n';

export type CampaignChapterId = 'I' | 'II' | 'III' | 'IV';
export type WarroomChapterSceneYear = 1992 | 1993 | 1994 | 1995;

export interface CampaignChapterDef {
  id: CampaignChapterId;
  /** First week of the chapter (turn index; week 0 = 6 April 1992). */
  startTurn: number;
  titleKey: MessageKey;
  cardLineKey: MessageKey;
  /** The war-room scene the chapter is played in (owner, 2026-11-18). */
  sceneYear: WarroomChapterSceneYear;
}

export const CAMPAIGN_CHAPTERS: readonly CampaignChapterDef[] = Object.freeze([
  { id: 'I', startTurn: 0, titleKey: 'chapters.I.title', cardLineKey: 'chapters.I.card', sceneYear: 1992 },
  { id: 'II', startTurn: 54, titleKey: 'chapters.II.title', cardLineKey: 'chapters.II.card', sceneYear: 1993 },
  { id: 'III', startTurn: 102, titleKey: 'chapters.III.title', cardLineKey: 'chapters.III.card', sceneYear: 1994 },
  { id: 'IV', startTurn: 154, titleKey: 'chapters.IV.title', cardLineKey: 'chapters.IV.card', sceneYear: 1995 },
] as const);

/** The chapter a week belongs to. Negative or non-finite turns read as Chapter I. */
export function chapterForTurn(turn: number | null | undefined): CampaignChapterDef {
  const tn = typeof turn === 'number' && Number.isFinite(turn) ? turn : 0;
  let found = CAMPAIGN_CHAPTERS[0]!;
  for (const chapter of CAMPAIGN_CHAPTERS) {
    if (tn >= chapter.startTurn) found = chapter;
  }
  return found;
}

export function chapterById(id: CampaignChapterId): CampaignChapterDef {
  return CAMPAIGN_CHAPTERS.find((c) => c.id === id)!;
}

/** The chapter before this one, or null for Chapter I. */
export function previousChapter(chapter: CampaignChapterDef): CampaignChapterDef | null {
  const index = CAMPAIGN_CHAPTERS.findIndex((c) => c.id === chapter.id);
  return index > 0 ? CAMPAIGN_CHAPTERS[index - 1]! : null;
}

/** The chapter after this one, or null for Chapter IV (which runs to the end of the war). */
export function nextChapter(chapter: CampaignChapterDef): CampaignChapterDef | null {
  const index = CAMPAIGN_CHAPTERS.findIndex((c) => c.id === chapter.id);
  return index >= 0 && index < CAMPAIGN_CHAPTERS.length - 1 ? CAMPAIGN_CHAPTERS[index + 1]! : null;
}

/**
 * The chapter whose start an Advance from `previousTurn` to `nextTurn` crossed, if any. Used to
 * arm the chapter card after the week's dispatch; a load never arms it. Chapter I is armed by the
 * war-start splash instead, so it is never returned here.
 */
export function chapterCrossedByAdvance(previousTurn: number | null | undefined, nextTurn: number | null | undefined): CampaignChapterDef | null {
  if (typeof previousTurn !== 'number' || typeof nextTurn !== 'number') return null;
  if (!(nextTurn > previousTurn)) return null;
  let crossed: CampaignChapterDef | null = null;
  for (const chapter of CAMPAIGN_CHAPTERS) {
    if (chapter.startTurn > 0 && previousTurn < chapter.startTurn && chapter.startTurn <= nextTurn) crossed = chapter;
  }
  return crossed;
}

/** The war-room scene for a week: keyed on the chapter, not the calendar year. */
export function chapterSceneYearForTurn(turn: number | null | undefined): WarroomChapterSceneYear {
  return chapterForTurn(turn).sceneYear;
}

// ─── State-chosen subtitle ─────────────────────────────────────────────────────

const RBIH = 'RBiH';
const HRHB = 'HRHB';
const CROAT_BOSNIAK_ONSET_EVENT_ID = 'croat_bosniak_war_begins_1993';
/** "Still going on" for the Chapter III subtitle: fighting between the two in the last eight weeks. */
const RECENT_FIGHTING_WEEKS = 8;

type ChapterStateView = Pick<LoadedGameState, 'turn'> & Partial<Pick<LoadedGameState,
  | 'player_faction'
  | 'controlBySettlement'
  | 'initialControlBySettlement'
  | 'allControlEvents'
  | 'displacementEventLog'
  | 'turnSummaries'
  | 'firedEvents'
  | 'formations'
  | 'supplySummaryByFaction'
  | 'warPhaseExhaustion'
>>;

function isRbihHrhbPair(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a === RBIH && b === HRHB) || (a === HRHB && b === RBIH);
}

/**
 * Turns on which the ARBiH-HVO war showed on the map, up to `uptoTurn`: a battle between the two,
 * a settlement passing between them, or the onset card firing. Public evidence only; the alliance
 * record itself is not part of the player-visible state.
 */
export function rbihHrhbFightingTurns(state: ChapterStateView, uptoTurn: number): number[] {
  const turns = new Set<number>();
  for (const summary of state.turnSummaries ?? []) {
    if (typeof summary?.turn !== 'number' || summary.turn > uptoTurn) continue;
    if ((summary.battles ?? []).some((b) => isRbihHrhbPair(b.attacker_faction, b.defender_faction))) turns.add(summary.turn);
  }
  for (const event of state.allControlEvents ?? []) {
    if (event.turn <= uptoTurn && isRbihHrhbPair(event.from, event.to)) turns.add(event.turn);
  }
  for (const fired of state.firedEvents ?? []) {
    if (fired.id === CROAT_BOSNIAK_ONSET_EVENT_ID && fired.turn <= uptoTurn) turns.add(fired.turn);
  }
  return [...turns].sort((a, b) => a - b);
}

/** Subtitle for the chapter as this campaign has it, or null when the chapter has none. */
export function chapterSubtitleKey(chapter: CampaignChapterDef, state: ChapterStateView): MessageKey | null {
  const fighting = rbihHrhbFightingTurns(state, state.turn);
  if (chapter.id === 'II') {
    return fighting.length > 0 ? 'chapters.II.subtitle.warWithinWar' : 'chapters.II.subtitle.allianceHolds';
  }
  if (chapter.id === 'III') {
    if (fighting.length === 0) return 'chapters.III.subtitle.allianceHeld';
    const last = fighting[fighting.length - 1]!;
    return state.turn - last <= RECENT_FIGHTING_WEEKS ? 'chapters.III.subtitle.twoFronts' : 'chapters.III.subtitle.formerAllies';
  }
  return null;
}

// ─── Settlement counts and the closing record ─────────────────────────────────

/** Settlements the faction held at the start of `turn` (initial control replayed through the control log). */
export function settlementsHeldAtTurn(state: ChapterStateView, faction: string, turn: number): number | null {
  const initial = state.initialControlBySettlement;
  if (!initial) return null;
  const control = new Map<string, string | null>(Object.entries(initial));
  const events = [...(state.allControlEvents ?? [])]
    .filter((e) => e.turn < turn)
    .sort((a, b) => a.turn - b.turn || (a.settlementId < b.settlementId ? -1 : a.settlementId > b.settlementId ? 1 : 0));
  for (const e of events) control.set(e.settlementId, e.to);
  let count = 0;
  for (const holder of control.values()) if (holder === faction) count += 1;
  return count;
}

function settlementsHeldNow(state: ChapterStateView, faction: string): number | null {
  const control = state.controlBySettlement;
  if (!control) return null;
  let count = 0;
  for (const holder of Object.values(control)) if (holder === faction) count += 1;
  return count;
}

export interface ChapterCloseRecord {
  chapter: CampaignChapterDef;
  startTurn: number;
  /** Last week of the closed chapter. */
  endTurn: number;
  settlementsAtStart: number | null;
  settlementsAtEnd: number | null;
  formationsRaised: number;
  formationsLost: number;
  civiliansDisplaced: number;
  civiliansKilled: number;
}

/**
 * The record of a closed chapter for the player's side: ground at start and end, formations raised
 * and lost, civilians displaced and killed in the displacement log the player can see. A record,
 * never a grade: no verdict, no score, no comparison with the enemy.
 */
export function buildChapterCloseRecord(chapter: CampaignChapterDef, state: ChapterStateView): ChapterCloseRecord | null {
  const faction = state.player_faction;
  const next = nextChapter(chapter);
  if (!faction || !next || state.turn < next.startTurn) return null;
  const startTurn = chapter.startTurn;
  const endTurn = next.startTurn - 1;
  const inWindow = (turn: number) => turn >= startTurn && turn <= endTurn;
  let formationsRaised = 0;
  for (const f of state.formations ?? []) {
    if (f.faction === faction && typeof f.createdTurn === 'number' && f.createdTurn > 0 && inWindow(f.createdTurn)) formationsRaised += 1;
  }
  let formationsLost = 0;
  for (const summary of state.turnSummaries ?? []) {
    if (typeof summary?.turn !== 'number' || !inWindow(summary.turn)) continue;
    for (const d of summary.formation_destructions ?? []) if (d.faction === faction) formationsLost += 1;
  }
  let civiliansDisplaced = 0;
  let civiliansKilled = 0;
  for (const entry of state.displacementEventLog ?? []) {
    if (!inWindow(entry.turn)) continue;
    civiliansDisplaced += Number.isFinite(entry.displaced) ? entry.displaced : 0;
    civiliansKilled += Number.isFinite(entry.killed) ? entry.killed : 0;
  }
  return {
    chapter,
    startTurn,
    endTurn,
    settlementsAtStart: settlementsHeldAtTurn(state, faction, startTurn),
    settlementsAtEnd: settlementsHeldAtTurn(state, faction, next.startTurn),
    formationsRaised,
    formationsLost,
    civiliansDisplaced,
    civiliansKilled,
  };
}

// ─── The Chief of Staff's Assessment of the Situation ────────────────────────

export interface ChapterAssessmentLine {
  key: MessageKey;
  params?: Record<string, string | number>;
}

type Tier = 'low' | 'mid' | 'high';

function exhaustionTier(value: number | undefined): Tier | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < 35) return 'low';
  if (value < 65) return 'mid';
  return 'high';
}

/**
 * The assessment, as a list of message lines. Built only from what the player's own staff can see:
 * own ground, own formations, own supply, own exhaustion as a word, and which fronts are active.
 * Enemy strength never appears as a number.
 */
export function buildChapterAssessment(chapter: CampaignChapterDef, state: ChapterStateView): ChapterAssessmentLine[] {
  const faction = state.player_faction;
  if (!faction) return [];
  const lines: ChapterAssessmentLine[] = [];

  if (chapter.id === 'I') {
    lines.push({ key: 'chapters.assessment.opening' });
  } else {
    const held = settlementsHeldNow(state, faction);
    const prev = previousChapter(chapter);
    const before = prev ? settlementsHeldAtTurn(state, faction, prev.startTurn) : null;
    if (held != null && before != null) {
      const diff = held - before;
      if (diff > 0) lines.push({ key: 'chapters.assessment.ground.gained', params: { held, diff } });
      else if (diff < 0) lines.push({ key: 'chapters.assessment.ground.lost', params: { held, diff: -diff } });
      else lines.push({ key: 'chapters.assessment.ground.same', params: { held } });
    }
  }

  const brigades = (state.formations ?? []).filter((f) => f.faction === faction && f.kind === 'brigade' && f.status === 'active').length;
  if (brigades > 0) lines.push({ key: 'chapters.assessment.forces', params: { brigades } });

  const supply = state.supplySummaryByFaction?.[faction];
  if (supply) {
    const { adequate_count: a, strained_count: s, critical_count: c } = supply;
    const total = a + s + c;
    if (total > 0) {
      if (c * 4 >= total) lines.push({ key: 'chapters.assessment.supply.critical' });
      else if ((s + c) * 3 >= total) lines.push({ key: 'chapters.assessment.supply.strained' });
      else lines.push({ key: 'chapters.assessment.supply.adequate' });
    }
  }

  const tier = exhaustionTier(state.warPhaseExhaustion?.[faction]);
  if (tier) lines.push({ key: `chapters.assessment.exhaustion.${tier}` as MessageKey });

  if (chapter.id !== 'I' && (faction === RBIH || faction === HRHB)) {
    const fighting = rbihHrhbFightingTurns(state, state.turn);
    const recent = fighting.length > 0 && state.turn - fighting[fighting.length - 1]! <= RECENT_FIGHTING_WEEKS;
    lines.push({ key: recent ? 'chapters.assessment.fronts.two' : 'chapters.assessment.fronts.one' });
  }

  lines.push({ key: `chapters.${chapter.id}.question.${faction}` as MessageKey });
  return lines;
}

// ─── Card view ────────────────────────────────────────────────────────────────

export interface ChapterCardView {
  chapter: CampaignChapterDef;
  /** Last week of the chapter, or null for Chapter IV (which runs to the end of the war). */
  endTurn: number | null;
  subtitleKey: MessageKey | null;
  assessment: ChapterAssessmentLine[];
  /** The record of the chapter just closed; null for Chapter I. */
  closeRecord: ChapterCloseRecord | null;
}

export function buildChapterCardView(chapter: CampaignChapterDef, state: ChapterStateView | null | undefined): ChapterCardView | null {
  if (!state) return null;
  const next = nextChapter(chapter);
  const prev = previousChapter(chapter);
  return {
    chapter,
    endTurn: next ? next.startTurn - 1 : null,
    subtitleKey: chapterSubtitleKey(chapter, state),
    assessment: buildChapterAssessment(chapter, state),
    closeRecord: prev ? buildChapterCloseRecord(prev, state) : null,
  };
}
