import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import fr from './fr.json';

// Tous les textes de l'interface sont ici ; ajouter « de » pour l'allemand.
void i18n.use(initReactI18next).init({
  resources: { fr: { translation: fr } },
  lng: 'fr',
  fallbackLng: 'fr',
  interpolation: { escapeValue: false },
});

export default i18n;
