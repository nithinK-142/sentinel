import { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Badge, Card, Group, Loader, SimpleGrid, Stack, Table, Text, Title } from '@mantine/core'
import { getAppMetrics, getMetrics } from '../api'
import type { PrometheusResponse, PrometheusSeries } from '../types'
import { EmptyState, formatDuration, formatNumber, LoadingState, RangeSelect } from './shared'
import { TimeSeriesChart, type ChartLine, type TimePoint } from './TimeSeriesChart'

type Operation = {
  method: string
  route: string
  rate: number
  p95: number | null
}

type QueryResults = {
  rate: PrometheusResponse | null
  statuses: PrometheusResponse | null
  p50: PrometheusResponse | null
  p95: PrometheusResponse | null
  p99: PrometheusResponse | null
  operations: PrometheusResponse | null
  operationLatency: PrometheusResponse | null
}

const metricColors = {
  p50: '#73b8a5',
  p95: '#a99be7',
  p99: '#d5a36d',
  rate: '#73b8a5',
  errors: '#cf7979',
}

function rateWindow(range: string) {
  if (range === '15m') return '1m'
  if (range === '1h') return '5m'
  if (range === '6h' || range === '24h') return '5m'
  return '1h'
}

function latestValue(series: PrometheusSeries | undefined): number | null {
  const sample = series?.values?.at(-1) ?? series?.value
  if (!sample) return null
  const value = Number(sample[1])
  return Number.isFinite(value) ? value : null
}

function seriesValues(response: PrometheusResponse | null, label: string, color: string): ChartLine[] {
  return (response?.data?.result ?? []).flatMap((series) => {
    if (!series.values?.length) return []
    return [{ label, color, values: series.values as TimePoint[] }]
  })
}

function sumSeries(response: PrometheusResponse | null): TimePoint[] {
  const sums = new Map<number, number>()
  for (const series of response?.data?.result ?? []) {
    for (const [timestamp, raw] of series.values ?? []) {
      const value = Number(raw)
      if (Number.isFinite(timestamp) && Number.isFinite(value)) sums.set(timestamp, (sums.get(timestamp) ?? 0) + value)
    }
  }
  return [...sums.entries()].sort((left, right) => left[0] - right[0]).map(([timestamp, value]): TimePoint => [timestamp, String(value)])
}

function errorRateSeries(response: PrometheusResponse | null): TimePoint[] {
  const totals = new Map<number, number>()
  const errors = new Map<number, number>()
  let hasStatusCode = false
  for (const series of response?.data?.result ?? []) {
    const status = series.metric.status_code ?? series.metric.http_response_status_code ?? series.metric.http_status_code ?? ''
    hasStatusCode ||= status !== ''
    for (const [timestamp, raw] of series.values ?? []) {
      const value = Number(raw)
      if (!Number.isFinite(timestamp) || !Number.isFinite(value)) continue
      totals.set(timestamp, (totals.get(timestamp) ?? 0) + value)
      if (status.startsWith('5')) errors.set(timestamp, (errors.get(timestamp) ?? 0) + value)
    }
  }
  if (!hasStatusCode) return []
  return [...totals.entries()].sort((left, right) => left[0] - right[0]).map(([timestamp, total]): TimePoint => [timestamp, String(total > 0 ? ((errors.get(timestamp) ?? 0) / total) * 100 : 0)])
}

function latestFromPoints(points: TimePoint[]): number | null {
  if (points.length === 0) return null
  const value = Number(points.at(-1)?.[1])
  return Number.isFinite(value) ? value : null
}

function metricName(metrics: string[], pattern: RegExp, suffix: string) {
  return metrics.find((name) => name.endsWith(suffix) && pattern.test(name)) ?? null
}

function requestDurationHistogram(metrics: string[]) {
  const candidates = metrics.filter((name) => name.endsWith('_bucket') && /(request.*duration|duration.*request|latency)/i.test(name) && !/client/i.test(name))
  const score = (name: string) => (/(api|server).*request.*duration/i.test(name) ? 3 : 0) + (name.includes('milliseconds') ? 1 : 0)
  return candidates.sort((left, right) => score(right) - score(left))[0] ?? metricName(metrics, /(request|http|duration|latency)/i, '_bucket')
}

function buildOperations(rateResponse: PrometheusResponse | null, latencyResponse: PrometheusResponse | null): Operation[] {
  const latency = new Map<string, number>()
  for (const series of latencyResponse?.data?.result ?? []) {
    const method = series.metric.method ?? series.metric.http_request_method ?? ''
    const route = series.metric.route ?? series.metric.http_route ?? ''
    if (!route) continue
    const value = latestValue(series)
    if (value !== null) latency.set(`${method} ${route}`, value)
  }

  return (rateResponse?.data?.result ?? []).flatMap((series) => {
    const route = series.metric.route ?? ''
    if (!route) return []
    const method = series.metric.method ?? '—'
    return [{ method, route, rate: latestValue(series) ?? 0, p95: latency.get(`${method} ${route}`) ?? null }]
  }).sort((left, right) => right.rate - left.rate).slice(0, 12)
}

function MetricCard({ label, value, detail, tone }: { label: string; value: string; detail: string; tone?: string }) {
  return (
    <Card className="metric-kpi" withBorder padding="md" data-tone={tone ?? 'neutral'}>
      <Text className="metric-kpi-label">{label}</Text>
      <Text className="metric-kpi-value">{value}</Text>
      <Text c="dimmed" size="xs">{detail}</Text>
    </Card>
  )
}

export function MetricsPanel({ app, refreshKey }: { app: string; refreshKey: number }) {
  const [metrics, setMetrics] = useState<string[]>([])
  const [range, setRange] = useState('1h')
  const [result, setResult] = useState<QueryResults | null>(null)
  const [catalogLoading, setCatalogLoading] = useState(true)
  const [queryLoading, setQueryLoading] = useState(false)
  const [catalogFor, setCatalogFor] = useState('')
  const previousApp = useRef(app)
  const [error, setError] = useState('')
  const loading = catalogLoading || queryLoading

  useEffect(() => {
    let cancelled = false
    setCatalogLoading(true)
    setCatalogFor('')
    if (previousApp.current !== app) {
      setMetrics([])
      setResult(null)
      previousApp.current = app
    }
    setError('')
    getAppMetrics(app)
      .then((data) => {
        if (!cancelled) {
          setMetrics(data.metrics ?? [])
          setCatalogFor(app)
        }
      })
      .catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not load the metric catalog') })
      .finally(() => { if (!cancelled) setCatalogLoading(false) })
    return () => { cancelled = true }
  }, [app])

  const histogramBucket = useMemo(() => requestDurationHistogram(metrics), [metrics])
  const histogramCount = useMemo(() => histogramBucket ? histogramBucket.replace(/_bucket$/, '_count') : null, [histogramBucket])
  const requestCounter = useMemo(() => metrics.find((name) => name.endsWith('_total') && !/client/i.test(name) && /(request|server)/i.test(name)) ?? null, [metrics])
  const requestMetric = histogramCount && metrics.includes(histogramCount) ? histogramCount : requestCounter
  const unit = histogramBucket?.includes('nanoseconds') ? 'ns' : histogramBucket?.includes('microseconds') ? 'us' : histogramBucket?.includes('milliseconds') ? 'ms' : histogramBucket?.includes('seconds') ? 's' : 'ms'

  useEffect(() => {
    if (catalogLoading || catalogFor !== app) return
    if (!requestMetric && !histogramBucket) {
      setResult(null)
      setQueryLoading(false)
      return
    }

    let cancelled = false
    setQueryLoading(true)
    setError('')
    const selector = `{service_name=${JSON.stringify(app)}}`
    const window = rateWindow(range)
    const metricSelector = requestMetric ? `${requestMetric}${selector}` : ''
    const bucketSelector = histogramBucket ? `${histogramBucket}${selector}` : ''
    const query = (expression: string) => getMetrics(expression, range)
    const quantile = (value: number) => query(`histogram_quantile(${value}, sum by (le) (rate(${bucketSelector}[${window}])))`)

    const requests = requestMetric
      ? query(`sum(rate(${metricSelector}[${window}]))`)
      : Promise.resolve(null)
    const statuses = requestMetric
      ? query(`sum by (status_code, http_response_status_code, http_status_code) (rate(${metricSelector}[${window}]))`)
      : Promise.resolve(null)
    const p50 = histogramBucket ? quantile(0.50) : Promise.resolve(null)
    const p95 = histogramBucket ? quantile(0.95) : Promise.resolve(null)
    const p99 = histogramBucket ? quantile(0.99) : Promise.resolve(null)
    const operations = requestMetric
      ? query(`topk(12, sum by (route, method, http_route, http_request_method) (rate(${metricSelector}[${window}])))`)
      : Promise.resolve(null)
    const operationLatency = histogramBucket
      ? query(`histogram_quantile(0.95, sum by (le, route, method, http_route, http_request_method) (rate(${bucketSelector}[${window}])))`)
      : Promise.resolve(null)

    Promise.all([requests, statuses, p50, p95, p99, operations, operationLatency])
      .then(([rate, status, median, p95Value, p99Value, operationRates, operationP95]) => {
        if (!cancelled) setResult({ rate, statuses: status, p50: median, p95: p95Value, p99: p99Value, operations: operationRates, operationLatency: operationP95 })
      })
      .catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not query application metrics') })
      .finally(() => { if (!cancelled) setQueryLoading(false) })

    return () => { cancelled = true }
  }, [app, range, requestMetric, histogramBucket, catalogLoading, catalogFor, refreshKey])

  const rateLine = useMemo(() => sumSeries(result?.rate ?? null), [result?.rate])
  const errorLine = useMemo(() => errorRateSeries(result?.statuses ?? null), [result?.statuses])
  const latencyLines = useMemo(() => [
    ...seriesValues(result?.p50 ?? null, 'P50 · typical', metricColors.p50),
    ...seriesValues(result?.p95 ?? null, 'P95 · slow requests', metricColors.p95),
    ...seriesValues(result?.p99 ?? null, 'P99 · slowest tail', metricColors.p99),
  ], [result])
  const operations = useMemo(() => buildOperations(result?.operations ?? null, result?.operationLatency ?? null), [result])
  const currentRate = latestFromPoints(rateLine)
  const currentErrorRate = latestFromPoints(errorLine)
  const currentP95 = latestValue(result?.p95?.data?.result?.[0])
  const latencyScale = unit === 's' ? 1000 : unit === 'us' ? 0.001 : unit === 'ns' ? 0.000001 : 1
  const latencyValue = currentP95 === null ? 'No data' : formatDuration(currentP95 * latencyScale)
  const latencyDetail = currentP95 !== null
    ? '95% of requests finish within this time'
    : currentRate === 0 ? `No requests in latest ${rateWindow(range)} window` : 'No histogram samples available'

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="end">
        <div>
          <Title order={3} size="md">Service performance</Title>
          <Text c="dimmed" size="xs">Request rate, failed requests and response time for {app}.</Text>
        </div>
        <RangeSelect value={range} onChange={setRange} />
      </Group>

      {error && <Alert color="red" variant="light" title="Metrics unavailable">{error}</Alert>}
      {loading && !result ? <LoadingState label="Discovering application metrics…" /> : !requestMetric && !histogramBucket ? (
        <Stack gap="md">
          <EmptyState title="No standard request metrics found" detail={`Sentinel has not found a request counter or duration histogram for ${app}. The service may be sending custom metrics only.`} />
          {metrics.length > 0 && <Card className="metric-panel" withBorder padding="md"><Text fw={620} size="sm" mb="xs">Other metrics received</Text><Text c="dimmed" size="xs" mb="sm">These metrics are available, but do not form the standard HTTP rate/latency views.</Text><Group gap={7}>{metrics.slice(0, 24).map((name) => <Badge key={name} color="gray" variant="light" className="metric-name-badge">{name.replaceAll('_', ' ')}</Badge>)}</Group></Card>}
        </Stack>
      ) : (
        <>
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
            <MetricCard label="Requests / second" value={currentRate === null ? '—' : formatNumber(currentRate, 2)} detail="Current traffic" tone="rate" />
            <MetricCard label="5xx error rate" value={currentErrorRate === null ? '—' : `${formatNumber(currentErrorRate, 2)}%`} detail="Failed server requests" tone="error" />
            <MetricCard label="P95 latency" value={latencyValue} detail={latencyDetail} tone="latency" />
          </SimpleGrid>

          <SimpleGrid cols={{ base: 1, xl: 2 }} spacing="md">
            {rateLine.length > 0 && (
              <Card className="metric-panel" withBorder padding="md">
                <Group justify="space-between" mb="xs"><div><Text fw={620} size="sm">Request throughput</Text><Text c="dimmed" size="xs">Requests handled per second</Text></div><Badge color="teal" variant="light">Rate</Badge></Group>
                <TimeSeriesChart label={`${app} requests per second`} lines={[{ label: 'Requests / second', color: metricColors.rate, values: rateLine }]} unit="req/s" range={range} />
              </Card>
            )}
            {errorLine.length > 0 && (
              <Card className="metric-panel" withBorder padding="md">
                <Group justify="space-between" mb="xs"><div><Text fw={620} size="sm">Server error rate</Text><Text c="dimmed" size="xs">5xx responses as a share of requests</Text></div><Badge color="red" variant="light">Errors</Badge></Group>
                <TimeSeriesChart label={`${app} server error rate`} lines={[{ label: '5xx', color: metricColors.errors, values: errorLine }]} unit="%" range={range} />
              </Card>
            )}
            {latencyLines.length > 0 && (
              <Card className="metric-panel metric-panel-wide" withBorder padding="md">
                <Group justify="space-between" mb="xs"><div><Text fw={620} size="sm">Request latency</Text><Text c="dimmed" size="xs">Percentiles show typical, slow and tail response times</Text></div><Badge color="violet" variant="light">P50 · P95 · P99</Badge></Group>
                <TimeSeriesChart label={`${app} request latency percentiles`} lines={latencyLines.map((line) => ({ ...line, values: line.values.map(([timestamp, value]): TimePoint => [timestamp, String(Number(value) * latencyScale)]) }))} unit="ms" range={range} />
              </Card>
            )}
          </SimpleGrid>

          {operations.length > 0 && (
            <Card className="metric-panel" withBorder padding={0}>
              <Group justify="space-between" p="md"><div><Text fw={620} size="sm">Busy operations</Text><Text c="dimmed" size="xs">Routes receiving the most traffic in this range.</Text></div><Badge color="gray" variant="light">{operations.length} routes</Badge></Group>
              <Table.ScrollContainer minWidth={620}>
                <Table verticalSpacing="sm" horizontalSpacing="md" highlightOnHover>
                  <Table.Thead><Table.Tr><Table.Th>Operation</Table.Th><Table.Th ta="right">Requests / second</Table.Th><Table.Th ta="right">P95 latency</Table.Th></Table.Tr></Table.Thead>
                  <Table.Tbody>{operations.map((operation) => <Table.Tr key={`${operation.method}-${operation.route}`}><Table.Td><Group gap={8} wrap="nowrap"><Badge className="method-badge" variant="light" color={operation.method === 'POST' || operation.method === 'PATCH' ? 'violet' : 'gray'}>{operation.method}</Badge><Text className="operation-route">{operation.route}</Text></Group></Table.Td><Table.Td ta="right" className="mono">{formatNumber(operation.rate, 2)}</Table.Td><Table.Td ta="right" className="mono">{operation.p95 === null ? '—' : formatDuration(operation.p95 * latencyScale)}</Table.Td></Table.Tr>)}</Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            </Card>
          )}

          {loading && <Group gap="xs"><Loader size="xs" color="gray" /><Text size="xs" c="dimmed">Refreshing metrics…</Text></Group>}
          {!requestMetric && histogramBucket && <Text size="xs" c="dimmed">Request counter was not found; latency data is shown where available.</Text>}
          {!histogramBucket && requestMetric && <Text size="xs" c="dimmed">No HTTP duration histogram was found. Request rate and status metrics remain available.</Text>}
          {!errorLine.length && result?.statuses && <Text size="xs" c="dimmed">No status-code series was returned, so the 5xx rate is unavailable.</Text>}
        </>
      )}
    </Stack>
  )
}
