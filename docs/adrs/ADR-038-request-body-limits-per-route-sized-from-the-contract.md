# ADR-038: Request body limits per route, sized from the contract

**Status:** Accepted — built in S1/session-35 (ARK-39); running in the assessment demo, not in production
**Date:** 2026-12-26 · **Session:** S1/session-35
**Supersedes / amends:** — (ADR-024's error catalogue gains a body-size meaning for `payload_too_large`)

## Context

The API read every body with Nest's default parser: one global JSON and form limit of 100 KB,
applied before authentication. The schemas show that one figure is wrong in both directions.

- **Too small for one route.** A monitoring report has a 5,000-character summary and up to 50
  findings, each with a 2,000-character note and a 500-character condition. That is about
  130,000 characters, which is up to about 400 KB of UTF-8, and more when escaped. A full report the contract allows
  was refused 413, and its message spoke of a 10 MB file.
- **Too large for every other route.** No other request schema exceeds 13 KB, yet each route
  accepted 100 KB. That included the sign-in and password-reset routes and any route an
  anonymous caller reached, because the global parser ran before the guards.
- **Some fields were unbounded on the way in.** Sizing the contracts found them:
  - `expectedUpdatedAt` was any string. An unparseable value was answered as a stale edit (409)
    rather than invalid input (400).
  - `registrationNumber` allowed unlimited whitespace before its digit check.
  - The email input was measured only after a transform.

## Decision

1. **Each route reads its own body with its own limit.** Nest's global parser is off.
   `RequestBodyInterceptor`, the first global interceptor, parses JSON with the route's limit:
   `@BodyLimit(bytes)` where the route declares one, `DEFAULT_BODY_LIMIT_BYTES` (32 KiB) otherwise.
   It runs after the guards, so an unauthenticated caller is refused before its body is read.
   It runs before the method interceptors and parameter pipes, which see the parsed body.
2. **Report create and update declare `REPORT_BODY_LIMIT_BYTES` (1 MiB).** Every other write uses
   the default. Both figures live in `@ark-prudent/contracts`, beside the schemas they cover.
3. **Limits are checked against the contract, not chosen by feel.** `maxJsonBodyBytes(schema)`
   computes the largest body a schema accepts from its JSON Schema.
   - **6 bytes per character, keys included.** JSON lets any character travel as a `\uXXXX`
     escape, and some serializers send all non-ASCII text that way by default (Python's
     `json.dumps`).
   - **16 bytes of whitespace per value,** so a pretty-printed body fits.
   - **Undeclared keys are not counted.** A valid request never needs them.
   - **It throws on anything unbounded,** naming the field, so every request field must carry a
     bound. Text fields are bounded as sent, before trimming.
   - **A test applies it to every JSON body schema the API parses.** The first review counted
     3 bytes per character and so refused escaped bodies; this is why the figures are what they
     are: the largest report is about 840 KB, and every other body about 26 KB.
4. **A JSON route takes JSON only.** A form, text or multipart body is
   `415 unsupported_media_type`. Multipart is accepted only on `@MultipartBody()` routes; today that
   is evidence upload, whose upload interceptor keeps its own 10 MB file limit.
5. **Parser failures are catalogue errors.** An oversized body is `413 payload_too_large`, with a
   message that states the route's limit and `meta.limitBytes`. Malformed JSON stays
   `400 validation_failed`, and an unsupported charset is a 415. A parser message never reaches
   the client.
6. **The unbounded fields are bounded:**
   - `expectedUpdatedAt` is an ISO timestamp with an offset, at most 40 characters;
   - `registrationNumber` is at most 40 characters before normalising;
   - the email input is at most 254 characters;
   - the money schema states its pattern in JSON Schema, which also documents it in OpenAPI.

## Alternatives

- **Raise the global limit to 1 MiB.** This fixes reports and makes every other route, and every
  anonymous caller, worse.
- **Express route middleware with a table of paths.** A second list of routes drifts from the
  controllers, and the order of a default parser against specific ones is fragile. The limit as
  route metadata sits on the handler it governs.
- **Hand-picked limits with no check.** This is how the report limit came to be wrong. A limit
  needs an argument, and the schema is the argument.

## Consequences

- A full report can be saved.
- A body larger than its contract can produce is refused before it is buffered. On a protected
  route, an anonymous caller's body is never parsed or buffered. Node still drains it to keep the
  connection usable, as it did with the global parser, so connection time stays bounded by the
  server's request timeout, not by this.
- Adding a request schema, or widening one past its route's limit, fails a test that names the
  schema. Adding an unbounded field fails a test that names the field.
- `body-parser` is now a direct dependency of the API, at the version Express already uses.
- **Deliberately not built:**
  - per-route limits on query strings, which Express bounds separately;
  - a streamed or chunked report upload: up to 1 MiB is read into memory, as any JSON body is.

## Verification

- `packages/contracts/src/body-size.spec.ts`:
  - every request schema's largest body fits its route's limit;
  - the larger limit is still needed;
  - a real maximal report, every character escaped and pretty-printed, is valid and does not exceed the computed size;
  - unbounded fields and open-ended patterns are refused, by name.
- `tests/e2e/src/body-limits.e2e.spec.ts` (port 3242), asserting on rows:
  - a full report is created and updated;
  - an alert with every character escaped, over 16 KiB, is created;
  - a report body over 1 MiB is a 413 that writes nothing;
  - a default route just over 32 KiB is a 413, and just under is read and validated;
  - a public route, with a declared length or chunked, is a 413;
  - a signed-out caller with a 2 MB body gets 401;
  - form, text and multipart bodies are 415.
- **Proven by injection.** Each of these breaks fails a test:
  - removing `@BodyLimit` from report create;
  - widening the default;
  - accepting any content type;
  - removing a field's bound.
