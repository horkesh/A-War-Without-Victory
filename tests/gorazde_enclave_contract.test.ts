/**
 * Gorazde enclave defender availability contract.
 * Ensures the early-war Gorazde brigades are available from turn 0 (the 843rd from week 8),
 * preventing the enclave collapse discovered in the n1325 Drina coupling audit.
 */

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

const OOB_PATH = path.resolve(__dirname, '../data/source/oob_brigades.json');

interface OobBrigade {
    id: string;
    faction: string;
    corps: string;
    home_osid: string;
    home_mun?: string;
    available_from: number;
    mandatory?: boolean;
    tags?: string[];
    initial_personnel?: number;
}

const GORAZDE_EARLY_BRIGADES = [
    'arbih_801st_light',
    'arbih_802nd_light',
    'arbih_808th_liberation',
    'arbih_843rd_light',
    'arbih_851st_vitezka_liberation',
];

describe('Gorazde enclave defender contract', () => {
    const oob: OobBrigade[] = JSON.parse(fs.readFileSync(OOB_PATH, 'utf8'));

    it('all 5 early-war Gorazde brigades exist in OOB', () => {
        for (const id of GORAZDE_EARLY_BRIGADES) {
            const found = oob.find(b => b.id === id);
            expect(found, `${id} missing from OOB`).toBeDefined();
        }
    });

    // The 843rd (displaced from Cajnice) is dated to week 8 by calib2 (UNVERIFIED, historian
    // judgment on BB1 p.187; strictly sourced alternative week 62, BB2 p.409). Measured
    // 2026-12-05: the Gorazde enclave guard holds with it absent at t0 (12 live branches + headless 40w).
    // The 808th is dated to week 9 by calib2 p3: calibration assumption (owner directive
    // 2026-11-05), not a sourced roster (ruling §230); its t0 placement came from the Oct 1995 OOB only.
    const DATED_GORAZDE_BRIGADES: Record<string, number> = { arbih_843rd_light: 8, arbih_808th_liberation: 9 };

    it('the Gorazde brigades are available from turn 0, except the dated 843rd and 808th', () => {
        for (const id of GORAZDE_EARLY_BRIGADES) {
            const bde = oob.find(b => b.id === id)!;
            const expected = DATED_GORAZDE_BRIGADES[id] ?? 0;
            expect(bde.available_from, `${id} available_from should be ${expected}`).toBe(expected);
        }
    });

    it('all 5 Gorazde brigades have enclave tag', () => {
        for (const id of GORAZDE_EARLY_BRIGADES) {
            const bde = oob.find(b => b.id === id)!;
            expect(bde.tags, `${id} missing tags`).toBeDefined();
            expect(bde.tags, `${id} missing enclave tag`).toContain('enclave');
        }
    });

    it('all 5 Gorazde brigades are mandatory', () => {
        for (const id of GORAZDE_EARLY_BRIGADES) {
            const bde = oob.find(b => b.id === id)!;
            expect(bde.mandatory, `${id} should be mandatory`).toBe(true);
        }
    });

    it('fields the full enclave infantry establishment needed for the 1992 counteroffensive', () => {
        for (const id of GORAZDE_EARLY_BRIGADES) {
            const bde = oob.find(b => b.id === id)!;
            expect(bde.initial_personnel, `${id} should field its 1,100-man enclave establishment`).toBe(1100);
        }
    });

    it('all 5 Gorazde brigades have home_osid in gorazde municipality', () => {
        for (const id of GORAZDE_EARLY_BRIGADES) {
            const bde = oob.find(b => b.id === id)!;
            expect(bde.home_osid, `${id} home_osid should be in gorazde`).toContain(':gorazde:');
        }
    });

    it('rastosnica_2 starts RBiH in the canonical 188w scenario', () => {
        const scenarioPath = path.resolve(__dirname, '../data/scenarios/apr1992_definitive_188w.json');
        const scenario = JSON.parse(fs.readFileSync(scenarioPath, 'utf8'));
        const ctrl = scenario.osid_control_overrides?.['op:zvornik:rastosnica_2'];
        expect(ctrl, 'rastosnica_2 should start RBiH').toBe('RBiH');
    });
});
