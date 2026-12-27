import { Link } from 'react-router';
import { api } from '../api';
import { Loading, LoadError, PriceLabel, usePageTitle } from '../components';
import { useI18n } from '../i18n';
import { useLoad } from '../useLoad';

export function NotificationsPage() {
  const { t, date } = useI18n();
  const { data, error, reload } = useLoad('notifications', api.notifications, () => 5000);
  usePageTitle(t('notificationsTitle'));
  return (
    <>
      <h1>{t('notificationsTitle')}</h1>
      {error && <LoadError code={error} onRetry={reload} />}
      {!data && !error && <Loading />}
      {data?.items.length === 0 && <p>{t('notificationsEmpty')}</p>}
      <ul className="rows" aria-live="polite" aria-relevant="additions">
        {data?.items.map((item) => (
          <li key={item.id} className="row row-notification">
            <div className="row-body">
              <h2>
                <Link to={`/articles/${item.articleId}`}>{t('priceMoved', { title: item.articleTitle })}</Link>
              </h2>
              <p className="muted">{date(item.createdAt)}</p>
            </div>
            {/* La nouvelle étiquette est collée par-dessus l'ancienne. */}
            <p className="relabel">
              <span className="visually-hidden">{t('oldPrice')} </span>
              <PriceLabel cents={item.oldPriceCents} old />
              <span className="visually-hidden">{t('currentPrice')} </span>
              <PriceLabel cents={item.newPriceCents} />
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}
