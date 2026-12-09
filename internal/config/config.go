package config

import (
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/joho/godotenv"
)

type Config struct {
	HTTPAddr        string
	WebDir          string
	CollectorURL    string
	PrometheusURL   string
	LokiURL         string
	TempoURL        string
	UpstreamTimeout time.Duration
}

func Load() (Config, error) {
	if err := godotenv.Load(); err != nil {
		return Config{}, fmt.Errorf("failed to load .env file: %w", err)
	}

	timeout, err := time.ParseDuration(os.Getenv("UPSTREAM_TIMEOUT"))
	if err != nil || timeout <= 0 {
		timeout = 10 * time.Second
	}

	return Config{
		HTTPAddr:        env("HTTP_ADDR", "127.0.0.1:8080"),
		WebDir:          env("WEB_DIR", "web/dist"),
		CollectorURL:    strings.TrimRight(env("COLLECTOR_URL", "http://127.0.0.1:13133"), "/"),
		PrometheusURL:   strings.TrimRight(env("PROMETHEUS_URL", "http://127.0.0.1:9090"), "/"),
		LokiURL:         strings.TrimRight(env("LOKI_URL", "http://127.0.0.1:3100"), "/"),
		TempoURL:        strings.TrimRight(env("TEMPO_URL", "http://127.0.0.1:3200"), "/"),
		UpstreamTimeout: timeout,
	}, nil
}

func env(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}
