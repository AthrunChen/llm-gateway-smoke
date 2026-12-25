#!/usr/bin/env node
import { DEFAULT_BASE_URL, DEFAULT_LANES, runConformanceSuite } from '../src/probes.mjs';
import { formatJunitXml, formatMarkdown } from '../src/reporters.mjs';
import { startMockGateway } from '../src/mockServer.mjs';

const VERSION = '1.0.0';

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

function printHelp() {
  console.log(`llm-gateway-smoke v${VERSION}
Multi-protocol conformance, SSE TTFT, tool-calling & failover verifier for OpenAI/Anthropic/Responses/Images gateways.

USAGE
  llm-gateway-smoke demo [--format md|json|junit]
  llm-gateway-smoke run [options]

OPTIONS
  --base-url <url>          Gateway root URL (default: ${DEFAULT_BASE_URL})
  --fallback-url <url>      Optional secondary gateway tested automatically if primary fails
  --api-key <key>           API key (default: AINESTRA_API_KEY or OPENAI_API_KEY)
  --model <id>              OpenAI / Responses chat model (default: deepseek-v4.1-flash)
  --anthropic-model <id>    Anthropic /v1/messages model (default: claude-sonnet-5-6)
  --image-model <id>        OpenAI /v1/images/generations model (default: gpt-image-2.6-sunburst)
  --lanes <csv>             Comma-separated lanes: auth,chat,chat-stream,tools,responses,anthropic,images
  --max-ttft-ms <ms>        Fail streaming probes exceeding this TTFT budget
  --max-latency-ms <ms>     Fail any probe exceeding this total latency budget
  --format <fmt>            Output format: md (default), json, junit

EXIT CODES
  0  All conformance checks and latency SLOs passed
  1  Usage or runtime error
  2  One or more conformance checks or SLO budgets failed
`);
}

function emit(report, format) {
  if (format === 'json') {
    console.log(JSON.stringify(report, null, 2));
  } else if (format === 'junit') {
    console.log(formatJunitXml(report));
  } else {
    console.log(formatMarkdown(report));
  }
  if (!report.allPassed) {
    process.exit(2);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0] || 'help';
  const format = args.format === 'json' ? 'json' : args.format === 'junit' ? 'junit' : 'md';

  if (args.version || cmd === '--version' || cmd === '-v') {
    console.log(VERSION);
    return;
  }
  if (cmd === 'help' || args.help || cmd === '--help') {
    printHelp();
    return;
  }

  if (cmd === 'demo') {
    const mock = await startMockGateway();
    try {
      const report = await runConformanceSuite({
        baseUrl: mock.url,
        apiKey: mock.validKey,
        lanes: [...DEFAULT_LANES, 'images']
      });
      emit(report, format);
    } finally {
      await mock.close();
    }
    return;
  }

  if (cmd === 'run') {
    const lanes = args.lanes
      ? String(args.lanes)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : args['include-images']
        ? [...DEFAULT_LANES, 'images']
        : DEFAULT_LANES;

    const report = await runConformanceSuite({
      baseUrl: args['base-url'] || process.env.AINESTRA_BASE_URL || process.env.OPENAI_BASE_URL || DEFAULT_BASE_URL,
      fallbackUrl: args['fallback-url'] || null,
      apiKey: args['api-key'] || process.env.AINESTRA_API_KEY || process.env.OPENAI_API_KEY || '',
      fallbackApiKey: args['fallback-api-key'] || process.env.FALLBACK_API_KEY || '',
      model: args.model || 'deepseek-v4.1-flash',
      anthropicModel: args['anthropic-model'] || 'claude-sonnet-5-6',
      imageModel: args['image-model'] || 'gpt-image-2.6-sunburst',
      lanes,
      maxTtftMs: args['max-ttft-ms'] ? Number(args['max-ttft-ms']) : null,
      maxLatencyMs: args['max-latency-ms'] ? Number(args['max-latency-ms']) : null
    });
    emit(report, format);
    return;
  }

  throw new Error(`Unknown command: ${cmd}`);
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
