import { Card, Group, Loader, Select, Stack, Text } from '@mantine/core'

export const timeRanges = [
  { value: '15m', label: '15 minutes' },
  { value: '1h', label: '1 hour' },
  { value: '6h', label: '6 hours' },
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
]

export function RangeSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <Select aria-label="Time range" size="sm" w={150} data={timeRanges} value={value} onChange={(next) => next && onChange(next)} allowDeselect={false} />
}

export function LoadingState({ label = 'Loading telemetry…' }: { label?: string }) {
  return <Group justify="center" py="xl"><Loader color="gray" size="sm" /><Text c="dimmed" size="sm">{label}</Text></Group>
}

export function EmptyState({ title, detail }: { title: string; detail: string }) {
  return (
    <Card className="empty-card" withBorder padding="lg">
      <Stack gap={6}>
        <Text fw={600} size="sm">{title}</Text>
        <Text c="dimmed" size="sm">{detail}</Text>
      </Stack>
    </Card>
  )
}

export function formatNumber(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return '—'
  if (Math.abs(value) >= 1000) return Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(value)
  return value.toFixed(digits)
}

export function formatDuration(valueMs: number): string {
  if (!Number.isFinite(valueMs)) return '—'
  if (valueMs < 1) return `${(valueMs * 1000).toFixed(0)} µs`
  if (valueMs < 1000) return `${valueMs.toFixed(valueMs < 10 ? 2 : 1)} ms`
  return `${(valueMs / 1000).toFixed(2)} s`
}
