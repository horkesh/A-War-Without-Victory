#!/usr/bin/env node
const { readdirSync, readFileSync } = require('fs');
const { join, resolve } = require('path');

const FACTIONS = ['RBiH', 'RS', 'HRHB'];
const EVENTS_DIR = resolve(__dirname, '..', '..', 'data', 'scenarios', 'events');
const RESIDUAL_CLASSIFICATIONS = new Map([
  [
    'war_1993.json|visit_to_front_rs|visit_press_rs|RBiH',
    {
      bucket: 'blocked-sensitive',
      reason: 'RS press visit risks unsupported disclosure/propaganda framing from the current row.',
    },
  ],
  [
    'war_1993.json|visit_to_front_rs|visit_press_rs|HRHB',
    {
      bucket: 'blocked-sensitive',
      reason: 'RS press visit risks unsupported disclosure/propaganda framing from the current row.',
    },
  ],
  [
    'war_1993.json|visit_to_front_hrhb|visit_press_hrhb|RBiH',
    {
      bucket: 'blocked-sensitive',
      reason: 'HRHB press visit risks unsupported detention/blockade implications from the current row.',
    },
  ],
  [
    'war_1993.json|visit_to_front_hrhb|visit_press_hrhb|RS',
    {
      bucket: 'blocked-sensitive',
      reason: 'HRHB press visit risks unsupported detention/blockade implications from the current row.',
    },
  ],
  // RB5 (2026-11-23): the halt card is an internal HRHB staff order. The other sides learn of the
  // policy only through the waves themselves (displacement record), never by a notification that
  // would disclose the answer or credit a halt.
  ...['no_halt', 'order_halt'].flatMap((response) => ['RBiH', 'RS'].map((recipient) => [
    `war_1993.json|hrhb_minority_policy_1993|${response}|${recipient}`,
    {
      bucket: 'blocked-sensitive',
      reason: 'Internal HRHB staff order on the expulsion policy; other sides see only the waves, never the answer.',
    },
  ])),
  // content-hvo-war-1 (2026-12-11): the four onset stand-off cards are command decisions (attack or hold
  // back). As with the halt card, the other sides learn the answer only from the fighting or its absence,
  // never from a notification that would disclose the order or credit a restraint.
  ...[
    ['war_1992.json', 'hvo_arbih_tensions_rise_1992__onset', ['order_attack', 'hold_back'], ['RBiH', 'RS']],
    ['war_1992.json', 'ahmici_roadblock_1992', ['hold_roadblock', 'let_column_through'], ['RS', 'HRHB']],
    ['war_1993.json', 'gv_attack_1993', ['order_attack', 'hold_back'], ['RBiH', 'RS']],
    ['war_1993.json', 'busovaca_attack_1993', ['order_attack', 'hold_back'], ['RBiH', 'RS']],
  ].flatMap(([file, eventId, responses, recipients]) => responses.flatMap((response) => recipients.map((recipient) => [
    `${file}|${eventId}|${response}|${recipient}`,
    {
      bucket: 'blocked-sensitive',
      reason: 'Onset stand-off command decision; other sides see only the fighting or its absence, never the order.',
    },
  ]))),
]);

function isNonEmptyText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function loadWarEventFiles() {
  return readdirSync(EVENTS_DIR)
    .filter((name) => /^war_\d{4}\.json$/.test(name))
    .sort((a, b) => a.localeCompare(b, 'en'))
    .map((file) => ({
      file,
      events: JSON.parse(readFileSync(join(EVENTS_DIR, file), 'utf8')),
    }));
}

function classifyResidual(file, eventId, response, recipient) {
  return RESIDUAL_CLASSIFICATIONS.get(`${file}|${eventId}|${response}|${recipient}`) ?? null;
}

function collectResiduals() {
  const rows = [];

  for (const { file, events } of loadWarEventFiles()) {
    for (const event of events) {
      if (!event || event.requires_player_response !== true || !Array.isArray(event.response_options)) {
        continue;
      }

      const source = event.responding_faction;
      if (!FACTIONS.includes(source)) {
        continue;
      }

      const expectedRecipients = FACTIONS.filter((faction) => faction !== source);
      const missing = [];

      for (const response of event.response_options) {
        if (!response || typeof response.id !== 'string') {
          continue;
        }

        const byRecipient = event.notifications_to_other_factions?.[response.id] ?? {};
        for (const recipient of expectedRecipients) {
          const notification = byRecipient[recipient];
          if (!notification || !isNonEmptyText(notification.headline) || !isNonEmptyText(notification.body)) {
            const classification = classifyResidual(file, event.id, response.id, recipient);
            missing.push({
              response: response.id,
              recipient,
              ...(classification
                ? { bucket: classification.bucket, reason: classification.reason }
                : { bucket: 'unclassified' }),
            });
          }
        }
      }

      if (missing.length > 0) {
        rows.push({
          file,
          event: event.id,
          source,
          missing_blocks: missing.length,
          missing,
        });
      }
    }
  }

  return rows;
}

function main() {
  const asJson = process.argv.includes('--json');
  const rows = collectResiduals();
  const classifiedBlocks = rows.reduce(
    (sum, row) => sum + row.missing.filter((entry) => entry.bucket !== 'unclassified').length,
    0,
  );
  const unclassifiedBlocks = rows.reduce(
    (sum, row) => sum + row.missing.filter((entry) => entry.bucket === 'unclassified').length,
    0,
  );
  const payload = {
    rows: rows.length,
    missing_blocks: rows.reduce((sum, row) => sum + row.missing_blocks, 0),
    classified_blocks: classifiedBlocks,
    unclassified_blocks: unclassifiedBlocks,
    residuals: rows,
  };

  if (asJson) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return;
  }

  console.log(`Event notification residuals: ${payload.rows} rows / ${payload.missing_blocks} recipient blocks`);
  console.log(`Classified residual blocks: ${payload.classified_blocks}; unclassified residual blocks: ${payload.unclassified_blocks}`);
  for (const row of rows) {
    const missing = row.missing.map((entry) => `${entry.response}->${entry.recipient} (${entry.bucket})`).join(', ');
    console.log(`- ${row.file} ${row.event} (${row.source}): ${row.missing_blocks} [${missing}]`);
  }
}

if (require.main === module) {
  main();
}

module.exports = { collectResiduals };
