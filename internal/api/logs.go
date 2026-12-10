package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/nithinK-142/sentinel/utils"
)

type logEntry struct {
	Timestamp time.Time         `json:"timestamp"`
	Service   string            `json:"service"`
	Level     string            `json:"level"`
	Line      string            `json:"line"`
	Labels    map[string]string `json:"labels"`
}

type lokiResponse struct {
	Data struct {
		Result []struct {
			Stream map[string]string   `json:"stream"`
			Values [][]json.RawMessage `json:"values"`
		} `json:"result"`
	} `json:"data"`
}

func (a *api) logs(w http.ResponseWriter, r *http.Request) {
	query := strings.TrimSpace(r.URL.Query().Get("query"))
	if query == "" {
		if service := strings.TrimSpace(r.URL.Query().Get("service")); service != "" {
			query = fmt.Sprintf(`{service_name=%q}`, service)
		} else {
			query = `{service_name=~".+"}`
		}
	}
	if len(query) > 4096 {
		utils.WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "LogQL query is too long"})
		return
	}

	window := utils.ParseWindow(r.URL.Query().Get("range"))
	end := time.Now().UTC()
	start := end.Add(-window)
	direction := r.URL.Query().Get("direction")
	if direction != "forward" {
		direction = "backward"
	}
	limit := utils.ParseLimit(r.URL.Query().Get("limit"), 100, 500)

	params := url.Values{
		"query":     {query},
		"start":     {strconv.FormatInt(start.UnixNano(), 10)},
		"end":       {strconv.FormatInt(end.UnixNano(), 10)},
		"direction": {direction},
		"limit":     {strconv.Itoa(limit)},
	}
	body, ok := a.fetch(w, r, a.cfg.LokiURL, "/loki/api/v1/query_range", params)
	if !ok {
		return
	}

	var response lokiResponse
	if err := json.Unmarshal(body, &response); err != nil {
		utils.WriteJSON(w, http.StatusBadGateway, map[string]string{"error": "invalid response from Loki"})
		return
	}

	logs := make([]logEntry, 0)
	for _, stream := range response.Data.Result {
		for _, value := range stream.Values {
			if len(value) < 2 {
				continue
			}

			var rawTimestamp, line string
			if json.Unmarshal(value[0], &rawTimestamp) != nil || json.Unmarshal(value[1], &line) != nil {
				continue
			}
			nanoseconds, err := strconv.ParseInt(rawTimestamp, 10, 64)
			if err != nil {
				continue
			}

			labels := make(map[string]string, len(stream.Stream)+4)
			for key, label := range stream.Stream {
				labels[key] = label
			}
			if len(value) > 2 {
				var metadata map[string]any
				if json.Unmarshal(value[2], &metadata) == nil {
					for key, item := range metadata {
						labels[key] = fmt.Sprint(item)
					}
				}
			}

			service := labels["service_name"]
			if service == "" {
				service = labels["service"]
			}
			if service == "" {
				service = "unknown"
			}
			level := labels["level"]
			if level == "" {
				level = labels["severity_text"]
			}
			if level == "" {
				level = "unknown"
			}

			logs = append(logs, logEntry{
				Timestamp: time.Unix(0, nanoseconds).UTC(),
				Service:   service,
				Level:     level,
				Line:      line,
				Labels:    labels,
			})
		}
	}

	sort.Slice(logs, func(i, j int) bool {
		if direction == "forward" {
			return logs[i].Timestamp.Before(logs[j].Timestamp)
		}
		return logs[i].Timestamp.After(logs[j].Timestamp)
	})

	if len(logs) > limit {
		logs = logs[:limit]
	}

	utils.WriteJSON(w, http.StatusOK, map[string]any{
		"status":    "success",
		"query":     query,
		"direction": direction,
		"count":     len(logs),
		"logs":      logs,
	})
}
