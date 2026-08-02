/**
 * @module @uni-686f6c61/teacher/commands/doctor
 *
 * Handler de `teacher doctor` (C1, plan de mejora 2026-06): ejecuta el
 * autodiagnóstico de `lib/doctor.ts` con las dependencias reales y
 * formatea el informe con remedios accionables.
 */
import { existsSync } from 'node:fs';
import { abrirStore } from '@uni-686f6c61/teacher-kb';
import { leerCursoActual, rutaStoreAsignatura } from '../lib/course-runtime.js';
import {
  crearDependenciasDoctorReales,
  ejecutarDoctor,
  type ResultadoCheck,
} from '../lib/doctor.js';
import { crearDriverLlmDesdePerfil } from '../lib/llm-runtime.js';
import { obtenerRutaPerfil } from '../lib/profile.js';
import { ejecutarConTraduccion, type ResultadoHandler } from './comun.js';

const TIMEOUT_HANDSHAKE_MS = 20_000;

function probarNativosReal(): { ok: boolean; detalle: string } {
  try {
    const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
    store.cerrar();
    return { ok: true, detalle: 'better-sqlite3 y sqlite-vec cargan y abren un store' };
  } catch (e: unknown) {
    const motivo = e instanceof Error ? e.message.split('\n')[0] : String(e);
    return { ok: false, detalle: `los bindings nativos no cargan: ${motivo ?? 'desconocido'}` };
  }
}

async function probarProveedorReal(): Promise<{
  ok: boolean;
  detalle: string;
  latenciaMs?: number;
}> {
  let llm: ReturnType<typeof crearDriverLlmDesdePerfil>;
  try {
    llm = crearDriverLlmDesdePerfil({ rutaPerfil: obtenerRutaPerfil() });
  } catch (e: unknown) {
    const motivo = e instanceof Error ? e.message : String(e);
    return { ok: false, detalle: `sin perfil utilizable: ${motivo}` };
  }
  const inicio = Date.now();
  try {
    const respuesta = await Promise.race([
      llm.driver.chat({
        modelo: llm.modelo,
        temperatura: 0,
        maxTokens: 8,
        mensajes: [{ rol: 'user', contenido: 'Responde solo OK' }],
      }),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error(`sin respuesta en ${String(TIMEOUT_HANDSHAKE_MS)} ms`)),
          TIMEOUT_HANDSHAKE_MS,
        ),
      ),
    ]);
    const latenciaMs = Date.now() - inicio;
    if (respuesta.texto.trim().length === 0) {
      return { ok: false, detalle: `${llm.proveedor} (${llm.modelo}) respondió vacío`, latenciaMs };
    }
    return { ok: true, detalle: `${llm.proveedor} (${llm.modelo}) responde`, latenciaMs };
  } catch (e: unknown) {
    const motivo = e instanceof Error ? e.message : String(e);
    return { ok: false, detalle: `${llm.proveedor} (${llm.modelo}) no responde: ${motivo}` };
  }
}

function estadoIndiceReal(): { hayCurso: boolean; ok: boolean; detalle: string } {
  const hayCurso = existsSync('course.config.yml');
  if (!hayCurso) {
    return { hayCurso, ok: false, detalle: 'sin course.config.yml en este directorio' };
  }
  const curso = leerCursoActual();
  const ruta = rutaStoreAsignatura(curso.asignaturaId);
  if (!existsSync(ruta)) {
    return {
      hayCurso,
      ok: false,
      detalle: `asignatura ${curso.asignaturaId} sin índice todavía`,
    };
  }
  return { hayCurso, ok: true, detalle: `asignatura ${curso.asignaturaId} con índice en ${ruta}` };
}

function formatearCheck(c: ResultadoCheck): string {
  const marca = c.estado === 'ok' ? '[OK]' : c.estado === 'aviso' ? '[..]' : '[!]';
  const remedio = c.remedio !== undefined ? `\n      Remedio: ${c.remedio}` : '';
  return `  ${marca} ${c.nombre}: ${c.detalle}${remedio}`;
}

export async function doctorPuro(
  args: Readonly<Record<string, unknown>>,
): Promise<ResultadoHandler> {
  return ejecutarConTraduccion(async () => {
    const r = await ejecutarDoctor(
      crearDependenciasDoctorReales({
        probarNativos: probarNativosReal,
        probarProveedor: probarProveedorReal,
        estadoIndice: estadoIndiceReal,
      }),
    );
    if (args['json'] === true) {
      return { ok: r.ok, detalle: JSON.stringify(r, null, 2) };
    }
    const fallos = r.checks.filter((c) => c.estado === 'fallo').length;
    const avisos = r.checks.filter((c) => c.estado === 'aviso').length;
    const lineas = [
      '',
      'teacher doctor',
      '',
      `Estado: ${r.ok ? 'OK' : 'CON FALLOS'}`,
      '',
      'Diagnóstico del entorno:',
      ...r.checks.map(formatearCheck),
      '',
      `Resumen: ${String(r.checks.length - fallos - avisos)} ok, ${String(avisos)} aviso(s), ${String(fallos)} fallo(s).`,
    ];
    return { ok: r.ok, detalle: lineas.join('\n') };
  });
}
