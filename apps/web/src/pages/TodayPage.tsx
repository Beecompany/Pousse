import { addDays, type Step } from '@pousse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { longDate, shortDate, todayIso } from '../lib/format';

interface Task {
  sowingId: string;
  variety: string;
  step: Step;
  plannedDate: string;
  overdue: boolean;
  trays: number;
}

interface CompleteResult {
  updated: number;
  skipped: number;
  harvestLot?: string;
}

export function TodayPage({ name }: { name: string }) {
  const { t } = useTranslation();
  const [date, setDate] = useState(todayIso);
  const tasks = useQuery({ queryKey: ['tasks', date], queryFn: () => api<{ tasks: Task[] }>(`/tasks?date=${date}`) });
  const isToday = date === todayIso();

  return (
    <section>
      <h1>{t('today.title', { name })}</h1>
      <div className="row">
        <h2>{t('today.tasksFor', { date: longDate(date) })}</h2>
        <div className="actions">
          <button className="secondary" onClick={() => setDate(addDays(date, -1))} aria-label={t('today.prev')}>←</button>
          {!isToday && <button className="secondary" onClick={() => setDate(todayIso())}>{t('today.backToday')}</button>}
          <button className="secondary" onClick={() => setDate(addDays(date, 1))} aria-label={t('today.next')}>→</button>
        </div>
      </div>
      {tasks.isLoading && <p>{t('common.loading')}</p>}
      {tasks.isError && <p className="error">{t('common.error')}</p>}
      {tasks.data?.tasks.length === 0 && <p className="muted">{t('today.empty')}</p>}
      <div className="tasks">
        {tasks.data?.tasks.map((task) => <TaskCard key={`${task.sowingId}-${task.step}`} task={task} />)}
      </div>
    </section>
  );
}

function TaskCard({ task }: { task: Task }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [weight, setWeight] = useState('');
  const [result, setResult] = useState<CompleteResult | null>(null);
  const complete = useMutation({
    mutationFn: () =>
      api<CompleteResult>(`/sowings/${task.sowingId}/complete`, {
        method: 'POST',
        json: { step: task.step, ...(weight ? { totalWeightGrams: Number(weight) } : {}) },
      }),
    onSuccess: async (r) => {
      setResult(r);
      await qc.invalidateQueries({ queryKey: ['tasks'] });
    },
  });

  return (
    <div className={`card task step-${task.step}`}>
      <div className="task-head">
        <span className="badge">{t(`steps.${task.step}`)}</span>
        <strong>{task.variety}</strong>
        <span>{t('today.trays', { count: task.trays })}</span>
        {task.overdue && <span className="late">{t('today.overdue', { date: shortDate(task.plannedDate) })}</span>}
      </div>
      {task.step === 'harvest' && (
        <label>
          {t('today.totalWeight')}
          <input type="number" inputMode="decimal" min={0} value={weight} onChange={(e) => setWeight(e.target.value)} />
        </label>
      )}
      <div className="actions">
        {task.step === 'soak' || task.step === 'sow' ? (
          <a className="button secondary" href={`/api/sowings/${task.sowingId}/labels.pdf`} target="_blank" rel="noreferrer">
            {t('today.labels')}
          </a>
        ) : null}
        <button onClick={() => complete.mutate()} disabled={complete.isPending}>{t('today.done')}</button>
      </div>
      {complete.isError && <p className="error">{t('common.error')}</p>}
      {result && (
        <p className="muted">
          {t('today.result', { updated: result.updated })}
          {result.skipped > 0 && <> {t('today.skipped', { skipped: result.skipped })}</>}
          {result.harvestLot && <> {t('today.lot', { lot: result.harvestLot })}</>}
        </p>
      )}
    </div>
  );
}
