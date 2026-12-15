package api

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/nithinK-142/sentinel/internal/config"
	"github.com/nithinK-142/sentinel/utils"
)

type api struct {
	cfg    config.Config
	client *http.Client
}

type sourceStatus struct {
	Name      string `json:"name"`
	Status    string `json:"status"`
	LatencyMS int64  `json:"latency_ms"`
}

func New(cfg config.Config) http.Handler {
	a := &api{
		cfg:    cfg,
		client: &http.Client{Timeout: cfg.UpstreamTimeout},
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/api/health", health)
	mux.HandleFunc("/api/status", a.status)
	mux.HandleFunc("/api/apps", a.apps)
	mux.HandleFunc("/api/apps/", a.app)
	mux.HandleFunc("/api/metrics", a.metrics)
	mux.HandleFunc("/api/logs", a.logs)
	mux.HandleFunc("/api/traces", a.traces)
	mux.HandleFunc("/api/traces/", a.trace)

	if info, err := os.Stat(cfg.WebDir); err == nil && info.IsDir() {
		mux.Handle("/", spaHandler(cfg.WebDir))
	}

	return mux
}

func spaHandler(directory string) http.Handler {
	files := http.FileServer(http.Dir(directory))
	index := filepath.Join(directory, "index.html")

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.NotFound(w, r)
			return
		}

		relative := filepath.Clean(strings.TrimPrefix(r.URL.Path, "/"))
		if relative == "." {
			files.ServeHTTP(w, r)
			return
		}
		if !filepath.IsLocal(relative) {
			http.NotFound(w, r)
			return
		}

		candidate := filepath.Join(directory, relative)
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			files.ServeHTTP(w, r)
			return
		}
		if !strings.Contains(strings.ToLower(r.Header.Get("Accept")), "text/html") {
			http.NotFound(w, r)
			return
		}
		http.ServeFile(w, r, index)
	})
}

func health(w http.ResponseWriter, _ *http.Request) {
	utils.WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (a *api) status(w http.ResponseWriter, r *http.Request) {
	sources := []struct {
		name string
		url  string
		path string
	}{
		{"OpenTelemetry Collector", a.cfg.CollectorURL, "/"},
		{"Prometheus", a.cfg.PrometheusURL, "/-/healthy"},
		{"Loki", a.cfg.LokiURL, "/ready"},
		{"Tempo", a.cfg.TempoURL, "/ready"},
	}

	results := make([]sourceStatus, 0, len(sources))
	allUp := true
	for _, source := range sources {
		result := a.checkSource(r.Context(), source.url+source.path, source.name)
		results = append(results, result)
		if result.Status != "up" {
			allUp = false
		}
	}

	status := "healthy"
	if !allUp {
		status = "degraded"
	}
	utils.WriteJSON(w, http.StatusOK, map[string]any{
		"status":       status,
		"data_sources": results,
	})
}

func (a *api) checkSource(ctx context.Context, endpoint, name string) sourceStatus {
	result := sourceStatus{Name: name, Status: "down"}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()

	request, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return result
	}
	request.Header.Set("Cache-Control", "no-cache")

	started := time.Now()
	response, err := a.client.Do(request)
	result.LatencyMS = time.Since(started).Milliseconds()
	if err != nil {
		return result
	}
	defer response.Body.Close()

	if response.StatusCode >= http.StatusOK && response.StatusCode < http.StatusMultipleChoices {
		result.Status = "up"
	}
	return result
}
