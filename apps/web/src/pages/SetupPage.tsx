import { nextSetupStep, SETUP_GROUPS, SETUP_KEYS, type SetupKey, type SetupStep } from '@pousse/shared';
import { useQueryClient } from '@tanstack/react-query';
import { type ComponentType, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import type { StepProps } from '../components/setup/common';
import { CostsStep, HygieneStep, IrrigationStep, MailStep, RoutesStep } from '../components/setup/extras';
import { FarmStep, OperationsStep, PaymentStep, TeamStep } from '../components/setup/farm';
import { SeedLotsStep, ShelvesStep, StockStep, VarietiesStep } from '../components/setup/production';
import { CustomersStep, PricesStep, ProductsStep } from '../components/setup/sales';
import type { Me } from '../lib/api';
import { errorText } from '../lib/sales';
import { type Setup, useFreshSetup, useSetup, useSetupChoice } from '../lib/setup';

const BODIES: Record<SetupKey, ComponentType<StepProps>> = {
  farm: FarmStep,
  payment: PaymentStep,
  operations: OperationsStep,
  team: TeamStep,
  varieties: VarietiesStep,
  stock: StockStep,
  seedLots: SeedLotsStep,
  shelves: ShelvesStep,
  products: ProductsStep,
  prices: PricesStep,
  customers: CustomersStep,
  routes: RoutesStep,
  hygiene: HygieneStep,
  costs: CostsStep,
  mail: MailStep,
  irrigation: IrrigationStep,
};
/** Étapes à formulaire unique : leur bouton enregistre et passe à la suite. */
const OWN_SUBMIT: SetupKey[] = ['farm', 'payment', 'operations', 'routes', 'costs'];
/** « Je travaille seul », « pas d'arrosage » : une réponse, pas un report. */
const ANSWERED: SetupKey[] = ['team', 'irrigation'];

const END = 'fin';
const path = (key: string | null) => `/configuration/${key ?? END}`;

/** Une saisie en cours dans l'étape, pas encore enregistrée ? */
function hasUnsaved(root: HTMLElement | null): boolean {
  if (!root) return false;
  if (root.querySelector('[data-editing]')) return true;
  return [...root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')].some((el) => {
    if (el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type)) return false;
    return el.type !== 'search' && el.value !== el.defaultValue;
  });
}

/** Configuration guidée : une étape à la fois, reprise là où on s'est arrêté. */
export function SetupPage({ me }: { me: Me }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const setup = useSetup();
  const { step: param } = useParams();

  // Toute saisie, dans n'importe quelle étape, met l'avancement à jour.
  useEffect(
    () =>
      qc.getMutationCache().subscribe((e) => {
        if (e.type === 'updated' && e.action.type === 'success') void qc.invalidateQueries({ queryKey: ['setup'] });
      }),
    [qc],
  );

  if (setup.isError && !setup.data) return <p className="error">{errorText(t, setup.error)}</p>;
  if (!setup.data) return <p>{t('common.loading')}</p>;
  const s = setup.data;
  const step = s.steps.find((x) => x.key === param);
  if (!step && param !== END) return <Navigate to={path(nextSetupStep(s.steps))} replace />;

  return (
    <section className="setup">
      <StepList setup={s} current={step?.key} />
      <div className="setup-main">{step ? <StepScreen key={step.key} me={me} step={step} /> : <EndScreen setup={s} />}</div>
    </section>
  );
}

function StepList({ setup: s, current }: { setup: Setup; current?: SetupKey }) {
  const { t } = useTranslation();
  const list = SETUP_GROUPS.map((g) => (
    <div key={g}>
      <h3>{t(`setup.groups.${g}`)}</h3>
      <ul>
        {s.steps.filter((x) => x.group === g).map((x) => (
          <li key={x.key}>
            <Link to={path(x.key)} aria-current={x.key === current ? 'step' : undefined} className={`setup-link ${x.status}`}>
              <span className="mark" aria-hidden>{x.status === 'done' ? '✓' : x.status === 'skipped' ? '…' : ''}</span>
              <span>{t(`setup.steps.${x.key}.title`)}<span className="sr-only"> ({t(`setup.status.${x.status}`)})</span></span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  ));
  return (
    <aside className="setup-side">
      <strong>{t('setup.title')}</strong>
      <progress max={s.essentialTotal} value={s.essentialDone} aria-label={t('setup.title')} />
      <p className="muted small">{t('setup.progress', { done: s.essentialDone, total: s.essentialTotal })}</p>
      <nav className="setup-wide" aria-label={t('setup.allSteps')}>{list}</nav>
      <details className="setup-narrow" key={current ?? END}>
        <summary>{t('setup.allSteps')}</summary>
        <nav aria-label={t('setup.allSteps')}>{list}</nav>
      </details>
    </aside>
  );
}

function StepScreen({ me, step }: { me: Me; step: SetupStep }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const fresh = useFreshSetup();
  const choice = useSetupChoice();
  const body = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLHeadingElement>(null);
  const [warned, setWarned] = useState(false);
  const [failed, setFailed] = useState<unknown>(null);
  const Body = BODIES[step.key];
  const key = step.key;
  const at = SETUP_KEYS.indexOf(key);
  const previous = SETUP_KEYS[at - 1];

  // Nouvelle étape : revenir en haut, et y amener le lecteur d'écran.
  useEffect(() => {
    window.scrollTo(0, 0);
    top.current?.focus({ preventScroll: true });
  }, []);

  const next = async () => {
    try {
      const s = await fresh();
      void navigate(path(nextSetupStep(s.steps, key)));
    } catch (e) {
      setFailed(e);
    }
  };
  /** Prévient une fois si une saisie serait perdue ; le deuxième clic quitte. */
  const guarded = (go: () => void) => () => {
    if (!warned && hasUnsaved(body.current)) setWarned(true);
    else go();
  };
  const later = async () => {
    try {
      const s = await choice.mutateAsync({ step: key, decision: ANSWERED.includes(key) ? 'confirmed' : 'skipped' });
      void navigate(path(nextSetupStep(s.steps, key)));
    } catch (e) {
      setFailed(e);
    }
  };
  const base = `setup.steps.${key}`;

  return (
    <>
      <p className="muted small">{t(`setup.groups.${step.group}`)} · {t(step.optional ? 'setup.optional' : 'setup.essential')}</p>
      <h1 ref={top} tabIndex={-1}>{t(`${base}.title`)}</h1>
      <p>{t(`${base}.why`)}</p>
      {step.status === 'done' && step.missing.length === 0 && <p className="setup-ok">✓ {t('setup.alreadyDone')}</p>}
      {step.blockedBy ? (
        <div className="card pending">
          <p>{t('setup.blocked', { step: t(`setup.steps.${step.blockedBy}.title`) })}</p>
          <Link className="button" to={path(step.blockedBy)}>{t('setup.goTo', { step: t(`setup.steps.${step.blockedBy}.title`) })}</Link>
        </div>
      ) : (
        <>
          <Hints step={step} />
          <div ref={body} onInput={() => setWarned(false)}><Body me={me} step={step} next={next} /></div>
        </>
      )}
      {warned && <p className="setup-warning" role="alert">{t('setup.unsaved')}</p>}
      {failed !== null && <p className="error" role="alert">{errorText(t, failed)}</p>}
      <div className="setup-nav">
        {previous ? <button className="link" onClick={guarded(() => void navigate(path(previous)))}>← {t('setup.previous')}</button> : <span />}
        <div className="actions">
          {step.status !== 'done' && (
            <button className="secondary" disabled={choice.isPending} onClick={guarded(() => void later())}>{t(ANSWERED.includes(key) ? `${base}.no` : 'setup.later')}</button>
          )}
          {step.status === 'done' && (
            <button className={OWN_SUBMIT.includes(key) ? 'secondary' : ''} onClick={guarded(() => void next())}>{t(OWN_SUBMIT.includes(key) ? 'setup.keepNext' : 'setup.next')}</button>
          )}
        </div>
      </div>
    </>
  );
}

/** Ce qui manque pour finir l'étape, puis ce qui pourra se compléter. */
function Hints({ step }: { step: SetupStep }) {
  const { t } = useTranslation();
  const text = (h: { code: string; count?: number }) => t(`setup.hints.${step.key}.${h.code}`, { count: h.count ?? 1 });
  if (!step.missing.length && !step.notes.length) return null;
  return (
    <ul className="setup-hints">
      {step.missing.map((h) => <li key={h.code} className="setup-warning">{text(h)}</li>)}
      {step.notes.map((h) => <li key={h.code} className="muted">{text(h)}</li>)}
    </ul>
  );
}

function EndScreen({ setup: s }: { setup: Setup }) {
  const { t } = useTranslation();
  const left = (optional: boolean) => s.steps.filter((x) => x.optional === optional && x.status !== 'done');
  const notes = s.steps.filter((x) => x.status === 'done' && x.notes.length);
  const item = (x: SetupStep, hints: SetupStep['missing']) => (
    <li key={x.key}>
      <span><strong>{t(`setup.steps.${x.key}.title`)}</strong> <span className="muted small">{hints.map((h) => t(`setup.hints.${x.key}.${h.code}`, { count: h.count ?? 1 })).join(' ')}</span></span>
      <Link to={path(x.key)}>{t('setup.open')}</Link>
    </li>
  );
  return (
    <>
      <h1>{t(s.ready ? 'setup.end.ready' : 'setup.end.notReady')}</h1>
      <p>{t(s.ready ? 'setup.end.readyText' : 'setup.end.notReadyText')}</p>
      {!s.ready && <div className="card"><strong>{t('setup.end.essential')}</strong><ul className="setup-list">{left(false).map((x) => item(x, x.missing))}</ul></div>}
      {s.ready && (
        <div className="setup-choices">
          <Link className="button secondary" to="/commandes"><strong>{t('setup.end.orders')}</strong><span>{t('setup.end.ordersText')}</span></Link>
          <Link className="button secondary" to="/planificateur"><strong>{t('setup.end.planner')}</strong><span>{t('setup.end.plannerText')}</span></Link>
        </div>
      )}
      {notes.length > 0 && <div className="card"><strong>{t('setup.end.notes')}</strong><ul className="setup-list">{notes.map((x) => item(x, x.notes))}</ul></div>}
      {left(true).length > 0 && <div className="card"><strong>{t('setup.end.optional')}</strong><ul className="setup-list">{left(true).map((x) => item(x, x.missing))}</ul></div>}
    </>
  );
}
