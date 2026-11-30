import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';

export type ApiResponse<T> = { success: true; data: T } | { success: false; error: { code: string; message: string } };
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://127.0.0.1:4000';

const ACCESS_KEY = 'restaurantos.accessToken';
const CSRF_KEY = 'restaurantos.csrfToken';
const IDEMPOTENCY_KEY_PREFIX = 'restaurantos.idempotency.';
const keyCreations = new Map<string, Promise<string>>();

class ApiRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

async function operationStorageKey(scope: string, path: string, options: RequestInit) {
  const session = await getSession();
  const body = typeof options.body === 'string' ? options.body : '';
  const identity = [API_URL, scope, session?.accessToken ?? 'anonymous', options.method ?? 'GET', path, body].join('\n');
  const fingerprint = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, identity);
  return `${IDEMPOTENCY_KEY_PREFIX}${fingerprint}`;
}

async function loadOrCreateIdempotencyKey(storageKey: string): Promise<string> {
  const active = keyCreations.get(storageKey);
  if (active) return active;
  const pending = (async () => {
    const stored = await SecureStore.getItemAsync(storageKey);
    if (stored) {
      try {
        const record = JSON.parse(stored) as { key?: unknown };
        if (typeof record.key === 'string' && record.key.length >= 8 && record.key.length <= 200) return record.key;
      } catch { /* Replace an invalid local record with a fresh operation key. */ }
    }
    const key = `mobile-${Crypto.randomUUID()}`;
    await SecureStore.setItemAsync(storageKey, JSON.stringify({ key, createdAt: new Date().toISOString() }));
    return key;
  })();
  keyCreations.set(storageKey, pending);
  try { return await pending; }
  finally { if (keyCreations.get(storageKey) === pending) keyCreations.delete(storageKey); }
}

async function clearIdempotencyKey(storageKey: string) {
  try { await SecureStore.deleteItemAsync(storageKey); } catch { /* Retaining a successful key is safe: the server replays its result. */ }
}

export async function saveSession(accessToken: string, csrfToken: string) {
  await SecureStore.setItemAsync(ACCESS_KEY, accessToken);
  await SecureStore.setItemAsync(CSRF_KEY, csrfToken);
}
export async function clearSession() {
  await SecureStore.deleteItemAsync(ACCESS_KEY);
  await SecureStore.deleteItemAsync(CSRF_KEY);
}
export async function getSession() {
  const [accessToken, csrfToken] = await Promise.all([SecureStore.getItemAsync(ACCESS_KEY), SecureStore.getItemAsync(CSRF_KEY)]);
  return accessToken && csrfToken ? { accessToken, csrfToken } : null;
}

export async function apiRequest<T>(path: string, options: RequestInit = {}, mutation = false): Promise<T> {
  const session = await getSession();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`${API_URL}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(session?.accessToken ? { Authorization: `Bearer ${session.accessToken}` } : {}),
        ...(mutation && session?.csrfToken ? { 'X-CSRF-Token': session.csrfToken } : {}),
        ...options.headers,
      },
      signal: controller.signal,
    });
    const body = (await response.json()) as ApiResponse<T>;
    if (!response.ok || !body.success) {
      const message = body.success ? 'Request failed' : body.error.message;
      throw new ApiRequestError(message, response.status, body.success ? 'REQUEST_FAILED' : body.error.code);
    }
    return body.data;
  } catch (cause) {
    if (cause instanceof Error && (cause.name === 'AbortError' || /fetch|network/i.test(cause.message))) {
      throw new Error(`Cannot reach backend at ${API_URL}. Use ADB reverse port 4000 and keep the backend running.`);
    }
    throw cause;
  } finally {
    clearTimeout(timeout);
  }
}

/** Sends a mutation with a device-persisted key that survives screen and app restarts. */
export async function apiRequestIdempotent<T>(path: string, options: RequestInit, scope: string): Promise<T> {
  const storageKey = await operationStorageKey(scope, path, options);
  const key = await loadOrCreateIdempotencyKey(storageKey);
  const headers = new Headers(options.headers);
  headers.set('Idempotency-Key', key);
  try {
    const result = await apiRequest<T>(path, { ...options, headers }, true);
    await clearIdempotencyKey(storageKey);
    return result;
  } catch (cause) {
    // A completed 4xx response means the server rejected the operation. Keep keys
    // for timeouts, network errors, rate limits and 5xx because commit state is uncertain.
    if (cause instanceof ApiRequestError && cause.status >= 400 && cause.status < 500 && cause.status !== 408 && cause.status !== 429) {
      await clearIdempotencyKey(storageKey);
    }
    throw cause;
  }
}

export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
  const session = await getSession();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      body: form,
      headers: {
        Accept: 'application/json',
        ...(session?.accessToken ? { Authorization: `Bearer ${session.accessToken}` } : {}),
        ...(session?.csrfToken ? { 'X-CSRF-Token': session.csrfToken } : {}),
      },
      signal: controller.signal,
    });
    const body = (await response.json()) as ApiResponse<T>;
    if (!response.ok || !body.success) {
      throw new Error(body.success ? 'Upload failed' : body.error.message);
    }
    return body.data;
  } catch (cause) {
    if (cause instanceof Error && (cause.name === 'AbortError' || /fetch|network/i.test(cause.message))) {
      throw new Error(`Cannot reach backend at ${API_URL}. Use ADB reverse port 4000 and keep the backend running.`);
    }
    throw cause;
  } finally {
    clearTimeout(timeout);
  }
}
