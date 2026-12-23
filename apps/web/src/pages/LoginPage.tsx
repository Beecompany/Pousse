import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Art } from '../components/illustrations';
import { api, ApiError } from '../lib/api';

export function LoginPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await api('/auth/login', { method: 'POST', json: { email: form.get('email'), password: form.get('password') } });
      await qc.invalidateQueries({ queryKey: ['me'] });
      void navigate('/');
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'too_many_attempts' ? t('errors.too_many_attempts') : t('login.error'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page hue-culture">
      <form className="card login" onSubmit={onSubmit}>
        <Art name="shelves" />
        <div className="login-body">
          <div className="login-head">
            <img src="/icon.svg" alt="" width={44} height={44} />
            <h1>{t('login.title')}</h1>
          </div>
          <label>{t('login.email')}<input name="email" type="email" autoComplete="username" required /></label>
          <label>{t('login.password')}<input name="password" type="password" autoComplete="current-password" required minLength={8} /></label>
          {error && <p className="error">{error}</p>}
          <button disabled={busy}>{t('login.submit')}</button>
        </div>
      </form>
    </div>
  );
}
