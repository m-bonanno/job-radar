#!/bin/sh
# llama.cpp server in router mode over /models: every GGUF file there can be used by name (the
# file name without .gguf; a model in several files is in a folder, and has the folder's name),
# loaded on demand. The router only scans the folder when it starts, so the app touches
# /models/.rescan after downloading or deleting a model, and this script restarts the server.
# Any other exit (a crash) ends the script: Docker restarts it.
# Extra arguments (port, free graphics memory, context…) come from docker-compose.yml; settings for
# single models from /llm-presets.ini (deploy/llm-presets.ini), when it is there.
# Two models at a time: the AI and the comparing model (on the processor). A second AI model
# loads only if it fits next to the first, or the older one is unloaded (memory margin).

presets=
[ -f /llm-presets.ini ] && presets="--models-preset /llm-presets.ini"

stamp() { stat -c %Y /models/.rescan 2>/dev/null || echo 0; }

# LLAMA_API_KEY (from LLM_API_KEY in .env): set = every request must carry it; empty = no key at all
[ -n "$LLAMA_API_KEY" ] || unset LLAMA_API_KEY

# This script is the container's first process: a stop (docker stop, a restart, the computer shutting down)
# reaches it, not the server. Pass it on and wait, or Docker waits 10 s and then kills the server.
pid=
stop() {
  [ -n "$pid" ] && kill -TERM "$pid" 2>/dev/null && wait "$pid"
  exit 0
}
trap stop TERM INT

while true; do
  last=$(stamp)
  # shellcheck disable=SC2086 # $presets is empty or two words
  /app/llama-server --models-dir /models --models-max 2 --models-memory-margin 512 $presets "$@" &
  pid=$!
  rescan=0
  while kill -0 "$pid" 2>/dev/null; do
    # In the background, so a stop is handled at once (a shell runs traps only between commands)
    sleep 5 &
    wait $!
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
