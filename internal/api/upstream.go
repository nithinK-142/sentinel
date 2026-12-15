package api

import (
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/nithinK-142/sentinel/utils"
)

const maxResponseSize = 16 << 20

func (a *api) fetch(w http.ResponseWriter, r *http.Request, baseURL, path string, query url.Values) ([]byte, bool) {
	endpoint := baseURL + path
	if len(query) > 0 {
		endpoint += "?" + query.Encode()
	}

	request, err := http.NewRequestWithContext(r.Context(), http.MethodGet, endpoint, nil)
	if err != nil {
		utils.WriteJSON(w, http.StatusBadGateway, map[string]string{"error": "invalid telemetry service URL"})
		return nil, false
	}

	request.Header.Set("Cache-Control", "no-cache")
	response, err := a.client.Do(request)
	if err != nil {
		utils.WriteJSON(w, http.StatusBadGateway, map[string]string{"error": "telemetry service is unavailable"})
		return nil, false
	}
	defer response.Body.Close()

	body, err := io.ReadAll(io.LimitReader(response.Body, maxResponseSize))
	if err != nil {
		utils.WriteJSON(w, http.StatusBadGateway, map[string]string{"error": "could not read telemetry response"})
		return nil, false
	}

	if response.StatusCode < http.StatusOK || response.StatusCode >= http.StatusMultipleChoices {
		status := response.StatusCode
		if status >= http.StatusInternalServerError {
			status = http.StatusBadGateway
		}
		message := strings.TrimSpace(string(body))
		if message == "" {
			message = "telemetry service returned an error"
		}
		utils.WriteJSON(w, status, map[string]string{"error": message})
		return nil, false
	}

	return body, true
}

func (a *api) proxy(w http.ResponseWriter, r *http.Request, baseURL, path string, query url.Values) {
	body, ok := a.fetch(w, r, baseURL, path, query)
	if !ok {
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(body)
}
