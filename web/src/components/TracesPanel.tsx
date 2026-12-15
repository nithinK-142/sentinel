import { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Badge, Button, Card, Divider, Group, Loader, Modal, SimpleGrid, Stack, Table, Text } from '@mantine/core'
import type { TraceSearchResponse, TraceSummary } from '../types'
import { getTrace, getTraces } from '../api'
import { EmptyState, LoadingState, RangeSelect } from './shared'

function traceStartedAt(trace: TraceSummary): string {
  if (typeof trace.startTimeUnixMs === 'number') return new Date(trace.startTimeUnixMs).toLocaleString()
  if (trace.startTimeUnixNano) {
    try { return new Date(Number(BigInt(trace.startTimeUnixNano) / 1_000_000n)).toLocaleString() } catch { /* ignore malformed timestamp */ }
  }
  return '—'
}

type JsonRecord = Record<string, unknown>
type TraceSpanView = {
  id: string
  parentId: string
  name: string
  service: string
  kind: string
  startNs: bigint
  endNs: bigint
  durationMs: number
  offsetMs: number
  attributes: Record<string, string>
  failed: boolean
  depth: number
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readOTelValue(value: unknown): string {
  if (!isRecord(value)) return value == null ? '' : String(value)
  for (const key of ['stringValue', 'intValue', 'doubleValue', 'boolValue', 'bytesValue']) {
    if (value[key] !== undefined) return String(value[key])
  }
  if (Array.isArray(value.arrayValue)) return value.arrayValue.map(readOTelValue).join(', ')
  if (isRecord(value.kvlistValue)) return Object.entries(value.kvlistValue).map(([key, item]) => `${key}=${readOTelValue(item)}`).join(', ')
  return ''
}

function readAttributes(value: unknown): Record<string, string> {
  if (Array.isArray(value)) {
    return Object.fromEntries(value.flatMap((item) => {
      if (!isRecord(item) || typeof item.key !== 'string') return []
      return [[item.key, readOTelValue(item.value)]]
    }))
  }
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, readOTelValue(item)]))
  return {}
}

function parseNano(value: unknown): bigint | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  try { return BigInt(value) } catch { return null }
}

function extractTraceSpans(input: unknown): { spans: TraceSpanView[]; durationMs: number } {
  if (!isRecord(input)) return { spans: [], durationMs: 0 }

  const batches = Array.isArray(input.batches)
    ? input.batches
    : Array.isArray(input.resourceSpans)
      ? input.resourceSpans
      : []
  const collected: Omit<TraceSpanView, 'durationMs' | 'offsetMs' | 'depth'>[] = []

  for (const batchValue of batches) {
    if (!isRecord(batchValue)) continue
    const resource = readAttributes(isRecord(batchValue.resource) ? batchValue.resource.attributes : undefined)
    const groups = Array.isArray(batchValue.scopeSpans)
      ? batchValue.scopeSpans
      : Array.isArray(batchValue.instrumentationLibrarySpans)
        ? batchValue.instrumentationLibrarySpans
        : [batchValue]

    for (const groupValue of groups) {
      if (!isRecord(groupValue) || !Array.isArray(groupValue.spans)) continue
      for (const spanValue of groupValue.spans) {
        if (!isRecord(spanValue)) continue
        const startNs = parseNano(spanValue.startTimeUnixNano ?? spanValue.start_time_unix_nano)
        const explicitEnd = parseNano(spanValue.endTimeUnixNano ?? spanValue.end_time_unix_nano)
        const durationNs = parseNano(spanValue.durationNanos ?? spanValue.duration_nanos)
        const endNs = explicitEnd ?? (startNs !== null && durationNs !== null ? startNs + durationNs : null)
        if (startNs === null || endNs === null || endNs < startNs) continue

        const attributes = readAttributes(spanValue.attributes)
        const status = isRecord(spanValue.status) ? spanValue.status : {}
        const statusCode = String(status.code ?? '').toUpperCase()
        const events = Array.isArray(spanValue.events) ? spanValue.events : []
        const failed = statusCode === '2' || statusCode.includes('ERROR') || events.some((event) => isRecord(event) && String(event.name ?? '').toLowerCase().includes('exception'))
        const kindValue = spanValue.kind
        const kinds: Record<string, string> = { '0': 'Unspecified', '1': 'Internal', '2': 'Server', '3': 'Client', '4': 'Producer', '5': 'Consumer' }

        collected.push({
          id: String(spanValue.spanId ?? spanValue.spanID ?? spanValue.span_id ?? `${collected.length}`),
          parentId: String(spanValue.parentSpanId ?? spanValue.parentSpanID ?? spanValue.parent_span_id ?? ''),
          name: String(spanValue.name ?? 'Unnamed span'),
          service: attributes['service.name'] || resource['service.name'] || 'Unknown service',
          kind: kinds[String(kindValue ?? '')] ?? String(kindValue ?? 'Internal'),
          startNs,
          endNs,
          attributes,
          failed,
        })
      }
    }
  }

  if (collected.length === 0) return { spans: [], durationMs: 0 }
  const first = collected.reduce((value, span) => span.startNs < value ? span.startNs : value, collected[0].startNs)
  const last = collected.reduce((value, span) => span.endNs > value ? span.endNs : value, collected[0].endNs)
  const spanByID = new Map(collected.map((span) => [span.id, span]))
  const spans = collected.map((span) => {
    let depth = 0
    let parent = spanByID.get(span.parentId)
    const visited = new Set([span.id])
    while (parent && !visited.has(parent.id) && depth < 12) {
      visited.add(parent.id)
      depth += 1
      parent = spanByID.get(parent.parentId)
    }
    return {
      ...span,
      durationMs: Number(span.endNs - span.startNs) / 1e6,
      offsetMs: Number(span.startNs - first) / 1e6,
      depth,
    }
  }).sort((left, right) => left.startNs < right.startNs ? -1 : left.startNs > right.startNs ? 1 : left.depth - right.depth)

  return { spans, durationMs: Number(last - first) / 1e6 }
}

function TraceWaterfall({ detail }: { detail: unknown }) {
  const { spans, durationMs } = useMemo(() => extractTraceSpans(detail), [detail])
  const [expanded, setExpanded] = useState<string | null>(null)
  const duration = Math.max(durationMs, 0.001)
  const failedCount = spans.filter((span) => span.failed).length
  const rootSpan = spans.find((span) => !span.parentId) ?? spans[0]
  const serviceNames = [...new Set(spans.map((span) => span.service))]

  if (spans.length === 0) {
    return <EmptyState title="Trace has no readable spans" detail="Tempo returned this trace, but no span timing fields were available to draw its waterfall." />
  }

  return (
    <Stack gap="md">
      <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
        <Card className="trace-stat" withBorder padding="sm"><Text c="dimmed" size="xs">End-to-end duration</Text><Text fw={650} size="lg" className="mono">{durationMs.toFixed(2)} ms</Text></Card>
        <Card className="trace-stat" withBorder padding="sm"><Text c="dimmed" size="xs">Operations</Text><Text fw={650} size="lg" className="mono">{spans.length}</Text></Card>
        <Card className="trace-stat" withBorder padding="sm"><Text c="dimmed" size="xs">Failed operations</Text><Text fw={650} size="lg" className="mono" c={failedCount ? 'red.4' : undefined}>{failedCount}</Text></Card>
      </SimpleGrid>

      <Group justify="space-between"><div><Text fw={620} size="sm">Execution timeline</Text><Text c="dimmed" size="xs">{serviceNames.join(' · ')}</Text></div><Text size="xs" c="dimmed" className="mono">{rootSpan.name}</Text></Group>
      <div className="trace-waterfall">
        <div className="trace-waterfall-head"><Text size="xs" c="dimmed">Operation</Text><Text size="xs" c="dimmed">Relative start · {durationMs.toFixed(2)} ms total</Text><Text size="xs" c="dimmed" ta="right">Duration</Text></div>
        {spans.map((span) => {
          const offset = Math.min(100, Math.max(0, (span.offsetMs / duration) * 100))
          const width = Math.max(0.7, Math.min(100 - offset, (span.durationMs / duration) * 100))
          const isExpanded = expanded === span.id
          const attributes = Object.entries(span.attributes).filter(([key]) => key !== 'service.name')
          return (
            <div className="trace-span-wrap" key={span.id}>
              <button className="trace-span-row" type="button" onClick={() => setExpanded(isExpanded ? null : span.id)} aria-expanded={isExpanded}>
                <span className="trace-span-label" style={{ paddingLeft: `${10 + span.depth * 18}px` }}>
                  <span className="trace-span-name">{span.name}</span>
                  <span className="trace-span-meta">{span.service} · {span.kind}</span>
                </span>
                <span className="trace-span-track"><span className={`trace-span-bar${span.failed ? ' is-error' : ''}`} style={{ left: `${offset}%`, width: `${width}%` }} /></span>
                <span className="trace-span-duration">{span.durationMs.toFixed(2)} ms</span>
              </button>
              {isExpanded && (
                <div className="trace-span-attributes">
                  {span.failed && <Badge color="red" variant="light" size="xs">Error</Badge>}
                  {attributes.length > 0 ? attributes.map(([key, value]) => <span key={key}><b>{key}</b> {value}</span>) : <Text size="xs" c="dimmed">No span attributes</Text>}
                </div>
              )}
            </div>
          )
        })}
      </div>
      <Text size="xs" c="dimmed">Child spans represent instrumented database, HTTP and application operations. Missing child spans mean the application does not instrument that work.</Text>
    </Stack>
  )
}

export function TracesPanel({ app, traceID, refreshKey, onTraceChange }: { app: string; traceID: string | null; refreshKey: number; onTraceChange: (traceID: string | null) => void }) {
  const [range, setRange] = useState('1h')
  const [traces, setTraces] = useState<TraceSummary[]>([])
  const [detail, setDetail] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)
  const [detailLoading, setDetailLoading] = useState(false)
  const [error, setError] = useState('')
  const [detailError, setDetailError] = useState('')
  const [traceCopied, setTraceCopied] = useState(false)
  const previousQuery = useRef(`${app}|${range}`)

  useEffect(() => {
    let cancelled = false
    const queryKey = `${app}|${range}`
    if (previousQuery.current !== queryKey) {
      setTraces([])
      previousQuery.current = queryKey
    }
    setLoading(true)
    setError('')
    getTraces(app, range).then((data: TraceSearchResponse) => { if (!cancelled) setTraces(data.traces ?? []) })
      .catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not load traces') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [app, range, refreshKey])

  useEffect(() => {
    if (!traceID) {
      setDetail(null)
      setDetailError('')
      setDetailLoading(false)
      return
    }

    let cancelled = false
    setTraceCopied(false)
    setDetail(null)
    setDetailError('')
    setDetailLoading(true)
    getTrace(traceID)
      .then((data) => { if (!cancelled) setDetail(data) })
      .catch((cause) => { if (!cancelled) setDetailError(cause instanceof Error ? cause.message : 'Could not load trace') })
      .finally(() => { if (!cancelled) setDetailLoading(false) })
    return () => { cancelled = true }
  }, [traceID, refreshKey])

  const selected: TraceSummary | null = traceID
    ? traces.find((trace) => trace.traceID === traceID) ?? { traceID, rootTraceName: 'Request' }
    : null

  return (
    <Stack gap="md">
      <Group justify="space-between" align="end">
        <div><Text className="section-label" mb={4}>DISTRIBUTED REQUESTS</Text><Text fw={650} size="lg">Traces</Text><Text c="dimmed" size="xs">End-to-end requests received from {app}. Select a row to inspect the operations inside it.</Text></div>
        <RangeSelect value={range} onChange={setRange} />
      </Group>
      {error && <Alert color="red" variant="light" title="Traces unavailable">{error}</Alert>}
      {loading && traces.length === 0 ? <LoadingState label="Searching recent traces…" /> : traces.length === 0 ? <EmptyState title="No requests traced" detail={`Tempo has no traces for ${app} in this time range. Check the application's OTLP trace exporter and service.name resource attribute.`} /> : (
        <Card className="trace-list-card" padding={0} withBorder>
          <Group justify="space-between" px="md" py="sm"><div><Text fw={620} size="sm">Recent requests</Text><Text c="dimmed" size="xs">Slow requests and failures are easiest to spot by duration.</Text></div><Badge color="gray" variant="light">{traces.length} traces</Badge></Group>
          <Divider color="dark.4" />
          <Table.ScrollContainer minWidth={680}>
            <Table highlightOnHover verticalSpacing="sm" horizontalSpacing="md">
              <Table.Thead><Table.Tr><Table.Th>Request</Table.Th><Table.Th>Started</Table.Th><Table.Th ta="right">Total duration</Table.Th><Table.Th ta="right">Trace ID</Table.Th></Table.Tr></Table.Thead>
              <Table.Tbody>{traces.map((trace) => <Table.Tr key={trace.traceID} className="trace-row" role="button" tabIndex={0} aria-label={`Inspect ${trace.rootTraceName || 'request'} trace`} onClick={() => onTraceChange(trace.traceID)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onTraceChange(trace.traceID) } }}><Table.Td><Text size="sm" fw={550}>{trace.rootTraceName || 'Request'}</Text><Text size="xs" c="dimmed">{trace.rootServiceName || app}</Text></Table.Td><Table.Td className="mono">{traceStartedAt(trace)}</Table.Td><Table.Td ta="right" className="mono">{typeof trace.durationMs === 'number' ? `${trace.durationMs.toFixed(2)} ms` : '—'}</Table.Td><Table.Td ta="right" className="mono trace-id-cell">{trace.traceID}</Table.Td></Table.Tr>)}</Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}
      {loading && traces.length > 0 && <Group gap="xs"><Loader size="xs" color="gray" /><Text size="xs" c="dimmed">Refreshing traces…</Text></Group>}
      <Modal
        opened={traceID !== null}
        onClose={() => onTraceChange(null)}
        title={(
          <Group justify="space-between" align="center" wrap="nowrap" className="trace-modal-title">
            <div>
              <Text fw={650}>{selected?.rootTraceName || 'Request breakdown'}</Text>
              <Text size="xs" c="dimmed" className="mono">{selected?.traceID}</Text>
            </div>
            <Button size="xs" variant="subtle" color="gray" disabled={!selected} onClick={() => {
              if (selected && navigator.clipboard?.writeText) void navigator.clipboard.writeText(selected.traceID).then(() => setTraceCopied(true)).catch(() => setTraceCopied(false))
            }}>{traceCopied ? 'Copied' : 'Copy ID'}</Button>
          </Group>
        )}
        size="min(1100px, calc(100vw - 32px))"
        centered
        overlayProps={{ backgroundOpacity: 0.62, blur: 2 }}
      >
        {detailLoading ? <LoadingState label="Loading request spans…" /> : detailError ? <Alert color="red" variant="light">{detailError}</Alert> : detail !== null ? <TraceWaterfall detail={detail} /> : <Text size="sm" c="dimmed">No trace selected.</Text>}
      </Modal>
    </Stack>
  )
}
