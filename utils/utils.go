package utils

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"
)

func WriteJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func ParseWindow(value string) time.Duration {
	if before, ok := strings.CutSuffix(value, "d"); ok {
		days, err := strconv.Atoi(before)
		if err == nil && days >= 1 && days <= 7 {
			return time.Duration(days) * 24 * time.Hour
		}
		return time.Hour
	}

	window, err := time.ParseDuration(value)
	if err != nil || window < time.Minute || window > 7*24*time.Hour {
		return time.Hour
	}
	return window
}

func ParseLimit(value string, fallback, maximum int) int {
	limit, err := strconv.Atoi(value)
	if err != nil || limit < 1 {
		return fallback
	}
	if limit > maximum {
		return maximum
	}
	return limit
}
