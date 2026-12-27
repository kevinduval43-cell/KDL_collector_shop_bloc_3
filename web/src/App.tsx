import { useEffect, useRef, type ReactNode } from 'react';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router';
import { signIn, signOut, useAuth, type Role } from './auth';
import { useI18n } from './i18n';
import { AdminPage } from './pages/Admin';
import { ArticlePage } from './pages/Article';
import { CataloguePage } from './pages/Catalogue';
import { MyArticlesPage } from './pages/MyArticles';
import { NotificationsPage } from './pages/Notifications';
import { SellPage } from './pages/Sell';

function Header() {
  const { t, language, setLanguage } = useI18n();
  const { signedIn, has } = useAuth();
  return (
    <header className="band">
      <div className="band-inner">
        <Link to="/" className="brand">
          Collector.shop
        </Link>
        <nav aria-label={t('navLabel')} className="nav">
          <NavLink to="/" end>
            {t('navCatalogue')}
          </NavLink>
          {has('seller') && <NavLink to="/vendre">{t('navSell')}</NavLink>}
          {has('seller') && <NavLink to="/mes-articles">{t('navMine')}</NavLink>}
          {signedIn && <NavLink to="/notifications">{t('navNotifications')}</NavLink>}
          {has('admin') && <NavLink to="/admin">{t('navAdmin')}</NavLink>}
        </nav>
        <div className="band-tools">
          <label className="visually-hidden" htmlFor="language">
            {t('language')}
          </label>
          <select id="language" value={language} onChange={(event) => setLanguage(event.target.value === 'en' ? 'en' : 'fr')}>
            <option value="fr">Français</option>
            <option value="en">English</option>
          </select>
          <button type="button" className="button-band" onClick={() => void (signedIn ? signOut() : signIn(language))}>
            {t(signedIn ? 'signOut' : 'signIn')}
          </button>
        </div>
      </div>
    </header>
  );
}

function Protected({ role, children }: { role?: Role; children: ReactNode }) {
  const { t, language } = useI18n();
  const { signedIn, has } = useAuth();
  if (!signedIn) {
    return (
      <div className="notice">
        <h1>{t('signInNeeded')}</h1>
        <button type="button" className="button" onClick={() => void signIn(language)}>
          {t('signIn')}
        </button>
      </div>
    );
  }
  if (role && !has(role)) return <Message text={t('roleNeeded')} />;
  return children;
}

function Message({ text }: { text: string }) {
  const { t } = useI18n();
  return (
    <div className="notice">
      <h1>{text}</h1>
      <Link to="/">{t('backToCatalogue')}</Link>
    </div>
  );
}

export function App() {
  const { t } = useI18n();
  const main = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const previous = useRef(pathname);

  // Après un changement de page, le lecteur d'écran et le clavier repartent du contenu.
  useEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    window.scrollTo(0, 0);
    main.current?.focus();
  }, [pathname]);

  return (
    <>
      <a className="skip" href="#contenu">
        {t('skip')}
      </a>
      <Header />
      <main id="contenu" ref={main} tabIndex={-1}>
        <Routes>
          <Route path="/" element={<CataloguePage />} />
          <Route path="/articles/:id" element={<ArticlePage />} />
          <Route path="/vendre" element={<Protected role="seller"><SellPage /></Protected>} />
          <Route path="/mes-articles" element={<Protected role="seller"><MyArticlesPage /></Protected>} />
          <Route path="/notifications" element={<Protected><NotificationsPage /></Protected>} />
          <Route path="/admin" element={<Protected role="admin"><AdminPage /></Protected>} />
          <Route path="*" element={<Message text={t('notFound')} />} />
        </Routes>
      </main>
    </>
  );
}
