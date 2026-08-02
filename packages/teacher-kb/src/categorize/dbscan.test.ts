/**
 * Tests del barrel categorize/dbscan.ts. La implementacion real se
 * testea en categorize/dbscan/dbscan.test.ts.
 */

import { describe, expect, it } from 'vitest';
import { clusterizarDbscan } from './dbscan.js';

describe('categorize/dbscan (barrel)', () => {
  it('reexporta clusterizarDbscan', () => {
    expect(typeof clusterizarDbscan).toBe('function');
  });
});
