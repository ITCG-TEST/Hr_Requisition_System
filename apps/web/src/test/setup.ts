import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Pages render in a simulated browser, several test files at once. On a busy or
// slower machine a page can take more than Testing Library's default 1 second to
// appear, which made tests fail at random. Wait up to 5 seconds; a test still
// fails if what it expects never appears.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});
