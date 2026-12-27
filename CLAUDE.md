# CLAUDE.md

The project guidance lives in `AGENTS.md`, shared by every coding agent. It is imported here so
there is one source:

@AGENTS.md

## Claude Code specifics

- Ask before any outward or hard-to-reverse action: a push, a remote, a PR, or deleting data
  (including `docker compose down -v`, which wipes the local database and its evidence).
- Stop only the processes you started (`pnpm dev`, test servers), by process id, and confirm none
  are left on ports 3100–3103 or 3190–3246 or 3256–3257.
