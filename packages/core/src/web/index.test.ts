/**
 * Test del barrel de core/web (fase 10 B5, cierre TD-WEB-01).
 *
 * No reproduce los 79 tests adversariales SSRF: esos siguen viviendo
 * en `teacher-kb/src/web/safeFetch.test.ts` ejecutándose contra la
 * implementación movida (vía re-export). Aquí solo se verifica que
 * el barrel expone los símbolos esperados.
 */

import { describe, expect, it } from 'vitest';
import * as webBarrel from './index.js';

describe('core/web — barrel (B5)', () => {
  it('expone safeFetch como función', () => {
    expect(typeof webBarrel.safeFetch).toBe('function');
  });

  it('expone las constantes ADR-035', () => {
    expect(webBarrel.MAX_BYTES_DEFECTO).toBe(16 * 1024 * 1024);
    expect(webBarrel.TIMEOUT_MS_DEFECTO).toBe(30_000);
    expect(webBarrel.MAX_REDIRECTS_DEFECTO).toBe(3);
  });

  it('expone esIpPrivada (TM3-03)', () => {
    expect(typeof webBarrel.esIpPrivada).toBe('function');
    expect(webBarrel.esIpPrivada('127.0.0.1')).toBe(true);
    expect(webBarrel.esIpPrivada('8.8.8.8')).toBe(false);
  });

  it('expone normalizarHostnameCanonico (TM3-01 + TM3-04)', () => {
    expect(typeof webBarrel.normalizarHostnameCanonico).toBe('function');
  });
});
