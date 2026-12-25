import { performance } from 'node:perf_hooks';

export const DEFAULT_BASE_URL = 'https://api.ainestracloud.com';
export const DEFAULT_LANES = ['auth', 'chat', 'chat-stream', 'tools', 'responses', 'anthropic'];

function normalizeRoot(url) {
  return String(url || DEFAULT_BASE_URL)
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/v1$/i, '');
}

function sanitizeError(err, apiKey) {
  let msg = err instanceof Error ? err.message : String(err);
  if (apiKey && apiKey.length >= 6) {
    msg = msg.split(apiKey).join('[REDACTED]');
  }
  return msg;
}

async function readSseStream(response, startMs) {
  if (!response.body) {
    const text = await response.text();
    return { text, ttftMs: Math.round(performance.now() - startMs), chunkCount: text ? 1 : 0 };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let ttftMs = null;
  let chunkCount = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = decoder.decode(value, { stream: true });
    if (chunk.length > 0) {
      chunkCount += 1;
      if (ttftMs === null && chunk.includes('data:')) {
        ttftMs = Math.round(performance.now() - startMs);
      }
      text += chunk;
    }
  }
  text += decoder.decode();
  if (ttftMs === null) ttftMs = Math.round(performance.now() - startMs);
  return { text, ttftMs, chunkCount };
}

function parseSseDataLines(sseText) {
  const events = [];
  let sawDone = false;
  for (const rawLine of String(sseText || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload) continue;
    if (payload === '[DONE]') {
      sawDone = true;
      continue;
    }
    try {
      events.push(JSON.parse(payload));
    } catch {
      // ignore non-JSON keepalive lines
    }
  }
  return { events, sawDone };
}

async function runProbe(name, lane, fn, { maxTtftMs = null, maxLatencyMs = null, apiKey = '' } = {}) {
  const started = performance.now();
  try {
    const detail = await fn(started);
    const latencyMs = Math.round(performance.now() - started);
    const ttftMs = detail.ttftMs ?? null;
    const violations = [];
    if (maxTtftMs !== null && ttftMs !== null && ttftMs > maxTtftMs) {
      violations.push(`TTFT ${ttftMs}ms exceeded budget ${maxTtftMs}ms`);
    }
    if (maxLatencyMs !== null && latencyMs > maxLatencyMs) {
      violations.push(`Latency ${latencyMs}ms exceeded budget ${maxLatencyMs}ms`);
    }
    const ok = Boolean(detail.ok) && violations.length === 0;
    return {
      name,
      lane,
      ok,
      statusCode: detail.statusCode ?? 200,
      ttftMs,
      latencyMs,
      summary: violations.length > 0 ? violations.join('; ') : detail.summary || 'ok'
    };
  } catch (err) {
    return {
      name,
      lane,
      ok: false,
      statusCode: 0,
      ttftMs: null,
      latencyMs: Math.round(performance.now() - started),
      summary: sanitizeError(err, apiKey)
    };
  }
}

export async function runConformanceSuite(options = {}) {
  const rootUrl = normalizeRoot(options.baseUrl || DEFAULT_BASE_URL);
  const apiKey = String(options.apiKey || '');
  const model = String(options.model || 'deepseek-v4.1-flash');
  const anthropicModel = String(options.anthropicModel || 'claude-sonnet-5-6');
  const imageModel = String(options.imageModel || 'gpt-image-2.6-sunburst');
  const lanes = Array.isArray(options.lanes) && options.lanes.length > 0 ? options.lanes : DEFAULT_LANES;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const budgetOpts = {
    maxTtftMs: options.maxTtftMs ? Number(options.maxTtftMs) : null,
    maxLatencyMs: options.maxLatencyMs ? Number(options.maxLatencyMs) : null,
    apiKey
  };

  if (!apiKey) {
    throw new Error('Missing API key: pass --api-key or set AINESTRA_API_KEY (get key: https://ainestracloud.com/?utm_source=github&utm_medium=oss&utm_campaign=llm-gateway-smoke) / OPENAI_API_KEY.');
  }

  const results = [];

  if (lanes.includes('auth')) {
    results.push(
      await runProbe(
        'Unauthenticated /v1/models rejects missing credentials',
        'auth',
        async () => {
          const res = await fetchImpl(`${rootUrl}/v1/models`, { method: 'GET' });
          await res.text().catch(() => '');
          return {
            ok: res.status === 401 || res.status === 403,
            statusCode: res.status,
            summary: res.status === 401 || res.status === 403 ? `rejected with HTTP ${res.status}` : `expected 401/403, got HTTP ${res.status}`
          };
        },
        budgetOpts
      )
    );

    results.push(
      await runProbe(
        'Authenticated /v1/models discovers catalog',
        'auth',
        async () => {
          const res = await fetchImpl(`${rootUrl}/v1/models`, {
            method: 'GET',
            headers: { authorization: `Bearer ${apiKey}` }
          });
          if (!res.ok) return { ok: false, statusCode: res.status, summary: `HTTP ${res.status}` };
          const json = await res.json();
          const count = Array.isArray(json.data) ? json.data.length : 0;
          return {
            ok: count > 0,
            statusCode: res.status,
            summary: count > 0 ? `discovered ${count} model(s)` : 'returned empty model catalog'
          };
        },
        budgetOpts
      )
    );
  }

  if (lanes.includes('chat')) {
    results.push(
      await runProbe(
        'OpenAI /v1/chat/completions unary response',
        'chat',
        async () => {
          const res = await fetchImpl(`${rootUrl}/v1/chat/completions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({
              model,
              stream: false,
              max_tokens: 16,
              temperature: 0,
              messages: [{ role: 'user', content: 'Reply with PONG and nothing else.' }]
            })
          });
          if (!res.ok) return { ok: false, statusCode: res.status, summary: `HTTP ${res.status}` };
          const json = await res.json();
          const text = String(json?.choices?.[0]?.message?.content || '').trim();
          return {
            ok: text.length > 0,
            statusCode: res.status,
            summary: text.length > 0 ? `reply="${text.slice(0, 32)}"` : 'empty assistant content'
          };
        },
        budgetOpts
      )
    );
  }

  if (lanes.includes('chat-stream')) {
    results.push(
      await runProbe(
        'OpenAI /v1/chat/completions SSE streaming + TTFT',
        'chat-stream',
        async (started) => {
          const res = await fetchImpl(`${rootUrl}/v1/chat/completions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({
              model,
              stream: true,
              max_tokens: 16,
              temperature: 0,
              messages: [{ role: 'user', content: 'Reply with PONG and nothing else.' }]
            })
          });
          if (!res.ok) return { ok: false, statusCode: res.status, summary: `HTTP ${res.status}` };
          const { text, ttftMs } = await readSseStream(res, started);
          const { events, sawDone } = parseSseDataLines(text);
          const assembled = events
            .map((e) => e?.choices?.[0]?.delta?.content || '')
            .join('')
            .trim();
          const ok = assembled.length > 0 && (sawDone || events.length > 0);
          return {
            ok,
            statusCode: res.status,
            ttftMs,
            summary: ok ? `streamed "${assembled.slice(0, 32)}" (${events.length} chunks, TTFT=${ttftMs}ms)` : 'no streamed content deltas observed'
          };
        },
        budgetOpts
      )
    );
  }

  if (lanes.includes('tools')) {
    results.push(
      await runProbe(
        'OpenAI /v1/chat/completions function tool call',
        'tools',
        async () => {
          const res = await fetchImpl(`${rootUrl}/v1/chat/completions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({
              model,
              stream: false,
              max_tokens: 64,
              tool_choice: 'auto',
              tools: [
                {
                  type: 'function',
                  function: {
                    name: 'get_server_status',
                    description: 'Check service health status for a region.',
                    parameters: {
                      type: 'object',
                      properties: { region: { type: 'string' } },
                      required: ['region']
                    }
                  }
                }
              ],
              messages: [{ role: 'user', content: 'Call get_server_status for region us-east.' }]
            })
          });
          if (!res.ok) return { ok: false, statusCode: res.status, summary: `HTTP ${res.status}` };
          const json = await res.json();
          const msg = json?.choices?.[0]?.message || {};
          const tc = Array.isArray(msg.tool_calls) ? msg.tool_calls[0] : null;
          let validArgs = false;
          if (tc?.function?.arguments) {
            try {
              JSON.parse(tc.function.arguments);
              validArgs = true;
            } catch {
              validArgs = false;
            }
          }
          const ok = Boolean(tc && tc.function?.name === 'get_server_status' && validArgs);
          return {
            ok,
            statusCode: res.status,
            summary: ok ? `tool_call=${tc.function.name} valid JSON args` : 'did not return valid get_server_status tool_call'
          };
        },
        budgetOpts
      )
    );
  }

  if (lanes.includes('responses')) {
    results.push(
      await runProbe(
        'OpenAI /v1/responses SSE streaming',
        'responses',
        async (started) => {
          const res = await fetchImpl(`${rootUrl}/v1/responses`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({
              model,
              stream: true,
              max_output_tokens: 16,
              input: 'Reply with PONG and nothing else.'
            })
          });
          if (!res.ok) return { ok: false, statusCode: res.status, summary: `HTTP ${res.status}` };
          const { text, ttftMs } = await readSseStream(res, started);
          const { events } = parseSseDataLines(text);
          const sawCompleted = events.some((e) => e.type === 'response.completed');
          const deltaText = events
            .filter((e) => e.type === 'response.output_text.delta' && typeof e.delta === 'string')
            .map((e) => e.delta)
            .join('')
            .trim();
          const ok = sawCompleted && deltaText.length > 0;
          return {
            ok,
            statusCode: res.status,
            ttftMs,
            summary: ok ? `response.completed "${deltaText.slice(0, 32)}" (TTFT=${ttftMs}ms)` : 'missing response.completed or output_text delta'
          };
        },
        budgetOpts
      )
    );
  }

  if (lanes.includes('anthropic')) {
    results.push(
      await runProbe(
        'Anthropic /v1/messages SSE streaming',
        'anthropic',
        async (started) => {
          const res = await fetchImpl(`${rootUrl}/v1/messages`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-api-key': apiKey,
              'anthropic-version': '2023-06-01'
            },
            body: JSON.stringify({
              model: anthropicModel,
              max_tokens: 16,
              stream: true,
              messages: [{ role: 'user', content: 'Reply with PONG and nothing else.' }]
            })
          });
          if (!res.ok) return { ok: false, statusCode: res.status, summary: `HTTP ${res.status}` };
          const { text, ttftMs } = await readSseStream(res, started);
          const { events } = parseSseDataLines(text);
          const sawStart = events.some((e) => e.type === 'message_start');
          const deltaText = events
            .filter((e) => e.type === 'content_block_delta' && e.delta?.text)
            .map((e) => e.delta.text)
            .join('')
            .trim();
          const ok = sawStart && deltaText.length > 0;
          return {
            ok,
            statusCode: res.status,
            ttftMs,
            summary: ok ? `streamed "${deltaText.slice(0, 32)}" (TTFT=${ttftMs}ms)` : 'missing Anthropic message_start or content_block_delta'
          };
        },
        budgetOpts
      )
    );
  }

  if (lanes.includes('images')) {
    results.push(
      await runProbe(
        'OpenAI /v1/images/generations schema check',
        'images',
        async () => {
          const res = await fetchImpl(`${rootUrl}/v1/images/generations`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({
              model: imageModel,
              prompt: 'Minimalist geometric badge icon on dark slate',
              size: '1024x1024',
              n: 1
            })
          });
          if (!res.ok) return { ok: false, statusCode: res.status, summary: `HTTP ${res.status}` };
          const json = await res.json();
          const first = Array.isArray(json.data) ? json.data[0] : null;
          const ok = Boolean(first && (first.url || first.b64_json));
          return {
            ok,
            statusCode: res.status,
            summary: ok ? `returned ${first.url ? 'url' : 'b64_json'} image payload` : 'missing data[0].url or b64_json'
          };
        },
        budgetOpts
      )
    );
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  const ttfts = results.map((r) => r.ttftMs).filter((v) => typeof v === 'number');
  const avgTtftMs = ttfts.length > 0 ? Math.round(ttfts.reduce((a, b) => a + b, 0) / ttfts.length) : null;

  const report = {
    endpoint: rootUrl,
    checkedAt: new Date().toISOString(),
    model,
    anthropicModel,
    passed,
    failed,
    total: results.length,
    allPassed: failed === 0,
    avgTtftMs,
    results
  };

  if (options.fallbackUrl && failed > 0) {
    report.failover = await runConformanceSuite({
      ...options,
      baseUrl: options.fallbackUrl,
      apiKey: options.fallbackApiKey || apiKey,
      fallbackUrl: null
    });
  }

  return report;
}
