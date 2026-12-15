package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strings"

	"github.com/nithinK-142/sentinel/utils"
)

type appSignals struct {
	Metrics bool `json:"metrics"`
	Logs    bool `json:"logs"`
	Traces  bool `json:"traces"`
}

type appSummary struct {
	Name    string     `json:"name"`
	Signals appSignals `json:"signals"`
}

type stringValues struct {
	Data      []string `json:"data"`
	Values    []string `json:"values"`
	TagValues []string `json:"tagValues"`
}

func (a *api) apps(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/api/apps" {
		http.NotFound(w, r)
		return
	}

	apps := map[string]*appSummary{}
	add := func(values []string, signal string) {
		for _, value := range values {
			name := strings.TrimSpace(value)
			if name == "" {
				continue
			}
			if apps[name] == nil {
				apps[name] = &appSummary{Name: name}
			}
			switch signal {
			case "metrics":
				apps[name].Signals.Metrics = true
			case "logs":
				apps[name].Signals.Logs = true
			case "traces":
				apps[name].Signals.Traces = true
			}
		}
	}

	add(a.labelValues(r, a.cfg.PrometheusURL, "/api/v1/label/service_name/values", nil), "metrics")
	add(a.labelValues(r, a.cfg.LokiURL, "/loki/api/v1/label/service_name/values", nil), "logs")
	add(a.labelValues(r, a.cfg.TempoURL, "/api/search/tag/service.name/values", nil), "traces")

	result := make([]appSummary, 0, len(apps))
	for _, app := range apps {
		result = append(result, *app)
	}
	sort.Slice(result, func(i, j int) bool {
		return strings.ToLower(result[i].Name) < strings.ToLower(result[j].Name)
	})

	utils.WriteJSON(w, http.StatusOK, map[string]any{"apps": result})
}

func (a *api) app(w http.ResponseWriter, r *http.Request) {
	parts := strings.Split(strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/apps/"), "/"), "/")
	if len(parts) != 2 || parts[0] == "" {
		http.NotFound(w, r)
		return
	}

	name, err := url.PathUnescape(parts[0])
	if err != nil || strings.ContainsAny(name, "\r\n") {
		utils.WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid application name"})
		return
	}

	if parts[1] != "metrics" {
		http.NotFound(w, r)
		return
	}
	a.appMetrics(w, r, name)
}

func (a *api) appMetrics(w http.ResponseWriter, r *http.Request, service string) {
	params := url.Values{}
	params.Add("match[]", fmt.Sprintf(`{service_name=%q}`, service))
	body, ok := a.fetch(w, r, a.cfg.PrometheusURL, "/api/v1/label/__name__/values", params)
	if !ok {
		return
	}

	var response stringValues
	if err := json.Unmarshal(body, &response); err != nil {
		utils.WriteJSON(w, http.StatusBadGateway, map[string]string{"error": "invalid metric catalog from Prometheus"})
		return
	}
	sort.Strings(response.Data)
	utils.WriteJSON(w, http.StatusOK, map[string]any{"metrics": response.Data})
}

func (a *api) labelValues(r *http.Request, baseURL, path string, params url.Values) []string {
	request, err := http.NewRequestWithContext(r.Context(), http.MethodGet, baseURL+path+queryString(params), nil)
	if err != nil {
		return nil
	}
	request.Header.Set("Cache-Control", "no-cache")
	response, err := a.client.Do(request)
	if err != nil {
		return nil
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil
	}

	var result stringValues
	if json.NewDecoder(response.Body).Decode(&result) != nil {
		return nil
	}
	if len(result.Data) > 0 {
		return result.Data
	}
	if len(result.Values) > 0 {
		return result.Values
	}
	return result.TagValues
}

func queryString(params url.Values) string {
	if len(params) == 0 {
		return ""
	}
	return "?" + params.Encode()
}
