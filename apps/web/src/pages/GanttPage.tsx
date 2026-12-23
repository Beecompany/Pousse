import { CropGantt } from '../components/CropGantt';

/** Calendrier des cultures en cours et prévues, avec la charge de travail. */
export function GanttPage({ canEdit }: { canEdit: boolean }) {
  return (
    <section className="wide-page">
      <CropGantt canEdit={canEdit} />
    </section>
  );
}
