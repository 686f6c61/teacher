# API reference — @uni-686f6c61/core

Paquete raíz del DAG. No tiene dependencias internas; todo el monorepo depende de él y
solo de él para los símbolos compartidos.

---

## Índice

1. [Tipos del dominio](#1-tipos-del-dominio)
2. [Tipos de plataforma (LLM)](#2-tipos-de-plataforma-llm)
3. [Schema Zod y carga de configuración](#3-schema-zod-y-carga-de-configuración)
4. [Event bus tipado](#4-event-bus-tipado)
5. [Códigos de error y ErrorTipado](#5-códigos-de-error-y-errortipado)
6. [Constantes compartidas](#6-constantes-compartidas)
7. [Utilidades](#7-utilidades)

---

## 1. Tipos del dominio

Fuente: `src/types/dominio.ts`. Todos son interfaces de solo lectura.
Trazabilidad: HU-15, design doc sección 4.

### `Asignatura`

```ts
interface Asignatura {
  readonly id: string;
  readonly nombre: string;
  readonly profesor: string;
  readonly idioma: string; // BCP-47, defecto "es-ES"
}
```

### `CursoAcademico`

```ts
interface CursoAcademico {
  readonly asignaturaId: string;
  readonly año: `${number}-${number}`; // ej. "2026-27"
  readonly estado: 'active' | 'frozen';
}
```

### `Sesion`

```ts
interface Sesion {
  readonly id: string;
  readonly fecha: string; // ISO8601 UTC
  readonly tema?: string;
}
```

### `Calendario`

```ts
interface Calendario {
  readonly sesiones: ReadonlyArray<Sesion>;
  readonly formato_origen: 'yaml' | 'ics';
}
```

### `EstadoTema` y `Tema`

```ts
type EstadoTema = 'proposed' | 'validated' | 'frozen';

interface FuenteTema {
  readonly pdf?: string;
  readonly sections?: ReadonlyArray<string>;
  readonly chunks: number;
}

interface Tema {
  readonly id: `tema-${string}`;
  readonly title: string;
  readonly sources: ReadonlyArray<FuenteTema>;
  readonly calendar: { readonly sessions: ReadonlyArray<string> };
  readonly prerequisites: ReadonlyArray<string>;
  readonly status: EstadoTema;
}
```

### `Manifiesto`

Registro inmutable de un artefacto generado. Trazabilidad: design doc sección 4.3.

```ts
interface Manifiesto {
  readonly artefacto: string;
  readonly tipo: string;
  readonly tema: string;
  readonly sources: ReadonlyArray<string>;
  readonly modelo: string;
  readonly verificado: boolean;
  readonly verificaciones: ReadonlyArray<string>;
  readonly fecha: string; // ISO8601 UTC
}
```

### `ContentType` y `ChunkMetadata`

```ts
type ContentType = 'text' | 'formula' | 'table' | 'code' | 'figure_caption';

interface ChunkMetadata {
  readonly pdf_id: string;
  readonly page: number;
  readonly section_path: string;
  readonly chunk_idx: number;
  readonly fingerprint: string; // SHA-256 hex, 64 chars
  readonly lang: string;        // BCP-47
  readonly content_type: ContentType;
}
```

### `TipoVerificacion` y `ResultadoVerificacion` y `VerificationRecord`

```ts
type TipoVerificacion = 'math' | 'code' | 'tabla' | 'cita_interna';
type ResultadoVerificacion = 'ok' | 'fallo' | 'needs_review';

interface VerificationRecord {
  readonly id: string;
  readonly artefacto: string;
  readonly tipo: TipoVerificacion;
  readonly resultado: ResultadoVerificacion;
  readonly detalle: string;
  readonly fecha: string; // ISO8601 UTC
}
```

---

## 2. Tipos de plataforma (LLM)

Fuente: `src/types/llm.ts`. Trazabilidad: HU-16, design doc sección 5.

### `ProveedorLLM`

```ts
type ProveedorLLM =
  | 'anthropic'
  | 'openai'
  | 'google'
  | 'ollama-cloud'
  | 'ollama-local'
  | 'openrouter';
```

### `TareaLLM`

```ts
type TareaLLM =
  | 'reasoning_heavy'
  | 'reasoning_default'
  | 'creative_cheap'
  | 'vision_ocr'
  | 'diagram_codegen';
```

Los embeddings se enrutan por `teacher-embeddings-router` (ADR-010), no por este tipo.

### `Tier`

```ts
type Tier = 'frontier' | 'balanced' | 'cheap';
```

Jerarquía inclusiva: `frontier` cumple los requisitos de `balanced` y `cheap`.

### `ProveedorModelo` y `ModeloOId`

```ts
interface ProveedorModelo {
  readonly provider: ProveedorLLM;
  readonly model: string;
}

// Entrada del perfil: id plano o par {provider, model}
type ModeloOId = string | ProveedorModelo;
```

### `PerfilModelos`

```ts
interface PerfilModelos {
  readonly embeddings: ModeloOId;
  readonly reasoning_heavy: ModeloOId;
  readonly reasoning_default: ModeloOId;
  readonly creative_cheap: ModeloOId;
  readonly vision_ocr: ModeloOId;
  readonly diagram_codegen?: ModeloOId; // opcional; si falta, el router aplica fallback
}
```

### `PerfilNombrado`

```ts
type PerfilNombrado = 'A' | 'B' | 'C' | 'custom';
```

---

## 3. Schema Zod y carga de configuración

Fuente: `src/config/schema.ts`, `src/config/loader.ts`.
Trazabilidad: HU-16, HU-27, ADR-011.

### Schemas Zod exportados

| Export | Descripción |
|--------|-------------|
| `ProveedorLLMSchema` | `z.enum` con los seis proveedores |
| `ProveedorModeloSchema` | `z.object({ provider, model }).strict()` |
| `ModeloOIdSchema` | unión `string \| ProveedorModeloSchema` |
| `PerfilModelosSchema` | objeto estricto con los cinco campos de tarea + `diagram_codegen?` |
| `PerfilModelosParcialSchema` | `PerfilModelosSchema.partial()` para overrides |
| `LimitesSchema` | `{ presupuesto_usd_max: number }`, defecto 5 USD |
| `PerfilNombradoSchema` | `z.enum(['A','B','C','custom'])` |
| `DimEmbeddingsSchema` | unión de literales `256 \| 512 \| 1024 \| 2048` |
| `ProfesorConfigSchema` | schema raíz, `.strict()`, con `superRefine` para custom |

### `ProfesorConfig`

Tipo inferido del schema. Nunca se construye a mano: siempre pasa por `cargarConfig`.

```ts
type ProfesorConfig = z.infer<typeof ProfesorConfigSchema>;
// Campos relevantes:
// {
//   schema_version: string         // defecto "1.0.0"
//   idioma: string                 // defecto "es-ES"
//   perfil: PerfilNombrado
//   modelos?: PerfilModelos        // obligatorio si perfil === "custom"
//   overrides?: Partial<PerfilModelos>
//   embeddings_dim?: 256 | 512 | 1024 | 2048
//   limites: { presupuesto_usd_max: number }
// }
```

### `cargarConfig`

```ts
interface OpcionesCargarConfig {
  strict?: boolean; // defecto true; false → passthrough (campos desconocidos ignorados)
}

async function cargarConfig(
  ruta: string,
  opciones?: OpcionesCargarConfig,
): Promise<ProfesorConfig>
```

Lee el fichero YAML, lo valida contra el schema y devuelve `ProfesorConfig`.
Lanza `ErrorTipado(CFG_INVALID)` con `metadatos.issues` (lista de errores Zod) si
el documento no es válido.

```ts
// Ejemplo
import { cargarConfig } from '@uni-686f6c61/core';

const config = await cargarConfig('./course.config.yml');
console.log(config.perfil); // "A"
console.log(config.limites.presupuesto_usd_max); // 5
```

### `parsearConfig`

```ts
function parsearConfig(
  yaml: string,
  rutaOrigen?: string,
  opciones?: OpcionesCargarConfig,
): ProfesorConfig
```

Variante síncrona que valida una cadena YAML ya cargada. Útil en tests o en herramientas
CLI que reciben el YAML por stdin.

```ts
// Ejemplo
import { parsearConfig } from '@uni-686f6c61/core';

const config = parsearConfig(`
  perfil: B
  idioma: es-ES
`);
```

---

## 4. Event bus tipado

Fuente: `src/events/bus.ts`. Trazabilidad: HU-17, ADR-006.

### `EventMapFase1`

Mapa tipado de todos los eventos de la fase 1. Cada clave es el nombre del evento y
su valor es el tipo de payload que `emit` y `on` imponen en compilación.

| Evento | Payload |
|--------|---------|
| `MODULE_READY` | `{ module: string; version: string }` |
| `TOPIC_PROPOSED` | `{ temaId: string; status: 'proposed' }` |
| `TOPIC_VALIDATED` | `{ temaId: string; status: 'validated' }` |
| `INGEST_COMPLETED` | `{ fingerprint: string; chunks: number; asignaturaId: string }` |
| `ARTIFACT_GENERATED` | `{ manifiesto: Manifiesto }` |
| `VERIFICATION_FAILED` | `{ artefacto: string; motivo: string; registro: VerificationRecord }` |
| `EMBEDDINGS_BACKEND_CHANGED` | `{ anterior: string; nuevo: string; exigeReindexado: true; asignaturaId: string }` |

### `EVENTS`

Constante exportada con los mismos nombres como literales, para usarlos sin magia de strings:

```ts
import { EVENTS } from '@uni-686f6c61/core';

bus.on(EVENTS.TOPIC_VALIDATED, handler);
```

### `EventBus` (interfaz)

```ts
interface EventBus {
  on<K extends EventName>(evento: K, handler: Handler<K>): () => void;
  off<K extends EventName>(evento: K, handler: Handler<K>): void;
  emit<K extends EventName>(evento: K, payload: EventMapFase1[K]): Promise<void>;
  onError(handler: ErrorHandler): () => void;
}
```

- `on` devuelve una función de desuscripción. Llamarla es equivalente a `off`.
- `emit` es asíncrono y espera a que todos los handlers terminen (usa `Promise.allSettled`).
  Si un handler lanza, el error se canaliza por `onError` y no tumba al productor.
- Registrar el mismo handler dos veces no lo duplica (el conjunto interno garantiza unicidad).

### `crearEventBus`

```ts
function crearEventBus(): EventBus
```

Cada llamada crea una instancia independiente. Útil para aislamiento entre tests.

```ts
// Ejemplo
import { crearEventBus, EVENTS } from '@uni-686f6c61/core';

const bus = crearEventBus();

const unsub = bus.on(EVENTS.ARTIFACT_GENERATED, async ({ manifiesto }) => {
  console.log('generado', manifiesto.artefacto);
});

await bus.emit(EVENTS.ARTIFACT_GENERATED, { manifiesto: miManifiesto });
unsub(); // desuscribe; no deja referencias colgadas
```

Tests de referencia: `packages/core/src/events/bus.test.ts`.

---

## 5. Códigos de error y ErrorTipado

Fuente: `src/errors/codigos.ts`, `src/errors/errores.ts`. Trazabilidad: HU-18.

### `CODIGOS_ERROR`

Objeto `as const` con todos los códigos del monorepo. El tipo `CodigoError` se infiere
de él y garantiza exhaustividad en `switch`.

| Código | Dominio | Cuándo se lanza |
|--------|---------|-----------------|
| `CFG_PERFIL_FALTANTE` | config | `course.config.yml` sin campo `perfil` |
| `CFG_PERFIL_DESCONOCIDO` | config | `perfil` con valor fuera de `A\|B\|C\|custom` |
| `CFG_CUSTOM_SIN_MODELOS` | config | `perfil: custom` sin campo `modelos` |
| `CFG_CAMPO_DESCONOCIDO` | config | campo no reconocido en modo strict |
| `CFG_MODELO_DESCONOCIDO` | config | tarea no declarada en el perfil |
| `CFG_SCHEMA_VERSION_FUTURA` | config | `schema_version` del fichero > versión del paquete |
| `CFG_INVALID` | config | error genérico de parseo o validación |
| `LLM_PROVEEDOR_FALLO` | LLM | el driver de un proveedor lanzó una excepción |
| `LLM_TODOS_FALLARON` | LLM | todos los proveedores del fallback fallaron |
| `LLM_TIER_INSUFICIENTE` | LLM | el modelo del perfil no cumple el `minimumTier` exigido |
| `MISSING_API_KEY` | credenciales | env var de API key ausente o vacía |
| `MOCK_MODE_FORBIDDEN_IN_PRODUCTION` | mock | doble llave de mock no satisfecha (SF1-01) |
| `EMB_PROVEEDOR_FALLO` | embeddings | el backend de embeddings falló |
| `EMB_BACKEND_DESCONOCIDO` | embeddings | id de backend no reconocido |
| `EMB_CAMBIO_BACKEND_SIN_CONFIRMAR` | embeddings | cambio de backend sin `confirmado: true` |
| `EMB_DIM_NO_SOPORTADA` | embeddings | dimensión solicitada no válida para el backend |
| `EMB_MODELO_NO_PERMITIDO` | embeddings | modelo no está en la whitelist de Transformers.js |
| `OLLAMA_HOST_NOT_ALLOWED` | Ollama | host remoto sin `UNI_ALLOW_REMOTE_OLLAMA=1` |
| `OLLAMA_HOST_INVALID` | Ollama | URL de host no parseable |
| `BUDGET_EXCEEDED` | presupuesto | llamada excedería el límite USD de la sesión |
| `ID_INVALIDO` | utilidades | ID con formato incorrecto |

### `ErrorTipado`

```ts
interface OpcionesErrorTipado {
  readonly codigo: CodigoError;
  readonly mensaje: string;
  readonly causa?: unknown;
  readonly metadatos?: Record<string, unknown>;
}

class ErrorTipado extends Error {
  readonly codigo: CodigoError;
  readonly metadatos: Record<string, unknown>;
  toJSON(): ErrorTipadoJSON;
}
```

```ts
// Ejemplo de captura
import { ErrorTipado, CODIGOS_ERROR } from '@uni-686f6c61/core';

try {
  await router.chat({ tarea: 'reasoning_heavy', mensajes });
} catch (e) {
  if (e instanceof ErrorTipado) {
    switch (e.codigo) {
      case CODIGOS_ERROR.LLM_TODOS_FALLARON:
        // todos los proveedores caídos
        break;
      case CODIGOS_ERROR.BUDGET_EXCEEDED:
        // presupuesto de la sesión agotado
        break;
    }
  }
}
```

### `esErrorTipado`

```ts
function esErrorTipado(e: unknown): e is ErrorTipado
```

Guarda de tipo para distinguir `ErrorTipado` de cualquier otro error.

Tests de referencia: `packages/core/src/errors/errores.test.ts`.

---

## 6. Constantes compartidas

Fuente: `src/constants/index.ts`. Trazabilidad: HU-18.

### `MIME_SOPORTADOS`

```ts
const MIME_SOPORTADOS: ReadonlyArray<string>
// Valores actuales (2026-05-11):
// 'application/pdf'
// 'image/jpeg'
// 'image/png'
// 'text/markdown'
// 'text/plain'
// 'text/x-yaml'
// 'text/calendar'
// 'application/x-ipynb+json'
```

### `esMimeSoportado`

```ts
function esMimeSoportado(mime: string): boolean
```

Comprobación O(n) sobre `MIME_SOPORTADOS`. Para la carga de ingesta de fase 2.

### `SCHEMA_VERSION_TIPOS`

```ts
const SCHEMA_VERSION_TIPOS = '1.0' as const
```

Versión del esquema de tipos del dominio. Independiente del `schema_version` del
`course.config.yml`.

---

## 7. Utilidades

Fuente: `src/utilidades/`.

### `fingerprint`

```ts
function fingerprint(input: Buffer | string): string
```

Devuelve un string hex de 64 caracteres (SHA-256). Determinista: mismo input → mismo hash.
Trazabilidad: HU-18, design doc sección 6.1.

```ts
import { fingerprint } from '@uni-686f6c61/core';

const fp = fingerprint(Buffer.from('hola mundo'));
// "b94d27b9934d3e08a52e52d7da7dabfac484efe04294e576b10b44cb4ba1cb0"
// (64 chars)
```

### `validarId`

```ts
function validarId(id: string, prefijo: string): void
```

Valida que un ID cumpla el formato `<prefijo>-<numero>-<slug-rae>`. Lanza
`ErrorTipado(ID_INVALIDO)` si el formato no se cumple. Trazabilidad: HU-18.

Formato canónico:
- `prefijo`: cadena fija, ej. `"tema"`, `"pdf"`, `"sesion"`.
- `numero`: secuencia de uno o más dígitos.
- `slug-rae`: segmentos separados por guion. Cada segmento admite minúsculas (`a-z`),
  dígitos, tildes (`á é í ó ú`), diéresis (`ü`) y eñe (`ñ`).

```ts
import { validarId, ErrorTipado, CODIGOS_ERROR } from '@uni-686f6c61/core';

validarId('tema-03-busqueda-heuristica', 'tema'); // no lanza
try {
  validarId('TEMA 03!', 'tema');
} catch (e) {
  if (e instanceof ErrorTipado && e.codigo === CODIGOS_ERROR.ID_INVALIDO) {
    // formato inválido
  }
}
```

### `normalizarRAE`

```ts
interface OpcionesNormalizarRAE {
  politicaLatinismos?: 'marcar' | 'silencio'; // defecto 'marcar'
}

function normalizarRAE(
  texto: string,
  opciones?: OpcionesNormalizarRAE,
): string
```

Normaliza el texto a castellano RAE:
- NFC + minúsculas locales.
- Colapso de espacios múltiples.
- Eliminación de rangos Unicode de emojis.
- Detección de latinismos de la lista `LATINISMOS_RAE`: en modo `'marcar'` (defecto)
  los rodea con `[LATINISMO: ...]`; en modo `'silencio'` los deja intactos.

```ts
import { normalizarRAE } from '@uni-686f6c61/core';

normalizarRAE('Guía De Estilo con emoji '); // "guía de estilo con emoji"
```

### `LATINISMOS_RAE`

```ts
const LATINISMOS_RAE: ReadonlyArray<string>
```

Lista configurable de latinismos detectados por `normalizarRAE`.

Tests de referencia: `packages/core/src/utilidades/utilidades.test.ts`,
`packages/core/src/utilidades/ids.test.ts`.
