import { describe, expect, it } from 'vitest';
import { factionArmyHeaders } from '../../src/ui/map/components/ops_modal/types';

describe('ops modal order headers follow the date', () => {
    it('names the Croatian Community before 28 August 1993 and the Croatian Republic from that day', () => {
        expect(factionArmyHeaders('HRHB', '1992-04-06').republic).toBe('HRVATSKA ZAJEDNICA HERCEG-BOSNA');
        expect(factionArmyHeaders('HRHB', '1993-08-27').republic).toBe('HRVATSKA ZAJEDNICA HERCEG-BOSNA');
        expect(factionArmyHeaders('HRHB', '1993-08-28').republic).toBe('HRVATSKA REPUBLIKA HERCEG-BOSNA');
        expect(factionArmyHeaders('HRHB', '1994-03-01').army).toBe('HRVATSKO VIJEĆE OBRANE');
    });

    it('leaves the other factions and an unknown date unchanged', () => {
        expect(factionArmyHeaders('RS', '1992-04-06').republic).toBe('REPUBLIKA SRPSKA');
        expect(factionArmyHeaders('RBiH', '1992-04-06').republic).toBe('REPUBLIKA BOSNA I HERCEGOVINA');
        expect(factionArmyHeaders('HRHB', '').republic).toBe('HRVATSKA REPUBLIKA HERCEG-BOSNA');
    });
});
