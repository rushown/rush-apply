#!/usr/bin/env bash
# Start the local LLM: llama-server (internal, :8091) + Claude-compatible gateway (:8090).
# Ctrl+C stops both.
set -euo pipefail
cd "$(dirname "$0")"

MODEL_FILE="${LLM_MODEL_FILE:-models/qwen2.5-3b-instruct-q4_k_m.gguf}"
GATEWAY_PORT="${LLM_GATEWAY_PORT:-8090}"
UPSTREAM_PORT="${LLM_UPSTREAM_PORT:-8091}"
# Physical cores give the best CPU throughput for llama.cpp
THREADS="${LLM_THREADS:-$(lscpu -p=Core 2>/dev/null | grep -v '^#' | sort -u | wc -l)}"

[ -x bin/llama-server ] && [ -f "$MODEL_FILE" ] && [ -f .api-key ] || {
  echo "✗ Not set up yet — run ./setup.sh first"; exit 1; }

mkdir -p logs
LD_LIBRARY_PATH="$PWD/bin${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" bin/llama-server \
  -m "$MODEL_FILE" --host 127.0.0.1 --port "$UPSTREAM_PORT" \
  -c 16384 --parallel 2 -t "$THREADS" --no-webui \
  > logs/llama-server.log 2>&1 &
LLAMA_PID=$!
trap 'kill $LLAMA_PID 2>/dev/null; wait $LLAMA_PID 2>/dev/null' EXIT INT TERM

echo -n "[local-llm] loading model ($THREADS threads)"
for _ in $(seq 1 120); do
  curl -sf "http://127.0.0.1:${UPSTREAM_PORT}/health" >/dev/null && break
  kill -0 $LLAMA_PID 2>/dev/null || { echo; echo "✗ llama-server exited — see logs/llama-server.log"; exit 1; }
  echo -n "."; sleep 1
done
echo " ready"

LLM_GATEWAY_PORT="$GATEWAY_PORT" LLM_UPSTREAM_URL="http://127.0.0.1:${UPSTREAM_PORT}" \
  LLM_MODEL_NAME="${LLM_MODEL_NAME:-$(basename "$MODEL_FILE" | sed -E "s/(-q[0-9].*)?\.gguf$//")}" python3 -I gateway.py
