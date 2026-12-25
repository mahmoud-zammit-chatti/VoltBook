# VoltBook diagnostic benchmark

This benchmark is for an explicitly authorized, verified environment and a dedicated active test account. The deployed run and its limitations are documented in [the performance report](results/voltbook-performance-report.md). The benchmark does **not** create reservations, upload files, send email, or call payment endpoints. Login is the exception to read-only behavior: it creates a refresh-token record. Use an existing short-lived access token if even that write is not permitted.

## Safety prerequisites

1. Verify the origin is the intended VoltBook environment, permission to load test it, service capacity, impact on real users, and whether the database contains real user data. Obtain an isolated, active test account and verify that reading its reservation history is permitted. Never use another person's data.
2. Verify a maintenance window, agree a stop contact and monitoring plan, and start with baseline only. Stop for user impact, unexpected errors, throttling or network failures. Do not proceed to 5/10/20 VUs without explicitly authorizing each level after reviewing the previous run. A historically documented free Render instance is not evidence that these levels are safe.
3. Use a sufficiently long-lived access token, or credentials for the isolated account plus explicit permission for login's refresh-token write. Tokens are shared across VUs, are not refreshed or logged out by this script, and can expire; an authentication failure aborts the journey. Login is measured once per run in k6's `setup` context, not once per VU. Coordinate token expiry and cleanup with the operator; logout also writes and is intentionally not called.
4. Install [official Grafana k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) and Node.js. Do not use HTTP debug output or capture response bodies; handle raw output and console logs as potentially sensitive. Files under `results/` with common raw-output extensions are gitignored, not encrypted. Never commit credentials, tokens, raw responses, or personal data.

## Run

Set environment variables securely in your execution environment, not in a committed file or command history. `BASE_URL` must be the origin only, e.g. `https://your-authorized-host.example`. Set either `ACCESS_TOKEN` **or** `TEST_USERNAME` (the email used by login) and `TEST_PASSWORD`; the credential path also requires `CONFIRM_LOGIN_WRITES=yes`. Set `CONFIRM_TEST_TARGET=yes` only after satisfying the safety prerequisites.

```sh
SCENARIO=baseline MAX_VUS=2 k6 run --out json=performance/results/baseline.json performance/voltbook-load-test.js
node performance/summarize.js performance/results/baseline.json
```

`k6 run` inherits system environment variables by default. Threshold violations and aborts yield a nonzero exit; the output file is still needed for analysis, so do not discard it. Review the terminal's overall diagnostic thresholds and the generated per-endpoint table, failures and status counts. Inspect any `5xx` with the operator. Restrict access to all output. A timeout/network failure has status `0`, not an HTTP response.

Select **one** scenario per invocation. All have 1–3 seconds of randomized think time between actions; requests are sequential per VU. `TEST_DURATION` overrides the steady-state duration (k6 syntax, e.g. `30s`) but not ramp durations. `MAX_VUS` defaults to 2 and must explicitly permit the selected level.

| `SCENARIO` | Profile | Default total configured time |
| --- | --- | --- |
| `baseline` | 1 VU | 1 minute |
| `normal` | 20 s ramp to 5, 2 min hold, 20 s ramp to 0 | 2 min 40 s |
| `moderate` | 20 s ramp to 10, 2 min hold, 20 s ramp to 0 | 2 min 40 s |
| `higher` | 20 s ramp to 20, 2 min hold, 20 s ramp to 0 | 2 min 40 s |
| `recovery` | 1 VU baseline probe | 1 minute |

For recovery, first let the preceding run finish, independently observe a zero-VU quiet period and operational metrics, then run `recovery` and compare against `baseline`. The script cannot itself verify recovery of CPU, database connections, or other server resources. An iteration already underway may continue for up to the 10-second graceful stop/ramp-down, so record actual timings; requests have a 15-second timeout.

The diagnostic limits default to `P95_MS=1000`, `P99_MS=2000` and `ERROR_RATE=0.01`. These are **not** agreed service objectives. The overall custom end-to-end `client_duration` includes the setup login when credentials are used; its thresholds are not per-endpoint thresholds. A failure is an unexpected status or invalid response, including status 0. The test stops on status 0, `429` or any `5xx`, or on a sustained failure-rate threshold violation. Other `401`/`403` responses on the station-list request abort immediately. Stop manually if infrastructure or user impact warrants it even if thresholds pass.

`client_duration` measures wall-clock milliseconds around `http.request`, including connection setup and client waiting, but excluding JSON validation and think time; clock resolution is milliseconds. k6's built-in `http_req_duration` excludes initial connection and TLS setup. Neither isolates server processing, SQL, or external services. P95 means 95% of observed requests completed within that duration, not that the average did. Endpoint percentiles use linear interpolation and include failed requests; small sample sizes cannot establish reliable tail latency.

The summarizer groups individual `client_duration` and failure samples by scenario and logical endpoint, counting every observed status, including 0. Its throughput is requests divided by the window from the start of the first observed request to the end of the last, not the configured scenario duration or k6's whole-run throughput. It can overstate steady-state throughput for sparse or short samples, especially setup's single login; use the k6 total and the actual time window alongside it. Each run should use its own output file. Static request names and restricted system tags avoid exporting URLs, coordinates, UUIDs, headers and bodies, but still review output before sharing. k6's own network-error warnings can contain request URLs, so protect and redact console logs separately.

## Workload and contracts

Every request sends `Accept: application/json`; authenticated GETs additionally send `Authorization: Bearer <access token>`. Requests use one account shared by all VUs and the first station in the returned list, so this is not representative of a varied population. Endpoint tests are skipped if no suitable station/coordinates exist; inspect the `skipped_actions` metric. Only response shape and expected status are checked; they do not prove business correctness.

| Logical endpoint | Method and route | Input | Success | Writes / expected cost |
| --- | --- | --- | --- | --- |
| `login` | `POST /api/v1/auth/login` | JSON `email`, `password`; `Content-Type: application/json`; no bearer | 200, `accessToken` and `refreshToken` strings | **Writes** refresh token; password hashing and database access. Once in setup if no token supplied. |
| `station_list` | `GET /api/v1/stations` | Bearer; no body | 200 JSON array | Read; unpaginated station query and mapping. |
| `station_detail` | `GET /api/v1/stations/{id}` | Bearer; ID from list | 200 object with matching `stationId` | Read; database lookup. |
| `station_nearby` | `GET /api/v1/stations/near-me` | Bearer; query uses listed station coordinates, `radius=5000`, `duration=SIX_HOURS`, `availableOnly=false` | 200 JSON array | Read; distance calculation plus per-station port queries. |
| `reservation_history` | `GET /api/v1/reservations/getAll` | Bearer; no body | 200 JSON array belonging to the account | Read; unpaginated user reservation query. |

Not exercised: `POST /api/v1/reservations/` uses form fields `portId`, `carId`, `duration`, `contactNumber`, `startDate`, `startTimeHour`, creates a pending reservation and sends email; a successful response is HTTP 200 reservation JSON. Isolated disposable ports, verified cars, nonconflicting slots, rollback/cleanup, and external-message suppression would need to be established first. Also excluded are confirmation, cancellation, OTP resend, registration, car uploads, and admin mutations. Reservation detail requires an owned ID and is not included; near-me availability filtering is excluded to avoid generating artificial time slots. No payloads or identifiers are invented for these operations.