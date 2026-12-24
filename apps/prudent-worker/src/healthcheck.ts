// Container healthcheck: `node dist/healthcheck.js`. Exit 0 = healthy.
import { readFileSync } from 'node:fs';
import { isHeartbeatFresh } from './outbox/heartbeat';

const file = process.env.WORKER_HEARTBEAT_FILE ?? '/tmp/prudent-worker.heartbeat';
const maxAgeMs = Number(process.env.WORKER_HEARTBEAT_MAX_AGE_MS ?? 30_000);
try {
  process.exit(isHeartbeatFresh(readFileSync(file, 'utf8'), new Date(), maxAgeMs) ? 0 : 1);
} catch {
  process.exit(1);
}
