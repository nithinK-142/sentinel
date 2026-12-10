package api

import (
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/nithinK-142/sentinel/utils"
)

var traceIDPattern = regexp.MustCompile(`^[a-fA-F0-9]{16,32}$`)

func (a *api) traces(w http.ResponseWriter, r *http.Request) {
	query := strings.TrimSpace(r.URL.Query().Get("query"))
	if query == "" {
		if service := strings.TrimSpace(r.URL.Query().Get("service")); service != "" {
			query = fmt.Sprintf(`{ resource.service.name = %q }`, service)
		} else {
			query = "{}"
		}
	}
	if len(query) > 4096 {
		utils.WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "TraceQL query is too long"})
		return
	}

	end := time.Now().UTC()
	start := end.Add(-utils.ParseWindow(r.URL.Query().Get("range")))
	params := url.Values{
		"q":     {query},
		"start": {strconv.FormatInt(start.Unix(), 10)},
		"end":   {strconv.FormatInt(end.Unix(), 10)},
		"limit": {strconv.Itoa(utils.ParseLimit(r.URL.Query().Get("limit"), 50, 200))},
	}
	a.proxy(w, r, a.cfg.TempoURL, "/api/search", params)
}

func (a *api) trace(w http.ResponseWriter, r *http.Request) {
	traceID := strings.TrimPrefix(r.URL.Path, "/api/traces/")
	if !traceIDPattern.MatchString(traceID) {
		utils.WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "trace ID must contain 16 to 32 hexadecimal characters"})
		return
	}
	a.proxy(w, r, a.cfg.TempoURL, "/api/traces/"+traceID, nil)
}
