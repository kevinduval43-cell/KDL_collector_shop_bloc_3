import { accessToken, dropSession } from './auth';

export interface Category {
  id: string;
  slug: string;
  name: string;
}
export interface Article {
  id: string;
  title: string;
  description: string;
  category: Category;
  priceCents: number;
  shippingCents: number;
  photos: string[];
  followed?: boolean;
  /** Présents seulement pour le propriétaire. */
  status?: 'pending' | 'published' | 'rejected';
  reasons?: ('PHOTO_MISSING' | 'DESCRIPTION_TOO_SHORT' | 'CONTACT_INFO' | 'PRICE_SUSPICIOUS')[];
  commissionCents?: number;
}
export interface ArticlePage {
  items: Article[];
  page: number;
  pageSize: number;
  total: number;
}
export interface NewArticle {
  title: string;
  description: string;
  categoryId: string;
  priceCents: number;
  shippingCents: number;
  photos: string[];
}
export interface Notification {
  id: string;
  articleId: string;
  articleTitle: string;
  oldPriceCents: number;
  newPriceCents: number;
  createdAt: string;
}
export interface Alert {
  id: string;
  code: 'PRICE_JUMP' | 'PRICE_SUSPICIOUS';
  articleId: string;
  articleTitle: string | null;
  sellerId: string;
  oldPriceCents: number | null;
  priceCents: number;
  referenceMaxCents: number;
  createdAt: string;
}

export class ApiError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export const errorCode = (error: unknown) => (error instanceof ApiError ? error.code : 'DEFAULT');

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const token = accessToken();
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('NETWORK');
  }
  const payload = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
  if (response.ok && payload) return payload as T;
  if (response.status === 401) await dropSession();
  if (response.status === 429) throw new ApiError('TOO_MANY_REQUESTS');
  throw new ApiError(payload?.error?.code ?? 'DEFAULT');
}

type List<T> = { items: T[] };

export const api = {
  categories: () => request<List<Category>>('/categories'),
  articles: (category: string, page: number) =>
    request<ArticlePage>(`/articles?${new URLSearchParams({ category, page: String(page) })}`),
  article: (id: string) => request<Article>(`/articles/${encodeURIComponent(id)}`),
  submit: (article: NewArticle) => request<Article>('/articles', 'POST', article),
  mine: () => request<List<Article>>('/me/articles'),
  changePrice: (id: string, priceCents: number) =>
    request<Article>(`/articles/${encodeURIComponent(id)}/price`, 'PATCH', { priceCents }),
  follow: (id: string) => request<{ followed: boolean }>(`/articles/${encodeURIComponent(id)}/interest`, 'PUT'),
  notifications: () => request<List<Notification>>('/me/notifications'),
  createCategory: (name: string, referenceMaxCents: number) =>
    request<Category>('/admin/categories', 'POST', { name, referenceMaxCents }),
  alerts: () => request<List<Alert>>('/control/alerts'),
};
