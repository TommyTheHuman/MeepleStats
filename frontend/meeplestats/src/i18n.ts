import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import HttpBackend from 'i18next-http-backend';
import { Constants } from './model/Constants';

const SUPPORTED_LANGUAGES = ['en', 'it', 'de', 'fr'];

const detectLanguage = (): string => {
  const stored = localStorage.getItem(Constants.language);
  if (stored && SUPPORTED_LANGUAGES.includes(stored)) {
    return stored;
  }
  const browserLanguage = (navigator.language || 'en').split('-')[0].toLowerCase();
  return SUPPORTED_LANGUAGES.includes(browserLanguage) ? browserLanguage : 'en';
};

i18n
  .use(HttpBackend)
  .use(initReactI18next)
  .init({
    lng: detectLanguage(),
    fallbackLng: 'en',
    supportedLngs: SUPPORTED_LANGUAGES,
    backend: {
      loadPath: '/locales/{{lng}}/translation.json'
    },
    interpolation: {
      escapeValue: false
    }
  });

export default i18n;