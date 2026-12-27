import '@fontsource/sansita/700.css';
import '@fontsource-variable/atkinson-hyperlegible-next';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App';
import { restoreSession } from './auth';
import { I18nProvider } from './i18n';

if (await restoreSession()) {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <I18nProvider>
          <App />
        </I18nProvider>
      </BrowserRouter>
    </StrictMode>,
  );
}
