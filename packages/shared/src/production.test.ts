import { describe, expect, it } from 'vitest';
import { checkStep, isPendingFor, harvestLotCode, trayCode } from './production';

describe('checkStep', () => {
  it('suit le cycle normal', () => {
    expect(checkStep('planned', 'soak', true)).toEqual({ ok: true, next: 'soaked' });
    expect(checkStep('soaked', 'sow', true)).toEqual({ ok: true, next: 'sown' });
    expect(checkStep('sown', 'light', true)).toEqual({ ok: true, next: 'light' });
    expect(checkStep('light', 'harvest', true)).toEqual({ ok: true, next: 'harvested' });
  });
  it('saute le trempage si la variété ne se trempe pas', () => {
    expect(checkStep('planned', 'sow', false)).toEqual({ ok: true, next: 'sown' });
  });
  it('exige le trempage quand il est prévu', () => {
    expect(checkStep('planned', 'sow', true)).toEqual({ ok: false, reason: 'needs_soak' });
  });
  it('passe par le froid, sans le rendre bloquant', () => {
    expect(checkStep('planned', 'cold', true)).toEqual({ ok: true, next: 'chilled' });
    expect(checkStep('chilled', 'soak', true)).toEqual({ ok: true, next: 'soaked' });
    expect(checkStep('chilled', 'sow', false)).toEqual({ ok: true, next: 'sown' });
    expect(checkStep('chilled', 'sow', true)).toEqual({ ok: false, reason: 'needs_soak' });
    expect(checkStep('soaked', 'cold', true)).toEqual({ ok: false, reason: 'already_done' });
    expect(isPendingFor('planned', 'cold')).toBe(true);
    expect(isPendingFor('soaked', 'cold')).toBe(false);
  });
  it('signale les étapes déjà faites ou trop tôt', () => {
    expect(checkStep('light', 'sow', true)).toEqual({ ok: false, reason: 'already_done' });
    expect(checkStep('sown', 'harvest', true)).toEqual({ ok: false, reason: 'too_early' });
    expect(checkStep('lost', 'harvest', true)).toEqual({ ok: false, reason: 'closed' });
  });
});

describe('codes', () => {
  it('code plateau lisible', () => {
    expect(trayCode()).toMatch(/^P-[2-9A-HJ-NP-Z]{7}$/);
  });
  it('lot de récolte du jour', () => {
    expect(harvestLotCode('rad', '2027-03-10')).toBe('RAD-270310');
  });
});
