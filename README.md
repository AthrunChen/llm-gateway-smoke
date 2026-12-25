# LLM Gateway Smoke

Zero-dependency multi-protocol conformance, SSE TTFT, function tool-calling, and failover smoke verifier for AI gateways — covering **OpenAI Chat Completions** (`/v1/chat/completions`), **OpenAI Responses** (`/v1/responses`), **Anthropic Messages** (`/v1/messages`), **Models auth guard** (`/v1/models`), and **Images** (`/v1/images/generations`) with Markdown, JSON, and JUnit XML CI reports.

> Runs on Node.js 20+ with **zero `npm install`**. Defaults to [Ainestra Cloud](https://ainestracloud.com/?utm_source=github&utm_medium=oss&utm_campaign=llm-gateway-smoke) (`https://api.ainestracloud.com` — unified OpenAI, Anthropic, Gemini & multimodal gateway with frontier defaults `deepseek-v4.1-flash`, `claude-sonnet-5-6`, and `gpt-image-2.6-sunburst`; see [API docs](https://docs.ainestracloud.com/?utm_source=github&utm_medium=oss&utm_campaign=llm-gateway-smoke)), or point `--base-url` at any OpenAI/Anthropic-compatible gateway (LiteLLM, Bifrost, OpenRouter, vLLM, or your own proxy).

## What It Verifies

| Lane | Endpoint | What Passes |
| --- | --- | --- |
| `auth` | `GET /v1/models` | Rejects missing Bearer token (`401`/`403`) and discovers live catalog with valid key |
| `chat` | `POST /v1/chat/completions` | Non-streaming assistant reply & HTTP 200 |
| `chat-stream` | `POST /v1/chat/completions` | Real SSE chunk assembly (`[DONE]`) + measured **TTFT** against `--max-ttft-ms` |
| `tools` | `POST /v1/chat/completions` | Valid `tool_calls` function name & parseable JSON arguments |
| `responses` | `POST /v1/responses` | OpenAI Responses SSE `response.output_text.delta` + `response.completed` + TTFT |
| `anthropic` | `POST /v1/messages` | Anthropic SSE `message_start` + `content_block_delta` + TTFT |
| `images` | `POST /v1/images/generations` | Optional (`--include-images`) image payload schema check (`url` or `b64_json`) |

- **Automatic Failover Verification**: Pass `--fallback-url` to verify a secondary gateway automatically whenever the primary endpoint fails.
- **CI-Native Outputs**: `--format md`, `--format json`, and `--format junit` (exit code `2` on failed checks or SLO violation).
- **Secret-Safe**: API keys are masked in error paths and never emitted in reports.

## Quick Start (No npm Registry Required)

```bash
# Instant offline demo (spins up an ephemeral local multi-protocol mock gateway — no key needed)
npx -y github:AthrunChen/llm-gateway-smoke demo

# Smoke-test Ainestra Cloud across OpenAI Chat, Streaming, Tools, Responses & Anthropic lanes
AINESTRA_API_KEY="<YOUR_API_KEY>" \
  npx -y github:AthrunChen/llm-gateway-smoke run \
  --base-url https://api.ainestracloud.com \
  --max-ttft-ms 3000

# Emit JUnit XML in GitHub Actions with automatic failover check
AINESTRA_API_KEY="<YOUR_API_KEY>" \
  npx -y github:AthrunChen/llm-gateway-smoke run \
  --base-url https://api.ainestracloud.com \
  --fallback-url https://backup-gateway.example.com \
  --format junit > smoke-report.xml
```

Or clone and run directly with Node.js 20+:

```bash
git clone https://github.com/AthrunChen/llm-gateway-smoke.git
cd llm-gateway-smoke
node bin/llm-gateway-smoke.mjs demo
```

## GitHub Actions CI Example

```yaml
- name: Verify LLM Gateway Conformance
  env:
    AINESTRA_API_KEY: ${{ secrets.AINESTRA_API_KEY }}
  run: |
    npx -y github:AthrunChen/llm-gateway-smoke run \
      --base-url https://api.ainestracloud.com \
      --lanes auth,chat,chat-stream,tools,responses \
      --max-ttft-ms 4000 \
      --format junit > gateway-smoke.xml
```

## Testing

```bash
npm test
```

Runs `node --test` against local ephemeral multi-protocol mock servers — zero live keys or external packages required.

## Related Open-Source Tools

- [multi-agent-gateway-starter](https://github.com/AthrunChen/multi-agent-gateway-starter) — Polyglot Python/TS starter kit & CLI for OpenAI Agents SDK, LangGraph, Pydantic AI, Vercel AI SDK & Anthropic SDK
- [toonflow-media-bridge](https://github.com/AthrunChen/toonflow-media-bridge) — Unified Text/Image/Video bridge & MCP server for Toonflow AI short-drama workflows
- [agent-eval-matrix](https://github.com/AthrunChen/agent-eval-matrix) — Multi-model LLM eval harness with 4 deterministic graders and best-value cost-savings routing
- [prompt-cache-radar](https://github.com/AthrunChen/prompt-cache-radar) — Local diagnostic proxy & MCP server inspecting Anthropic/OpenAI prompt cache hit rates and prefix drift
- [mcp-tool-token-budget](https://github.com/AthrunChen/mcp-tool-token-budget) — CLI & MCP server auditing MCP tool schemas for context-window token bloat and CI budgets
- [hyperframes-ai-assets](https://github.com/AthrunChen/hyperframes-ai-assets) — Declarative AI visual asset generator, lockfile cache & MCP server for HyperFrames / HTML video compositions
- [coding-agent-env-setup](https://github.com/AthrunChen/coding-agent-env-setup) — One-command config doctor for Claude Code, Codex, Cline, and OpenCode
- [ai-model-price-bench](https://github.com/AthrunChen/ai-model-price-bench) — Real-time LLM pricing & latency benchmarking CLI
- [ainestra-multimodal-mcp](https://github.com/AthrunChen/ainestra-multimodal-mcp) — MCP server for unified image, video, music, and 3D generation
- [ainestra-cli](https://github.com/AthrunChen/ainestra-cli) — Terminal CLI for multi-vendor LLM chat and multimodal workflows
- [storyboard-asset-kit](https://github.com/AthrunChen/storyboard-asset-kit) — Multimodal storyboard-to-video asset pipeline CLI
## License

MIT © 2026 AthrunChen
