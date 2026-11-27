#!/usr/bin/env python3
"""
Claude-compatible API gateway for a local llama.cpp model.

Speaks the Anthropic Messages API so any Claude client works against it:

    POST /v1/messages        (non-streaming and stream=true via SSE)
    GET  /v1/models
    GET  /health

Auth works like Anthropic's: send the key in `x-api-key` (or `Authorization: Bearer`).
Requests are translated to llama-server's OpenAI-style /v1/chat/completions.

Standard library only. Env:
    LLM_GATEWAY_HOST   default 127.0.0.1
    LLM_GATEWAY_PORT   default 8090
    LLM_UPSTREAM_URL   default http://127.0.0.1:8091
    LLM_API_KEY        default: contents of ./.api-key
    LLM_MODEL_NAME     default qwen2.5-3b-instruct (start.sh derives it from the model file)
"""
from __future__ import annotations

import hmac
import json
import os
import secrets
import sys
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
HOST = os.environ.get("LLM_GATEWAY_HOST", "127.0.0.1")
PORT = int(os.environ.get("LLM_GATEWAY_PORT", "8090"))
UPSTREAM = os.environ.get("LLM_UPSTREAM_URL", "http://127.0.0.1:8091").rstrip("/")
MODEL_NAME = os.environ.get("LLM_MODEL_NAME", "qwen2.5-3b-instruct")
UPSTREAM_TIMEOUT = float(os.environ.get("LLM_UPSTREAM_TIMEOUT", "600"))
MAX_BODY = 2 * 1024 * 1024


def _load_key() -> str:
    key = os.environ.get("LLM_API_KEY", "").strip()
    if not key and (HERE / ".api-key").exists():
        key = (HERE / ".api-key").read_text().strip()
    if not key:
        sys.exit("No API key: run ./setup.sh or set LLM_API_KEY")
    return key


API_KEY = _load_key()


class ApiError(Exception):
    def __init__(self, status: int, etype: str, message: str):
        super().__init__(message)
        self.status, self.etype, self.message = status, etype, message


# ─── Anthropic → OpenAI translation ───────────────────────────────────────────

def _text_of(content, where: str) -> str:
    """Anthropic content is a string or a list of blocks; only text blocks are supported."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for block in content:
            if not isinstance(block, dict):
                raise ApiError(400, "invalid_request_error", f"{where}: content blocks must be objects")
            if block.get("type") != "text":
                raise ApiError(400, "invalid_request_error",
                               f"{where}: only text content blocks are supported by the local model "
                               f"(got {block.get('type')!r})")
            parts.append(str(block.get("text", "")))
        return "".join(parts)
    raise ApiError(400, "invalid_request_error", f"{where}: content must be a string or a list of blocks")


def to_openai(body: dict) -> dict:
    if not isinstance(body.get("messages"), list) or not body["messages"]:
        raise ApiError(400, "invalid_request_error", "messages: field required (non-empty list)")
    max_tokens = body.get("max_tokens")
    if not isinstance(max_tokens, int) or max_tokens < 1:
        raise ApiError(400, "invalid_request_error", "max_tokens: field required (positive integer)")

    messages = []
    if body.get("system"):
        messages.append({"role": "system", "content": _text_of(body["system"], "system")})
    for i, m in enumerate(body["messages"]):
        role = m.get("role") if isinstance(m, dict) else None
        if role not in ("user", "assistant"):
            raise ApiError(400, "invalid_request_error", f"messages.{i}.role: must be 'user' or 'assistant'")
        messages.append({"role": role, "content": _text_of(m.get("content"), f"messages.{i}.content")})

    req = {"messages": messages, "max_tokens": min(max_tokens, 4096), "stream": False}
    for src, dst in (("temperature", "temperature"), ("top_p", "top_p"), ("top_k", "top_k")):
        if body.get(src) is not None:
            req[dst] = body[src]
    stops = body.get("stop_sequences") or []
    if stops:
        req["stop"] = stops[:4]
    return req


def from_openai(data: dict, stops: list[str]) -> dict:
    choice = (data.get("choices") or [{}])[0]
    text = (choice.get("message") or {}).get("content") or ""
    finish = choice.get("finish_reason")
    stop_sequence = None
    if finish == "length":
        stop_reason = "max_tokens"
    elif finish == "stop" and stops and data.get("stopping_word") in stops:
        stop_reason, stop_sequence = "stop_sequence", data.get("stopping_word")
    else:
        stop_reason = "end_turn"
    usage = data.get("usage") or {}
    return {
        "id": f"msg_local_{secrets.token_hex(12)}",
        "type": "message",
        "role": "assistant",
        "model": MODEL_NAME,
        "content": [{"type": "text", "text": text}],
        "stop_reason": stop_reason,
        "stop_sequence": stop_sequence,
        "usage": {
            "input_tokens": int(usage.get("prompt_tokens", 0)),
            "output_tokens": int(usage.get("completion_tokens", 0)),
        },
    }


def call_upstream(req: dict) -> dict:
    data = json.dumps(req).encode()
    r = urllib.request.Request(f"{UPSTREAM}/v1/chat/completions", data=data,
                               headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=UPSTREAM_TIMEOUT) as resp:
            return json.load(resp)
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")[:300]
        if e.code == 503:
            raise ApiError(529, "overloaded_error", "Model is loading or busy — retry shortly")
        raise ApiError(500, "api_error", f"Upstream error {e.code}: {detail}")
    except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
        raise ApiError(529, "overloaded_error", f"Model server unavailable: {e}")


def upstream_healthy() -> bool:
    try:
        with urllib.request.urlopen(f"{UPSTREAM}/health", timeout=3) as resp:
            return resp.status == 200
    except Exception:
        return False


# ─── HTTP handler ─────────────────────────────────────────────────────────────

class Handler(BaseHTTPRequestHandler):
    server_version = "local-llm-gateway/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # concise access log
        sys.stderr.write(f"[gateway] {self.address_string()} {fmt % args}\n")

    # helpers
    def _send_json(self, status: int, obj: dict):
        payload = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("request-id", f"req_local_{secrets.token_hex(8)}")
        self.end_headers()
        self.wfile.write(payload)

    def _error(self, e: ApiError):
        self._send_json(e.status, {"type": "error", "error": {"type": e.etype, "message": e.message}})

    def _authorized(self) -> bool:
        key = self.headers.get("x-api-key", "")
        auth = self.headers.get("authorization", "")
        if not key and auth.lower().startswith("bearer "):
            key = auth[7:]
        return hmac.compare_digest(key.encode(), API_KEY.encode())

    # routes
    def do_GET(self):
        if self.path == "/health":
            ok = upstream_healthy()
            return self._send_json(200 if ok else 503, {"status": "ok" if ok else "model_unavailable",
                                                         "model": MODEL_NAME})
        if not self._authorized():
            return self._error(ApiError(401, "authentication_error", "invalid x-api-key"))
        if self.path.rstrip("/") == "/v1/models":
            return self._send_json(200, {"data": [{"type": "model", "id": MODEL_NAME,
                                                    "display_name": f"{MODEL_NAME} (local)",
                                                    "created_at": "2026-01-01T00:00:00Z"}],
                                         "has_more": False, "first_id": MODEL_NAME, "last_id": MODEL_NAME})
        self._error(ApiError(404, "not_found_error", f"No route {self.path}"))

    def do_POST(self):
        try:
            if self.path.split("?")[0].rstrip("/") != "/v1/messages":
                raise ApiError(404, "not_found_error", f"No route {self.path}")
            if not self._authorized():
                raise ApiError(401, "authentication_error", "invalid x-api-key")
            length = int(self.headers.get("content-length") or 0)
            if length > MAX_BODY:
                raise ApiError(413, "request_too_large", "Request body too large")
            try:
                body = json.loads(self.rfile.read(length) or b"{}")
            except json.JSONDecodeError:
                raise ApiError(400, "invalid_request_error", "Body must be valid JSON")
            if not isinstance(body, dict):
                raise ApiError(400, "invalid_request_error", "Body must be a JSON object")

            t0 = time.time()
            message = from_openai(call_upstream(to_openai(body)), body.get("stop_sequences") or [])
            u = message["usage"]
            sys.stderr.write(f"[gateway] completion {u['input_tokens']}→{u['output_tokens']} tokens "
                             f"in {time.time() - t0:.1f}s\n")
            if body.get("stream"):
                return self._stream(message)
            self._send_json(200, message)
        except ApiError as e:
            self._error(e)
        except Exception as e:  # never leak a stack trace to clients
            sys.stderr.write(f"[gateway] internal error: {e!r}\n")
            self._error(ApiError(500, "api_error", "Internal gateway error"))

    def _stream(self, message: dict):
        """Emit the Anthropic SSE event sequence for an already-complete message."""
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True

        def event(name: str, data: dict):
            self.wfile.write(f"event: {name}\ndata: {json.dumps(data)}\n\n".encode())

        start = {**message, "content": [], "stop_reason": None, "stop_sequence": None,
                 "usage": {"input_tokens": message["usage"]["input_tokens"], "output_tokens": 0}}
        event("message_start", {"type": "message_start", "message": start})
        event("content_block_start", {"type": "content_block_start", "index": 0,
                                      "content_block": {"type": "text", "text": ""}})
        event("content_block_delta", {"type": "content_block_delta", "index": 0,
                                      "delta": {"type": "text_delta", "text": message["content"][0]["text"]}})
        event("content_block_stop", {"type": "content_block_stop", "index": 0})
        event("message_delta", {"type": "message_delta",
                                "delta": {"stop_reason": message["stop_reason"],
                                          "stop_sequence": message["stop_sequence"]},
                                "usage": {"output_tokens": message["usage"]["output_tokens"]}})
        event("message_stop", {"type": "message_stop"})


def main():
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"[gateway] Claude-compatible API on http://{HOST}:{PORT}/v1/messages → {UPSTREAM}", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
