export const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('fr-CH', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

export const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('fr-CH', { day: 'numeric', month: 'numeric', timeZone: 'UTC' });

/** Date du jour à Charmey (AAAA-MM-JJ). */
export const todayIso = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export const dateWithYear = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('fr-CH', { day: '2-digit', month: '2-digit', year: '2-digit', timeZone: 'UTC' });
