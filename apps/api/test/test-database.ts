/**
 * Tests use their OWN database, next to the development one:
 *   hr_recruitment  →  hr_recruitment_test
 *
 * It is rebuilt from scratch at the start of every `pnpm test`, so tests can
 * create real requisitions (whose history cannot be deleted by design) without
 * ever touching development data or using up real request numbers.
 */
export const TEST_DB_SUFFIX = '_test';

export function testDatabaseUrl(developmentUrl: string | undefined): string {
  if (!developmentUrl) throw new Error('DATABASE_URL is not set (copy .env.example to .env)');
  const url = new URL(developmentUrl);
  const devName = url.pathname.replace(/^\//, '');
  if (!devName) throw new Error('DATABASE_URL has no database name');
  url.pathname = `/${devName.endsWith(TEST_DB_SUFFIX) ? devName : devName + TEST_DB_SUFFIX}`;
  return url.toString();
}

/** Safety guard: only ever drop a database whose name ends in "_test". */
export function assertIsTestDatabase(url: string) {
  const name = new URL(url).pathname.replace(/^\//, '');
  if (!name.endsWith(TEST_DB_SUFFIX)) {
    throw new Error(
      `Refusing to reset "${name}": test databases must end with "${TEST_DB_SUFFIX}"`,
    );
  }
  return name;
}
