import { addDays, type Step, STEPS } from '@pousse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Art, type ArtName } from '../components/illustrations';
import { SetupReminder } from '../components/SetupReminder';
import { Kpi, Kpis } from '../components/ui';
import { api } from '../lib/api';
import { longDate, shortDate, todayIso } from '../lib/format';
import { errorText } from '../lib/sales';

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
  trayIds: string[];
}

const STEP_ART: Record<Step, ArtName> = { cold: 'seeds', soak: 'seeds', sow: 'planner', light: 'shelves', harvest: 'preparation' };

/** Dernière validation, affichée en haut : la tâche terminée disparaît de la liste. */
interface Done {
  task: Task;
  result: CompleteResult;
  /** Une saisie annulée puis refaite est une nouvelle saisie, à nouveau annulable. */
  at: number;
}

export function TodayPage({ name, isOwner }: { name: string; isOwner: boolean }) {
  const { t } = useTranslation();
  const [date, setDate] = useState(todayIso);
  const tasks = useQuery({ queryKey: ['tasks', date], queryFn: () => api<{ tasks: Task[] }>(`/tasks?date=${date}`) });
  const [done, setDone] = useState<Done | null>(null);
  const isToday = date === todayIso();
  const list = tasks.data?.tasks ?? [];
  const late = list.filter((x) => x.overdue).length;

  return (
    <section>
      <h1>{t('today.title', { name })}</h1>
      {isOwner && <SetupReminder />}
      <div className="row">
        <h2>{t('today.tasksFor', { date: longDate(date) })}</h2>
        <div className="stepper">
          <button className="secondary" onClick={() => setDate(addDays(date, -1))} aria-label={t('today.prev')}>←</button>
          {!isToday && <button className="secondary" onClick={() => setDate(todayIso())}>{t('today.backToday')}</button>}
          <button className="secondary" onClick={() => setDate(addDays(date, 1))} aria-label={t('today.next')}>→</button>
        </div>
      </div>
      {list.length > 0 && (
        <Kpis compact>
          {STEPS.map((step) => {
            const trays = list.filter((x) => x.step === step).reduce((s, x) => s + x.trays, 0);
            return trays > 0 && <Kpi key={step} label={t(`steps.${step}`)} value={trays} sub={t('today.kpiTrays', { count: trays })} />;
          })}
          <Kpi label={t('today.kpiLate')} value={late} tone={late ? 'bad' : 'ok'} sub={t('today.kpiOf', { count: list.length })} />
        </Kpis>
      )}
      {done && <DoneNotice key={done.at} done={done} onClose={() => setDone(null)} />}
      {tasks.isLoading && <p>{t('common.loading')}</p>}
      {tasks.isError && <p className="error">{t('common.error')}</p>}
      {tasks.data?.tasks.length === 0 && <p className="muted">{t('today.empty')}</p>}
      <div className="tasks">
        {tasks.data?.tasks.map((task) => <TaskCard key={`${task.sowingId}-${task.step}`} task={task} onDone={(result) => setDone({ task, result, at: Date.now() })} />)}
      </div>
    </section>
  );
}

function DoneNotice({ done: { task, result }, onClose }: { done: Done; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const undo = useMutation({
    mutationFn: () => api<{ undone: number }>(`/sowings/${task.sowingId}/undo`, { method: 'POST', json: { step: task.step, trayIds: result.trayIds } }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['tasks'] }), qc.invalidateQueries({ queryKey: ['stock'] })]),
  });
  return (
    <div className="card row" role="status">
      <span>
        <strong>{task.variety} · {t(`steps.${task.step}`)}</strong> :{' '}
        {undo.data ? t('today.undone', { count: undo.data.undone }) : t('today.result', { updated: result.updated })}
        {!undo.data && result.skipped > 0 && <> {t('today.skipped', { skipped: result.skipped })}</>}
        {!undo.data && result.harvestLot && <> {t('today.lot', { lot: result.harvestLot })}</>}
        {undo.isError && <span className="error"> {errorText(t, undo.error)}</span>}
      </span>
      <span className="actions">
        {!undo.data && result.trayIds.length > 0 && (
          <button className="secondary" disabled={undo.isPending} onClick={() => undo.mutate()}>{t('today.undo')}</button>
        )}
        <button className="link" onClick={onClose}>{t('common.close')}</button>
      </span>
    </div>
  );
}

function TaskCard({ task, onDone }: { task: Task; onDone: (r: CompleteResult) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [weight, setWeight] = useState('');
  const complete = useMutation({
    mutationFn: () =>
      api<CompleteResult>(`/sowings/${task.sowingId}/complete`, {
        method: 'POST',
        json: { step: task.step, ...(weight ? { totalWeightGrams: Number(weight) } : {}) },
      }),
    onSuccess: async (r) => {
      onDone(r);
      await qc.invalidateQueries({ queryKey: ['tasks'] });
    },
  });

  return (
    <div className={`card task step-${task.step}`}>
      <Art name={STEP_ART[task.step]} />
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
        {task.step === 'cold' || task.step === 'soak' || task.step === 'sow' ? (
          <a className="button secondary" href={`/api/sowings/${task.sowingId}/labels.pdf`} target="_blank" rel="noreferrer">
            {t('today.labels')}
          </a>
        ) : null}
        <button onClick={() => complete.mutate()} disabled={complete.isPending}>{t('today.done')}</button>
      </div>
      {complete.isError && <p className="error">{t('common.error')}</p>}
    </div>
  );
}
