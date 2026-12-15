/** Date du jour (AAAA-MM-JJ) dans le fuseau de la ferme. Suisse et France : Europe/Zurich. */
export function todayIso(timeZone = 'Europe/Zurich', now = new Date()): string {
  // en-CA formate en AAAA-MM-JJ.
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
