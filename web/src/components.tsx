import { useEffect, useId, useState, type ReactNode } from 'react';
import { useI18n } from './i18n';

/** L'étiquette de prix, comme celles posées à la pince dans les bazars. */
export function PriceLabel({ cents, large, old }: { cents: number; large?: boolean; old?: boolean }) {
  const { money } = useI18n();
  return (
    <span className={`price-label${large ? ' price-label-large' : ''}${old ? ' price-label-old' : ''}`}>{money(cents)}</span>
  );
}

export function Photo({ src, title }: { src: string | undefined; title: string }) {
  const { t } = useI18n();
  const [failed, setFailed] = useState<string>();
  if (!src || failed === src) return <span className="photo photo-empty">{t('photoMissing')}</span>;
  return (
    <img
      className="photo"
      src={src}
      alt={t('photoOf', { title })}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(src)}
    />
  );
}

export function usePageTitle(title: string | undefined) {
  useEffect(() => {
    document.title = title ? `${title}, Collector.shop` : 'Collector.shop';
  }, [title]);
}

export function LoadError({ code, onRetry }: { code: string; onRetry: () => void }) {
  const { t, errorText } = useI18n();
  return (
    <div className="alert" role="alert">
      <p>{errorText(code)}</p>
      <button type="button" className="button-quiet" onClick={onRetry}>
        {t('retry')}
      </button>
    </div>
  );
}

export function Loading() {
  return <p role="status">{useI18n().t('loading')}</p>;
}

interface ControlProps {
  id: string;
  'aria-invalid': boolean;
  'aria-describedby': string | undefined;
}

/** Relie étiquette, aide et erreur au champ pour les technologies d'assistance. */
export function Field(props: {
  label: string;
  hint?: ReactNode;
  error?: string;
  children: (control: ControlProps) => ReactNode;
}) {
  const id = useId();
  const described = [props.error && `${id}-error`, props.hint && `${id}-hint`].filter(Boolean).join(' ');
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      {props.children({ id, 'aria-invalid': Boolean(props.error), 'aria-describedby': described || undefined })}
      {props.error && (
        <p className="field-error" id={`${id}-error`}>
          {props.error}
        </p>
      )}
      {props.hint && (
        <p className="field-hint" id={`${id}-hint`}>
          {props.hint}
        </p>
      )}
    </div>
  );
}
