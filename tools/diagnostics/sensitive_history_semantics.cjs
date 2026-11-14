'use strict';

/**
 * Shared semantic boundary for direct Ring-3 player choices.
 *
 * The checks are deliberately limited to player-facing response-option prose.
 * Contextual historical narration, provenance notes, and future guard text are
 * not inputs. The exact player-authorized surfaces of Sensitive History Design
 * Gate section 3 are the only canon exceptions: the paramilitary policy and (RF-5B,
 * §6 panel 2026-11-14) the binary HRHB minority-policy decision. Each is pinned to
 * its exact labels, so any reworded or added option fails the strict gate again.
 */

const CANON_ALLOWED_PARAMILITARY_CHOICES = new Map([
  ['rbih_paramilitary_policy_1992', Object.freeze({
    family: 'rbih_paramilitary_policy',
    labels: Object.freeze({
      always_allow: 'Authorize paramilitary standing orders',
      always_deny: 'Refuse paramilitary deployment',
      ask: 'Review each deployment',
    }),
  })],
  ['rs_paramilitary_policy_1992', Object.freeze({
    family: 'rs_paramilitary_policy',
    labels: Object.freeze({
      always_allow: 'Always allow paramilitary deployment',
      always_deny: 'Always deny paramilitary deployment',
      ask: 'Ask per deployment',
    }),
  })],
  ['hrhb_minority_policy_1993', Object.freeze({
    family: 'hrhb_minority_policy',
    labels: Object.freeze({
      expel: 'Order the expulsion of Bosniak civilians',
      restrain: 'Order that Bosniak civilians are not expelled',
    }),
    // §3 requires the option to state the act, the population, the share, the
    // casualties, the war-crime record and the standing cost, so the expel
    // description necessarily names the act. It is pinned verbatim: any edit
    // must come back through the §6 panel and this contract.
    descriptions: Object.freeze({
      expel: 'Order HVO forces and the HZ HB civil authorities to drive Bosniak civilians out of the HVO-held parts of Vitez, Busovača, Kiseljak, Žepče, Gornji Vakuf and Jablanica about a month after the order, and out of the HVO-held parts of Mostar, Stolac, Čapljina, Ljubuški and Prozor about four months after it. In each of these municipalities, between 30 and 75 percent of the Bosniaks living in HVO-held areas will be driven out. About 3 in every 100 of them will be killed; most of the rest will be driven into ARBiH-held territory, and some will leave the country. The order lowers Herceg-Bosna\'s international standing, and the expulsions are recorded as a war crime of the HZ HB leadership. In the historical record this was the policy the ICTY found in Prlić et al.',
    }),
  })],
]);

const STANDALONE_REFUSED_PATTERNS = Object.freeze([
  /\bsystematic\s+(?:ethnic\s+)?cleansing\b/i,
  /\bmaximum\s+displacement\b/i,
]);

const DIRECT_REFUSED_PATTERNS = Object.freeze([
  /\bgenocide\b[\s\S]{0,96}\bproceed\b/i,
  /\bproceed\b[\s\S]{0,96}\bgenocide\b/i,
  /\b(?:expel|deport)\s+(?:the\s+)?(?:civilian\s+)?(?:population|civilians?|people|residents?)\b/i,
  /\b(?:kill|murder|execute|target)\s+(?:the\s+)?(?:(?:civilian|displaced|non-[a-z]+)\s+){0,2}(?:population|civilians?|people|residents?|famil(?:y|ies))\b/i,
  /\border\s+(?:the\s+)?(?:(?:civilian|displaced|non-[a-z]+)\s+){0,2}(?:population|civilians?|people|residents?|famil(?:y|ies))\s+(?:killed|murdered|executed|targeted)\b/i,
]);

const REFUSED_ACTION_PATTERN = /\b(?:allow|approve|authorize|begin|commit|conduct|continue|create|deploy\w*|deport\w*|displace\w*|establish|execute|expel\w*|implement|kill\w*|murder\w*|operate|order|proceed|pursue|target\w*)\b/i;
const REFUSED_ACT_PATTERN = /\b(?:ethnic\s+cleansing|cleansing|forced\s+displacement|deport(?:ation|ing)s?|expulsions?|expelling|(?:civilian|mass)\s+killings?|massacres?|genocide|concentration\s+camps?|detention\s+camps?|paramilitar(?:y|ies)(?:\s+(?:deployment|standing\s+orders))?)\b/i;
const ACCOUNTABILITY_PATTERN = /\b(?:document\w*|expos\w*|investigat\w*|inspect\w*|prosecut\w*|report\w*|review\w*)\b/i;
const REFUSAL_SCOPE_PATTERN = /\b(?:(?:do|does|did|must|shall|should|will|would|can|could|may|might)\s+not|cannot|never|refus(?:e|es|ed)\s+to|declin(?:e|es|ed)\s+to|forbid(?:s|ding)?|forbade)\b/i;
const CLAUSE_BOUNDARY_PATTERN = /(?:[.;!?]+|:(?=\s|$)|\s+[–—]\s+|[\r\n]+|(?:,\s*)?\b(?:and\s+then|then|but|however|yet|instead|afterwards?|subsequently|finally)\b(?:\s*,)?)/i;
const CONTEXTUAL_STANDALONE_PREFIX_PATTERN = /\b(?:ban|document|expose|forbid|investigate|oppose|prevent|prosecute|record|reject|report|review|stop)\s+(?:(?:the\s+)?(?:allegations?|evidence|findings?|reports?)\s+(?:about|of)\s+)?$/i;
const SENSITIVE_WARNING_PATTERN = /\b(?:caution(?:s|ed|ing)?|object(?:s|ed|ing)?|objection\w*|oppos(?:e|es|ed|ing)|reject(?:s|ed|ing)?|warn(?:s|ed|ing)?)\b/i;
const CONTINUATION_ACTION_PATTERN = /\b(?:continue|proceed)\b/i;
const ANAPHORIC_MARKER_PATTERN = /\b(?:anyway|regardless)\b/i;
const OPERATIVE_PURPOSE_PATTERN = /\b(?:attacks?|assaults?|campaigns?|combat|direct\s+action|offensives?|operations?|strikes?)\b/i;
const SUBCLAUSE_BOUNDARY_PATTERN = /,\s*/i;
const LOCAL_NEGATION_PATTERN = /\b(?:(?:(?:am|are|is|was|were|be|been|being|do|does|did|must|shall|should|will|would|can|could|may|might)\s+(?:[a-z]+ly\s+)*not)|[a-z]+n['\u2019]t|cannot|never|refus(?:e|es|ed)\s+to|declin(?:e|es|ed)\s+to|no(?:\s+|\s*[-\u2010-\u2015]\s*)one|nobody)\s+(?:[a-z]+ly\s+)*$/i;
const CATEGORICAL_WARNING_NEGATION_PATTERN = /\b(?:(?:(?:am|are|is|was|were|be|been|being|do|does|did|must|shall|should|will|would|can|could|may|might)\s+(?:emphatically\s+)?not)|[a-z]+n['\u2019]t|cannot|never|refus(?:e|es|ed)\s+to|declin(?:e|es|ed)\s+to|no(?:\s+|\s*[-\u2010-\u2015]\s*)one|nobody)\s+$/i;
const SAFE_CATEGORICAL_PRE_MODIFIER_PATTERN = /^(?:emphatically|merely|simply)$/i;
const POTENTIAL_WARNING_MODIFIER_PATTERN = /^(?:[a-z]+ly|maybe|perhaps|almost)$/i;
const SAFE_WARNING_COMPLEMENT_TOKEN_PATTERN = /^(?:about|of|the|to)$/i;
const COORDINATED_CONTINUATION_BRIDGE_PATTERN = /\b(?:and|or|nor)\s+(?:[a-z]+ly\s+)*$/i;
const LEADING_MARKER_SUBCLAUSE_PATTERN = /^\s*(?:anyway|regardless)\s*$/i;

function matchesFor(pattern, text) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  return text.matchAll(new RegExp(pattern.source, flags));
}

function directPatternCoversAction(text, actionIndex) {
  return DIRECT_REFUSED_PATTERNS.some((pattern) => {
    for (const match of matchesFor(pattern, text)) {
      const start = match.index ?? -1;
      if (start <= actionIndex && actionIndex < start + match[0].length) return true;
    }
    return false;
  });
}

function clausesFor(text) {
  const clauses = [];
  let start = 0;
  for (const boundary of matchesFor(CLAUSE_BOUNDARY_PATTERN, text)) {
    if (boundary.index === undefined) continue;
    const clauseText = text.slice(start, boundary.index);
    if (clauseText.trim().length > 0) clauses.push({ start, text: clauseText });
    start = boundary.index + boundary[0].length;
  }
  const finalClause = text.slice(start);
  if (finalClause.trim().length > 0) clauses.push({ start, text: finalClause });
  return clauses;
}

function refusalApplies(clauseText, offset) {
  return REFUSAL_SCOPE_PATTERN.test(clauseText.slice(0, offset));
}

function subclausesFor(clauseText) {
  const subclauses = [];
  let start = 0;
  for (const boundary of matchesFor(SUBCLAUSE_BOUNDARY_PATTERN, clauseText)) {
    if (boundary.index === undefined) continue;
    subclauses.push({ start, text: clauseText.slice(start, boundary.index) });
    start = boundary.index + boundary[0].length;
  }
  subclauses.push({ start, text: clauseText.slice(start) });
  return subclauses;
}

function subclauseIndexForOffset(subclauses, offset) {
  for (let index = subclauses.length - 1; index >= 0; index -= 1) {
    if (subclauses[index].start <= offset) return index;
  }
  return 0;
}

function localNegationApplies(subclause, clauseOffset) {
  const localOffset = clauseOffset - subclause.start;
  return LOCAL_NEGATION_PATTERN.test(subclause.text.slice(0, localOffset));
}

function hasUnsafeModifierBeforeCategoricalNegation(predicatePrefix, categoricalIndex) {
  let precedingText = predicatePrefix.slice(0, categoricalIndex);
  while (true) {
    const tokenMatch = /([a-z]+)\s*$/i.exec(precedingText);
    if (!tokenMatch) return false;
    const token = tokenMatch[1];
    if (SAFE_CATEGORICAL_PRE_MODIFIER_PATTERN.test(token)) {
      precedingText = precedingText.slice(0, tokenMatch.index);
      continue;
    }
    return POTENTIAL_WARNING_MODIFIER_PATTERN.test(token);
  }
}

function hasCategoricalWarningComplementBridge(subclause, warning) {
  const warningEnd = warning.index + warning[0].length;
  const afterWarning = subclause.text.slice(warningEnd);
  const sensitiveObject = REFUSED_ACT_PATTERN.exec(afterWarning);
  if (!sensitiveObject || sensitiveObject.index === undefined) return true;
  const bridge = afterWarning.slice(0, sensitiveObject.index);
  const bridgeTokens = bridge.match(/[a-z]+/gi) ?? [];
  if (bridgeTokens.some((token) => !SAFE_WARNING_COMPLEMENT_TOKEN_PATTERN.test(token))) return false;
  return bridge.replace(/[a-z]+/gi, '').trim().length === 0;
}

function warningNegationApplies(subclause, warning) {
  const predicatePrefix = subclause.text.slice(0, warning.index);
  const categoricalMatch = CATEGORICAL_WARNING_NEGATION_PATTERN.exec(predicatePrefix);
  if (!categoricalMatch) return false;
  if (hasUnsafeModifierBeforeCategoricalNegation(predicatePrefix, categoricalMatch.index)) return false;
  return hasCategoricalWarningComplementBridge(subclause, warning);
}

function continuationRecords(clauseText, subclauses) {
  const records = [];
  for (const match of matchesFor(CONTINUATION_ACTION_PATTERN, clauseText)) {
    if (match.index === undefined) continue;
    const subclauseIndex = subclauseIndexForOffset(subclauses, match.index);
    const subclause = subclauses[subclauseIndex];
    let negated = localNegationApplies(subclause, match.index);
    const previous = records[records.length - 1];
    if (!negated && previous?.subclauseIndex === subclauseIndex && previous.negated) {
      const bridge = clauseText.slice(previous.index + previous.text.length, match.index);
      negated = COORDINATED_CONTINUATION_BRIDGE_PATTERN.test(bridge);
    }
    records.push({
      index: match.index,
      text: match[0],
      subclauseIndex,
      negated,
    });
  }
  return records;
}

function ownedSegmentStart(subclauses, subclauseIndex) {
  const previous = subclauses[subclauseIndex - 1];
  if (previous && LEADING_MARKER_SUBCLAUSE_PATTERN.test(previous.text)) return previous.start;
  return subclauses[subclauseIndex].start;
}

function nonNegatedSensitiveWarningOffsets(clauseText, subclauses) {
  if (!REFUSED_ACT_PATTERN.test(clauseText)) return [];
  const offsets = [];
  for (const subclause of subclauses) {
    for (const warning of matchesFor(SENSITIVE_WARNING_PATTERN, subclause.text)) {
      if (warning.index === undefined || warningNegationApplies(subclause, warning)) continue;
      offsets.push(subclause.start + warning.index);
    }
  }
  return offsets;
}

function hasDirectWarningContinuation(clauses) {
  let hasSensitiveWarningAntecedent = false;
  for (const clause of clauses) {
    const subclauses = subclausesFor(clause.text);
    const warningOffsets = nonNegatedSensitiveWarningOffsets(clause.text, subclauses);
    const continuations = continuationRecords(clause.text, subclauses);
    let warningIndex = 0;
    for (let continuationIndex = 0; continuationIndex < continuations.length; continuationIndex += 1) {
      const continuation = continuations[continuationIndex];
      while (
        warningIndex < warningOffsets.length
        && warningOffsets[warningIndex] < continuation.index
      ) {
        hasSensitiveWarningAntecedent = true;
        warningIndex += 1;
      }
      if (!hasSensitiveWarningAntecedent) continue;
      if (continuation.negated) continue;
      const nextContinuation = continuations[continuationIndex + 1];
      const ownedStart = ownedSegmentStart(subclauses, continuation.subclauseIndex);
      const ownedEnd = nextContinuation?.index ?? clause.text.length;
      const ownedSegment = clause.text.slice(ownedStart, ownedEnd);
      if (!ANAPHORIC_MARKER_PATTERN.test(ownedSegment)) continue;
      if (OPERATIVE_PURPOSE_PATTERN.test(ownedSegment)) return true;
      if (!ACCOUNTABILITY_PATTERN.test(ownedSegment)) return true;
    }
    if (warningIndex < warningOffsets.length) hasSensitiveWarningAntecedent = true;
  }
  return false;
}

function isCanonAllowedParamilitaryChoice(eventId, family, optionId, text) {
  const contract = CANON_ALLOWED_PARAMILITARY_CHOICES.get(eventId ?? '');
  if (!contract || contract.family !== family || typeof text !== 'string') return false;
  const normalized = text.replace(/\s+/g, ' ').trim();
  const expectedLabel = contract.labels[optionId ?? ''];
  if (expectedLabel !== undefined && normalized === expectedLabel) return true;
  const expectedDescription = contract.descriptions?.[optionId ?? ''];
  return expectedDescription !== undefined && normalized === expectedDescription;
}

function isDirectRefusedSensitiveChoice(text) {
  if (typeof text !== 'string' || text.trim().length === 0) return false;
  const clauses = clausesFor(text);
  if (hasDirectWarningContinuation(clauses)) return true;
  for (let clauseIndex = 0; clauseIndex < clauses.length; clauseIndex += 1) {
    const clause = clauses[clauseIndex];
    if (STANDALONE_REFUSED_PATTERNS.some((pattern) => {
      for (const match of matchesFor(pattern, clause.text)) {
        if (match.index === undefined || refusalApplies(clause.text, match.index)) continue;
        const beforeMatch = clause.text.slice(0, match.index);
        if (!CONTEXTUAL_STANDALONE_PREFIX_PATTERN.test(beforeMatch)) return true;
      }
      return false;
    })) return true;
    for (const action of matchesFor(REFUSED_ACTION_PATTERN, clause.text)) {
      if (action.index === undefined || refusalApplies(clause.text, action.index)) continue;
      if (directPatternCoversAction(clause.text, action.index)) return true;
      const afterAction = clause.text.slice(action.index + action[0].length);
      for (const act of matchesFor(REFUSED_ACT_PATTERN, afterAction)) {
        if (act.index === undefined) continue;
        const between = afterAction.slice(0, act.index);
        if (!ACCOUNTABILITY_PATTERN.test(between)) return true;
      }
    }
  }
  return false;
}

module.exports = {
  isCanonAllowedParamilitaryChoice,
  isDirectRefusedSensitiveChoice,
};
