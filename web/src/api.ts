import type {
  ApiStatus,
  AppsResponse,
  LogsResponse,
  MetricCatalogResponse,
  PrometheusResponse,
  TraceSearchResponse,
} from './types'

async function request<T>(path: string, params?: Record<string, string>): Promise<T> {
  const query = new URLSearchParams(params)
  const suffix = query.size ? `?${query}` : ''
  const response = await fetch(`/api${path}${suffix}`, { cache: 'no-store' })
  const payload = await response.json().catch(() => ({})) as { error?: string; message?: string }

  if (!response.ok) {
    throw new Error(payload.error || payload.message || `Request failed (${response.status})`)
  }

  return payload as T
}

export const getStatus = () => request<ApiStatus>('/status')
export const getApps = () => request<AppsResponse>('/apps')
export const getAppMetrics = (app: string) => request<MetricCatalogResponse>(`/apps/${encodeURIComponent(app)}/metrics`)
export const getLogs = (app: string, range: string) => request<LogsResponse>('/logs', { service: app, range, limit: '200' })
export const getMetrics = (query: string, range: string) => request<PrometheusResponse>('/metrics', { query, range })
export const getTraces = (app: string, range: string) => request<TraceSearchResponse>('/traces', { service: app, range, limit: '100' })
export const getTrace = (traceID: string) => request<unknown>(`/traces/${encodeURIComponent(traceID)}`)
