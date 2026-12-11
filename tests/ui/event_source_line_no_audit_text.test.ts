/**
 * OS-3 (2026-12-11): the event source line is player-visible, so it must never carry audit notes.
 *
 * `resolveEventSourceLine` shows the first source candidate free of developer text
 * (`localizations.<locale>.source_note`, `localizations.en.source_note`, `source_note`,
 * `historical_source`, `source`). Audit notes such as "(the earlier cite: ...)", "paragraph not
 * verified" or "(not verified)" are not developer terms, so an audit note left in a clean
 * source_note becomes the line the player reads. None show today; this guard keeps it that way.
 */

import { describe, expect, it } from 'vitest';

import { loadEventDefinitionsFromDir } from '../../src/sim/events/event_loader.js';
import { resolveEventSourceLine } from '../../src/ui/map/data/eventDisplayCopy';

const AUDIT_TEXT = /\(the earlier cite|earlier cite|paragraph not verified|not verified|removed from the player source line|audit 20\d\d/i;
const LOCALES = ['en', 'bcs'] as const;

const EVENTS = loadEventDefinitionsFromDir(0, 'data/scenarios/events');

describe('OS-3: player-visible event source lines carry no audit notes', () => {
    it('loads the full event catalogue', () => {
        expect(EVENTS.length).toBeGreaterThan(100);
    });

    for (const locale of LOCALES) {
        it(`no ${locale} source line carries an audit note`, () => {
            const offenders = EVENTS.flatMap((def) => {
                const line = resolveEventSourceLine(def, locale);
                return line !== null && AUDIT_TEXT.test(line) ? [`${def.id} [${locale}]: ${line}`] : [];
            });
            expect(offenders, offenders.join('\n')).toEqual([]);
        });
    }
});
