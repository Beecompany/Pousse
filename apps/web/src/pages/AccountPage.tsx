import { useMutation } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { useLogout } from '../lib/auth';
import { errorText } from '../lib/sales';

/** Mon compte : changement de mot de passe (ferme les autres sessions). */
export function AccountPage({ name, email }: { name: string; email: string }) {
  const { t } = useTranslation();
  const logout = useLogout();
  const save = useMutation({ mutationFn: (json: unknown) => api('/auth/password', { method: 'POST', json }) });
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const form = e.currentTarget;
    const confirm = form.elements.namedItem('confirm') as HTMLInputElement;
    if (f.get('next') !== f.get('confirm')) {
      confirm.setCustomValidity(t('account.mismatch'));
      confirm.reportValidity();
      return;
    }
    save.mutate({ current: f.get('current'), next: f.get('next') }, { onSuccess: () => form.reset() });
  }
  return (
    <section>
      <div className="row">
        <h1>{t('account.title')}</h1>
        <button className="secondary" onClick={() => void logout()}>{t('nav.logout')}</button>
      </div>
      <p className="muted">{name} · {email}</p>
      <form className="card grid-form" onSubmit={onSubmit}>
        <h2 className="wide">{t('account.password')}</h2>
        <label>{t('account.current')}<input name="current" type="password" autoComplete="current-password" required /></label>
        <label>{t('account.next')}<input name="next" type="password" autoComplete="new-password" minLength={10} required /></label>
        <label>{t('account.confirm')}<input name="confirm" type="password" autoComplete="new-password" minLength={10} required onInput={(e) => e.currentTarget.setCustomValidity('')} /></label>
        <p className="muted wide small">{t('account.help')}</p>
        <div className="actions wide">
          <button disabled={save.isPending}>{t('common.save')}</button>
          {save.isSuccess && <span className="muted">{t('account.saved')}</span>}
          {save.isError && <span className="error">{errorText(t, save.error)}</span>}
        </div>
      </form>
    </section>
  );
}
