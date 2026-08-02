/**
 * @module @uni-686f6c61/teacher/lib/setup
 *
 * Orquestador puro del wizard `/teacher:setup`. Cero I/O interactiva:
 * todas las preguntas al profesor pasan por callbacks deterministas
 * (`CallbacksSetup`). Esto hace los tests reproducibles sin tocar TTY
 * ni readline.
 *
 * Flujo:
 *
 *   1. Detectar perfil existente y, si lo hay, leerlo para fusionar
 *      después.
 *   2. Pedir al profesor qué proveedores quiere configurar.
 *   3. Por cada proveedor: API key -> descubridor -> elección de
 *      modelo. Si el descubridor falla, advertencia y siguiente.
 *   4. Pedir carpeta PDFs raíz (opcional) y validar acceso.
 *   5. Pedir si quiere cifrado en reposo y validar passphrase fuerte.
 *   6. Pedir si quiere persistir credenciales.
 *   7. Handshake opcional (callback inyectable) contra el primer
 *      proveedor configurado.
 *   8. Escribir `profile.yml` atómicamente y, si procede,
 *      `credentials.env` con permisos 0o600.
 *
 * Las llamadas HTTP de los descubridores se inyectan a través de
 * `OpcionesSetup.fabricaDescubridor`: por defecto se usa el factory
 * real de `@uni-686f6c61/teacher-llm-router`. Para tests, el caller
 * inyecta una fábrica mock determinista.
 *
 */

import { accessSync, constants, statSync } from 'node:fs';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import {
  capacidadesPorCatalogo,
  combinarCapacidades,
  crearDescubridor,
  type DescubridorModelos,
  type ModeloDescubierto,
  type ProveedorDescubribleLlm,
} from '@uni-686f6c61/teacher-llm-router';
import { indicadorProgreso } from './cli-prompts.js';
import { traducir } from './i18n-errors.js';
import {
  type CifradoReposo,
  escribirCredencialesAtomico,
  escribirPerfilAtomico,
  existePerfil,
  leerPerfil,
  obtenerRutaCredenciales,
  obtenerRutaPerfil,
  type PerfilGlobal,
} from './profile.js';
import type { ResultadoVerificacionModelo } from './setup-handshake.js';

// ---------------------------------------------------------------------------
// Tipos públicos
// ---------------------------------------------------------------------------

/** Alias para claridad léxica: los proveedores que el wizard puede gestionar. */
export type ProveedorWizard = ProveedorDescubribleLlm;

/**
 * Resultado del callback `preguntarCifrado()`. Si `activar=true`, se
 * exige `passphrase` válida (longitud >= 16 y al menos 3 de las 4
 * clases). Si la passphrase no cumple, `ejecutarSetup` lanza
 * `KB_SETUP_CIFRADO_PASSPHRASE_DEBIL` con `metadatos.faltan`.
 */
export interface RespuestaCifrado {
  readonly activar: boolean;
  readonly passphrase?: string;
}

/** Configuración acumulada para un proveedor tras validar API key y elegir modelo. */
export interface ConfiguracionProveedorElegida {
  readonly proveedor: ProveedorWizard;
  readonly modeloDefault: string;
  readonly envVarClave: string;
  readonly baseUrl?: string;
}

/**
 * Conjunto de callbacks que el handler CLI debe proveer. Cada uno
 * abstrae una interacción con el profesor.
 */
export interface CallbacksSetup {
  /** Devuelve la lista (posiblemente vacía) de proveedores que el profesor quiere configurar. */
  readonly seleccionarProveedores: (
    proveedoresDisponibles: ReadonlyArray<ProveedorWizard>,
  ) => Promise<ReadonlyArray<ProveedorWizard>>;
  /** Solicita la API key para un proveedor concreto. */
  readonly solicitarApiKey: (proveedor: ProveedorWizard) => Promise<string>;
  /** Muestra los modelos descubiertos y devuelve el id del modelo elegido. */
  readonly mostrarYElegirModelo: (
    proveedor: ProveedorWizard,
    modelos: ReadonlyArray<ModeloDescubierto>,
  ) => Promise<string>;
  /** Pide ruta raíz para los PDFs. `undefined` = saltar. */
  readonly solicitarRutaRaizPdfs: () => Promise<string | undefined>;
  /** Pregunta si persistir las credenciales en credentials.env. */
  readonly preguntarGuardarCredenciales: () => Promise<boolean>;
  /** Pregunta si activar cifrado en reposo y la passphrase asociada. */
  readonly preguntarCifrado: () => Promise<RespuestaCifrado>;
  /**
   * Fase 10 B4 (cierre TD-UX-NOMBRE-01): solicita el nombre del
   * profesor que se escribirá en `profile.yml.profesor.nombre`. Si se
   * pasa `nombreActual`, el callback puede ofrecer "mantener" como
   * defecto. **Opcional**: si está ausente, el comportamiento previo
   * se preserva (queda `"Profesor"` por defecto en perfiles nuevos).
   */
  readonly solicitarNombreProfesor?: (nombreActual: string | undefined) => Promise<string>;
  /**
   * Fase 10 B4 (cierre TD-UX-NO-PROV-01): cuando el bucle de
   * selección termina con 0 proveedores configurados, el wizard
   * llama a este callback para preguntar si reintentar. Si no se
   * proporciona, el wizard NO reintenta (comportamiento previo).
   *
   * @param intento  Número del intento que acaba de fallar (1..N).
   * @returns `true` para volver a `seleccionarProveedores`, `false`
   *   para abortar con `KB_SETUP_NINGUN_PROVEEDOR_CONFIGURADO`.
   */
  readonly preguntarReintentarSeleccion?: (intento: number) => Promise<boolean>;
  /** Canal para warnings y notas no bloqueantes. */
  readonly avisar: (mensaje: string) => void;
}

/**
 * Fábrica de descubridores inyectable. Por defecto delega en el factory
 * real de `@uni-686f6c61/teacher-llm-router`. Los tests pasan una fábrica
 * mock determinista para evitar tráfico real.
 */
export type FabricaDescubridor = (proveedor: ProveedorWizard) => DescubridorModelos;

/**
 * Callback opcional del handshake LLM. Si se pasa, se ejecuta tras
 * configurar al menos un proveedor con éxito. Si no se pasa, el
 * handshake se omite y `handshakeOk` queda `false` con advertencia
 * informativa.
 */
export type CallbackHandshake = (
  cfg: ConfiguracionProveedorElegida,
  apiKey: string,
) => Promise<boolean | ResultadoVerificacionModelo>;

/** Opciones del orquestador, todas inyectables para tests. */
export interface OpcionesSetup {
  /** Override de la ruta de profile.yml. Si no se pasa, usa XDG_CONFIG_HOME. */
  readonly rutaPerfil?: string;
  /** Override de la ruta de credentials.env. Si no se pasa, se deriva de rutaPerfil. */
  readonly rutaCredenciales?: string;
  /** Fábrica de descubridores; por defecto la factory real. */
  readonly fabricaDescubridor?: FabricaDescubridor;
  /** Callback de handshake LLM; si se omite, el handshake no se ejecuta. */
  readonly realizarHandshake?: CallbackHandshake;
  /**
   * Umbral en ms antes de emitir "Consultando modelos de <proveedor>..."
   * desde el helper `indicadorProgreso` (B3, cierre TD-UX-PROGRESO-01).
   * Por debajo del umbral no se emite nada (UX limpia). Defecto 2000.
   */
  readonly umbralProgresoMs?: number;
}

/** Resultado final del orquestador. */
export interface ResultadoSetup {
  readonly perfilEscrito: boolean;
  readonly credencialesGuardadas: boolean;
  readonly rutaPdfsConfigurada: boolean;
  /**
   * Fase 10 B4 (TD-UX-RESUMEN-01): ruta absoluta de la carpeta de
   * PDFs si fue configurada, para que el resumen final pueda
   * mostrarla. Solo está presente si `rutaPdfsConfigurada === true`.
   */
  readonly rutaPdfsResuelta?: string;
  readonly cifradoActivado: boolean;
  readonly handshakeOk: boolean;
  readonly verificacionModelo?: ResultadoVerificacionModelo;
  readonly proveedoresConfigurados: ReadonlyArray<ConfiguracionProveedorElegida>;
  readonly advertencias: ReadonlyArray<string>;
}

// ---------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------

const PROVEEDORES_DISPONIBLES: ReadonlyArray<ProveedorWizard> = [
  'nan',
  'anthropic',
  'openai',
  'google',
  'ollama-cloud',
  'openrouter',
];

const ENV_VAR_POR_PROVEEDOR: Readonly<Record<ProveedorWizard, string>> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  // Fase 10 B5 (TD-CRED-01 CERRADA): `GOOGLE_API_KEY` es la canónica
  // en todo el repo. El nombre `GEMINI_API_KEY` se reconoce como
  // fallback en `discovery/google.ts` y `drivers/vision-google.ts`
  // con advertencia explícita de renombrado.
  google: 'GOOGLE_API_KEY',
  nan: 'NAN_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  'ollama-cloud': 'OLLAMA_API_KEY',
};

const BASE_URL_POR_PROVEEDOR: Partial<Record<ProveedorWizard, string>> = {
  nan: 'https://api.nan.builders/v1',
};

const LONGITUD_MINIMA_PASSPHRASE = 16;
const LONGITUD_MINIMA_API_KEY = 8;

// ---------------------------------------------------------------------------
// Validación de passphrase
// ---------------------------------------------------------------------------

type ClasePassphrase = 'minuscula' | 'mayuscula' | 'digito' | 'simbolo';

function clasesPresentes(passphrase: string): ReadonlySet<ClasePassphrase> {
  const clases = new Set<ClasePassphrase>();
  if (/[a-z]/.test(passphrase)) clases.add('minuscula');
  if (/[A-Z]/.test(passphrase)) clases.add('mayuscula');
  if (/[0-9]/.test(passphrase)) clases.add('digito');
  if (/[^a-zA-Z0-9]/.test(passphrase)) clases.add('simbolo');
  return clases;
}

function exigirPassphraseFuerte(passphrase: string): void {
  const faltan: ClasePassphrase[] = [];
  const presentes = clasesPresentes(passphrase);
  const todas: ReadonlyArray<ClasePassphrase> = ['minuscula', 'mayuscula', 'digito', 'simbolo'];
  for (const clase of todas) {
    if (!presentes.has(clase)) faltan.push(clase);
  }
  const longitudOk = passphrase.length >= LONGITUD_MINIMA_PASSPHRASE;
  const clasesOk = presentes.size >= 3;
  if (longitudOk && clasesOk) return;
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.KB_SETUP_CIFRADO_PASSPHRASE_DEBIL,
    mensaje:
      `La passphrase no cumple los mínimos: longitud >= ${String(LONGITUD_MINIMA_PASSPHRASE)} ` +
      'y al menos 3 de 4 clases (minúscula, mayúscula, dígito, símbolo).',
    metadatos: {
      longitud: passphrase.length,
      longitudMinima: LONGITUD_MINIMA_PASSPHRASE,
      faltan,
      clasesPresentes: Array.from(presentes),
    },
  });
}

// ---------------------------------------------------------------------------
// Validación de ruta PDFs
// ---------------------------------------------------------------------------

function rutaPdfsAccesible(ruta: string): { readonly ok: boolean; readonly motivo?: string } {
  let stat: ReturnType<typeof statSync>;
  try {
    stat = statSync(ruta);
  } catch {
    return { ok: false, motivo: 'no_existe' };
  }
  if (!stat.isDirectory()) {
    return { ok: false, motivo: 'no_es_directorio' };
  }
  try {
    accessSync(ruta, constants.R_OK | constants.X_OK);
  } catch {
    return { ok: false, motivo: 'sin_permiso_lectura' };
  }
  return { ok: true };
}

function normalizarVerificacionModelo(
  resultado: boolean | ResultadoVerificacionModelo,
): ResultadoVerificacionModelo {
  if (typeof resultado === 'boolean') {
    return {
      ok: resultado,
      documentoOk: resultado,
      imagenOk: resultado,
      detalle: 'callback_booleano_compatibilidad',
    };
  }
  return resultado;
}

// ---------------------------------------------------------------------------
// Fase 10: filtrado multimodal obligatorio (bloque A3)
// ---------------------------------------------------------------------------

/**
 * Devuelve los modelos con `capabilities.vision === true`, resolviendo
 * el catálogo estático cuando el descubridor no haya entregado
 * capabilities. Los modelos cuya vision queda `undefined` tras
 * combinar ambas fuentes se descartan (la fase 10 exige certeza
 * sobre la capacidad multimodal).
 */
function filtrarMultimodales(
  proveedor: ProveedorDescubribleLlm,
  modelos: ReadonlyArray<ModeloDescubierto>,
): ReadonlyArray<ModeloDescubierto> {
  const out: ModeloDescubierto[] = [];
  for (const m of modelos) {
    const capsEndpoint = m.capabilities;
    const capsCatalogo = capacidadesPorCatalogo(proveedor, m.id);
    const { capabilities } = combinarCapacidades(capsEndpoint, capsCatalogo);
    if (capabilities?.vision === true) {
      // Adjuntamos capabilities finales al modelo si no las traía,
      // para que el callback pueda inspeccionarlas (paginación,
      // descripción, etc., en B2).
      const enriquecido: ModeloDescubierto =
        capsEndpoint === undefined && capabilities !== undefined ? { ...m, capabilities } : m;
      out.push(enriquecido);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Helpers de perfil
// ---------------------------------------------------------------------------

function resolverRutas(opciones: OpcionesSetup): {
  readonly rutaPerfil: string;
  readonly rutaCredenciales: string;
} {
  const rutaPerfil = opciones.rutaPerfil ?? obtenerRutaPerfil();
  const rutaCredenciales = opciones.rutaCredenciales ?? obtenerRutaCredenciales(rutaPerfil);
  return { rutaPerfil, rutaCredenciales };
}

function leerPerfilSiExiste(rutaPerfil: string): PerfilGlobal | undefined {
  if (!existePerfil(rutaPerfil)) return undefined;
  try {
    return leerPerfil(rutaPerfil);
  } catch {
    // Si el perfil existe pero está corrupto, lo tratamos como "no
    // existe" y dejamos que el wizard lo sobrescriba. El llamante recibe
    // una advertencia.
    return undefined;
  }
}

function construirPerfilFinal(
  proveedoresElegidos: ReadonlyArray<ConfiguracionProveedorElegida>,
  rutaPdfsValida: string | undefined,
  cifrado: CifradoReposo,
  perfilPrevio: PerfilGlobal | undefined,
  nombreProfesor: string | undefined,
): PerfilGlobal {
  // Fusión de proveedores: arranca del previo y aplica los recién
  // configurados encima. `exactOptionalPropertyTypes` exige que sólo
  // asignemos claves cuyo valor no sea `undefined`.
  const mapaProv: PerfilGlobal['proveedores'] = {};
  if (perfilPrevio?.proveedores !== undefined) {
    for (const clave of Object.keys(perfilPrevio.proveedores) as ReadonlyArray<
      keyof PerfilGlobal['proveedores']
    >) {
      const prov = perfilPrevio.proveedores[clave];
      if (prov !== undefined) {
        mapaProv[clave] = prov;
      }
    }
  }
  for (const cfg of proveedoresElegidos) {
    mapaProv[cfg.proveedor] = {
      activo: true,
      modelo_default: cfg.modeloDefault,
      env_var_clave: cfg.envVarClave,
      ...(cfg.baseUrl !== undefined ? { base_url: cfg.baseUrl } : {}),
    };
  }
  // Fase 10 B4 (TD-UX-NOMBRE-01): el `nombreProfesor` recién capturado
  // tiene prioridad sobre el del perfil previo. Si no se ha capturado
  // (callback ausente), se preserva el del perfil previo, o defecto
  // "Profesor" en perfiles nuevos.
  const profesorBase = perfilPrevio?.profesor ?? { nombre: 'Profesor', idioma: 'es-ES' as const };
  const profesorFinal =
    nombreProfesor !== undefined && nombreProfesor.length > 0
      ? { ...profesorBase, nombre: nombreProfesor }
      : profesorBase;
  const perfil: PerfilGlobal = {
    version: 1,
    profesor: profesorFinal,
    ...(rutaPdfsValida !== undefined ? { pdfs: { raiz: rutaPdfsValida } } : {}),
    proveedores: mapaProv,
    cifrado_reposo: cifrado,
  };
  return perfil;
}

// ---------------------------------------------------------------------------
// Entrypoint
// ---------------------------------------------------------------------------

export async function ejecutarSetup(
  callbacks: CallbacksSetup,
  opciones: OpcionesSetup = {},
): Promise<ResultadoSetup> {
  const advertencias: string[] = [];
  const { rutaPerfil, rutaCredenciales } = resolverRutas(opciones);
  const perfilPrevio = leerPerfilSiExiste(rutaPerfil);
  const fabrica: FabricaDescubridor = opciones.fabricaDescubridor ?? crearDescubridor;

  // -------------------------------------------------------------------------
  // Pasos 1 + 2 envueltos en bucle de reintentos (fase 10 B4, cierre
  // TD-UX-NO-PROV-01). Si tras una iteración no hay ningún proveedor
  // configurado, se pregunta al usuario si reintentar (callback
  // `preguntarReintentarSeleccion`). Máximo MAX_REINTENTOS_NO_PROV = 2.
  // Si el callback no está cableado, el wizard NO reintenta
  // (comportamiento previo retrocompat).
  // -------------------------------------------------------------------------
  const MAX_REINTENTOS_NO_PROV = 2;
  const configurados: ConfiguracionProveedorElegida[] = [];
  const apiKeysPorEnvVar: Record<string, string> = {};
  let intentoSeleccion = 0;
  let proveedoresElegidos: ReadonlyArray<ProveedorWizard> = [];
  while (true) {
    intentoSeleccion++;
    proveedoresElegidos = await callbacks.seleccionarProveedores(PROVEEDORES_DISPONIBLES);
    if (proveedoresElegidos.length === 0) {
      advertencias.push('Ningún proveedor seleccionado en este intento.');
    }
    for (const proveedor of proveedoresElegidos) {
      const apiKey = await callbacks.solicitarApiKey(proveedor);
      if (apiKey.length === 0) {
        advertencias.push(
          `Proveedor "${proveedor}": API key vacía. Se omite. Vuelve a ejecutar el wizard cuando la tengas.`,
        );
        continue;
      }
      if (apiKey.length < LONGITUD_MINIMA_API_KEY) {
        advertencias.push(
          `Proveedor "${proveedor}": API key sospechosamente corta (longitud ${String(apiKey.length)}). Se omite.`,
        );
        continue;
      }
      if (/\s/.test(apiKey)) {
        advertencias.push(`Proveedor "${proveedor}": API key contiene espacios. Se omite.`);
        continue;
      }
      const descubridor = fabrica(proveedor);
      let modelos: ReadonlyArray<ModeloDescubierto> = [];
      try {
        // Fase 10 B3: indicadorProgreso envuelve `descubridor.listar`.
        // Si la llamada dura menos del umbral (defecto 2000 ms), no emite
        // ruido. Si supera el umbral, emite "Consultando modelos de
        // <proveedor>..." y un punto adicional cada segundo. El sumidero
        // es `callbacks.avisar` para que aparezca también en el log de
        // advertencias del wizard.
        const resultado = await indicadorProgreso({
          mensaje: `Consultando modelos de ${proveedor}`,
          umbralMs: opciones.umbralProgresoMs ?? 2000,
          escribir: callbacks.avisar,
          operacion: () => descubridor.listar(apiKey),
        });
        modelos = resultado.modelos;
      } catch (e: unknown) {
        const detalle = e instanceof ErrorTipado ? `${e.codigo}: ${e.message}` : 'desconocido';
        advertencias.push(`Descubrimiento falló para "${proveedor}" (${detalle}). Se omite.`);
        continue;
      }
      if (modelos.length === 0) {
        advertencias.push(`Descubrimiento para "${proveedor}" devolvió 0 modelos. Se omite.`);
        continue;
      }
      // Fase 10: filtrado multimodal obligatorio. El wizard solo admite
      // modelos con `capabilities.vision === true` para alimentar la
      // ingesta multimodal. Si el descubridor no entregó capabilities,
      // se enriquece desde el catálogo estático verificado (ADR-043).
      const modelosMultimodales = filtrarMultimodales(proveedor, modelos);
      if (modelosMultimodales.length === 0) {
        advertencias.push(
          `${CODIGOS_ERROR.KB_SETUP_PROVEEDOR_SIN_MODELO_MULTIMODAL}: ` +
            `el proveedor "${proveedor}" no expone ningún modelo multimodal disponible ` +
            `(modelos descartados: ${String(modelos.length)}). Se omite.`,
        );
        continue;
      }
      const modeloElegido = await callbacks.mostrarYElegirModelo(proveedor, modelosMultimodales);
      if (modeloElegido.length === 0) {
        advertencias.push(`Proveedor "${proveedor}": no se eligió modelo. Se omite.`);
        continue;
      }
      const envVar = ENV_VAR_POR_PROVEEDOR[proveedor];
      const baseUrl = BASE_URL_POR_PROVEEDOR[proveedor];
      configurados.push({
        proveedor,
        modeloDefault: modeloElegido,
        envVarClave: envVar,
        ...(baseUrl !== undefined ? { baseUrl } : {}),
      });
      apiKeysPorEnvVar[envVar] = apiKey;
    }

    // Cierre del bucle: ¿conseguimos al menos un proveedor configurado?
    if (configurados.length > 0) break;
    // 0 proveedores en este intento. ¿Podemos reintentar?
    if (
      callbacks.preguntarReintentarSeleccion !== undefined &&
      intentoSeleccion < MAX_REINTENTOS_NO_PROV
    ) {
      const reintentar = await callbacks.preguntarReintentarSeleccion(intentoSeleccion);
      if (reintentar) continue;
    }
    // No reintenta o reintento agotado: abortamos con advertencia que
    // incluye el código tipado para que el CLI lo formatee como error.
    advertencias.push(
      `${CODIGOS_ERROR.KB_SETUP_NINGUN_PROVEEDOR_CONFIGURADO}: ` +
        'No se ha configurado ningún proveedor LLM. El perfil no se ha modificado.',
    );
    return {
      perfilEscrito: false,
      credencialesGuardadas: false,
      rutaPdfsConfigurada: false,
      cifradoActivado: false,
      handshakeOk: false,
      proveedoresConfigurados: [],
      advertencias,
    };
  }

  // -------------------------------------------------------------------------
  // Paso 3: carpeta PDFs raíz (opcional).
  // -------------------------------------------------------------------------
  let rutaPdfsValida: string | undefined;
  const rutaPdfsCandidata = await callbacks.solicitarRutaRaizPdfs();
  if (rutaPdfsCandidata !== undefined && rutaPdfsCandidata.length > 0) {
    const veredicto = rutaPdfsAccesible(rutaPdfsCandidata);
    if (veredicto.ok) {
      rutaPdfsValida = rutaPdfsCandidata;
    } else {
      advertencias.push(
        `Carpeta PDFs "${rutaPdfsCandidata}" no accesible (${veredicto.motivo ?? 'desconocido'}). Se omite del perfil.`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // Paso 4: cifrado en reposo (opcional).
  // -------------------------------------------------------------------------
  const respuestaCifrado = await callbacks.preguntarCifrado();
  let cifrado: CifradoReposo = { activado: false };
  if (respuestaCifrado.activar) {
    if (respuestaCifrado.passphrase === undefined || respuestaCifrado.passphrase.length === 0) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_SETUP_CIFRADO_PASSPHRASE_DEBIL,
        mensaje: 'Se solicitó activar cifrado pero no se proporcionó passphrase.',
        metadatos: { motivo: 'passphrase_ausente' },
      });
    }
    exigirPassphraseFuerte(respuestaCifrado.passphrase);
    cifrado = { activado: true };
    // Nota: la derivación efectiva de la clave (scrypt + HKDF) la hace
    // `keystore.ts` en `@uni-686f6c61/teacher-kb` cuando se inicializa la
    // primera asignatura. El wizard sólo registra la intención.
  }

  // -------------------------------------------------------------------------
  // Paso 5: guardar credenciales (opcional) -- HA-04 ux-review.
  // Pedimos la decisión de guardar credenciales ANTES del handshake:
  // si el handshake falla, las credenciales ya están en disco listas
  // para reintentar sin re-introducirlas.
  // -------------------------------------------------------------------------
  let credencialesGuardadas = false;
  const guardarCreds = await callbacks.preguntarGuardarCredenciales();
  if (guardarCreds) {
    try {
      escribirCredencialesAtomico(rutaCredenciales, apiKeysPorEnvVar);
      credencialesGuardadas = true;
    } catch (e: unknown) {
      const detalle = e instanceof Error ? e.message : 'desconocido';
      advertencias.push(
        `No se pudieron guardar las credenciales en disco (${detalle}). Tendrás que exportarlas como env vars al usar Pi.`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // Paso 6: handshake opcional contra el primer proveedor configurado.
  // H-07 ux-review: el aviso de fallo usa el mensaje traducido del
  // catálogo i18n (`KB_SETUP_HANDSHAKE_FALLIDO`) en lugar de texto libre.
  // El detalle técnico viaja como advertencia separada.
  // -------------------------------------------------------------------------
  let handshakeOk = false;
  let verificacionModelo: ResultadoVerificacionModelo | undefined;
  if (opciones.realizarHandshake !== undefined && configurados.length > 0) {
    const primerCfg = configurados[0];
    if (primerCfg === undefined) {
      // imposible (longitud > 0), pero satisface noUncheckedIndexedAccess
      handshakeOk = false;
    } else {
      const apiKeyPrimer = apiKeysPorEnvVar[primerCfg.envVarClave];
      if (apiKeyPrimer === undefined) {
        advertencias.push(
          'Verificación de conexión omitida: clave de API no disponible en memoria.',
        );
      } else {
        try {
          // Fase 10 B3: el handshake también se envuelve con
          // `indicadorProgreso`. El callback de handshake puede tardar
          // varios segundos en proveedores frontier reales (cold start
          // de SDK, latencia de red).
          const handshakeFn = opciones.realizarHandshake;
          const verificacionRaw = await indicadorProgreso({
            mensaje: `Verificando conexión con ${primerCfg.proveedor}`,
            umbralMs: opciones.umbralProgresoMs ?? 2000,
            escribir: callbacks.avisar,
            operacion: () => Promise.resolve(handshakeFn(primerCfg, apiKeyPrimer)),
          });
          verificacionModelo = normalizarVerificacionModelo(verificacionRaw);
          handshakeOk = verificacionModelo.ok;
          if (!handshakeOk) {
            const traduccion = traducir(CODIGOS_ERROR.KB_SETUP_HANDSHAKE_FALLIDO);
            advertencias.push(`${traduccion.mensaje} ${traduccion.accion}`);
            if (!verificacionModelo.documentoOk) {
              advertencias.push(
                'Verificación de modelo fallida: no superó la prueba de lectura de fragmento/documento.',
              );
            }
            if (!verificacionModelo.imagenOk) {
              advertencias.push(
                'Verificación de modelo fallida: no superó la prueba de imagen multimodal.',
              );
            }
            if (verificacionModelo.detalle !== undefined) {
              advertencias.push(`Detalle de verificación: ${verificacionModelo.detalle}`);
            }
          }
        } catch (e: unknown) {
          const traduccion = traducir(CODIGOS_ERROR.KB_SETUP_HANDSHAKE_FALLIDO);
          advertencias.push(`${traduccion.mensaje} ${traduccion.accion}`);
          // Detalle técnico separado (sin filtrar la API key porque el
          // mensaje del error puede contenerla si el SDK la vuelca).
          const causaTipo = e instanceof Error ? e.constructor.name : 'desconocido';
          advertencias.push(`(detalle técnico interno: causaTipo=${causaTipo})`);
          handshakeOk = false;
        }
      }
    }
  } else if (configurados.length > 0) {
    advertencias.push(
      'Verificación de conexión omitida (sin función de comprobación proporcionada). El perfil se guardará sin esta verificación adicional.',
    );
  }

  // -------------------------------------------------------------------------
  // Paso 6b: nombre del profesor (fase 10 B4, cierre TD-UX-NOMBRE-01).
  // Si el callback NO está cableado, mantenemos el comportamiento
  // previo (queda "Profesor" en perfiles nuevos, se preserva el del
  // perfil previo si existe).
  // -------------------------------------------------------------------------
  let nombreProfesor: string | undefined;
  if (callbacks.solicitarNombreProfesor !== undefined) {
    try {
      const respuesta = await callbacks.solicitarNombreProfesor(perfilPrevio?.profesor.nombre);
      if (respuesta.trim().length > 0) {
        nombreProfesor = respuesta.trim();
      }
    } catch {
      // Si el callback lanza, no bloqueamos el wizard; queda el nombre
      // anterior (o "Profesor") como en el comportamiento previo.
    }
  }

  // -------------------------------------------------------------------------
  // Paso 7: escribir profile.yml atómicamente.
  // -------------------------------------------------------------------------
  const perfilFinal = construirPerfilFinal(
    configurados,
    rutaPdfsValida,
    cifrado,
    perfilPrevio,
    nombreProfesor,
  );
  escribirPerfilAtomico(rutaPerfil, perfilFinal);

  return {
    perfilEscrito: true,
    credencialesGuardadas,
    rutaPdfsConfigurada: rutaPdfsValida !== undefined,
    ...(rutaPdfsValida !== undefined ? { rutaPdfsResuelta: rutaPdfsValida } : {}),
    cifradoActivado: cifrado.activado,
    handshakeOk,
    ...(verificacionModelo !== undefined ? { verificacionModelo } : {}),
    proveedoresConfigurados: configurados,
    advertencias,
  };
}
