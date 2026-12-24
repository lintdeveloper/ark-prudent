# 10. Integration architecture

**Status:** Proposed. See ADR-011 (integration model) and ADR-012 (API and SDK).

## 10.1 Integration surfaces

| Direction | Surface | Standard | Phase |
|---|---|---|---|
| Inbound decision | `POST /access/v1/evaluation` (+ `evaluations` batch) | OpenID AuthZEN 1.0 Final [V] | 2 |
| Inbound decision | `POST /v1/decisions` (adds decision token) | Prudent native | 2 |
| Inbound outcome | `POST /v1/executions`, `POST /v1/tokens/redeem` | Prudent native | 3 |
| Inbound identity | Tenant IdP registration (OIDC discovery, JWKS), token exchange endpoint | RFC 8414, RFC 8693, RFC 9728 | 1 / 1b |
| Outbound events | Webhooks: `decision.rendered`, `approval.*`, `execution.*`, `delegation.*`, `policy.activated` | Standard Webhooks (signature, multi-secret rotation) | 3 |
| Outbound approval | Email, Slack/Teams, console, CIBA push via tenant IdP | OpenID CIBA [S] | 3 / 5 |
| Outbound evidence | Bundles, checkpoints, SIEM stream | DSSE/in-toto, C2SP checkpoint, OCSF (later) | 4 / later |
| Enforcement SDKs | `@prudent/pep` (TS), `prudent-pep` (Python) | — | 3 / 5 |
| Gateway adapters | Envoy `ext_authz`, agentgateway, Kong | Envoy ext_authz gRPC; AuthZEN where supported | 5 |
| MCP | Prudent MCP gateway | MCP 2026-07-28 (stateless, MRTR) [V] | later |
| Agent frameworks | LangGraph, OpenAI Agents SDK, ACS Guardian hook | Framework APIs; ACS v0.1 [S] | later (advisory E0) |
| Broker adapters | Per-SaaS action executors (E3) | Vendor APIs | 5 (one adapter for the pilot) |

## 10.2 Adapter contract

Every adapter, whether it is a gateway plugin, a broker or a framework hook, implements the same contract. It is published in `packages/contracts`, and an adapter conformance suite in `packages/testing` checks each one.

```ts
interface EnforcementAdapter {
  readonly id: string;                         // registered EnforcementPoint id
  readonly level: 'E0_advisory' | 'E1_gateway' | 'E2_resource' | 'E3_broker';
  canonicalise(call: unknown): ActionRequest;  // MUST be deterministic; conformance-tested with golden vectors
  onDecision(d: Decision): AdapterAction;      // execute | refuse | challenge | pend — no other values
  report(r: ExecutionReport): Promise<void>;   // at-least-once, idempotent on token jti
}
```

The conformance suite covers:
- **Golden canonicalisation vectors.** The same logical call must produce the same digest in TypeScript, Python and Go adapters.
- **Fail-closed behaviour** on timeout, on `5xx` errors, on malformed responses and on unknown outcomes or obligations.
- **Digest-mismatch refusal.**
- **Single-use token redemption.**
- **Report idempotency.**

## 10.3 Outbound delivery

Webhook delivery [R]:
- Standard Webhooks headers, with one signature per active secret so that rotating a secret does not break receivers;
- an SSRF guard that resolves the destination, then connects to the vetted IP while keeping TLS SNI;
- a retry ladder of roughly 27.6 hours;
- auto-disable after **time spent failing**, not a failure count;
- a replayable failed state;
- separate fan-out and delivery loops, so one dead endpoint cannot stall the rest.

Outbound IdP calls (JWKS, introspection, CIBA) use per-host deadlines, installed before any client is created. A guard test proves every outbound client has a deadline [R].

## 10.4 Events and the outbox

- **Outbox.** `outbox_events` rows are written in the business transaction. The relay claims rows with `FOR UPDATE SKIP LOCKED` plus a lease, so it is safe to run on several replicas.
- **Envelope.** Every event carries `eventId`, `type`, `schemaVersion`, `tenantId`, `environment`, `occurredAt`, `traceId`, `causationId`, `correlationId`, `actorRef` and `payload`. Attribute names follow CloudEvents where possible.
- **Consumers.** Each consumer has an inbox table `(consumer, event_id)` written in the handler's transaction. Idempotency is enforced by the database, not stated in a comment [R].
- **Dead letters.** A Postgres `dead_letters` table records the reason, attempt history and tenant. Replay is audited, and an alert fires on non-zero depth.
- **Public event catalogue.** Events are added by allowlist. Each catalogued event must be exercised by an end-to-end test, checked by a fitness test [R].
- **Event rules:** a decline is an event, not an error; a decision is immutable (`created`, never `updated`).

## 10.5 SDK and API strategy (summary of ADR-012)

- **Contract-first.** The PDP, execution and approval APIs are defined in OpenAPI 3.1, authored in TypeSpec or YAML. SDKs and server DTOs are generated from that contract, and a gate checks that the generated code is current. Prudent needs SDKs from day one because enforcement lives in customer code.
- **SDK order:** TypeScript (Phase 3), then Python (Phase 5), then Go or Java on demand.
- **Versioning:** URL-major (`/v1`) plus additive changes. Webhook payloads carry `schemaVersion`. Deprecations follow a published policy.
- **Errors:** RFC 9457 problem details with stable `code` values. A gate proves that every documented code can actually be produced [R].
