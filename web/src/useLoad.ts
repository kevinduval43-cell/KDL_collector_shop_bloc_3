import { useCallback, useEffect, useState } from 'react';
import { errorCode } from './api';

interface State<T> {
  key: string;
  data?: T;
  error?: string;
}

/**
 * Charge une donnée, puis la recharge à l'intervalle donné tant que l'onglet est visible.
 * `key` identifie la demande : une réponse arrivée après un changement de clé est ignorée.
 */
export function useLoad<T>(key: string, load: () => Promise<T>, refreshMs?: (data: T | undefined) => number) {
  const [state, setState] = useState<State<T>>({ key });
  const [version, setVersion] = useState(0);
  const current: State<T> = state.key === key ? state : { key };

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    const run = async () => {
      if (!document.hidden) {
        try {
          const data = await load();
          if (active) setState({ key, data });
          if (active && refreshMs) timer = window.setTimeout(run, refreshMs(data));
          return;
        } catch (error) {
          // Une erreur passagère n'efface pas ce qui est déjà affiché.
          if (active) setState((previous) => ({ key, data: previous.key === key ? previous.data : undefined, error: errorCode(error) }));
        }
      }
      if (active && refreshMs) timer = window.setTimeout(run, refreshMs(undefined));
    };
    void run();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` résume les paramètres de `load`
  }, [key, version]);

  const reload = useCallback(() => setVersion((value) => value + 1), []);
  return { data: current.data, error: current.error, reload };
}
