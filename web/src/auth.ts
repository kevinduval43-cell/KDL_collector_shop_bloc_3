import { InMemoryWebStorage, UserManager, WebStorageStateStore, type User } from 'oidc-client-ts';
import { useSyncExternalStore } from 'react';

export type Role = 'buyer' | 'seller' | 'admin';

const SESSION_HINT = 'collector.session';
const home = `${window.location.origin}/`;

/**
 * Code d'autorisation avec PKCE. Les jetons restent en mémoire : ni localStorage, ni
 * sessionStorage. Seul l'état temporaire de la redirection passe par sessionStorage.
 */
const manager = new UserManager({
  authority: `${window.location.origin}/auth/realms/collector`,
  client_id: 'collector-web',
  redirect_uri: home,
  post_logout_redirect_uri: home,
  scope: 'openid',
  userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
  stateStore: new WebStorageStateStore({ store: window.sessionStorage }),
  automaticSilentRenew: true,
});

let user: User | null = null;
const listeners = new Set<() => void>();
const setUser = (next: User | null) => {
  user = next;
  listeners.forEach((listener) => listener());
};
manager.events.addUserLoaded(setUser);
manager.events.addUserUnloaded(() => setUser(null));
manager.events.addSilentRenewError(() => void manager.removeUser());
manager.events.addAccessTokenExpired(() => void manager.removeUser());

/** Seuls les chemins internes sont acceptés, pour éviter une redirection ouverte. */
export function safePath(value: unknown): string {
  return typeof value === 'string' && /^\/(?![/\\])/.test(value) ? value : '/';
}

const currentPath = () => window.location.pathname + window.location.search;
const pathFrom = (state: unknown) => safePath((state as { returnTo?: unknown } | undefined)?.returnTo);

/**
 * À appeler avant l'affichage. Renvoie false si le navigateur part vers la page de connexion.
 * Après un rechargement, la session Keycloak est reprise sans saisie (`prompt=none`).
 */
export async function restoreSession(): Promise<boolean> {
  const params = new URLSearchParams(window.location.search);
  if (params.has('state') && (params.has('code') || params.has('error'))) {
    let target: string;
    try {
      const signedIn = await manager.signinRedirectCallback();
      setUser(signedIn);
      sessionStorage.setItem(SESSION_HINT, '1');
      target = pathFrom(signedIn.state);
    } catch (error) {
      target = pathFrom((error as { state?: unknown }).state);
    }
    window.history.replaceState(null, '', target);
    return true;
  }
  if (!sessionStorage.getItem(SESSION_HINT)) return true;
  sessionStorage.removeItem(SESSION_HINT);
  try {
    await manager.signinRedirect({ prompt: 'none', state: { returnTo: currentPath() } });
    return false;
  } catch {
    return true;
  }
}

export const signIn = (locale: string) =>
  manager.signinRedirect({ state: { returnTo: currentPath() }, ui_locales: locale });

export async function signOut(): Promise<void> {
  sessionStorage.removeItem(SESSION_HINT);
  await manager.signoutRedirect();
}

export async function dropSession(): Promise<void> {
  sessionStorage.removeItem(SESSION_HINT);
  await manager.removeUser();
}

export const accessToken = () => user?.access_token;

export function rolesFromToken(token: string): Role[] {
  try {
    const payload = token.split('.')[1] ?? '';
    const claims = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as {
      realm_access?: { roles?: Role[] };
    };
    return claims.realm_access?.roles ?? [];
  } catch {
    return [];
  }
}

/** Les rôles ne servent qu'à l'affichage : l'API vérifie chaque droit. */
export function useAuth(): { signedIn: boolean; has: (role: Role) => boolean } {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => user,
  );
  const roles = current ? rolesFromToken(current.access_token) : [];
  return { signedIn: current !== null, has: (role) => roles.includes(role) };
}
