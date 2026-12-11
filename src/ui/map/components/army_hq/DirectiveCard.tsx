/**
 * DirectiveCard — surface-agnostic confirm/act card for the War-Direction levers
 * (Presidential Command Surface design §2 / LOCKED decision #1: the Decision Room
 * ISSUES directives, not just navigates).
 *
 * Lifted from the proven OperationsSection.tsx act-flow:
 *   - request_op: confirm → queryDirectiveObjection → render the disposition-tinted
 *     commander objection (buildDirectiveObjection) → "Force anyway" →
 *     stageOpDirectiveOrder({ forced_over_objection: true }). Honors the IMPOSSIBLE /
 *     rejectionReason "cannot issue" path (never stages / debits CA).
 *   - force_launch: no objection re-query — the officer already surfaced (or never
 *     surfaced) the plan. stageForceLaunch requires an exact-ID discriminator:
 *     proposalId → forceLaunchProposal (resolves the pending review, 15 CA);
 *     planId → proactiveForceLaunchOp (held-ready plan, 25 CA). The card-declared
 *     cost matches the IPC that its discriminator selects.
 *   - stop_op / authorize_op: no objection — confirm calls stageOpHaltOrder /
 *     acceptProposal directly.
 *
 * CA cost is shown inline; when commandAuthority.current < cost the ISSUE button
 * is DISABLED but the card still renders/reads (scan-without-spend). Authorize-op
 * is cost 0 (agreeing with the officer is free) and so never disables on CA.
 *
 * In browser/headless mode (!ipc.isAvailable) the card renders inert (mirrors
 * FrontVisitSection). Pure presentation; calls only EXISTING byte-identical lever
 * IPCs — no determinism touch.
 */

import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import type { LoadedGameState } from '../../data/types';
import {
  buildReserveRequestPresentation,
  type PresidentialDecisionRoomDirective,
} from '../../data/presidentialDecisionRoom';
import { useIPC } from '../../desktop/useIPC';
import { useGameStore } from '../../store/gameStore';
import {
  buildDirectiveObjection,
  plainReason,
  type DirectiveObjectionView,
} from '../../data/opDirectiveObjection';
import { displayOperationName, getPlayerSafeCorpsName, getPlayerSafeOfficerName } from '../../utils/playerSafeText';
import { getOsidDisplayName } from '../../utils/osidDisplayName';
// Lazy: the stance-matter answer and its detail copy stay out of the map entry chunk.
const StanceMatterActions = lazy(() => import('../StanceMatterActions'));
// Lazy (command loop L7): the army-clash facts and answers stay out of the map entry chunk.
const ArmyClashActions = lazy(() => import('../ArmyClashActions'));
import { buildObjectiveTargetOptions } from '../../utils/objectiveTargetOptions';
import { t, type MessageKey } from '../../i18n';
import { gestureNotYetText } from '../../utils/gestureCopy';
import { formatAuthorityAmount, nextWeekIncome } from '../../utils/authorityIncome';
import { strictCompare } from '../../../../state/validateGameState.js';
import {
  buildCommandFrictionStakes,
  type CommandFrictionStakes,
} from '../../../../sim/combat/command_lever_consequences.js';

export interface DirectiveReceipt {
  kind: 'success' | 'error' | 'cancelled';
  message: string;
}

interface DirectiveCardProps {
  directive: PresidentialDecisionRoomDirective;
  gameState: LoadedGameState;
  onReceipt?: (receipt: DirectiveReceipt) => void;
}

interface TargetInputResolution {
  targetOsid: string;
  ambiguousMatches: string[];
}

/** Player-facing lever label. */
function leverLabel(lever: PresidentialDecisionRoomDirective['lever']): string {
  switch (lever) {
    case 'request_op': return t('directive.lever.request_op');
    case 'force_launch': return t('directive.lever.force_launch');
    case 'stop_op': return t('directive.lever.stop_op');
    case 'authorize_op': return t('directive.lever.authorize_op');
    case 'replace_co': return t('directive.lever.replace_co');
    case 'elite_deploy': return t('directive.lever.elite_deploy');
    case 'review_proposal': return t('directive.lever.review_proposal');
    case 'stance_matter': return t('directive.lever.stance_matter');
    case 'army_clash': return t('directive.lever.army_clash');
    case 'front_visit': return t('directive.lever.front_visit');
    case 'address_nation': return t('directive.lever.address_nation');
    case 'decorate_unit': return t('directive.lever.decorate_unit');
    case 'strategic_posture_review': return t('directive.lever.strategic_posture_review');
    default: return t('directive.lever.default');
  }
}

/** Target descriptor from the directive payload (best-effort, presentational).
 *  Resolves player-safe display names — never leaks a raw corps/proposal/brigade
 *  id into the caption. `opName` and `targetOsid` are already display-facing
 *  values; the `corpsId` fallback is resolved to the formation's display name;
 *  raw proposal / brigade ids are suppressed (caption degrades to the lever
 *  label alone). */
function targetLabel(
  directive: PresidentialDecisionRoomDirective,
  gameState: LoadedGameState,
  osidDisplayNames: Record<string, string> | null,
): string | null {
  const p = directive.payload;
  // Stop-op carries the RAW engine name (the IPC key); show its display form.
  if (typeof p.opName === 'string' && p.opName) return displayOperationName(p.opName);
  if (typeof p.targetOsid === 'string' && p.targetOsid) return getOsidDisplayName(p.targetOsid, osidDisplayNames);
  // proposalId (authorize_op) / brigadeId (elite_deploy) are raw internal ids —
  // suppress rather than leak; the lever label alone is sufficient.
  if (directive.corpsId) {
    return getPlayerSafeCorpsName(
      gameState.formations.find((f) => f.id === directive.corpsId)?.name,
      directive.corpsId,
    );
  }
  return null;
}

function normalizeTargetLabel(value: string): string {
  return value.trim().toLocaleLowerCase('bs');
}

function resolveTargetOsidInput(
  input: string,
  controlBySettlement: Record<string, string | null> | undefined,
  osidDisplayNames: Record<string, string> | null,
): TargetInputResolution {
  const trimmed = input.trim();
  if (!trimmed) return { targetOsid: '', ambiguousMatches: [] };
  if (controlBySettlement && Object.prototype.hasOwnProperty.call(controlBySettlement, trimmed)) {
    return { targetOsid: trimmed, ambiguousMatches: [] };
  }
  if (osidDisplayNames && Object.prototype.hasOwnProperty.call(osidDisplayNames, trimmed)) {
    return { targetOsid: trimmed, ambiguousMatches: [] };
  }
  if (!osidDisplayNames) return { targetOsid: trimmed, ambiguousMatches: [] };

  const normalized = normalizeTargetLabel(trimmed);
  const matches = Object.entries(osidDisplayNames)
    .filter(([, label]) => normalizeTargetLabel(label) === normalized)
    .map(([osid]) => osid)
    .sort(strictCompare);

  if (matches.length === 1) return { targetOsid: matches[0]!, ambiguousMatches: [] };
  if (matches.length > 1) {
    const safeMatches = matches.map((osid, index) => `${getOsidDisplayName(osid, osidDisplayNames)} - option ${index + 1}`);
    return { targetOsid: '', ambiguousMatches: safeMatches };
  }
  return { targetOsid: trimmed, ambiguousMatches: [] };
}

/**
 * Player-facing text for a leadership gesture's availability reason. The desktop contracts
 * return machine codes (on_cooldown, already_pending, exhausted, all_cut_off, no_event, ...);
 * none may reach the screen verbatim.
 */
function gestureReasonText(
  kind: 'frontVisit' | 'addressNation' | 'decorateUnit',
  reason: string | null | undefined,
  onCooldown: boolean,
  allCutOff: boolean,
  availableFromTurn?: number | null,
): string {
  if (reason === 'on_cooldown' || (!reason && onCooldown)) return t(`directive.${kind}.onCooldown`);
  if (reason === 'not_yet_available') return gestureNotYetText(availableFromTurn);
  if (reason === 'already_pending') return t('directive.gesture.alreadyPending');
  if (reason === 'exhausted') return t('directive.gesture.exhausted');
  if (kind === 'frontVisit' && (reason === 'all_cut_off' || allCutOff)) return t('directive.frontVisit.allCutOff');
  return t(`directive.${kind}.unavailable`);
}

export function DirectiveCard(props: DirectiveCardProps) {
  // Posture model option 2: a stance matter has its own three answers (Confirm /
  // Countermand / Constrain) shared with the sector panel; it is not a CA-cost lever.
  if (props.directive.lever === 'stance_matter') {
    const matterId = typeof props.directive.payload.matterId === 'string' ? props.directive.payload.matterId : '';
    const matter = props.gameState.stanceMatters?.find((m) => m.id === matterId);
    if (!matter) return null;
    return (
      <Suspense fallback={null}>
        <StanceMatterActions
          matter={matter}
          showDetail
          onAnswered={(message) => props.onReceipt?.({ kind: 'success', message })}
        />
      </Suspense>
    );
  }
  // Command loop L7: an army clash has three answers (Accept / Insist / Replace), each priced.
  if (props.directive.lever === 'army_clash') {
    const clashId = typeof props.directive.payload.clashId === 'string' ? props.directive.payload.clashId : '';
    const clash = props.gameState.armyClashes?.find((c) => c.id === clashId);
    if (!clash) return null;
    return (
      <Suspense fallback={null}>
        <ArmyClashActions
          clash={clash}
          gameState={props.gameState}
          onAnswered={(message) => props.onReceipt?.({ kind: 'success', message })}
        />
      </Suspense>
    );
  }
  return <LeverDirectiveCard {...props} />;
}

function LeverDirectiveCard({ directive, gameState, onReceipt }: DirectiveCardProps) {
  const ipc = useIPC();
  const setLoadError = useGameStore((s) => s.setLoadError);
  const osidDisplayNames = useGameStore((s) => s.osidDisplayNames);

  // Force-op PUSHBACK state (request_op / force_launch only). Mirrors
  // OperationsSection: hold the commander's disposition-tinted objection until the
  // president forces anyway or stands down.
  const [pendingObjection, setPendingObjection] = useState<DirectiveObjectionView | null>(null);
  // IMPOSSIBLE directive: the candidate op cannot be built / no free slot — not
  // forceable; we surface "cannot issue" and never stage / debit CA.
  const [impossibleReason, setImpossibleReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [receipt, setReceipt] = useState<DirectiveReceipt | null>(null);

  // REQUEST-OP in-card target OSID (Decision-Room request-op cards carry an EMPTY
  // payload — the president names the objective settlement here). Mirrors the proven
  // free-text OSID surface in OperationsSection; the objection → force-anyway flow
  // below handles invalid / unreachable targets. Only used when the directive is a
  // request_op whose payload carries no fixed targetOsid.
  const [targetOsidInput, setTargetOsidInput] = useState('');

  // LEADERSHIP-GESTURE availability (async server-side). Covers the three §10
  // initiatable leadership actions — front_visit (reachability gate),
  // address_nation (faction-wide), decorate_unit (regular-formation bright line).
  // Fetched once on mount / on state change, mirroring FrontVisitSection. The
  // ISSUE button gates on this reason when present.
  const [gestureUnavailableReason, setGestureUnavailableReason] = useState<string | null>(null);
  const [gestureReady, setGestureReady] = useState(false);

  const cost = directive.cost;
  const authCurrent = gameState.commandAuthority?.current ?? 100;
  const canAfford = authCurrent >= cost;
  // Command loop L6: every priced button shows what the president has and what next
  // week brings ("You have 34 · +4 next week"), so the price reads against the balance.
  const weeklyIncome = nextWeekIncome(gameState.commandAuthority);
  const priceLine = cost > 0 && gameState.commandAuthority ? (
    <div
      data-testid="directive-price-line"
      className={`mt-1 text-right text-[14px] tabular-nums ${canAfford ? 'text-[#b9ad94]' : 'text-red-300'}`}
    >
      {weeklyIncome
        ? t('authority.priceLine', { current: formatAuthorityAmount(authCurrent), income: formatAuthorityAmount(weeklyIncome.amount) })
        : t('authority.priceLineNoIncome', { current: formatAuthorityAmount(authCurrent) })}
    </div>
  ) : null;
  const needsObjection = directive.lever === 'request_op';
  const isFrontVisit = directive.lever === 'front_visit';
  const isAddressNation = directive.lever === 'address_nation';
  const isDecorateUnit = directive.lever === 'decorate_unit';
  const isStrategicPostureReview = directive.lever === 'strategic_posture_review';
  const isReviewProposal = directive.lever === 'review_proposal';
  const isEliteDeploy = directive.lever === 'elite_deploy';
  // The three initiatable presidential leadership gestures share an async
  // availability query + single CA-cost confirm.
  const isLeadershipGesture = isFrontVisit || isAddressNation || isDecorateUnit || isStrategicPostureReview;

  // request_op target OSID: a fixed payload target wins; otherwise the president
  // types one into the in-card input. The input is shown ONLY when this is a
  // request_op directive whose payload carries no fixed target.
  const payloadTargetOsid = typeof directive.payload.targetOsid === 'string' ? directive.payload.targetOsid : '';
  const showTargetInput = directive.lever === 'request_op' && !payloadTargetOsid;
  const targetInputResolution = resolveTargetOsidInput(
    targetOsidInput,
    gameState.controlBySettlement,
    osidDisplayNames,
  );
  const effectiveTargetOsid = payloadTargetOsid || targetInputResolution.targetOsid;
  const ambiguousTargetMatches = showTargetInput ? targetInputResolution.ambiguousMatches : [];
  const targetPickerOptions = useMemo(
    () => buildObjectiveTargetOptions(gameState.controlBySettlement, osidDisplayNames),
    [gameState.controlBySettlement, osidDisplayNames],
  );
  const targetPickerValue = showTargetInput && targetPickerOptions.some((option) => option.osid === effectiveTargetOsid)
    ? effectiveTargetOsid
    : '';
  const reserveRequestId = typeof directive.payload.requestId === 'string' ? directive.payload.requestId : '';
  const reserveRequest = directive.lever === 'elite_deploy'
    ? (gameState.pendingReserveRequests ?? []).find((request) => request.request_id === reserveRequestId)
    : undefined;
  const reservePresentation = reserveRequest
    ? buildReserveRequestPresentation(gameState, reserveRequest, osidDisplayNames)
    : null;

  // Commander disposition for the request/force objection (same lookup as
  // OperationsSection): the active CO of the target corps.
  const corpsCommander = useMemo(() => {
    if (!directive.corpsId) return undefined;
    return (gameState.namedOfficerData ?? []).find(
      (o) => o.assigned_corps_id === directive.corpsId && o.status === 'active',
    );
  }, [gameState.namedOfficerData, directive.corpsId]);

  // FACTION-ASYMMETRIC stakes preview (Presidential Command Model §4): the
  // "what this will cost you" line shown BEFORE commit on the friction levers.
  // Fully DATA-DRIVEN — buildCommandFrictionStakes derives the severity +
  // patron-at-risk from COMMAND_FRICTION_FACTION_WEIGHT for the PLAYER's faction;
  // this component never branches on the faction id. Only rendered for the levers
  // that ACTUALLY apply a deferred political consequence: replace_co (revolt OR the HRHB
  // Zagreb-gate patron-override on a sub-threshold sacking), stop_op (applyStopOpConsequence
  // — halting a live op always costs patron standing), request_op (whose forced path sets
  // pending_op_directive.forced_over_objection, the input to applyForceOpConsequence), and
  // force_launch ONLY WHEN it overrides a SHOWN commander objection (#327 Codex follow-up).
  //
  // force_launch is CONDITIONAL: the proposal-override card (forceLaunchProposal) overrides
  // a no-go the commander already surfaced — its IPC snapshots commander_assessment_at_launch
  // as a no-go (postpone/abort), so the engine's apply-force-launch-consequences step charges
  // the SAME FORCE_OP_PATRON_BASE × weight cost as a forced request_op. The directive payload
  // carries overridesShownObjection=true for that card and false for the PROACTIVE card
  // (overriding commander silence — a held-ready plan with no surfaced no-go, which the engine
  // never charges). We preview the cost iff overridesShownObjection === true, matching the
  // engine's "SHOWN OBJECTION ONLY" trigger exactly — never advertising a cost the engine
  // will not levy.
  const forceLaunchOverridesObjection =
    directive.lever === 'force_launch' && directive.payload.overridesShownObjection === true;
  const frictionStakes = useMemo<CommandFrictionStakes | null>(() => {
    const faction = gameState.player_faction ?? null;
    if (!faction) return null;
    if (directive.lever === 'replace_co') {
      return buildCommandFrictionStakes(faction, 'replace_co', corpsCommander?.political_reliability);
    }
    if (directive.lever === 'stop_op') {
      return buildCommandFrictionStakes(faction, 'stop_op');
    }
    if (directive.lever === 'request_op') {
      return buildCommandFrictionStakes(faction, 'force_op');
    }
    if (forceLaunchOverridesObjection) {
      // SAME applyForceOpConsequence the engine charges for a force-launch-over-no-go.
      return buildCommandFrictionStakes(faction, 'force_op');
    }
    return null;
  }, [gameState.player_faction, directive.lever, corpsCommander, forceLaunchOverridesObjection]);

  const stakesSeverityLabel = (severity: CommandFrictionStakes['severity']): string =>
    severity === 'severe'
      ? t('directive.stakes.severe')
      : severity === 'moderate'
        ? t('directive.stakes.moderate')
        : t('directive.stakes.minimal');

  const refreshGesture = useCallback(async () => {
    if (!ipc.isAvailable || !isLeadershipGesture) return;
    if (isFrontVisit) {
      const r = await ipc.getFrontVisitAvailability();
      setGestureReady(true);
      if (!r.ok) { setGestureUnavailableReason(t('directive.frontVisit.unknown')); return; }
      const reachable = (r.reachableBranchIds ?? []).length > 0;
      if (r.available && reachable) {
        setGestureUnavailableReason(null);
      } else {
        setGestureUnavailableReason(
          gestureReasonText('frontVisit', r.reason, Boolean(r.onCooldown), !reachable, r.availableFromTurn),
        );
      }
      return;
    }
    if (isAddressNation) {
      const r = await ipc.getAddressNationAvailability();
      setGestureReady(true);
      if (!r.ok) { setGestureUnavailableReason(t('directive.addressNation.unknown')); return; }
      setGestureUnavailableReason(
        r.available ? null : gestureReasonText('addressNation', r.reason, Boolean(r.onCooldown), false, r.availableFromTurn),
      );
      return;
    }
    if (isStrategicPostureReview) {
      const r = await ipc.getStrategicPostureReviewAvailability();
      setGestureReady(true);
      if (!r.ok) { setGestureUnavailableReason(t('directive.strategicPostureReview.unknown')); return; }
      if (r.available) setGestureUnavailableReason(null);
      else if (r.reason === 'not_yet_available') {
        setGestureUnavailableReason(gestureNotYetText(r.availableFromTurn));
      } else if (r.reason === 'on_cooldown' || r.onCooldown) {
        setGestureUnavailableReason(t('directive.strategicPostureReview.onCooldown'));
      } else if (r.reason === 'already_pending') {
        setGestureUnavailableReason(t('directive.strategicPostureReview.alreadyPending'));
      } else if (r.reason === 'exhausted') {
        setGestureUnavailableReason(t('directive.strategicPostureReview.exhausted'));
      } else {
        setGestureUnavailableReason(t('directive.strategicPostureReview.unavailable'));
      }
      return;
    }
    // decorate_unit
    const r = await ipc.getDecorateUnitAvailability();
    setGestureReady(true);
    if (!r.ok) { setGestureUnavailableReason(t('directive.decorateUnit.unknown')); return; }
    setGestureUnavailableReason(
      r.available ? null : gestureReasonText('decorateUnit', r.reason, Boolean(r.onCooldown), false, r.availableFromTurn),
    );
  }, [ipc, isLeadershipGesture, isFrontVisit, isAddressNation, isStrategicPostureReview]);

  useEffect(() => {
    void refreshGesture();
  }, [refreshGesture, gameState]);

  useEffect(() => {
    setReceipt(null);
  }, [directive]);

  const tgt = targetLabel(directive, gameState, osidDisplayNames);

  // Browser/headless: render the directive as read-only instead of disappearing.
  // The player can still understand what the command card represents, while the
  // desktop-only command controls remain unavailable.
  if (!ipc.isAvailable) {
    return (
      <section
        className="overflow-hidden rounded-md border border-amber-400/30 bg-amber-400/[0.05]"
        aria-label={t('directive.sectionAria')}
      >
        <div className="px-4 py-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-bold uppercase tracking-[0.16em] text-amber-300">
                {t('directive.issueDirective')}
              </div>
              <div className="mt-1 break-words text-[17px] font-semibold leading-snug text-text-primary">
                {leverLabel(directive.lever)}{tgt ? ` · ${tgt}` : ''}
              </div>
            </div>
            <span className="shrink-0 rounded border border-amber-400/40 bg-amber-400/10 px-2.5 py-1 font-mono text-[14px] font-semibold text-amber-200">
              {cost === 0 ? t('directive.costFree') : t('directive.costAuthority', { cost })}
            </span>
          </div>
          {priceLine}
          <div
            role="status"
            aria-label={t('directive.bridgeUnavailable.aria')}
            className="mt-2 rounded border border-panel-border/60 bg-panel-bg/60 p-2 text-sm text-text-secondary"
          >
            {t('attention.bridgeUnavailableReadOnly')}
          </div>
        </div>
      </section>
    );
  }

  const resetTransient = () => {
    setPendingObjection(null);
    setImpossibleReason(null);
  };

  const publishReceipt = (nextReceipt: DirectiveReceipt) => {
    setReceipt(nextReceipt);
    onReceipt?.(nextReceipt);
  };

  const handleCancel = () => {
    resetTransient();
    setTargetOsidInput('');
    publishReceipt({ kind: 'cancelled', message: t('directive.receipt.cancelled') });
  };

  const handleStandDown = () => {
    setPendingObjection(null);
    publishReceipt({ kind: 'cancelled', message: t('directive.receipt.cancelled') });
  };

  // REVIEW-PROPOSAL withhold — deny a general's autonomy Level-1 proposal. Routes
  // through the SAME rejectProposal IPC the AutonomyPanel used. The accept path is
  // the primary ISSUE button (handleConfirm, review_proposal branch).
  const handleWithhold = async () => {
    if (busy || directive.lever !== 'review_proposal') return;
    const proposalId = typeof directive.payload.proposalId === 'string' ? directive.payload.proposalId : '';
    if (!proposalId) { setLoadError('Directive is missing its proposal context.'); return; }
    setBusy(true);
    try {
      const result = await ipc.rejectProposal(proposalId);
      if (!result.ok) markFailed(result.error ?? 'Failed to withhold approval.');
      else { resetTransient(); markIssued(); }
    } finally {
      setBusy(false);
    }
  };

  const handleHoldAtMainStaff = async () => {
    if (busy || directive.lever !== 'elite_deploy') return;
    const requestId = typeof directive.payload.requestId === 'string' ? directive.payload.requestId : '';
    if (!requestId) { setLoadError('Directive is missing its reserve-request context.'); return; }
    setBusy(true);
    try {
      const result = await ipc.holdReserveAtMainStaff(requestId);
      if (!result.ok) markFailed(result.error ?? 'Failed to retain reserve at Main Staff.');
      else {
        resetTransient();
        publishReceipt({ kind: 'success', message: t('directive.receipt.reserveHeld') });
      }
    } finally {
      setBusy(false);
    }
  };

  const markIssued = () => {
    // A cost-0 directive (accepting or withholding a staff proposal) spends no
    // command authority, so its receipt must not say it did (B11 toast half).
    publishReceipt({
      kind: 'success',
      message: t(cost > 0 ? 'directive.receipt.stagedNextTurn' : 'directive.receipt.stagedNextTurnFree'),
    });
  };

  const markLeadershipDecisionOpened = () => {
    publishReceipt({ kind: 'success', message: t('directive.receipt.leadershipDecisionOpened') });
  };

  const markFailed = (reason: string) => {
    if (reason === 'already_resolved') {
      setCollapsed(true);
      return;
    }
    setLoadError(reason);
    publishReceipt({ kind: 'error', message: t('directive.receipt.failed', { reason }) });
  };

  /** Stage a request-op directive (optionally forced past a shown objection). */
  const stageRequestDirective = async (forced: boolean) => {
    const targetOsid = effectiveTargetOsid;
    if (!directive.corpsId || !targetOsid) {
      setLoadError('Directive is missing its corps/target context.');
      return;
    }
    const result = await ipc.stageOpDirectiveOrder({
      corpsId: directive.corpsId,
      targetOsid,
      ...(forced ? { forced_over_objection: true } : {}),
    });
    if (!result.ok) markFailed(result.error ?? 'Failed to issue directive.');
    else { resetTransient(); setTargetOsidInput(''); markIssued(); }
  };

  /** Force-launch an operation through an exact operation identifier. Routes by
   *  the payload discriminator so each retained flow reaches its OWN IPC + cost:
   *    - proposalId → forceLaunchProposal (proposal-override; resolves the pending
   *      review so it does not reappear; debits FORCE_LAUNCH_COST/15),
   *    - planId → proactiveForceLaunchOp (held-ready plan with no proposal; resolves
   *      from commander_state.current_plan; debits PROACTIVE_FORCE_LAUNCH_COST/25). */
  const stageForceLaunch = async () => {
    if (!directive.corpsId) {
      setLoadError('Directive is missing its corps/operation context.');
      return;
    }
    const proposalId = typeof directive.payload.proposalId === 'string' ? directive.payload.proposalId : '';
    const planId = typeof directive.payload.planId === 'string' ? directive.payload.planId : '';
    let result: { ok: boolean; error?: string };
    if (proposalId) {
      result = await ipc.forceLaunchProposal(proposalId);
    } else if (planId) {
      result = await ipc.proactiveForceLaunchOp(directive.corpsId, planId);
    } else {
      markFailed('Force launch requires an exact operation ID');
      return;
    }
    if (!result.ok) markFailed(result.error ?? 'Failed to force-launch operation.');
    else { resetTransient(); markIssued(); }
  };

  const handleConfirm = async () => {
    if (busy) return;
    if (!canAfford) {
      setLoadError(`Insufficient command authority (need ${cost}, have ${authCurrent}).`);
      return;
    }
    setBusy(true);
    setImpossibleReason(null);
    try {
      if (directive.lever === 'authorize_op') {
        const reviewId = typeof directive.payload.reviewId === 'string' ? directive.payload.reviewId : '';
        const proposalId = typeof directive.payload.proposalId === 'string' ? directive.payload.proposalId : '';
        if (!reviewId || !proposalId) { setLoadError('Directive is missing its opportunity review context.'); return; }
        const result = await ipc.resolveOperationOpportunityDecision({ reviewId, proposalId, decision: 'approve' });
        if (!result.ok) markFailed(result.error ?? 'Failed to authorize operation.');
        else { resetTransient(); markIssued(); }
        return;
      }

      if (directive.lever === 'stop_op') {
        const opName = typeof directive.payload.opName === 'string' ? directive.payload.opName : '';
        if (!directive.corpsId || !opName) { setLoadError('Directive is missing its corps/operation context.'); return; }
        const result = await ipc.stageOpHaltOrder({ corpsId: directive.corpsId, opName });
        if (!result.ok) markFailed(result.error ?? 'Failed to halt operation.');
        else { resetTransient(); markIssued(); }
        return;
      }

      // REVIEW-PROPOSAL — accept a general's autonomy Level-1 proposal. Routes through
      // the SAME acceptProposal IPC the AutonomyPanel used; the withhold action is a
      // separate button wired to handleWithhold (rejectProposal). Backing an offensive
      // costs Authority (command loop L6: 10 corps operation, 20 historical operation;
      // the IPC handler debits it); withholding stays free.
      if (directive.lever === 'review_proposal') {
        const proposalId = typeof directive.payload.proposalId === 'string' ? directive.payload.proposalId : '';
        if (!proposalId) { setLoadError('Directive is missing its proposal context.'); return; }
        const result = await ipc.acceptProposal(proposalId);
        if (!result.ok) markFailed(result.error ?? 'Failed to approve proposal.');
        else { resetTransient(); markIssued(); }
        return;
      }

      // REPLACE-CO (single CA-cost confirm — the spend IS the friction). The engine
      // auto-picks the best reserve replacement (same path as the dismiss button);
      // the heavy candidate picker stays in CommanderSection.
      if (directive.lever === 'replace_co') {
        if (!directive.corpsId) { setLoadError('Directive is missing its corps context.'); return; }
        const result = await ipc.stageCoReplacementOrder({ corpsId: directive.corpsId });
        if (!result.ok) markFailed(result.error ?? 'Failed to replace commander.');
        else { resetTransient(); markIssued(); }
        return;
      }

      // ELITE-DEPLOY (single CA-cost confirm): release the suggested reserve brigade
      // to the requesting corps.
      if (directive.lever === 'elite_deploy') {
        const requestId = typeof directive.payload.requestId === 'string' ? directive.payload.requestId : '';
        const brigadeId = typeof directive.payload.brigadeId === 'string' ? directive.payload.brigadeId : '';
        if (!requestId || !brigadeId) { setLoadError('Directive is missing its reserve-request context.'); return; }
        const result = await ipc.approveReserveRequest(requestId, brigadeId);
        if (!result.ok) markFailed(result.error ?? 'Failed to release reserve brigade.');
        else { resetTransient(); markIssued(); }
        return;
      }

      // LEADERSHIP GESTURES (single CA-cost confirm): front_visit respects
      // server-side reachability (cut-off enclaves); address_nation is
      // faction-wide; decorate_unit force-queues the regular-formation picker
      // (bright line enforced server-side). All force-queue an authored event the
      // EventDecisionModal then surfaces.
      if (isLeadershipGesture) {
        if (gestureUnavailableReason) { setLoadError(gestureUnavailableReason); return; }
        const result = isFrontVisit
          ? await ipc.initiateFrontVisit()
          : isAddressNation
            ? await ipc.initiateAddressNation()
            : isStrategicPostureReview
              ? await ipc.initiateStrategicPostureReview()
              : await ipc.initiateDecorateUnit();
        if (!result.ok) markFailed(result.error ?? t('directive.gesture.failed'));
        else { resetTransient(); markLeadershipDecisionOpened(); await refreshGesture(); }
        return;
      }

      if (directive.lever === 'force_launch') {
        // The objection already exists in the proposal card; force-launch overrides
        // that known held/no-go operation directly and does not re-query here.
        await stageForceLaunch();
        return;
      }

      // request_op: ask the commander first; surface his objection before committing.
      const targetOsid = effectiveTargetOsid;
      if (!directive.corpsId || !targetOsid) { setLoadError('Directive is missing its corps/target context.'); return; }
      const objection = await ipc.queryDirectiveObjection({ corpsId: directive.corpsId, targetOsid });
      if (objection.ok && objection.data) {
        // IMPOSSIBLE (checked FIRST): the candidate op could not be built or there
        // is no free slot. Not forceable — surface "cannot issue", do not stage.
        if (objection.data.rejectionReason) {
          setImpossibleReason(objection.data.rejectionReason);
          return;
        }
        if (objection.data.recommendedAction !== 'launch' && corpsCommander) {
          const view = buildDirectiveObjection(
            {
              name: corpsCommander.name,
              rank: corpsCommander.rank,
              competence: corpsCommander.competence,
              political_reliability: corpsCommander.political_reliability,
              is_cowed: corpsCommander.is_cowed,
            },
            objection.data,
          );
          if (view.shows_objection && view.issuable) {
            setPendingObjection(view);
            return;
          }
        }
      }
      // No objection (agrees / cowed / no CO / query unavailable) → stage directly.
      await stageRequestDirective(false);
    } finally {
      setBusy(false);
    }
  };

  const handleForceAnyway = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (directive.lever === 'force_launch') await stageForceLaunch();
      else await stageRequestDirective(true);
    } finally {
      setBusy(false);
    }
  };

  // The lever's period still (resolveDirectiveActArt) heads the Command Surface
  // detail panel that hosts this card, so the card itself carries no art.
  if (collapsed) return null;

  return (
    <section
      className="overflow-hidden rounded-md border border-amber-400/30 bg-amber-400/[0.05]"
      aria-label={t('directive.sectionAria')}
    >
      <div className="px-4 py-3">
      {/* Keep the command and its cost ahead of supporting artwork so the player
          sees the actionable control without discovering a hidden scroll. */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-bold uppercase tracking-[0.16em] text-amber-300">
            {t('directive.issueDirective')}
          </div>
          <div className="mt-1 break-words text-[17px] font-semibold leading-snug text-text-primary">
            {leverLabel(directive.lever)}{tgt ? ` · ${tgt}` : ''}
          </div>
        </div>
        <span className="shrink-0 rounded border border-amber-400/40 bg-amber-400/10 px-2.5 py-1 font-mono text-[14px] font-semibold text-amber-200">
          {cost === 0 ? t('directive.costFree') : t('directive.costAuthority', { cost })}
        </span>
      </div>
      {priceLine}

      {reservePresentation && (
        <div
          role="group"
          aria-label={t('directive.reserveCommitment.aria')}
          className="mt-2 rounded border border-panel-border/60 bg-panel-bg/60 p-2 text-[13px] leading-snug"
        >
          <p className="mb-1 font-semibold text-text-primary">{t('directive.reserveCommitment.title')}</p>
          {[
            ['armyReserve.presentation.requestingCommand', reservePresentation.requestingCommand],
            ['armyReserve.presentation.recipientSector', reservePresentation.recipientSector],
            ['armyReserve.presentation.candidateForce', reservePresentation.candidateForce],
            ['armyReserve.presentation.readiness', reservePresentation.readiness],
            ['armyReserve.presentation.travelTime', reservePresentation.travelTime],
            ['armyReserve.presentation.expectedEffect', reservePresentation.expectedEffect],
            ['armyReserve.presentation.opportunityCost', reservePresentation.opportunityCost],
            ['armyReserve.presentation.priorAuthorizations', reservePresentation.priorAuthorizations],
            ['armyReserve.presentation.cumulativeAuthority', reservePresentation.cumulativeAuthority],
            ['armyReserve.presentation.lastRecall', reservePresentation.lastRecall],
          ].filter((entry): entry is [MessageKey, string] => typeof entry[1] === 'string')
            .map(([labelKey, value]) => (
            <div key={labelKey} className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-2 py-0.5">
              <span className="text-text-secondary">{t(labelKey as MessageKey)}</span>
              <span className="min-w-0 text-text-primary">{value}</span>
            </div>
          ))}
        </div>
      )}

      {/* CANNOT ISSUE banner — the directive is IMPOSSIBLE (unbuildable / no slot).
          Nothing committed; no CA spent. */}
      {impossibleReason && (
        <div role="alert" aria-label={t('directive.cannotIssue.aria')} className="mt-2 rounded border border-panel-border/60 bg-panel-bg/60 p-2">
          <p className="text-sm font-bold uppercase tracking-wider text-text-secondary">{t('directive.cannotIssue.heading')}</p>
          <p className="mt-0.5 text-sm text-text-primary">
            {t('directive.cannotIssue.body', { reason: plainReason(impossibleReason) })}
          </p>
        </div>
      )}

      {/* Force-op PUSHBACK — the commander objected. Show his disposition-tinted
          judgment and let the president Force anyway / Stand down. */}
      {pendingObjection && (
        <div
          role="alertdialog"
          aria-label={t('directive.objection.aria')}
          className={`mt-2 rounded border p-2 ${
            pendingObjection.severity === 'abort'
              ? 'border-red-500/50 bg-red-500/5'
              : 'border-amber-500/50 bg-amber-500/5'
          }`}
        >
          <p className="text-sm font-bold uppercase tracking-wider text-amber-400">
            {pendingObjection.severity === 'abort' ? t('directive.objection.recommendsAgainst') : t('directive.objection.urgesDelay')}
          </p>
          <p className="mt-1 text-sm italic text-text-primary">{pendingObjection.prose}</p>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={handleForceAnyway}
              disabled={busy || pendingObjection.rejection_reason !== undefined}
              title={pendingObjection.rejection_reason !== undefined
                ? t('directive.objection.forceAnywayDisabledTitle')
                : t('directive.objection.forceAnywayTitle')}
              className="text-sm font-mono uppercase tracking-wider px-2 py-1 rounded border border-red-500/50 text-red-400 disabled:opacity-40 hover:bg-red-500/10"
            >
              {t('directive.objection.forceAnyway')}
            </button>
            <button
              type="button"
              onClick={handleStandDown}
              disabled={busy}
              className="text-sm font-mono uppercase tracking-wider px-2 py-1 rounded border border-panel-border/50 text-text-primary disabled:opacity-40 hover:bg-panel-bg"
            >
              {t('directive.objection.standDown')}
            </button>
          </div>
        </div>
      )}

      {/* LEADERSHIP-GESTURE unavailability notice — front_visit (cut-off enclave),
          address_nation / decorate_unit (cap/cooldown). Surface the server-side
          reason; the ISSUE button is disabled. */}
      {isLeadershipGesture && gestureReady && gestureUnavailableReason && (
        <div role="status" aria-label={t('directive.gesture.unavailableAria')} className="mt-2 rounded border border-panel-border/60 bg-panel-bg/60 p-2">
          <p className="text-sm font-bold uppercase tracking-wider text-text-secondary">{t('directive.gesture.cannotAct')}</p>
          <p className="mt-0.5 text-sm text-text-primary">{gestureUnavailableReason}</p>
        </div>
      )}

      {/* REQUEST-OP target input — the president names the objective settlement
          (OSID). Mirrors the proven OperationsSection free-text surface; the
          objection / "cannot issue" flow above handles invalid / unreachable
          targets. Shown whenever the directive carries no fixed target — INCLUDING
          after a "cannot issue" banner, so the president can edit the bad target and
          retry from the same card (editing clears impossibleReason via onChange). */}
      {!pendingObjection && showTargetInput && (
        <div className="mt-2 space-y-1.5">
          {targetPickerOptions.length > 0 && (
            <select
              value={targetPickerValue}
              onChange={(e) => { setTargetOsidInput(e.target.value); if (impossibleReason) setImpossibleReason(null); }}
              aria-label={t('directive.targetPicker.aria')}
              className="w-full rounded border border-panel-border/50 bg-panel-bg px-2 py-1 text-sm text-text-primary"
            >
              <option value="">{t('directive.targetPicker.placeholder')}</option>
              {targetPickerOptions.map((option) => (
                <option key={option.osid} value={option.osid}>{option.display}</option>
              ))}
            </select>
          )}
          <input
            type="text"
            value={targetOsidInput}
            onChange={(e) => { setTargetOsidInput(e.target.value); if (impossibleReason) setImpossibleReason(null); }}
            placeholder={t('directive.targetInput.placeholder')}
            aria-label={t('directive.targetInput.aria')}
            className="w-full rounded border border-panel-border/50 bg-panel-bg px-2 py-1 text-sm font-mono text-text-primary"
          />
        </div>
      )}
      {!pendingObjection && !impossibleReason && ambiguousTargetMatches.length > 0 && (
        <div role="alert" aria-label={t('directive.targetInput.ambiguousAria')} className="mt-2 rounded border border-amber-500/50 bg-amber-500/5 p-2">
          <p className="text-sm font-bold uppercase tracking-wider text-amber-400">
            {t('directive.targetInput.ambiguousHeading')}
          </p>
          <p className="mt-0.5 text-sm text-text-primary">
            {t('directive.targetInput.ambiguousBody', { matches: ambiguousTargetMatches.join(', ') })}
          </p>
        </div>
      )}

      {/* FACTION-ASYMMETRIC stakes preview — the "what this will cost you" line shown
          before commit on the friction levers. Data-driven from the player's faction
          weight; no faction branch in this view. Hidden while an objection / cannot-issue
          banner is up (those carry their own consequence framing). */}
      {!pendingObjection && !impossibleReason && frictionStakes && (
        <div
          role="note"
          aria-label={t('directive.stakes.aria')}
          data-testid="directive-card-stakes"
          className={`mt-2 rounded border p-2 ${
            frictionStakes.severity === 'severe'
              ? 'border-red-500/40 bg-red-500/5'
              : frictionStakes.severity === 'moderate'
                ? 'border-amber-500/40 bg-amber-500/5'
                : 'border-panel-border/60 bg-panel-bg/60'
          }`}
        >
          <p className="text-sm font-bold uppercase tracking-wider text-text-secondary">
            {t('directive.stakes.heading')}
          </p>
          {/* FORCE-LAUNCH OVER A SHOWN NO-GO (#327): name the objection the president is about
              to override, so the patron cost reads as a consequence of overruling the commander,
              not an arbitrary charge. Only on the proposal-override path (overridesShownObjection). */}
          {forceLaunchOverridesObjection && (
            <p className="mt-0.5 text-sm text-text-primary">
              {corpsCommander
                ? t('directive.stakes.forceLaunchObjection', {
                    commander: getPlayerSafeOfficerName(corpsCommander.name),
                  })
                : t('directive.stakes.forceLaunchObjectionGeneric')}
            </p>
          )}
          <p className="mt-0.5 text-sm text-text-primary">{stakesSeverityLabel(frictionStakes.severity)}</p>
          {frictionStakes.revoltLikely && (
            <p className="mt-0.5 text-sm text-red-300">{t('directive.stakes.revoltLikely')}</p>
          )}
          {frictionStakes.patronConfidenceAtRisk < 0 && (
            <p className="mt-0.5 text-sm text-text-secondary">
              {t('directive.stakes.patronAtRisk', { delta: frictionStakes.patronConfidenceAtRisk })}
            </p>
          )}
        </div>
      )}

      {/* Confirm / ISSUE — disabled when CA short (still renders for scan-without-spend),
          for a leadership gesture that is unavailable (cut-off / cap / cooldown),
          or for a request-op with no target named yet. Kept available after a
          "cannot issue" banner WHEN there is a target input to retry from, so the
          president can re-name the objective and try again without re-opening the card. */}
      {!pendingObjection && (!impossibleReason || showTargetInput) && (() => {
        const blockedGesture = isLeadershipGesture && gestureReady && gestureUnavailableReason !== null;
        const blockedNoTarget = showTargetInput && targetOsidInput.trim().length === 0;
        const blockedAmbiguousTarget = ambiguousTargetMatches.length > 0;
        const issueDisabled = !canAfford || busy || blockedGesture || blockedNoTarget || blockedAmbiguousTarget;
        const issueTitle = blockedGesture
          ? (gestureUnavailableReason ?? t('directive.issue.blockedFrontVisitTitle'))
          : blockedNoTarget
          ? t('directive.issue.blockedNoTargetTitle')
          : blockedAmbiguousTarget
          ? t('directive.issue.blockedAmbiguousTargetTitle')
          : canAfford
            ? (cost === 0
              ? t('directive.issue.freeTitle')
              : t('directive.issue.costTitle', { cost, current: authCurrent }))
            : t('directive.issue.insufficientTitle', { cost, current: authCurrent });
        return (
          <div className={`mt-3 grid gap-3 ${isReviewProposal || isEliteDeploy ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-[1fr_auto]'}`}>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={issueDisabled}
              title={issueTitle}
              className="h-12 min-w-0 truncate whitespace-nowrap rounded-md border border-transparent bg-[#c9a75c] px-4 text-[17px] font-bold text-[#15120b] transition hover:bg-[#d8b86c] disabled:cursor-default disabled:border-[#3a4150] disabled:bg-[#1b2029] disabled:text-[#b9ad94]"
            >
              {busy
                ? (needsObjection ? t('directive.button.consulting') : t('directive.button.issuing'))
                : isReviewProposal
                  ? t('directive.button.accept')
                  : (cost === 0 ? t('directive.button.authorize') : t('directive.button.issue', { cost }))}
            </button>
            {/* REVIEW-PROPOSAL withhold — denies the proposal (rejectProposal). Mirrors
                the AutonomyPanel "Withhold" action so the approval decision lives here. */}
            {isReviewProposal && (
              <button
                type="button"
                onClick={() => { void handleWithhold(); }}
                disabled={busy}
                title={t('directive.issue.freeTitle')}
                className="h-12 min-w-0 truncate whitespace-nowrap rounded-md border border-panel-border/60 bg-panel-bg/50 px-4 text-[15px] font-semibold text-text-secondary transition hover:border-text-secondary/70 hover:text-text-primary disabled:opacity-40"
              >
                {busy ? t('directive.button.withholding') : t('directive.button.withhold')}
              </button>
            )}
            {isEliteDeploy && (
              <button
                type="button"
                onClick={() => { void handleHoldAtMainStaff(); }}
                disabled={busy}
                title={t('directive.reserveHold.title')}
                className="h-12 min-w-0 truncate whitespace-nowrap rounded-md border border-sky-400/35 bg-sky-400/10 px-4 text-[15px] font-semibold text-sky-200 transition hover:bg-sky-400/20 disabled:opacity-40"
              >
                {busy ? t('directive.button.holdingReserve') : t('directive.button.holdReserve')}
              </button>
            )}
            <button
              type="button"
              onClick={handleCancel}
              disabled={busy}
              title={isReviewProposal ? t('directive.button.cancelShort') : t('directive.button.cancel')}
              className="h-12 min-w-0 truncate whitespace-nowrap rounded-md border border-panel-border/60 bg-panel-bg/50 px-4 text-[15px] font-semibold text-text-secondary transition hover:border-text-secondary/70 hover:text-text-primary disabled:opacity-40"
            >
              {isReviewProposal ? t('directive.button.cancelShort') : t('directive.button.cancel')}
            </button>
          </div>
        );
      })()}
      {receipt && (
        <div
          role="status"
          aria-label={t('directive.receipt.aria')}
          className={`mt-2 rounded border p-2 text-sm ${
            receipt.kind === 'error'
              ? 'border-red-500/45 bg-red-500/5 text-red-200'
              : receipt.kind === 'cancelled'
                ? 'border-panel-border/60 bg-panel-bg/60 text-text-secondary'
                : 'border-emerald-400/35 bg-emerald-400/8 text-emerald-100'
          }`}
        >
          {receipt.message}
        </div>
      )}
      </div>
    </section>
  );
}
