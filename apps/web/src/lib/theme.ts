import { useSyncExternalStore } from 'react';

export type Theme = 'dark' | 'light';
const KEY = 'pousse-theme';
const listeners = new Set<() => void>();
let theme: Theme = read();

function read(): Theme {
  try {
    return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark'; // stockage refusé (navigation privée)
  }
}

/** Pose le thème sur la page ; appelé avant le premier rendu. */
export function applyTheme() {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#101216' : '#ffffff');
}

/** Thème de cet appareil : sombre par défaut, clair au choix (plein jour). */
export function useTheme(): [Theme, () => void] {
  const current = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => theme,
  );
  return [
    current,
    () => {
      theme = theme === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(KEY, theme);
      } catch {
        // Le choix vaut au moins jusqu'à la fermeture.
      }
      applyTheme();
      listeners.forEach((l) => l());
    },
  ];
}
