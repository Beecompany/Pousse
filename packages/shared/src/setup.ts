/**
 * Configuration guidée : d'une ferme vide à une ferme prête à travailler.
 * L'état de chaque étape se déduit des données déjà saisies, quel que soit
 * l'écran où elles l'ont été ; seuls les choix (« plus tard », « vérifié »)
 * sont enregistrés. Calcul pur, sans accès à la base.
 */
import { z } from 'zod';
import { isValidIban } from './billing';

export const SETUP_KEYS = [
  'farm', 'payment', 'operations', 'team',
  'varieties', 'stock', 'seedLots', 'shelves',
  'products', 'prices', 'customers',
  'routes', 'hygiene', 'costs', 'mail', 'irrigation',
] as const;
export type SetupKey = (typeof SETUP_KEYS)[number];
export const SETUP_GROUPS = ['farm', 'production', 'sales', 'extras'] as const;
export type SetupGroup = (typeof SETUP_GROUPS)[number];

/** skipped : remis à plus tard ; confirmed : valeurs de départ vérifiées. */
export type SetupDecision = 'skipped' | 'confirmed';
export interface SetupState {
  steps: Partial<Record<SetupKey, SetupDecision>>;
  /** Rappel masqué sur la page Aujourd'hui. */
  hidden?: boolean;
}

export const setupUpdateSchema = z.object({
  step: z.enum(SETUP_KEYS).optional(),
  /** null : revenir sur le choix. */
  decision: z.enum(['skipped', 'confirmed']).nullable().optional(),
  hidden: z.boolean().optional(),
});

/** Ce que la base contient déjà. */
export interface SetupFacts {
  country: 'CH' | 'FR';
  legalName: string | null;
  address: string | null;
  postalCode: string | null;
  city: string | null;
  vatRegistered: boolean;
  vatNumber: string | null;
  siren: string | null;
  iban: string | null;
  orderCutoffDaysBefore: number;
  orderCutoffHour: number;
  harvestLeadDays: number;
  members: number;
  varieties: number;
  varietiesEstimated: number;
  consumables: number;
  seedLots: number;
  varietiesWithoutLot: number;
  levels: number;
  products: number;
  varietiesWithoutProduct: number;
  priceLists: number;
  productsWithoutPrice: number;
  customers: number;
  customersWithoutPriceList: number;
  customersNotLocated: number;
  depot: boolean;
  checklists: number;
  costs: boolean;
  brevoKey: boolean;
  mailSender: boolean;
  controllers: number;
  wiredLevels: number;
}

export interface SetupHint {
  code: string;
  count?: number;
}
export interface SetupStep {
  key: SetupKey;
  group: SetupGroup;
  /** Facultative : la ferme peut démarrer sans. */
  optional: boolean;
  status: 'done' | 'todo' | 'skipped';
  /** Étape à faire avant celle-ci. */
  blockedBy: SetupKey | null;
  /** Ce qui manque pour que l'étape soit faite. */
  missing: SetupHint[];
  /** Points à reprendre, sans bloquer. */
  notes: SetupHint[];
}

/** Valeurs de départ des règles de commande (voir la table tenants). */
const OPERATIONS_DEFAULTS = { orderCutoffDaysBefore: 1, orderCutoffHour: 12, harvestLeadDays: 0 };

export function setupSteps(f: SetupFacts, state: SetupState): SetupStep[] {
  const when = (cond: boolean, code: string, count?: number): SetupHint[] => (cond ? [{ code, ...(count === undefined ? {} : { count }) }] : []);
  const some = (n: number, code: string) => when(n > 0, code, n);
  const blank = (v: string | null) => !v?.trim();
  const operationsTouched =
    f.orderCutoffDaysBefore !== OPERATIONS_DEFAULTS.orderCutoffDaysBefore ||
    f.orderCutoffHour !== OPERATIONS_DEFAULTS.orderCutoffHour ||
    f.harvestLeadDays !== OPERATIONS_DEFAULTS.harvestLeadDays;

  const step = (
    key: SetupKey,
    group: SetupGroup,
    missing: SetupHint[],
    o: { optional?: boolean; blockedBy?: SetupKey | false; notes?: SetupHint[] } = {},
  ): SetupStep => {
    const decision = state.steps[key];
    const status = missing.length === 0 || decision === 'confirmed' ? 'done' : decision === 'skipped' ? 'skipped' : 'todo';
    return {
      key,
      group,
      optional: o.optional ?? false,
      status,
      blockedBy: (status !== 'done' && o.blockedBy) || null,
      missing: status === 'done' ? [] : missing,
      notes: o.notes ?? [],
    };
  };

  return [
    step('farm', 'farm', [
      ...when(blank(f.legalName), 'legalName'),
      ...when(blank(f.address), 'address'),
      ...when(blank(f.postalCode) || blank(f.city), 'city'),
      ...when(f.vatRegistered && blank(f.vatNumber), 'vatNumber'),
      ...when(f.country === 'FR' && blank(f.siren), 'siren'),
    ]),
    step('payment', 'farm', when(!f.iban || !isValidIban(f.iban), 'iban')),
    step('operations', 'farm', when(!operationsTouched, 'review')),
    step('team', 'farm', when(f.members < 2, 'alone'), { optional: true }),

    step('varieties', 'production', when(f.varieties === 0, 'none'), { notes: some(f.varietiesEstimated, 'estimated') }),
    step('stock', 'production', when(f.consumables === 0, 'none')),
    step('seedLots', 'production', when(f.seedLots === 0, 'none'), {
      blockedBy: f.varieties === 0 && 'varieties',
      notes: f.seedLots > 0 ? some(f.varietiesWithoutLot, 'without') : [],
    }),
    step('shelves', 'production', when(f.levels === 0, 'none')),

    step('products', 'sales', when(f.products === 0, 'none'), {
      blockedBy: f.varieties === 0 && 'varieties',
      notes: f.products > 0 ? some(f.varietiesWithoutProduct, 'without') : [],
    }),
    step('prices', 'sales', f.priceLists === 0 ? [{ code: 'none' }] : some(f.productsWithoutPrice, 'without'), {
      blockedBy: f.products === 0 && 'products',
    }),
    step('customers', 'sales', when(f.customers === 0, 'none'), {
      blockedBy: f.priceLists === 0 && 'prices',
      notes: some(f.customersWithoutPriceList, 'without'),
    }),

    step('routes', 'extras', when(!f.depot, 'depot'), { optional: true, notes: some(f.customersNotLocated, 'notLocated') }),
    step('hygiene', 'extras', when(f.checklists === 0, 'none'), { optional: true }),
    step('costs', 'extras', when(!f.costs, 'none'), { optional: true }),
    step('mail', 'extras', [...when(!f.brevoKey, 'key'), ...when(!f.mailSender, 'sender')], { optional: true }),
    step('irrigation', 'extras', f.controllers === 0 ? [{ code: 'none' }] : when(f.wiredLevels === 0, 'wiring'), {
      optional: true,
      blockedBy: f.levels === 0 && 'shelves',
    }),
  ];
}

/** Étapes qu'on peut faire maintenant, dans l'ordre. */
const open = (steps: SetupStep[]) => steps.filter((s) => s.status === 'todo' && !s.blockedBy);

/**
 * Étape suivante à faire : la première après `current`, sinon la première
 * laissée en arrière. null : plus rien à faire maintenant.
 */
export function nextSetupStep(steps: SetupStep[], current?: SetupKey): SetupKey | null {
  const list = open(steps).filter((s) => s.key !== current);
  const at = current ? SETUP_KEYS.indexOf(current) : -1;
  return (list.find((s) => SETUP_KEYS.indexOf(s.key) > at) ?? list[0])?.key ?? null;
}

export interface SetupProgress {
  /** Étapes nécessaires pour démarrer. */
  essentialDone: number;
  essentialTotal: number;
  /** Toutes les étapes nécessaires sont faites. */
  ready: boolean;
  /** Reste-t-il une étape ni faite ni remise à plus tard ? */
  pending: boolean;
}

export function setupProgress(steps: SetupStep[]): SetupProgress {
  const essential = steps.filter((s) => !s.optional);
  const essentialDone = essential.filter((s) => s.status === 'done').length;
  return {
    essentialDone,
    essentialTotal: essential.length,
    ready: essentialDone === essential.length,
    pending: open(steps).length > 0,
  };
}
