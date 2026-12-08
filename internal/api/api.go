package api

import (
	"net/http"
	"os"

	"github.com/nithinK-142/sentinel/internal/config"
	"github.com/nithinK-142/sentinel/utils"
)

func New(cfg config.Config) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/api/health", health)

	if info, err := os.Stat(cfg.WebDir); err == nil && info.IsDir() {
		mux.Handle("/", http.FileServer(http.Dir(cfg.WebDir)))
	}

	return mux
}

func health(w http.ResponseWriter, _ *http.Request) {
	utils.WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}
