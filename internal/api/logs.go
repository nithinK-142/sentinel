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
	TraceID   string            `json:"trace_id,omitempty"`
	SpanID    string            `json:"span_id,omitempty"`
	Fields    map[string]string `json:"fields"`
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
	service := strings.TrimSpace(r.URL.Query().Get("service"))
	if query == "" {
		if service != "" {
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
	limit := utils.ParseLimit(r.URL.Query().Get("limit"), 200, 500)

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

			fields := make(map[string]string, len(stream.Stream)+12)
			for key, label := range stream.Stream {
				fields[key] = label
			}
			if len(value) > 2 {
				var metadata map[string]any
				if json.Unmarshal(value[2], &metadata) == nil {
					mergeLogFields(fields, metadata)
				}
			}

			// Native Loki OTLP ingestion stores LogRecord attributes as structured
			// metadata. Winston JSON bodies are also expanded for older exporters.
			message := line
			var bodyFields map[string]any
			if json.Unmarshal([]byte(line), &bodyFields) == nil {
				mergeLogFields(fields, bodyFields)
				for _, key := range []string{"message", "msg", "body", "event"} {
					if value, ok := bodyFields[key].(string); ok && strings.TrimSpace(value) != "" {
						message = value
						break
					}
				}
			}

			serviceName := firstLogField(fields, "service_name", "service.name", "service")
			if serviceName == "" {
				serviceName = "unknown"
			}
			level := strings.ToLower(firstLogField(fields, "severity_text", "severityText", "detected_level", "level"))
			if level == "" {
				level = "unknown"
			}

			logs = append(logs, logEntry{
				Timestamp: time.Unix(0, nanoseconds).UTC(),
				Service:   serviceName,
				Level:     level,
				Line:      message,
				TraceID:   firstLogField(fields, "trace_id", "traceId", "traceID"),
				SpanID:    firstLogField(fields, "span_id", "spanId", "spanID"),
				Fields:    fields,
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

func mergeLogFields(target map[string]string, source map[string]any) {
	for key, value := range source {
		if key == "" || value == nil {
			continue
		}
		target[key] = logFieldValue(value)
	}
}

func logFieldValue(value any) string {
	switch value := value.(type) {
	case string:
		return value
	case map[string]any, []any:
		encoded, err := json.Marshal(value)
		if err == nil {
			return string(encoded)
		}
	}
	return fmt.Sprint(value)
}

func firstLogField(fields map[string]string, keys ...string) string {
	for _, key := range keys {
		if value := strings.TrimSpace(fields[key]); value != "" {
			return value
		}
	}
	return ""
}
