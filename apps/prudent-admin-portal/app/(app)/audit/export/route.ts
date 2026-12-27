import { auditExportHandler } from '@ark-prudent/portal-kit/handlers';
import { PORTAL } from '../../../../lib/portal';

// The audit export (ADR-042), fetched from the API as the signed-in administrator: the API decides.
export const POST = auditExportHandler(PORTAL);
