const apiUrl = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:4000' : '')
let csrfToken = ''

export function setCsrfToken(token: string) { csrfToken = token }

export class ApiError extends Error {
  readonly status: number
  readonly code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export async function apiClient<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase()
  const headers = new Headers(options.headers || {})
  if (!headers.has('Content-Type') && typeof options.body === 'string') headers.set('Content-Type', 'application/json')
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrfToken) headers.set('X-CSRF-Token', csrfToken)

  const response = await fetch(`${apiUrl}${path}`, { ...options, method, headers, credentials: 'include' })
  const body = await response.json().catch(() => ({ success: false }))
  if (response.status === 401 && path !== '/api/auth/login' && path !== '/api/auth/me') {
    setCsrfToken('')
    window.dispatchEvent(new CustomEvent('restaurant:unauthorized'))
  }
  if (!response.ok) throw new ApiError(body.error?.message || 'Request failed', response.status, body.error?.code)
  return body.data
}

export const getApiUrl = () => apiUrl

export function post<T = any>(path: string, body?: unknown, idempotencyKey?: string) {
  return apiClient<T>(path, {
    method: 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  })
}
