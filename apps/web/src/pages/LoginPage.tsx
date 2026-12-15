import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../lib/api';

export function LoginPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(false);
    try {
      await api('/auth/login', { method: 'POST', json: { email: form.get('email'), password: form.get('password') } });
      await qc.invalidateQueries({ queryKey: ['me'] });
      void navigate('/');
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card login" onSubmit={onSubmit}>
      <img src="/icon.svg" alt="" width={56} height={56} />
      <h1>{t('login.title')}</h1>
      <label>{t('login.email')}<input name="email" type="email" autoComplete="username" required /></label>
      <label>{t('login.password')}<input name="password" type="password" autoComplete="current-password" required minLength={8} /></label>
      {error && <p className="error">{t('login.error')}</p>}
      <button disabled={busy}>{t('login.submit')}</button>
    </form>
  );
}
