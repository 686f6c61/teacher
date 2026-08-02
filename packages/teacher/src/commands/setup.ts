/**
 * @module @uni-686f6c61/teacher/commands/setup
 *
 * Handler del slash command `/teacher:setup`. Wrapper sobre
 * `ejecutarSetup` del orquestador puro (lib/setup.ts).
 *
 * Modos:
 *
 *   - **Interactivo** (defecto en CLI real): construye los callbacks
 *     usando `node:readline/promises`. Pendiente de implementación
 *     fina del UX en bloques posteriores; aquí dejamos un stub que
 *     lanza si se invoca sin `datosNoInteractivo`.
 *   - **No interactivo** (`noInteractivo: true`): recibe
 *     `datosNoInteractivo` con todas las decisiones precanonadas
 *     (proveedores, apiKeys, modelos, rutaPdfs, cifrado). Compone los
 *     callbacks como funciones constantes y delega en `ejecutarSetup`.
 *     Es el modo usado por tests y por scripts no interactivos.
 *
 * Los argumentos se validan con zod. Cualquier inconsistencia (proveedor
 * fuera de la lista cerrada, falta de datos en no-interactivo) genera
 * `ErrorTipado(SLASH_ARG_INVALIDO)` antes de tocar al orquestador.
 *
 */

import { dirname } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { ProveedorDescubribleLlm } from '@uni-686f6c61/teacher-llm-router';
import { z } from 'zod';
import { construirCallbacksInteractivos } from '../lib/cli-callbacks-setup.js';
import { crearLectorReadline, type LectorPrompts } from '../lib/cli-prompts.js';
import {
  type CallbackHandshake,
  type CallbacksSetup,
  type ConfiguracionProveedorElegida,
  ejecutarSetup,
  type FabricaDescubridor,
  type ProveedorWizard,
  type RespuestaCifrado,
  type ResultadoSetup,
} from '../lib/setup.js';
import { verificarModeloPara } from '../lib/setup-handshake.js';
import { crearAccionCancelacionSIGINT } from '../lib/setup-sigint.js';
import { formatearResumenSetup } from '../lib/setup-summary.js';
import { ejecutarConTraduccion, type ResultadoHandler } from './comun.js';

// ---------------------------------------------------------------------------
// Tipos de args
// ---------------------------------------------------------------------------

const PROVEEDORES_VALIDOS_LITERAL = [
  'anthropic',
  'openai',
  'google',
  'nan',
  'ollama-cloud',
  'openrouter',
] as const;

const ProveedorSchema = z.enum(PROVEEDORES_VALIDOS_LITERAL);

// zod v4: `z.record(enum, ...)` exige todas las claves del enum
// presentes. Para mantener semántica "mapa parcial con keys cerradas",
// usamos `z.object({...todas: optional()}).strict()`. Mismo patrón que
// `proveedores` en `lib/profile.ts`.
const MapaApiKeysSchema = z
  .object({
    anthropic: z.string().min(1).optional(),
    openai: z.string().min(1).optional(),
    google: z.string().min(1).optional(),
    nan: z.string().min(1).optional(),
    'ollama-cloud': z.string().min(1).optional(),
    openrouter: z.string().min(1).optional(),
  })
  .strict();

const MapaModelosSchema = z
  .object({
    anthropic: z.string().min(1).optional(),
    openai: z.string().min(1).optional(),
    google: z.string().min(1).optional(),
    nan: z.string().min(1).optional(),
    'ollama-cloud': z.string().min(1).optional(),
    openrouter: z.string().min(1).optional(),
  })
  .strict();

const DatosNoInteractivosSchema = z
  .object({
    proveedores: z.array(ProveedorSchema),
    apiKeys: MapaApiKeysSchema,
    modelos: MapaModelosSchema,
    rutaPdfs: z.string().min(1).max(4096).optional(),
    guardarCredenciales: z.boolean(),
    activarCifrado: z.boolean(),
    passphrase: z.string().min(1).max(256).optional(),
    /**
     * Fase 10 B4 (TD-UX-NOMBRE-01). Si se pasa, se escribe como
     * `profile.yml.profesor.nombre`. Si se omite, se preserva el del
     * perfil previo o queda "Profesor" por defecto.
     */
    nombreProfesor: z.string().min(2).max(120).optional(),
  })
  .strict();

export type DatosNoInteractivos = z.infer<typeof DatosNoInteractivosSchema>;

export interface ArgsSetup {
  readonly noInteractivo?: boolean;
  readonly rutaPerfil?: string;
  readonly rutaCredenciales?: string;
  readonly datosNoInteractivo?: DatosNoInteractivos;
  readonly fabricaDescubridor?: FabricaDescubridor;
  readonly realizarHandshake?: CallbackHandshake;
  /**
   * Lector inyectado (tests). En CLI real se omite y el handler
   * construye uno con `crearLectorReadline()`. Solo aplica al modo
   * interactivo (`noInteractivo: false`).
   */
  readonly lectorPrompts?: LectorPrompts;
}

// ---------------------------------------------------------------------------
// Construcción de callbacks no interactivos
// ---------------------------------------------------------------------------

function construirCallbacksNoInteractivos(
  datos: DatosNoInteractivos,
  avisos: string[],
): CallbacksSetup {
  return {
    seleccionarProveedores: async () => datos.proveedores as ReadonlyArray<ProveedorWizard>,
    solicitarApiKey: async (p) => datos.apiKeys[p as ProveedorDescubribleLlm] ?? '',
    mostrarYElegirModelo: async (p) => datos.modelos[p as ProveedorDescubribleLlm] ?? '',
    solicitarRutaRaizPdfs: async () => datos.rutaPdfs,
    preguntarGuardarCredenciales: async () => datos.guardarCredenciales,
    preguntarCifrado: async (): Promise<RespuestaCifrado> => {
      if (datos.activarCifrado) {
        return datos.passphrase !== undefined
          ? { activar: true, passphrase: datos.passphrase }
          : { activar: true };
      }
      return { activar: false };
    },
    // Fase 10 B4 (TD-UX-NOMBRE-01): callback presente solo si el dato
    // está. Si está ausente, el orquestador respeta el comportamiento
    // previo (callback indefinido → preserva nombre previo o "Profesor").
    ...(datos.nombreProfesor !== undefined
      ? {
          solicitarNombreProfesor: async () => datos.nombreProfesor as string,
        }
      : {}),
    avisar: (m) => avisos.push(m),
  };
}

// ---------------------------------------------------------------------------
// Handler exportado
// ---------------------------------------------------------------------------

export async function ejecutarSetupHandler(
  args: ArgsSetup,
): Promise<ResultadoHandler<ResultadoSetup>> {
  return ejecutarConTraduccion(async () => {
    const esNoInteractivo = args.noInteractivo === true;
    const avisos: string[] = [];
    let callbacks: CallbacksSetup;
    let lectorACerrar: LectorPrompts | undefined;

    if (esNoInteractivo) {
      if (args.datosNoInteractivo === undefined) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.SLASH_ARG_INVALIDO,
          mensaje: 'En modo no interactivo se exige `datosNoInteractivo` con la configuración.',
          metadatos: { motivo: 'datos_no_interactivo_ausente' },
        });
      }
      const parsed = DatosNoInteractivosSchema.safeParse(args.datosNoInteractivo);
      if (!parsed.success) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.SLASH_ARG_INVALIDO,
          mensaje: 'Datos no interactivos del setup no validan el esquema.',
          metadatos: {
            errores: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          },
        });
      }
      const datos = parsed.data;
      callbacks = construirCallbacksNoInteractivos(datos, avisos);
    } else {
      // Fase 10 B1: modo interactivo cableado con `readline/promises`.
      // El lector se construye aquí y se cierra en `finally` para
      // evitar procesos zombi incluso ante excepciones.
      const lector = args.lectorPrompts ?? crearLectorReadline();
      lectorACerrar = lector;
      callbacks = construirCallbacksInteractivos({ lector, avisos });
    }

    // Handshake: si el caller inyecta `realizarHandshake`, se usa tal cual.
    // En su defecto, adaptamos `realizarHandshakePara` -- la factory real
    // de `lib/setup-handshake.ts` -- a la firma `(cfg, apiKey) => bool`
    // que espera `ejecutarSetup`.
    const handshakeAdaptado: CallbackHandshake =
      args.realizarHandshake !== undefined
        ? args.realizarHandshake
        : (cfg: ConfiguracionProveedorElegida, apiKey: string) => {
            const fn = verificarModeloPara(cfg.proveedor);
            return fn(apiKey, cfg.modeloDefault);
          };

    const opciones = {
      ...(args.rutaPerfil !== undefined ? { rutaPerfil: args.rutaPerfil } : {}),
      ...(args.rutaCredenciales !== undefined ? { rutaCredenciales: args.rutaCredenciales } : {}),
      ...(args.fabricaDescubridor !== undefined
        ? { fabricaDescubridor: args.fabricaDescubridor }
        : {}),
      realizarHandshake: handshakeAdaptado,
    };

    // Fase 10 B4 (TD-UX-CANCELACION-01): registra el handler SIGINT
    // si estamos en modo interactivo. Se desregistra en `finally` para
    // no afectar a otros usos del proceso.
    let handlerSIGINT: (() => void) | undefined;
    if (lectorACerrar !== undefined && args.rutaPerfil !== undefined) {
      handlerSIGINT = crearAccionCancelacionSIGINT({
        lector: lectorACerrar,
        dirPerfil: dirname(args.rutaPerfil),
      });
      process.once('SIGINT', handlerSIGINT);
    }

    try {
      const resultado = await ejecutarSetup(callbacks, opciones);
      // Fase 10 B4 (TD-UX-RESUMEN-01): tras éxito en modo interactivo,
      // imprime el resumen tabular. En modo no-interactivo lo omitimos:
      // el caller programático ya tiene `resultado` estructurado.
      if (!esNoInteractivo && resultado.perfilEscrito) {
        process.stdout.write(formatearResumenSetup(resultado));
      }
      return resultado;
    } finally {
      // Desregistra el handler SIGINT para que no permanezca activo
      // tras el flujo del setup. Es crítico para tests vitest que
      // ejecutan múltiples casos en el mismo proceso.
      if (handlerSIGINT !== undefined) {
        process.removeListener('SIGINT', handlerSIGINT);
      }
      // CRÍTICO: cierre del lector aunque haya excepción.
      // Evita procesos zombi del readline.
      if (lectorACerrar !== undefined) {
        try {
          lectorACerrar.close();
        } catch {
          // Cierre best-effort; nunca propagamos error de close().
        }
      }
    }
  });
}

export default ejecutarSetupHandler;
