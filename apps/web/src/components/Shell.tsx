import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, useLocation } from 'react-router';
import type { Me } from '../lib/api';
import { useLogout } from '../lib/auth';
import { isActive, navFor, type NavItem, type NavSection, phoneBar, sectionOf } from '../lib/nav';
import { useTheme } from '../lib/theme';
import { Icon } from './icons';
import { Art } from './illustrations';

/** Cadre de l'application : menu à gauche, onglets de la rubrique, barre du bas sur téléphone. */
export function Shell({ me, online, children }: { me: Me; online: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const sections = navFor(me.role);
  const current = sectionOf(sections, pathname);
  return (
    <div className={`shell hue-${current?.hue ?? 'culture'}`}>
      <a className="skip" href="#contenu">{t('menu.skip')}</a>
      <Rail sections={sections} current={current} path={pathname} />
      <TopBar farm={me.tenantName} name={me.name} account>
        {current && current.items.length > 1 && (
          <nav className="tabs" aria-label={t(`menu.sections.${current.key}`)}>
            {current.items.map((i) => <NavLink key={i.to} to={i.to}>{t(`nav.${i.key}`)}</NavLink>)}
          </nav>
        )}
      </TopBar>
      {!online && <div className="banner">{t('common.offline')}</div>}
      <main id="contenu" tabIndex={-1}>{children}</main>
      <PhoneBar sections={sections} path={pathname} />
    </div>
  );
}

export function TopBar({ farm, name, account = false, children }: { farm: string; name: string; account?: boolean; children?: ReactNode }) {
  const { t } = useTranslation();
  const logout = useLogout();
  const [theme, toggle] = useTheme();
  const initials = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const themeLabel = t(theme === 'dark' ? 'menu.light' : 'menu.dark');
  return (
    <header className="topbar">
      <img className="brand" src="/icon.svg" alt={t('app.name')} width={32} height={32} />
      {children}
      <span className="farm" title={farm}>{farm}</span>
      <button className="icon-button" onClick={toggle} aria-label={themeLabel} title={themeLabel}><Icon name={theme === 'dark' ? 'sun' : 'moon'} size={20} /></button>
      {account ? (
        <Link className="avatar" to="/compte" aria-label={t('menu.account', { name })} title={name}>{initials}</Link>
      ) : (
        <button className="icon-button" onClick={() => void logout()} aria-label={t('nav.logout')} title={t('nav.logout')}><Icon name="logout" size={20} /></button>
      )}
    </header>
  );
}

function Tile({ item, active, onClick }: { item: NavItem; active: boolean; onClick?: () => void }) {
  const { t } = useTranslation();
  return (
    <Link className="menu-tile" to={item.to} aria-current={active ? 'page' : undefined} onClick={onClick}>
      <Art name={item.art} />
      <span className="menu-text">
        <strong>{t(`nav.${item.key}`)}</strong>
        <span>{t(`menu.items.${item.key}`)}</span>
      </span>
    </Link>
  );
}

/** Menu de gauche ; une rubrique ouvre un volet illustré à côté. */
function Rail({ sections, current, path }: { sections: NavSection[]; current?: NavSection; path: string }) {
  const { t } = useTranslation();
  const logout = useLogout();
  const [open, setOpen] = useState<string | null>(null);
  const nav = useRef<HTMLElement>(null);
  const close = () => setOpen(null);

  useEffect(close, [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      nav.current?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus();
      close();
    };
    // Un appui ailleurs, ou la tabulation hors du menu, referme le volet.
    const onAway = (e: Event) => !nav.current?.contains(e.target as Node) && close();
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onAway);
    document.addEventListener('focusin', onAway);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onAway);
      document.removeEventListener('focusin', onAway);
    };
  }, [open]);

  return (
    <nav className="rail" aria-label={t('menu.main')} ref={nav}>
      <Link className="rail-brand" to="/" onClick={close}><img src="/icon.svg" alt={t('app.name')} width={40} height={40} /></Link>
      <ul>
        {sections.map((s) => {
          const active = s.key === current?.key;
          const only = s.items.length === 1 ? s.items[0]! : null;
          return (
            <li key={s.key} className={`hue-${s.hue}`}>
              {only ? (
                <Link className={`rail-item${active ? ' active' : ''}`} to={only.to} aria-current={active ? 'page' : undefined} onClick={close}>
                  <Icon name={s.icon} />
                  <span>{t(`nav.${only.key}`)}</span>
                </Link>
              ) : (
                <button
                  type="button"
                  className={`rail-item${active ? ' active' : ''}`}
                  aria-expanded={open === s.key}
                  aria-controls={`menu-${s.key}`}
                  onClick={() => setOpen(open === s.key ? null : s.key)}
                >
                  <Icon name={s.icon} />
                  <span>{t(`menu.sections.${s.key}`)}</span>
                </button>
              )}
              {open === s.key && (
                <div className="flyout" id={`menu-${s.key}`}>
                  <div className="flyout-head">
                    <div className="flyout-title">{t(`menu.sections.${s.key}`)}</div>
                    <button type="button" className="icon-button" onClick={close} aria-label={t('common.close')}><Icon name="close" size={20} /></button>
                  </div>
                  <div className="menu-tiles">{s.items.map((i) => <Tile key={i.to} item={i} active={isActive(i, path)} onClick={close} />)}</div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <button type="button" className="rail-item rail-logout" onClick={() => void logout()}><Icon name="logout" size={20} /><span>{t('menu.logout')}</span></button>
      {open && <div className="scrim" onClick={close} />}
    </nav>
  );
}

function PhoneBar({ sections, path }: { sections: NavSection[]; path: string }) {
  const { t } = useTranslation();
  const logout = useLogout();
  const sheet = useRef<HTMLDialogElement>(null);
  const close = () => sheet.current?.close();
  const { shortcuts, more } = phoneBar(sections);
  const inBar = shortcuts.some((s) => isActive(s.item, path));
  useEffect(close, [path]);
  return (
    <>
      <nav className="phone-bar" aria-label={t('menu.main')}>
        {shortcuts.map(({ item, icon }) => (
          <Link key={item.to} to={item.to} aria-current={isActive(item, path) ? 'page' : undefined}>
            <Icon name={icon} /><span>{t(`nav.${item.key}`)}</span>
          </Link>
        ))}
        {more && (
          <button type="button" className={inBar ? '' : 'active'} aria-haspopup="dialog" onClick={() => sheet.current?.showModal()}><Icon name="menu" /><span>{t('menu.open')}</span></button>
        )}
      </nav>
      {more && (
        <dialog className="sheet" ref={sheet} aria-label={t('menu.main')}>
          <div className="sheet-head">
            <strong>{t('menu.open')}</strong>
            <button type="button" className="icon-button" onClick={close} aria-label={t('common.close')}><Icon name="close" /></button>
          </div>
          {sections.filter((s) => s.items.length > 1).map((s) => (
            <section key={s.key} className={`hue-${s.hue}`}>
              <h2><Icon name={s.icon} size={18} /> {t(`menu.sections.${s.key}`)}</h2>
              <div className="menu-tiles">{s.items.map((i) => <Tile key={i.to} item={i} active={isActive(i, path)} onClick={close} />)}</div>
            </section>
          ))}
          <button type="button" className="secondary" onClick={() => void logout()}>{t('nav.logout')}</button>
        </dialog>
      )}
    </>
  );
}
