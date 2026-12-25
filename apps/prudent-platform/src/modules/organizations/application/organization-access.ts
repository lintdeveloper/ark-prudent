import { ApiException } from '../../../infrastructure/api-exception';

export const organizationNotFound = () =>
  new ApiException('not_found', { message: 'Organization not found.' });
