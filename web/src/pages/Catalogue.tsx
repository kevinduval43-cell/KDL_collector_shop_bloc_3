import { Link, useSearchParams } from 'react-router';
import { api, type Article } from '../api';
import { Loading, LoadError, Photo, PriceLabel, usePageTitle } from '../components';
import { useI18n } from '../i18n';
import { useLoad } from '../useLoad';

function Card({ article }: { article: Article }) {
  const { t, money } = useI18n();
  return (
    <li className="card">
      <div className="card-photo">
        <Photo src={article.photos[0]} title={article.title} />
        <PriceLabel cents={article.priceCents} />
      </div>
      <h2>
        <Link to={`/articles/${article.id}`}>{article.title}</Link>
      </h2>
      <p>{article.shippingCents === 0 ? t('freeShipping') : t('shipping', { amount: money(article.shippingCents) })}</p>
    </li>
  );
}

export function CataloguePage() {
  const { t, categoryName } = useI18n();
  const [params] = useSearchParams();
  const category = params.get('category') ?? '';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  const categories = useLoad('categories', api.categories);
  const articles = useLoad(`articles ${category} ${page}`, () => api.articles(category, page));
  usePageTitle(undefined);

  const link = (slug: string, target = 1) => {
    const query = new URLSearchParams();
    if (slug) query.set('category', slug);
    if (target > 1) query.set('page', String(target));
    return { pathname: '/', search: query.toString() };
  };
  const { data } = articles;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const filters = [{ slug: '', label: t('allCategories') }].concat(
    (categories.data?.items ?? []).map((item) => ({ slug: item.slug, label: categoryName(item) })),
  );

  return (
    <>
      <div className="intro">
        <h1>{t('heroTitle')}</h1>
        <p>{t('heroText')}</p>
      </div>
      <nav aria-label={t('filterLabel')} className="filters">
        <ul>
          {filters.map(({ slug, label }) => (
            <li key={slug}>
              <Link to={link(slug)} aria-current={slug === category ? 'page' : undefined} preventScrollReset>
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {articles.error && <LoadError code={articles.error} onRetry={articles.reload} />}
      {!data && !articles.error && <Loading />}
      {data && (
        <>
          <p className="count" role="status">
            {data.total === 0 ? t('emptyCatalogue') : data.total === 1 ? t('resultCountOne') : t('resultCount', { count: data.total })}
          </p>
          <ul className={`cards${page === 1 && !category ? ' cards-featured' : ''}`}>
            {data.items.map((article) => (
              <Card key={article.id} article={article} />
            ))}
          </ul>
          {pages > 1 && (
            <nav aria-label={t('pagination')} className="pagination">
              {page > 1 && <Link to={link(category, page - 1)}>{t('previousPage')}</Link>}
              <span>{t('pageOf', { page, pages })}</span>
              {page < pages && <Link to={link(category, page + 1)}>{t('nextPage')}</Link>}
            </nav>
          )}
        </>
      )}
    </>
  );
}
