/**
 * Tests del barrel categorize/hdbscan-lite.ts. La implementacion real
 * se testea por modulos en categorize/hdbscan-lite/*.test.ts.
 */

import { describe, expect, it } from 'vitest';
import { DEFAULTS_HDBSCAN, hdbscanLite } from './hdbscan-lite.js';

describe('categorize/hdbscan-lite (barrel)', () => {
  it('reexporta hdbscanLite', () => {
    expect(typeof hdbscanLite).toBe('function');
  });

  it('reexporta DEFAULTS_HDBSCAN', () => {
    expect(DEFAULTS_HDBSCAN.minClusterSize).toBe(3);
    expect(DEFAULTS_HDBSCAN.minSamples).toBe(3);
    expect(DEFAULTS_HDBSCAN.seed).toBe(42);
  });
});
