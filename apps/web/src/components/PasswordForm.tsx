import { useTranslation } from 'react-i18next';

/** Nouveau mot de passe donné par le dirigeant à une personne. */
export function PasswordForm({ busy, onSubmit, onCancel }: { busy: boolean; onSubmit: (password: string) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  return (
    <form
      className="inline"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(String(new FormData(e.currentTarget).get('password')));
      }}
    >
      <input name="password" type="text" minLength={10} required autoFocus autoComplete="off" placeholder={t('team.newPassword')} aria-label={t('team.newPassword')} />
      <button disabled={busy}>{t('common.save')}</button>
      <button type="button" className="link" onClick={onCancel}>{t('common.cancel')}</button>
    </form>
  );
}
