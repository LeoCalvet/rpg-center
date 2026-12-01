export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

export const sessionHeader = 'X-Mesa-Sessao'

export async function request(path: string, options: RequestInit = {}, marker?: string | null): Promise<Response> {
  const headers = new Headers(options.headers)
  if (options.method && options.method !== 'GET') headers.set('X-Mesa-Request', '1')
  if (marker) headers.set(sessionHeader, marker)
  const response = await fetch(`/api${path}`, { ...options, headers })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new ApiError(response.status, body?.error ?? 'A mesa não conseguiu concluir a ação.')
  }
  return response
}

export function sendJSON(path: string, body: object, method: 'POST' | 'PATCH' | 'PUT' = 'POST', marker?: string | null): Promise<Response> {
  return request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, marker)
}

export function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Não foi possível conectar à mesa.'
}
