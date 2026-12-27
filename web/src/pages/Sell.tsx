import { commissionCents } from '@collector/shared/pricing';
import { useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { api, errorCode } from '../api';
import { Field, usePageTitle } from '../components';
import { parseEuros, parsePhotoUrls, usefulLength } from '../format';
import { useI18n, type MessageKey } from '../i18n';
import { useLoad } from '../useLoad';

const SAMPLES = ['robot', 'appareil-photo', 'vinyle', 'cafetiere', 'console', 'affiche', 'telephone', 'voiture'];
const EMPTY = { title: '', categoryId: '', description: '', price: '', shipping: '', urls: '' };
type Errors = Partial<Record<'title' | 'categoryId' | 'price' | 'shipping' | 'urls', MessageKey>>;

export function SellPage() {
  const { t, money, errorText, categoryName } = useI18n();
  const navigate = useNavigate();
  const form = useRef<HTMLFormElement>(null);
  const categories = useLoad('categories', api.categories);
  const [values, setValues] = useState(EMPTY);
  const [samples, setSamples] = useState<string[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string>();
  const [sending, setSending] = useState(false);
  usePageTitle(t('sellTitle'));

  const set = (name: keyof typeof EMPTY) => (event: { target: { value: string } }) => {
    setValues((previous) => ({ ...previous, [name]: event.target.value }));
    clearError(name);
  };
  // L'erreur disparaît dès que le champ est repris ; il est revérifié à l'envoi.
  const clearError = (name: keyof typeof EMPTY) => setErrors((previous) => ({ ...previous, [name]: undefined }));
  const priceCents = parseEuros(values.price);
  const commission = priceCents ? commissionCents(priceCents) : undefined;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const title = values.title.trim();
    const shippingCents = parseEuros(values.shipping);
    const urls = parsePhotoUrls(values.urls);
    const found: Errors = {};
    if (title.length < 3 || title.length > 120) found.title = 'errTitle';
    if (!values.categoryId) found.categoryId = 'errCategory';
    if (!priceCents) found.price = 'errPrice';
    if (shippingCents === undefined) found.shipping = 'errShipping';
    if (urls.some((url) => !/^https:\/\/./i.test(url)) || urls.length + samples.length > 10) found.urls = 'errPhotos';
    setErrors(found);
    setFailure(undefined);
    if (Object.keys(found).length > 0 || !priceCents || shippingCents === undefined) {
      // Le premier champ fautif reçoit le focus une fois les erreurs affichées.
      window.setTimeout(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setSending(true);
    try {
      await api.submit({
        title,
        description: values.description,
        categoryId: values.categoryId,
        priceCents,
        shippingCents,
        photos: [...samples.map((name) => `/samples/${name}.svg`), ...urls],
      });
      await navigate('/mes-articles', { state: { submitted: title } });
    } catch (error) {
      setFailure(errorCode(error));
      setSending(false);
    }
  };
  const errorFor = (name: keyof Errors) => errors[name] && t(errors[name]);

  return (
    <>
      <h1>{t('sellTitle')}</h1>
      <p>{t('sellIntro')}</p>
      <form ref={form} className="sell" onSubmit={(event) => void submit(event)} noValidate>
        <div>
          <Field label={t('title')} error={errorFor('title')}>
            {(control) => <input {...control} value={values.title} onChange={set('title')} maxLength={120} required />}
          </Field>
          <Field label={t('category')} error={errorFor('categoryId') ?? (categories.error && errorText(categories.error))}>
            {(control) => (
              <select {...control} value={values.categoryId} onChange={set('categoryId')} required>
                <option value="">{t('chooseCategory')}</option>
                {categories.data?.items.map((category) => (
                  <option key={category.id} value={category.id}>
                    {categoryName(category)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field
            label={t('description')}
            hint={
              <>
                {t('descriptionHint')} <span>{t('usefulCount', { count: usefulLength(values.description) })}</span>
              </>
            }
          >
            {(control) => <textarea {...control} rows={6} value={values.description} onChange={set('description')} maxLength={5000} />}
          </Field>
          <fieldset>
            <legend>{t('photos')}</legend>
            <p className="field-hint">{t('photosHint')}</p>
            <div className="samples" role="group" aria-label={t('samplePhotos')}>
              {SAMPLES.map((name) => (
                <label key={name} className="sample">
                  <input
                    type="checkbox"
                    checked={samples.includes(name)}
                    onChange={(event) => {
                      setSamples((previous) => (event.target.checked ? [...previous, name] : previous.filter((item) => item !== name)));
                      clearError('urls');
                    }}
                  />
                  <img src={`/samples/${name}.svg`} alt={name.replace('-', ' ')} />
                </label>
              ))}
            </div>
            <Field label={t('photoUrls')} error={errorFor('urls')}>
              {(control) => <textarea {...control} rows={2} value={values.urls} onChange={set('urls')} />}
            </Field>
          </fieldset>
        </div>
        <div className="sell-money">
          <Field label={t('price')} error={errorFor('price')}>
            {(control) => <input {...control} inputMode="decimal" autoComplete="off" value={values.price} onChange={set('price')} required />}
          </Field>
          <Field label={t('shippingField')} error={errorFor('shipping')}>
            {(control) => <input {...control} inputMode="decimal" autoComplete="off" value={values.shipping} onChange={set('shipping')} required />}
          </Field>
          <section className="earnings" aria-live="polite" aria-label={t('commissionTitle')}>
            {priceCents && commission !== undefined ? (
              <dl>
                <dt>{t('commission')}</dt>
                <dd data-testid="commission">{money(commission)}</dd>
                <dt>{t('youReceive')}</dt>
                <dd className="earnings-net">{money(priceCents - commission)}</dd>
              </dl>
            ) : (
              <p>{t('commissionEmpty')}</p>
            )}
          </section>
          {(failure || Object.values(errors).some(Boolean)) && (
            <p role="alert" className="field-error">
              {failure ? errorText(failure) : t('errForm')}
            </p>
          )}
          <button type="submit" className="button" disabled={sending}>
            {t(sending ? 'submitting' : 'submitArticle')}
          </button>
        </div>
      </form>
    </>
  );
}
