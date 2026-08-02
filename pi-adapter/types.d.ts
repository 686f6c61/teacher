/**
 * Module shims para los imports dinámicos del adaptador.
 *
 * Pi resuelve `__PROJECT_ROOT__/...` en tiempo de instalación (el script
 * `install-local.sh` reemplaza el placeholder por la ruta absoluta del
 * repo). TypeScript no puede resolver el placeholder; estos shims dan
 * un tipo `any` para que el typecheck pase sin perder la validación de
 * los helpers locales (`parse-args.ts`, lógica pura de
 * `dependencias-reales.ts`).
 *
 * El typecheck con tipos REALES de los paquetes se haría con un
 * tsconfig que declarara los paths a `../packages/<pkg>/dist/...`,
 * pero eso requiere que los paquetes estén construidos antes del
 * typecheck. Para CI / dev rápido este shim es suficiente.
 */

declare module '__PROJECT_ROOT__/packages/teacher-kb/dist/ingest/orchestrator.js' {
  export function dispatchIngesta(args: unknown): Promise<{ tipo: string; texto: string }>;
}

declare module '__PROJECT_ROOT__/packages/teacher-kb/dist/ingest/fingerprint.js' {
  export function fingerprintBinario(bytes: Uint8Array): string;
  export function fingerprintTextoNormalizado(texto: string): string;
}

declare module '__PROJECT_ROOT__/packages/teacher-kb/dist/ingest/idempotencia.js' {
  export function yaIngerida(store: unknown, fingerprint: string): boolean;
}

declare module '__PROJECT_ROOT__/packages/teacher-kb/dist/chunk/semantic.js' {
  export function chunkearTexto(
    texto: string,
    opciones: { tamanoObjetivo: number; overlap: number },
  ): ReadonlyArray<{
    chunkIdx: number;
    content: string;
    contentType: string;
    sectionPath: string;
    fingerprint: string;
  }>;
}

declare module '__PROJECT_ROOT__/packages/teacher-kb/dist/store/db.js' {
  export interface ConexionMinima {
    prepare(sql: string): {
      all(...params: unknown[]): ReadonlyArray<unknown>;
      get(...params: unknown[]): unknown;
      run(...params: unknown[]): unknown;
    };
    transaction<T>(fn: () => T): () => T;
  }
  export interface Store {
    conexion(): ConexionMinima;
    dimEmbeddings(): number;
    cerrar(): void;
  }
  export function abrirStore(opciones: { ruta: string; dimEmbeddings: number }): Store;
}

declare module '__PROJECT_ROOT__/packages/teacher-kb/dist/store/sources.js' {
  export function insertarSource(store: unknown, reg: unknown): void;
}

declare module '__PROJECT_ROOT__/packages/teacher-kb/dist/store/chunks.js' {
  export function insertarChunk(store: unknown, chunk: unknown): void;
}

declare module '__PROJECT_ROOT__/packages/teacher-kb/dist/store/calendar.js' {
  export function upsertSesion(store: unknown, sesion: unknown): void;
  export function listarSesiones(store: unknown): ReadonlyArray<unknown>;
}

declare module '__PROJECT_ROOT__/packages/teacher-kb/dist/store/listar-chunks-asignatura.js' {
  export function listarChunksAsignatura(
    conexion: unknown,
    asignaturaId: string,
    opciones: { maxChunks?: number; soloValidados?: boolean },
  ): ReadonlyArray<{ id: string; texto: string; pagina?: number; temaSugerido?: string }>;
}

declare module '__PROJECT_ROOT__/packages/teacher-kb/dist/calendar/yaml.js' {
  export function parsearCalendarioYaml(buffer: Buffer): ReadonlyArray<unknown>;
  export function emitirCalendarioYaml(sesiones: ReadonlyArray<unknown>): string;
}

declare module '__PROJECT_ROOT__/packages/teacher-kb/dist/calendar/binding.js' {
  export function aplicarBinding(
    sesiones: ReadonlyArray<unknown>,
    store: unknown,
  ): { bindingsInsertados: number; sesionesAfectadas: number };
}

declare module '__PROJECT_ROOT__/packages/teacher-kb/dist/calendar/ical.js' {
  export function exportarIcal(sesiones: ReadonlyArray<unknown>): string;
}

declare module '__PROJECT_ROOT__/packages/teacher-kb/dist/calendar/gaps.js' {
  export function detectarHuecos(
    store: unknown,
    umbrales?: unknown,
  ): {
    temasSinSesion: ReadonlyArray<unknown>;
    sesionesSinTema: ReadonlyArray<unknown>;
    temasSubrepresentados: ReadonlyArray<unknown>;
  };
}

declare module '__PROJECT_ROOT__/packages/teacher-kb/dist/embed/batch.js' {
  export function indexarLote(
    store: unknown,
    router: unknown,
    chunks: ReadonlyArray<unknown>,
  ): Promise<{ indexados: number; familia: string; modelo?: string; dim?: number }>;
}

declare module '__PROJECT_ROOT__/packages/teacher-kb/dist/api.js' {
  export function verificarArtefacto(opciones: unknown): Promise<{
    totalVerificaciones?: number;
    fallidas?: number;
  }>;
}

declare module '__PROJECT_ROOT__/packages/teacher-kb/dist/validate/apply.js' {
  export function aplicarAcciones(opciones: unknown): Promise<{
    temasValidados: ReadonlyArray<string>;
    taxonomiaValidada: boolean;
  }>;
}

declare module '__PROJECT_ROOT__/packages/teacher-kb/dist/validate/actions.js' {
  export const DecisionTaxonomiaSchema: {
    parse(input: unknown): unknown;
  };
}

declare module '__PROJECT_ROOT__/packages/teacher-embeddings-router/dist/index.js' {
  export function crearEmbeddingsRouter(opciones: {
    asignaturaId: string;
    backendTexto: string;
    backendCodigo?: string;
    mock?: boolean;
  }): unknown;
}

declare module '__PROJECT_ROOT__/packages/teacher-bibliography/dist/api.js' {
  export function generarBibliografia(
    temaId: string,
    store: unknown,
  ): Promise<ReadonlyArray<string>>;
  export function verificarReferencia(
    entrada: { doi?: string; arxivId?: string; isbn?: string },
    opciones: { store: unknown },
  ): Promise<{ encontrada: boolean; fuente?: string }>;
}

declare module '__PROJECT_ROOT__/packages/teacher/dist/lib/llm-runtime.js' {
  export interface DriverChat {
    chat(args: {
      mensajes: ReadonlyArray<{ rol: 'system' | 'user' | 'assistant'; contenido: string }>;
      modelo: string;
      temperatura?: number;
      maxTokens?: number;
    }): Promise<{
      texto: string;
      tokensEntrada?: number;
      tokensSalida?: number;
      modeloUsado?: string;
      proveedor?: string;
    }>;
  }
  export function crearDriverLlmDesdePerfil(args: { rutaPerfil: string }): {
    driver: DriverChat;
    modelo: string;
    proveedor: string;
  };
}

declare module '__PROJECT_ROOT__/packages/teacher/dist/lib/profile.js' {
  export function obtenerRutaPerfil(): string;
}

declare module '__PROJECT_ROOT__/packages/teacher/dist/commands/index.js' {
  export const HANDLERS: Map<string, unknown>;
  export function obtenerHandler(
    nombre: string,
  ): (
    args: Readonly<Record<string, unknown>>,
    deps: unknown,
  ) => Promise<{ exitCode: number; mensajeUsuario?: string }>;
}

declare module '__PROJECT_ROOT__/packages/teacher/dist/lib/workflows-schema.js' {
  export const NOMBRES_COMANDO_VALIDOS: ReadonlyArray<string>;
}

interface ExtensionAPI {
  registerCommand(
    nombre: string,
    descriptor: {
      readonly description: string;
      readonly handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> | void;
    },
  ): void;
}

interface ExtensionCommandContext {
  readonly ui: {
    notify(mensaje: string, tipo?: 'info' | 'success' | 'warning' | 'error'): void;
  };
}
