# Architecture Decision Records

One decision per file: `ADR-NNN-slug.md`, numbered in sequence and never reused. The canonical list
is [ADR-SEQUENCE.md](ADR-SEQUENCE.md). The process itself is [ADR-022](ADR-022-session-based-delivery-workflow.md).

## Writing one

Copy [TEMPLATE.md](TEMPLATE.md). In the same commit, add the register row and the compact-log line
to `ADR-SEQUENCE.md`.

## Keeping the Status line true

An ADR is only worth reading if its Status describes reality. **The session that changes what an
ADR describes updates it in the same commit**: the Status line, the register row and the compact-log
line.

| When you…                          | The Status becomes                                                         |
| ---------------------------------- | -------------------------------------------------------------------------- |
| propose it, with nothing built     | `Proposed`                                                                 |
| need the owner to decide           | `Requires approval` + the options and what is blocked                      |
| build and ship it                  | `Accepted — built in S{n}/session-{m}` + what is **deferred by design**    |
| ship only part of it               | `Accepted — partially built` + a table of what is **not** built            |
| replace it                         | `Superseded by ADR-NNN` + "read as history only, do not implement from it" |
| change part of it from another ADR | `Amended by ADR-NNN` on both, naming the sections that no longer hold      |
| decide not to build it             | `Shelved` + the reason and the condition that would reopen it              |
| find it was out of product scope   | `Withdrawn` + what was removed; read as history only                       |

Two rules:

- **State what is still open.** "Accepted" with no deferred-work note reads as finished.
- **Built is not live.** Say so when going live depends on something else.
