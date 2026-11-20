/**
 * Level 1 placeholder page. Proves the web package builds and imports @hr/shared.
 * Tailwind, shadcn/ui, routing and the real layout arrive in Level 7.
 */
import { APP_NAME, COMPANY_NAME, ROLES } from '@hr/shared';

export function App() {
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 32, color: '#1e2a4a' }}>
      <h1>{APP_NAME}</h1>
      <p>{COMPANY_NAME}</p>
      <p>Level 1 skeleton is running. Roles loaded from @hr/shared:</p>
      <ul>
        {ROLES.map((role) => (
          <li key={role}>{role}</li>
        ))}
      </ul>
    </main>
  );
}
