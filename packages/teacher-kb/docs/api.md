# API reference — @uni-686f6c61/teacher-kb

Referencia completa de los exports públicos del slice vertical de fase 2.
Todos los símbolos se re-exportan desde el barrel `src/index.ts` y se
importan con:

```typescript
import { abrirStore, chunkearTexto, /* ... */ } from '@uni-686f6c61/teacher-kb';
```

Los módulos diferidos (stubs con `test.todo`) se describen al final en
la sección [Módulos diferidos](#modulos-diferidos).

---

## store/db — apertura del almacén

### `abrirStore(opciones)`

Abre (o crea) un fichero SQLite, carga la extensión `sqlite-vec`, aplica
los pragmas de rendimiento recomendados y ejecuta la migración 001 de
forma idempotente. Devuelve un objeto `Store`.

```typescript
function abrirStore(opciones: OpcionesAbrirStore): Store
```

**Parámetros:**

| Campo | Tipo | Descripción |
|---|---|---|
| `ruta` | `string` | Ruta al fichero SQLite o `':memory:'` para tests. |
| `dimEmbeddings` | `number` | Dimensión del vector de embeddings activa. Entero positivo. Debe coincidir con el backend activo (p. ej. 384 para `paraphrase-multilingual-MiniLM-L12-v2`). |

**Devuelve:** `Store`

| Método | Descripción |
|---|---|
| `conexion()` | Devuelve la conexión `better-sqlite3` cruda. Uso interno de los repositorios. |
| `dimEmbeddings()` | Dimensión registrada al abrir. |
| `cerrar()` | Cierra la conexión. Llamadas posteriores a `conexion()` lanzan `Error`. |

**Errores:**

- `RangeError` si `dimEmbeddings` no es un entero positivo.
- Cualquier error de `better-sqlite3` si la ruta no es accesible o el fichero está corrupto.

**Ejemplo:**

```typescript
const store = abrirStore({ ruta: '/datos/asignatura/store.sqlite', dimEmbeddings: 384 });
// ... operar ...
store.cerrar();
```

**Test de referencia:** `store/db.test.ts`

---

### Tipos asociados

```typescript
interface OpcionesAbrirStore {
  readonly ruta: string;
  readonly dimEmbeddings: number;
}

interface Store {
  conexion(): Conexion;   // BetterSqlite3.Database
  dimEmbeddings(): number;
  cerrar(): void;
}

type Conexion = BetterSqlite3.Database;
```

---

## store/migrations — DDL del esquema

### `sqlMigracion001(dimEmbeddings)`

Devuelve la cadena SQL de la migración 001. Se aplica dentro de una
transacción por `abrirStore`. No suele llamarse directamente.

```typescript
function sqlMigracion001(dimEmbeddings: number): string
```

Crea las siguientes tablas (todas con `IF NOT EXISTS`):
`meta`, `sources`, `chunks`, `chunks_fts` (FTS5, con triggers de
sincronización automáticos), `topics`, `topic_chunks`,
`topic_prerequisites`, `calendar_sessions`, `calendar_bindings`,
`manifests`, `verifications`, `taxonomies`.

**Errores:** `RangeError` si `dimEmbeddings` no es entero positivo.

**Test de referencia:** `store/db.test.ts`

---

### `sqlCrearChunksVec(dimEmbeddings)`

Devuelve la sentencia `CREATE VIRTUAL TABLE chunks_vec ...` con la
dimensión dada. sqlite-vec no soporta `IF NOT EXISTS`; `abrirStore`
comprueba la existencia antes de ejecutarla.

```typescript
function sqlCrearChunksVec(dimEmbeddings: number): string
```

**Test de referencia:** `store/db.test.ts`

---

## store/sources — repositorio de fuentes

### `insertarSource(store, reg)`

Inserta una fila en la tabla `sources`. Lanza si el `id` o el
`fingerprint` ya existen (clave primaria y `UNIQUE`, respectivamente).

```typescript
function insertarSource(store: Store, reg: RegistroSource): void
```

**Parámetros `RegistroSource`:**

| Campo | Tipo | Oblig. | Descripción |
|---|---|---|---|
| `id` | `string` | Sí | UUID de la fuente. |
| `ruta` | `string` | Sí | Ruta relativa o absoluta al fichero original. |
| `tipo` | `TipoSource` | Sí | Tipo de fuente (ver más abajo). |
| `fingerprint` | `string` | Sí | SHA-256 hex del contenido del fichero. |
| `fechaIngesta` | `string` | Sí | ISO 8601 UTC del momento de inserción. |
| `status` | `StatusSource` | Sí | Estado inicial (normalmente `'pending'`). |
| `metadata` | `Record<string, unknown>` | Sí | Metadatos adicionales serializados a JSON. |
| `idioma` | `string` | No | Código de idioma detectado (`'es'`, `'ca'`, `'en'`). |
| `titulo` | `string` | No | Título del documento si está disponible. |
| `autores` | `string` | No | Autores del documento. |
| `fechaDocumento` | `string` | No | Fecha del documento original (ISO 8601). |

**Tipos:**

```typescript
type TipoSource = 'pdf-digital' | 'pdf-scanned' | 'ipynb' | 'pptx' | 'text' | 'code' | 'url' | 'video';
type StatusSource = 'pending' | 'processing' | 'indexed' | 'superseded' | 'error';
```

**Errores:** `Error` si `tipo` o `status` no pertenecen a los valores permitidos.

**Ejemplo:**

```typescript
insertarSource(store, {
  id: crypto.randomUUID(),
  ruta: 'sources/capitulo3.pdf',
  tipo: 'pdf-digital',
  fingerprint: '9a3c...8f',   // 64 chars
  fechaIngesta: new Date().toISOString(),
  status: 'pending',
  metadata: {},
});
```

**Test de referencia:** `store/sources.test.ts`

---

### `buscarSourcePorId(store, id)`

```typescript
function buscarSourcePorId(store: Store, id: string): RegistroSource | undefined
```

Devuelve la fila con ese `id`, o `undefined` si no existe.

---

### `buscarSourcePorFingerprint(store, fingerprint)`

```typescript
function buscarSourcePorFingerprint(store: Store, fingerprint: string): RegistroSource | undefined
```

Devuelve la fila con ese `fingerprint` (índice UNIQUE), o `undefined`.
Usado internamente por `yaIngerida`.

---

### `actualizarStatusSource(store, id, nuevoStatus)`

```typescript
function actualizarStatusSource(store: Store, id: string, nuevoStatus: StatusSource): void
```

Cambia el campo `status` de la fuente. Lanza `Error` si `nuevoStatus` no
es un valor válido de `StatusSource`.

**Ejemplo:**

```typescript
actualizarStatusSource(store, sourceId, 'indexed');
```

**Test de referencia:** `store/sources.test.ts`

---

## store/chunks — repositorio de chunks y vectores

### `insertarChunk(store, c)`

```typescript
function insertarChunk(store: Store, c: RegistroChunk): void
```

Inserta una fila en `chunks`. No toca `chunks_vec`; para persistir el
vector usa `insertarEmbedding` a continuación.

**Parámetros `RegistroChunk`:**

| Campo | Tipo | Oblig. | Descripción |
|---|---|---|---|
| `id` | `string` | Sí | UUID del chunk. |
| `sourceId` | `string` | Sí | FK a `sources.id`. |
| `chunkIdx` | `number` | Sí | Posición del chunk dentro de la fuente (0-based). |
| `fingerprint` | `string` | Sí | SHA-256 del contenido del chunk (normalizado). |
| `content` | `string` | Sí | Texto del chunk. |
| `contentType` | `ChunkContentType` | Sí | Tipo semántico del contenido. |
| `lang` | `string` | Sí | Código de idioma (`'es'`, `'ca'`, `'en'`). |
| `needsReview` | `boolean` | Sí | Si el chunk requiere revisión manual. |
| `metadata` | `Record<string, unknown>` | Sí | Metadatos libres serializados a JSON. |
| `page` | `number` | No | Número de página del documento origen (1-based). |
| `sectionPath` | `string` | No | Ruta de sección en formato `'Tema > Subtema'`. |
| `modelEmbedding` | `string` | No | Identificador del modelo de embeddings usado. |
| `dim` | `number` | No | Dimensión del vector. |
| `embeddedAt` | `string` | No | ISO 8601 UTC del momento de indexación. |

```typescript
type ChunkContentType = 'text' | 'formula' | 'table' | 'code' | 'list' | 'figure_caption';
```

**Errores:** `Error` si `contentType` no es un valor válido.

**Test de referencia:** `store/chunks.test.ts`

---

### `buscarChunkPorId(store, id)`

```typescript
function buscarChunkPorId(store: Store, id: string): RegistroChunk | undefined
```

---

### `buscarChunksPorFingerprint(store, fingerprint)`

```typescript
function buscarChunksPorFingerprint(store: Store, fingerprint: string): ReadonlyArray<RegistroChunk>
```

El índice UNIQUE sobre `fingerprint` garantiza que el resultado tiene
como máximo un elemento.

---

### `contarChunks(store, sourceId)`

```typescript
function contarChunks(store: Store, sourceId: string): number
```

Cuenta los chunks que pertenecen a una fuente.

---

### `insertarEmbedding(store, chunkId, vector)`

Persiste el vector en `chunks_vec`. Valida la dimensión contra
`store.dimEmbeddings()`.

```typescript
function insertarEmbedding(
  store: Store,
  chunkId: string,
  vector: ReadonlyArray<number>,
): void
```

**Errores:** `RangeError` si `vector.length !== store.dimEmbeddings()`.

**Ejemplo:**

```typescript
// Después de insertarChunk:
insertarEmbedding(store, chunk.id, [0.12, -0.34, /* ... 382 más */]);
```

---

### `actualizarEmbeddingMetadatos(store, chunkId, meta)`

```typescript
function actualizarEmbeddingMetadatos(
  store: Store,
  chunkId: string,
  meta: MetadatosEmbedding,
): void

interface MetadatosEmbedding {
  readonly modelo: string;
  readonly dim: number;
  readonly embeddedAt: string;  // ISO 8601 UTC
}
```

Actualiza las columnas `model_embedding`, `dim` y `embedded_at` del
chunk. Se llama tras `insertarEmbedding` para dejar trazabilidad del
backend usado.

---

### `buscarChunksPorSimilitud(store, vector, topK)`

Busca los `topK` chunks más cercanos al vector dado usando sqlite-vec
(distancia L2 sobre `FLOAT[dim]`).

```typescript
function buscarChunksPorSimilitud(
  store: Store,
  vector: ReadonlyArray<number>,
  topK: number,
): ReadonlyArray<ResultadoBusquedaVectorial>

interface ResultadoBusquedaVectorial {
  readonly chunkId: string;
  readonly distancia: number;
}
```

**Errores:**
- `RangeError` si `vector.length !== store.dimEmbeddings()`.
- `RangeError` si `topK` no es entero positivo.

- 500 vectores → P50 0,144 ms.
- 1000 vectores → P50 0,253 ms.

**Ejemplo:**

```typescript
const vecConsulta = await router.embeddear({ textos: ['álgebra lineal'], familia: 'text' });
const top10 = buscarChunksPorSimilitud(store, vecConsulta.vectores[0], 10);
```

**Test de referencia:** `store/chunks.test.ts`

---

## ingest/fingerprint — cálculo de huellas SHA-256

### `fingerprintBinario(buf)`

SHA-256 hex del contenido bruto de un `Uint8Array`. Apropiado para
identificar ficheros (PDFs, imágenes) cuyo contenido binario no debe
modificarse antes de hashear.

```typescript
function fingerprintBinario(buf: Uint8Array): string
// Devuelve: cadena hex de 64 caracteres
```

**Ejemplo:**

```typescript
const fp = fingerprintBinario(new Uint8Array(readFileSync('doc.pdf')));
// '9a3c...8f' (64 chars)
```

**Test de referencia:** `ingest/fingerprint.test.ts`

---

### `fingerprintTextoNormalizado(texto)`

SHA-256 hex del texto tras eliminar el BOM UTF-8 y normalizar saltos de
línea a LF. Apropiado para contenido textual donde las diferencias de
salto de línea por plataforma no deben afectar la identidad.

```typescript
function fingerprintTextoNormalizado(texto: string): string
```

**Ejemplo:**

```typescript
// Ambas llamadas devuelven el mismo hash:
fingerprintTextoNormalizado('hola\r\n');
fingerprintTextoNormalizado('hola\n');
```

**Test de referencia:** `ingest/fingerprint.test.ts`

---

## ingest/idempotencia — comprobación de reprocesado

### `yaIngerida(store, fingerprint)`

Devuelve `true` si existe una fuente con ese fingerprint cuyo `status`
es `'indexed'`. Cualquier otro status (o ausencia de la fila) devuelve
`false`.

```typescript
function yaIngerida(store: Store, fingerprint: string): boolean
```

**Reglas de status:**

| Status | ¿Reprocesar? | Razón |
|---|---|---|
| `indexed` | No | Ya completado. |
| `pending` | Sí | Trabajo pendiente. |
| `processing` | Sí | Se interrumpió. |
| `error` | Sí | Reintentar. |
| `superseded` | Sí | Histórico; una versión nueva lo reemplaza. |
| (no existe) | Sí | Nunca visto. |

**Ejemplo:**

```typescript
const fp = fingerprintBinario(bytes);
if (!yaIngerida(store, fp)) {
  // procesar
}
```

**Test de referencia:** `ingest/idempotencia.test.ts`

---

## ingest/orchestrator — dispatcher por MIME

### `dispatchIngesta(args)`

Enruta la ingesta al parser correcto según el `mime` de la entrada.
Devuelve un `ResultadoIngesta` uniforme que el chunker consume sin
conocer el parser concreto.

```typescript
async function dispatchIngesta(args: ArgsDispatch): Promise<ResultadoIngesta>

interface ArgsDispatch {
  readonly mime: string;
  readonly ruta: string;
  readonly datos: Uint8Array;
}

interface ResultadoIngesta {
  readonly tipo: TipoSource;
  readonly texto: string;   // texto unificado listo para el chunker
  readonly paginas: ReadonlyArray<{ readonly numero: number; readonly texto: string }>;
}
```

**MIMEs implementados:**

| MIME | Parser | Estado |
|---|---|---|
| `application/pdf` | `parsearPdfDigital` | Implementado |

**MIMEs diferidos** (lanzan `PARSER_NOT_IMPLEMENTED`):

| MIME | Tipo asignado |
|---|---|
| `application/x-ipynb+json` | `ipynb` |
| `application/vnd.openxmlformats-officedocument.presentationml.presentation` | `pptx` |
| `text/x-python`, `text/javascript`, `text/typescript` | `code` |
| `text/html`, `application/xhtml+xml` | `url` |
| `video/mp4`, `audio/mpeg` | `video` |

**MIMEs desconocidos** lanzan `INGEST_MIME_DESCONOCIDO`.

**Errores:**

| Código | Cuándo |
|---|---|
| `PARSER_NOT_IMPLEMENTED` | MIME reconocido pero sin parser en este slice. |
| `INGEST_MIME_DESCONOCIDO` | MIME no reconocido por el sistema. |
| `INGEST_PDF_INVALIDO` | El buffer PDF no puede abrirse con pdfjs. |

**Ejemplo:**

```typescript
const resultado = await dispatchIngesta({
  mime: 'application/pdf',
  ruta: 'capitulo3.pdf',
  datos: new Uint8Array(readFileSync('capitulo3.pdf')),
});
console.log(resultado.tipo);   // 'pdf-digital'
console.log(resultado.paginas.length);  // número de páginas
```

**Test de referencia:** `ingest/orchestrator.test.ts`

---

## ingest/parsers/pdf-digital — parser PDF

### `parsearPdfDigital(buf, opciones?)`

Extrae el texto de un PDF digital página a página. En modo `auto` prefiere
`@llamaindex/liteparse` cuando está disponible para conservar coordenadas de
texto; si no puede cargarlo, cae a `pdfjs-dist@4.10.38`. No detecta fórmulas
LaTeX ni tablas: esa responsabilidad recae en el chunker sobre el texto plano.
En PDFs digitales, LiteParse se ejecuta con OCR desactivado por defecto.

```typescript
async function parsearPdfDigital(
  buf: Uint8Array,
  opciones?: OpcionesParserPdfDigital,
): Promise<ResultadoParserPdf>

interface OpcionesParserPdfDigital {
  readonly backend?: 'auto' | 'pdfjs' | 'liteparse';
  readonly ocrLiteParse?: boolean;
}

interface ResultadoParserPdf {
  readonly paginas: ReadonlyArray<PaginaPdf>;
  readonly texto: string;          // páginas unidas con '\n\n'
  readonly totalPaginas: number;
  readonly parser: 'pdfjs' | 'liteparse';
  readonly avisos?: ReadonlyArray<string>;
}

interface PaginaPdf {
  readonly numero: number;   // 1-based
  readonly texto: string;
  readonly parser?: 'pdfjs' | 'liteparse';
  readonly anchura?: number;
  readonly altura?: number;
  readonly cajasTexto?: ReadonlyArray<{
    readonly texto: string;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }>;
}
```

**Decisiones de diseño:**
- `backend: 'auto'`: intenta LiteParse/pi-docparser para obtener coordenadas y
  cae a pdfjs si no está disponible.
- `ocrLiteParse: false` por defecto: el OCR completo queda reservado a la rama
  `pdf-scanned` después de la heurística de densidad textual.
- En fallback `pdfjs`, `disableFontFace: true` y sin `standardFontDataUrl`: no se descarga
  ningún recurso remoto.
- `verbosity: 0`: silencia el aviso sobre `standardFontDataUrl` (no
  necesario para extracción textual). Solo pasan errores reales de apertura.
- Los módulos pesados se cargan con import dinámico y se cachean.

**Errores:** `ErrorTipado` con código `INGEST_PDF_INVALIDO` si el backend
explícito no puede abrir el documento (fichero corrupto, protegido o no es PDF).
En modo `auto`, un fallo de LiteParse queda como `avisos` y se prueba `pdfjs`.

**Ejemplo:**

```typescript
const bytes = new Uint8Array(readFileSync('apuntes.pdf'));
const { paginas, texto, totalPaginas } = await parsearPdfDigital(bytes);
console.log(`${totalPaginas} páginas, ${texto.length} caracteres`);
```

**Test de referencia:** `ingest/parsers/pdf-digital.test.ts`

---

## chunk/semantic — chunking semántico

### `chunkearTexto(texto, opciones)`

Convierte un texto en un array ordenado de `Chunk` aplicando las reglas
del ADR-015.

```typescript
function chunkearTexto(texto: string, opciones: OpcionesChunking): ReadonlyArray<Chunk>

interface OpcionesChunking {
  readonly tamanoObjetivo: number;  // caracteres por chunk de texto
  readonly overlap: number;         // caracteres de solapamiento entre chunks
}

interface Chunk {
  readonly chunkIdx: number;
  readonly content: string;
  readonly contentType: ChunkContentType;
  readonly sectionPath: string;     // 'Tema > Subtema > ...' o ''
  readonly fingerprint: string;     // SHA-256 del contenido
}
```

**Algoritmo (por orden de prioridad):**

1. Detecta bloques inseparables con búsqueda `indexOf` (O(n), sin regex
   con backtracking): bloques de código triple backtick, fórmulas LaTeX
   `$$...$$`, tablas Markdown (dos o más líneas con `|`), listas
   Markdown (dos o más ítems consecutivos, incluidos sub-ítems con
   sangría).
2. Divide el texto restante por cabeceras `#`, `##`, `###` manteniendo
   un `sectionPath` acumulado.
3. Si una sección supera `tamanoObjetivo`, aplica ventana deslizante con
   `overlap` caracteres, retrocediendo hasta frontera de palabra.

**Errores:**

- `RangeError` si `tamanoObjetivo` no es entero positivo.
- `RangeError` si `overlap` es negativo.
- `RangeError` si `overlap >= tamanoObjetivo`.

**Ejemplo:**

```typescript
const chunks = chunkearTexto(
  '# Álgebra lineal\n\nLos vectores son...\n\n```python\nimport numpy\n```',
  { tamanoObjetivo: 800, overlap: 80 },
);
// chunks[0]: { contentType: 'text', sectionPath: 'Álgebra lineal', ... }
// chunks[1]: { contentType: 'code', sectionPath: 'Álgebra lineal', ... }
```

**Test de referencia:** `chunk/semantic.test.ts`

---

## embed/batch — indexación por lotes

### `indexarLote(store, router, chunks)`

Agrupa los chunks por familia de contenido (`text` / `code`), envía cada
grupo al `EmbeddingsRouter` correspondiente, persiste los vectores en
`chunks_vec` y actualiza los metadatos de embedding en `chunks`, todo
dentro de una transacción por familia.

```typescript
async function indexarLote(
  store: Store,
  router: EmbeddingsRouter,
  chunks: ReadonlyArray<RegistroChunk>,
): Promise<ResultadoIndexarLote>

interface ResultadoIndexarLote {
  readonly indexados: number;
  readonly familia: 'text' | 'code' | 'mixto';
  readonly modelo?: string;
  readonly dim?: number;
}
```

**Decisiones de diseño:**
- Los chunks con `contentType === 'code'` se envían a la familia `'code'`;
  el resto a `'text'`.
- La persistencia se hace en transacción por familia para evitar estados
  parciales si el backend falla.
- El overhead propio de `indexarLote` (sin contar la inferencia del
  modelo) es 0,060 ms/chunk con backend mock (fuente:

**Errores:** `Error` si el router devuelve un número de vectores distinto
al número de chunks del lote.

**Ejemplo:**

```typescript
const resultado = await indexarLote(store, embeddingsRouter, misChunks);
console.log(`${resultado.indexados} chunks indexados con ${resultado.modelo}`);
```

**Test de referencia:** `embed/batch.test.ts`

---

## events/topics — eventos del bus de fase 2

### `EventMapFase2`

Interfaz que extiende `EventMapFase1` con seis eventos nuevos. El bus
en runtime es el mismo objeto de `core`; este tipo solo refina el
contrato de TypeScript.

```typescript
interface EventMapFase2 extends EventMapFase1 {
  CHUNK_INDEXED:     { fingerprint, chunkId, familia, modelo, dim }
  REINDEX_REQUESTED: { asignaturaId, familia, razon }
  TAXONOMY_PROPOSED: { asignaturaId, nClusters }
  TAXONOMY_VALIDATED:{ asignaturaId, nTemas }
  CALENDAR_BOUND:    { asignaturaId, sesiones, bindings }
  GAPS_DETECTED:     { asignaturaId, sinTema, sinSesion, sobrecargados }
}
```

Ampliar este mapa es un cambio **minor**. Cambiar la forma de un payload
existente es **major** y requiere ADR (ADR-006).

---

### `EVENTS_FASE2`

Constantes con los nombres canónicos de los seis eventos nuevos. Evita
literales mágicos en los emisores.

```typescript
const EVENTS_FASE2 = {
  CHUNK_INDEXED:      'CHUNK_INDEXED',
  REINDEX_REQUESTED:  'REINDEX_REQUESTED',
  TAXONOMY_PROPOSED:  'TAXONOMY_PROPOSED',
  TAXONOMY_VALIDATED: 'TAXONOMY_VALIDATED',
  CALENDAR_BOUND:     'CALENDAR_BOUND',
  GAPS_DETECTED:      'GAPS_DETECTED',
} as const;
```

---

### `comoFase2(bus)`

Cast tipado de un `EventBus` (fase 1) a la vista de fase 2. No hace
conversión de datos en runtime; solo refina el tipo.

```typescript
function comoFase2(bus: EventBus): EventBus & EventBusFase2
```

**Ejemplo:**

```typescript
import { crearEventBus } from '@uni-686f6c61/core';
import { comoFase2, EVENTS_FASE2 } from '@uni-686f6c61/teacher-kb';

const bus = comoFase2(crearEventBus());
bus.on(EVENTS_FASE2.CHUNK_INDEXED, ({ chunkId, modelo }) => {
  console.log(`Chunk ${chunkId} indexado con ${modelo}`);
});
```

**Test de referencia:** `events/topics.test.ts`

---

---

## HU-39 — categorización automática

### `hdbscanLite(puntos, parametros)`

Implementación HDBSCAN-lite determinista por construcción. Agrupa vectors de
embeddings en clusters semánticos. La `seed` se persiste en la salida como
trazabilidad pero no afecta al resultado (el algoritmo no usa aleatoriedad).

```typescript
function hdbscanLite(
  puntos: ReadonlyArray<VectorEntrada>,
  parametros?: Partial<ParametrosHdbscan>,
): SalidaHdbscan
```

**Parámetros `VectorEntrada`:**

| Campo | Tipo | Descripción |
|---|---|---|
| `chunkId` | `string` | Identificador estable del chunk. Usado en el tie-break de desempate. |
| `chunkIdx` | `number` | Posición del chunk en la fuente (entero ≥ 0). Criterio de ordenamiento principal. |
| `vector` | `ReadonlyArray<number>` | Vector de embeddings. Todos los puntos deben tener la misma dimensión. |

**Parámetros `ParametrosHdbscan` (todos opcionales):**

| Campo | Tipo | Defecto | Descripción |
|---|---|---|---|
| `minClusterSize` | `number` | `3` | Número mínimo de puntos para que un grupo sea un cluster válido. |
| `minSamples` | `number` | `= minClusterSize` | Vecinos k para el cálculo de la distancia de núcleo. |
| `seed` | `number` | `42` | Seed de trazabilidad (no se consume). |

**Devuelve `SalidaHdbscan`:**

| Campo | Tipo | Descripción |
|---|---|---|
| `etiquetas` | `ReadonlyArray<number>` | Etiqueta de cluster por punto en el orden original de entrada. `-1` indica ruido. |
| `estabilidades` | `ReadonlyArray<number>` | Estabilidad de cada cluster seleccionado, por orden de etiqueta. |
| `seedUsado` | `number` | Seed que se persistirá como trazabilidad. |
| `version` | `'1.0.0'` | Versión del algoritmo. |

**Errores:**

- `RangeError` si los vectores tienen dimensiones inconsistentes entre sí.

**Fuentes de determinismo garantizadas:**

1. Ordenamiento estable de la entrada por `(chunkIdx ASC, chunkId lex)` antes de cualquier cálculo.
2. Tie-break único en `tie-break.ts`: gana el candidato con menor `idxMin`, luego menor `idxMax`.
3. Cache de distancias en `Float32Array` para N ≤ 500 (≈ 500 KB). Para N > 500 se desactiva.
4. Sin aleatoriedad en ningún paso.

**Ejemplo:**

```typescript
import { hdbscanLite } from '@uni-686f6c61/teacher-kb';

const puntos = chunks.map((c, i) => ({
  chunkId: c.id,
  chunkIdx: i,
  vector: c.embedding,   // ReadonlyArray<number>, dim=384
}));

const { etiquetas, seedUsado } = hdbscanLite(puntos, { minClusterSize: 3, seed: 42 });
// etiquetas: [-1, 0, 0, 1, 1, 2, ...] — -1 = ruido

// Determinismo garantizado:
const { etiquetas: b } = hdbscanLite(puntos, { minClusterSize: 3, seed: 42 });
console.log(JSON.stringify(etiquetas) === JSON.stringify(b)); // true
```

**Test de referencia:** `categorize/hdbscan-lite/algorithm.test.ts`

---

### `reordenadoEstructural(clusters, chunks, opciones?)`

Aplica la regla del 60% sobre `section_path`. Si la fracción de chunks de un
cluster que comparten el mismo prefijo de sección supera el umbral, ese cluster
se convierte en "propietario" del prefijo y los chunks dispersos de otros
clusters con ese mismo prefijo se reasignan a él. Una sola pasada, sin iteración.

```typescript
function reordenadoEstructural(
  clusters: ReadonlyArray<ClusterReordenable>,
  chunks: ReadonlyArray<ChunkConPath>,
  opciones?: OpcionesReordenado,
): ReadonlyArray<ClusterReordenable>
```

**Parámetros:**

| Parámetro | Tipo | Descripción |
|---|---|---|
| `clusters` | `ReadonlyArray<ClusterReordenable>` | Clusters actuales. `{ clusterId: number; chunkIds: ReadonlyArray<string> }`. |
| `chunks` | `ReadonlyArray<ChunkConPath>` | Chunks con su `section_path`. `{ chunkId: string; sectionPath: string \| undefined }`. |
| `opciones.umbral` | `number` | Fracción mínima para ser propietario. Defecto `0.6`. |

**Devuelve:** array de `ClusterReordenable` con los mismos `clusterId` pero con
los `chunkIds` redistribuidos. Sin mutación de la entrada.

**Regla de desempate:** si dos clusters reclaman el mismo prefijo (ambos ≥ umbral),
gana el de menor `clusterId`.

**Ejemplo:**

```typescript
import { reordenadoEstructural } from '@uni-686f6c61/teacher-kb';

const clusters = [
  { clusterId: 0, chunkIds: ['c1', 'c2', 'c3'] },
  { clusterId: 1, chunkIds: ['c4', 'c5'] },
];
const chunks = [
  { chunkId: 'c1', sectionPath: '1/1.1' },
  { chunkId: 'c2', sectionPath: '1/1.2' },
  { chunkId: 'c3', sectionPath: '1/1.3' },
  { chunkId: 'c4', sectionPath: '1/1.4' },  // mismo prefijo '1' que cluster 0
  { chunkId: 'c5', sectionPath: '2/2.1' },
];

// c4 migra al cluster 0 porque > 60% de sus miembros tienen prefijo '1'.
const resultado = reordenadoEstructural(clusters, chunks);
// resultado[0].chunkIds: ['c1', 'c2', 'c3', 'c4']
// resultado[1].chunkIds: ['c5']
```

**Test de referencia:** `categorize/reordenado-estructural.test.ts`

---

### `nombrarCluster(opciones)`

Nombra un cluster invocando al LLM router. El contenido de los chunks se envuelve
en isolation XML tags (`<material_no_confiable>`) para mitigar prompt injection
(TM2-03). Reintenta una vez con prompt reforzado si el schema zod falla. Tras el
segundo fallo lanza `KB_LLM_NAMING_SCHEMA_INVALIDO`.

```typescript
async function nombrarCluster(opciones: OpcionesNombradoCluster): Promise<RespuestaNombrado>
```

**Parámetros `OpcionesNombradoCluster`:**

| Campo | Tipo | Descripción |
|---|---|---|
| `clusterId` | `number` | Id del cluster (incluido en metadatos del error si falla). |
| `cabeceras` | `ReadonlyArray<string>` | Cabeceras h2/h3 detectadas en el cluster. |
| `chunksRepresentativos` | `ReadonlyArray<string>` | Hasta 3 textos representativos (centroides por coseno). |
| `router` | `Router` | Router LLM. En tests, usar mock. |

**Devuelve `RespuestaNombrado`:**

| Campo | Tipo | Descripción |
|---|---|---|
| `titulo` | `string` | Título del cluster (3-120 chars). Pasado por `normalizarRAE`. |
| `descripcion` | `string` | Descripción del tema (10-500 chars). |
| `confianza` | `number` | Nivel de confianza del LLM en el rango [0, 1]. |

**Errores:**

- `ErrorTipado(KB_LLM_NAMING_SCHEMA_INVALIDO)` si el LLM no produce JSON válido
  tras dos intentos. Incluye `{ clusterId, respuestaCruda (truncada a 300 chars), intentos: 2 }`.

**Ejemplo:**

```typescript
import { nombrarCluster } from '@uni-686f6c61/teacher-kb';

const resultado = await nombrarCluster({
  clusterId: 0,
  cabeceras: ['1. Álgebra lineal', '1.1 Matrices'],
  chunksRepresentativos: [
    'Una matriz es un arreglo rectangular de números...',
    'El producto matricial se define como...',
    'El rango de una matriz determina...',
  ],
  router: llmRouter,
});

console.log(resultado.titulo);       // 'álgebra lineal y matrices'
console.log(resultado.confianza);    // 0.92
```

### `nombrarClusters(clusters, router)`

Nombra varios clusters en paralelo con `Promise.all`. Reduce la latencia de
K × P50 a aproximadamente P95 (de ~20 s a ~4 s para K=10 con Claude Sonnet 4.6).
Si alguno falla, rechaza con la primera excepción y no persiste resultado parcial.

```typescript
async function nombrarClusters(
  clusters: ReadonlyArray<{
    clusterId: number;
    cabeceras: ReadonlyArray<string>;
    chunksRepresentativos: ReadonlyArray<string>;
  }>,
  router: Router,
): Promise<ReadonlyArray<RespuestaNombrado>>
```

**Ejemplo:**

```typescript
const nombrados = await nombrarClusters(
  [
    { clusterId: 0, cabeceras: ['1. Álgebra'], chunksRepresentativos: ['...'] },
    { clusterId: 1, cabeceras: ['2. Cálculo'], chunksRepresentativos: ['...'] },
  ],
  llmRouter,
);
// nombrados[0].titulo, nombrados[1].titulo ya normalizados por RAE
```

**Test de referencia:** `categorize/cluster-names.test.ts`

---

### `detectarPrerequisitos(opciones)`

Detecta prerrequisitos entre temas con heurística TF-IDF + retrieval cruzado.
100% determinista: sin LLM, sin aleatoriedad. Los ciclos se rompen eliminando la
arista de menor score en cada ciclo detectado (DFS).

```typescript
function detectarPrerequisitos(
  opciones: OpcionesDeteccionPrerequisitos,
): ReadonlyArray<PrerequisitoDetectado>
```

**Parámetros:**

| Campo | Tipo | Descripción |
|---|---|---|
| `opciones.temas` | `ReadonlyArray<{ id: string; textosChunks: ReadonlyArray<string> }>` | Temas con sus textos. |
| `opciones.umbral` | `number` | Umbral mínimo de score para emitir la arista. Defecto `0.4`. |

**Devuelve `PrerequisitoDetectado[]`:**

| Campo | Tipo | Descripción |
|---|---|---|
| `origenTemaId` | `string` | Tema origen de la relación. |
| `prerequisitoTemaId` | `string` | Tema que es prerequisito del origen. |
| `kind` | `'hard' \| 'soft' \| 'related'` | `score ≥ 0.7 → 'hard'`, `≥ 0.5 → 'soft'`, resto `'related'`. |
| `score` | `number` | Score compuesto: `0.6 × overlap_jaccard + 0.4 × retrieval_cruzado`. |

**Fórmula de score:**

```
score = 0.6 × (|claves(a) ∩ claves(b)| / |claves(a) ∪ claves(b)|)
      + 0.4 × (fracción de chunks de b que contienen ≥1 término clave de a)
```

**Ejemplo:**

```typescript
import { detectarPrerequisitos } from '@uni-686f6c61/teacher-kb';

const prereqs = detectarPrerequisitos({
  temas: [
    { id: 'tema-01-algebra', textosChunks: ['matrices, vectores, rango...', '...'] },
    { id: 'tema-02-calculo', textosChunks: ['derivada, integral, límites...', '...'] },
    { id: 'tema-03-algebra-lineal', textosChunks: ['combinación lineal, autovalores...', '...'] },
  ],
  umbral: 0.4,
});
// prereqs: [{ origenTemaId: 'tema-01-algebra', prerequisitoTemaId: 'tema-03-algebra-lineal',
//             kind: 'hard', score: 0.71 }]
```

**Test de referencia:** `categorize/prerequisites.test.ts`

---

### `generarPropuesta(propuesta, deps)`

Persiste la propuesta de taxonomía en SQLite y emite los eventos correspondientes.
Marca la propuesta anterior como `superseded` si existía (idempotencia). Emite
`TOPIC_PROPOSED` por cada tema y `TAXONOMY_PROPOSED` una vez con el conteo total.

```typescript
async function generarPropuesta(
  propuesta: TaxonomiaPropuesta,
  deps: DepsPropuesta,
): Promise<ResultadoGenerarPropuesta>
```

**Parámetros `TaxonomiaPropuesta`** (validado por `TaxonomiaPropuestaSchema`):

| Campo | Tipo | Descripción |
|---|---|---|
| `asignaturaId` | `string` | Identificador de la asignatura. |
| `cursoId` | `string` | Identificador del curso académico. |
| `generadoEn` | `string` | ISO 8601 UTC del momento de generación. |
| `temas` | `TemaPropuesto[]` | Lista de temas con `id`, `titulo`, `descripcion`, `chunkIds`, `clusterId`. El `id` sigue el formato `tema-NN-slug`. |
| `prerequisitos` | `Prerequisito[]` | Aristas detectadas por `detectarPrerequisitos`. |
| `metadata.algoritmo` | `'hdbscan-lite' \| 'dbscan'` | Algoritmo de clustering usado. |
| `metadata.seedUsado` | `number` | Seed de trazabilidad. |
| `metadata.minClusterSize` | `number` | Parámetro efectivo. |
| `metadata.versionModulo` | `string` | Versión del módulo (`'1.0.0'`). |

**Devuelve:** `{ taxonomiaId: string }` — el UUID de la nueva fila en `taxonomies`.

**Errores:**

- `Error` si la propuesta no valida contra `TaxonomiaPropuestaSchema`.
- Errores de `better-sqlite3` si la base de datos no es accesible.

**Función auxiliar `serializarPropuestaYaml(propuesta)`:**

```typescript
function serializarPropuestaYaml(propuesta: TaxonomiaPropuesta): string
```

Produce el YAML legible equivalente al fichero `taxonomy.proposal.yml`.

**Ejemplo:**

```typescript
import { generarPropuesta, serializarPropuestaYaml } from '@uni-686f6c61/teacher-kb';

const { taxonomiaId } = await generarPropuesta(propuesta, { store, bus });
console.log(taxonomiaId); // 'a3f7...' (UUIDv4)

// Inspeccionar el YAML sin persistir:
console.log(serializarPropuestaYaml(propuesta));
```

**Test de referencia:** `categorize/proposal.test.ts`

---

## HU-40 — validación humana

### `aplicarAcciones(opciones)`

Motor transaccional que aplica una lista tipada de decisiones del profesor sobre
la taxonomía propuesta. Todas las decisiones se aplican dentro de una única
transacción SQLite (`BEGIN IMMEDIATE`). Si cualquier acción falla, la transacción
entera se revierte y ningún dato queda alterado.

```typescript
async function aplicarAcciones(
  opciones: OpcionesAplicarAcciones,
): Promise<ResultadoAplicarAcciones>
```

**Parámetros:**

| Campo | Tipo | Descripción |
|---|---|---|
| `taxonomiaId` | `string` | Identificador de la taxonomía a modificar. |
| `decisiones` | `ReadonlyArray<DecisionTaxonomia>` | Lista de acciones tipadas. Se aplican en orden. |
| `store` | `Store` | Store SQLite abierto. |
| `bus` | `EventBusFase2` | Bus de eventos para emitir `TOPIC_VALIDATED` y `TAXONOMY_VALIDATED`. |
| `asignaturaId` | `string` (opcional) | Se incluye en el evento `TAXONOMY_VALIDATED`. Si no se proporciona, se extrae del YAML serializado. |

**Devuelve `ResultadoAplicarAcciones`:**

| Campo | Tipo | Descripción |
|---|---|---|
| `temasValidados` | `ReadonlyArray<string>` | Ids de topics validados en ESTA invocación (no sesiones previas). |
| `taxonomiaValidada` | `boolean` | `true` si todos los topics de la taxonomía quedaron validados. |

**Las 9 acciones tipadas (`DecisionTaxonomia`):**

Acciones de cluster:

| `kind` | Campos adicionales | Efecto SQL |
|---|---|---|
| `aceptar` | `topicId` | `UPDATE topics SET status='validated'` |
| `renombrar` | `topicId`, `nuevoTitulo` | Aplica `sanearTextoLibre` y actualiza `title + status` |
| `fusionar_con` | `topicIdOrigen`, `topicIdDestino` | Mueve chunks y prerrequisitos al destino; borra el origen |
| `dividir_en` | `topicId`, `divisiones[]` | Crea N topics nuevos con `status='validated'`; borra el origen |
| `descartar` | `topicId` | Reasigna chunks a `tema-sin-asignar`; borra el topic |
| `reasignar_chunks` | `topicIdOrigen`, `topicIdDestino`, `chunkIds[]` | Mueve solo los chunks indicados |

Acciones de prerequisito:

| `kind` | Campos adicionales | Efecto SQL |
|---|---|---|
| `confirmar` | `topicId`, `prereqId` | `UPDATE topic_prerequisites SET status='confirmed'` |
| `quitar` | `topicId`, `prereqId` | `DELETE FROM topic_prerequisites` |
| `anadir` | `topicId`, `prereqId`, `prereqKind` | `INSERT ... ON CONFLICT DO UPDATE SET status='confirmed'` |

**Errores:**

- `ErrorTipado(KB_TAXONOMIA_NO_ENCONTRADA)` si la taxonomía no existe.
- `ErrorTipado(KB_TOPIC_NO_ENCONTRADO)` si un `topicId` referenciado no pertenece a la taxonomía.
- `ErrorTipado(KB_VALIDATION_ACCION_INVALIDA)` si una acción falla (rollback completo). Los metadatos incluyen `{ indice, kind }`.

**Ejemplo:**

```typescript
import { aplicarAcciones } from '@uni-686f6c61/teacher-kb';
import type { DecisionTaxonomia } from '@uni-686f6c61/teacher-kb';

const decisiones: DecisionTaxonomia[] = [
  { kind: 'aceptar', topicId: 'tema-01-algebra' },
  { kind: 'renombrar', topicId: 'tema-02-calculo', nuevoTitulo: 'Cálculo diferencial' },
  { kind: 'fusionar_con', topicIdOrigen: 'tema-03-foo', topicIdDestino: 'tema-01-algebra' },
  { kind: 'confirmar', topicId: 'tema-01-algebra', prereqId: 'tema-02-calculo' },
];

const { temasValidados, taxonomiaValidada } = await aplicarAcciones({
  taxonomiaId,
  decisiones,
  store,
  bus,
  asignaturaId: 'algebra-lineal-2026-27',
});
console.log(temasValidados);     // ['tema-01-algebra', 'tema-02-calculo']
console.log(taxonomiaValidada);  // true o false según queden pendientes
```

**Test de referencia:** `validate/apply.test.ts`

---

### `temasPendientes(taxonomiaId, store)`

Devuelve los temas de la taxonomía que aún tienen `status='proposed'`. Lecturas
sin transacción; no muta nada. Si la taxonomía no existe, devuelve lista vacía.

```typescript
function temasPendientes(taxonomiaId: string, store: Store): ReadonlyArray<TemaPendiente>
```

**Devuelve `TemaPendiente[]`:**

| Campo | Tipo | Descripción |
|---|---|---|
| `id` | `string` | Id del topic pendiente. |
| `titulo` | `string` | Título actual del topic. |
| `descripcion` | `string` | Descripción actual del topic. |

Devuelve los temas en orden de `position ASC` (el orden en que se crearon).

### `reanudar(opciones)`

Aplica decisiones nuevas sobre el estado parcial de una sesión de validación.
Garantiza que `TOPIC_VALIDATED` no se emite duplicado para topics ya validados
en sesiones previas (PRD HU-40 §5.2). Si `decisionesNuevas` está vacío, devuelve
el estado actual sin emitir eventos.

```typescript
async function reanudar(opciones: OpcionesReanudar): Promise<ResultadoReanudar>
```

**Parámetros:**

| Campo | Tipo | Descripción |
|---|---|---|
| `taxonomiaId` | `string` | Identificador de la taxonomía. |
| `decisionesNuevas` | `ReadonlyArray<DecisionTaxonomia>` | Acciones de la sesión actual (no acumuladas de sesiones previas). |
| `store` | `Store` | Store abierto. |
| `bus` | `EventBusFase2` | Bus de eventos. |
| `asignaturaId` | `string` (opcional) | Se propaga a `aplicarAcciones`. |

**Devuelve `ResultadoReanudar`:**

| Campo | Tipo | Descripción |
|---|---|---|
| `temasValidadosEnSesion` | `ReadonlyArray<string>` | Topics validados en ESTA sesión. |
| `taxonomiaValidada` | `boolean` | `true` si la taxonomía completa quedó validada. |

**Ejemplo (abandono y reanudación):**

```typescript
import { temasPendientes, reanudar } from '@uni-686f6c61/teacher-kb';

// Sesión 1: el profesor valida 3 de 5 temas y abandona.
await aplicarAcciones({ taxonomiaId, decisiones: primerasTres, store, bus });

// Más tarde — Sesión 2: recuperar pendientes y continuar.
const pendientes = temasPendientes(taxonomiaId, store);
console.log(pendientes.length); // 2

const { temasValidadosEnSesion, taxonomiaValidada } = await reanudar({
  taxonomiaId,
  decisionesNuevas: [
    { kind: 'aceptar', topicId: pendientes[0].id },
    { kind: 'aceptar', topicId: pendientes[1].id },
  ],
  store,
  bus,
});
console.log(taxonomiaValidada); // true — ahora todos están validados
```

**Test de referencia:** `validate/reanudacion.test.ts`

---

## API pública — `api.ts`

### `proponerTaxonomia(opciones)`

Ejecuta el pipeline completo de categorización HU-39 sobre los chunks indexados:
HDBSCAN-lite → asignación de ruido → reordenado estructural → nombrado LLM en
paralelo → detección de prerrequisitos → persistencia → eventos.

```typescript
async function proponerTaxonomia(
  opciones: OpcionesProponerTaxonomia,
): Promise<ResultadoProponerTaxonomia>
```

**Parámetros `OpcionesProponerTaxonomia`:**

| Campo | Tipo | Descripción |
|---|---|---|
| `asignaturaId` | `string` | Identificador de la asignatura. Se persiste en la taxonomía y en los eventos. |
| `cursoId` | `string` | Identificador del curso académico. |
| `parametrosHdbscan` | `Partial<ParametrosHdbscan>` (opcional) | `minClusterSize`, `minSamples`, `seed`. Defectos: `3`, `3`, `42`. |
| `algoritmo` | `'hdbscan-lite' \| 'dbscan'` (opcional) | Algoritmo de clustering. Defecto `'hdbscan-lite'` (ADR-016 v2). |
| `deps.store` | `Store` | Store SQLite con chunks indexados. |
| `deps.bus` | `EventBusFase2` | Bus de eventos. |
| `deps.llmRouter` | `Router` | Router LLM (mockeable en tests). |

**Devuelve:** `TaxonomiaPropuesta & { taxonomiaId: string }`. La taxonomía queda
persistida en SQLite con `status='proposed'` y se emiten los eventos `TOPIC_PROPOSED`
(uno por tema) y `TAXONOMY_PROPOSED` (uno con el total de clusters).

**Errores:**

- `ErrorTipado(KB_SOURCE_NO_ENCONTRADA)` si el store no tiene chunks con vectores.
- `ErrorTipado(KB_LLM_NAMING_SCHEMA_INVALIDO)` si el LLM falla tras dos intentos. La transacción se revierte.

**Ejemplo:**

```typescript
import { proponerTaxonomia } from '@uni-686f6c61/teacher-kb';
import { mockLlmRouter } from './test-helpers.js';  // en tests

const propuesta = await proponerTaxonomia({
  asignaturaId: 'algebra-lineal-2026-27',
  cursoId: '2026-27',
  parametrosHdbscan: { minClusterSize: 3, seed: 42 },
  deps: {
    store,
    bus,
    llmRouter: mockLlmRouter({ titulo: 'álgebra lineal', descripcion: '...', confianza: 0.9 }),
  },
});
console.log(propuesta.taxonomiaId);         // UUID de la taxonomía persistida
console.log(propuesta.temas.length);        // número de temas generados
console.log(propuesta.temas[0].titulo);     // 'álgebra lineal' (normalizado por RAE)
```

---

### `revisarTaxonomia(opciones)`

Revisión humana de una taxonomía propuesta (HU-40). Soporta dos modos:

- **Modo headless** (con `decisiones`): aplica la lista directamente sin UI. Ideal para tests y automatización.
- **Modo interactivo** (sin `decisiones`): usa el `UiPort` inyectado (por defecto `@inquirer/prompts`) para recoger una acción por tema.

```typescript
async function revisarTaxonomia(
  opciones: OpcionesRevisarTaxonomia,
): Promise<ResultadoAplicarAcciones>
```

**Parámetros:**

| Campo | Tipo | Descripción |
|---|---|---|
| `taxonomiaId` | `string` | Identificador de la taxonomía a revisar. |
| `decisiones` | `ReadonlyArray<DecisionTaxonomia>` (opcional) | Si se proporciona, activa el modo headless. |
| `asignaturaId` | `string` (opcional) | Se propaga a `aplicarAcciones` para el evento `TAXONOMY_VALIDATED`. |
| `deps.store` | `Store` | Store abierto. |
| `deps.bus` | `EventBusFase2` | Bus de eventos. |
| `deps.ui` | `UiPort` (opcional) | Adaptador de UI. Defecto: `crearUiInquirer()`. En tests: `crearUiMock(respuestas)`. |

**Ejemplo — modo headless (tests y CI):**

```typescript
import { revisarTaxonomia } from '@uni-686f6c61/teacher-kb';
import type { DecisionTaxonomia } from '@uni-686f6c61/teacher-kb';

const decisiones: DecisionTaxonomia[] = [
  { kind: 'aceptar', topicId: 'tema-01-algebra' },
  { kind: 'renombrar', topicId: 'tema-02-foo', nuevoTitulo: 'Funciones de una variable' },
];

const resultado = await revisarTaxonomia({
  taxonomiaId,
  decisiones,
  asignaturaId: 'algebra-lineal-2026-27',
  deps: { store, bus },
});
console.log(resultado.taxonomiaValidada); // true si todos los temas quedaron validados
```

**Ejemplo — modo interactivo (consola real):**

```typescript
const resultado = await revisarTaxonomia({
  taxonomiaId,
  asignaturaId: 'algebra-lineal-2026-27',
  deps: { store, bus },  // sin `decisiones` ni `ui` → @inquirer/prompts real
});
```

**Ejemplo — mock en tests:**

```typescript
import { crearUiMock } from '@uni-686f6c61/teacher-kb';

const resultado = await revisarTaxonomia({
  taxonomiaId,
  deps: {
    store,
    bus,
    ui: crearUiMock(['aceptar', 'renombrar', 'Nuevo título']),
  },
});
```

---

### `kbTaxonomiaValidada(store, taxonomiaId, options?)`

Predicado de gate funcional para fases superiores (3-6). Devuelve `true` si la
taxonomía está validada (`status='validated'`). Con `strict: true`, lanza
`KB_TAXONOMIA_NO_VALIDADA` en lugar de devolver `false`.

```typescript
function kbTaxonomiaValidada(
  store: Store,
  taxonomiaId: string,
  options?: { readonly strict?: boolean },
): boolean
```

**Ejemplo:**

```typescript
import { kbTaxonomiaValidada } from '@uni-686f6c61/teacher-kb';

// Comprobación silenciosa:
if (!kbTaxonomiaValidada(store, taxonomiaId)) {
  console.log('La taxonomía aún no está validada.');
}

// Gate estricto (para fases superiores):
try {
  kbTaxonomiaValidada(store, taxonomiaId, { strict: true });
  // Solo llega aquí si está validada
} catch (err) {
  // ErrorTipado con codigo: 'KB_TAXONOMIA_NO_VALIDADA'
}
```

---

---

## HU-30 — Parser PDF escaneado (OCR)

### `parsearPdfOcr(buf, opciones?)`

Extrae texto de un PDF escaneado (sin capa textual seleccionable) renderizando
cada página como imagen y aplicando OCR con `tesseract.js@7.0.0`. Internamente
usa `pdfjs-dist@4.10.38` para renderizar, carga `@napi-rs/canvas` de forma
perezosa como backend bitmap cuando el flujo OCR lo necesita y ejecuta el motor
WASM de tesseract para el reconocimiento.

```typescript
async function parsearPdfOcr(
  buf: Uint8Array,
  opciones?: OpcionesOcr,
): Promise<ResultadoParserOcr>

interface OpcionesOcr {
  readonly idiomas?: ReadonlyArray<'spa' | 'cat' | 'eng'>;  // defecto: ['spa', 'cat', 'eng']
  readonly workerFactory?: WorkerFactoryOcr;                 // inyectable en tests
}

interface ResultadoParserOcr {
  readonly paginas: ReadonlyArray<PaginaOcr>;
  readonly texto: string;         // páginas unidas con '\n\n'
  readonly totalPaginas: number;
}

interface PaginaOcr {
  readonly numero: number;        // 1-based
  readonly texto: string;
  readonly confianza: number;     // media de confianza por carácter, rango [0, 100]
  readonly needsReview: boolean;  // true si confianza < umbral (defecto 60)
}
```

**Caché de modelos (ADR-022):**

Los modelos `.traineddata` se descargan la primera vez y se almacenan en:

```
Linux/macOS: $XDG_CACHE_HOME/teacher-cli/tesseract-langdata/
             (fallback: $HOME/.cache/teacher-cli/tesseract-langdata/)
Windows:     %LOCALAPPDATA%/teacher-cli/tesseract-langdata/
```

Cada descarga se verifica con SHA-256 contra una tabla de hashes conocidos en
`src/ingest/parsers/ocr/langdata-manifest.ts`. Si el hash no coincide, se
lanza `OCR_LANGDATA_CHECKSUM_MISMATCH` y el fichero descargado se elimina sin
usarse. La descarga usa `fetch` global de Node 22 LTS (ADR-013) con
`AbortSignal.timeout(60_000)` y hasta tres reintentos exponenciales.
Además, un `.traineddata` anormalmente pequeño se considera caché corrupta:
Teacher lo elimina y vuelve a descargarlo antes de arrancar Tesseract.

Si la caché ya tiene el modelo con hash correcto, la llamada a
`asegurarModelos` retorna en < 50 ms sin tocar la red.

**Validación de calidad:**

Cada página recibe una puntuación de confianza. Las páginas con confianza
< 60 (configurable en `kb.parsers.ocr.min_confidence`) se marcan con
`needsReview: true`. El parser continúa con las páginas restantes; no aborta.

**Fingerprint de fuente:**

El dispatcher `dispatchIngesta` calcula el fingerprint SHA-256 del buffer
binario antes de invocar `parsearPdfOcr`. Ese hash identifica la fuente en
`sources` con `tipo: 'pdf-scanned'`.

**Errores:**

| Código | Cuándo |
|---|---|
| `OCR_LANGDATA_CHECKSUM_MISMATCH` | El SHA-256 del `.traineddata` descargado no coincide con el esperado. Metadatos: `{ lang, expected, actual, url }`. |
| `OCR_LANGDATA_UNAVAILABLE` | La caché está vacía y no hay red disponible, o falta el backend local de canvas para rasterizar páginas. Metadatos: `{ lang, rutaCache }` o `{ dependencia }`. |
| `INGEST_PDF_INVALIDO` | `pdfjs-dist` no puede renderizar el buffer como PDF. |

**Nota de rendimiento:** la primera llamada por proceso paga el cold start del
worker tesseract (3-6 s). Un PDF de 50 páginas escaneadas tarda 30-90 s en
hardware de gama media. El worker se reutiliza entre páginas del mismo documento
y se termina en el bloque `finally`. No bloquea la ingesta de otros tipos de
documentos.

**Ejemplo:**

```typescript
import { parsearPdfOcr } from '@uni-686f6c61/teacher-kb';
import { readFileSync } from 'node:fs';

const bytes = new Uint8Array(readFileSync('apuntes-escaneados.pdf'));
const { paginas, texto } = await parsearPdfOcr(bytes, { idiomas: ['spa'] });
const paginasBajasConfianza = paginas.filter((p) => p.needsReview);
console.log(`${paginasBajasConfianza.length} páginas necesitan revisión manual`);
```

**Test de referencia:** `ingest/parsers/pdf-ocr.test.ts`

**ADR aplicable:** ADR-022 (caché de modelos tesseract, integridad SHA-256).

---

## HU-31 — Parser de notebooks Jupyter (.ipynb)

### `parsearIpynb(buf)`

Parsea un fichero `.ipynb` en formato nbformat 4.x. Extrae el texto de cada
celda según su tipo (`markdown`, `code`, `raw`) e incluye los outputs de
celdas de código cuando son texto o stream. Los outputs HTML se detectan pero
no se indexan (decisión de seguridad TM2-17); se marcan con
`metadata.has_html_output: true` para que el consumidor aplique saneamiento si
los renderiza.

```typescript
async function parsearIpynb(buf: Uint8Array): Promise<ResultadoParserIpynb>

interface ResultadoParserIpynb {
  readonly celdas: ReadonlyArray<CeldaParsed>;
  readonly texto: string;          // contenido unificado listo para el chunker
  readonly totalCeldas: number;
  readonly kernel: KernelIpynb;
}

type KernelIpynb =
  | 'python'
  | 'r'
  | 'julia'
  | 'typescript'
  | 'javascript'
  | 'rust'
  | 'go'
  | 'desconocido';

interface CeldaParsed {
  readonly tipo: 'markdown' | 'code' | 'raw';
  readonly kernel: KernelIpynb;
  readonly contenido: string;
  readonly hasHtmlOutput: boolean;  // true si algún output tiene data['text/html']
  readonly needsReview: boolean;    // true si hay traceback con ruta absoluta o token potencial
}
```

**Schema de validación (TM2-17):**

El fichero se valida con un schema Zod estricto que cubre el esquema
`nbformat 4.x`. Cualquier desviación lanza `IPYNB_FORMAT_INVALIDO` antes de
iniciar el recorrido de celdas. El fichero se rechaza si supera 50 MiB
(`kb.parsers.ipynb.max_bytes`) o 5000 celdas (`kb.parsers.ipynb.max_cells`).
La profundidad del árbol JSON se limita a 64 niveles antes de parsear.

**Kernels soportados:**

| Kernel detectado | Fuente de detección |
|---|---|
| `python` | `kernelspec.language === 'python'` o nombre que incluya 'python' |
| `r` | `kernelspec.language === 'r'` o nombre que incluya 'r' |
| `julia` | `kernelspec.language === 'julia'` |
| `typescript` | `kernelspec.language === 'typescript'` o nombre 'deno'/'ts-node' |
| `javascript` | `kernelspec.language === 'javascript'` o nombre 'deno' |
| `rust` | `kernelspec.language === 'rust'` o nombre 'evcxr' |
| `go` | `kernelspec.language === 'go'` o nombre 'gophernotes' |
| `desconocido` | Cualquier otro valor |

El kernel se propaga a cada `CeldaParsed` para que el chunker pueda asignar
`contentType: 'code'` y el parser de código (HU-33) procese las celdas con
el lenguaje correcto si se encadenan.

**Strip HTML en outputs (TM2-17):**

Los outputs de tipo `execute_result` o `display_data` que tienen
`data['text/html']` se procesan así: se prefiere `data['text/plain']` del
mismo output si existe; si no, el output se omite del texto indexable y se
marca `hasHtmlOutput: true`. Esta decisión evita que HTML con scripts o iframes
acabe en el índice sin saneamiento.

**Errores:**

| Código | Cuándo |
|---|---|
| `IPYNB_FORMAT_INVALIDO` | El schema Zod falla (no es nbformat 4.x, estructura inesperada). Metadatos: `{ campo, razon }`. |
| `IPYNB_FORMAT_INVALIDO` | El fichero supera 50 MiB. Metadatos: `{ razon: 'tamano_excedido', tamano_bytes }`. |
| `IPYNB_TOO_MANY_CELLS` | El notebook supera las 5000 celdas. Metadatos: `{ num_celdas }`. |

| Escenario | P99 |
|---|---|
| 50 celdas (caso típico) | 0,147 ms |
| 1000 celdas | 1,838 ms |
| 5000 celdas (límite duro) | 14,91 ms |

**Ejemplo:**

```typescript
import { parsearIpynb } from '@uni-686f6c61/teacher-kb';
import { readFileSync } from 'node:fs';

const bytes = new Uint8Array(readFileSync('laboratorio-algebra.ipynb'));
const { celdas, texto, kernel } = await parsearIpynb(bytes);
console.log(`Kernel detectado: ${kernel}`);            // 'python'
console.log(`Total celdas: ${celdas.length}`);
const conHtml = celdas.filter((c) => c.hasHtmlOutput);
console.log(`Celdas con HTML (no indexado): ${conHtml.length}`);
```

**Test de referencia:** `ingest/parsers/ipynb.test.ts`

---

## HU-32 — Parser PPTX (vía LibreOffice)

### `parsearPptx(buf, opciones?)`

Convierte un fichero `.pptx` o `.ppt` a PDF usando LibreOffice headless y
después lo procesa con `parsearPdfDigital`. Si la densidad textual del PDF
resultante es baja, puede encadenar `parsearPdfOcr` automáticamente.

LibreOffice es un binario nativo externo, no una dependencia npm. El parser
detecta su presencia en runtime y lanza `PARSER_NOT_IMPLEMENTED` con mensaje
de instalación accionable si no está disponible.

```typescript
async function parsearPptx(
  buf: Uint8Array,
  opciones?: OpcionesPptx,
): Promise<ResultadoParserPptx>

interface OpcionesPptx {
  readonly timeoutMs?: number;     // defecto: 120 000 ms (ADR-023)
  readonly maxBytes?: number;      // defecto: 100 MiB (kb.parsers.pptx.max_bytes)
}

interface ResultadoParserPptx {
  readonly paginas: ReadonlyArray<PaginaPdf>;   // mismo tipo que parsearPdfDigital
  readonly texto: string;
  readonly totalPaginas: number;
  readonly libreofficeVersion: string;          // versión detectada del binario
}
```

**Detección de LibreOffice (ADR-023):**

El parser detecta el binario en runtime por este orden:

1. Variable de entorno `LIBREOFFICE_BIN` si está definida y es ejecutable.
2. Candidatos por sistema operativo:
   - Linux: `['libreoffice', 'soffice']`
   - macOS: `['/Applications/LibreOffice.app/Contents/MacOS/soffice', 'libreoffice', 'soffice']`
   - Windows: `['soffice.exe', 'C:\\Program Files\\LibreOffice\\program\\soffice.exe']`
3. Se ejecuta `<bin> --version` con timeout de 3000 ms. Si responde con código
   0 y stdout contiene `'LibreOffice'`, se acepta como válido.

La detección se cachea en memoria del proceso (no a disco). Se verifica que
la versión sea **≥ 24.8.4** (parche de CVE-2024-12425 y CVE-2024-12426,
exfiltración de env vars y path traversal de fichero `.ttf`). Versiones
inferiores se rechazan con `LIBREOFFICE_VERSION_UNSUPPORTED`.

**Sandbox del proceso hijo (TM2-18):**

El proceso LibreOffice se ejecuta con:
- `cwd` fijado a un directorio temporal efímero (`mkdtemp`, permisos 0700).
- Variables de entorno reducidas: solo `PATH`, `HOME=<tmpdir>`, `LANG`,
  `TMPDIR=<tmpdir>`. Las API keys y variables del proceso padre no se propagan.
- `unshare --net` en Linux cuando está disponible (sin red para el proceso hijo).
- El directorio temporal se elimina en el bloque `finally` con
  `fs.rm({ recursive: true, force: true })`.

**Magic bytes:** el buffer se comprueba con los primeros 4 bytes del ZIP
(`PK\x03\x04`) antes de lanzar LibreOffice. Un fichero que no sea ZIP válido
lanza `INGEST_MIME_DESCONOCIDO` sin invocar el proceso externo.

**Errores:**

| Código | Cuándo |
|---|---|
| `PARSER_NOT_IMPLEMENTED` | LibreOffice no detectado. Metadatos: `{ parser: 'pptx', so, instalacion }`. El mensaje incluye el comando de instalación para el SO detectado. |
| `LIBREOFFICE_VERSION_UNSUPPORTED` | Versión < 24.8.4. Metadatos: `{ version_detectada, version_minima: '24.8.4' }`. |
| `KB_CONVERSION_PPTX_FALLO` | LibreOffice devuelve código ≠ 0 o no produce PDF. Metadatos: `{ exitCode, stderrSnippet }`. |
| `KB_CONVERSION_PPTX_TIMEOUT` | El proceso LibreOffice supera `timeoutMs`. Metadatos: `{ timeoutMs }`. |

**Nota de rendimiento:** la conversión de un PPTX de 20 diapositivas tarda
5-15 s en hardware de gama media. El timeout duro es 120 s.

**Ejemplo:**

```typescript
import { parsearPptx } from '@uni-686f6c61/teacher-kb';
import { readFileSync } from 'node:fs';

try {
  const bytes = new Uint8Array(readFileSync('tema-01-algebra.pptx'));
  const { paginas, texto, libreofficeVersion } = await parsearPptx(bytes);
  console.log(`LibreOffice ${libreofficeVersion}, ${paginas.length} diapositivas`);
} catch (err) {
  if (err instanceof ErrorTipado && err.codigo === 'PARSER_NOT_IMPLEMENTED') {
    console.error('Instala LibreOffice:', err.metadatos.instalacion);
  }
}
```

**Test de referencia:** `ingest/parsers/pptx.test.ts`

**ADR aplicable:** ADR-023 (detección de LibreOffice, sandbox, política de degradación).

---

## HU-33 — Parser de código fuente (AST con tree-sitter)

### `parsearCodigo(buf, opciones?)`

Parsea un fichero de código fuente produciendo un chunk por función, clase o
método detectado mediante análisis sintáctico con `tree-sitter@0.21.1`. Admite
5 lenguajes. Para lenguajes no soportados, ficheros > 2 MiB o fallos de carga
del parser nativo, delega al chunker de ventana deslizante (fallback determinista).

```typescript
async function parsearCodigo(
  buf: Uint8Array,
  opciones?: OpcionesCodigo,
): Promise<ResultadoParserCodigo>

interface OpcionesCodigo {
  readonly lenguaje?: LenguajeCodigo;   // override; si se omite, se detecta por extensión
  readonly rutaFichero?: string;         // usada para detectar el lenguaje por extensión
  readonly maxBytes?: number;            // defecto: 2 MiB (configurable en kb.parsers.code.max_file_bytes)
}

type LenguajeCodigo = 'typescript' | 'javascript' | 'python' | 'rust' | 'go';

interface ResultadoParserCodigo {
  readonly chunks: ReadonlyArray<ChunkCodigo>;
  readonly texto: string;
  readonly lenguaje: LenguajeCodigo | 'desconocido';
  readonly astAware: boolean;     // false si se usó fallback sliding window
}

interface ChunkCodigo {
  readonly tipo: 'function' | 'class' | 'method' | 'module';
  readonly nombre: string | undefined;
  readonly contenido: string;
  readonly lineaInicio: number;   // 1-based
  readonly lineaFin: number;
  readonly oversized: boolean;    // true si supera tamanoObjetivo pero no se corta (ADR-015)
  readonly metadata: {
    readonly ast_aware: boolean;
    readonly fallback_reason?: 'lang_not_supported' | 'file_too_large' | 'parser_load_failed' | 'parse_error';
  };
}
```

**Carga perezosa (ADR-024):**

Los parsers tree-sitter son binarios nativos (`.node`) que se importan con
`import()` dinámico solo la primera vez que se necesita cada lenguaje. La
segunda llamada al mismo lenguaje en el mismo proceso es inmediata (módulo
cacheado). Una ingesta solo de PDFs no carga ningún parser tree-sitter.

Cold start por lenguaje (una sola vez por proceso):

| Etapa | Tiempo medido |
|---|---|
| `require('tree-sitter-typescript')` | 2,64 ms |
| `require('tree-sitter')` core | 1,43 ms |
| `parser.setLanguage(typescript)` | 3,02 ms |
| **Total cold start TypeScript** | **7,22 ms** |

**Whitelist de lenguajes (TM2-19):**

Solo se cargan parsers de la whitelist `['tree-sitter-typescript', 'tree-sitter-javascript', 'tree-sitter-python', 'tree-sitter-rust', 'tree-sitter-go']`. Cualquier extensión fuera de esta lista cae al sliding window genérico; nunca se construye un `require()` dinámico por concatenación de cadenas.

Detección por extensión de fichero:

| Extensiones | Lenguaje |
|---|---|
| `.ts`, `.tsx`, `.cts`, `.mts` | `typescript` |
| `.js`, `.jsx`, `.cjs`, `.mjs` | `javascript` |
| `.py`, `.pyi` | `python` |
| `.rs` | `rust` |
| `.go` | `go` |

| Escenario | Media (producción) |
|---|---|
| 10 funciones TypeScript (~879 chars) | 0,6 ms (warm) |
| 100 funciones (~8,8 k chars) | 6 ms (warm) |
| 1000 funciones (~91 k chars) | 12-15 ms (producción real) |
| Fallback sliding window 1000 funciones | 3,6 ms |

**Errores:**

| Código | Cuándo |
|---|---|
| `CODE_FILE_TOO_LARGE` | El fichero supera el límite duro de 32 MiB. No se aplica fallback; se rechaza. |

Los ficheros entre 2 MiB y 32 MiB caen al fallback sliding window con
`metadata.fallback_reason: 'file_too_large'` sin lanzar error.

**Ejemplo:**

```typescript
import { parsearCodigo } from '@uni-686f6c61/teacher-kb';
import { readFileSync } from 'node:fs';

const bytes = new Uint8Array(readFileSync('algebra-lineal.ts'));
const { chunks, lenguaje, astAware } = await parsearCodigo(bytes, {
  rutaFichero: 'algebra-lineal.ts',
});
console.log(`Lenguaje: ${lenguaje}, AST-aware: ${astAware}`);
// Lenguaje: typescript, AST-aware: true
for (const c of chunks) {
  console.log(`  ${c.tipo} ${c.nombre ?? '(anónimo)'} — ${c.lineaInicio}:${c.lineaFin}`);
}
```

**Test de referencia:** `ingest/parsers/code.test.ts`

**ADR aplicable:** ADR-024 (carga perezosa, tope de tamaño, fallback sliding window).

---

## SF1-04 — Política Error.cause: no propagar datos sensibles

### Norma aplicable a todos los módulos

Ningún `ErrorTipado`, `Error` normal ni `cause` encadenado debe contener
valores de claves de API, tokens de autenticación ni secretos de variables de
entorno. Esta política cierra la vulnerabilidad SF1-04 detectada durante la
auditoría de fase 1, en la que ciertos drivers propagaban accidentalmente el
valor de `process.env.VOYAGE_API_KEY` (u otras) dentro de `error.message`.

**Regla de código:**

```typescript
// Incorrecto: el valor de la variable de entorno puede filtrarse a logs
throw new Error(`Petición fallida con clave ${process.env.VOYAGE_API_KEY}`);

// Correcto: solo la presencia o ausencia, nunca el valor
throw new ErrorTipado({
  codigo: 'MISSING_API_KEY',
  mensaje: 'La clave VOYAGE_API_KEY no está configurada.',
  metadatos: { variable: 'VOYAGE_API_KEY' },
});
```

**Verificación automatizada:**

El test sentinel parametrizado en `packages/*/test/sentinel-apikey.test.ts`
inyecta `process.env.SENTINEL_TOKEN = 'sentinel_b2c0f5e4f1a4'` (token de 16
hex únicos), fuerza un fallo en cada driver y backend (URL inválida, modelo
inexistente, timeout simulado) y serializa el error completo con
`JSON.stringify(err, Object.getOwnPropertyNames(err))`. El test falla si el
token sentinel aparece en cualquier parte de la serialización.

Cobertura mínima verificada: driver Ollama, driver OpenRouter, backend Voyage,
backend Ollama-embeddings, backend Transformers.js.

**Módulos donde se aplicó el refactor:**

- `packages/teacher-llm-router/src/drivers/` — todos los drivers: mensajes de
  error refactorizados para no interpolar `process.env.*` directamente.
- `packages/teacher-llm-router/src/drivers/factory.ts` — rama `default` del
  switch: cambiada de `throw new Error('Driver desconocido')` a
  `throw new ErrorTipado({ codigo: 'LLM_DRIVER_DESCONOCIDO', metadatos: { driver_solicitado } })` (SF1-06).
- `packages/core/src/config/` — se añade comprobación de tamaño antes de
  leer `course.config.yml`: ficheros > 1 MiB lanzan `CONFIG_TOO_LARGE` sin
  pasarlos por el parser YAML (SF1-05).

---

## Módulos diferidos

Los siguientes módulos tienen su API pública tipada y sus tests marcados
con `test.todo`. La implementación llega en mini-iteraciones posteriores.
Cualquier llamada a la función principal lanza `PARSER_NOT_IMPLEMENTED`
hasta entonces.

| Módulo | Export principal | HU | Dependencia prevista |
|---|---|---|---|
| `ingest/parsers/url.ts` | `parsearUrl` | HU-34 | `fetch` + `safeFetch` (ADR-020) |
| `ingest/parsers/video-transcript.ts` | `transcribirVideo` | HU-34 | TBD |
| `skin-in-the-game/math-verify.ts` | `verificarFormula` | HU-43 | `mathjs` |
| `skin-in-the-game/code-verify.ts` | `verificarCodigo` | HU-43 | Sandbox (ADR-017 v2) |
| `skin-in-the-game/table-verify.ts` | `verificarTabla` | HU-43 | `mathjs` |
| `skin-in-the-game/citation-verify.ts` | `verificarCita` | HU-43 | Store |
| `skin-in-the-game/sandbox.ts` | `crearSandbox` | HU-43 | ADR-017 v2 |
| `web/safeFetch.ts` | `safeFetch` | ADR-020 | SSRF guard |
| `store/verifications.ts` | `insertarVerificacion` | HU-43 | — |

---

---

## HU-38 — Búsqueda híbrida (vectorial + FTS5)

### `buscarHibrido(store, opciones)`

Busca los `topK` chunks más relevantes combinando búsqueda vectorial (KNN sobre
`chunks_vec` con sqlite-vec) y búsqueda léxica (FTS5 BM25 sobre `chunks_fts`).
Los scores de ambas ramas se normalizan con min-max y se fusionan linealmente
con el parámetro `alpha`.

```typescript
async function buscarHibrido(
  store: Store,
  opciones: OpcionesBuscarHibrido,
): Promise<ResultadoBusquedaHibrida>

interface OpcionesBuscarHibrido {
  readonly query: string;
  readonly queryEmbedding: ReadonlyArray<number>;
  readonly alpha?: number;   // defecto: 0.7 — ver nota debajo
  readonly topK?: number;    // defecto: 5; rango válido [1, 100]
  readonly filtros?: FiltrosBuscarHibrido;
}

interface FiltrosBuscarHibrido {
  readonly topicId?: string;       // restringe a chunks vinculados a ese tema
  readonly contentType?: ChunkContentType;  // 'text' | 'code' | 'formula' | ...
  readonly lang?: string;          // p. ej. 'es', 'en', 'ca'
}

interface ResultadoBusquedaHibrida {
  readonly resultados: ReadonlyArray<ItemBusquedaHibrida>;
  readonly decisiones: DecisionesBusquedaHibrida;
}

interface ItemBusquedaHibrida {
  readonly chunkId: string;
  readonly score: number;        // score fusionado, rango [0, 1]
  readonly scoreVec: number;     // componente vectorial normalizada, [0, 1]
  readonly scoreFts: number;     // componente FTS5 normalizada, [0, 1]
  readonly fingerprint: string;  // SHA-256 del chunk para validación
  readonly contentPreview: string;  // primeros 200 chars del contenido
}

interface DecisionesBusquedaHibrida {
  readonly ftsAplicado: boolean;
  readonly vectorAplicado: boolean;
  readonly alphaEfectivo: number;
  readonly topK: number;
  readonly fallback?: 'query_invalida' | 'fts_sin_resultados' | 'fts_error';
  readonly queryTruncada?: boolean;    // true si la query superaba 1024 chars
  readonly queryRecortada?: boolean;   // true si los tokens válidos superaban 8
  readonly latenciaMs: number;
}
```

**Nota sobre `alpha`:** el valor `0.7` da más peso a la similitud semántica que
a la coincidencia léxica. Un valor de `1.0` equivale a búsqueda puramente
vectorial; `0.0` equivale a BM25 puro. Para material académico con términos
técnicos precisos, valores entre `0.6` y `0.8` son los recomendados.

**Fórmula de fusión:**

```
score_final = alpha × score_vec_normalizado + (1 - alpha) × score_fts_normalizado
```

La normalización min-max se calcula de forma independiente sobre el conjunto de
candidatos de cada rama, por lo que los scores son comparables entre sí.

**Sanitización defensiva de la query (TM2-20, TM2-21):**

La query de texto libre pasa por `sanitizarQueryFts` antes de llegar a FTS5.
La sanitización aplica una lista blanca de caracteres (letras Unicode `\p{L}`,
dígitos `\p{N}`, espacios y guion); todo lo demás se reemplaza por espacio. Esto
elimina silenciosamente los operadores FTS5 (`"`, `*`, `:`, `(`, `)`, `NEAR`).

Límites aplicados:
- Máximo 1024 caracteres de query (el exceso se trunca; `decisiones.queryTruncada: true`).
- Máximo 8 tokens válidos por query (el exceso se recorta; `decisiones.queryRecortada: true`).
- Tokens entre 3 y 63 caracteres.

Si la query queda vacía tras sanitizar, la rama FTS5 se omite y el resultado
es puramente vectorial (`decisiones.fallback: 'query_invalida'`).

**Timeout duro (SF-HU38-01):**

Las dos ramas (vectorial y FTS5) se ejecutan en paralelo con `Promise.all`
envuelto en un `Promise.race` con 5 000 ms. Si el timeout se alcanza, se
devuelve un resultado vacío sin lanzar excepción; la latencia queda registrada
en `decisiones.latenciaMs`.

**Filtros post-fusión:**

Los filtros (`topicId`, `contentType`, `lang`) se resuelven antes de la fusión:
se calcula el conjunto de `chunkIds` permitidos mediante una query SQL
parametrizada (sin concatenación de strings) y los candidatos que no pertenecen
a ese conjunto se descartan antes de normalizar. Esto mantiene la calidad del
ranking cuando los candidatos son pocos.

**Parámetros de validación:**

| Parámetro | Válido | Error si inválido |
|---|---|---|
| `alpha` | `[0, 1]`, finito | `KB_BUSQUEDA_ALPHA_INVALIDO` |
| `topK` | Entero en `[1, 100]` | `KB_BUSQUEDA_TOPK_INVALIDO` |

**Errores:**

| Código | Cuándo |
|---|---|
| `KB_BUSQUEDA_ALPHA_INVALIDO` | `alpha` fuera de `[0, 1]` o no finito. Metadatos: `{ alpha }`. |
| `KB_BUSQUEDA_TOPK_INVALIDO` | `topK` fuera de `[1, 100]` o no entero. Metadatos: `{ topK, max: 100 }`. |

**Nota:** la función nunca lanza por culpa de la query de texto (si la query
es inválida, la rama FTS5 se omite con gracia). Solo lanza para `alpha` y
`topK` inválidos.

**Rendimiento medido** (fuente: bench `busqueda-hibrida.bench.ts`):
- N=500 chunks → P95 1 ms (ambas ramas + fusión + metadatos).
- N=1000 chunks → P95 2 ms.

**Ejemplo:**

```typescript
import { abrirStore, buscarHibrido } from '@uni-686f6c61/teacher-kb';
import { crearEmbeddingsRouter } from '@uni-686f6c61/teacher-embeddings-router';

const store = abrirStore({ ruta: 'asignatura.sqlite', dimEmbeddings: 384 });
const router = crearEmbeddingsRouter({ /* ... */ });

const consulta = 'producto escalar de vectores';
const resp = await router.embeddear({ textos: [consulta], familia: 'text' });
const queryEmbedding = resp.vectores[0];

const { resultados, decisiones } = await buscarHibrido(store, {
  query: consulta,
  queryEmbedding,
  alpha: 0.7,
  topK: 5,
  filtros: { contentType: 'text', lang: 'es' },
});

console.log(`FTS5 aplicado: ${decisiones.ftsAplicado}`);
for (const r of resultados) {
  console.log(`chunk=${r.chunkId} score=${r.score.toFixed(3)} — ${r.contentPreview}`);
}
```

**Test de referencia:** `store/chunks.test.ts` (sección `buscarHibrido`)

---

### `sanitizarQueryFts(query)`

Sanitización defensiva de la query de texto libre para FTS5. Nunca lanza.
Devuelve un objeto con la query normalizada, los tokens válidos, la expresión
`MATCH` lista para usar y las banderas de truncado y recorte.

```typescript
function sanitizarQueryFts(query: string): ResultadoSanitizacionFts

interface ResultadoSanitizacionFts {
  readonly queryNormalizada: string;
  readonly tokens: ReadonlyArray<string>;
  readonly expresionFts: string;   // '"tok1" OR "tok2" OR ...' o '' si vacía
  readonly aplicable: boolean;     // true si quedan ≥1 tokens válidos
  readonly truncada: boolean;
  readonly recortada: boolean;
}
```

**Ejemplo:**

```typescript
import { sanitizarQueryFts } from '@uni-686f6c61/teacher-kb';

const r = sanitizarQueryFts('producto escalar de vectores en R^n');
console.log(r.aplicable);     // true
console.log(r.tokens);        // ['producto', 'escalar', 'vectores']
console.log(r.expresionFts);  // '"producto" OR "escalar" OR "vectores"'

// Los operadores FTS5 se neutralizan:
const r2 = sanitizarQueryFts('"algebra" NEAR/5 lineal OR *truncado*');
console.log(r2.tokens);       // ['algebra', 'lineal', 'truncado']
// — las comillas, 'NEAR/5' y '*' han sido reemplazados por espacio
```

**Test de referencia:** `store/chunks.test.ts` (sección `sanitizarQueryFts`)

---

## HU-44 — Manifiestos bidireccionales artefacto ↔ chunk

Los manifiestos registran qué chunks del store justifican la generación de cada
artefacto (test, práctica, rúbrica, etc.). La trazabilidad es bidireccional:
dado un artefacto, se obtienen sus chunks; dado un chunk, se obtienen sus
artefactos. El mecanismo de staleness detecta cuando un chunk ha cambiado de
contenido y los artefactos que dependen de él requieren regeneración.

**Esquema de tablas (migración 003 y 004):**

- `manifest_artifacts`: una fila por artefacto con `artifact_id` (UUID v4,
  UNIQUE), `kind`, `source_module`, `created_at` y `stale_since` opcional.
- `manifests`: N filas por artefacto, una por chunk citado, con `chunk_id`
  (FK a `chunks.id` con `ON DELETE CASCADE`), `weight` y `stale_since`.

El `ON DELETE CASCADE` en `manifests` garantiza que si un chunk se borra (p. ej.
en una re-ingesta), sus filas de manifiesto desaparecen; la fila del artefacto
en `manifest_artifacts` sobrevive y se detecta con `manifestosHuerfanos`.

**Trigger SQLite (`tr_manifests_stale_on_chunk_update`):**

Se activa automáticamente cuando `chunks.fingerprint` cambia (re-ingesta del
mismo documento con contenido diferente). Marca `manifests.stale_since` con
`strftime('%Y-%m-%dT%H:%M:%SZ', 'now')` para cada fila afectada. La función
`marcarStaleSiChunkCambia` ofrece el mismo comportamiento con reloj inyectable
para tests deterministas.

---

### `registrarManifiesto(store, opciones, reloj?)`

Registra un artefacto y su lista de chunks justificadores en una transacción
atómica. Valida todas las entradas antes de tocar la base de datos (TM2-23).

```typescript
function registrarManifiesto(
  store: Store,
  opciones: OpcionesRegistrarManifiesto,
  reloj?: RelojInyectable,
): RegistroArtefacto

interface OpcionesRegistrarManifiesto {
  readonly artifactId: string;               // UUID v4 obligatorio
  readonly kind: KindArtefacto;
  readonly sourceModule: SourceModule;
  readonly chunkIds: ReadonlyArray<EntradaChunkManifest>;
  readonly topicId?: string;                 // defecto: 'tema-00-libre'
}

// Cada entrada puede ser un string (chunkId, weight=1.0) o un objeto:
type EntradaChunkManifest = string | { readonly chunkId: string; readonly weight?: number };
```

**Tipos enumerados:**

```typescript
// kind — lista cerrada (TM2-23):
type KindArtefacto =
  | 'test' | 'practica' | 'rubrica' | 'foro'
  | 'foro_post' | 'correccion' | 'export' | 'plan' | 'otro';

// sourceModule — convención 'fase<N>/<componente>':
type SourceModule =
  | 'fase4/generador' | 'fase4/generador-tests'
  | 'fase5/foro' | 'fase5/correccion' | 'fase5/corrector'
  | 'fase6/export' | 'fase6/exporter'
  | 'smoke' | 'otro';
```

**Devuelve `RegistroArtefacto`:**

| Campo | Tipo | Descripción |
|---|---|---|
| `id` | `string` | Clave técnica interna (`mfa_<21 chars>`). No es UUID v4. |
| `artifactId` | `string` | El UUID v4 de negocio pasado en `opciones`. |
| `kind` | `KindArtefacto` | Tipo del artefacto. |
| `sourceModule` | `SourceModule` | Módulo que generó el artefacto. |
| `createdAt` | `string` | ISO 8601 UTC del registro. |
| `staleSince` | `string \| null` | `null` si no hay staleness. |

**Validaciones (TM2-23):**

1. `artifactId` debe ser UUID v4 (expresión regular estricta).
2. `kind` debe pertenecer a la lista cerrada de `KindArtefacto`.
3. `sourceModule` debe pertenecer a la lista cerrada de `SourceModule`.
4. `chunkIds` no puede estar vacío.
5. Cada `chunkId` debe existir en la tabla `chunks`.
6. `artifactId` no puede estar ya registrado en `manifest_artifacts`.
7. `weight` (si se proporciona) debe ser un número finito en `[0, 1]`.

**Errores:**

| Código | Cuándo |
|---|---|
| `ID_INVALIDO` | `artifactId` vacío o no es UUID v4 válido. |
| `KB_MANIFIESTO_KIND_INVALIDO` | `kind` fuera de la lista cerrada. Metadatos: `{ kind, validos }`. |
| `KB_MANIFIESTO_SOURCE_MODULE_INVALIDO` | `sourceModule` fuera de la lista cerrada. Metadatos: `{ sourceModule, validos }`. |
| `KB_MANIFIESTO_CHUNK_INEXISTENTE` | `chunkIds` vacío, o algún `chunkId` no existe en `chunks`. Metadatos: `{ artifactId, chunkId }`. |
| `KB_MANIFIESTO_DUPLICADO` | `artifactId` ya registrado. Metadatos: `{ artifactId }`. |

**Ejemplo:**

```typescript
import { registrarManifiesto } from '@uni-686f6c61/teacher-kb';
import { randomUUID } from 'node:crypto';

const artefacto = registrarManifiesto(store, {
  artifactId: randomUUID(),  // UUID v4 del sistema que genera el test
  kind: 'test',
  sourceModule: 'fase4/generador-tests',
  chunkIds: [
    'f3a1...',           // weight por defecto = 1.0
    { chunkId: 'b2d5...', weight: 0.8 },
  ],
  topicId: 'tema-02-calculo-diferencial',
});

console.log(artefacto.artifactId);   // UUID v4 del artefacto
console.log(artefacto.staleSince);   // null
```

**Test de referencia:** `store/manifests.test.ts`

---

### `buscarPorArtefacto(store, artifactId)`

Consulta directa artefacto → chunks. Devuelve `null` si el artefacto no existe.

```typescript
function buscarPorArtefacto(
  store: Store,
  artifactId: string,
): RegistroArtefactoConChunks | null

interface RegistroArtefactoConChunks {
  readonly artefacto: RegistroArtefacto;
  readonly chunks: ReadonlyArray<ChunkDeManifest>;
}

interface ChunkDeManifest {
  readonly chunkId: string;
  readonly weight: number;
  readonly staleSince: string | null;
}
```

**Ejemplo:**

```typescript
const resultado = buscarPorArtefacto(store, artefactoId);
if (resultado === null) {
  console.log('Artefacto no encontrado.');
} else {
  console.log(`Artefacto ${resultado.artefacto.kind} cita ${resultado.chunks.length} chunks`);
  const stale = resultado.chunks.filter((c) => c.staleSince !== null);
  if (stale.length > 0) {
    console.log(`${stale.length} chunks marcados stale — regenerar artefacto`);
  }
}
```

**Test de referencia:** `store/manifests.test.ts`

---

### `buscarPorChunk(store, chunkId)`

Consulta inversa chunk → artefactos. Devuelve la lista de artefactos que citan
ese chunk. Devuelve array vacío si ningún artefacto lo referencia.

```typescript
function buscarPorChunk(store: Store, chunkId: string): ReadonlyArray<ManifestPorChunk>

interface ManifestPorChunk {
  readonly artifactId: string;
  readonly kind: KindArtefacto;
  readonly sourceModule: SourceModule;
  readonly weight: number;
  readonly staleSince: string | null;
}
```

**Ejemplo:**

```typescript
const artefactos = buscarPorChunk(store, 'f3a1...');
for (const a of artefactos) {
  console.log(`${a.kind} (${a.sourceModule}) — peso ${a.weight}`);
}
// test (fase4/generador-tests) — peso 1
```

**Test de referencia:** `store/manifests.test.ts`

---

### `buscarPorTema(store, topicId)`

Lista todos los artefactos cuyos manifiestos referencian el tema indicado.
Útil para saber qué tests o prácticas cubren un tema dado. Devuelve array vacío
si el tema no tiene manifiestos asociados. Los resultados se ordenan por
`created_at ASC` y desempate por `artifact_id` (determinista).

```typescript
function buscarPorTema(store: Store, topicId: string): ReadonlyArray<RegistroArtefacto>
```

**Ejemplo:**

```typescript
const artefactos = buscarPorTema(store, 'tema-02-calculo-diferencial');
console.log(`${artefactos.length} artefactos cubren este tema`);
for (const a of artefactos) {
  console.log(`  ${a.kind}: ${a.artifactId}`);
}
```

**Test de referencia:** `store/manifests.test.ts`

---

### `manifestosHuerfanos(store)`

Detecta inconsistencias de trazabilidad: artefactos en `manifest_artifacts`
cuyas filas en `manifests` han desaparecido por un `ON DELETE CASCADE` al
borrar chunks. Esto ocurre típicamente tras re-ingestas que descartan chunks
obsoletos.

```typescript
function manifestosHuerfanos(store: Store): ReporteHuerfanos

interface ReporteHuerfanos {
  readonly artefactosSinChunks: ReadonlyArray<RegistroArtefacto>;
  readonly chunksSinArtefacto: ReadonlyArray<string>;  // siempre vacío (ver nota)
}
```

**Nota:** `chunksSinArtefacto` es siempre vacío en esta versión. Los chunks sin
manifiesto son el estado normal de los documentos ingeridos pero no todavía
generados en artefactos; no se consideran huérfanos por defecto (criterio PRD §5.4).

**Ejemplo:**

```typescript
const { artefactosSinChunks } = manifestosHuerfanos(store);
if (artefactosSinChunks.length > 0) {
  console.warn(`${artefactosSinChunks.length} artefactos sin chunks. Considera regenerarlos.`);
  for (const a of artefactosSinChunks) {
    console.warn(`  ${a.kind} ${a.artifactId} (creado ${a.createdAt})`);
  }
}
```

**Test de referencia:** `store/manifests.test.ts`

---

### `marcarStaleSiChunkCambia(store, chunkId, nuevoFingerprint, options?)`

Marca como stale todas las filas de `manifests` que referencian el `chunkId`
dado, y propaga la marca a los artefactos correspondientes en
`manifest_artifacts`. Ambas actualizaciones se ejecutan en una única transacción.

Complementa el trigger SQLite en escenarios donde se necesita un reloj
inyectable (tests deterministas) o cuando el flujo de aplicación quiere
propagar el stale antes de ejecutar el `UPDATE` en `chunks`.

Idempotente: si la marca `stale_since` ya estaba presente, no la sobreescribe.

```typescript
function marcarStaleSiChunkCambia(
  store: Store,
  chunkId: string,
  nuevoFingerprint: string,
  options?: { readonly ahora?: () => string },
): ResultadoMarcadoStale

interface ResultadoMarcadoStale {
  readonly manifestsMarcados: number;
  readonly artefactosMarcados: ReadonlyArray<string>;  // lista de artifactIds afectados
  readonly staleSince: string;                          // timestamp ISO 8601 usado
}
```

**Ejemplo:**

```typescript
import { marcarStaleSiChunkCambia } from '@uni-686f6c61/teacher-kb';

// En producción (reloj real):
const resultado = marcarStaleSiChunkCambia(store, chunkId, nuevoFingerprint);
console.log(`${resultado.manifestsMarcados} manifiestos marcados stale`);
console.log(`Artefactos afectados: ${resultado.artefactosMarcados.join(', ')}`);

// En tests (reloj inyectado para determinismo):
const relojFijo = () => '2026-05-12T00:00:00Z';
const r = marcarStaleSiChunkCambia(store, chunkId, nuevoFingerprint, { ahora: relojFijo });
console.log(r.staleSince); // '2026-05-12T00:00:00Z'
```

**Test de referencia:** `store/manifests.test.ts`

---

### `listarArtefactosStale(store)`

Devuelve todos los artefactos que tienen `stale_since` no nulo, ordenados de
más reciente a más antiguo. Útil para monitorizar qué artefactos requieren
regeneración.

```typescript
function listarArtefactosStale(store: Store): ReadonlyArray<RegistroArtefacto>
```

**Ejemplo:**

```typescript
const stale = listarArtefactosStale(store);
if (stale.length === 0) {
  console.log('No hay artefactos stale. Todo en orden.');
} else {
  console.warn(`${stale.length} artefactos requieren regeneración:`);
  for (const a of stale) {
    console.warn(`  ${a.kind} ${a.artifactId} — stale desde ${a.staleSince}`);
  }
}
```

**Test de referencia:** `store/manifests.test.ts`

---

## HU-38 + HU-44 — Fachadas en api.ts

### `buscarConocimiento(opciones)`

Fachada de alto nivel sobre `buscarHibrido`. Mantiene la firma `{ deps }`
habitual del resto de la API de fase 2 y desacopla al caller del `Store`
concreto. El caller es responsable de calcular el `queryEmbedding` con su
router de embeddings; esto permite inyectar cualquier backend (local, remoto,
mock) sin cambiar el contrato de búsqueda.

```typescript
async function buscarConocimiento(
  opciones: OpcionesBuscarConocimiento,
): Promise<ResultadoBusquedaHibrida>

interface OpcionesBuscarConocimiento {
  readonly query: string;
  readonly queryEmbedding: ReadonlyArray<number>;
  readonly topK?: number;
  readonly alpha?: number;
  readonly filtros?: FiltrosBuscarHibrido;
  readonly deps: {
    readonly store: Store;
  };
}
```

**Errores:** los mismos que `buscarHibrido` (`KB_BUSQUEDA_ALPHA_INVALIDO`,
`KB_BUSQUEDA_TOPK_INVALIDO`).

**Ejemplo:**

```typescript
import { buscarConocimiento } from '@uni-686f6c61/teacher-kb';
import { crearEmbeddingsRouter } from '@uni-686f6c61/teacher-embeddings-router';

const router = crearEmbeddingsRouter({ /* perfil del profesor */ });
const consulta = 'integral por partes';
const resp = await router.embeddear({ textos: [consulta], familia: 'text' });

const { resultados, decisiones } = await buscarConocimiento({
  query: consulta,
  queryEmbedding: resp.vectores[0],
  topK: 10,
  alpha: 0.7,
  filtros: { topicId: 'tema-03-calculo-integral', contentType: 'text' },
  deps: { store },
});

console.log(`${resultados.length} resultados en ${decisiones.latenciaMs} ms`);
resultados.forEach((r, i) => {
  console.log(`${i + 1}. [${r.score.toFixed(3)}] ${r.contentPreview}`);
});
```

---

### `registrarArtefacto(opciones)`

Fachada de alto nivel sobre `registrarManifiesto`. Misma semántica de validación
(TM2-23): UUID v4, kind y sourceModule cerrados, transaccional. La diferencia
respecto a llamar directamente a `registrarManifiesto` es la firma `{ deps }`
consistente con el resto de la API pública de fase 2.

```typescript
function registrarArtefacto(opciones: OpcionesRegistrarArtefacto): RegistroArtefacto

interface OpcionesRegistrarArtefacto {
  readonly artifactId: string;
  readonly kind: KindArtefacto;
  readonly sourceModule: SourceModule;
  readonly chunkIds: ReadonlyArray<EntradaChunkManifest>;
  readonly topicId?: string;
  readonly deps: {
    readonly store: Store;
  };
}
```

**Errores:** los mismos que `registrarManifiesto`.

**Ejemplo:**

```typescript
import { registrarArtefacto } from '@uni-686f6c61/teacher-kb';
import { randomUUID } from 'node:crypto';

const artefacto = registrarArtefacto({
  artifactId: randomUUID(),
  kind: 'test',
  sourceModule: 'fase4/generador-tests',
  chunkIds: ['chunk-abc', 'chunk-def'],
  topicId: 'tema-02-calculo-diferencial',
  deps: { store },
});
console.log(artefacto.staleSince); // null — recién registrado
```

---

### `consultarArtefacto(opciones)`

Consulta inversa estricta por `artifactId`. A diferencia de `buscarPorArtefacto`,
lanza `KB_MANIFIESTO_ARTEFACTO_NO_ENCONTRADO` si el artefacto no existe.
Para una consulta no-estricta que puede devolver `null`, usar
`buscarPorArtefacto` directamente.

```typescript
function consultarArtefacto(
  opciones: OpcionesConsultarArtefacto,
): RegistroArtefactoConChunks

interface OpcionesConsultarArtefacto {
  readonly artifactId: string;
  readonly deps: {
    readonly store: Store;
  };
}
```

**Errores:**

| Código | Cuándo |
|---|---|
| `KB_MANIFIESTO_ARTEFACTO_NO_ENCONTRADO` | El `artifactId` no existe en `manifest_artifacts`. Metadatos: `{ artifactId }`. |

**Ejemplo:**

```typescript
import { consultarArtefacto } from '@uni-686f6c61/teacher-kb';
import { ErrorTipado } from '@uni-686f6c61/core';

try {
  const resultado = consultarArtefacto({ artifactId, deps: { store } });
  const stale = resultado.chunks.filter((c) => c.staleSince !== null);
  console.log(`${stale.length} de ${resultado.chunks.length} chunks están stale`);
} catch (err) {
  if (err instanceof ErrorTipado && err.codigo === 'KB_MANIFIESTO_ARTEFACTO_NO_ENCONTRADO') {
    console.error('El artefacto no existe o fue eliminado.');
  }
}
```

---

## Códigos de error de HU-38 y HU-44

Los códigos siguientes se añadieron en `@uni-686f6c61/core` durante esta
mini-iteración. Se importan a través del objeto `CODIGOS_ERROR`.

### Búsqueda híbrida (HU-38)

| Código | Descripción | Metadatos |
|---|---|---|
| `KB_BUSQUEDA_ALPHA_INVALIDO` | El parámetro `alpha` no está en `[0, 1]` o no es finito. | `{ alpha }` |
| `KB_BUSQUEDA_TOPK_INVALIDO` | El parámetro `topK` no está en `[1, 100]` o no es entero. | `{ topK, max: 100 }` |
| `KB_BUSQUEDA_FTS_QUERY_INVALIDA` | Reservado para futuras validaciones de query. No se lanza en esta versión; la query inválida produce `decisiones.fallback: 'query_invalida'` sin excepción. | — |

### Manifiestos (HU-44)

| Código | Descripción | Metadatos |
|---|---|---|
| `KB_MANIFIESTO_CHUNK_INEXISTENTE` | `chunkIds` vacío o algún `chunkId` no existe en `chunks`. | `{ artifactId, chunkId? }` |
| `KB_MANIFIESTO_DUPLICADO` | El `artifactId` ya está registrado en `manifest_artifacts`. | `{ artifactId }` |
| `KB_MANIFIESTO_ARTEFACTO_NO_ENCONTRADO` | El `artifactId` no existe (lanzado por `consultarArtefacto`). | `{ artifactId }` |
| `KB_MANIFIESTO_KIND_INVALIDO` | El campo `kind` no pertenece a la lista cerrada. | `{ kind, validos }` |
| `KB_MANIFIESTO_SOURCE_MODULE_INVALIDO` | El campo `sourceModule` no pertenece a la lista cerrada. Se separa de `KB_MANIFIESTO_KIND_INVALIDO` para que el consumidor pueda distinguir cuál de los dos campos es el problema. | `{ sourceModule, validos }` |

---

## HU-41 — Calendario YAML e iCal

### `importarCalendario(opciones)`

Importa un fichero `calendar.yml` o `.ics` desde disco, valida la ruta
contra `basePermitida` (defensa contra path traversal, TM2.1-03), parsea
el contenido y persiste las sesiones en `calendar_sessions` con upsert
idempotente. Devuelve los contadores de altas y actualizaciones.

```typescript
function importarCalendario(opciones: OpcionesImportarCalendario): ResultadoImportarCalendario
```

**Parámetros (`OpcionesImportarCalendario`):**

| Campo | Tipo | Descripción |
|---|---|---|
| `rutaArchivo` | `string` | Ruta al fichero `.yml`, `.yaml` o `.ics`. |
| `asignaturaId` | `string` | Identificador de la asignatura. |
| `formato` | `'yaml' \| 'ical' \| undefined` | Formato explícito. Si se omite, se autodetecta por extensión. |
| `basePermitida` | `string` | Directorio raíz permitido. La ruta se verifica que está contenida en él y no es un symlink. |
| `deps.store` | `Store` | Store abierto. |

**Devuelve (`ResultadoImportarCalendario`):**

| Campo | Tipo | Descripción |
|---|---|---|
| `sesiones` | `ReadonlyArray<SesionCalendario>` | Sesiones parseadas y normalizadas. |
| `total` | `number` | Total de sesiones en el fichero. |
| `nuevas` | `number` | Sesiones insertadas por primera vez. |
| `actualizadas` | `number` | Sesiones actualizadas por upsert. |

**Errores:**

| Código | Cuándo |
|---|---|
| `KB_CALENDAR_RUTA_INVALIDA` | La ruta contiene `..`, apunta fuera de `basePermitida`, es un symlink o el fichero no existe. |
| `KB_CALENDAR_FORMATO_INVALIDO` | La extensión no es `.yml`, `.yaml` ni `.ics`, o el valor de `formato` no es `'yaml'` ni `'ical'`. |
| `KB_CALENDAR_DEMASIADO_GRANDE` | El fichero supera 1 MiB (YAML o iCal) o el `.ics` tiene más de 10 000 VEVENT. |
| `KB_CALENDAR_YAML_INVALIDO` | El `calendar.yml` no es YAML válido, falla el schema Zod o contiene valores prohibidos. |
| `KB_CALENDAR_ICAL_INVALIDO` | El `.ics` carece de `BEGIN:VCALENDAR`, node-ical falla al parsearlo o contiene RRULE `FREQ=SECONDLY/MINUTELY` o `tema_ids` inválidos. |

**Ejemplo:**

```typescript
import { importarCalendario } from '@uni-686f6c61/teacher-kb';

const resultado = importarCalendario({
  rutaArchivo: '/datos/algebra/calendar.yml',
  asignaturaId: 'algebra-lineal-2026-27',
  basePermitida: '/datos/algebra',
  deps: { store },
});

console.log(`Importadas ${resultado.nuevas} sesiones nuevas, ${resultado.actualizadas} actualizadas.`);
```

---

### `exportarCalendario(opciones)`

Lee todas las sesiones de `calendar_sessions` y las serializa al formato
indicado (`'yaml'` o `'ical'`). Devuelve la cadena lista para `fs.writeFile`.

```typescript
function exportarCalendario(opciones: OpcionesExportarCalendario): string
```

**Parámetros (`OpcionesExportarCalendario`):**

| Campo | Tipo | Descripción |
|---|---|---|
| `asignaturaId` | `string` | Identificador de la asignatura. |
| `formato` | `'yaml' \| 'ical'` | Formato de salida. |
| `deps.store` | `Store` | Store abierto. |

**Devuelve:** `string` — contenido YAML o iCal listo para persistir.

**Errores:**

| Código | Cuándo |
|---|---|
| `KB_CALENDAR_FORMATO_INVALIDO` | El valor de `formato` no es `'yaml'` ni `'ical'`. |

**Ejemplo:**

```typescript
import { exportarCalendario } from '@uni-686f6c61/teacher-kb';
import { writeFileSync } from 'node:fs';

const ics = exportarCalendario({ asignaturaId: 'algebra-lineal-2026-27', formato: 'ical', deps: { store } });
writeFileSync('/datos/algebra/plan.ics', ics, 'utf8');

const yml = exportarCalendario({ asignaturaId: 'algebra-lineal-2026-27', formato: 'yaml', deps: { store } });
writeFileSync('/datos/algebra/calendar.yml', yml, 'utf8');
```

---

### `aplicarBindingCalendario(opciones)`

Aplica el binding sesión↔tema(s) de forma atómica e idempotente. Para cada
sesión, borra los bindings previos e inserta los nuevos en `calendar_bindings`.
Verifica previamente la existencia de todas las sesiones y todos los `tema_ids`.

```typescript
function aplicarBindingCalendario(opciones: OpcionesAplicarBindingCalendario): {
  readonly bindingsInsertados: number;
  readonly sesionesAfectadas: number;
}
```

**Parámetros (`OpcionesAplicarBindingCalendario`):**

| Campo | Tipo | Descripción |
|---|---|---|
| `sesiones` | `ReadonlyArray<SesionCalendario>` | Sesiones con sus `tema_ids`. Las sesiones con `tema_ids: []` eliminan bindings previos. |
| `taxonomiaId` | `string \| undefined` | Reservado para uso futuro multi-taxonomía. |
| `deps.store` | `Store` | Store abierto. |

**Errores:**

| Código | Cuándo |
|---|---|
| `KB_CALENDAR_SESION_NO_ENCONTRADA` | Un `sesion.id` no existe en `calendar_sessions`. Metadatos: `{ session_ids_huerfanos }`. |
| `KB_CALENDAR_TEMA_DESCONOCIDO` | Un `tema_id` no existe en `topics`. Metadatos: `{ tema_ids_huerfanos }`. |

**Ejemplo:**

```typescript
import { importarCalendario, aplicarBindingCalendario } from '@uni-686f6c61/teacher-kb';

const { sesiones } = importarCalendario({ rutaArchivo: '/datos/algebra/calendar.yml', asignaturaId: 'algebra-lineal-2026-27', basePermitida: '/datos/algebra', deps: { store } });
const { bindingsInsertados } = aplicarBindingCalendario({ sesiones, deps: { store } });
console.log(`${bindingsInsertados} bindings insertados.`);
```

---

## HU-42 — Detección de huecos del curso

### `detectarHuecosCurso(opciones)`

Detecta cuatro categorías de hueco en la planificación docente. El algoritmo
es O(S + T) tras tres SELECT iniciales, donde S = sesiones y T = temas.

**Política de umbrales (estricta):**
- `> overload` → sobrecarga.
- `0 < c < underload` → infrasaturación.
- `c = 0` → tema sin sesión (lista aparte de infrasaturaciones).

```typescript
function detectarHuecosCurso(opciones: OpcionesDetectarHuecosCurso): ResultadoHuecos
```

**Parámetros (`OpcionesDetectarHuecosCurso`):**

| Campo | Tipo | Descripción |
|---|---|---|
| `asignaturaId` | `string` | Identificador de la asignatura. |
| `cursoId` | `string \| undefined` | Identificador del curso académico. Reservado. |
| `umbrales.overload` | `number \| undefined` | Umbral estricto de sobrecarga (defecto ADR-028: `3`). |
| `umbrales.underload` | `number \| undefined` | Umbral estricto de infrasaturación (defecto ADR-028: `0.5`). |
| `deps.store` | `Store` | Store abierto. |

**Devuelve (`ResultadoHuecos`):**

| Campo | Tipo | Descripción |
|---|---|---|
| `sesionesSinTema` | `ReadonlyArray<string>` | IDs de sesiones sin ningún binding. |
| `temasSinSesion` | `ReadonlyArray<string>` | IDs de temas con 0 sesiones vinculadas. |
| `sobrecargas` | `ReadonlyArray<{ temaId, sesiones, umbral, sugerencia }>` | Temas con `sesiones > overload`. |
| `infrasaturaciones` | `ReadonlyArray<{ temaId, sesiones, umbral, sugerencia }>` | Temas con `0 < sesiones < underload`. |
| `umbralesEfectivos` | `UmbralesHuecos` | Umbrales realmente aplicados. |

La función devuelve siempre un objeto (nunca `null`). Las cuatro listas son
disjuntas entre sí.

**Ejemplo:**

```typescript
import { detectarHuecosCurso } from '@uni-686f6c61/teacher-kb';

const huecos = detectarHuecosCurso({
  asignaturaId: 'algebra-lineal-2026-27',
  umbrales: { overload: 4, underload: 1.0 },
  deps: { store },
});

if (huecos.sesionesSinTema.length > 0) {
  console.warn(`${huecos.sesionesSinTema.length} sesiones sin tema.`);
}
for (const s of huecos.sobrecargas) {
  console.warn(`Sobrecarga ${s.temaId}: ${s.sesiones} sesiones > ${s.umbral}. ${s.sugerencia}`);
}
```

---

## Códigos de error de HU-41 y HU-42

| Código | Descripción | Metadatos |
|---|---|---|
| `KB_CALENDAR_YAML_INVALIDO` | El `calendar.yml` falla la validación Zod, no es YAML válido o contiene valores prohibidos. | `{ issues? }` o `{ razon }` |
| `KB_CALENDAR_ICAL_INVALIDO` | El `.ics` carece de `BEGIN:VCALENDAR`, falla el parseo, contiene RRULE `FREQ=SECONDLY/MINUTELY` o `tema_ids` inválidos. | `{ razon }` |
| `KB_CALENDAR_DEMASIADO_GRANDE` | El fichero supera 1 MiB o el `.ics` tiene más de 10 000 VEVENT. | `{ tamanoBytes, limiteBytes }` o `{ numEventos, limite }` |
| `KB_CALENDAR_RUTA_INVALIDA` | La ruta contiene `..`, apunta fuera de `basePermitida`, es un symlink, no es accesible o no es un fichero regular. | `{ razon }` |
| `KB_CALENDAR_FORMATO_INVALIDO` | La extensión no es reconocible o el valor de `formato` es desconocido. | `{ extension? }` o `{ formato }` |
| `KB_CALENDAR_SESION_NO_ENCONTRADA` | `aplicarBindingCalendario` recibe un `id` de sesión que no existe en `calendar_sessions`. | `{ session_ids_huerfanos }` |
| `KB_CALENDAR_TEMA_DESCONOCIDO` | `aplicarBindingCalendario` recibe un `tema_id` que no existe en `topics`. | `{ tema_ids_huerfanos }` |

---

## HU-43 — Skin-in-the-game: verificacion ejecutable

Esta seccion documenta los cuatro verificadores reales implementados en HU-43,
el store CRUD de verificaciones y la fachada orquestadora `verificarArtefacto`.
Todos los simbolos se re-exportan desde `src/index.ts`.

Dependencia declarada en `packages/teacher-kb/package.json`:

```
mathjs@15.2.0  (Apache-2.0)  — parchea CVE-2026-40897 y CVE-2026-41139
```

---

### `verificarFormula(expresion, contexto?)`

Verifica una expresion matematica aplicando el allowlist de ADR-030 sobre el
AST de `mathjs@15.2.0` ANTES de evaluar. El visitor recorre cada nodo y rechaza
cualquier tipo no declarado explicitamente: `AccessorNode`, `IndexNode`,
`FunctionAssignmentNode`, `ObjectNode` y funciones fuera de la lista blanca.

```typescript
function verificarFormula(
  expresion: string,
  contexto?: Readonly<Record<string, number>>,
): ResultadoFormula

interface ResultadoFormula {
  readonly valido: boolean;
  readonly valor?: unknown;     // numero, Matrix de mathjs, o boolean
  readonly error?: string;      // descripcion human-readable si valido=false
  readonly codigo?: CodigoError;
}
```

**Limites:**

- Longitud maxima: `MAX_EXPRESION_CHARS = 1024` caracteres. Excederla devuelve
  `{ valido: false, codigo: 'KB_SKIN_FORMULA_INVALIDA' }`.
- Expresion vacia: devuelve `{ valido: false, codigo: 'KB_SKIN_FORMULA_INVALIDA' }`.
- Expresion con string no-vacio pero con solo espacios: se trata igual que vacia.

**Funciones permitidas (allowlist ADR-030):**

`abs`, `add`, `subtract`, `multiply`, `divide`, `mod`, `pow`, `sqrt`, `cbrt`,
`square`, `cube`, `sign`, `unaryMinus`, `unaryPlus`, `round`, `floor`, `ceil`,
`fix`, `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2`, `exp`, `log`,
`log2`, `log10`, `ln`, `min`, `max`, `sum`, `mean`, `median`, `variance`, `std`,
`det`, `inv`, `transpose`, `matrix`, `cross`, `dot`, `norm`, `identity`,
`zeros`, `ones`, `size`, `range`.

**Constantes permitidas:** `pi`, `e`, `tau`, `true`, `false`, `Infinity`, `NaN`.
Cualquier otro identificador debe existir como clave del `contexto` recibido.

**Codigos de error:**

| Codigo | Cuando |
|---|---|
| `KB_SKIN_FORMULA_INVALIDA` | La expresion esta vacia, excede 1024 chars o el parse/evaluate lanza. |
| `KB_SKIN_FORMULA_FUERA_DE_ALLOWLIST` | El AST contiene un nodo o funcion no permitidos. |

**Ejemplo:**

```typescript
import { verificarFormula } from '@uni-686f6c61/teacher-kb';

// Formula correcta con contexto
const r = verificarFormula('2 * x + y', { x: 3, y: 1 });
// r.valido === true, r.valor === 7

// Formula fuera del allowlist
const r2 = verificarFormula('process.exit(1)');
// r2.valido === false, r2.codigo === 'KB_SKIN_FORMULA_FUERA_DE_ALLOWLIST'
```

**Tests de referencia:** `skin-in-the-game/math-verify.test.ts`,
`skin-in-the-game/sandbox.adversarial.test.ts`.

---

### `verificarCodigo(args)`

Ejecuta un fragmento de codigo en sandbox aislado (`child_process.spawn` con
`shell: false`) y devuelve un resultado tipado. El sandbox aplica:

- Env minimal (PATH, HOME=tmpdir, TMPDIR=tmpdir, LANG, LC_ALL, NODE_ENV, PYTHONDONTWRITEBYTECODE).
- `mkdtempSync` con modo 0o700 + cleanup en `finally` (V-13).
- `unshare -rn` en Linux (red bloqueada) o `firejail --net=none` como fallback (ADR-029).
- `prlimit --as --cpu --nofile --fsize` cuando disponible (V-05, V-07).
- Timeout SIGTERM + refuerzo SIGKILL a +5 s (V-06).
- Cota dura de 1 MiB por stdout/stderr; al exceder: SIGKILL (V-18).

```typescript
async function verificarCodigo(args: ArgsVerificarCodigo): Promise<ResultadoCodigo>

interface ArgsVerificarCodigo {
  readonly lenguaje: 'ts' | 'typescript' | 'js' | 'javascript' | 'python' | 'py' | 'bash' | 'sh';
  readonly codigo: string;
  readonly stdin?: string;
  readonly expectedOutput?: string;   // si se pasa, se compara con stdout (trailing newlines ignorados)
  readonly permitirBash?: boolean;    // defecto false; bash deshabilitado por defecto (ADR-031 §6)
  readonly timeoutMs?: number;        // defecto 8000; cota [500, 60000]
}

interface ResultadoCodigo {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;          // -1 si matado por timeout o cota
  readonly tiempoMs: number;
  readonly comparacion?: 'igual' | 'difiere';  // solo si se paso expectedOutput
  readonly codigo?: CodigoError;
  readonly mensaje?: string;
}
```

**Lenguajes soportados:**

| Lenguaje | Invocacion | Memoria virtual maxima |
|---|---|---|
| `ts` / `typescript` / `js` / `javascript` | `node --input-type=module -` (stdin) | 2 GiB |
| `python` / `py` | `python3 -I -B -E -S -` (stdin) | 512 MiB |
| `bash` / `sh` | `bash -s` (stdin), solo con `permitirBash: true` | 256 MiB |

**Codigos de error:**

| Codigo | Cuando |
|---|---|
| `KB_SKIN_TIMEOUT` | El subproceso fue matado por timeout (presente en `resultado.codigo`). |
| `KB_SKIN_OUTPUT_DEMASIADO_GRANDE` | stdout o stderr excedio 1 MiB; se lanza como `ErrorTipado`. |
| `KB_SKIN_AISLAMIENTO_INSUFICIENTE` | El nivel de sandbox detectado es `minimo` (ni prlimit ni unshare). |
| `KB_SKIN_PYTHON_NO_DISPONIBLE` | `python3` no esta en el PATH del sandbox. |
| `KB_SKIN_LENGUAJE_NO_SOPORTADO` | Lenguaje desconocido o `bash` sin `permitirBash: true`. |
| `KB_SKIN_NETWORK_ISOLATION_PARCIAL` | Se fuerza un mecanismo de red no disponible. |

**Ejemplo:**

```typescript
import { verificarCodigo } from '@uni-686f6c61/teacher-kb';

const r = await verificarCodigo({
  lenguaje: 'ts',
  codigo: 'console.log(2 + 3)',
  expectedOutput: '5',
  timeoutMs: 5_000,
});
// r.ok === true, r.stdout === '5\n', r.comparacion === 'igual'
```

**Tests de referencia:** `skin-in-the-game/code-verify.test.ts`,
`skin-in-the-game/sandbox.test.ts`, `skin-in-the-game/sandbox.adversarial.test.ts`.

---

### `verificarTabla(markdown, reglas?)`

Verifica una tabla Markdown contra reglas explicitas o heuristicas inferidas del
propio contenido. Usa `verificarFormula` internamente para evaluar cada regla.

```typescript
function verificarTabla(
  markdown: string,
  reglas?: ReadonlyArray<ReglaColumna>,
): ResultadoTabla

interface ReglaColumna {
  readonly columna: string;   // nombre de la columna resultado
  readonly formula: string;   // expresion mathjs (allowlist ADR-030) sobre otras columnas
}

interface ResultadoTabla {
  readonly ok: boolean;
  readonly errores: ReadonlyArray<ErrorFilaTabla>;
  readonly needsReview?: boolean;  // true cuando no se infiere ninguna relacion
  readonly codigo?: CodigoError;
  readonly mensaje?: string;
}

interface ErrorFilaTabla {
  readonly fila: number;      // indice 0-based de la fila de datos
  readonly columna: string;
  readonly esperado: number;
  readonly actual: number;
  readonly diff: number;      // Math.abs(esperado - actual)
}
```

**Logica de inferencia (orden de prioridad):**

1. Reglas explicitas pasadas en el parametro `reglas`.
2. Sufijo `[expr]` en el nombre de la cabecera (p. ej. `Total [A+B]` infiere
   la formula `A+B` para la columna `Total`).
3. Nombre semantico de la ultima columna: `total`/`suma`/`sum` infiere suma
   de las otras; `promedio`/`media`/`mean`/`avg` infiere media;
   `diferencia`/`resta`/`diff` infiere primera menos el resto.
4. Si ninguna regla se infiere: `{ ok: true, errores: [], needsReview: true }`.

**Tolerancia numerica:** `1e-9` (diferencias menores no se reportan como error).

**Codigos de error:**

| Codigo | Cuando |
|---|---|
| `KB_SKIN_TABLA_INVALIDA` | La tabla Markdown esta malformada (cabecera/separador/columnas inconsistentes). |

**Ejemplo:**

```typescript
import { verificarTabla } from '@uni-686f6c61/teacher-kb';

const md = `
| A | B | Total [A+B] |
|---|---|-------------|
| 3 | 4 | 7           |
| 1 | 9 | 10          |
`.trim();

const r = verificarTabla(md);
// r.ok === true, r.errores === []
```

**Test de referencia:** `skin-in-the-game/table-verify.test.ts`.

---

### `verificarCitas(texto, store)`

Detecta citas internas en el texto (referencias a temas, secciones y figuras)
y las verifica contra el `store`. Usa expresiones regulares con proteccion
defensiva de `lastIndex` para evitar comportamiento erroneo con flag `/g`.

```typescript
function verificarCitas(texto: string, store: StoreCitas): ResultadoCitas

interface StoreCitas {
  readonly topics: {
    existe(id: string): boolean;
  };
  readonly chunks: {
    buscarPorSeccion(path: string): ReadonlyArray<{ readonly id: string }>;
  };
}

interface ResultadoCitas {
  readonly ok: boolean;
  readonly citasNoResueltas: ReadonlyArray<CitaDetectada>;
  readonly citasAmbiguas: ReadonlyArray<CitaAmbigua>;
}

interface CitaDetectada {
  readonly tipo: 'tema' | 'seccion' | 'figura';
  readonly ref: string;
  readonly posicion: number;   // 0-based en el texto original
}

interface CitaAmbigua extends CitaDetectada {
  readonly candidatos: ReadonlyArray<string>;  // hasta 4 chunk ids
}
```

**Patrones reconocidos:**

| Formato | Tipo | Ejemplo |
|---|---|---|
| `[tema-XX]` | `tema` | `[tema-03]` |
| `(ver tema-XX)` / `(vease tema-XX)` / `(cf. tema-XX)` | `tema` | `(ver tema-01)` |
| `tema-XX` a secas | `tema` | `tema-02` |
| `seccion X.Y.Z` / `sección X.Y.Z` | `seccion` | `seccion 3.2` |
| `figura N` / `fig. N` | `figura` | `figura 4` |

**Logica de resolucion:**

- `tema`: se verifica con `store.topics.existe(id)`.
- `seccion`: se busca con `store.chunks.buscarPorSeccion(path)`. Si
  `chunks.length > 4`, se considera ambigua.
- `figura`: siempre se marca como no resuelta (no hay store de figuras en v0.8.0).

**Texto vacio:** devuelve `{ ok: true, citasNoResueltas: [], citasAmbiguas: [] }`.

**Ejemplo:**

```typescript
import { verificarCitas } from '@uni-686f6c61/teacher-kb';

const store = {
  topics: { existe: (id) => id === 'tema-01' },
  chunks: { buscarPorSeccion: (_) => [] },
};

const r = verificarCitas('Ver [tema-01] y tema-99.', store);
// r.ok === false
// r.citasNoResueltas contiene { tipo: 'tema', ref: 'tema-99', ... }
```

**Test de referencia:** `skin-in-the-game/citation-verify.test.ts`.

---

### `verificarArtefacto(opciones)`

Orquestador de verificacion. Extrae bloques verificables del Markdown del
artefacto, invoca los verificadores segun el `kind` y persiste cada resultado
en `store/verifications`. Devuelve contadores agregados.

```typescript
async function verificarArtefacto(
  opciones: OpcionesVerificarArtefacto,
): Promise<ResultadoVerificarArtefacto>

interface OpcionesVerificarArtefacto {
  readonly artefactoMd: string;
  readonly kind: 'test' | 'exercise' | 'rubric' | 'explanation';
  readonly artifactId: string;
  readonly opciones?: {
    readonly timeoutCodigoMs?: number;
    readonly permitirBash?: boolean;
    readonly contextoMath?: Readonly<Record<string, number>>;
  };
  readonly deps: {
    readonly store: Store;
  };
}

interface ResultadoVerificarArtefacto {
  readonly totalVerificaciones: number;
  readonly fallos: number;
  readonly needsReview: number;
  readonly registroIds: ReadonlyArray<string>;  // UUIDs de los RegistroVerificacion
}
```

**Dispatch por kind:**

| Kind | Verificadores invocados |
|---|---|
| `test` | math + code + citation |
| `exercise` | math + code + citation |
| `rubric` | citation |
| `explanation` | math + table + citation |

Las citas (`citation`) se verifican siempre con independencia del `kind`.

**Extraccion de bloques:**

- Formulas: patron `$$...$$` (inline o multilinea).
- Codigo: fences triple backtick con lenguaje `ts`, `js`, `python` o `py`.
- Tablas: bloques contiguos de lineas `| ... |` con separador `|---|`.

**Persistencia:** cada bloque verificado produce un `RegistroVerificacion` con
`targetKind='artifact'`, `targetId=artifactId`. Las citas producen exactamente
un registro de `kind='cita_interna'` por llamada.

**Ejemplo:**

```typescript
import { verificarArtefacto } from '@uni-686f6c61/teacher-kb';

const r = await verificarArtefacto({
  artefactoMd: '# Ejercicio\n\nCalcula $$2 + 2$$.\n\n```ts\nconsole.log(4)\n```',
  kind: 'exercise',
  artifactId: 'e1a2b3c4-0000-4000-8000-000000000001',
  opciones: { timeoutCodigoMs: 5_000 },
  deps: { store },
});
// r.totalVerificaciones >= 3 (math + code + citas)
// r.fallos === 0
```

**Test de referencia:** `api.verificar-artefacto.test.ts`.

---

### store/verifications — CRUD de verificaciones

```typescript
import {
  insertarVerificacion,
  leerVerificacion,
  listarPorArtefacto,
  listarFallidas,
  marcarObsoleta,
} from '@uni-686f6c61/teacher-kb';
```

La tabla `verifications` es inmutable por diseno: `insertarVerificacion` usa
`INSERT OR REPLACE`; `marcarObsoleta` no borra la fila, sino que enriquece
`evidence_json` con `{ obsoleta: true, obsoletaEn }` para preservar la auditoria.

**`insertarVerificacion(store, reg)`**

Inserta un registro de verificacion. Idempotente sobre `id` (ON CONFLICT REPLACE).

```typescript
function insertarVerificacion(store: Store, reg: RegistroVerificacion): void

interface RegistroVerificacion {
  readonly id: string;                             // UUID v4 generado por el caller
  readonly targetKind: 'chunk' | 'artifact' | 'source';
  readonly targetId: string;
  readonly kind: 'math' | 'code' | 'tabla' | 'cita_interna' | 'ocr_quality' | 'prompt_inject';
  readonly status: 'ok' | 'fallo' | 'needs_review';
  readonly evidence: Readonly<Record<string, unknown>>;
  readonly createdAt: string;                      // ISO 8601 UTC
}
```

Lanza `TypeError` si `id` esta vacio, `targetKind`/`kind`/`status` estan fuera
del catalogo, o `evidence` es nulo.

**`leerVerificacion(store, id)`**

Lee una verificacion por id. Devuelve `undefined` si no existe.

```typescript
function leerVerificacion(store: Store, id: string): RegistroVerificacion | undefined
```

**`listarPorArtefacto(store, targetId)`**

Lista todas las verificaciones de un artefacto, mas reciente primero.

```typescript
function listarPorArtefacto(store: Store, targetId: string): ReadonlyArray<RegistroVerificacion>
```

**`listarFallidas(store, kind?)`**

Lista verificaciones con `status` en `{fallo, needs_review}`. Si se pasa `kind`,
filtra adicionalmente. Usa el indice parcial `ix_verifications_status`.

```typescript
function listarFallidas(store: Store, kind?: VerifKind): ReadonlyArray<RegistroVerificacion>
```

**`marcarObsoleta(store, id, fechaIso)`**

Anota `evidence_json.obsoleta=true` y `evidence_json.obsoletaEn=fechaIso`.
Si el id no existe, no hace nada.

```typescript
function marcarObsoleta(store: Store, id: string, fechaIso: string): void
```

**Test de referencia:** `store/verifications.test.ts`.

---

## Codigos de error de HU-43

| Codigo | Descripcion | Metadatos |
|---|---|---|
| `KB_SKIN_FORMULA_INVALIDA` | Expresion vacia, excede 1024 chars, falla el parse o el evaluate. | `{}` |
| `KB_SKIN_FORMULA_FUERA_DE_ALLOWLIST` | El AST contiene un nodo o funcion no en la lista blanca de ADR-030. | `{}` |
| `KB_SKIN_TABLA_INVALIDA` | La tabla Markdown esta malformada (cabecera/separador/columnas inconsistentes). | `{}` |
| `KB_SKIN_TIMEOUT` | El subproceso fue matado por exceder el timeout. Presente en `ResultadoCodigo.codigo`. | `{}` |
| `KB_SKIN_OUTPUT_DEMASIADO_GRANDE` | stdout o stderr excedio la cota de 1 MiB; se lanza como `ErrorTipado`. | `{ stdoutBytes, stderrBytes, limite }` |
| `KB_SKIN_AISLAMIENTO_INSUFICIENTE` | El nivel de sandbox es `minimo` (ni prlimit ni unshare disponibles). | `{ nivel, lenguaje }` |
| `KB_SKIN_PYTHON_NO_DISPONIBLE` | `python3` no esta en el PATH del sandbox. | `{}` |
| `KB_SKIN_LENGUAJE_NO_SOPORTADO` | Lenguaje desconocido o bash sin `permitirBash: true`. | `{ lenguaje }` |
| `KB_SKIN_NETWORK_ISOLATION_PARCIAL` | Se fuerza un mecanismo de red no disponible. | `{ modoSolicitado }` |
| `KB_VERIFICACION_CHUNK_INEXISTENTE` | Un `targetId` referenciado no existe en la tabla `chunks`. | `{ targetId }` |

---

## HU-48 — Cifrado en reposo AES-256-GCM por chunk

### store/encryption — primitivas AES-256-GCM

Modulo sin estado: funciones puras que reciben la subclave de 32 bytes
derivada por el keystore y operan sobre Buffers explicitos.

#### `encriptar(plaintext, contexto, subClave)`

Cifra `plaintext` con AES-256-GCM usando IV aleatorio de 12 bytes y AAD
canonico length-prefix. Devuelve la tripleta `{ ciphertext, iv, authTag }`.

```typescript
function encriptar(
  plaintext: Buffer | string,
  contexto: ContextoAAD,
  subClave: Buffer,
): RegistroCifrado
```

| Parametro | Tipo | Descripcion |
|---|---|---|
| `plaintext` | `Buffer` o `string` | Contenido a cifrar. Si es string, se convierte a UTF-8. |
| `contexto` | `ContextoAAD` | `{ asignaturaId, chunkId }`. Ambos validados contra regex antes del AAD. |
| `subClave` | `Buffer` | Exactamente 32 bytes. Derivada por `derivarSubClaveHkdf`. |

**Devuelve:** `RegistroCifrado = { ciphertext: Buffer; iv: Buffer; authTag: Buffer }`

**Lanza:** `ErrorTipado(KB_ENCRYPTION_DECRYPT_FAILED)` si clave invalida o contexto fuera de regex.

#### `desencriptar(ciphertext, iv, authTag, contexto, subClave, opciones?)`

Descifra y verifica el authTag. Si la verificacion falla, lanza error tipado.

```typescript
function desencriptar(
  ciphertext: Buffer,
  iv: Buffer,
  authTag: Buffer,
  contexto: ContextoAAD,
  subClave: Buffer,
  opciones?: OpcionesDesencriptar,
): Buffer
```

**Lanza:**
- `ErrorTipado(KB_ENCRYPTION_DECRYPT_FAILED)` si longitudes invalidas.
- `ErrorTipado(KB_ENCRYPTION_TAMPER_DETECTED)` si authTag no autentica (modo normal).
- `ErrorTipado(KB_ENCRYPTION_AAD_MISMATCH)` si `opciones.etiquetaErrorAAD=true` y fallo de autenticacion.

#### `serializarAAD(contexto)`

Serializa el AAD como `[0x01][len_a:u8][asignaturaId_utf8][len_c:u8][chunkId_utf8]`.
Exportado solo para tests; no usar en produccion.

```typescript
function serializarAAD(contexto: ContextoAAD): Buffer
```

---

### store/keystore — gestion jerarquica de claves

#### `obtenerClaveMaestra(asignaturaId)`

Obtiene la subclave HKDF de la asignatura. Aplica la cascada de backends segun
`UNI_KB_KEYSTORE_BACKEND`: `auto` (keychain SO → fichero), `os`, `file`, `env`.
En modo `auto`, la env var NO entra en la cascada sin opt-in explicito.

```typescript
function obtenerClaveMaestra(asignaturaId: string): Promise<ResultadoKeystore>
```

**Devuelve:** `{ subClaveAsignatura: Buffer; backendUsado: BackendId }`

**Variables de entorno:**

| Variable | Descripcion |
|---|---|
| `UNI_KB_KEYSTORE_BACKEND` | `'auto' | 'os' | 'file' | 'env'`. Defecto: `'auto'`. |
| `UNI_KB_KEYSTORE_PATH` | Ruta al fichero `keystore.enc` (backend `file`). |
| `UNI_KB_KEYSTORE_PASSPHRASE` | Passphrase del fichero keystore (backend `file`). |
| `UNI_KB_ALLOW_ENV_KEY` | Debe ser `'1'` para activar backend `env`. |
| `UNI_KB_MASTER_KEY_<ASIGNATURA_ID_UPPER>` | Clave maestra hex 64 chars (backend `env`). |

#### `derivarSubClaveHkdf(claveMaestra, salt, asignaturaId)`

Deriva subclave de 32 bytes via HKDF-SHA256 con salt obligatorio (>= 16 bytes)
e info canonico `"uni-kb-v1|aes256gcm-content|" + asignaturaId`.

```typescript
function derivarSubClaveHkdf(
  claveMaestra: Buffer,
  salt: Buffer,
  asignaturaId: string,
): Buffer
```

#### `inicializarKeystoreFichero(opciones)`

Inicializa (o sobreescribe) el fichero `keystore.enc` con las asignaturas indicadas.
Fuerza permisos `0o600` tras escribir.

```typescript
async function inicializarKeystoreFichero(
  opciones: OpcionesInicializarKeystore,
): Promise<void>
```

| Campo | Tipo | Descripcion |
|---|---|---|
| `ruta` | `string` | Ruta al fichero de salida. |
| `passphrase` | `string` | Passphrase para scrypt. |
| `asignaturas` | `Record<string, Buffer>` | Mapa asignaturaId → clave maestra de 32 bytes. |
| `parametros` | `{ N, r, p }?` | Parametros scrypt. N >= 2^15 obligatorio. Defecto: N=2^17, r=8, p=1. |

#### `limpiarCacheKeystore(asignaturaId?)`

Invalida la cache LRU de subclaves. Si se pasa `asignaturaId`, solo esa entrada.

---

### store/chunks — funciones HU-48

#### `insertarChunkCifrado(store, chunk)`

Inserta un chunk. Si `asignaturaId` esta presente y la asignatura tiene
`cifrado_en_reposo=1`, cifra `content` antes del INSERT. Si no, modo legacy.

```typescript
async function insertarChunkCifrado(
  store: Store,
  chunk: RegistroChunkCifrado,
): Promise<void>
```

#### `buscarChunkPorIdCifrado(store, id, ctx?)`

Lee un chunk, descifrando on-the-fly si esta cifrado y el contexto incluye `asignaturaId`.

```typescript
async function buscarChunkPorIdCifrado(
  store: Store,
  id: string,
  ctx?: { readonly asignaturaId?: string },
): Promise<RegistroChunkCifrado | undefined>
```

#### `reindexarConCifrado(store, asignaturaId)`

Migra todos los chunks plaintext de una asignatura a cifrado en una transaccion
atomica (ROLLBACK si fallo). Tras exito, ejecuta VACUUM para eliminar plaintext
de paginas libres. Idempotente: si la asignatura ya tiene `cifrado_en_reposo=1`,
devuelve `{ migrados: 0, errores: [], omitidos: 0 }`.

```typescript
async function reindexarConCifrado(
  store: Store,
  asignaturaId: string,
): Promise<ResultadoReindexarConCifrado>
```

#### `invalidarCacheFlagCifrado(asignaturaId?)`

Invalida la cache del flag `cifrado_en_reposo`. Si no se pasa `asignaturaId`,
limpia toda la cache.

---

## Codigos de error de HU-48

| Codigo | Descripcion | Lanzado por |
|---|---|---|
| `KB_ENCRYPTION_DECRYPT_FAILED` | Parametros invalidos (longitud clave/IV/authTag, regex contexto) antes de invocar crypto. | `encriptar`, `desencriptar`, `keystore` |
| `KB_ENCRYPTION_TAMPER_DETECTED` | El authTag no autentica. Ciphertext, IV o authTag manipulados. Clave incorrecta. | `desencriptar` (modo normal) |
| `KB_ENCRYPTION_AAD_MISMATCH` | El AAD no coincide. Solo se lanza con `etiquetaErrorAAD=true`. | `desencriptar` (modo adversarial) |
| `KB_ENCRYPTION_KEY_NOT_FOUND` | Ningún backend devolvio la clave maestra para el asignaturaId solicitado. | `obtenerClaveMaestra` |
| `KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED` | Un backend especifico fallo de forma reportable (permisos, passphrase, spawn, paquete corrupto). | `backendFichero`, `backendOsKeychain`, parsearPaquete |

---

## Modulos HU-34 — ingesta de URLs y video

HU-34 implementa el ultimo parser de fase 2: ingesta de URLs (HTML/Markdown) y
video (subtitulos .vtt/.srt y captions REST publicos de YouTube/Vimeo).
`safeFetch` es el unico componente que toca la red. Todo el pipeline consume
`safeFetch` y nunca `fetch` global directamente (ADR-013, ADR-019, ADR-020).

### `safeFetch(url, opciones?)`

Wrapper sobre `fetch` global con defensa SSRF completa (ADR-020 + ADR-034 + ADR-035).
Unico punto de contacto con la red para ingesta de URLs externas.

```typescript
import { safeFetch } from '@uni-686f6c61/teacher-kb';

async function safeFetch(
  url: string,
  opciones?: OpcionesSafeFetch,
): Promise<RespuestaSegura>
```

**Parametros de `OpcionesSafeFetch`:**

| Campo | Tipo | Defecto | Descripcion |
|---|---|---|---|
| `method` | `'GET' \| 'HEAD'` | `'GET'` | Solo GET y HEAD permitidos. |
| `timeoutMs` | `number` | `30_000` | Timeout duro en ms. Rango [1000, 120000]. |
| `maxBytes` | `number` | `16_777_216` | Cota de cuerpo en bytes (16 MiB). |
| `maxRedirects` | `number` | `3` | Maximo de redirects seguidos (ADR-035). |
| `allowHttp` | `boolean` | `false` | Si true, permite esquema http://. |
| `hostAllowlist` | `string[]` | `[]` | Hosts internos confiables (opt-in). |
| `headers` | `[string, string][]` | `[]` | Cabeceras opt-in. Authorization y Cookie ignoradas. |
| `fetch` | `typeof globalThis.fetch` | fetch global | Inyeccion para tests. |
| `lookup` | `LookupSeguro` | `dns.promises.lookup` | Inyeccion de DNS para tests. |
| `bus` | `BusSafeFetch` | no-op | Bus opcional para `URL_FETCH_BLOCKED`. |
| `asignaturaId` | `string` | — | Identificador de asignatura para el evento del bus. |

**`RespuestaSegura`:**

| Campo | Tipo | Descripcion |
|---|---|---|
| `url` | `string` | URL inicial solicitada. |
| `urlFinal` | `string` | URL final tras redirects validados. |
| `status` | `number` | Codigo HTTP de la respuesta. |
| `contentType` | `string` | Cabecera Content-Type tal como llega. |
| `headers` | `Record<string, string>` | Resto de cabeceras (lowercase keys). |
| `cuerpo` | `Uint8Array` | Cuerpo descargado (<= maxBytes). |
| `redirectsSeguidos` | `number` | Numero de redirects seguidos. |

**Errores:**

| Codigo | Causa |
|---|---|
| `KB_URL_ESQUEMA_PROHIBIDO` | Esquema distinto de http/https, o URL malformada. |
| `KB_URL_HTTP_NO_PERMITIDO` | Esquema http:// sin allowHttp=true. |
| `KB_URL_CREDENCIALES_EN_URL` | URL con user:pass@ en la authority. |
| `KB_URL_SSRF_BLOQUEADA` | IP privada, loopback, link-local, ULA, metadata cloud, o hostname especial. |
| `KB_URL_DNS_FALLIDO` | ENOTFOUND u otro error de resolucion DNS. |
| `KB_URL_TIMEOUT` | AbortSignal disparado antes de completar la respuesta. |
| `KB_URL_RESPUESTA_DEMASIADO_GRANDE` | Cuerpo supera maxBytes (medido en stream, no en Content-Length). |
| `KB_URL_DEMASIADOS_REDIRECTS` | Cadena de redirects supera maxRedirects. |
| `KB_URL_CONTENT_ENCODING_NO_SOPORTADO` | Content-Encoding: gzip/deflate/br/compress/zstd rechazado. |

**Ejemplo:**

```typescript
import { safeFetch } from '@uni-686f6c61/teacher-kb';

const respuesta = await safeFetch('https://blog.ejemplo.com/articulo', {
  timeoutMs: 10_000,
  maxBytes: 5 * 1024 * 1024, // 5 MiB
});
console.log(respuesta.status);        // 200
console.log(respuesta.contentType);   // 'text/html; charset=utf-8'
console.log(respuesta.cuerpo.byteLength); // bytes del cuerpo
```

---

### `esIpPrivada(direccion)`

Predicado puro exportable. Devuelve `true` si la direccion cae en algun bloque
privado, loopback, link-local, ULA, CGNAT, broadcast o metadata cloud.
Politica fail-closed: una entrada que no es IP valida se trata como "privada".

```typescript
import { esIpPrivada } from '@uni-686f6c61/teacher-kb';

function esIpPrivada(direccion: string): boolean
```

Bloques cubiertos: RFC1918 (10/8, 172.16/12, 192.168/16), loopback (127/8, ::1),
link-local (169.254/16, fe80::/10), ULA (fc00::/7), CGNAT (100.64/10),
broadcast, multicast, Oracle metadata (192.0.0.x), Alibaba metadata (100.100.100.200),
IPv4-mapped (::ffff:), NAT64 (64:ff9b::), 6to4 (2002::), Teredo (2001::0).

---

### `htmlToTextSeguro(html, opciones?)`

Wrapper sobre `html-to-text@10.0.0` con selectores seguros. Convierte HTML a
texto plano estructurado sin ejecutar JavaScript ni procesar `<script>`, `<style>`,
`<iframe>`, `<object>`, `<embed>` ni `on*` handlers.

```typescript
import { htmlToTextSeguro } from '@uni-686f6c61/teacher-kb';

function htmlToTextSeguro(html: string, opciones?: { limiteCaracteres?: number }): string
```

---

### `parsearUrl(url, opciones?)`

Parser HTML → texto/Markdown estructurado. Cadena: safeFetch → whitelist Content-Type
→ deteccion charset → TextDecoder → htmlToTextSeguro → saneamiento → extraerTitulo →
detectarInyeccion → ResultadoUrl.

```typescript
import { parsearUrl } from '@uni-686f6c61/teacher-kb';

async function parsearUrl(
  url: string,
  opciones?: OpcionesUrl,
): Promise<ResultadoUrl>
```

**`ResultadoUrl`:**

| Campo | Tipo | Descripcion |
|---|---|---|
| `url` | `string` | URL original solicitada. |
| `urlFinal` | `string` | URL final tras redirects. |
| `markdown` | `string` | Texto plano estructurado tras htmlToTextSeguro + saneamiento. |
| `titulo` | `string \| undefined` | Primer h1 o `<title>`. |
| `inyeccionPromptSospechada` | `boolean` | True si se detectaron patrones heuristicos de prompt injection. |
| `metadata.charsetOrigen` | `string` | Charset detectado (header > meta > BOM > utf-8). |
| `metadata.fetchedAt` | `string` | ISO 8601 del momento de la descarga. |
| `metadata.redirectsSeguidos` | `number` | Numero de redirects seguidos. |
| `metadata.status` | `number` | Codigo HTTP. |
| `metadata.contentType` | `string` | MIME type (sin parametros). |

**Errores adicionales de `parsearUrl`:**

| Codigo | Causa |
|---|---|
| `KB_URL_CONTENT_TYPE_NO_SOPORTADO` | Content-Type distinto de text/html, application/xhtml+xml, text/plain, text/vtt, application/x-subrip. |
| `KB_URL_CHARSET_NO_SOPORTADO` | Charset declarado no soportado por TextDecoder del runtime Node activo. |

---

### `parsearVideoTranscript(url, opciones?)` — `transcribirVideo`

Transcripcion de video. Despacha por extension (.vtt/.srt directos), hostname
(YouTube/Vimeo via API REST publica) o error KB_VIDEO_TRANSCRIPT_UNAVAILABLE.

```typescript
import { transcribirVideo } from '@uni-686f6c61/teacher-kb';

async function transcribirVideo(
  url: string,
  opciones?: OpcionesVideoTranscript,
): Promise<ResultadoTranscript>
```

**`ResultadoTranscript`:**

| Campo | Tipo | Descripcion |
|---|---|---|
| `texto` | `string` | Texto plano completo (segmentos unidos por \n). |
| `idioma` | `string` | Idioma detectado o 'desconocido'. |
| `segmentos` | `SegmentoTranscript[]` | Array con `inicioSeg`, `finSeg`, `texto` por segmento. |
| `metadata.fuente` | string | `'vtt-directo' \| 'srt-directo' \| 'youtube-timedtext' \| 'vimeo-captions'` |
| `metadata.urlOrigen` | `string` | URL final de la que se obtuvo el contenido. |
| `metadata.fetchedAt` | `string` | ISO 8601 del momento de la descarga. |

**Errores:**

| Codigo | Causa |
|---|---|
| `KB_VIDEO_TRANSCRIPT_UNAVAILABLE` | Sin captions publicos accesibles. Sugerir subir .vtt o .srt manualmente. |
| `KB_VIDEO_SUBTITLE_FORMATO_INVALIDO` | El fichero no es VTT/SRT valido (XML, binario, etc.). |

---

## Codigos de error de HU-34

| Codigo | Descripcion | Lanzado por |
|---|---|---|
| `KB_URL_ESQUEMA_PROHIBIDO` | Esquema distinto de http/https, o URL malformada. | `safeFetch` |
| `KB_URL_HTTP_NO_PERMITIDO` | http:// sin allowHttp=true. | `safeFetch` |
| `KB_URL_CREDENCIALES_EN_URL` | user:pass@ en la authority. | `safeFetch` |
| `KB_URL_SSRF_BLOQUEADA` | IP privada, hostname especial, o metadata cloud. | `safeFetch` |
| `KB_URL_DNS_FALLIDO` | Error de resolucion DNS. | `safeFetch` |
| `KB_URL_TIMEOUT` | Timeout de AbortSignal. | `safeFetch` |
| `KB_URL_RESPUESTA_DEMASIADO_GRANDE` | Cuerpo supera maxBytes. | `safeFetch` |
| `KB_URL_DEMASIADOS_REDIRECTS` | Cadena de redirects supera maxRedirects. | `safeFetch` |
| `KB_URL_CONTENT_ENCODING_NO_SOPORTADO` | Content-Encoding comprimido rechazado. | `safeFetch` |
| `KB_URL_CONTENT_TYPE_NO_SOPORTADO` | MIME no soportado por el parser. | `parsearUrl` |
| `KB_URL_CHARSET_NO_SOPORTADO` | Charset no soportado por TextDecoder. | `parsearUrl` |
| `KB_VIDEO_TRANSCRIPT_UNAVAILABLE` | Sin captions accesibles. | `transcribirVideo` |
| `KB_VIDEO_SUBTITLE_FORMATO_INVALIDO` | Formato de subtitulos no reconocido. | `vttSrtParser` |
