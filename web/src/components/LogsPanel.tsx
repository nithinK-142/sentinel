import { useEffect, useMemo, useState } from 'react'
import { Badge, Button, Card, Divider, Drawer, Group, Select, Stack, Table, Text, TextInput } from '@mantine/core'
import type { LogEntry } from '../types'
import { getLogs } from '../api'
import { EmptyState, LoadingState, RangeSelect } from './shared'

function field(fields: Record<string, string>, ...keys: string[]) {
  for (const key of keys) {
    const value = fields[key]
    if (value !== undefined && value !== '') return value
  }
  return ''
}

function severityColor(level: string) {
  switch (level.toLowerCase()) {
    case 'error': case 'fatal': return 'red'
    case 'warn': case 'warning': return 'yellow'
    case 'info': return 'teal'
    case 'debug': case 'trace': return 'gray'
    default: return 'gray'
  }
}

function LogSeverity({ level }: { level: string }) {
  return <Badge color={severityColor(level)} variant="light" className="log-severity">{level.toUpperCase()}</Badge>
}

function LogSummary({ label, value, color }: { label: string; value: number; color: string }) {
  return <div className="log-summary-item"><span className={`log-summary-dot ${color}`} /><span className="log-summary-value">{value}</span><span className="log-summary-label">{label}</span></div>
}


function LogActivity({ logs, range }: { logs: LogEntry[]; range: string }) {
  const seconds: Record<string, number> = { '15m': 15 * 60, '1h': 60 * 60, '6h': 6 * 60 * 60, '24h': 24 * 60 * 60, '7d': 7 * 24 * 60 * 60 }
  const duration = seconds[range] ?? 60 * 60
  const now = Date.now() / 1000
  const start = now - duration
  const buckets = Array.from({ length: 32 }, () => 0)
  for (const log of logs) {
    const timestamp = new Date(log.timestamp).getTime() / 1000
    const index = Math.floor(((timestamp - start) / duration) * buckets.length)
    if (index >= 0 && index < buckets.length) buckets[index] += 1
  }
  const maximum = Math.max(...buckets, 1)
  const first = new Date(start * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const last = new Date(now * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

  return (
    <Card className="log-activity-card" withBorder padding="md">
      <Group justify="space-between" mb="sm"><div><Text fw={620} size="sm">Recent event activity</Text><Text c="dimmed" size="xs">Distribution across the returned log sample · {logs.length} events</Text></div><Text c="dimmed" size="xs">{range}</Text></Group>
      <div className="log-activity-bars" role="img" aria-label={`Log event distribution over ${range}`}>
        {buckets.map((count, index) => <span key={index} className="log-activity-bar" style={{ height: `${Math.max(3, (count / maximum) * 100)}%` }} title={`${count} events · ${new Date((start + (index / buckets.length) * duration) * 1000).toLocaleString()}`} data-active={count > 0 || undefined} />)}
      </div>
      <Group justify="space-between" mt={5}><Text c="dimmed" size="xs" className="mono">{first}</Text><Text c="dimmed" size="xs" className="mono">{last}</Text></Group>
    </Card>
  )
}

export function LogsPanel({ app, onTraceChange }: { app: string; onTraceChange: (traceID: string | null) => void }) {
  const [range, setRange] = useState('1h')
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [level, setLevel] = useState('all')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<LogEntry | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    getLogs(app, range).then((data) => { if (!cancelled) setLogs(data.logs ?? []) })
      .catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not load logs') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [app, range])

  const counts = useMemo(() => logs.reduce((result, log) => {
    const severity = log.level.toLowerCase()
    if (severity === 'error' || severity === 'fatal') result.errors += 1
    else if (severity === 'warn' || severity === 'warning') result.warnings += 1
    else if (severity === 'info') result.info += 1
    else result.other += 1
    return result
  }, { errors: 0, warnings: 0, info: 0, other: 0 }), [logs])

  const normalizedSearch = search.trim().toLowerCase()
  const filtered = logs.filter((log) => {
    const normalizedLevel = log.level.toLowerCase()
    const matchesLevel = level === 'all' || (level === 'warn' ? normalizedLevel === 'warn' || normalizedLevel === 'warning' : level === 'error' ? normalizedLevel === 'error' || normalizedLevel === 'fatal' : normalizedLevel === level)
    const searchableText = `${log.line} ${Object.entries(log.fields ?? {}).map(([key, value]) => `${key} ${value}`).join(' ')}`.toLowerCase()
    return matchesLevel && (!normalizedSearch || searchableText.includes(normalizedSearch))
  })

  const selectedFields = selected?.fields ?? {}
  const selectedRoute = field(selectedFields, 'http.route', 'http_route', 'route', 'url.path')
  const selectedMethod = field(selectedFields, 'http.request.method', 'http_request_method', 'method', 'http_method')
  const selectedStatus = field(selectedFields, 'http.response.status_code', 'http_response_status_code', 'status_code', 'http_status_code')
  const selectedDuration = field(selectedFields, 'duration_ms', 'duration_milliseconds', 'duration', 'http.server.duration')

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="end">
        <div><Text className="section-label" mb={4}>EVENT STREAM</Text><Text fw={650} size="lg">Logs</Text><Text c="dimmed" size="xs">Structured application events from {app}.</Text></div>
        <RangeSelect value={range} onChange={setRange} />
      </Group>

      {logs.length > 0 && !loading && <LogActivity logs={logs} range={range} />}

      <Card className="log-toolbar" withBorder padding="md">
        <Group grow align="end">
          <TextInput label="Find in messages and fields" placeholder="route, request ID, error text…" value={search} onChange={(event) => setSearch(event.currentTarget.value)} size="sm" />
          <Select label="Severity" aria-label="Log severity" size="sm" data={[{ value: 'all', label: 'All severities' }, { value: 'error', label: 'Error' }, { value: 'warn', label: 'Warning' }, { value: 'info', label: 'Info' }, { value: 'debug', label: 'Debug' }]} value={level} onChange={(value) => setLevel(value ?? 'all')} allowDeselect={false} />
        </Group>
        <Group className="log-summary" gap="lg" mt="md">
          <LogSummary label="Events loaded" value={logs.length} color="neutral" />
          <LogSummary label="Errors" value={counts.errors} color="error" />
          <LogSummary label="Warnings" value={counts.warnings} color="warning" />
          <LogSummary label="Info" value={counts.info} color="info" />
          <Text size="xs" c="dimmed" className="log-filter-count">{filtered.length} matching</Text>
        </Group>
      </Card>

      {loading ? <LoadingState label="Fetching recent log events…" /> : error ? <EmptyState title="Logs could not be loaded" detail={error} /> : filtered.length === 0 ? (
        <EmptyState
          title={logs.length > 0 ? 'No events match these filters' : 'No log events received'}
          detail={logs.length > 0 ? 'Try a different message or severity filter.' : `Loki has no events for ${app} in this time range. Check that the application exports OTLP logs and that the Collector logs pipeline is running.`}
        />
      ) : (
        <Card className="log-table-card" withBorder padding={0}>
          <Group justify="space-between" px="md" py="sm"><div><Text fw={620} size="sm">Recent events</Text><Text c="dimmed" size="xs">Select an event to inspect its request context and attributes.</Text></div><Badge color="gray" variant="light">{filtered.length} events</Badge></Group>
          <Divider color="dark.4" />
          <Table.ScrollContainer minWidth={760}>
            <Table verticalSpacing="sm" horizontalSpacing="md" highlightOnHover>
              <Table.Thead><Table.Tr><Table.Th>Time</Table.Th><Table.Th>Severity</Table.Th><Table.Th>Event</Table.Th><Table.Th>Request</Table.Th><Table.Th ta="right">Status</Table.Th></Table.Tr></Table.Thead>
              <Table.Tbody>
                {filtered.map((log, index) => {
                  const attributes = log.fields ?? {}
                  const method = field(attributes, 'http.request.method', 'http_request_method', 'method', 'http_method')
                  const route = field(attributes, 'http.route', 'http_route', 'route', 'url.path')
                  const status = field(attributes, 'http.response.status_code', 'http_response_status_code', 'status_code', 'http_status_code')
                  const duration = field(attributes, 'duration_ms', 'duration_milliseconds', 'duration', 'http.server.duration')
                  return (
                    <Table.Tr key={`${log.timestamp}-${log.trace_id ?? ''}-${index}`} className="log-table-row" onClick={() => setSelected(log)} tabIndex={0} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelected(log) } }}>
                      <Table.Td><Text className="mono log-time" title={new Date(log.timestamp).toLocaleString()}>{new Date(log.timestamp).toLocaleTimeString()}</Text></Table.Td>
                      <Table.Td><LogSeverity level={log.level} /></Table.Td>
                      <Table.Td><Text size="sm" className="log-event-message">{log.line}</Text><Text size="xs" c="dimmed" className="log-event-meta">{duration ? `${duration} ms` : ''}</Text></Table.Td>
                      <Table.Td><Text size="xs" className="log-request-route">{method && <span className="log-method">{method}</span>} {route || '—'}</Text></Table.Td>
                      <Table.Td ta="right">{status ? <Badge color={Number(status) >= 500 ? 'red' : Number(status) >= 400 ? 'yellow' : 'gray'} variant="light">{status}</Badge> : <Text c="dimmed" size="xs">—</Text>}</Table.Td>
                    </Table.Tr>
                  )
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}

      <Drawer opened={selected !== null} onClose={() => setSelected(null)} position="right" size="min(560px, 100vw)" title={<div><Text fw={650}>Log event</Text><Text size="xs" c="dimmed">{selected && new Date(selected.timestamp).toLocaleString()}</Text></div>} overlayProps={{ backgroundOpacity: 0.5, blur: 1 }}>
        {selected && (
          <Stack gap="md">
            <Group justify="space-between"><LogSeverity level={selected.level} /><Text size="xs" c="dimmed" className="mono">{selected.service}</Text></Group>
            <Text fw={600} size="sm">{selected.line}</Text>
            {(selectedMethod || selectedRoute || selectedStatus || selectedDuration) && (
              <Card className="log-context-card" withBorder padding="sm">
                <Text className="section-label" mb="sm">REQUEST CONTEXT</Text>
                <div className="log-context-grid">
                  <span>Method</span><b>{selectedMethod || '—'}</b>
                  <span>Route</span><b>{selectedRoute || '—'}</b>
                  <span>Status</span><b>{selectedStatus || '—'}</b>
                  <span>Duration</span><b>{selectedDuration ? `${selectedDuration} ms` : '—'}</b>
                </div>
              </Card>
            )}
            {(selected.trace_id || selected.span_id) && (
              <Card className="log-context-card" withBorder padding="sm">
                <Text className="section-label" mb="sm">TRACE CONTEXT</Text>
                {selected.trace_id && <Group justify="space-between" align="center"><Text size="xs" c="dimmed">Trace ID</Text><Button variant="subtle" color="gray" size="xs" onClick={() => { setSelected(null); onTraceChange(selected.trace_id ?? null) }}>Open trace →</Button></Group>}
                {selected.trace_id && <Text className="mono log-trace-id">{selected.trace_id}</Text>}
                {selected.span_id && <><Text size="xs" c="dimmed" mt="xs">Span ID</Text><Text className="mono log-trace-id">{selected.span_id}</Text></>}
              </Card>
            )}
            <div>
              <Group justify="space-between" mb="xs"><Text className="section-label">STRUCTURED FIELDS</Text><Badge color="gray" variant="light">{Object.keys(selected.fields ?? {}).length}</Badge></Group>
              <div className="log-attributes">
                {Object.entries(selected.fields ?? {}).sort(([left], [right]) => left.localeCompare(right)).map(([key, value]) => (
                  <div className="log-attribute" key={key}><span>{key}</span><code>{value}</code></div>
                ))}
              </div>
            </div>
          </Stack>
        )}
      </Drawer>
    </Stack>
  )
}
