import http from 'node:http';

/**
 * Start a local multi-protocol mock AI gateway implementing OpenAI Chat,
 * OpenAI Responses, Anthropic Messages, Models auth guard, and Images.
 */
export async function startMockGateway(options = {}) {
  const validKey = options.validKey || 'demo-mock-key';
  const delayMs = Number(options.delayMs || 0);
  const failStatus = options.failStatus ? Number(options.failStatus) : null;

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }

      if (failStatus) {
        res.writeHead(failStatus, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: `Simulated upstream failure HTTP ${failStatus}` } }));
        return;
      }

      const authHeader = String(req.headers.authorization || '');
      const xApiKey = String(req.headers['x-api-key'] || '');
      const authed = authHeader === `Bearer ${validKey}` || xApiKey === validKey;

      if (!authed) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Invalid or missing API key', type: 'authentication_error' } }));
        return;
      }

      const body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};

      if (req.url === '/v1/models' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            object: 'list',
            data: [
              { id: 'deepseek-v4.1-flash', object: 'model' },
              { id: 'claude-sonnet-5-6', object: 'model' },
              { id: 'claude-opus-5-6', object: 'model' },
              { id: 'gpt-6.3-astra', object: 'model' },
              { id: 'gemini-4-carbon', object: 'model' }
            ]
          })
        );
        return;
      }

      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        if (body.stream) {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write('data: {"id":"cmpl-1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant","content":"PO"}}]}\n\n');
          res.write('data: {"id":"cmpl-1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"NG"},"finish_reason":"stop"}]}\n\n');
          res.end('data: [DONE]\n\n');
          return;
        }
        if (Array.isArray(body.tools) && body.tools.length > 0) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'cmpl-tool-1',
              object: 'chat.completion',
              model: body.model,
              choices: [
                {
                  index: 0,
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: 'call_1',
                        type: 'function',
                        function: { name: 'get_server_status', arguments: '{"region":"us-east"}' }
                      }
                    ]
                  },
                  finish_reason: 'tool_calls'
                }
              ]
            })
          );
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'cmpl-unary-1',
            object: 'chat.completion',
            model: body.model,
            choices: [{ index: 0, message: { role: 'assistant', content: 'PONG' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 12, completion_tokens: 1, total_tokens: 13 }
          })
        );
        return;
      }

      if (req.url === '/v1/responses' && req.method === 'POST') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1","status":"in_progress"}}\n\n');
        res.write('event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"PONG"}\n\n');
        res.end('event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_1","status":"completed"}}\n\n');
        return;
      }

      if (req.url === '/v1/messages' && req.method === 'POST') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","model":"${body.model || 'claude-sonnet-5-6'}","usage":{"input_tokens":10}}}\n\n`);
        res.write('event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"PONG"}}\n\n');
        res.end('event: message_stop\ndata: {"type":"message_stop"}\n\n');
        return;
      }

      if (req.url === '/v1/images/generations' && req.method === 'POST') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ created: 1700000000, data: [{ b64_json: 'iVBORw0KGgo=' }] }));
        return;
      }

      res.writeHead(404);
      res.end();
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}`,
    validKey,
    close: () => new Promise((resolve) => server.close(() => resolve()))
  };
}
