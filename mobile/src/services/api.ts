import * as SecureStore from 'expo-secure-store';

export type ApiResponse<T> = { success: true; data: T } | { success: false; error: { code: string; message: string } };
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://127.0.0.1:4000';

const ACCESS_KEY = 'restaurantos.accessToken';
const CSRF_KEY = 'restaurantos.csrfToken';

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
      throw new Error(message);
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
