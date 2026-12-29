#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p .local
chmod 700 .local
if [[ ! -e .local/env ]]; then
  (umask 077
   printf 'MYSQL_PASSWORD=%s\nMYSQL_ROOT_PASSWORD=%s\nBANK_SECRET=%s\n' "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" "$(openssl rand -hex 32)" > .local/env)
fi
set -a
source .local/env
set +a
export JAVA_HOME
if [[ -x /usr/libexec/java_home ]]; then
  JAVA_HOME="${JAVA_HOME:-$(/usr/libexec/java_home -v 1.8)}"
fi
: "${JAVA_HOME:?Set JAVA_HOME to a Java 8 installation}"
agent_python="${BANK_AGENT_PYTHON:-python3}"
if [[ -z "${BANK_AGENT_PYTHON:-}" && -x agent/.venv/bin/python ]]; then
  agent_python="$PWD/agent/.venv/bin/python"
fi
docker compose --env-file .local/env up -d
(cd backend && mvn -q -DskipTests package)
if [[ ! -d frontend/node_modules ]]; then
  (cd frontend && npm ci --no-audit --no-fund)
fi

start_process() {
  local name="$1"
  local dir="$2"
  shift 2
  if [[ -f ".local/$name.pid" ]] && kill -0 "$(cat ".local/$name.pid")" 2>/dev/null; then
    return
  fi
  (
    cd "$dir"
    nohup "$@" > "../.local/$name.log" 2>&1 < /dev/null &
    printf '%s\n' "$!" > "../.local/$name.pid"
  )
}

start_process agent agent "$agent_python" -m uvicorn service:app --host 127.0.0.1 --port 18082
start_process backend backend "$JAVA_HOME/bin/java" -jar target/product-platform-1.0.0.jar
start_process frontend frontend node node_modules/vite/bin/vite.js
for i in $(seq 1 30); do
  if curl -fsS --max-time 2 http://127.0.0.1:15174/api/health; then
    printf '\nhttp://127.0.0.1:15174/\n'
    if [[ "${1:-}" == "--watch" ]]; then
      tail -n 0 -F .local/agent.log .local/backend.log .local/frontend.log
    fi
    exit 0
  fi
  sleep 1
done
printf '\n启动未就绪，请检查 .local 下的 agent.log、backend.log 和 frontend.log。\n' >&2
exit 1
