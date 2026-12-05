/**
 * ChapterCardModal — the card shown when the war enters a new chapter.
 *
 * Owner design 2026-11-16, ruled by Fable consult 5 (`AWWV-coordination/fable_consults/5_chapters.md`):
 * at a chapter turn the player sees the dates, the title, a subtitle chosen from this campaign's
 * state, the card line, the Chief of Staff's Assessment of the Situation, and the record of the
 * chapter just closed. A record, never a grade. No decision is hosted here: decisions stay in the
 * Presidential Decision Room (the single host), and the Chapter III offensive choice does not ship
 * as a decision (see the PR that introduced this card).
 *
 * Folded into the end-of-turn flow: it opens after the week's dispatch is closed, is skippable
 * (Continue, Esc) and is reopened from the Chronicle. Pure presentation: reads the loaded,
 * player-visible state; writes only the UI store's `chapterCardStartTurn`.
 *
 * Canonical owner: src/ui/map/components/ChapterCardModal.tsx
 */
import { useMemo } from 'react';
import { Modal } from '../../shared/Modal';
import { Z } from '../../shared/zIndex';
import { t } from '../i18n';
import { formatCount, turnToDateString } from '../utils/formatters';
import {
  buildChapterCardView,
  chapterForTurn,
  type CampaignChapterId,
  type ChapterCardView,
  type ChapterCloseRecord,
} from '../data/campaignChapters';
import type { LoadedGameState } from '../data/types';
import chapter1Plate from '../assets/chapters/chapter_1_plate.webp';
import chapter1Plate2x from '../assets/chapters/chapter_1_plate@2x.webp';
import chapter2Plate from '../assets/chapters/chapter_2_plate.webp';
import chapter2Plate2x from '../assets/chapters/chapter_2_plate@2x.webp';
import chapter3Plate from '../assets/chapters/chapter_3_plate.webp';
import chapter3Plate2x from '../assets/chapters/chapter_3_plate@2x.webp';
import chapter4Plate from '../assets/chapters/chapter_4_plate.webp';
import chapter4Plate2x from '../assets/chapters/chapter_4_plate@2x.webp';
import {
  SURFACE_LABEL,
  SURFACE_LABEL_MUTED,
  SURFACE_MODAL_BACKDROP,
  SURFACE_MODAL_PANEL_COMPACT,
  SURFACE_PRIMARY_BUTTON_COMPACT,
} from './surface/Surface';

interface ChapterCardModalProps {
  isOpen: boolean;
  /** Start week of the chapter to show. */
  startTurn: number | null;
  state: LoadedGameState | null;
  onClose: () => void;
}

function RecordRow({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="flex items-baseline justify-between gap-6 border-b border-[#2a2f3a] py-2 last:border-b-0" data-testid={testId}>
      <dt className="text-[15px] text-[#b9ad94]">{label}</dt>
      <dd className="text-right font-mono text-[15px] font-semibold text-[#e8dcbc]">{value}</dd>
    </div>
  );
}

function ChapterRecord({ record }: { record: ChapterCloseRecord }) {
  const title = t(record.chapter.titleKey);
  return (
    <section className="rounded-md border border-[#2a2f3a] bg-[#151922] px-5 py-4" data-testid="chapter-card-record">
      <div className={SURFACE_LABEL_MUTED}>
        {t('chapters.record.heading', { numeral: record.chapter.id, title })}
      </div>
      <div className="mt-1 text-[13px] text-[#8f8672]">
        {t('chapters.record.weeks', { start: turnToDateString(record.startTurn), end: turnToDateString(record.endTurn) })}
      </div>
      <dl className="mt-3">
        {record.territoryPctAtStart != null && record.territoryPctAtEnd != null && (
          <RecordRow
            testId="chapter-record-territory"
            label={t('chapters.record.settlements')}
            value={t('chapters.record.settlementsValue', { start: record.territoryPctAtStart, end: record.territoryPctAtEnd })}
          />
        )}
        <RecordRow testId="chapter-record-raised" label={t('chapters.record.formationsRaised')} value={formatCount(record.formationsRaised)} />
        <RecordRow testId="chapter-record-lost" label={t('chapters.record.formationsLost')} value={formatCount(record.formationsLost)} />
        <RecordRow testId="chapter-record-displaced" label={t('chapters.record.displaced')} value={formatCount(record.civiliansDisplaced)} />
        <RecordRow testId="chapter-record-killed" label={t('chapters.record.killed')} value={record.civiliansKilled == null ? t('chapters.record.notReported') : formatCount(record.civiliansKilled)} />
      </dl>
      <p className="mt-3 text-[13px] italic text-[#8f8672]">{t('chapters.record.note')}</p>
    </section>
  );
}

/** Unlabeled terrain-sheet plate per chapter (Codex, PR #965): 1120x280 plus a 2240x560 @2x copy. */
const CHAPTER_PLATES: Record<CampaignChapterId, { src: string; src2x: string }> = {
  I: { src: chapter1Plate, src2x: chapter1Plate2x },
  II: { src: chapter2Plate, src2x: chapter2Plate2x },
  III: { src: chapter3Plate, src2x: chapter3Plate2x },
  IV: { src: chapter4Plate, src2x: chapter4Plate2x },
};

export function ChapterCardBody({ view }: { view: ChapterCardView }) {
  const { chapter } = view;
  const plate = CHAPTER_PLATES[chapter.id];
  const dates = view.endTurn == null
    ? t('chapters.datesOpen', { start: turnToDateString(chapter.startTurn) })
    : t('chapters.dates', { start: turnToDateString(chapter.startTurn), end: turnToDateString(view.endTurn) });
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-10 py-8">
      <header className="border-b border-accent-gold/25 pb-6 text-center">
        <div className="relative -mx-10 -mt-8 overflow-hidden px-10 pb-8 pt-10" data-testid="chapter-card-plate-band">
          <img
            src={plate.src}
            srcSet={`${plate.src} 1x, ${plate.src2x} 2x`}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            data-testid="chapter-card-plate"
          />
          {/* Scrim: dims the plate and fades it into the panel so the title stays readable. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(14,17,23,0.72)_0%,rgba(14,17,23,0.45)_70%),linear-gradient(to_bottom,rgba(14,17,23,0.15)_0%,rgba(14,17,23,0.35)_60%,#0e1117_100%)]"
          />
          <div className="relative">
            <div className={SURFACE_LABEL} data-testid="chapter-card-eyebrow">{t('chapters.eyebrow', { numeral: chapter.id })}</div>
            <h2 id="chapter-card-title" className="mt-3 text-[40px] font-bold leading-tight text-[#f3e6c4] [text-shadow:0_2px_12px_rgba(0,0,0,0.85)]" data-testid="chapter-card-title">
              {t(chapter.titleKey)}
            </h2>
            {view.subtitleKey && (
              <div className="mt-2 text-[22px] italic text-[#e0c27a] [text-shadow:0_1px_8px_rgba(0,0,0,0.85)]" data-testid="chapter-card-subtitle">{t(view.subtitleKey)}</div>
            )}
            <div className="mt-3 font-mono text-[14px] uppercase tracking-[0.14em] text-[#d6caae] [text-shadow:0_1px_6px_rgba(0,0,0,0.9)]" data-testid="chapter-card-dates">{dates}</div>
          </div>
        </div>
        <p className="mx-auto mt-5 max-w-[46rem] text-[18px] leading-relaxed text-[#e8dcbc]" data-testid="chapter-card-line">
          {t(chapter.cardLineKey)}
        </p>
      </header>

      <div className={`mt-6 grid gap-6 ${view.closeRecord ? 'md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]' : ''}`}>
        <section data-testid="chapter-card-assessment">
          <div className={SURFACE_LABEL}>{t('chapters.assessment.heading')}</div>
          <div className="mt-1 text-[13px] text-[#8f8672]">{t('chapters.assessment.byline')}</div>
          <div className="mt-3 space-y-2 text-[16px] leading-relaxed text-[#e2d6b8]">
            {view.assessment.map((line) => (
              <p key={line.key}>{t(line.key, line.params)}</p>
            ))}
          </div>
        </section>
        {view.closeRecord && <ChapterRecord record={view.closeRecord} />}
      </div>
    </div>
  );
}

export function ChapterCardModal({ isOpen, startTurn, state, onClose }: ChapterCardModalProps) {
  const view = useMemo(
    () => (startTurn == null || !state ? null : buildChapterCardView(chapterForTurn(startTurn), state)),
    [startTurn, state],
  );
  if (!isOpen || !view) return null;
  return (
    <Modal
      isOpen
      onClose={onClose}
      zIndex={Z.TURN_AFTERMATH}
      closeOnBackdropClick={false}
      ariaLabelledBy="chapter-card-title"
      backdropClassName={SURFACE_MODAL_BACKDROP}
      panelClassName={SURFACE_MODAL_PANEL_COMPACT}
      testIdPanel="chapter-card"
      initialFocusTestId="chapter-card-continue"
    >
      <ChapterCardBody view={view} />
      <footer className="flex shrink-0 justify-end border-t border-[#2a2f3a] bg-[#0e1117] px-10 py-4">
        <button type="button" className={SURFACE_PRIMARY_BUTTON_COMPACT} onClick={onClose} data-testid="chapter-card-continue">
          {t('chapters.continue')}
        </button>
      </footer>
    </Modal>
  );
}

export default ChapterCardModal;
