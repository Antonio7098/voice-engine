// Test setup file
import { jest } from '@jest/globals';

// Suppress console logs during tests
global.console = {
  ...console,
  log: jest.fn(),
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
};

// Mock Date.now for consistent timestamps
const mockNow = jest.spyOn(Date, 'now');
mockNow.mockReturnValue(1234567890);

// Clean up after all tests
afterAll(() => {
  mockNow.mockRestore();
});
