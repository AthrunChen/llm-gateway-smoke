function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function formatMarkdown(report) {
  const lines = [
    '# LLM Gateway Smoke Report',
    '',
    `- **Endpoint**: \`${report.endpoint}\``,
    `- **Result**: **${report.allPassed ? 'PASS' : 'FAIL'}** (${report.passed}/${report.total} checks passed)`,
    `- **Average streaming TTFT**: ${report.avgTtftMs === null ? 'n/a' : `${report.avgTtftMs} ms`}`,
    '',
    '| Lane | Check | Status | HTTP | TTFT | Latency | Detail |',
    '| --- | --- | :---: | ---: | ---: | ---: | --- |'
  ];

  for (const r of report.results) {
    lines.push(
      `| \`${r.lane}\` | ${r.name} | ${r.ok ? 'PASS' : 'FAIL'} | ${r.statusCode} | ${r.ttftMs === null ? '-' : `${r.ttftMs}ms`} | ${r.latencyMs}ms | ${r.summary} |`
    );
  }

  if (report.failover) {
    lines.push(
      '',
      '## Failover Endpoint Verification',
      '',
      `- **Fallback endpoint**: \`${report.failover.endpoint}\``,
      `- **Failover result**: **${report.failover.allPassed ? 'PASS' : 'FAIL'}** (${report.failover.passed}/${report.failover.total})`
    );
  }

  return lines.join('\n');
}

export function formatJunitXml(report) {
  const cases = report.results.map((r) => {
    const timeSec = (r.latencyMs / 1000).toFixed(3);
    const attrs = `classname="llm-gateway-smoke.${escapeXml(r.lane)}" name="${escapeXml(r.name)}" time="${timeSec}"`;
    if (r.ok) {
      return `    <testcase ${attrs} />`;
    }
    return `    <testcase ${attrs}>\n      <failure message="${escapeXml(r.summary)}" />\n    </testcase>`;
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites tests="${report.total}" failures="${report.failed}">`,
    `  <testsuite name="${escapeXml(report.endpoint)}" tests="${report.total}" failures="${report.failed}">`,
    ...cases,
    '  </testsuite>',
    '</testsuites>'
  ].join('\n');
}
