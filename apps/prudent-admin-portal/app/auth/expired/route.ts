import { sessionExpiredHandler } from '@ark-prudent/portal-kit/handlers';
import { PORTAL } from '../../../lib/portal';

export const dynamic = 'force-dynamic';
export const GET = sessionExpiredHandler(PORTAL);
