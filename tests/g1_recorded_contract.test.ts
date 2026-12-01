import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

// §6 ruling §148.2 (unanimous 5/5 in round 2, lane C s50, 2026-11-30; §149): a G1 row that replays
// hash-equal on main's code from a PR's w104 and w156 saves is main's engine from a PR-forked state.
// Neither the PR nor main owns it. It goes on G1_RECORDED, names the PR as its source, prints
// AHISTORICAL-RECORDED (PR-FORKED), is never green and never licensed, and binds the FREEZE (D3),
// not the PR's merge. Hashes, turn, operation and brigades are RECORDED, not matched: list matching
// is on cell and mode, plus the operation's corps read by who fights.
const require = createRequire(import.meta.url);
const rec = require('../tools/lib/g1_recorded.cjs');

const H64 = 'a'.repeat(64);
const H64B = 'b'.repeat(64);
const ENTRY = Object.freeze({
    cell: 'op:lopare:lopare_2', mode: 'emergent', corps: 'arbih_2nd_corps',
    source_pr: '#935', fork: 'hv5 w104 save: HVO-1993 arm on, 2nd Corps chain untouched',
    crossover: Object.freeze({
        from_w: [104, 156], at_w: 188, saves_sha256: { w104: H64, w156: H64B },
        replay_hash: '0123456789abcdef', equality: 'hash', pr_inert_after: 104,
    }),
    main_control_same_kind: true, owner_of_record: null,
    launch_turn: 166, stall_weeks: 2,
    recorded: '2026-11-30', ruling: '§148.2',
});
type Entry = Record<string, unknown>;
const withX = (patch: Record<string, unknown>): Entry => ({ ...ENTRY, crossover: { ...ENTRY.crossover, ...patch } });
const CORPS: Record<string, string> = {
    arbih_221st_mountain: 'arbih_2nd_corps',
    arbih_120th_liberation_black_swans: 'arbih_general_staff',
    arbih_3rd_corps_brigade: 'arbih_3rd_corps',
};
const corpsOf = (id: string) => CORPS[id] ?? null;
const row = (osid: string, turn: number, attacker = 'arbih_221st_mountain', extra: Record<string, unknown> = {}) => ({ osid, turn, attacker, ...extra });
const split = (rows: unknown[], mode = 'emergent', entries: Entry[] = [ENTRY]) => rec.splitG1Recorded(rows, { mode, corpsOf, entries });

describe('G1_RECORDED (§148.2, §149): main\'s engine from a PR-forked state', () => {
    it('holds HVO-1993 hv5\'s one emergent Lopare row (#943) and is frozen (entries arrive with the PR that needs them)', () => {
        expect(rec.G1_RECORDED.map((x: Entry) => `${x.mode}:${x.cell}:${x.corps}:${x.source_pr}`))
            .toEqual(['emergent:op:lopare:jablanica_2:arbih_2nd_corps:#943']);
        expect(Object.isFrozen(rec.G1_RECORDED)).toBe(true);
        expect(rec.G1_RECORDED_SCOPE_MUNICIPALITIES).toEqual(['kalesija', 'lopare', 'sekovici']);
        const [hv5] = rec.G1_RECORDED;
        // lane C s52: hv5's emergent W104 and W156 saves continued on main f177d8685's code and on hv5's
        // code all reach w188 on hv5's own emergent pin; main's emergent control (cp1) fires no G1 or
        // stopping-line row, so the PR is the owner of record and the row counts against its cap.
        expect(hv5.crossover).toEqual({
            from_w: [104, 156], at_w: 188,
            saves_sha256: {
                w104: '4da726e86a70ef142854b9d0de108601cb9ba7ee6ee248ec83034d2b44f57fcc',
                w156: '42b1666864af57938b804f56d9af6482503708e61ed0577af1e3d1ff568e4758',
            },
            replay_hash: '676ce10b9af27a1a', equality: 'hash', pr_inert_after: 104,
        });
        expect(hv5.main_control_same_kind).toBe(false);
        expect(hv5.owner_of_record).toBe('#943');
        // §155.2: launched t140 (a named per-row exception), stall 18 weeks t143-t160 with the COHA weeks counted.
        expect(hv5.launch_turn).toBe(140);
        expect(hv5.stall_weeks).toBe(18);
        expect(hv5.per_row_ruling).toMatch(/§155\.2/);
        // The capture's operation is the 2nd Corps' Osvit 2, led by the General Staff's 120th: read by who fights.
        const s = rec.splitG1Recorded([row('op:lopare:jablanica_2', 161, 'arbih_120th_liberation_black_swans', { op_corps: 'arbih_2nd_corps' })], { mode: 'emergent', corpsOf });
        expect(s.recorded).toHaveLength(1);
        expect(s.unexpected).toEqual([]);
        expect(rec.splitG1Recorded([], { mode: 'historical', corpsOf }).unused).toEqual([]);
    });

    it('a valid entry passes', () => {
        expect(rec.assertG1Recordable([ENTRY])).toEqual([ENTRY]);
    });

    it('refuses a record without a cross-over, a [156]-only record, rows-equal, and pr_inert_after other than 104', () => {
        const { crossover: _drop, ...noX } = ENTRY;
        expect(() => rec.assertG1Recordable([noX])).toThrow(/crossover/);
        expect(() => rec.assertG1Recordable([withX({ from_w: [156] })])).toThrow(/from_w/);
        expect(() => rec.assertG1Recordable([withX({ from_w: [39, 104, 156] })])).toThrow(/from_w/);
        expect(() => rec.assertG1Recordable([withX({ equality: 'rows' })])).toThrow(/rows-equal refused/);
        expect(() => rec.assertG1Recordable([withX({ pr_inert_after: 156 })])).toThrow(/pr_inert_after/);
        expect(() => rec.assertG1Recordable([withX({ replay_hash: 'xyz' })])).toThrow(/replay_hash/);
        expect(() => rec.assertG1Recordable([withX({ saves_sha256: { w104: H64 } })])).toThrow(/saves_sha256/);
        expect(() => rec.assertG1Recordable([withX({ at_w: '188' })])).toThrow(/at_w/);
    });

    it('one entry per cell and mode; the same cell in the other mode is a separate entry', () => {
        expect(() => rec.assertG1Recordable([ENTRY, { ...ENTRY, fork: 'another fork' }])).toThrow(/one entry per cell and mode/);
        expect(() => rec.assertG1Recordable([ENTRY, { ...ENTRY, mode: 'historical' }])).not.toThrow();
    });

    it('caps a PR at 3 recorded cells per mode; a fourth throws', () => {
        const cells = ['op:lopare:lopare_2', 'op:lopare:priboj_2', 'op:lopare:jablanica_2', 'op:sekovici:sekovici_2'];
        const four = cells.map((cell) => ({ ...ENTRY, cell }));
        expect(() => rec.assertG1Recordable(four.slice(0, 3))).not.toThrow();
        expect(() => rec.assertG1Recordable(four)).toThrow(/at most 3/);
        // Another PR, or the other mode, has its own count.
        expect(() => rec.assertG1Recordable([...four.slice(0, 3), { ...four[3], source_pr: '#936' }])).not.toThrow();
        expect(() => rec.assertG1Recordable([...four.slice(0, 3), { ...four[3], mode: 'historical' }])).not.toThrow();
    });

    it('§155.2: §140\'s launch-turn and stall tests bind; a pre-t160 launch needs a per-row ruling, a stall of 24+ weeks throws', () => {
        expect(rec.G1_RECORDED_LAUNCH_FLOOR).toBe(160);
        expect(rec.G1_RECORDED_STALL_REFUSED_AT).toBe(24);
        const { launch_turn: _l, ...noLaunch } = ENTRY;
        expect(() => rec.assertG1Recordable([noLaunch])).toThrow(/launch_turn/);
        const { stall_weeks: _s, ...noStall } = ENTRY;
        expect(() => rec.assertG1Recordable([noStall])).toThrow(/stall_weeks/);
        expect(() => rec.assertG1Recordable([{ ...ENTRY, stall_weeks: 24 }])).toThrow(/24 or more/);
        expect(rec.assertG1Recordable([{ ...ENTRY, stall_weeks: 23 }])).toHaveLength(1);
        expect(() => rec.assertG1Recordable([{ ...ENTRY, launch_turn: 159 }])).toThrow(/only a per-row sitting/);
        expect(() => rec.assertG1Recordable([{ ...ENTRY, launch_turn: 140, per_row_ruling: '' }])).toThrow(/per_row_ruling/);
        expect(rec.assertG1Recordable([{ ...ENTRY, launch_turn: 140, per_row_ruling: '§155.2' }])).toHaveLength(1);
        expect(rec.assertG1Recordable([{ ...ENTRY, launch_turn: 160 }])).toHaveLength(1);
    });

    it('without a same-kind main control fire, the PR must be the owner of record (machine-checked)', () => {
        expect(() => rec.assertG1Recordable([{ ...ENTRY, main_control_same_kind: false }])).toThrow(/owner_of_record/);
        expect(() => rec.assertG1Recordable([{ ...ENTRY, main_control_same_kind: false, owner_of_record: '#999' }])).toThrow(/owner_of_record/);
        expect(rec.assertG1Recordable([{ ...ENTRY, main_control_same_kind: false, owner_of_record: '#935' }])).toHaveLength(1);
        expect(() => rec.assertG1Recordable([{ ...ENTRY, main_control_same_kind: 'no' }])).toThrow(/main_control_same_kind/);
    });

    it('refuses a municipality outside Lopare, Sekovici and Kalesija, and any corps but the 2nd', () => {
        expect(() => rec.assertG1Recordable([{ ...ENTRY, cell: 'op:zvornik:kula_grad' }])).toThrow(/scope/);
        expect(() => rec.assertG1Recordable([{ ...ENTRY, corps: 'arbih_3rd_corps' }])).toThrow(/corps/);
        expect(() => rec.assertG1Recordable([{ ...ENTRY, source_pr: '935' }])).toThrow(/source_pr/);
        expect(() => rec.assertG1Recordable([{ ...ENTRY, recorded: '30 Nov' }])).toThrow(/recorded/);
        expect(() => rec.assertG1Recordable([{ ...ENTRY, ruling: '' }])).toThrow(/ruling/);
        expect(() => rec.assertG1Recordable([{ ...ENTRY, mode: 'live' }])).toThrow(/mode/);
    });

    it('a matched row is recorded, never green; another cell or mode stays unexpected; hashes and turn are not matched', () => {
        const s = split([row('op:lopare:lopare_2', 174)]);
        expect(s.recorded).toHaveLength(1);
        expect(s.recorded[0].entry).toBe(ENTRY);
        expect(s.unexpected).toEqual([]);
        expect(s).not.toHaveProperty('green');
        expect(s).not.toHaveProperty('pass');
        // Any turn from t160 matches (the turn is recorded, not matched).
        expect(split([row('op:lopare:lopare_2', 187)]).recorded).toHaveLength(1);
        const other = split([row('op:lopare:priboj_2', 175)]);
        expect(other.recorded).toEqual([]);
        expect(other.unexpected).toHaveLength(1);
        expect(other.unused).toEqual([ENTRY]);
        expect(split([row('op:lopare:lopare_2', 174)], 'historical').unexpected).toHaveLength(1);
        // One capture per entry: a retake of the same cell is unexpected.
        const twice = split([row('op:lopare:lopare_2', 174), row('op:lopare:lopare_2', 180)]);
        expect(twice.recorded).toHaveLength(1);
        expect(twice.unexpected).toHaveLength(1);
    });

    it('reads the operation by who fights: a General Staff brigade in a 2nd Corps operation matches; otherwise the attacker\'s corps', () => {
        const gs = 'arbih_120th_liberation_black_swans';
        expect(split([row('op:lopare:lopare_2', 174, gs, { op_corps: 'arbih_2nd_corps' })]).recorded).toHaveLength(1);
        expect(split([row('op:lopare:lopare_2', 174, gs)]).unexpected).toHaveLength(1);
        // op_corps wins over the attacker's corps: a 2nd Corps brigade in a 3rd Corps operation does not match.
        expect(split([row('op:lopare:lopare_2', 174, 'arbih_221st_mountain', { op_corps: 'arbih_3rd_corps' })]).unexpected).toHaveLength(1);
        expect(split([row('op:lopare:lopare_2', 174, 'arbih_3rd_corps_brigade')]).unexpected).toHaveLength(1);
    });

    it('a pre-t160 row is not a G1 row: it throws', () => {
        expect(() => split([row('op:lopare:lopare_2', 159)])).toThrow(/unexpected pre-t160 row/);
        expect(() => split([row('op:lopare:lopare_2', 123)], 'emergent', [])).toThrow(/unexpected pre-t160 row/);
    });

    it('the operation corps of a capture is the single corps behind its operation ids', () => {
        expect(rec.operationCorpsOf(['arbih_2nd_corps:Sjena 2:t168'])).toBe('arbih_2nd_corps');
        expect(rec.operationCorpsOf(['arbih_2nd_corps:A:t1', 'arbih_2nd_corps:B:t2'])).toBe('arbih_2nd_corps');
        expect(rec.operationCorpsOf(['arbih_2nd_corps:A:t1', 'arbih_3rd_corps:B:t2'])).toBeNull();
        expect(rec.operationCorpsOf([])).toBeNull();
        expect(rec.operationCorpsOf(undefined)).toBeNull();
    });

    it('verify_checkpoints runs the still-unexpected G1 rows through G1_RECORDED, never prints a recorded row as PASS, and does not fail on it', () => {
        const src = readFileSync(new URL('../tools/verify_checkpoints.cjs', import.meta.url), 'utf8');
        expect(src).toMatch(/require\('\.\/lib\/g1_recorded\.cjs'\)/);
        expect(src).toMatch(/const g1Rec = splitG1Recorded\(g1\.unexpected\.map\(withOpCorps\), \{ mode: farzMode, corpsOf \}\);/);
        expect(src).toMatch(/if \(g1Rec\.unexpected\.length > 0\) \{\s*farzGateBroken\+\+;/);
        const line = src.split('\n').find((l) => l.includes('AHISTORICAL-RECORDED (PR-FORKED) t$'));
        expect(line).toBeDefined();
        expect(line).toMatch(/source \$\{r\.entry\.source_pr\}, fork \$\{r\.entry\.fork\}, ruling \$\{r\.entry\.ruling\}; NOT green, binds the freeze \(D3\)/);
        expect(line).not.toMatch(/PASS|farzGateBroken/);
        expect(src).toMatch(/G1 AHISTORICAL-RECORDED: \$\{g1Rec\.recorded\.length\} cell\(s\); G1 is NOT green\./);
        expect(src).toMatch(/G1_RECORDED entry \$\{x\.cell\}[^\n]*unused/);
        // The PASS line is printed only when there is no late ARBiH capture at all.
        expect(src).toMatch(/if \(eastRows\.length === 0\) console\.log\([^\n]*\*\* PASS \*\*`\);/);
    });
});
