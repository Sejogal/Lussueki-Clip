import AsyncStorage from '@react-native-async-storage/async-storage';
import { getApiUrl } from '@/config/api';
import { fetchWithTimeout } from '@/utils/fetchWithTimeout';

const SESSION_STORAGE_KEY = '@lk-clip/auth-session';

export type AuthUser = {
  id: number;
  name: string;
  email: string;
  plan?: 'free' | 'premium' | 'super_premium';
  login_count: number;
  last_login_at: string | null;
  created_at: string;
};

export type AuthSession = {
  accessToken: string;
  user: AuthUser;
};

type LoginResponse = {
  access_token: string;
  token_type: 'bearer';
  user: AuthUser;
};

export type WatchPayload = {
  title: string;
  category?: string;
  source_url: string;
  poster_url?: string | null;
  content_key: string;
  position_seconds?: number;
  duration_seconds?: number | null;
  count_view?: boolean;
};

export type HistoryItem = WatchPayload & {
  id: number;
  view_count: number;
  last_watched_at: string;
};

const OFFLINE_HISTORY_PREFIX = '@lk-clip/offline-history/';

function offlineHistoryKey(userId: number): string {
  return `${OFFLINE_HISTORY_PREFIX}${userId}`;
}

export async function getOfflineHistory(userId: number): Promise<HistoryItem[]> {
  try {
    const raw = await AsyncStorage.getItem(offlineHistoryKey(userId));
    const value = raw ? JSON.parse(raw) : [];
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export async function queueOfflineWatch(userId: number, payload: WatchPayload): Promise<void> {
  const current = await getOfflineHistory(userId);
  const next = current.filter((item) => item.content_key !== payload.content_key);
  next.unshift({
    ...payload,
    id: -Date.now(),
    view_count: 1,
    last_watched_at: new Date().toISOString(),
  } as HistoryItem);
  await AsyncStorage.setItem(offlineHistoryKey(userId), JSON.stringify(next.slice(0, 100)));
}

export async function clearOfflineWatch(userId: number, contentKey: string): Promise<void> {
  const current = await getOfflineHistory(userId);
  await AsyncStorage.setItem(offlineHistoryKey(userId), JSON.stringify(current.filter((item) => item.content_key !== contentKey)));
}

export async function clearOfflineHistory(userId: number): Promise<void> {
  await AsyncStorage.removeItem(offlineHistoryKey(userId));
}

export async function flushOfflineWatches(accessToken: string, userId: number): Promise<void> {
  const queued = await getOfflineHistory(userId);
  for (const item of [...queued].reverse()) {
    const { id: _id, view_count: _views, last_watched_at: _date, ...payload } = item;
    try {
      await registerWatch(accessToken, payload);
      await clearOfflineWatch(userId, item.content_key);
    } catch {
      break;
    }
  }
}

export type FavoriteResponse = {
  content_key: string;
  title: string;
  category: string | null;
  source_url: string;
  poster_url: string | null;
  added_at: string;
};

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
  }
}

// Algumas respostas (ex. DELETE /favorites, 204 No Content) vêm sem corpo —
// response.json() nesse caso lança "Unexpected end of input" em vez de
// devolver algo útil. Lemos como texto primeiro e só fazemos parse se
// houver conteúdo.
async function parseJsonBody<T>(response: Response): Promise<T> {
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

// O `detail` de um erro FastAPI tanto pode ser uma string simples (erros
// que nós mesmos levantamos, ex. HTTPException) quanto uma lista de erros
// de validação do Pydantic (422 — cada item com `msg`/`loc`). Sem isto, um
// 422 caía sempre na mensagem genérica, escondendo qual campo falhou.
function extractErrorDetail(detail: unknown): string {
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => (item && typeof item === 'object' && typeof (item as { msg?: unknown }).msg === 'string' ? (item as { msg: string }).msg : null))
      .filter((msg): msg is string => !!msg);
    if (messages.length > 0) return messages.join('; ');
  }
  return 'Não foi possível concluir a operação.';
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    // 20s, não os 12s por omissão: o backend (Render, plano gratuito)
    // "adormece" sem pedidos e demora a acordar no primeiro pedido depois
    // de inativo — um limite mais apertado aqui transformava esse
    // arranque lento, que resolve sozinho, num erro visível ao utilizador.
    response = await fetchWithTimeout(`${getApiUrl()}${path}`, {
      ...options,
      headers: {
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
    }, 20_000);
  } catch (error) {
    if (error instanceof Error) throw error;
    throw new Error('Não foi possível contactar o backend.');
  }

  if (!response.ok) {
    const body = await parseJsonBody<{ detail?: unknown } | null>(response).catch(() => null);
    throw new ApiError(extractErrorDetail(body?.detail), response.status);
  }

  return parseJsonBody<T>(response);
}

async function authenticatedRequest<T>(accessToken: string, path: string, options: RequestInit = {}): Promise<T> {
  return request<T>(path, {
    ...options,
    headers: { ...options.headers, Authorization: `Bearer ${accessToken}` },
  });
}

async function persistSession(session: AuthSession): Promise<AuthSession> {
  await AsyncStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  return session;
}

export async function getStoredSession(): Promise<AuthSession | null> {
  const raw = await AsyncStorage.getItem(SESSION_STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AuthSession;
  } catch {
    await AsyncStorage.removeItem(SESSION_STORAGE_KEY);
    return null;
  }
}

export async function signIn(email: string, password: string): Promise<AuthSession> {
  const response = await request<LoginResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  return persistSession({ accessToken: response.access_token, user: response.user });
}

export async function signUp(name: string, email: string, password: string): Promise<AuthSession> {
  await request<AuthUser>('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name, email, password }),
  });
  return signIn(email, password);
}

export async function signOut(): Promise<void> {
  await AsyncStorage.removeItem(SESSION_STORAGE_KEY);
}

export async function registerWatch(accessToken: string, payload: WatchPayload): Promise<void> {
  await authenticatedRequest(accessToken, '/users/me/history', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function getHistory(accessToken: string): Promise<HistoryItem[]> {
  return authenticatedRequest<HistoryItem[]>(accessToken, '/users/me/continue-watching');
}

export async function getProfile(accessToken: string): Promise<AuthUser> {
  return authenticatedRequest<AuthUser>(accessToken, '/users/me');
}

export async function getWatchHistory(accessToken: string): Promise<HistoryItem[]> {
  return authenticatedRequest<HistoryItem[]>(accessToken, '/users/me/history');
}

export async function getFavorites(accessToken: string): Promise<FavoriteResponse[]> {
  return authenticatedRequest<FavoriteResponse[]>(accessToken, '/users/me/favorites');
}

export async function addFavorite(accessToken: string, payload: Record<string, string | undefined>): Promise<FavoriteResponse> {
  return authenticatedRequest<FavoriteResponse>(accessToken, '/users/me/favorites', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function removeFavorite(accessToken: string, contentKey: string): Promise<void> {
  await authenticatedRequest<void>(accessToken, `/users/me/favorites/${encodeURIComponent(contentKey)}`, {
    method: 'DELETE',
  });
}
