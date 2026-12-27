import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, errorCode, type Article } from '../api';
import { useAuth } from '../auth';
import { Loading, LoadError, Photo, PriceLabel, usePageTitle } from '../components';
import { useI18n } from '../i18n';
import { useLoad } from '../useLoad';

function Follow({ article }: { article: Article }) {
  const { t, errorText } = useI18n();
  const { has } = useAuth();
  const [followed, setFollowed] = useState(article.followed ?? false);
  const [error, setError] = useState<string>();
  if (!has('buyer')) return <p className="muted">{t('signInToFollow')}</p>;

  const follow = async () => {
    setError(undefined);
    try {
      await api.follow(article.id);
      setFollowed(true);
    } catch (failure) {
      setError(errorCode(failure));
    }
  };
  return (
    <div className="follow">
      {!followed && (
        <button type="button" className="button" onClick={() => void follow()}>
          {t('follow')}
        </button>
      )}
      <p role="status">
        {followed && <strong>{t('following')}. </strong>}
        {t('followHint')}
      </p>
      {error && <p role="alert" className="field-error">{errorText(error)}</p>}
    </div>
  );
}

export function ArticlePage() {
  const { id = '' } = useParams();
  const { t, money, categoryName } = useI18n();
  const { signedIn } = useAuth();
  const { data: article, error, reload } = useLoad(`article ${id} ${signedIn}`, () => api.article(id));
  const [selected, setSelected] = useState(0);
  usePageTitle(article?.title);

  if (error) {
    return (
      <>
        {/* Un identifiant mal formé dans l'adresse ne désigne aucun article. */}
        <LoadError code={error === 'VALIDATION_ERROR' ? 'NOT_FOUND' : error} onRetry={reload} />
        <Link to="/">{t('backToCatalogue')}</Link>
      </>
    );
  }
  if (!article) return <Loading />;
  const total = article.priceCents + article.shippingCents;
  return (
    <article className="detail">
      <div className="detail-photos">
        <Photo src={article.photos[selected]} title={article.title} />
        {article.photos.length > 1 && (
          <ul className="thumbnails">
            {article.photos.map((photo, index) => (
              <li key={photo + index}>
                <button type="button" aria-pressed={index === selected} onClick={() => setSelected(index)}>
                  <Photo src={photo} title={`${article.title} (${index + 1})`} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <Link to={{ pathname: '/', search: `category=${article.category.slug}` }}>{categoryName(article.category)}</Link>
        <h1>{article.title}</h1>
        <PriceLabel cents={article.priceCents} large />
        <p>
          {article.shippingCents === 0 ? t('freeShipping') : t('shipping', { amount: money(article.shippingCents) })}
          <br />
          {t('total', { amount: money(total) })}
        </p>
        <h2>{t('description')}</h2>
        <p className="prose">{article.description}</p>
        {article.status ? (
          <p>
            <strong>{t('yourArticle')}</strong>, <Link to="/mes-articles">{t('navMine')}</Link>
          </p>
        ) : (
          <Follow key={`${article.id} ${article.followed}`} article={article} />
        )}
      </div>
    </article>
  );
}
