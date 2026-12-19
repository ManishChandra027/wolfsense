import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Keep dashboard tests offline unless they install a dedicated socket fixture.
vi.mock('socket.io-client', () => ({
  io: () => ({ on() {}, off() {}, connect() {}, disconnect() {} }),
}));

afterEach(cleanup);
