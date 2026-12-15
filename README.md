# Sentinel

Sentinel is a self-hosted observability dashboard for monitoring application metrics, logs, traces, and service health in one place.

## Features

- **Overview** — discovered services and telemetry source health.
- **Metrics** — request volume, latency, errors, and service measurements.
- **Logs** — searchable, severity-filtered logs with pagination.
- **Traces** — request timelines and trace details.
- **Refresh** — manually refresh telemetry data.

## Requirements

- Go (version specified in `go.mod`)
- Node.js
- pnpm or npm
- Docker and Docker Compose

## Setup

```bash
cp .env.example .env
```

Set `SENTINEL_OTLP_TOKEN` in `.env` using `openssl rand -hex 32`.

Install dependencies:

```bash
make install
```

Start the telemetry services:

```bash
docker compose up -d
```

Start the API and frontend:

```bash
make dev
```

Open `http://localhost:5173`.

## Build

```bash
make build
```

The frontend is built into `web/dist` and the API binary into `bin/api`.

Run the production server:

```bash
./bin/api
```

## Telemetry

Send application telemetry to the OpenTelemetry Collector:

| Protocol | Endpoint |
|---|---|
| OTLP gRPC | `localhost:4317` |
| OTLP HTTP | `http://localhost:4318` |

Include this authorization header:

```text
Authorization: Bearer <SENTINEL_OTLP_TOKEN>
```

Set the OpenTelemetry `service.name` resource attribute to identify applications in Sentinel.

## Configuration

See `.env.example` for API, telemetry backend, and OTLP settings.

Prometheus retains metrics for 15 days. Loki retains logs for 14 days.

**Note:** Docker Compose runs the telemetry infrastructure. The Go API and frontend run locally.