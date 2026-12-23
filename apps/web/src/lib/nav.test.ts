import { describe, expect, it } from 'vitest';
import fr from '../i18n/fr.json';
import { navFor, phoneBar, sectionOf } from './nav';

const paths = (role: string) => navFor(role).flatMap((s) => s.items.map((i) => i.to));

describe('menu', () => {
  it('donne à chaque rôle ses écrans, et rien de plus', () => {
    expect(paths('owner')).toHaveLength(20);
    const ownerOnly = ['/factures', '/tableau-de-bord', '/parametres', '/configuration'];
    for (const role of ['grower', 'packer']) expect(paths(role)).toEqual(paths('owner').filter((p) => !ownerOnly.includes(p)));
    expect(paths('driver')).toEqual(['/', '/preparation', '/scanner']);
    expect(paths('accountant')).toEqual(['/tableau-de-bord', '/factures']);
  });

  it('chaque entrée a son libellé, et sa description si elle est illustrée', () => {
    const nav = fr.nav as Record<string, string>;
    const items = fr.menu.items as Record<string, string>;
    const sections = fr.menu.sections as Record<string, string>;
    for (const s of navFor('owner')) {
      if (s.items.length > 1) expect(sections[s.key], s.key).toBeTruthy();
      for (const i of s.items) {
        expect(nav[i.key], i.key).toBeTruthy();
        expect(items[i.key], i.key).toBeTruthy();
      }
    }
  });

  it('retrouve la rubrique de l’écran affiché, sous-pages comprises', () => {
    const owner = navFor('owner');
    expect(sectionOf(owner, '/')?.key).toBe('today');
    expect(sectionOf(owner, '/configuration/stock')?.key).toBe('manage');
    expect(sectionOf(owner, '/compte')).toBeUndefined();
  });

  it('téléphone : quatre raccourcis et le menu, ou tous les écrans d’un petit rôle', () => {
    expect(phoneBar(navFor('packer'))).toMatchObject({ more: true, shortcuts: { length: 4 } });
    expect(phoneBar(navFor('driver'))).toMatchObject({ more: false, shortcuts: { length: 3 } });
  });
});
