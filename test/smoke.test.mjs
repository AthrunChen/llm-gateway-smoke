import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LANES, runConformanceSuite } from '../src/probes.mjs';
import { formatJunitXml, formatMarkdown } from '../src/reporters.mjs';
import { startMockGateway } from '../src/mockServer.mjs';

test('all 7 conformance lanes pass against local multi-protocol mock gateway without leaking secrets', async () => {
  const sentinelKey = 'test-token-never-leak-sentinel-999';
  const mock = await startMockGateway({ validKey: sentinelKey });
  try {
    const report = await runConformanceSuite({
      baseUrl: mock.url,
      apiKey: sentinelKey,
      lanes: [...DEFAULT_LANES, 'images']
    });
    assert.equal(report.allPassed, true);
    assert.equal(report.passed, 8);
    assert.equal(report.failed, 0);
    assert.equal(typeof report.avgTtftMs, 'number');

    const md = formatMarkdown(report);
    const junit = formatJunitXml(report);
    const json = JSON.stringify(report);

    assert.ok(md.includes('# LLM Gateway Smoke Report'));
    assert.ok(md.includes('**PASS** (8/8 checks passed)'));
    assert.ok(junit.includes('<testsuites tests="8" failures="0">'));
    assert.ok(!md.includes(sentinelKey));
    assert.ok(!junit.includes(sentinelKey));
    assert.ok(!json.includes(sentinelKey));
  } finally {
    await mock.close();
  }
});

test('maxTtftMs SLO budget flags slow streaming responses', async () => {
  const mock = await startMockGateway({ validKey: 'slow-key', delayMs: 60 });
  try {
    const report = await runConformanceSuite({
      baseUrl: mock.url,
      apiKey: 'slow-key',
      lanes: ['chat-stream'],
      maxTtftMs: 15
    });
    assert.equal(report.allPassed, false);
    assert.equal(report.failed, 1);
    assert.ok(report.results[0].summary.includes('exceeded budget'));
  } finally {
    await mock.close();
  }
});

test('automatic failover verification runs secondary gateway when primary fails', async () => {
  const primary = await startMockGateway({ validKey: 'key-1', failStatus: 503 });
  const secondary = await startMockGateway({ validKey: 'key-1' });
  try {
    const report = await runConformanceSuite({
      baseUrl: primary.url,
      fallbackUrl: secondary.url,
      apiKey: 'key-1',
      lanes: ['chat', 'chat-stream']
    });
    assert.equal(report.allPassed, false);
    assert.ok(report.failover);
    assert.equal(report.failover.allPassed, true);
    assert.equal(report.failover.passed, 2);

    const md = formatMarkdown(report);
    assert.ok(md.includes('Failover Endpoint Verification'));
    assert.ok(md.includes('**PASS** (2/2)'));
  } finally {
    await primary.close();
    await secondary.close();
  }
});
