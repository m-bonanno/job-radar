#!/bin/sh
# llama.cpp server in router mode over /models: every GGUF file there can be used by name
# (the file name without .gguf), loaded on demand. The router only scans the folder when it
# starts, so the app touches /models/.rescan after downloading or deleting a model, and this
# script restarts the server. Any other exit (a crash) ends the script: Docker restarts it.
# Extra arguments (port, GPU layers, context…) come from docker-compose.yml.

stamp() { stat -c %Y /models/.rescan 2>/dev/null || echo 0; }

# LLAMA_API_KEY (from LLM_API_KEY in .env): set = every request must carry it; empty = no key at all
[ -n "$LLAMA_API_KEY" ] || unset LLAMA_API_KEY

while true; do
  last=$(stamp)
  /app/llama-server --models-dir /models --models-max 1 "$@" &
  pid=$!
  rescan=0
  while kill -0 "$pid" 2>/dev/null; do
    sleep 5
    if [ "$(stamp)" != "$last" ]; then
      rescan=1
      echo "llm-router: model folder changed, restarting the server"
      kill "$pid"
      break
    fi
  done
  wait "$pid"
  code=$?
  [ "$rescan" = 1 ] || exit "$code"
done
