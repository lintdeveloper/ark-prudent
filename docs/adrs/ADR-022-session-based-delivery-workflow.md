# ADR-022: Session-based delivery: branches, gradual commits, ADRs and a changelog

**Status:** Accepted — adopted in S1/session-2
**Date:** 2026-12-24 · **Session:** S1/session-2

## Context

Work arrives in bounded sessions, human or agent. Without a fixed unit of work, changes pile up
uncommitted, reviews see one enormous diff, and decisions drift away from their documents. The
first five commits of this repository went straight to `main` because no workflow existed yet.

## Decision

1. **Branches.** `main` ← `develop` ← `S{sprint}/session-{n}-{slug}`.
   - `main` holds released states only.
   - `develop` integrates finished sessions.
   - Each session branches from `develop`, or from the session beneath it when it builds on
     unmerged work (a stacked session).
   - `S{n}/` is part of the name only. There is no sprint branch.
2. **Gradual commits.** One commit per coherent step, each passing the checks it touches. A session
   is a short series of reviewable commits, not one large one.
3. **Landing a session.** A session lands in `develop` only after the completion bar in `AGENTS.md`
   passes on its final commit.
   - Until a remote is approved: merge locally with `git merge --no-ff`.
   - Once a remote exists: by pull request into `develop`, never into `main`.
   - Stacked sessions merge bottom-up.
4. **ADRs.**
   - Every architectural decision is a file `docs/adrs/ADR-NNN-slug.md`.
   - [`ADR-SEQUENCE.md`](ADR-SEQUENCE.md) is the canonical register.
   - The session that changes what an ADR describes updates the ADR's **Status** line _and_ its
     register row in the same commit.
   - Statuses must say what is still open; see [README.md](README.md).
5. **Releases.** At sprint close: merge `develop` into `main`, write the `CHANGELOG.md` entry
   **before** tagging, then tag `vX.Y.Z`.

## Alternatives

- **Trunk-based, everything on `main`.** Rejected: no review unit, and no protected integration line.
- **Long-lived feature branches.** Rejected: large late merges, with drift between the branch and
  its documents.

## Consequences

- Every change has a named session, a reviewable branch and a status trail in the ADR register.
- **Pull requests do not exist until a remote is approved.** Until then, review happens on the
  session branch before the local merge.
- Earlier proposals under `docs/architecture/research/adr/` are history. They are cited as "research
  ADR-NNN", and this register numbers from ADR-001 independently.
