import type { SetupStep } from '@pousse/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Me } from '../../lib/api';

export interface StepProps {
  me: Me;
  step: SetupStep;
  /** Passe à l'étape suivante encore à faire (après un enregistrement). */
  next: () => Promise<void>;
}

export interface Row {
  id: string;
  title: ReactNode;
  detail?: ReactNode;
  warning?: string | false;
  action?: ReactNode;
}

/** Ce qui existe déjà : l'étape le montre au lieu de le redemander. */
export function Existing({ rows }: { rows: Row[] }) {
  const { t } = useTranslation();
  if (!rows.length) return null;
  return (
    <div className="card">
      <strong>{t('setup.existing')}</strong>
      <ul className="setup-list">
        {rows.map((r) => (
          <li key={r.id}>
            <span>
              {r.title}
              {r.detail && <span className="muted small"> · {r.detail}</span>}
              {r.warning && <span className="setup-warning small"> · {r.warning}</span>}
            </span>
            {r.action}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Formulaire ouvert dans une étape : la page prévient avant de le quitter. */
export const Editing = ({ children }: { children: ReactNode }) => <div data-editing>{children}</div>;
