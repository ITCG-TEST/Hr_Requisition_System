/**
 * Level 1 placeholder. Proves the API package can import from @hr/shared.
 * The real Express server (health checks, error handler, routes) arrives in Level 4.
 */
import { APP_NAME, COMPANY_NAME, ROLES } from '@hr/shared';

console.log(`[api] ${APP_NAME} (${COMPANY_NAME})`);
console.log(`[api] Shared package linked. Roles: ${ROLES.join(', ')}`);
