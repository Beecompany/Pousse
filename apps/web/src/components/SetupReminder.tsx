import { nextSetupStep } from '@pousse/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useSetup, useSetupChoice } from '../lib/setup';

/** Page Aujourd'hui : reprendre la configuration là où elle s'est arrêtée (dirigeant). */
export function SetupReminder() {
  const { t } = useTranslation();
  const setup = useSetup();
  const choice = useSetupChoice();
  const s = setup.data;
  if (!s || s.hidden || !s.pending) return null;
  const next = nextSetupStep(s.steps)!;
  return (
    <div className="card setup-reminder">
      <div>
        <strong>{t('setup.reminder.title')}</strong>
        <p className="muted">{t('setup.reminder.text', { done: s.essentialDone, total: s.essentialTotal, next: t(`setup.steps.${next}.title`) })}</p>
      </div>
      <div className="actions">
        <button className="link" disabled={choice.isPending} onClick={() => choice.mutate({ hidden: true })}>{t('setup.reminder.hide')}</button>
        <Link className="button" to="/configuration">{t(s.essentialDone ? 'setup.reminder.resume' : 'setup.reminder.start')}</Link>
      </div>
    </div>
  );
}
