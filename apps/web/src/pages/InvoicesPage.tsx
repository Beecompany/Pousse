import { addDays } from '@pousse/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { InvoiceMails } from '../components/InvoiceMails';
import { Kpi, Kpis, Pill, type Tone } from '../components/ui';
import { api } from '../lib/api';
import { openPdf, postPdf, useInvoice, useInvoices, useReminders } from '../lib/billing';
import { dateWithYear, todayIso } from '../lib/format';
import { chf, errorText } from '../lib/sales';

const TONES: Record<string, Tone> = { issued: 'info', partially_paid: 'warn', paid: 'ok' };

type Tab = 'open' | 'all' | 'reminders' | 'bank';

/** Factures, avoirs, paiements, relances et export (M9). */
export function InvoicesPage({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('open');
  const [open, setOpen] = useState<string | null>(null);

  return (
    <section>
      <div className="row">
        <h1>{t('billing.title')}</h1>
        <div className="segmented">
          {(['open', 'all', 'reminders', 'bank'] as const).map((k) => (
            <button key={k} className={tab === k ? '' : 'secondary'} onClick={() => setTab(k)}>
              {t(`billing.tabs.${k}`)}
            </button>
          ))}
        </div>
      </div>
      {canEdit && (tab === 'open' || tab === 'all') && <RunForm />}
      {(tab === 'open' || tab === 'all') && <InvoiceList status={tab} onOpen={setOpen} selected={open} />}
      {tab === 'reminders' && <Reminders canEdit={canEdit} />}
      {tab === 'bank' && <Bank canEdit={canEdit} />}
      {open && (tab === 'open' || tab === 'all') && <InvoiceCard id={open} canEdit={canEdit} onClose={() => setOpen(null)} />}
    </section>
  );
}

function RunForm() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const today = todayIso();
  const run = useMutation({
    mutationFn: (json: { until: string; issueDate: string }) => api<{ created: Array<{ number: string }> }>('/invoices/run', { method: 'POST', json }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['invoices'] }),
  });
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    run.mutate({ until: String(f.get('until')), issueDate: String(f.get('issueDate')) });
  }
  return (
    <form className="card grid-form" onSubmit={onSubmit}>
      <label>
        {t('billing.until')}
        <input type="date" name="until" defaultValue={today} required />
      </label>
      <label>
        {t('billing.issueDate')}
        <input type="date" name="issueDate" defaultValue={today} required />
      </label>
      <button type="submit" disabled={run.isPending}>{t('billing.run')}</button>
      {run.data && <span className="muted">{t('billing.created', { count: run.data.created.length })}</span>}
      {run.isError && <span className="error">{errorText(t, run.error)}</span>}
      <p className="muted wide">{t('billing.runHelp')}</p>
    </form>
  );
}

function InvoiceList({ status, onOpen, selected }: { status: 'open' | 'all'; onOpen: (id: string | null) => void; selected: string | null }) {
  const { t } = useTranslation();
  const list = useInvoices(status);
  if (list.isLoading) return <p>{t('common.loading')}</p>;
  if (!list.data?.length) return <p className="muted">{t('billing.empty')}</p>;
  const owed = list.data.filter((i) => i.balance > 0);
  const overdue = owed.filter((i) => i.dueDate < todayIso());
  const sum = (rows: typeof owed) => rows.reduce((s, i) => s + i.balance, 0);
  const due = sum(list.data);
  return (
    <>
      <Kpis>
        <Kpi label={t('billing.kpiDue')} value={chf(due)} sub={t('billing.kpiInvoices', { count: owed.length })} />
        <Kpi label={t('billing.kpiOverdue')} value={chf(sum(overdue))} tone={overdue.length ? 'bad' : 'ok'} sub={t('billing.kpiInvoices', { count: overdue.length })} />
      </Kpis>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t('billing.number')}</th>
              <th>{t('orders.customer')}</th>
              <th>{t('billing.date')}</th>
              <th>{t('billing.due')}</th>
              <th className="num">{t('billing.total')}</th>
              <th className="num">{t('billing.balance')}</th>
              <th>{t('orders.status')}</th>
            </tr>
          </thead>
          <tbody>
            {list.data.map((i) => (
              <tr key={i.id} className={i.status === 'cancelled' ? 'dim' : ''}>
                <td>
                  <button className="link strong" onClick={() => onOpen(selected === i.id ? null : i.id)}>{i.number}</button>
                </td>
                <td>{i.customer}</td>
                <td>{dateWithYear(i.issueDate)}</td>
                <td className={i.balance > 0 && i.dueDate < todayIso() ? 'late' : ''}>{i.kind === 'invoice' ? dateWithYear(i.dueDate) : '–'}</td>
                <td className="num">{chf(i.totalInclVat, i.currency)}</td>
                <td className="num">{i.balance ? chf(i.balance, i.currency) : '–'}</td>
                <td>
                  <Pill tone={i.kind === 'credit_note' ? 'neutral' : TONES[i.status]}>{t(`billing.status.${i.kind === 'credit_note' ? 'credit_note' : i.status}`)}</Pill>
                  {i.mailedAt && <span className="badge">{t('mail.badge')}</span>}
                  {i.reminderLevel > 0 && <span className="badge">{t('billing.reminderBadge', { level: i.reminderLevel })}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function InvoiceCard({ id, canEdit, onClose }: { id: string; canEdit: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const inv = useInvoice(id);
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['invoices'] });
    await qc.invalidateQueries({ queryKey: ['invoice', id] });
  };
  const pay = useMutation({ mutationFn: (json: unknown) => api(`/invoices/${id}/payments`, { method: 'POST', json }), onSuccess: refresh });
  const reverse = useMutation({ mutationFn: (pid: string) => api(`/invoices/${id}/payments/${pid}/reverse`, { method: 'POST' }), onSuccess: refresh });
  const credit = useMutation({ mutationFn: (json: unknown) => api(`/invoices/${id}/credit-note`, { method: 'POST', json }), onSuccess: refresh });
  if (!inv.data) return null;
  const i = inv.data;
  const isOpen = i.kind === 'invoice' && (i.status === 'issued' || i.status === 'partially_paid');

  return (
    <div className="card">
      <div className="row">
        <h2>
          {t(i.kind === 'invoice' ? 'billing.invoice' : 'billing.creditNote')} {i.number} · {i.customer.name}
        </h2>
        <div className="actions">
          <button className="secondary" onClick={() => openPdf(`/invoices/${id}/pdf`)}>{t('billing.pdf')}</button>
          {inv.data?.currency === 'EUR' && <a className="button secondary" href={`/api/invoices/${id}/facturx.xml`}>{t('billing.facturx')}</a>}
          <button className="link" onClick={onClose}>{t('common.close')}</button>
        </div>
      </div>
      {i.creditedNumber && <p className="muted">{t('billing.credits', { number: i.creditedNumber })}</p>}
      {i.note && <p className="muted">{i.note}</p>}
      <table>
        <tbody>
          {i.lines.map((l) => (
            <tr key={l.id}>
              <td>{l.description}</td>
              <td className="num">{l.quantity}</td>
              <td className="num">{chf(l.unitPrice, i.currency)}</td>
              <td className="num">{l.discountPercent ? `−${l.discountPercent} %` : ''}</td>
              <td className="num">{chf(l.lineTotal, i.currency)}</td>
            </tr>
          ))}
          <tr>
            <td colSpan={4}>{t('billing.totalExcl')}</td>
            <td className="num">{chf(i.totalExclVat, i.currency)}</td>
          </tr>
          {i.vat.map((v) => (
            <tr key={v.rate}>
              <td colSpan={4}>{t('billing.vatLine', { rate: v.rate, base: chf(v.base, i.currency) })}</td>
              <td className="num">{chf(v.vat, i.currency)}</td>
            </tr>
          ))}
          {i.rounding !== 0 && (
            <tr>
              <td colSpan={4}>{t('billing.rounding')}</td>
              <td className="num">{chf(i.rounding, i.currency)}</td>
            </tr>
          )}
          <tr>
            <td colSpan={4}><strong>{t('billing.total')}</strong></td>
            <td className="num"><strong>{chf(i.totalInclVat, i.currency)}</strong></td>
          </tr>
        </tbody>
      </table>
      <InvoiceMails invoice={i} canEdit={canEdit} />
      {i.payments.length > 0 && (
        <>
          <h3>{t('billing.payments')}</h3>
          <ul>
            {i.payments.map((p) => (
              <li key={p.id}>
                {dateWithYear(p.paidOn)} · {chf(p.amount, i.currency)} · {t(`billing.source.${p.source}`)} {p.reversalOf ? `· ${t('billing.reversal')}` : p.note ? `· ${p.note}` : ''}
                {canEdit && p.source === 'manual' && !p.reversalOf && !i.payments.some((x) => x.reversalOf === p.id) && (
                  <button className="link" disabled={reverse.isPending} onClick={() => reverse.mutate(p.id)}>{t('billing.reverse')}</button>
                )}
              </li>
            ))}
          </ul>
          {reverse.isError && <p className="error">{errorText(t, reverse.error)}</p>}
        </>
      )}
      {canEdit && isOpen && (
        <form
          className="inline wrap-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            pay.mutate({ amount: Number(f.get('amount')), paidOn: String(f.get('paidOn')) });
          }}
        >
          <label>
            {t('billing.amount')}
            <input name="amount" type="number" step="0.05" min="0.05" defaultValue={i.balance} required />
          </label>
          <label>
            {t('billing.paidOn')}
            <input name="paidOn" type="date" defaultValue={todayIso()} required />
          </label>
          <button type="submit">{t('billing.addPayment')}</button>
          {pay.isError && <span className="error">{errorText(t, pay.error)}</span>}
        </form>
      )}
      {canEdit && i.kind === 'invoice' && i.status === 'issued' && (
        <form
          className="inline wrap-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            credit.mutate({ reason: String(f.get('reason')) });
          }}
        >
          <label className="wide">
            {t('billing.creditReason')}
            <input name="reason" minLength={3} required />
          </label>
          <button type="submit" className="danger">{t('billing.makeCredit')}</button>
          {credit.isError && <span className="error">{errorText(t, credit.error)}</span>}
        </form>
      )}
    </div>
  );
}

function Reminders({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const list = useReminders();
  const remind = useMutation({
    mutationFn: (id: string) => postPdf(`/invoices/${id}/remind`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['reminders'] }),
  });
  const [asking, setAsking] = useState<{ id: string; level: number; again: boolean; to: string } | null>(null);
  const mail = useMutation({
    mutationFn: (m: { id: string; level: number; again: boolean }) => api(`/invoices/${m.id}/send`, { method: 'POST', json: { reminderLevel: m.level, again: m.again } }),
    onSuccess: () => setAsking(null),
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: ['reminders'] });
      await qc.invalidateQueries({ queryKey: ['invoice'] });
    },
  });
  if (list.isLoading) return <p>{t('common.loading')}</p>;
  if (!list.data?.length) return <p className="muted">{t('billing.noOverdue')}</p>;
  return (
    <div className="table-wrap">
      <p className="muted">{t('billing.remindersHelp')}</p>
      <table>
        <thead>
          <tr>
            <th>{t('billing.number')}</th>
            <th>{t('orders.customer')}</th>
            <th>{t('billing.due')}</th>
            <th className="num">{t('billing.balance')}</th>
            <th>{t('billing.lastReminder')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.data.map((r) => (
            <tr key={r.id}>
              <td>{r.number}</td>
              <td>{r.customer}</td>
              <td className="late">{dateWithYear(r.dueDate)}</td>
              <td className="num">{chf(r.balance)}</td>
              <td>
                {r.reminderLevel ? (
                  <button className="link" onClick={() => openPdf(`/invoices/${r.id}/reminder.pdf`)}>
                    {t('billing.reminderBadge', { level: r.reminderLevel })} · {dateWithYear(r.lastReminderOn!)}
                  </button>
                ) : (
                  '–'
                )}
              </td>
              <td>
                {canEdit && asking?.id !== r.id && (
                  <div className="actions">
                    {r.email && (r.nextLevel || r.reminderLevel > 0) && (
                      <button
                        className={r.mailed ? 'secondary' : ''}
                        onClick={() => {
                          mail.reset();
                          const level = r.nextLevel ?? r.reminderLevel;
                          setAsking({ id: r.id, level, again: r.mailed !== null, to: r.email! });
                        }}
                      >
                        {t(r.mailed ? 'mail.resendReminder' : 'mail.sendReminder', { level: r.nextLevel ?? r.reminderLevel })}
                      </button>
                    )}
                    {!r.email && <span className="muted small">{t('mail.noAddress')}</span>}
                    {r.nextLevel && <button className="secondary" onClick={() => remind.mutate(r.id)}>{t('billing.sendReminder', { level: r.nextLevel })}</button>}
                  </div>
                )}
                {asking?.id === r.id && (
                  <div>
                    <p>{t(asking.again ? 'mail.confirmReminderAgain' : 'mail.confirmReminder', { level: asking.level, to: asking.to })}</p>
                    <div className="actions">
                      <button className="secondary" onClick={() => setAsking(null)}>{t('common.cancel')}</button>
                      <button disabled={mail.isPending} onClick={() => mail.mutate(asking)}>{mail.isPending ? t('mail.sending') : t('mail.confirmSend')}</button>
                    </div>
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {mail.isError && <p className="error">{errorText(t, mail.error)}</p>}
      {remind.isError && <p className="error">{errorText(t, remind.error)}</p>}
    </div>
  );
}

interface CamtResult {
  matched: Array<{ number: string; amount: number; status: string }>;
  unmatched: Array<{ amount: number; reference: string | null; debtor: string | null; bookingDate: string }>;
  duplicates: number;
}

function Bank({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const today = todayIso();
  const [from, setFrom] = useState(addDays(today, -30));
  const [to, setTo] = useState(today);
  const upload = useMutation({
    mutationFn: async (file: File) =>
      api<CamtResult>('/payments/camt054', { method: 'POST', body: await file.text(), headers: { 'content-type': 'application/xml' } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['invoices'] }),
  });
  return (
    <>
      {canEdit && (
        <div className="card">
          <h2>{t('billing.camtTitle')}</h2>
          <p className="muted">{t('billing.camtHelp')}</p>
          <input type="file" accept=".xml,application/xml,text/xml" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
          {upload.isError && <p className="error">{errorText(t, upload.error)}</p>}
          {upload.data && (
            <div>
              <p>{t('billing.camtResult', { matched: upload.data.matched.length, unmatched: upload.data.unmatched.length, duplicates: upload.data.duplicates })}</p>
              <ul>
                {upload.data.matched.map((m) => (
                  <li key={m.number}>{m.number} · {chf(m.amount)} · {t(`billing.status.${m.status}`)}</li>
                ))}
                {upload.data.unmatched.map((u, k) => (
                  <li key={k} className="late">
                    {t('billing.unmatched')} : {dateWithYear(u.bookingDate)} · {chf(u.amount)} · {u.debtor ?? '?'} · {u.reference ?? t('billing.noReference')}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      <div className="card grid-form">
        <h2 className="wide">{t('billing.exportTitle')}</h2>
        <label>
          {t('common.from')}
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          {t('common.to')}
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <a className="button secondary" href={`/api/exports/accounting.csv?from=${from}&to=${to}`}>{t('billing.exportCsv')}</a>
        <a className="button secondary" href={`/api/exports/fec.txt?from=${from}&to=${to}`}>{t('billing.exportFec')}</a>
        <p className="muted wide">{t('billing.exportHelp')}</p>
      </div>
    </>
  );
}
