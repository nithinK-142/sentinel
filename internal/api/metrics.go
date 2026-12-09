package api

import (
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/nithinK-142/sentinel/utils"
)

func (a *api) metrics(w http.ResponseWriter, r *http.Request) {
	query := strings.TrimSpace(r.URL.Query().Get("query"))
	if query == "" || len(query) > 4096 {
		utils.WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "PromQL query is required and must be under 4096 characters"})
		return
	}

	window := utils.ParseWindow(r.URL.Query().Get("range"))
	end := time.Now().UTC()
	start := end.Add(-window)
	step := r.URL.Query().Get("step")
	if duration, err := time.ParseDuration(step); err != nil || duration < time.Second || duration > window {
		step = (window / 120).Round(time.Second).String()
	}
	if step == "0s" {
		step = "1s"
	}

	params := url.Values{
		"query": {query},
		"start": {start.Format(time.RFC3339Nano)},
		"end":   {end.Format(time.RFC3339Nano)},
		"step":  {step},
	}
	a.proxy(w, r, a.cfg.PrometheusURL, "/api/v1/query_range", params)
}
