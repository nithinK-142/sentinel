import { useMemo } from 'react'
import { Group, Text } from '@mantine/core'

export type TimePoint = [number, string]
export type ChartLine = {
  label: string
  color: string
  values: TimePoint[]
}

function formatAxisValue(value: number, unit: string) {
  if (unit === '%') return `${value.toFixed(0)}%`
  if (unit === 'ms') return value >= 1000 ? `${(value / 1000).toFixed(1)}s` : `${value.toFixed(value < 10 ? 1 : 0)}ms`
  if (unit === 'req/s') return `${value.toFixed(value < 10 ? 1 : 0)}`
  return value.toFixed(value < 10 ? 1 : 0)
}

function formatTime(timestamp: number, range: string) {
  const date = new Date(timestamp * 1000)
  if (range === '24h' || range === '7d') {
    return date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  }
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function TimeSeriesChart({ lines, unit, label, range }: { lines: ChartLine[]; unit: string; label: string; range: string }) {
  const chart = useMemo(() => {
    const valid = lines.map((line) => ({
      ...line,
      points: line.values.flatMap(([timestamp, raw]) => {
        const value = Number(raw)
        return Number.isFinite(timestamp) && Number.isFinite(value) ? [{ timestamp, value }] : []
      }),
    })).filter((line) => line.points.length > 0)

    if (valid.length === 0) return null

    const timestamps = valid.flatMap((line) => line.points.map((point) => point.timestamp))
    const values = valid.flatMap((line) => line.points.map((point) => point.value))
    const minTime = Math.min(...timestamps)
    const maxTime = Math.max(...timestamps)
    const rawMax = Math.max(...values, 0)
    const rawMin = Math.min(...values, 0)
    const spread = rawMax - rawMin || Math.max(Math.abs(rawMax) * 0.1, 1)
    const minValue = Math.max(0, rawMin - spread * 0.08)
    const maxValue = rawMax + spread * 0.12 || 1
    const left = 58
    const right = 872
    const top = 16
    const bottom = 150
    const x = (timestamp: number) => minTime === maxTime ? (left + right) / 2 : left + ((timestamp - minTime) / (maxTime - minTime)) * (right - left)
    const y = (value: number) => bottom - ((value - minValue) / (maxValue - minValue)) * (bottom - top)
    const ticks = [0, 1, 2, 3].map((index) => minValue + ((maxValue - minValue) * index) / 3)
    const plotted = valid.map((line) => ({
      ...line,
      points: line.points.map((point) => ({ ...point, x: x(point.timestamp), y: y(point.value) })),
    }))

    return { left, right, top, bottom, minTime, maxTime, ticks, plotted, y }
  }, [lines])

  if (!chart) return <div className="chart-empty"><Text c="dimmed" size="sm">No samples in this time range.</Text></div>

  return (
    <div className="timeseries-chart">
      <Group gap="md" className="chart-legend" wrap="wrap">
        {chart.plotted.map((line) => <span className="chart-legend-item" key={line.label}><i style={{ background: line.color }} />{line.label}</span>)}
      </Group>
      <svg viewBox="0 0 900 190" role="img" aria-label={label} preserveAspectRatio="none">
        {chart.ticks.map((tick, index) => {
          const y = chart.y(tick)
          return (
            <g key={index}>
              <line x1={chart.left} x2={chart.right} y1={y} y2={y} className="chart-gridline" />
              <text x={chart.left - 10} y={y + 4} className="chart-axis-label" textAnchor="end">{formatAxisValue(tick, unit)}</text>
            </g>
          )
        })}
        <line x1={chart.left} x2={chart.right} y1={chart.bottom} y2={chart.bottom} className="chart-axis-line" />
        {chart.plotted.map((line) => (
          <g key={line.label}>
            <polyline className="chart-series-line" points={line.points.map((point) => `${point.x},${point.y}`).join(' ')} style={{ stroke: line.color }} />
            {line.points.filter((_, index) => index === 0 || index === line.points.length - 1 || index % Math.max(1, Math.floor(line.points.length / 12)) === 0).map((point, index) => (
              <circle key={`${line.label}-${index}`} cx={point.x} cy={point.y} r="2.5" style={{ fill: line.color }}>
                <title>{`${line.label}: ${formatAxisValue(point.value, unit)} at ${new Date(point.timestamp * 1000).toLocaleString()}`}</title>
              </circle>
            ))}
          </g>
        ))}
        <text x={chart.left} y="178" className="chart-axis-label">{formatTime(chart.minTime, range)}</text>
        <text x={chart.right} y="178" className="chart-axis-label" textAnchor="end">{formatTime(chart.maxTime, range)}</text>
      </svg>
    </div>
  )
}
