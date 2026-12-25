import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import { Counter, Rate, Trend } from 'k6/metrics';
import { config, options as testOptions } from './config.js';

export const options = testOptions;
const latency = new Trend('client_duration', true);
const failures = new Rate('request_failure');
const serverErrors = new Counter('server_errors');
const skipped = new Counter('skipped_actions');

function send(endpoint, method, path, body, token, validate) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const started = Date.now();
  const response = http.request(method, `${config.baseUrl}${path}`, body, {
    headers, timeout: '15s', redirects: 0, tags: { endpoint, name: endpoint },
  });
  const elapsed = Date.now() - started;
  let value;
  let valid = false;
  if (response.status === 200) {
    try { value = response.json(); valid = validate(value); } catch (_) { /* invalid JSON */ }
  }
  const tags = { endpoint, status: String(response.status) };
  latency.add(elapsed, tags);
  failures.add(!valid, tags);
  if (response.status >= 500) serverErrors.add(1, tags);
  check(response, { [`${endpoint}: status and response valid`]: () => valid }, { endpoint });
  if (!valid) console.warn(`Request failed: endpoint=${endpoint} status=${response.status} error_code=${response.error_code || 0}`);
  if (response.status === 0 || response.status === 429 || response.status >= 500) {
    exec.test.abort(`Stopping on network failure, rate limiting, or server error at ${endpoint}`);
  }
  return { response, value, valid };
}

export function setup() {
  if (__ENV.ACCESS_TOKEN) return { token: __ENV.ACCESS_TOKEN };
  const result = send('login', 'POST', '/api/v1/auth/login', JSON.stringify({
    email: __ENV.TEST_USERNAME, password: __ENV.TEST_PASSWORD,
  }), null, (v) => !!v && typeof v.accessToken === 'string' && typeof v.refreshToken === 'string');
  if (!result.valid) throw new Error('Login failed; benchmark stopped before user journeys');
  return { token: result.value.accessToken };
}

const isArray = (v) => Array.isArray(v);
const think = () => sleep(1 + Math.random() * 2);
const uuid = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export default function (data) {
  const list = send('station_list', 'GET', '/api/v1/stations', null, data.token, isArray);
  if (list.response.status === 401 || list.response.status === 403) exec.test.abort('Authorization failed; token may be expired or account inactive');
  think();
  const station = list.valid && list.value.find((item) => item && uuid(item.stationId));
  if (station) {
    send('station_detail', 'GET', `/api/v1/stations/${station.stationId}`, null, data.token,
      (v) => !!v && v.stationId === station.stationId);
    think();
    if (Number.isFinite(station.latitude) && Number.isFinite(station.longitude)) {
      const query = `latitude=${station.latitude}&longitude=${station.longitude}&radius=5000&duration=SIX_HOURS&availableOnly=false`;
      send('station_nearby', 'GET', `/api/v1/stations/near-me?${query}`, null, data.token, isArray);
      think();
    } else skipped.add(1, { endpoint: 'station_nearby' });
  } else {
    skipped.add(1, { endpoint: 'station_detail' });
    skipped.add(1, { endpoint: 'station_nearby' });
  }
  send('reservation_history', 'GET', '/api/v1/reservations/getAll', null, data.token, isArray);
  think();
}