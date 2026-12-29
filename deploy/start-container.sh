#!/bin/bash
set -euo pipefail
pids=()
cleanup() {
  trap - EXIT INT TERM
  if ((${#pids[@]})); then
    kill "${pids[@]}" 2>/dev/null || true
    wait "${pids[@]}" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'exit 0' INT TERM

(cd /app/agent && exec python -m uvicorn service:app --host 127.0.0.1 --port 18082) &
pids+=("$!")
java -jar /app/backend/product-platform.jar &
pids+=("$!")
(cd /app/frontend && exec node node_modules/vite/bin/vite.js preview --host 0.0.0.0) &
pids+=("$!")
wait -n "${pids[@]}"
