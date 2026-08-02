# API reference — @uni-686f6c61/teacher-embeddings-router

Selección de backend de embeddings según `course.config.yml`. Política dura: un backend
por familia de contenido (texto / código). El cambio de backend exige confirmación explícita
y emite un evento al bus de `core` para que `teacher-kb` orqueste el reindexado en fase 2.

---

## Índice

1. [Punto de entrada: crearEmbeddingsRouter](#1-punto-de-entrada-crearembeddingsrouter)
2. [Interfaz BackendEmbeddings y tipos compartidos](#2-interfaz-backendembeddings-y-tipos-compartidos)
3. [Backends disponibles](#3-backends-disponibles)
4. [Fábrica de backends](#4-fábrica-de-backends)
5. [Whitelist de modelos locales](#5-whitelist-de-modelos-locales)
6. [Manifiesto del vector](#6-manifiesto-del-vector)
7. [Cambio de backend](#7-cambio-de-backend)
8. [Política de host Ollama](#8-política-de-host-ollama)

---

## 1. Punto de entrada: crearEmbeddingsRouter

```ts
import { crearEmbeddingsRouter } from '@uni-686f6c61/teacher-embeddings-router';
import { cargarConfig } from '@uni-686f6c61/core';

const config = await cargarConfig('./course.config.yml');
const router = crearEmbeddingsRouter({
  asignaturaId: 'algebra-lineal-2026',
  backendTexto: 'voyage-4-large',
  backendCodigo: 'voyage-code-3',
  dimTexto: 1024,
});

const resultado = await router.embeddear({
  textos: ['La transformada de Fourier descompone una señal en sus frecuencias'],
  familia: 'text',
});

console.log(resultado.vectores.length);   // 1
console.log(resultado.dim);               // 1024
console.log(resultado.modelo);            // 'voyage-4-large'
console.log(resultado.generadoEn);        // ISO8601 UTC
```

### `OpcionesEmbeddingsRouter`

```ts
interface OpcionesEmbeddingsRouter {
  readonly asignaturaId: string;
  readonly backendTexto: BackendEmbeddingsId;
  readonly backendCodigo?: BackendEmbeddingsId;
  readonly dimTexto?: 256 | 512 | 1024 | 2048;
  readonly bus?: EventBus;
  readonly mock?: boolean;
  readonly fetch?: typeof fetch;
  readonly crearBackendPersonalizado?: (id: BackendEmbeddingsId) => BackendEmbeddings;
}
```

| Campo | Descripción |
|-------|-------------|
| `asignaturaId` | Identificador de la asignatura. Se incluye en el evento `EMBEDDINGS_BACKEND_CHANGED`. |
| `backendTexto` | Backend activo para la familia `'text'`. Obligatorio. |
| `backendCodigo` | Backend activo para la familia `'code'`. Si se omite, usa `backendTexto` para ambas familias. |
| `dimTexto` | Dimensión de salida para la familia `'text'`. Solo Voyage la soporta; el resto usa su dimensión nativa. |
| `bus` | Event bus de `core` para emitir `EMBEDDINGS_BACKEND_CHANGED` al cambiar de backend. |
| `mock` | Si `true` y doble llave activa, usa backends mock. |
| `fetch` | Override de `globalThis.fetch` para tests. |
| `crearBackendPersonalizado` | Inyección de backend para tests sin usar la fábrica real. |

### Cache de instancias

El router mantiene un `Map<BackendEmbeddingsId, BackendEmbeddings>` interno. Los backends
se instancian una sola vez y se reutilizan en llamadas sucesivas. Esto es especialmente
importante para Transformers.js, cuyo modelo ocupa ~118 MB en RAM y tarda 2-8 s en
cargarse desde disco (PERF-02, informe de rendimiento fase 1).

### `ArgsEmbeddearRouter`

```ts
interface ArgsEmbeddearRouter {
  readonly textos: ReadonlyArray<string>;
  readonly familia: FamiliaContenido; // 'text' | 'code'
}
```

### `RespuestaEmbeddings`

```ts
interface RespuestaEmbeddings {
  readonly vectores: ReadonlyArray<ReadonlyArray<number>>;
  readonly modelo: string;         // id exacto del modelo usado, no el alias del perfil
  readonly dim: number;
  readonly generadoEn: string;     // ISO8601 UTC
  readonly familia: FamiliaContenido;
  readonly proveedor: BackendEmbeddingsId;
}
```

### `EmbeddingsRouter`

```ts
interface EmbeddingsRouter {
  embeddear(args: ArgsEmbeddearRouter): Promise<RespuestaEmbeddings>;
  cambiarBackend(args: ArgsCambiarBackendRouter): Promise<void>;
  backendActual(familia: FamiliaContenido): BackendEmbeddingsId;
}
```

Tests de referencia: `packages/teacher-embeddings-router/src/router/router.test.ts`.

---

## 2. Interfaz BackendEmbeddings y tipos compartidos

Fuente: `src/backends/base.ts`. Trazabilidad: HU-24, ADR-010.

```ts
type FamiliaContenido = 'text' | 'code';

type BackendEmbeddingsId =
  | 'voyage-4-large'
  | 'voyage-code-3'
  | 'snowflake-arctic-embed2'
  | 'paraphrase-multilingual-MiniLM-L12-v2'
  | 'bge-m3';

interface ArgsEmbeddear {
  readonly textos: ReadonlyArray<string>;
  readonly familia: FamiliaContenido;
  readonly dim?: 256 | 512 | 1024 | 2048;
}

interface BackendEmbeddings {
  readonly id: BackendEmbeddingsId;
  readonly familias: ReadonlyArray<FamiliaContenido>;
  embeddear(args: ArgsEmbeddear): Promise<RespuestaEmbeddings>;
}

interface OpcionesBackend {
  readonly mock?: boolean;
  readonly fetch?: typeof fetch;
  readonly optInRemoto?: string;  // override de UNI_ALLOW_REMOTE_OLLAMA (tests)
  readonly envVarApiKey?: string; // override del nombre de la env var (tests)
  readonly host?: string;         // override del host base
}
```

---

## 3. Backends disponibles

### Voyage AI (`voyage-4-large`, `voyage-code-3`)

```ts
import { crearBackendVoyage, crearBackendVoyageMock } from '@uni-686f6c61/teacher-embeddings-router';

function crearBackendVoyage(opciones?: OpcionesVoyage): BackendEmbeddings
function crearBackendVoyageMock(opciones?: OpcionesVoyage): BackendEmbeddings
```

- Soporta familias: `'text'` y `'code'`.
- Env var requerida: `VOYAGE_API_KEY`. Lanza `MISSING_API_KEY` si falta.
- Dimensiones soportadas: 256, 512, 1024 (defecto), 2048. Lanza `EMB_DIM_NO_SOPORTADA` para cualquier otro valor.
- Llama a `https://api.voyageai.com/v1/embeddings` mediante `fetch` nativo.
- Jurisdicción: US. DPA: `https://voyageai.com/privacy`.

Advertencia: Voyage acepta hasta 128 textos por llamada. Pasar más de 128 en `textos`
provocará error HTTP 400 (PERF-03, pendiente de resolución en fase 2 con chunking automático).

```ts
// Mock determinista (no toca red, no necesita API key)
const backend = crearBackendVoyageMock({ modelo: 'voyage-4-large' });
const r = await backend.embeddear({ textos: ['hola'], familia: 'text', dim: 512 });
```

### Snowflake Arctic Embed 2 vía Ollama Cloud (`snowflake-arctic-embed2`)

```ts
import { crearBackendSnowflakeOllama } from '@uni-686f6c61/teacher-embeddings-router';

function crearBackendSnowflakeOllama(opciones?: OpcionesBackend): BackendEmbeddings
```

- Soporta familia: `'text'`.
- Env var requerida: `OLLAMA_API_KEY`.
- Host por defecto: `https://ollama.com` — este host no está en la whitelist local.
  Requiere `UNI_ALLOW_REMOTE_OLLAMA=1` explícito para funcionar. Sin él: `OLLAMA_HOST_NOT_ALLOWED`.
- Llama a `/api/embeddings` con `fetch` nativo (ADR-013).
- Dimensión nativa: 1024.
- Jurisdicción: US. DPA: `https://ollama.com/legal`.

### bge-m3 vía Ollama local (`bge-m3`)

```ts
import { crearBackendBgeM3Ollama } from '@uni-686f6c61/teacher-embeddings-router';

function crearBackendBgeM3Ollama(opciones?: OpcionesBackend): BackendEmbeddings
```

- Soporta familias: `'text'` y `'code'`.
- Sin API key (Ollama local, loopback). El backend valida que el host sea local (whitelist).
- Host por defecto: `http://localhost:11434`.
- Llama a `/api/embeddings` con `fetch` nativo.
- Dimensión nativa: 1024.
- Contenido: permanece en la máquina del profesor. Sin jurisdicción externa.

### Transformers.js local (`paraphrase-multilingual-MiniLM-L12-v2`)

```ts
import { crearBackendTransformersLocal } from '@uni-686f6c61/teacher-embeddings-router';

interface OpcionesTransformersLocal {
  modelo?: string;           // defecto 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
  pipelineFactory?: PipelineExtractor;  // inyección para tests
}

function crearBackendTransformersLocal(opciones?: OpcionesTransformersLocal): BackendEmbeddings
```

- Soporta familia: `'text'`.
- Sin red: el modelo se ejecuta en local con `@huggingface/transformers@4.2.0`.
- En la distribución Pi, `@huggingface/transformers` es un peer opcional: instálalo
  explícitamente si quieres usar este backend local.
- Solo los tres modelos de la whitelist son válidos. Lanza `EMB_MODELO_NO_PERMITIDO` para cualquier otro.
- Dimensión nativa: 384 (paraphrase-multilingual-MiniLM-L12-v2).
- Primera ejecución en frío: descarga ~118 MB desde Hugging Face Hub, se cachea en
  `~/.cache/huggingface/`. Tiempo estimado: 15-60 s según ancho de banda.
- Ejecuciones siguientes: carga desde disco, 2-8 s en hardware de portátil.
- Contenido: no sale de la máquina del profesor.

---

## 4. Fábrica de backends

```ts
import { crearBackend } from '@uni-686f6c61/teacher-embeddings-router';

interface OpcionesFactoryBackend extends OpcionesBackend {
  readonly backend: BackendEmbeddingsId;
}

function crearBackend(opciones: OpcionesFactoryBackend): BackendEmbeddings
```

Doble llave de mock (SF1-01): si `opciones.mock === true` o si
`(UNI_MOCK_MODE=1 o TEACHER_DRIVERS_MOCK=1) AND (NODE_ENV=test o CI=true)`, se
devuelve el backend mock. Si solo está la env var sin la segunda llave: lanza
`MOCK_MODE_FORBIDDEN_IN_PRODUCTION`.

Lanza `EMB_BACKEND_DESCONOCIDO` para un id no reconocido.

Tests de referencia: `packages/teacher-embeddings-router/src/backends/factory.test.ts`.

---

## 5. Whitelist de modelos locales

Fuente: `src/backends/whitelist.ts`. Trazabilidad: ADR-012 v1.1, TM1-07.

```ts
import { MODELOS_TRANSFORMERS_LOCAL_PERMITIDOS } from '@uni-686f6c61/teacher-embeddings-router';

// ReadonlySet<string>
// Valores actuales:
// 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
// 'Xenova/bge-m3'
// 'Xenova/jina-embeddings-v2-base-code'
```

Cualquier model id que no esté en este conjunto se rechaza con `EMB_MODELO_NO_PERMITIDO`
antes de tocar red o disco. Añadir un id nuevo exige modificar este fichero y el ADR-012
en el mismo PR.

---

## 6. Manifiesto del vector

Fuente: `src/manifiesto/registro.ts`. Trazabilidad: HU-26, ADR-010.

```ts
import { construirManifiesto } from '@uni-686f6c61/teacher-embeddings-router';

interface ManifiestoVector {
  readonly modelo: string;
  readonly dim: number;
  readonly generadoEn: string; // ISO8601 UTC
  readonly familia: FamiliaContenido;
}

function construirManifiesto(
  modelo: string,
  dim: number,
  familia: FamiliaContenido,
  generadoEn?: string,
): ManifiestoVector
```

El manifiesto se incluye en cada `RespuestaEmbeddings`. La KB de fase 2 lo almacena
junto al vector para detectar mezclas accidentales de espacios vectoriales incompatibles.

Tests de referencia: `packages/teacher-embeddings-router/src/manifiesto/manifiesto.test.ts`.

---

## 7. Cambio de backend

Trazabilidad: HU-25. Fuente: `src/router/cambio.ts`, `src/router/router.ts`.

### A través del router

```ts
// Sin confirmar → error inmediato
await router.cambiarBackend({ familia: 'text', nuevo: 'bge-m3', confirmado: false });
// Lanza ErrorTipado(EMB_CAMBIO_BACKEND_SIN_CONFIRMAR)

// Con confirmación → cambia el backend y emite evento al bus
await router.cambiarBackend({ familia: 'text', nuevo: 'bge-m3', confirmado: true });
// Si hay bus conectado, emite EMBEDDINGS_BACKEND_CHANGED:
// {
//   anterior: 'voyage-4-large',
//   nuevo: 'bge-m3',
//   exigeReindexado: true,
//   asignaturaId: 'algebra-lineal-2026'
// }
```

El router no orquesta el reindexado. Esa responsabilidad recae en `teacher-kb` (fase 2)
que escucha el evento `EMBEDDINGS_BACKEND_CHANGED` del bus.

Tras el cambio, la instancia del backend anterior se elimina de la cache interna.

### `ejecutarCambioBackend`

```ts
import { ejecutarCambioBackend } from '@uni-686f6c61/teacher-embeddings-router';

interface ArgsCambiarBackend {
  readonly familia: FamiliaContenido;
  readonly nuevo: BackendEmbeddingsId;
  readonly confirmado: boolean;
}

interface ContextoCambio {
  readonly asignaturaId: string;
  readonly anterior: BackendEmbeddingsId;
  readonly bus?: EventBus;
}

async function ejecutarCambioBackend(
  args: ArgsCambiarBackend,
  ctx: ContextoCambio,
): Promise<void>
```

Función de bajo nivel; el router la envuelve. Se exporta para tests de integración.

---

## 8. Política de host Ollama

Fuente: `src/backends/ollama-host-policy.ts`. Trazabilidad: ADR-008 v1.1.

```ts
import { verificarHostOllama } from '@uni-686f6c61/teacher-embeddings-router';

function verificarHostOllama(
  urlHost: string,
  optIn?: string,
): ResultadoVerificacionHost
```

Whitelist local: `localhost`, `127.0.0.1`, `::1`, `[::1]`, `0.0.0.0`.
Para hosts remotos: requiere `UNI_ALLOW_REMOTE_OLLAMA=1` (opt-in).

Snowflake Arctic Embed 2 usa por defecto `https://ollama.com`, que es un host remoto.
Es necesario establecer `UNI_ALLOW_REMOTE_OLLAMA=1` para usarlo.

Tests de referencia: `packages/teacher-embeddings-router/src/backends/ollama-host-policy.test.ts`.
