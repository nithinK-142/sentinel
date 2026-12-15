export interface DataSourceStatus {
  name: string
  status: 'up' | 'down' | string
  latency_ms: number
}

export interface ApiStatus {
  status: 'healthy' | 'degraded' | string
  data_sources: DataSourceStatus[]
}

export interface AppSignals {
  metrics: boolean
  logs: boolean
  traces: boolean
}

export interface AppSummary {
  name: string
  signals: AppSignals
}

export interface AppsResponse {
  apps: AppSummary[]
}

export interface LogEntry {
  timestamp: string
  service: string
  level: string
  line: string
  trace_id?: string
  span_id?: string
  fields: Record<string, string>
}

export interface LogsResponse {
  status: string
  query: string
  count: number
  has_older: boolean
  has_newer: boolean
  older_cursor?: string
  newer_cursor?: string
  logs: LogEntry[]
}

export interface PrometheusSeries {
  metric: Record<string, string>
  values?: [number, string][]
  value?: [number, string]
}

export interface PrometheusResponse {
  status: string
  data?: {
    resultType?: string
    result?: PrometheusSeries[]
  }
  error?: string
}

export interface TraceSummary {
  traceID: string
  rootServiceName?: string
  rootTraceName?: string
  startTimeUnixMs?: number
  startTimeUnixNano?: string
  durationMs?: number
}

export interface TraceSearchResponse {
  traces?: TraceSummary[]
  metrics?: Record<string, unknown>
}

export interface MetricCatalogResponse {
  metrics: string[]
}
