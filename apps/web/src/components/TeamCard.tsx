import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { PasswordForm } from './PasswordForm';
import { errorText } from '../lib/sales';

const ROLES = ['owner', 'grower', 'packer', 'driver', 'accountant'] as const;
interface Member {
  userId: string;
  name: string;
  email: string;
  role: (typeof ROLES)[number];
}

/** Comptes de l'équipe (dirigeant). */
export function TeamCard({ selfId }: { selfId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const team = useQuery({ queryKey: ['team'], queryFn: () => api<Member[]>('/team') });
  const refresh = () => qc.invalidateQueries({ queryKey: ['team'] });
  const add = useMutation({ mutationFn: (json: unknown) => api('/team', { method: 'POST', json }), onSuccess: refresh });
  const role = useMutation({ mutationFn: ({ id, r }: { id: string; r: string }) => api(`/team/${id}`, { method: 'PUT', json: { role: r } }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (id: string) => api(`/team/${id}`, { method: 'DELETE' }), onSuccess: refresh });

  const [resetting, setResetting] = useState<string | null>(null);
  const reset = useMutation({
    mutationFn: ({ id, password }: { id: string; password: string }) => api(`/team/${id}/password`, { method: 'POST', json: { password } }),
    onSuccess: () => setResetting(null),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const form = e.currentTarget;
    add.mutate(
      { name: f.get('name'), email: f.get('email'), role: f.get('role'), password: f.get('password') },
      { onSuccess: () => form.reset() },
    );
  }

  return (
    <section className="card">
      <h2>{t('team.title')}</h2>
      <p className="muted">{t('team.help')}</p>
      {team.data && (
        <div className="table-wrap flat">
          <table>
            <thead>
              <tr>
                <th>{t('team.name')}</th>
                <th>{t('team.email')}</th>
                <th>{t('team.role')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {team.data.map((m) => (
                <tr key={m.userId}>
                  <td>{m.name}</td>
                  <td>{m.email}</td>
                  <td>
                    {m.userId === selfId ? (
                      t(`team.roles.${m.role}`)
                    ) : (
                      <select value={m.role} aria-label={t('team.role')} onChange={(e) => role.mutate({ id: m.userId, r: e.target.value })}>
                        {ROLES.map((r) => <option key={r} value={r}>{t(`team.roles.${r}`)}</option>)}
                      </select>
                    )}
                  </td>
                  <td>
                    {m.userId !== selfId &&
                      (resetting === m.userId ? (
                        <PasswordForm busy={reset.isPending} onCancel={() => setResetting(null)} onSubmit={(password) => reset.mutate({ id: m.userId, password })} />
                      ) : (
                        <>
                          <button className="link" onClick={() => { reset.reset(); setResetting(m.userId); }}>{t('team.resetPassword')}</button>
                          <button className="link" onClick={() => remove.mutate(m.userId)}>{t('team.remove')}</button>
                        </>
                      ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <form className="grid-form" onSubmit={onSubmit}>
        <label>{t('team.name')}<input name="name" required /></label>
        <label>{t('team.email')}<input name="email" type="email" required /></label>
        <label>{t('team.role')}<select name="role" defaultValue="grower">{ROLES.map((r) => <option key={r} value={r}>{t(`team.roles.${r}`)}</option>)}</select></label>
        <label>{t('team.password')}<input name="password" type="text" minLength={10} required autoComplete="off" /></label>
        <div className="actions wide"><button disabled={add.isPending}>{t('team.add')}</button></div>
      </form>
      {reset.isSuccess && <p className="muted">{t('team.resetDone')}</p>}
      {(add.isError || role.isError || remove.isError || reset.isError) && <p className="error">{errorText(t, add.error ?? role.error ?? remove.error ?? reset.error)}</p>}
    </section>
  );
}
