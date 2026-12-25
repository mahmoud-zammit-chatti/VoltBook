// Stream the k6 JSON output without retaining URLs, response bodies, or credentials.
const fs = require('fs');
const readline = require('readline');

if (process.argv.length !== 3) {
  console.error('Usage: node performance/summarize.js <k6-output.json>');
  process.exit(2);
}
const groups = new Map();
const input = readline.createInterface({ input: fs.createReadStream(process.argv[2]), crlfDelay: Infinity });
input.on('line', (line) => {
  const item = JSON.parse(line);
  if (item.type !== 'Point' || (item.metric !== 'client_duration' && item.metric !== 'request_failure')) return;
  const { tags = {}, value, time } = item.data;
  const key = `${tags.scenario || 'setup'}|${tags.endpoint || 'unknown'}`;
  if (!groups.has(key)) groups.set(key, { values: [], failures: 0, statuses: {}, start: Infinity, end: -Infinity });
  const group = groups.get(key);
  if (item.metric === 'request_failure') { group.failures += value; return; }
  group.values.push(value);
  const end = Date.parse(time);
  group.start = Math.min(group.start, end - value);
  group.end = Math.max(group.end, end);
  group.statuses[tags.status || 'unknown'] = (group.statuses[tags.status || 'unknown'] || 0) + 1;
});
input.on('close', () => {
  const scenarioTotals = new Map();
  console.log('| Scenario | Endpoint | Requests | p50 ms | p90 ms | p95 ms | p99 ms | Avg ms | Min ms | Max ms | Failures | Status counts |');
  console.log('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const [key, g] of groups) {
    if (!g.values.length) continue;
    const [scenario, endpoint] = key.split('|');
    const s = scenarioTotals.get(scenario) || { count: 0, failures: 0, statuses: {}, start: Infinity, end: -Infinity };
    s.count += g.values.length; s.failures += g.failures;
    s.start = Math.min(s.start, g.start); s.end = Math.max(s.end, g.end);
    for (const [code, count] of Object.entries(g.statuses)) s.statuses[code] = (s.statuses[code] || 0) + count;
    scenarioTotals.set(scenario, s);
    g.values.sort((a, b) => a - b);
    const p = (fraction) => { const i = (g.values.length - 1) * fraction; const lo = Math.floor(i); return g.values[lo] + (g.values[Math.ceil(i)] - g.values[lo]) * (i - lo); };
    const f = (v) => v.toFixed(2);
    const avg = g.values.reduce((a, b) => a + b, 0) / g.values.length;
    console.log(`| ${scenario} | ${endpoint} | ${g.values.length} | ${f(p(0.5))} | ${f(p(0.9))} | ${f(p(0.95))} | ${f(p(0.99))} | ${f(avg)} | ${f(g.values[0])} | ${f(g.values[g.values.length - 1])} | ${g.failures} (${f(100 * g.failures / g.values.length)}%) | ${JSON.stringify(g.statuses)} |`);
  }
  for (const [scenario, s] of scenarioTotals) {
    const seconds = (s.end - s.start) / 1000;
    console.log(`\n${scenario}: ${s.count} requests, ${s.failures} failures (${(100 * s.failures / s.count).toFixed(2)}%), ${seconds > 0 ? (s.count / seconds).toFixed(2) : 'N/A'} requests/s over observed request window (${seconds.toFixed(2)} s); statuses ${JSON.stringify(s.statuses)}`);
  }
});