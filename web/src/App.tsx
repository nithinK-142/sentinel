import { useCallback, useEffect, useState } from 'react'
import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Group,
  Loader,
  NavLink,
  ScrollArea,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  Title,
} from '@mantine/core'
import { getApps, getStatus } from './api'
import type {
  ApiStatus,
  AppSummary,
} from './types'
import { MetricsPanel } from './components/MetricsPanel'
import { LogsPanel } from './components/LogsPanel'
import { TracesPanel } from './components/TracesPanel'

type Section = 'overview' | 'logs' | 'metrics' | 'traces'
type AppRoute = { app: string | null; section: Section; traceID: string | null }

const sections: Section[] = ['overview', 'metrics', 'logs', 'traces']

function readRoute(): AppRoute {
  const url = new URL(window.location.href)
  const parts = url.pathname.split('/').filter(Boolean)
  let app: string | null = null
  if (parts[0] === 'apps' && parts[1]) {
    try { app = decodeURIComponent(parts[1]) } catch { app = null }
  }
  const requestedSection = parts[2] as Section | undefined
  const section = requestedSection && sections.includes(requestedSection) ? requestedSection : 'overview'
  const traceID = app ? url.searchParams.get('trace') || null : null
  return { app, section: traceID !== null ? 'traces' : section, traceID }
}

function routeURL(route: AppRoute): string {
  if (!route.app) return '/'
  const base = `/apps/${encodeURIComponent(route.app)}`
  const path = route.section === 'overview' ? base : `${base}/${route.section}`
  return route.traceID ? `${path}?trace=${encodeURIComponent(route.traceID)}` : path
}

function useBrowserRoute() {
  const [route, setRoute] = useState<AppRoute>(() => readRoute())

  useEffect(() => {
    const sync = () => setRoute(readRoute())
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])

  const navigate = useCallback((next: AppRoute, replace = false) => {
    window.history[replace ? 'replaceState' : 'pushState']({}, '', routeURL(next))
    setRoute(next)
  }, [])

  return { route, navigate }
}

function App() {
  const [apps, setApps] = useState<AppSummary[]>([])
  const [status, setStatus] = useState<ApiStatus | null>(null)
  const { route, navigate } = useBrowserRoute()
  const selectedApp = route.app
  const section = route.section
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)

  const refresh = useCallback(async () => {
    setLoading(true)
    setRefreshKey((current) => current + 1)
    setError('')
    try {
      const [catalog, sources] = await Promise.all([getApps(), getStatus()])
      setApps(catalog.apps)
      setStatus(sources)
      if (selectedApp && !catalog.apps.some((app) => app.name === selectedApp)) {
        navigate({ app: null, section: 'overview', traceID: null }, true)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load applications')
    } finally {
      setLoading(false)
    }
  }, [selectedApp, navigate])

  useEffect(() => { void refresh() }, [refresh])

  const activeApp = apps.find((app) => app.name === selectedApp) ?? null
  const onlineCount = status?.data_sources.filter((source) => source.status === 'up').length ?? 0

  function openApp(name: string) {
    navigate({ app: name, section: 'overview', traceID: null })
  }

  function openWorkspace() {
    navigate({ app: null, section: 'overview', traceID: null })
  }

  function changeSection(next: Section) {
    navigate({ ...route, section: next, traceID: next === 'traces' ? route.traceID : null })
  }

  return (
    <div className="app-frame">
      <aside className="sidebar">
        <div className="brand"><img src="/favicon.svg" alt="" /><span>Sentinel</span></div>
        <ScrollArea className="sidebar-scroll">
          <Text className="sidebar-label">Workspace</Text>
          <NavLink label="Overview" active={!selectedApp} onClick={openWorkspace} />
          <Group className="sidebar-label-row" justify="space-between" mt="lg"><Text className="sidebar-label">Applications</Text><Badge size="xs" variant="light" color="gray">{apps.length}</Badge></Group>
          <Stack gap={3}>
            {apps.map((app) => (
              <NavLink
                key={app.name}
                label={app.name}
                description={`${signalCount(app)} of 3 signal types`}
                active={selectedApp === app.name}
                onClick={() => openApp(app.name)}
                rightSection={<Box className={`app-indicator ${selectedApp === app.name ? 'active' : ''}`} />}
              />
            ))}
          </Stack>
        </ScrollArea>
        <div className="sidebar-footer"><span className="footer-status-dot" />Local instance <span className="footer-separator">·</span>{onlineCount}/{status?.data_sources.length ?? 0} sources online</div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="page-heading">
            <Text className="page-kicker">{activeApp ? 'APPLICATION' : 'WORKSPACE'} <span>/</span> {activeApp ? 'TELEMETRY' : 'DISCOVERY'}</Text>
            <Title order={1} className="page-title">{activeApp?.name ?? 'Overview'}</Title>
            <Text className="page-subtitle">
              {activeApp ? 'Signals and request activity for this service.' : 'Services appear here as soon as Sentinel receives telemetry.'}
            </Text>
          </div>
          <Group gap="sm" className="topbar-actions">
            <StatusBadge status={status?.status ?? 'connecting'} />
            <Button variant="default" size="xs" onClick={() => void refresh()} loading={loading}>{loading ? 'Refreshing' : 'Refresh data'}</Button>
          </Group>
        </header>

        <div className="content">
          {error && <Alert color="red" variant="light" title="Could not refresh workspace" mb="lg">{error}. Existing results are kept on screen; retry with Refresh data.</Alert>}
          {loading && apps.length === 0 ? <Loading /> : activeApp ? (
            <ApplicationView app={activeApp} section={section} refreshKey={refreshKey} onSectionChange={changeSection} traceID={route.traceID} onTraceChange={(traceID) => navigate({ ...route, section: 'traces', traceID }, traceID === null)} />
          ) : (
            <WorkspaceOverview apps={apps} status={status} onOpenApp={openApp} />
          )}
        </div>
      </main>
    </div>
  )
}

function Loading() {
  return <Group justify="center" py="xl"><Loader color="gray" size="sm" /><Text c="dimmed" size="sm">Loading service data…</Text></Group>
}

function signalCount(app: AppSummary) {
  return Number(app.signals.metrics) + Number(app.signals.logs) + Number(app.signals.traces)
}

function SignalBadges({ app }: { app: AppSummary }) {
  const signals = [
    ['Metrics', app.signals.metrics],
    ['Logs', app.signals.logs],
    ['Traces', app.signals.traces],
  ] as const

  return (
    <Group gap={6} className="signal-row">
      {signals.map(([label, enabled]) => (
        <Badge key={label} className="signal-pill" data-offline={!enabled || undefined} variant="light" color={enabled ? 'teal' : 'gray'}>
          <span className="signal-dot" data-active={enabled || undefined} />
          {label}
        </Badge>
      ))}
    </Group>
  )
}

function StatusBadge({ status }: { status: string }) {
  const healthy = status === 'healthy' || status === 'up'
  const degraded = status === 'degraded'
  const color = healthy ? 'teal' : degraded ? 'yellow' : status === 'down' ? 'red' : 'gray'
  const label = status === 'healthy' ? 'Healthy' : status === 'degraded' ? 'Degraded' : status === 'up' ? 'Online' : status === 'down' ? 'Offline' : 'Connecting'

  return <Badge className="status-badge" color={color} variant="light"><span className="status-dot" />{label}</Badge>
}

function WorkspaceOverview({ apps, status, onOpenApp }: {
  apps: AppSummary[]
  status: ApiStatus | null
  onOpenApp: (name: string) => void
}) {
  const online = status?.data_sources.filter((source) => source.status === 'up').length ?? 0
  const sourceCount = status?.data_sources.length ?? 0
  const signals = apps.reduce((total, app) => total + signalCount(app), 0)

  return (
    <Stack gap="xl">
      <SimpleGrid cols={{ base: 1, xs: 3 }} spacing="sm">
        <SummaryCard label="Applications" value={apps.length.toString()} detail="Services discovered" />
        <SummaryCard label="Active signals" value={signals.toString()} detail="Metrics, logs and traces" />
        <SummaryCard label="Backends online" value={`${online}/${sourceCount}`} detail="Telemetry components" />
      </SimpleGrid>

      <section>
        <Group justify="space-between" align="end" mb="md">
          <div>
            <Text className="section-label" mb={5}>DISCOVERY</Text>
            <Title order={2} size="lg">Applications</Title>
            <Text c="dimmed" size="sm">Each service is grouped by its OpenTelemetry <Text span ff="monospace" c="gray.2">service.name</Text>.</Text>
          </div>
          <Badge color="gray" variant="light">{apps.length} {apps.length === 1 ? 'service' : 'services'}</Badge>
        </Group>

        {apps.length === 0 ? (
          <Card className="empty-card" withBorder padding="xl">
            <Stack gap="sm" align="flex-start">
              <Badge color="gray" variant="light">WAITING FOR TELEMETRY</Badge>
              <Title order={3} size="md">No services discovered yet</Title>
              <Text c="dimmed" size="sm" maw={560}>Send metrics, logs or traces with a resource attribute named <Text span ff="monospace" c="gray.2">service.name</Text>. Sentinel will group incoming signals automatically.</Text>
              <div className="endpoint-row"><span>OTLP HTTP</span><code>127.0.0.1:4318</code></div>
              <div className="endpoint-row"><span>OTLP gRPC</span><code>127.0.0.1:4317</code></div>
            </Stack>
          </Card>
        ) : (
          <SimpleGrid cols={{ base: 1, sm: 2, xl: 3 }} spacing="md">
            {apps.map((app) => (
              <Card key={app.name} className="app-card" padding="lg" withBorder>
                <Stack gap="md">
                  <div>
                    <Group justify="space-between" align="center" mb={8}>
                      <Text className="section-label">APPLICATION</Text>
                      <Badge color={signalCount(app) > 0 ? 'teal' : 'gray'} variant="light">{signalCount(app)}/3 signals</Badge>
                    </Group>
                    <Title order={3} size="md" lineClamp={1} title={app.name}>{app.name}</Title>
                  </div>
                  <SignalBadges app={app} />
                  <Button variant="light" color="gray" size="sm" fullWidth onClick={() => onOpenApp(app.name)} rightSection={<span aria-hidden="true">↗</span>}>Open application</Button>
                </Stack>
              </Card>
            ))}
          </SimpleGrid>
        )}
      </section>

      <section>
        <Group justify="space-between" align="end" mb="md">
          <div>
            <Text className="section-label" mb={5}>INFRASTRUCTURE</Text>
            <Title order={2} size="lg">Telemetry backends</Title>
            <Text c="dimmed" size="sm">Availability of the services receiving and storing telemetry.</Text>
          </div>
          <Text size="xs" c="dimmed">{online} of {sourceCount} online</Text>
        </Group>
        <Card className="app-card" padding={0} withBorder>
          <Table verticalSpacing="sm" horizontalSpacing="md">
            <Table.Thead><Table.Tr><Table.Th>Service</Table.Th><Table.Th>Status</Table.Th><Table.Th ta="right">Latency</Table.Th></Table.Tr></Table.Thead>
            <Table.Tbody>
              {(status?.data_sources ?? []).map((source) => (
                <Table.Tr key={source.name}>
                  <Table.Td><Text size="sm" fw={550}>{source.name}</Text></Table.Td>
                  <Table.Td><StatusBadge status={source.status} /></Table.Td>
                  <Table.Td ta="right" className="mono">{source.latency_ms} ms</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Card>
      </section>
    </Stack>
  )
}

function SummaryCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <Card className="summary-card" withBorder padding="md">
      <Text className="section-label">{label}</Text>
      <Text className="summary-value">{value}</Text>
      <Text c="dimmed" size="xs">{detail}</Text>
    </Card>
  )
}

function ApplicationView({ app, section, refreshKey, onSectionChange, traceID, onTraceChange }: {
  app: AppSummary
  section: Section
  refreshKey: number
  onSectionChange: (section: Section) => void
  traceID: string | null
  onTraceChange: (traceID: string | null) => void
}) {
  const tabs: { value: Section; label: string }[] = [
    { value: 'overview', label: 'Overview' },
    { value: 'metrics', label: 'Metrics' },
    { value: 'logs', label: 'Logs' },
    { value: 'traces', label: 'Traces' },
  ]

  return (
    <Stack gap="lg">
      <Tabs value={section} onChange={(value) => value && onSectionChange(value as Section)} variant="default">
        <Tabs.List aria-label="Application telemetry">
          {tabs.map((tab) => <Tabs.Tab key={tab.value} value={tab.value}>{tab.label}</Tabs.Tab>)}
        </Tabs.List>
        <Tabs.Panel value="overview" pt="lg"><ApplicationOverview app={app} onSectionChange={onSectionChange} /></Tabs.Panel>
        <Tabs.Panel value="metrics" pt="lg"><MetricsPanel app={app.name} refreshKey={refreshKey} /></Tabs.Panel>
        <Tabs.Panel value="logs" pt="lg"><LogsPanel app={app.name} active={section === 'logs'} refreshKey={refreshKey} onTraceChange={onTraceChange} /></Tabs.Panel>
        <Tabs.Panel value="traces" pt="lg"><TracesPanel app={app.name} traceID={traceID} refreshKey={refreshKey} onTraceChange={onTraceChange} /></Tabs.Panel>
      </Tabs>
    </Stack>
  )
}

function ApplicationOverview({ app, onSectionChange }: { app: AppSummary; onSectionChange: (section: Section) => void }) {
  const signals: { key: Section; label: string; description: string; available: boolean; hint: string }[] = [
    { key: 'metrics', label: 'Metrics', description: 'Request volume, duration, errors and service-level measurements.', available: app.signals.metrics, hint: 'Metric catalog' },
    { key: 'logs', label: 'Logs', description: 'Application events with severity, timestamps and context.', available: app.signals.logs, hint: 'Recent events' },
    { key: 'traces', label: 'Traces', description: 'End-to-end request timelines and the work inside each request.', available: app.signals.traces, hint: 'Request timelines' },
  ]
  const available = signals.filter((signal) => signal.available).length

  return (
    <Stack gap="md">
      <Group justify="space-between" align="end">
        <div>
          <Text className="section-label" mb={5}>SIGNAL COVERAGE</Text>
          <Title order={3} size="md">What this service is sending</Title>
          <Text c="dimmed" size="xs">Open a signal to inspect data for {app.name}.</Text>
        </div>
        <Badge color={available === signals.length ? 'teal' : 'gray'} variant="light">{available} of {signals.length} available</Badge>
      </Group>
      <SimpleGrid cols={{ base: 1, sm: 2, xl: 3 }} spacing="md">
        {signals.map((signal) => (
          <Card key={signal.key} className="signal-card" data-available={signal.available || undefined} padding="lg" withBorder>
            <Stack gap="sm">
              <Group justify="space-between" align="center">
                <Text className="section-label">{signal.hint}</Text>
                <Badge color={signal.available ? 'teal' : 'gray'} variant="light">{signal.available ? 'Receiving' : 'Not detected'}</Badge>
              </Group>
              <Title order={3} size="lg">{signal.label}</Title>
              <Text c="dimmed" size="sm" mih={42}>{signal.description}</Text>
              <Button variant={signal.available ? 'light' : 'default'} color="gray" size="sm" disabled={!signal.available} onClick={() => onSectionChange(signal.key)} rightSection={<span aria-hidden="true">→</span>}>
                {signal.available ? `Open ${signal.label.toLowerCase()}` : 'Waiting for data'}
              </Button>
            </Stack>
          </Card>
        ))}
      </SimpleGrid>
    </Stack>
  )
}

export default App
