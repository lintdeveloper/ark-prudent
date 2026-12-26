import { evidenceDownloadHandler } from '@ark-prudent/portal-kit/handlers';
import { PORTAL } from '../../../../../../lib/portal';

// One evidence file, fetched from the API as the signed-in person: the API decides who may see it.
export const GET = evidenceDownloadHandler(PORTAL);
