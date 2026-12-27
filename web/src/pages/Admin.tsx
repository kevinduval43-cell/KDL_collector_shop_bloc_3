import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, errorCode } from '../api';
import { Field, Loading, LoadError, usePageTitle } from '../components';
import { parseEuros } from '../format';
import { useI18n } from '../i18n';
import { useLoad } from '../useLoad';

function Alerts() {
  const { t, money, date } = useI18n();
  const { data, error, reload } = useLoad('alerts', api.alerts, () => 5000);
  return (
    <section aria-labelledby="alerts">
      <h2 id="alerts">{t('alertsTitle')}</h2>
      {error && <LoadError code={error} onRetry={reload} />}
      {!data && !error && <Loading />}
      {data?.items.length === 0 && <p>{t('alertsEmpty')}</p>}
      {data && data.items.length > 0 && (
        // Zone défilante atteignable au clavier sur petit écran.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        <div className="table-scroll" role="region" aria-labelledby="alerts" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th scope="col">{t('alertCode')}</th>
                <th scope="col">{t('alertArticle')}</th>
                <th scope="col">{t('alertChange')}</th>
                <th scope="col">{t('alertCeiling')}</th>
                <th scope="col">{t('alertDate')}</th>
                <th scope="col">{t('alertSeller')}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((alert) => (
                <tr key={alert.id}>
                  <th scope="row">{t(`alert_${alert.code}`)}</th>
                  <td>
                    {/* Sans ancien prix, l'article a été refusé : il n'a pas de page publique. */}
                    {alert.oldPriceCents === null ? (
                      alert.articleTitle
                    ) : (
                      <Link to={`/articles/${alert.articleId}`}>{alert.articleTitle ?? alert.articleId.slice(0, 8)}</Link>
                    )}
                  </td>
                  <td>
                    {alert.oldPriceCents !== null && (
                      <>
                        <span className="visually-hidden">{t('oldPrice')} </span>
                        <del>{money(alert.oldPriceCents)}</del>{' '}
                        <span className="visually-hidden">{t('currentPrice')} </span>
                      </>
                    )}
                    {money(alert.priceCents)}
                  </td>
                  <td>{money(alert.referenceMaxCents)}</td>
                  <td>{date(alert.createdAt)}</td>
                  <td>{alert.sellerId}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function CategoryForm() {
  const { t, errorText } = useI18n();
  const [name, setName] = useState('');
  const [max, setMax] = useState('');
  const [errors, setErrors] = useState<{ name?: string; max?: string; form?: string }>({});
  const [created, setCreated] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const cents = parseEuros(max);
    const length = name.trim().length;
    setCreated('');
    const found = {
      name: length < 2 || length > 60 ? t('errCategoryName') : undefined,
      max: cents ? undefined : t('errPrice'),
    };
    setErrors(found);
    if (found.name || !cents) return;
    try {
      const category = await api.createCategory(name.trim(), cents);
      setCreated(t('categoryCreated', { name: category.name }));
      setName('');
      setMax('');
    } catch (failure) {
      setErrors({ form: errorText(errorCode(failure)) });
    }
  };
  return (
    <form className="category-form" onSubmit={(event) => void submit(event)} noValidate>
      <h2>{t('categoryTitle')}</h2>
      <Field label={t('categoryName')} error={errors.name}>
        {(control) => <input {...control} value={name} onChange={(event) => { setName(event.target.value); setErrors((previous) => ({ max: previous.max })); }} />}
      </Field>
      <Field label={t('categoryMax')} hint={t('categoryMaxHint')} error={errors.max}>
        {(control) => <input {...control} inputMode="decimal" value={max} onChange={(event) => { setMax(event.target.value); setErrors((previous) => ({ name: previous.name })); }} />}
      </Field>
      {errors.form && <p role="alert" className="field-error">{errors.form}</p>}
      <button type="submit" className="button">{t('createCategory')}</button>
      <p role="status">{created}</p>
    </form>
  );
}

export function AdminPage() {
  const { t } = useI18n();
  usePageTitle(t('adminTitle'));
  return (
    <>
      <h1>{t('adminTitle')}</h1>
      <Alerts />
      <CategoryForm />
    </>
  );
}
