import { ApiException } from '../../../infrastructure/api-exception';

/** A transaction the caller may not see is NOT FOUND, so its existence does not leak (ADR-023). */
export const transactionNotFound = () => new ApiException('not_found', { message: 'Transaction not found.' });
