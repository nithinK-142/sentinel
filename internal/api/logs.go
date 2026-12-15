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

const (
	defaultLogLimit = 100
	maxLogLimit     = 100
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
	query, err := buildLogQuery(
		r.URL.Query().Get("service"),
		r.URL.Query().Get("query"),
		r.URL.Query().Get("search"),
		r.URL.Query().Get("level"),
	)
	if err != nil {
		utils.WriteJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	before := strings.TrimSpace(r.URL.Query().Get("before"))
	after := strings.TrimSpace(r.URL.Query().Get("after"))
	if before != "" && after != "" {
		utils.WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "use either before or after, not both"})
		return
	}

	now := time.Now().UTC()
	start, end := now.Add(-parseLogWindow(r.URL.Query().Get("range"))), now
	direction := "backward"
	if before != "" {
		cursor, err := parseLogCursor(before)
		if err != nil {
			utils.WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid older log cursor"})
			return
		}
		end = cursor.Add(-time.Nanosecond)
	}
	if after != "" {
		cursor, err := parseLogCursor(after)
		if err != nil {
			utils.WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid newer log cursor"})
			return
		}
		start = cursor.Add(time.Nanosecond)
		direction = "forward"
	}

	if !start.Before(end) {
		utils.WriteJSON(w, http.StatusOK, map[string]any{
			"status": "success", "query": query, "count": 0,
			"logs": []logEntry{}, "has_older": false, "has_newer": false,
		})
		return
	}

	limit := utils.ParseLimit(r.URL.Query().Get("limit"), defaultLogLimit, maxLogLimit)
	params := url.Values{
		"query":     {query},
		"start":     {strconv.FormatInt(start.UnixNano(), 10)},
		"end":       {strconv.FormatInt(end.UnixNano(), 10)},
		"direction": {direction},
		"limit":     {strconv.Itoa(limit + 1)},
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

	logs := decodeLokiLogs(response)
	sort.Slice(logs, func(i, j int) bool {
		return logs[i].Timestamp.After(logs[j].Timestamp)
	})

	hasMore := len(logs) > limit
	if direction == "forward" {
		if hasMore {
			logs = logs[1:]
		}
	} else if hasMore {
		logs = logs[:limit]
	}

	hasOlder, hasNewer := false, false
	if len(logs) > 0 {
		if direction == "forward" {
			hasOlder, hasNewer = true, hasMore
		} else {
			hasNewer, hasOlder = before != "", hasMore
		}
	}

	result := map[string]any{
		"status":    "success",
		"query":     query,
		"count":     len(logs),
		"logs":      logs,
		"has_older": hasOlder,
		"has_newer": hasNewer,
	}
	if len(logs) > 0 {
		result["older_cursor"] = strconv.FormatInt(logs[len(logs)-1].Timestamp.UnixNano(), 10)
		result["newer_cursor"] = strconv.FormatInt(logs[0].Timestamp.UnixNano(), 10)
	}
	utils.WriteJSON(w, http.StatusOK, result)
}

func parseLogCursor(value string) (time.Time, error) {
	nanoseconds, err := strconv.ParseInt(value, 10, 64)
	if err != nil || nanoseconds <= 0 {
		return time.Time{}, fmt.Errorf("invalid log cursor")
	}
	return time.Unix(0, nanoseconds).UTC(), nil
}

func buildLogQuery(service, customQuery, search, level string) (string, error) {
	query := strings.TrimSpace(customQuery)
	if query == "" {
		service = strings.TrimSpace(service)
		if service == "" {
			query = `{service_name=~".+"}`
		} else {
			query = fmt.Sprintf(`{service_name=%q}`, service)
		}
	}
	if len(query) > 4096 {
		return "", fmt.Errorf("LogQL query is too long")
	}

	search = strings.TrimSpace(search)
	if len(search) > 256 {
		return "", fmt.Errorf("log search must be under 256 characters")
	}
	if search != "" {
		query += " |= " + strconv.Quote(search)
	}

	var severity string
	switch strings.ToLower(strings.TrimSpace(level)) {
	case "", "all":
	case "error":
		severity = "ERROR|FATAL"
	case "warn", "warning":
		severity = "WARN|WARNING"
	case "info":
		severity = "INFO"
	case "debug":
		severity = "DEBUG|TRACE"
	default:
		return "", fmt.Errorf("unsupported log severity")
	}
	if severity != "" {
		query += ` | severity_text=~"(?i)^(` + severity + `)$" or detected_level=~"(?i)^(` + severity + `)$" or level=~"(?i)^(` + severity + `)$"`
	}
	return query, nil
}

func decodeLokiLogs(response lokiResponse) []logEntry {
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

			// Expand native Loki structured metadata and JSON log bodies into fields.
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
	return logs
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

func parseLogWindow(value string) time.Duration {
	if daysValue, ok := strings.CutSuffix(value, "d"); ok {
		days, err := strconv.Atoi(daysValue)
		if err == nil && days >= 1 && days <= 14 {
			return time.Duration(days) * 24 * time.Hour
		}
	}
	return utils.ParseWindow(value)
}
