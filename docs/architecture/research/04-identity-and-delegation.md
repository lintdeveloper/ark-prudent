# 4. Identity and delegation architecture

**Status:** Proposed. See ADR-003.

## 4.1 What has to be established on every request

| Question | Source of truth | Never derived from |
|---|---|---|
| Which tenant? | The verified credential's issuer and client, looked up in `IssuerRegistration` and `Application` | A header, body field or path parameter: a tenant chosen by the caller is a cross-tenant read [R] |
| Which application or service? | Client authentication: mTLS (RFC 8705), `private_key_jwt`, or a Prudent API key (lower assurance) | Self-asserted `client_id` |
| Which agent, if any? | The `act` claim of a token-exchange token (RFC 8693) or a Prudent-issued agent credential, resolved to a registered `Agent` | The agent's own description of itself |
| On whose behalf? | The token `sub` resolved to a `Principal` under a registered issuer | Prompt text or tool arguments |
| With what authority? | The **server-side `Delegation` record** named by the token (`authorization_details[].delegation_id`) and checked at its current `epoch` | The token's embedded limits alone. Tokens say *which* mandate; Prudent's store says *what it is now* |
| Still valid? | Signature, `exp`/`nbf`, sender constraint (DPoP / mTLS), delegation status and epoch, principal, agent and tenant status. Introspection (RFC 7662) for high-risk actions when the tenant configures it | Cache alone: every cached entry carries the epoch it was read at |

## 4.2 Standards used, and why

All entries are verified against RFC Editor or datatracker records, except where marked; see `research/notes/technology.md`.

| Standard | Role in Prudent |
|---|---|
| RFC 8693 Token Exchange | The delegated token: `sub` = principal, `act` = agent. Prudent can run the exchange itself ("Prudent token service", Phase 1b) or accept tokens a tenant's authorization server mints |
| RFC 9396 Rich Authorization Requests | `authorization_details` of type `prudent:delegation` carries `delegation_id` and a summary of the limits |
| RFC 8707 Resource Indicators + audience checks | Tokens are audience-bound to Prudent, or to the resource the PEP protects. MCP's 2026-07-28 revision makes this mandatory for MCP [V] |
| RFC 9449 DPoP / RFC 8705 mTLS | Sender-constrained tokens, so a stolen token cannot be replayed from elsewhere |
| RFC 9470 Step-up challenge | The wire form of `require_step_up` for human-in-session flows |
| OpenID CIBA Core 1.0 | Out-of-band confirmation by the principal on their own device, carrying a `binding_message` of the action digest summary [S] |
| RFC 7662 / RFC 7009 | Introspection of upstream tokens for high-risk actions; revocation of Prudent-issued tokens |
| RFC 9728 Protected Resource Metadata | Prudent and its MCP enforcement point publish metadata, as MCP requires [V] |
| SPIFFE/SPIRE | Optional workload identity for PEPs in customer clusters (Phase 5+) |
| draft-ietf-oauth-transaction-tokens | *Shape* of Prudent's internal call-chain token. Still a draft (-11), so it sits behind an internal interface [V] |
| ID-JAG / Okta Cross App Access | An accepted upstream credential source (Phase 5+). Still an Internet-Draft (-06) [V] |

**What Prudent does not do [R]:** it does not invent an agent identity format, become an IdP for end users, or rely on nested `act` claims for authorisation. RFC 8693 states that prior actors in nested `act` claims are informational only [V], and a November 2026 gap-analysis draft notes the ancestry is not cryptographically verifiable [S]. **Prudent keeps the delegation chain in its own store and checks every link.**

## 4.3 The actor context

```ts
// packages/identity — produced only by CredentialVerifier; the type is branded, so it cannot be built from raw input.
type ActorContext = Brand<{
  tenant:      { id: TenantId; environment: 'sandbox' | 'production'; status: 'active' };
  application: { id: AppId; clientId: string; credentialKind: 'mtls' | 'dpop' | 'private_key_jwt' | 'api_key';
                 assurance: 'high' | 'standard' | 'low' };
  agent?:      { id: AgentId; status: 'active'; attestation?: { kind: 'spiffe'; id: string } };
  principal:   { id: PrincipalId; kind: 'user' | 'service' | 'organisation';
                 acr?: string; amr?: string[]; authTime?: Date };
  delegation?: { id: DelegationId; epoch: number; chain: DelegationId[];      // root → leaf, every link verified
                 authorizationDetails: AuthorizationDetail[]; expiresAt: Date };
  credential:  { jti: string; iss: string; aud: string; exp: Date; senderConstrained: boolean };
}, 'ActorContext'>;
```

The value is a branded type [R]: services accept only the brand, so passing an unverified value does not compile.

**Assurance levels flow into policy.** An API-key caller has `assurance: 'low'`, and Cedar tier-0 guardrails can forbid high-risk actions to low-assurance callers. The evidence records the assurance level used for the decision.

## 4.4 Delegation (the "mandate")

A delegation is the explicit, revocable grant: *principal P authorises agent A to perform actions X on resources R within limits L, for purpose U, until T*.

```json
{
  "type": "prudent:delegation",
  "delegation_id": "dlg_01J…",
  "actions": ["payments:payout.create"],
  "resources": [{ "type": "payments:account", "ids": ["acct_123"] }],
  "limits": { "per_action_max_minor": 50000000, "currency": "NGN",
              "window": { "period": "P1D", "max_minor": 200000000, "max_count": 20 } },
  "purpose": "supplier-payments",
  "not_before": "2026-12-24T08:00:00Z",
  "expires_at": "2027-01-24T08:00:00Z"
}
```

**Effective authority is an intersection [R]:** tenant ceiling ∩ grantor's own permissions ∩ delegation grant ∩ agent profile ∩ policy. This copies the IAM permission-boundary model [S]. It is computed by Cedar over an entity slice in which the delegation is a parent of the agent for the granted actions. **Attenuation is checked when a delegation is created:**
- a child delegation cannot widen its parent;
- a delegation cannot exceed what its grantor holds at creation time;
- both are re-checked at decision time.

**Who may create delegations:**
- the principal, through a consent flow. The console (Phase 3) or the tenant's own UI calls the delegation API with the principal's token;
- a tenant admin, for service principals.

An agent can never create or widen a delegation. Prudent tier-0 guardrails forbid this, and there is no API path that accepts an agent credential for delegation writes.

## 4.5 Credential validation pipeline

1. **Parse and pre-check** the credential format before any database access. Prudent API keys carry a prefix and checksum, so secret scanners recognise them [R].
2. **Verify** the signature against the registered issuer's JWKS. JWKS is cached per `kid`, a forced refresh happens on an unknown `kid`, and refreshes are rate-limited. Algorithms are pinned per issuer and `none` is never accepted.
3. **Check** `iss` ∈ the tenant's registered issuers, `aud` = this resource, and `exp`/`nbf`/`iat` within a skew of 60 seconds or less.
4. **Verify the sender constraint.** For DPoP, check `htm`, `htu`, `iat` and `ath`, and record the `jti` in a Redis replay set with TTL. For mTLS, match the `x5t#S256` thumbprint.
5. **Resolve** the tenant, application, principal and agent. Any non-active status means `deny` with reason `actor_inactive`.
6. **Load the delegation chain** by id. Check every link's `status`, time window and `epoch`. The epoch from the cache must equal the epoch in the database; on mismatch, reload.
7. For high-risk action classes with introspection configured, introspect the upstream token (RFC 7662). If introspection is unavailable, the result is `deny` with `introspection_unavailable`.
8. **Produce** the `ActorContext` and write `actor_digest` into the decision record.

Failures return uniform authentication errors to the caller, so there is no oracle telling an attacker which check failed. The distinct internal reason code is recorded in evidence.

## 4.6 Credential lifecycle, rotation and revocation

| Object | Rotation | Revocation | Propagation |
|---|---|---|---|
| Prudent API keys | Rotation with a bounded grace window of 0 to 7 days. Renewal is separate from rotation [R] | Idempotent conditional revoke | The key row is read on every request; it is not cached, so revocation is immediate [R] |
| Prudent-issued access and decision tokens | Short TTL: 5 minutes or less for access, 60 seconds or less for decision tokens | RFC 7009 endpoint. The `jti` is denylisted until expiry | Redis set plus a Postgres record |
| Signing keys (decision, checkpoint, bundle) | KMS-held EdDSA or ES256 keys, one per purpose and **per tenant for evidence**. JWKS overlap window | Key retirement event recorded in evidence | JWKS |
| Delegations | n/a | Status change and `epoch++` | Pub/sub invalidation. Every decision re-reads the epoch, so the change takes effect at the next decision |
| Agents | n/a | Suspend (kill switch) | Same as delegations. Pending approvals are cancelled. Issued decision tokens are refused at redemption |
| Upstream tokens | Owned by the IdP | Introspection, or OpenID Shared Signals/CAEP later (status unverified) | Phase 5+ |

**Revocation reaches every derived artefact:** child delegations, pending approval requests, unredeemed decision tokens and cached entity slices. A test proves each one is affected (see [18](18-quality-and-acceptance.md), scenario S-05).

## 4.7 Separation of human and machine authority

- **Approvers must be human principals** (`kind = 'user'`) authenticated through a registered IdP at or above a configured `acr` (step-up), within `max_age`.
- No API key, service principal or agent can cast an approval vote.
- Separation of duties is checked **by person**, not by credential string. Two credentials belonging to one person must never satisfy a two-approver rule [R].
