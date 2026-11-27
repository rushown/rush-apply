# local-llm

Part of RushApply — see [How the Local LLM Works](../README.md#-how-the-local-llm-works). A small LLM that runs entirely on this machine and is called **exactly like the Claude API**.

- **Model:** Qwen2.5-3B-Instruct (Q4_K_M, ~2.1 GB; set `LLM_MODEL_FILE` to use another GGUF), CPU-only via [llama.cpp](https://github.com/ggml-org/llama.cpp)
- **API:** Anthropic Messages API: `POST /v1/messages` with `x-api-key`, `GET /v1/models`, `GET /health`

## Setup (once)

```bash
./setup.sh      # downloads llama.cpp (checksum-verified) + the model, creates .api-key
```

## Run

```bash
./start.sh      # model on 127.0.0.1:8091 (internal), Claude-compatible API on 127.0.0.1:8090
```

## Call it like Claude

```bash
curl http://127.0.0.1:8090/v1/messages \
  -H "x-api-key: $(cat .api-key)" -H "anthropic-version: 2023-06-01" \
  -H "content-type: application/json" \
  -d '{"model":"qwen2.5-3b-instruct","max_tokens":200,
       "messages":[{"role":"user","content":"Write a haiku about job hunting"}]}'
```

Any Anthropic SDK works by pointing its base URL here, e.g. in Python
`anthropic.Anthropic(base_url="http://127.0.0.1:8090", api_key=open(".api-key").read().strip())`.

**Supported:** `system` (string or text blocks), text content blocks, `max_tokens`,
`temperature`, `top_p`, `top_k`, `stop_sequences`, and `stream: true`. Streaming sends the
standard SSE events, but the whole reply arrives in one delta.
**Not supported:** images, tool use, extended thinking.

## Files

| | |
|---|---|
| `gateway.py` | Claude-compatible API server (Python standard library only) |
| `start.sh` / `setup.sh` | run / install |
| `.api-key` | your local API key (keep private) |
| `bin/`, `models/`, `logs/` | downloaded binaries, model weights, logs |

Env overrides: `LLM_GATEWAY_PORT`, `LLM_UPSTREAM_PORT`, `LLM_THREADS`, `LLM_MODEL_FILE`, `LLM_API_KEY`.
