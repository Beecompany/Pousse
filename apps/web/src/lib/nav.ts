import type { ArtName } from '../components/illustrations';
import type { IconName } from '../components/icons';

export interface NavItem {
  to: string;
  /** Libellé `nav.<key>` et description `menu.items.<key>`. */
  key: string;
  art: ArtName;
}
export interface NavSection {
  key: string;
  icon: IconName;
  /** Teinte de la rubrique (classe `hue-…`). */
  hue: 'culture' | 'stock' | 'sales' | 'shipping' | 'manage';
  /** Un seul écran : la rubrique y mène directement, sans sous-menu. */
  items: NavItem[];
}

const item = (to: string, key: string, art: ArtName): NavItem => ({ to, key, art });

/** Menu selon le rôle. Les gestes quotidiens restent à un seul appui. */
export function navFor(role: string): NavSection[] {
  const today: NavSection = { key: 'today', icon: 'today', hue: 'culture', items: [item('/', 'today', 'today')] };
  const scan: NavSection = { key: 'scan', icon: 'scan', hue: 'culture', items: [item('/scanner', 'scan', 'scan')] };
  if (role === 'driver') {
    return [
      { key: 'driver', icon: 'shipping', hue: 'shipping', items: [item('/', 'driver', 'driver')] },
      { key: 'preparation', icon: 'stock', hue: 'shipping', items: [item('/preparation', 'preparation', 'preparation')] },
      scan,
    ];
  }
  if (role === 'accountant') {
    return [
      { key: 'dashboard', icon: 'manage', hue: 'manage', items: [item('/tableau-de-bord', 'dashboard', 'dashboard')] },
      { key: 'invoices', icon: 'sales', hue: 'sales', items: [item('/factures', 'invoices', 'invoices')] },
    ];
  }
  const owner = role === 'owner';
  return [
    today,
    scan,
    {
      key: 'culture',
      icon: 'culture',
      hue: 'culture',
      items: [
        item('/planificateur', 'planner', 'planner'),
        item('/gantt', 'gantt', 'gantt'),
        item('/etageres', 'shelves', 'shelves'),
        item('/arrosage', 'irrigation', 'irrigation'),
        item('/varietes', 'varieties', 'varieties'),
        item('/semences', 'seeds', 'seeds'),
      ],
    },
    {
      key: 'stockQuality',
      icon: 'stock',
      hue: 'stock',
      items: [item('/stocks', 'stock', 'stock'), item('/hygiene', 'hygiene', 'hygiene'), item('/tracabilite', 'trace', 'trace')],
    },
    {
      key: 'sales',
      icon: 'sales',
      hue: 'sales',
      items: [
        item('/commandes', 'orders', 'orders'),
        item('/clients', 'customers', 'customers'),
        item('/catalogue', 'catalog', 'catalog'),
        ...(owner ? [item('/factures', 'invoices', 'invoices')] : []),
      ],
    },
    {
      key: 'shipping',
      icon: 'shipping',
      hue: 'shipping',
      items: [item('/preparation', 'preparation', 'preparation'), item('/tournees', 'routes', 'routes'), item('/livraisons', 'driver', 'driver')],
    },
    ...(owner
      ? [
          {
            key: 'manage',
            icon: 'manage',
            hue: 'manage',
            items: [item('/tableau-de-bord', 'dashboard', 'dashboard'), item('/parametres', 'settings', 'settings'), item('/configuration', 'setup', 'setup')],
          } satisfies NavSection,
        ]
      : []),
  ];
}

const matches = (to: string, path: string) => (to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`));

export const isActive = (i: NavItem, path: string) => matches(i.to, path);
export const sectionOf = (sections: NavSection[], path: string) => sections.find((s) => s.items.some((i) => matches(i.to, path)));

/** Raccourcis de la barre du bas sur téléphone ; le reste est dans « Menu ». */
export function phoneBar(sections: NavSection[]): { shortcuts: Array<{ item: NavItem; icon: IconName }>; more: boolean } {
  if (sections.every((s) => s.items.length === 1)) return { shortcuts: sections.map((s) => ({ item: s.items[0]!, icon: s.icon })), more: false };
  const pick = ['/', '/scanner', '/commandes', '/preparation'];
  const shortcuts = pick.flatMap((to) => {
    const s = sections.find((x) => x.items.some((i) => i.to === to));
    return s ? [{ item: s.items.find((i) => i.to === to)!, icon: s.icon }] : [];
  });
  return { shortcuts, more: true };
}
