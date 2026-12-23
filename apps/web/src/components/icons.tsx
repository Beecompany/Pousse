import type { ReactElement } from 'react';

/** Icônes au trait de la barre de menu et des boutons. */
const ICONS = {
  today: <><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M8 3v4M16 3v4M3 10h18M8.5 15.500l2.3 2.3 4.7-4.6" /></>,
  scan: <><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" /><path d="M4 12h16" /></>,
  culture: <><path d="M12 21v-9" /><path d="M12 13C11 8 7.5 5.5 3 6c.3 4.7 3.5 7.5 9 7ZM12 10.500C12.7 6 16 3.6 21 4c-.2 4.6-3.5 7-9 6.500Z" /></>,
  stock: <><path d="M12 3l8.5 4.500v9L12 21l-8.5-4.500v-9Z" /><path d="M3.5 7.500L12 12l8.5-4.500M12 12v9" /></>,
  sales: <><path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2Z" /><path d="M9 8h6M9 12h6" /></>,
  shipping: <><path d="M3 6h11v11H3zM14 10h4l3 3.500V17h-7z" /><circle cx="7.5" cy="18" r="2" /><circle cx="17" cy="18" r="2" /></>,
  manage: <><path d="M4 17a8.5 8.5 0 1 1 16 0" /><path d="M12 15l4-5" /><circle cx="12" cy="15.5" r="1.3" /></>,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.500v2M12 19.500v2M2.5 12h2M19.5 12h2M5.3 5.300l1.4 1.400M17.3 17.300l1.4 1.400M5.3 18.700l1.4-1.400M17.3 6.700l1.4-1.4" /></>,
  moon: <path d="M20 14.500A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.500Z" />,
  logout: <path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M15 8l4 4-4 4M19 12H9" />,
} satisfies Record<string, ReactElement>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 24 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {ICONS[name]}
    </svg>
  );
}
