import { describe, expect, it } from 'vitest';
import { nextSetupStep, SETUP_KEYS, type SetupFacts, setupProgress, type SetupState, setupSteps } from './setup';

const EMPTY: SetupFacts = {
  country: 'CH', legalName: 'Ferme', address: null, postalCode: null, city: null, vatRegistered: true, vatNumber: null, siren: null, iban: null,
  orderCutoffDaysBefore: 1, orderCutoffHour: 12, harvestLeadDays: 0, members: 1, varieties: 0, varietiesEstimated: 0, consumables: 0,
  seedLots: 0, varietiesWithoutLot: 0, levels: 0, products: 0, varietiesWithoutProduct: 0, priceLists: 0, productsWithoutPrice: 0,
  customers: 0, customersWithoutPriceList: 0, customersNotLocated: 0, depot: false, checklists: 0, costs: false, brevoKey: false,
  mailSender: false, controllers: 0, wiredLevels: 0,
};
const steps = (f: Partial<SetupFacts> = {}, s: SetupState['steps'] = {}) => setupSteps({ ...EMPTY, ...f }, { steps: s });
const get = (list: ReturnType<typeof steps>, key: string) => list.find((x) => x.key === key)!;

describe('configuration guidée', () => {
  it('ferme vide : tout est à faire, dans l’ordre des clés', () => {
    const list = steps();
    expect(list.map((s) => s.key)).toEqual([...SETUP_KEYS]);
    expect(list.every((s) => s.status === 'todo')).toBe(true);
    expect(nextSetupStep(list)).toBe('farm');
    expect(setupProgress(list)).toEqual({ essentialDone: 0, essentialTotal: 10, ready: false, pending: true });
  });

  it('dit ce qui manque dans les coordonnées', () => {
    expect(get(steps({ address: 'Rue 1' }), 'farm').missing.map((m) => m.code)).toEqual(['city', 'vatNumber']);
    const ok = { address: 'Rue 1', postalCode: '1637', city: 'Charmey', vatRegistered: false };
    expect(get(steps(ok), 'farm').status).toBe('done');
    expect(get(steps({ ...ok, country: 'FR' }), 'farm').missing).toEqual([{ code: 'siren' }]);
  });

  it('ferme entamée : ce qui est saisi est fait, sans rien confirmer', () => {
    const list = steps({ iban: 'CH4431999123000889012', varieties: 3, varietiesEstimated: 2, seedLots: 1, varietiesWithoutLot: 2, harvestLeadDays: 1 });
    for (const k of ['payment', 'varieties', 'seedLots', 'operations']) expect(get(list, k).status).toBe('done');
    expect(get(list, 'varieties').notes).toEqual([{ code: 'estimated', count: 2 }]);
    expect(get(list, 'seedLots').notes).toEqual([{ code: 'without', count: 2 }]);
  });

  it('les valeurs de départ se confirment, une étape se remet à plus tard', () => {
    const list = steps({}, { operations: 'confirmed', payment: 'skipped' });
    expect(get(list, 'operations').status).toBe('done');
    expect(get(list, 'payment')).toMatchObject({ status: 'skipped', missing: [{ code: 'iban' }] });
    expect(nextSetupStep(list, 'farm')).toBe('team');
    // Une étape remise à plus tard puis remplie ailleurs est faite.
    expect(get(steps({ iban: 'CH4431999123000889012' }, { payment: 'skipped' }), 'payment').status).toBe('done');
  });

  it('un produit sans prix rouvre l’étape des prix', () => {
    const f = { varieties: 1, products: 2, priceLists: 1 };
    expect(get(steps(f), 'prices').status).toBe('done');
    expect(get(steps({ ...f, productsWithoutPrice: 1 }), 'prices')).toMatchObject({ status: 'todo', missing: [{ code: 'without', count: 1 }] });
  });

  it('ne propose pas une étape dont le préalable manque', () => {
    const list = steps({}, { varieties: 'skipped' });
    expect(get(list, 'products').blockedBy).toBe('varieties');
    expect(nextSetupStep(list, 'varieties')).toBe('stock');
    expect(nextSetupStep(list, 'shelves')).toBe('routes');
  });

  it('revient aux étapes laissées en arrière, puis se termine', () => {
    const later = Object.fromEntries(SETUP_KEYS.filter((k) => k !== 'farm').map((k) => [k, 'skipped'])) as SetupState['steps'];
    expect(nextSetupStep(steps({}, later), 'irrigation')).toBe('farm');
    const all = steps({}, { ...later, farm: 'skipped' });
    expect(nextSetupStep(all)).toBeNull();
    expect(setupProgress(all)).toMatchObject({ ready: false, pending: false });
  });
});
