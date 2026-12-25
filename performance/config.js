const scenario = (__ENV.SCENARIO || 'baseline').toLowerCase();
const levels = { baseline: 1, normal: 5, moderate: 10, higher: 20, recovery: 1 };

if (!(scenario in levels)) throw new Error('SCENARIO must be baseline, normal, moderate, higher, or recovery');
const maxVus = Number(__ENV.MAX_VUS || 2);
if (!Number.isInteger(maxVus) || maxVus < levels[scenario]) {
  throw new Error(`MAX_VUS must explicitly permit ${levels[scenario]} VUs for ${scenario}`);
}
if (__ENV.CONFIRM_TEST_TARGET !== 'yes') {
  throw new Error('Set CONFIRM_TEST_TARGET=yes only after verifying the target and test-data safety');
}
const baseUrl = (__ENV.BASE_URL || '').replace(/\/$/, '');
if (!/^https?:\/\/[^\s/@?#]+$/i.test(baseUrl)) {
  throw new Error('BASE_URL must be an HTTP(S) origin without credentials, path, query, or fragment');
}
const hasToken = !!__ENV.ACCESS_TOKEN;
if (!hasToken && (!__ENV.TEST_USERNAME || !__ENV.TEST_PASSWORD || __ENV.CONFIRM_LOGIN_WRITES !== 'yes')) {
  throw new Error('Provide ACCESS_TOKEN or test credentials and CONFIRM_LOGIN_WRITES=yes (login persists a refresh token)');
}
const p95 = Number(__ENV.P95_MS || 1000);
const p99 = Number(__ENV.P99_MS || 2000);
const errorRate = Number(__ENV.ERROR_RATE || 0.01);
if (!(p95 > 0) || !(p99 > 0) || !(errorRate > 0 && errorRate <= 1)) {
  throw new Error('Invalid diagnostic thresholds');
}
const duration = __ENV.TEST_DURATION || (scenario === 'baseline' || scenario === 'recovery' ? '1m' : '2m');
const vus = levels[scenario];

export const config = { scenario, baseUrl, p95, p99, errorRate };
export const options = {
  scenarios: {
    [scenario]: scenario === 'baseline' || scenario === 'recovery'
      ? { executor: 'constant-vus', vus, duration, gracefulStop: '10s' }
      : { executor: 'ramping-vus', startVUs: 0, stages: [
          { duration: '20s', target: vus },
          { duration, target: vus },
          { duration: '20s', target: 0 },
        ], gracefulRampDown: '10s', gracefulStop: '10s' },
  },
  thresholds: {
    client_duration: [`p(95)<${p95}`, `p(99)<${p99}`],
    request_failure: [{ threshold: `rate<${errorRate}`, abortOnFail: true, delayAbortEval: '10s' }],
    server_errors: [{ threshold: 'count<1', abortOnFail: true }],
  },
  systemTags: ['status', 'method', 'name', 'scenario', 'expected_response', 'error_code'],
  summaryTrendStats: ['count', 'min', 'avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  noConnectionReuse: false,
};