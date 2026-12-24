# ADR-018: Portal authentication and session model

**Status:** Requires approval — nothing built; portals show no tenant data
**Date:** 2026-12-24 · **Session:** S1/session-1

- No portal has authentication yet. The portals call only the public health endpoint.
- **Options:**
  - The portal's server holds the session and calls the API with a user token.
  - A backend-for-frontend per portal.
- **Decide before:** any portal shows investor or investee data.
