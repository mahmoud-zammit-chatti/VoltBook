# VoltBook performance report

## Executive summary

**An authorized 1-VU baseline completed against the deployed API on 2026-12-25.** Across 24 baseline requests and one setup login, client p95 was **1,286.8 ms**, above the provisional 1,000 ms diagnostic target; all 25 requests returned HTTP 200 and passed the script's checks. The sample is too small to establish reliable tail latency or identify a root cause. No higher-load or recovery scenario was authorized or run.

## Environment and verification

| Item | Evidence / result |
| --- | --- |
| Documented deployment | `https://reservationsystem-rky4.onrender.com`, linked from `README.md` and confirmed by the owner; README describes a Render free instance with potential 1–2 minute cold start. Its current deployment configuration was not independently verified. |
| Reachability observation | 2026-12-25, approximately 13:00 local time (UTC+01:00): one `GET /swagger-ui/index.html` timed out after 120.002 seconds. A later request returned HTTP 200 in 0.697 seconds before the baseline. Neither is included in API measurements. |
| Tool | Grafana k6 2.4.0 official Linux binary; installed in session scratch space. |
| Backend | Source declares Spring Boot 3.5.11, Java 21 Maven target, Hibernate/JPA; Dockerfile uses Java 25 and `-Xmx512m`. Actual deployed JVM, instance size, replicas and limits are unknown. |
| Database | PostgreSQL via JPA; Compose specifies PostgreSQL 16, whereas README mentions 18+. Deployed database version, location, size and indexes are unverified. The owner confirmed that the deployed database contains real user data. |
| Integrations | Source configures Brevo email, Vonage WhatsApp and Azure Blob/Document Intelligence; deployment availability and timings unknown. No provider actions were invoked; the one login created a refresh-token record. |
| Observability | No application Actuator dependency or metrics configuration was found in the inspected project files. Base configuration enables SQL logging; production overrides and access to logs, traces and database telemetry are unknown. |
| Configuration and secrets | Database, JWT, refresh-token, provider and scheduler settings are supplied via environment variables (`src/main/resources/application.properties`). Their deployed values are unknown and intentionally omitted. A local ignored profile contained credential-like material; assess its exposure and rotate/revoke if necessary without publishing values. |

## Methodology and intended scenarios

The delivered k6 workload uses the actual login contract once in `setup` (unless supplied an existing bearer token) and then performs authenticated `GET` station list, station detail, nearby search, and the account's reservation history with 1–3 seconds of think time between actions. It uses the first returned station and skips station-dependent actions if no usable station exists. Login persists a refresh token; reservation creation, OTPs, uploads, payments and admin writes are excluded. Request headers, payloads, response checks, skipped operations and limitations are specified in `performance/README.md`.

The baseline ran at 1 VU for a configured 1 minute, plus setup and graceful completion of the last iteration; k6 reported 66.8 seconds total and 12 completed iterations. The owner authorized this baseline and the single login write, and provided a test account; no reservation creation or other external action was attempted. Twelve station-detail and twelve nearby-search actions were skipped because the station list yielded no usable station ID. The owner confirmed real data exists in the database, so no other account's private data was requested.

Normal at 5 VUs, moderate at 10 VUs, higher at 20 VUs, and an independently scheduled 1-VU recovery probe remain **unexecuted and unauthorized**. These exploratory levels are not capacity estimates or permission to apply them. Review capacity and authorize each step separately. Immediate stop conditions include `5xx`, `429` and network failure; operators should stop sooner for any real-user impact.

The primary measurement is wall-clock time around each client HTTP call, including connection setup/waiting, without think time or JSON validation. P95 means 95% of measured requests completed within the reported duration; it is not the average. No server, SQL, provider or infrastructure telemetry was available to attribute latency. The script emits endpoint-tagged samples and validates status and basic response shape. Percentiles include failed requests and must be interpreted with sample count.

## Results

| Endpoint | Requests | p50 | p90 | p95 | p99 | Avg | Min | Max | Error rate |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- | --- |
| Login (setup) | 1 | 1409 ms | 1409 ms | 1409 ms | 1409 ms | 1409 ms | 1409 ms | 1409 ms | 0% |
| Station discovery | 12 | 553 ms | 789.30 ms | 1159.35 ms | 1512.67 ms | 678.42 ms | 528 ms | 1601 ms | 0% |
| Station detail | 0 | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A |
| Nearby search | 0 | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A |
| Reservation history | 12 | 550 ms | 567.80 ms | 575.30 ms | 581.46 ms | 553.33 ms | 536 ms | 583 ms | 0% |
| Reservation creation | Not attempted | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A |

| Scenario | API requests | Throughput | Failed API requests / rate | HTTP status distribution |
| --- | ---: | --- | --- | --- |
| Baseline (excluding setup) | 24 | 0.38 requests/s over the 63.87-second observed request window | 0 / 0% | 200: 24 |
| Setup login | 1 | Not meaningful for one request | 0 / 0% | 200: 1 |
| Normal, moderate, higher, recovery | 0 each | N/A | N/A | Not run |

| Provisional threshold | Actual | Result |
| --- | --- | --- |
| Overall p95 < 1000 ms | 1286.8 ms | Failed |
| Overall p99 < 2000 ms | 1554.92 ms | Passed |
| Response/validation failure rate < 1% | 0 / 25 (0%) | Passed |
| Investigate every HTTP 5xx | 0 observed | None to investigate |

Overall metrics include the setup login and 24 baseline requests: p50 550 ms, p90 763.2 ms, average 647.6 ms, minimum 528 ms, maximum 1601 ms. The two public reachability probes are excluded. The process exited with status 99 because its p95 threshold failed; the measurements were retained. Single-sample login percentiles equal its one latency and are not meaningful estimates. All percentiles use linear interpolation and include failed requests, although this run had none.

## Analysis and prioritized next steps

Station discovery had the higher p95 of the two repeatedly sampled endpoints (1159.35 ms versus 575.30 ms for reservation history). The maximum discovery request took 1601 ms; a single setup login took 1409 ms. These small samples do not establish reliable rankings, and no throughput scaling, resource saturation, database bottleneck, or recovery can be determined. The following are **source-based hypotheses**, not observed runtime bottlenecks or proven fixes:

1. **Investigate baseline latency before increasing traffic.** Evidence: client p95 was 1286.8 ms across 25 samples and discovery p95 was 1159.35 ms across 12 samples, with no request failures. Network and backend contributions are unknown. With operator approval, collect correlated server, database, network and Render metrics and repeat a low-load baseline with adequate samples; compare endpoint p95 and error rates. The previous timeout cannot be attributed to a cold start without further evidence.
2. **Investigate nearby-search query amplification.** Evidence: `Services/Station/StationService.java:119-158` loads ports per returned station and can perform another availability query per station; `Services/Port/PortService.java:198-208` queries reservations per port in another flow. Actual query counts, time and production impact are unknown. Capture SQL counts and timings at representative data volumes; if confirmed, batch-fetch and compare before/after endpoint p95 and database load.
3. **Investigate database scanning and unbounded lists.** Evidence: `Repositories/StationRepo.java:23-40` calculates and sorts distance; the initial migration has few secondary indexes, and station/reservation list services return unpaginated collections. The deployed schema may differ. Inspect production-safe query statistics and `EXPLAIN` plans with representative data before choosing indexes, bounding-box filters, or pagination; remeasure SQL time and endpoint percentiles after changes.
4. **Investigate external work inside write transactions only in an isolated environment.** Evidence: reservation creation and registration call email services within their service transaction, and car registration uploads a blob (`Services/Reservation/ReservationService.java`, `Services/auth/AuthService.java`, `Services/Car/CarService.java`). Impact and provider latency are unmeasured. Use traces, connection-pool metrics and controlled provider timing; consider bounded timeouts and post-commit delivery only if evidence confirms occupancy, then repeat isolated tests and check correctness.

No application or deployment configuration was changed. A source-level potential collision exists for two `GET /api/v1/stations/{id}/ports` mappings; its actual runtime impact was not verified, so it is excluded from the workload.

## Limitations and requirements to complete

- The owner authorized only the 1-VU baseline and one login write; the database contains real user data. Service capacity, monitoring and the test account's data isolation were not independently verified. Obtain separate authorization before any further load, and never include credentials in a report.
- The 120-second timeout could reflect cold start, hosting, network or other causes; one attempt cannot distinguish them. Its elapsed time is not a successful response latency or p95.
- Only one short baseline was measured; server metrics, query plans, provider timings, deployment resource limits and scaling configuration were unavailable. Results cannot establish a capacity limit or prove a backend bottleneck.
- The same account and first station are reused; a representative dataset, multiple users, regional clients, warm/cold state, longer durations and adequate samples would be needed for production-like conclusions. The initial benchmark does not test concurrent reservation creation or email side effects.
- Login has only one sample per run, so a separate expressly authorized low-rate login study with disposable account/token cleanup would be needed for meaningful login percentiles. Recovery requires server-side observation after zero load, not just another client probe.