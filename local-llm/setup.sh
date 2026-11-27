#!/usr/bin/env bash
# One-time setup: download the llama.cpp CPU server and a small instruct model.
# Idempotent — re-running skips anything already downloaded and verified.
set -euo pipefail
cd "$(dirname "$0")"

LLAMA_TAG="b12722"
LLAMA_ASSET="llama-${LLAMA_TAG}-bin-ubuntu-x64.tar.gz"
LLAMA_SHA256="52644621cbcbd34d276786c1250a1c7c7506d300e513cc28e840b405847f0351"

MODEL_URL="https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf"
MODEL_FILE="models/qwen2.5-3b-instruct-q4_k_m.gguf"
MODEL_SIZE=2104932768

mkdir -p bin models .cache

# ── llama.cpp server ──────────────────────────────────────────────────────────
if [ ! -x bin/llama-server ]; then
  echo "↓ llama.cpp ${LLAMA_TAG} (CPU build)"
  tmp=".cache/${LLAMA_ASSET}"
  curl -fL --progress-bar -o "$tmp" \
    "https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_TAG}/${LLAMA_ASSET}"
  echo "${LLAMA_SHA256}  ${tmp}" | sha256sum -c --quiet
  rm -rf .cache/extract && mkdir -p .cache/extract
  tar -xzf "$tmp" -C .cache/extract
  # The archive nests binaries + shared libs in a versioned folder
  src="$(dirname "$(find .cache/extract -name llama-server -type f | head -1)")"
  cp -a "$src"/. bin/
  rm -rf .cache/extract "$tmp"
fi
echo "✓ llama-server: $(bin/llama-server --version 2>&1 | head -1)"

# ── model ─────────────────────────────────────────────────────────────────────
if [ ! -f "$MODEL_FILE" ] || [ "$(stat -c %s "$MODEL_FILE")" != "$MODEL_SIZE" ]; then
  echo "↓ Qwen2.5-3B-Instruct (Q4_K_M, ~2.1 GB)"
  curl -fL --progress-bar -C - -o "$MODEL_FILE.part" "$MODEL_URL"
  [ "$(stat -c %s "$MODEL_FILE.part")" = "$MODEL_SIZE" ] || { echo "✗ model download incomplete"; exit 1; }
  mv "$MODEL_FILE.part" "$MODEL_FILE"
fi
echo "✓ model: $MODEL_FILE"

# ── API key (like an Anthropic key, but local) ────────────────────────────────
if [ ! -f .api-key ]; then
  echo "sk-local-$(openssl rand -hex 24)" > .api-key
  chmod 600 .api-key
fi
echo "✓ API key in $(pwd)/.api-key"
