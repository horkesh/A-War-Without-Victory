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
// The one runtime import: a dependency-free leaf with the canonical war-weariness band cuts
// (read-only; the guard test checks the leaf itself imports nothing).
import { warWearinessBandForExhaustion } from '../../../state/war_weariness_bands.js';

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
  | 'allControlEvents'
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

// ─── Ground and the closing record ────────────────────────────────────────────
//
// Everything historical is read from `turnSummaries`, which keeps every week of the war (the same
// source as the Records territory chart). The control-event and displacement logs in the loaded
// state hold only recent entries, so they cannot answer "how much did we hold in April 1993".

/**
 * The faction's share of the country (area-weighted, 0..1) at the end of week `turn`: the latest
 * turn summary at or before it that carries a territory snapshot. For a turn before the first
 * summary, the first snapshot. Null when no summary carries one.
 */
export function territoryShareAtEndOfWeek(state: ChapterStateView, faction: string, turn: number): number | null {
  let best: { turn: number; share: number } | null = null;
  let earliest: { turn: number; share: number } | null = null;
  for (const summary of state.turnSummaries ?? []) {
    const share = summary?.territory_snapshot?.[faction as keyof NonNullable<typeof summary.territory_snapshot>];
    if (typeof summary?.turn !== 'number' || typeof share !== 'number' || !Number.isFinite(share)) continue;
    if (!earliest || summary.turn < earliest.turn) earliest = { turn: summary.turn, share };
    if (summary.turn <= turn && (!best || summary.turn > best.turn)) best = { turn: summary.turn, share };
  }
  return (best ?? earliest)?.share ?? null;
}

/** Share at the start of week `turn` (= the end of the week before). */
function territoryShareAtStartOfWeek(state: ChapterStateView, faction: string, turn: number): number | null {
  return territoryShareAtEndOfWeek(state, faction, turn - 1);
}

/** A 0..1 share as a whole percent, the way the Records chart shows it. */
export function sharePercent(share: number): number {
  return Math.round(share * 100);
}

export interface ChapterCloseRecord {
  chapter: CampaignChapterDef;
  startTurn: number;
  /** Last week of the closed chapter. */
  endTurn: number;
  /** Own share of the country, whole percent, at the chapter's start and end; null when unrecorded. */
  territoryPctAtStart: number | null;
  territoryPctAtEnd: number | null;
  formationsRaised: number;
  formationsLost: number;
  /** All sides, from the weekly reports. */
  civiliansDisplaced: number;
  /** Null when any week of the chapter predates the field (older saves): unreported, not zero. */
  civiliansKilled: number | null;
}

/**
 * The record of a closed chapter: the player's share of the country at start and end, own
 * formations raised and lost, and civilians displaced and killed on all sides, all summed from the
 * weekly reports. A record, never a grade: no verdict, no score, no comparison with the enemy.
 * Null when the save carries no weekly reports for the chapter (nothing to record honestly).
 */
export function buildChapterCloseRecord(chapter: CampaignChapterDef, state: ChapterStateView): ChapterCloseRecord | null {
  const faction = state.player_faction;
  const next = nextChapter(chapter);
  if (!faction || !next || state.turn < next.startTurn) return null;
  const startTurn = chapter.startTurn;
  const endTurn = next.startTurn - 1;
  const inWindow = (turn: number) => turn >= startTurn && turn <= endTurn;
  let weeks = 0;
  let formationsRaised = 0;
  let formationsLost = 0;
  let civiliansDisplaced = 0;
  let civiliansKilled = 0;
  let killedReported = true;
  for (const summary of state.turnSummaries ?? []) {
    if (typeof summary?.turn !== 'number' || !inWindow(summary.turn)) continue;
    weeks += 1;
    for (const s of summary.formation_spawns ?? []) if (s.faction === faction) formationsRaised += 1;
    for (const d of summary.formation_destructions ?? []) if (d.faction === faction) formationsLost += 1;
    if (Number.isFinite(summary.displacement_total)) civiliansDisplaced += summary.displacement_total;
    if (typeof summary.displacement_killed === 'number' && Number.isFinite(summary.displacement_killed)) civiliansKilled += summary.displacement_killed;
    else killedReported = false;
  }
  if (weeks === 0) return null;
  const atStart = territoryShareAtStartOfWeek(state, faction, startTurn);
  const atEnd = territoryShareAtEndOfWeek(state, faction, endTurn);
  return {
    chapter,
    startTurn,
    endTurn,
    territoryPctAtStart: atStart == null ? null : sharePercent(atStart),
    territoryPctAtEnd: atEnd == null ? null : sharePercent(atEnd),
    formationsRaised,
    formationsLost,
    civiliansDisplaced,
    civiliansKilled: killedReported ? civiliansKilled : null,
  };
}

// ─── The Chief of Staff's Assessment of the Situation ────────────────────────

export interface ChapterAssessmentLine {
  key: MessageKey;
  params?: Record<string, string | number>;
}

type Tier = 'low' | 'mid' | 'high';

/** Weeks into the war during which Chapter I's assessment opens with "the war is days old". */
const OPENING_LINE_WEEKS = 4;

/** Raw `war_exhaustion` (0..10000) to a word, on the game's own war-weariness bands:
 *  steady → low, strained → mid, cracking or collapsing → high. */
function exhaustionTier(value: number | undefined): Tier | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const band = warWearinessBandForExhaustion(value);
  if (band === null) return 'low';
  if (band === 'strained') return 'mid';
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
    // "The war is days old" only while it is; a card reopened later in the year skips the line.
    if (state.turn < OPENING_LINE_WEEKS) lines.push({ key: 'chapters.assessment.opening' });
  } else {
    // Ground held NOW (present tense, like the other lines) against the previous chapter's start.
    // On the chapter turn "now" is the chapter's opening position; a card reopened later reads
    // the latest reported week, so the assessment never mixes dates.
    const prev = previousChapter(chapter);
    const nowShare = territoryShareAtStartOfWeek(state, faction, state.turn);
    const beforeShare = prev ? territoryShareAtStartOfWeek(state, faction, prev.startTurn) : null;
    if (nowShare != null && beforeShare != null) {
      const held = sharePercent(nowShare);
      const diff = held - sharePercent(beforeShare);
      if (diff > 0) lines.push({ key: 'chapters.assessment.ground.gained', params: { held, before: sharePercent(beforeShare) } });
      else if (diff < 0) lines.push({ key: 'chapters.assessment.ground.lost', params: { held, before: sharePercent(beforeShare) } });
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
    if (recent) lines.push({ key: 'chapters.assessment.fronts.two' });
    else if (fighting.length > 0) lines.push({ key: `chapters.assessment.fronts.quiet.${faction}` as MessageKey });
    else lines.push({ key: 'chapters.assessment.fronts.one' });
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
