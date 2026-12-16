import { describe, expect, it } from 'vitest';
import { alertSms, isChecklistDue, isSilent, nextSensorStatus, periodStart } from './hygiene';

const limits = { min: 2, max: 6, delayMinutes: 10 };

describe('listes de contrôle', () => {
  it('échéances et périodes', () => {
    expect(isChecklistDue('weekly', '2027-01-04')).toBe(true); // lundi
    expect(isChecklistDue('weekly', '2027-01-05')).toBe(false);
    expect(isChecklistDue('monthly', '2027-02-01')).toBe(true);
    expect(periodStart('weekly', '2027-01-07')).toBe('2027-01-04');
    expect(periodStart('monthly', '2027-01-07')).toBe('2027-01-01');
  });
});

describe('capteurs', () => {
  it('alerte seulement après le délai hors plage', () => {
    let s = { state: 'ok' as const, outSince: null } as Parameters<typeof nextSensorStatus>[0];
    let r = nextSensorStatus(s, 8, '2027-01-04T10:00:00Z', limits);
    expect(r.event).toBeNull();
    s = r.status;
    r = nextSensorStatus(s, 8.5, '2027-01-04T10:05:00Z', limits);
    expect(r.event).toBeNull();
    r = nextSensorStatus(r.status, 9, '2027-01-04T10:10:00Z', limits);
    expect(r.event).toEqual({ type: 'alert', direction: 'high' });
    // Pas de deuxième SMS tant que l'alerte dure.
    r = nextSensorStatus(r.status, 9, '2027-01-04T10:20:00Z', limits);
    expect(r.event).toBeNull();
    r = nextSensorStatus(r.status, 4, '2027-01-04T10:25:00Z', limits);
    expect(r).toEqual({ status: { state: 'ok', outSince: null }, event: { type: 'recovered' } });
  });

  it('une porte ouverte 5 minutes ne déclenche rien', () => {
    const a = nextSensorStatus({ state: 'ok', outSince: null }, 9, '2027-01-04T10:00:00Z', limits);
    const b = nextSensorStatus(a.status, 4, '2027-01-04T10:05:00Z', limits);
    expect(b.event).toBeNull();
    expect(b.status.outSince).toBeNull();
  });

  it('capteur muet et texte du SMS', () => {
    expect(isSilent('2027-01-04T10:00:00Z', '2027-01-04T10:31:00Z')).toBe(true);
    expect(isSilent(null, '2027-01-04T10:31:00Z')).toBe(false);
    expect(alertSms('Pousse', 'Chambre froide', 'temperature', { type: 'alert', direction: 'high' }, 8.24)).toBe('Pousse – ALERTE Chambre froide : trop haut 8.2°C');
  });
});
