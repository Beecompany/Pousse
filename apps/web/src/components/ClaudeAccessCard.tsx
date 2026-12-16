import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { errorText } from '../lib/sales';

interface ApiToken {
  id: string;
  name: string;
  scope: 'read' | 'write';
  user: string;
  lastUsedAt: string | null;
  createdAt: string;
}

const when = (iso: string) => new Date(iso).toLocaleString('fr-CH', { timeZone: 'Europe/Zurich', dateStyle: 'short', timeStyle: 'short' });

/** Accès de Claude (serveur MCP) par jeton personnel (Q19). */
export function ClaudeAccessCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [created, setCreated] = useState<{ token: string; name: string } | null>(null);
  const list = useQuery({ queryKey: ['api-tokens'], queryFn: () => api<ApiToken[]>('/api-tokens') });
  const refresh = () => qc.invalidateQueries({ queryKey: ['api-tokens'] });
  const create = useMutation({
    mutationFn: (json: unknown) => api<{ token: string; name: string }>('/api-tokens', { method: 'POST', json }),
    onSuccess: async (r) => {
      setCreated(r);
      await refresh();
    },
  });
  const revoke = useMutation({ mutationFn: (id: string) => api(`/api-tokens/${id}`, { method: 'DELETE' }), onSuccess: refresh });
  const endpoint = `${window.location.origin}/api/mcp`;

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    create.mutate({ name: String(f.get('name')), scope: f.get('write') ? 'write' : 'read' });
    e.currentTarget.reset();
  }

  return (
    <section className="card">
      <h2>{t('claude.title')}</h2>
      <p className="muted">{t('claude.help')}</p>
      <p className="small">
        {t('claude.endpoint')} <code>{endpoint}</code>
      </p>
      {created && (
        <div className="pending card">
          <p><strong>{t('claude.copyNow', { name: created.name })}</strong></p>
          <p className="small">{t('claude.urlLabel')}</p>
          <pre className="token">{`${endpoint}/${created.token}`}</pre>
          <p className="small">{t('claude.headerLabel')}</p>
          <pre className="token">{`claude mcp add --transport http pousse ${endpoint} --header "Authorization: Bearer ${created.token}"`}</pre>
          <button className="secondary" onClick={() => setCreated(null)}>{t('claude.done')}</button>
        </div>
      )}
      {list.data && list.data.length > 0 && (
        <div className="table-wrap flat">
          <table>
            <thead>
              <tr>
                <th>{t('claude.name')}</th>
                <th>{t('claude.scope')}</th>
                <th>{t('claude.createdAt')}</th>
                <th>{t('claude.lastUsed')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.data.map((k) => (
                <tr key={k.id}>
                  <td>{k.name}</td>
                  <td>{t(`claude.scopes.${k.scope}`)}</td>
                  <td>{when(k.createdAt)}</td>
                  <td>{k.lastUsedAt ? when(k.lastUsedAt) : '–'}</td>
                  <td><button className="link" onClick={() => revoke.mutate(k.id)}>{t('claude.revoke')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <form className="grid-form" onSubmit={onSubmit}>
        <label>{t('claude.name')}<input name="name" required maxLength={80} placeholder={t('claude.namePlaceholder')} /></label>
        <label className="check"><input type="checkbox" name="write" /> {t('claude.allowWrite')}</label>
        <div className="actions wide"><button disabled={create.isPending}>{t('claude.create')}</button></div>
      </form>
      {(create.isError || revoke.isError) && <p className="error">{errorText(t, create.error ?? revoke.error)}</p>}
    </section>
  );
}
