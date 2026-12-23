import { firstStepDate } from '@pousse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { dateWithYear } from '../lib/format';
import { errorText } from '../lib/sales';

interface Sowing {
  id: string;
  variety: string;
  coldDate: string | null;
  soakDate: string | null;
  sowDate: string;
  harvestDate: string;
  trayCount: number;
  planned: number;
}

/** Semis créés dont des plateaux ne sont pas encore commencés : étiquettes, abandon. */
export function PlannedSowings({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['sowings'], queryFn: () => api<Sowing[]>('/sowings') });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/sowings/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setConfirming(null);
      return Promise.all(['sowings', 'tasks', 'stock', 'planning'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });
  const rows = list.data?.filter((s) => s.planned > 0) ?? [];
  if (!rows.length) return null;
  return (
    <>
      <h2>{t('planner.plannedTitle')}</h2>
      <div className="table-wrap" style={{ marginBottom: '1.5rem' }}>
        <table>
          <thead>
            <tr>
              <th>{t('planner.variety')}</th>
              <th>{t('planner.firstStep')}</th>
              <th>{t('planner.harvest')}</th>
              <th className="num">{t('planner.notStarted')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <td>{s.variety}</td>
                <td>{dateWithYear(firstStepDate(s))}</td>
                <td>{dateWithYear(s.harvestDate)}</td>
                <td className="num">{s.planned} / {s.trayCount}</td>
                <td>
                  <a href={`/api/sowings/${s.id}/labels.pdf`} target="_blank" rel="noreferrer">{t('today.labels')}</a>{' '}
                  {canEdit &&
                    (confirming === s.id ? (
                      <>
                        <button className="danger" disabled={remove.isPending} onClick={() => remove.mutate(s.id)}>{t('planner.confirmRemove', { count: s.planned })}</button>
                        <button className="link" onClick={() => setConfirming(null)}>{t('common.no')}</button>
                      </>
                    ) : (
                      <button className="link" onClick={() => { remove.reset(); setConfirming(s.id); }}>{t('planner.remove')}</button>
                    ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {remove.isError && <p className="error">{errorText(t, remove.error)}</p>}
    </>
  );
}
