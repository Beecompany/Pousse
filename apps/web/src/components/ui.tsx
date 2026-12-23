import type { ReactNode } from 'react';

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';

/** Rangée de chiffres clés en tête d'écran ; `compact` : sur une ligne au téléphone. */
export function Kpis({ children, compact = false }: { children: ReactNode; compact?: boolean }) {
  return <div className={compact ? 'kpis compact' : 'kpis'}>{children}</div>;
}

export function Kpi({ label, value, sub, tone, spark, meter }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone; spark?: number[]; meter?: number | null }) {
  return (
    <div className={`kpi${tone ? ` tone-${tone}` : ''}`}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      {meter !== undefined && meter !== null && <Meter ratio={meter} />}
      {sub && <div className="kpi-sub">{sub}</div>}
      {spark && <Spark values={spark} />}
    </div>
  );
}

/** Courbe de tendance, décorative : les valeurs exactes sont dans l'écran. */
function Spark({ values }: { values: number[] }) {
  if (values.length < 2 || values.every((v) => v === values[0])) return null;
  const hi = Math.max(...values);
  const lo = Math.min(...values);
  const points = values.map((v, i) => `${((i * 84) / (values.length - 1)).toFixed(1)},${(28 - ((v - lo) / (hi - lo)) * 25).toFixed(1)}`).join(' ');
  return <svg className="trend" viewBox="0 0 84 30" preserveAspectRatio="none" aria-hidden="true"><polyline points={points} /></svg>;
}

/** Barre de remplissage (0 à 1). */
export function Meter({ ratio, tone }: { ratio: number; tone?: Tone }) {
  return (
    <div className={`meter${tone ? ` tone-${tone}` : ''}`} aria-hidden="true">
      <i style={{ width: `${Math.max(0, Math.min(1, ratio)) * 100}%` }} />
    </div>
  );
}

/**
 * Cadran en demi-cercle. `band` marque la plage admise ; sans plage, l'arc se
 * remplit de `min` à la valeur.
 */
export function Gauge({ value, min, max, text, caption, band, tone, label }: { value: number | null; min: number; max: number; text: string; caption?: string; band?: [number, number]; tone?: Tone; label: string }) {
  const at = (v: number) => Math.max(0, Math.min(1, (v - min) / (max - min || 1)));
  const arc = 'M20 90A60 60 0 0 1 140 90';
  const r = value === null ? null : at(value);
  const angle = Math.PI * (1 - (r ?? 0));
  return (
    <svg className={`gauge${tone ? ` tone-${tone}` : ''}`} viewBox="0 0 160 106" role="img" aria-label={`${label} : ${text}`}>
      <path d={arc} className="track" />
      {band
        ? <path d={arc} className="band" pathLength="100" strokeDasharray={`0 ${at(band[0]) * 100} ${(at(band[1]) - at(band[0])) * 100} 100`} />
        : r !== null && r > 0 && <path d={arc} className="fill" pathLength="100" strokeDasharray={`${r * 100} 100`} />}
      {r !== null && <circle cx={80 + 60 * Math.cos(angle)} cy={90 - 60 * Math.sin(angle)} r="5" />}
      <text x="80" y="80" textAnchor="middle" className="gauge-value">{text}</text>
      {caption && <text x="80" y="98" textAnchor="middle" className="gauge-caption">{caption}</text>}
    </svg>
  );
}

export function Pill({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`pill tone-${tone}`}>{children}</span>;
}

const ORDER_TONES: Record<string, Tone> = { confirmed: 'info', prepared: 'warn', delivered: 'ok', invoiced: 'ok' };
export const orderTone = (status: string): Tone => ORDER_TONES[status] ?? 'neutral';
