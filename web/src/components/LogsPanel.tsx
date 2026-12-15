import { useEffect, useRef, useState } from 'react'
import { Alert, Badge, Button, Card, Divider, Drawer, Group, Loader, Select, Stack, Table, Text, TextInput } from '@mantine/core'
import type { LogEntry } from '../types'
import { getLogs } from '../api'
import { EmptyState, LoadingState } from './shared'

const logPageSize = 100
const logRanges = [
  { value: '15m', label: '15 minutes' },
  { value: '1h', label: '1 hour' },
  { value: '6h', label: '6 hours' },
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: '14d', label: '14 days' },
]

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

function logKey(log: LogEntry) {
  return `${log.timestamp}|${log.trace_id ?? ''}|${log.span_id ?? ''}|${log.line}|${JSON.stringify(log.fields ?? {})}`
}

function LogTable({ logs, onSelect }: { logs: LogEntry[]; onSelect: (log: LogEntry) => void }) {
  if (logs.length === 0) return null

  return (
    <Card className="log-table-card" withBorder padding={0}>
      <Group justify="space-between" px="md" py="sm">
        <div><Text fw={620} size="sm">Events</Text><Text c="dimmed" size="xs">Select an event to inspect its attributes.</Text></div>
        <Badge color="gray" variant="light">{logs.length.toLocaleString()}</Badge>
      </Group>
      <Divider color="dark.4" />
      <Table.ScrollContainer minWidth={760}>
        <Table verticalSpacing="sm" horizontalSpacing="md" highlightOnHover>
          <Table.Thead><Table.Tr><Table.Th>Time</Table.Th><Table.Th>Severity</Table.Th><Table.Th>Event</Table.Th><Table.Th>Request</Table.Th><Table.Th ta="right">Status</Table.Th></Table.Tr></Table.Thead>
          <Table.Tbody>
            {logs.map((log) => {
              const attributes = log.fields ?? {}
              const method = field(attributes, 'http.request.method', 'http_request_method', 'method', 'http_method')
              const route = field(attributes, 'http.route', 'http_route', 'route', 'url.path')
              const status = field(attributes, 'http.response.status_code', 'http_response_status_code', 'status_code', 'http_status_code')
              const duration = field(attributes, 'duration_ms', 'duration_milliseconds', 'duration', 'http.server.duration')
              return (
                <Table.Tr key={logKey(log)} className="log-table-row" onClick={() => onSelect(log)} tabIndex={0} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(log) } }}>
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
  )
}

export function LogsPanel({ app, active, refreshKey, onTraceChange }: { app: string; active: boolean; refreshKey: number; onTraceChange: (traceID: string | null) => void }) {
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [selected, setSelected] = useState<LogEntry | null>(null)
  const [error, setError] = useState('')
  const [range, setRange] = useState('1h')
  const [search, setSearch] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [level, setLevel] = useState('all')
  const [loading, setLoading] = useState(false)
  const [pageDirection, setPageDirection] = useState<'newer' | 'older' | null>(null)
  const requestID = useRef(0)
  const [hasOlder, setHasOlder] = useState(false)
  const [hasNewer, setHasNewer] = useState(false)
  const [olderCursor, setOlderCursor] = useState<string | null>(null)
  const [newerCursor, setNewerCursor] = useState<string | null>(null)
  const previousQuery = useRef(`${app}|${range}|${searchQuery}|${level}`)

  useEffect(() => {
    const timeout = window.setTimeout(() => setSearchQuery(search.trim()), 300)
    return () => window.clearTimeout(timeout)
  }, [search])

  useEffect(() => {
    const currentRequest = ++requestID.current
    if (!active) return

    let cancelled = false
    const queryKey = `${app}|${range}|${searchQuery}|${level}`
    if (previousQuery.current !== queryKey) {
      setLogs([])
      previousQuery.current = queryKey
    }
    setLoading(true)
    setPageDirection(null)
    setError('')
    setHasOlder(false)
    setHasNewer(false)
    setOlderCursor(null)
    setNewerCursor(null)

    getLogs(app, range, { limit: logPageSize, search: searchQuery, level })
      .then((data) => {
        if (cancelled || requestID.current !== currentRequest) return
        setLogs(data.logs ?? [])
        setHasOlder(data.has_older)
        setHasNewer(data.has_newer)
        setOlderCursor(data.older_cursor ?? null)
        setNewerCursor(data.newer_cursor ?? null)
      })
      .catch((cause) => {
        if (!cancelled && requestID.current === currentRequest) setError(cause instanceof Error ? cause.message : 'Could not load logs')
      })
      .finally(() => { if (!cancelled && requestID.current === currentRequest) setLoading(false) })

    return () => { cancelled = true }
  }, [active, app, range, searchQuery, level, refreshKey])

  async function changePage(direction: 'newer' | 'older') {
    const cursor = direction === 'older' ? olderCursor : newerCursor
    if (!cursor || pageDirection !== null) return

    const currentRequest = ++requestID.current
    setPageDirection(direction)
    setError('')
    try {
      const data = await getLogs(app, range, {
        limit: logPageSize,
        search: searchQuery,
        level,
        before: direction === 'older' ? cursor : undefined,
        after: direction === 'newer' ? cursor : undefined,
      })
      if (requestID.current !== currentRequest) return
      setLogs(data.logs ?? [])
      setHasOlder(data.has_older)
      setHasNewer(data.has_newer)
      setOlderCursor(data.older_cursor ?? null)
      setNewerCursor(data.newer_cursor ?? null)
    } catch (cause) {
      if (requestID.current === currentRequest) setError(cause instanceof Error ? cause.message : `Could not load ${direction} logs`)
    } finally {
      if (requestID.current === currentRequest) setPageDirection(null)
    }
  }

  const selectedFields = selected?.fields ?? {}
  const selectedRoute = field(selectedFields, 'http.route', 'http_route', 'route', 'url.path')
  const selectedMethod = field(selectedFields, 'http.request.method', 'http_request_method', 'method', 'http_method')
  const selectedStatus = field(selectedFields, 'http.response.status_code', 'http_response_status_code', 'status_code', 'http_status_code')
  const selectedDuration = field(selectedFields, 'duration_ms', 'duration_milliseconds', 'duration', 'http.server.duration')

  return (
    <Stack gap="lg">
      <div>
        <Text className="section-label" mb={4}>OBSERVABILITY</Text>
        <Text fw={650} size="lg">Logs</Text>
        <Text c="dimmed" size="xs">{app}</Text>
      </div>

      <Card className="log-toolbar" withBorder padding="md">
        <Stack gap="sm">
          <Group grow align="end">
            <TextInput label="Search" placeholder="Message, request ID, error…" value={search} onChange={(event) => setSearch(event.currentTarget.value)} size="sm" />
            <Select label="Severity" size="sm" data={[{ value: 'all', label: 'All severities' }, { value: 'error', label: 'Error' }, { value: 'warn', label: 'Warning' }, { value: 'info', label: 'Info' }, { value: 'debug', label: 'Debug' }]} value={level} onChange={(value) => setLevel(value ?? 'all')} allowDeselect={false} />
            <Select label="Range" size="sm" data={logRanges} value={range} onChange={(value) => setRange(value ?? '1h')} allowDeselect={false} />
          </Group>
          <Text size="xs" c="dimmed">Showing {logs.length.toLocaleString()} events per page · newest first</Text>
        </Stack>
      </Card>

      {error && <Alert color="red" variant="light" title="Log request failed">{error}</Alert>}
      {loading && logs.length === 0 ? <LoadingState label="Loading logs…" /> : logs.length === 0 ? (
        <EmptyState title="No matching logs" detail={`No events found for ${app} in this time range.`} />
      ) : (
        <>
          <LogTable logs={logs} onSelect={setSelected} />
          {loading && <Group gap="xs"><Loader size="xs" color="gray" /><Text size="xs" c="dimmed">Refreshing logs…</Text></Group>}
          <Group justify="space-between">
            <Button size="xs" variant="default" color="gray" disabled={!hasNewer || pageDirection !== null || loading} loading={pageDirection === 'newer'} onClick={() => void changePage('newer')}>Newer logs</Button>
            <Text size="xs" c="dimmed">{logs.length} events</Text>
            <Button size="xs" variant="default" color="gray" disabled={!hasOlder || pageDirection !== null || loading} loading={pageDirection === 'older'} onClick={() => void changePage('older')}>Older logs</Button>
          </Group>
        </>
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
