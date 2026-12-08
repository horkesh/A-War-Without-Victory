import { afterEach, describe, expect, it, vi } from 'vitest';
import { emitAdmissionReceipt, isAdmissionReceiptEnabled } from '../src/sim/combat/admission_receipt_debug.js';

// Rulings §439.3(5): the admission receipt is log-only and env-gated.
describe('admission receipt (log-only, env-gated)', () => {
    const saved = process.env.AWWV_DEBUG_ADMISSION_RECEIPT;
    afterEach(() => {
        if (saved === undefined) delete process.env.AWWV_DEBUG_ADMISSION_RECEIPT;
        else process.env.AWWV_DEBUG_ADMISSION_RECEIPT = saved;
        vi.restoreAllMocks();
    });

    it('is inert when the env var is unset or 0', () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        delete process.env.AWWV_DEBUG_ADMISSION_RECEIPT;
        expect(isAdmissionReceiptEnabled()).toBe(false);
        emitAdmissionReceipt(40, ['b'], ['b']);
        process.env.AWWV_DEBUG_ADMISSION_RECEIPT = '0';
        expect(isAdmissionReceiptEnabled()).toBe(false);
        emitAdmissionReceipt(40, ['b'], ['b']);
        expect(log).not.toHaveBeenCalled();
    });

    it('emits one sorted line per call when set, and does not mutate its inputs', () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        process.env.AWWV_DEBUG_ADMISSION_RECEIPT = '1';
        const cancelled = ['rs_z', 'rs_a'];
        const admitted = ['rs_z'];
        emitAdmissionReceipt(40, cancelled, admitted);
        expect(log).toHaveBeenCalledTimes(1);
        expect(log.mock.calls[0][0]).toBe(
            'ADMISSION_RECEIPT {"turn":40,"cancelled":["rs_a","rs_z"],"admitted":["rs_z"]}',
        );
        expect(cancelled).toEqual(['rs_z', 'rs_a']);
    });
});
