import { useTranslation } from 'react-i18next';

export function TodayPage({ name }: { name: string }) {
  const { t } = useTranslation();
  return (
    <section>
      <h1>{t('today.title', { name })}</h1>
      <p className="muted">{t('today.intro')}</p>
    </section>
  );
}
