/**
 * Tests de `verificarCodigo` (HU-43.b). Despacho por lenguaje sobre
 * `ejecutarEnSandbox`. Cada test es independiente; los que requieren
 * un runtime que no esta disponible (python3, bash) se saltan
 * silenciosamente con `return` temprano.
 */

import { CODIGOS_ERROR } from '@uni-686f6c61/core';
import { describe, expect, test } from 'vitest';
import { verificarCodigo } from './code-verify.js';
import { detectarRuntime } from './sandbox.js';

const rt = detectarRuntime();
const puedeEjecutarCodigo = rt.nivelBase !== 'minimo';

describe('verificarCodigo (HU-43.b)', () => {
  test('TS/JS feliz: console.log devuelve stdout y exitCode 0', async () => {
    if (!rt.nodeDisponible) return;
    if (!puedeEjecutarCodigo) return;
    const r = await verificarCodigo({
      lenguaje: 'ts',
      codigo: 'console.log(2 + 3)',
      timeoutMs: 8_000,
    });
    expect(r.ok).toBe(true);
    expect(r.exitCode).toBe(0);
    expect(r.stdout.trim()).toBe('5');
  }, 15_000);

  test('Python feliz: print de calculo', async () => {
    if (!rt.python3Disponible) return;
    if (!puedeEjecutarCodigo) return;
    const r = await verificarCodigo({
      lenguaje: 'python',
      codigo: 'print(2 + 3)',
      timeoutMs: 8_000,
    });
    expect(r.ok).toBe(true);
    expect(r.stdout.trim()).toBe('5');
  }, 15_000);

  test('Bash deshabilitado por defecto devuelve error tipado', async () => {
    const r = await verificarCodigo({
      lenguaje: 'bash',
      codigo: 'echo hola',
      timeoutMs: 3_000,
    });
    expect(r.ok).toBe(false);
    expect(r.codigo).toBe(CODIGOS_ERROR.KB_SKIN_LENGUAJE_NO_SOPORTADO);
  });

  test('Bash permitido (opt-in) ejecuta normalmente', async () => {
    if (!rt.bashDisponible) return;
    if (!puedeEjecutarCodigo) return;
    const r = await verificarCodigo({
      lenguaje: 'bash',
      codigo: 'echo hola-bash',
      timeoutMs: 3_000,
      permitirBash: true,
    });
    expect(r.ok).toBe(true);
    expect(r.stdout.trim()).toBe('hola-bash');
  });

  test('expectedOutput coincidente devuelve comparacion=igual', async () => {
    if (!rt.nodeDisponible) return;
    if (!puedeEjecutarCodigo) return;
    const r = await verificarCodigo({
      lenguaje: 'ts',
      codigo: 'console.log("foo")',
      expectedOutput: 'foo',
      timeoutMs: 8_000,
    });
    expect(r.comparacion).toBe('igual');
    expect(r.ok).toBe(true);
  }, 15_000);

  test('expectedOutput discrepante devuelve comparacion=difiere y ok=false', async () => {
    if (!rt.nodeDisponible) return;
    if (!puedeEjecutarCodigo) return;
    const r = await verificarCodigo({
      lenguaje: 'ts',
      codigo: 'console.log("foo")',
      expectedOutput: 'bar',
      timeoutMs: 8_000,
    });
    expect(r.comparacion).toBe('difiere');
    expect(r.ok).toBe(false);
  }, 15_000);

  test('codigo con error runtime devuelve ok=false con stderr', async () => {
    if (!rt.nodeDisponible) return;
    if (!puedeEjecutarCodigo) return;
    const r = await verificarCodigo({
      lenguaje: 'ts',
      codigo: 'throw new Error("boom")',
      timeoutMs: 8_000,
    });
    expect(r.ok).toBe(false);
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toContain('boom');
  }, 15_000);

  test('timeout marca ok=false y exitCode=-1', async () => {
    if (!rt.nodeDisponible) return;
    if (!puedeEjecutarCodigo) return;
    const r = await verificarCodigo({
      lenguaje: 'ts',
      codigo: 'while(true){}',
      timeoutMs: 1_000,
    });
    expect(r.ok).toBe(false);
    expect(r.exitCode).toBe(-1);
  }, 12_000);

  test('lenguaje desconocido devuelve KB_SKIN_LENGUAJE_NO_SOPORTADO', async () => {
    const r = await verificarCodigo({
      lenguaje: 'ruby' as unknown as 'ts',
      codigo: 'puts "hi"',
      timeoutMs: 3_000,
    });
    expect(r.ok).toBe(false);
    expect(r.codigo).toBe(CODIGOS_ERROR.KB_SKIN_LENGUAJE_NO_SOPORTADO);
  });
});
