import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { api, errorCode, type Article } from '../api';
import { Field, Loading, LoadError, Photo, PriceLabel, usePageTitle } from '../components';
import { parseEuros } from '../format';
import { useI18n } from '../i18n';
import { useLoad } from '../useLoad';

const PENDING_REFRESH_MS = 1500;
const IDLE_REFRESH_MS = 15_000;

function PriceForm({ article, onChanged }: { article: Article; onChanged: (article: Article) => void }) {
  const { t, errorText } = useI18n();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string>();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const cents = parseEuros(value);
    if (!cents) return setError(t('errPrice'));
    try {
      onChanged(await api.changePrice(article.id, cents));
      setValue('');
      setError(undefined);
    } catch (failure) {
      setError(errorText(errorCode(failure)));
    }
  };
  return (
    <form className="price-form" onSubmit={(event) => void submit(event)} noValidate>
      <Field label={t('newPrice')} error={error}>
        {(control) => <input {...control} inputMode="decimal" autoComplete="off" value={value} onChange={(event) => { setValue(event.target.value); setError(undefined); }} />}
      </Field>
      <button type="submit" className="button-quiet">{t('changePrice')}</button>
    </form>
  );
}

export function MyArticlesPage() {
  const { t, money } = useI18n();
  const submitted = (useLocation().state as { submitted?: string } | null)?.submitted;
  const [announcement, setAnnouncement] = useState(submitted ? t('announceSubmitted', { title: submitted }) : '');
  const { data, error, reload } = useLoad('mine', api.mine, (loaded) =>
    loaded?.items.some((article) => article.status === 'pending') ? PENDING_REFRESH_MS : IDLE_REFRESH_MS,
  );
  const known = useRef(new Map<string, Article['status']>());
  usePageTitle(t('mineTitle'));

  // Annonce chaque décision du contrôle, sans que le vendeur recharge la page.
  useEffect(() => {
    for (const { id, title, status } of data?.items ?? []) {
      if (known.current.get(id) === 'pending' && status && status !== 'pending') {
        setAnnouncement(t(`announce_${status}`, { title }));
      }
      known.current.set(id, status);
    }
  }, [data, t]);

  return (
    <>
      <div className="title-row">
        <h1>{t('mineTitle')}</h1>
        <Link to="/vendre" className="button">
          {t('sellTitle')}
        </Link>
      </div>
      <p role="status" className="announcement">
        {announcement}
      </p>
      {error && <LoadError code={error} onRetry={reload} />}
      {!data && !error && <Loading />}
      {data?.items.length === 0 && <p>{t('mineEmpty')}</p>}
      <ul className="rows">
        {data?.items.map((article) => (
          <li key={article.id} className={`row row-${article.status}`}>
            <Photo src={article.photos[0]} title={article.title} />
            <div className="row-body">
              <h2>{article.title}</h2>
              <p>
                <span className={`status status-${article.status}`}>{t(`status_${article.status ?? 'pending'}`)}</span>
              </p>
              {article.reasons && article.reasons.length > 0 && (
                <>
                  <p>{t('reasonsTitle')}</p>
                  <ul className="reasons">
                    {article.reasons.map((reason) => (
                      <li key={reason}>{t(`reason_${reason}`)}</li>
                    ))}
                  </ul>
                </>
              )}
              {article.status === 'published' && (
                <>
                  <Link to={`/articles/${article.id}`}>{t('viewArticle')}</Link>
                  <PriceForm
                    article={article}
                    onChanged={(changed) => {
                      setAnnouncement(t('priceChanged', { title: changed.title, amount: money(changed.priceCents) }));
                      reload();
                    }}
                  />
                </>
              )}
            </div>
            <div className="row-price">
              <PriceLabel cents={article.priceCents} />
              <p>{t('commissionOf', { amount: money(article.commissionCents ?? 0) })}</p>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
