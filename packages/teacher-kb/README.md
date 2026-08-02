# @uni-686f6c61/teacher-kb

> **Madurez 0.x experimental.** La API pública de este package puede cambiar sin periodo de deprecación hasta 1.0. Úsalo con fijación de versión en el consumidor.

Base de conocimiento del profesor. Recibe PDFs, los trocea, los indexa con embeddings vectoriales y los deja listos para búsqueda semántica.

## Estado

Fase 2 + HU-39/HU-40 + HU-30/HU-31/HU-32/HU-33 cerrados (v0.5.1).

**Implementado:** ingesta PDF digital, chunking semántico con listas protegidas, almacenamiento SQLite + sqlite-vec, embeddings vía router, búsqueda vectorial, fingerprint de fuentes y chunks, idempotencia del pipeline, dispatcher de ingesta por MIME, eventos del bus de fase 2; categorización automática HDBSCAN-lite + reordenado estructural + nombrado LLM + prerequisitos heurísticos + propuesta de taxonomía (HU-39); validación humana con 9 acciones tipadas, motor transaccional, UI inyectable y reanudación de sesión (HU-40); parsers locales: OCR tesseract.js (HU-30), Jupyter .ipynb (HU-31), PPTX vía LibreOffice (HU-32), código AST con tree-sitter (HU-33); cierre de deuda BAJA SF1-04/SF1-05/SF1-06/H-011.

**Pendiente en iteraciones siguientes:** URL/vídeo (HU-34), calendario YAML/iCal (HU-41/42), skin-in-the-game (HU-43), manifiestos bidireccionales (HU-44), cifrado en reposo (HU-48).

## Uso básico

```typescript
import { abrirStore } from '@uni-686f6c61/teacher-kb';
import { fingerprintBinario, yaIngerida, dispatchIngesta } from '@uni-686f6c61/teacher-kb';
import { insertarSource, insertarChunk } from '@uni-686f6c61/teacher-kb';
import { chunkearTexto } from '@uni-686f6c61/teacher-kb';
import { indexarLote } from '@uni-686f6c61/teacher-kb';
import { buscarChunksPorSimilitud } from '@uni-686f6c61/teacher-kb';
import { createEmbeddingsRouter } from '@uni-686f6c61/teacher-embeddings-router';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

// 1. Abrir (o crear) el store para la asignatura.
//    ':memory:' sirve en tests; en producción usa una ruta real.
const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });

// 2. Leer el PDF y calcular su fingerprint.
const bytes = new Uint8Array(readFileSync('capitulo3.pdf'));
const fp = fingerprintBinario(bytes);

// 3. Comprobar idempotencia antes de reprocesar.
if (!yaIngerida(store, fp)) {
  // 4. Parsear el PDF.
  const { texto } = await dispatchIngesta({
    mime: 'application/pdf',
    ruta: 'capitulo3.pdf',
    datos: bytes,
  });

  // 5. Registrar la fuente.
  const sourceId = randomUUID();
  insertarSource(store, {
    id: sourceId,
    ruta: 'capitulo3.pdf',
    tipo: 'pdf-digital',
    fingerprint: fp,
    fechaIngesta: new Date().toISOString(),
    status: 'processing',
    metadata: {},
  });

  // 6. Chunkear.
  const chunks = chunkearTexto(texto, { tamanoObjetivo: 800, overlap: 80 });

  // 7. Persistir los chunks.
  for (const c of chunks) {
    insertarChunk(store, {
      id: randomUUID(),
      sourceId,
      chunkIdx: c.chunkIdx,
      fingerprint: c.fingerprint,
      content: c.content,
      contentType: c.contentType,
      lang: 'es',
      sectionPath: c.sectionPath,
      needsReview: false,
      metadata: {},
    });
  }

  // 8. Indexar con embeddings (Transformers.js local en este ejemplo).
  const router = createEmbeddingsRouter({ backend: 'transformers-local' });
  const registros = /* obtener RegistroChunk[] del store */[];
  await indexarLote(store, router, registros);
}

// 9. Buscar por similitud.
const vectorConsulta = /* embedding de la consulta */ new Array(384).fill(0);
const resultados = buscarChunksPorSimilitud(store, vectorConsulta, 10);
console.log(resultados); // [{ chunkId, distancia }, ...]

// 10. Cerrar el store al acabar.
store.cerrar();
```

## Módulos

### Implementados

| Módulo | Fichero | HU | Descripción |
|---|---|---|---|
| `abrirStore` / `cerrarStore` | `store/db.ts` | HU-37 | Abre el almacén SQLite, carga sqlite-vec y aplica la migración 001. |
| `sqlMigracion001` / `sqlCrearChunksVec` | `store/migrations.ts` | HU-37 | DDL idempotente: 12 tablas + índices + triggers FTS5 + tabla virtual `chunks_vec`. |
| `sqlMigracion002` / `sqlRollback002` | `store/migrations.ts` | ADR-021 | Migración 002: `taxonomy_id` en topics, `status/score/detected_at/confirmed_at` en prerequisites. Idempotente. |
| `insertarSource` / `buscarSourcePorId` / `buscarSourcePorFingerprint` / `actualizarStatusSource` | `store/sources.ts` | HU-37 | CRUD de la tabla `sources`. |
| `insertarChunk` / `buscarChunkPorId` / `buscarChunksPorFingerprint` / `contarChunks` | `store/chunks.ts` | HU-37, HU-38 | CRUD de la tabla `chunks`. |
| `insertarEmbedding` / `actualizarEmbeddingMetadatos` / `buscarChunksPorSimilitud` | `store/chunks.ts` | HU-38 | Persiste vectores en `chunks_vec` y ejecuta búsqueda KNN con sqlite-vec. |
| `fingerprintBinario` / `fingerprintTextoNormalizado` | `ingest/fingerprint.ts` | HU-29, HU-35 | SHA-256 hex de binarios y texto normalizado (LF, sin BOM). |
| `yaIngerida` | `ingest/idempotencia.ts` | ADR-014 | Comprueba si un fingerprint ya tiene status `indexed` en el store. |
| `dispatchIngesta` | `ingest/orchestrator.ts` | HU-29, HU-34 | Enruta la ingesta por MIME. Soporta PDF digital, PDF escaneado, ipynb, PPTX y código. |
| `parsearPdfDigital` | `ingest/parsers/pdf-digital.ts` | HU-29 | Extrae texto página a página. Prefiere `@llamaindex/liteparse` si está disponible para conservar coordenadas; cae a `pdfjs-dist`. Sin red. |
| `parsearPdfOcr` | `ingest/parsers/pdf-ocr.ts` | HU-30, ADR-022 | OCR con `tesseract.js@7.0.0` (WASM). Idiomas: spa, cat, eng. Caché SHA-256 verificada. |
| `parsearIpynb` | `ingest/parsers/ipynb.ts` | HU-31, TM2-17 | Parser nbformat 4.x con schema Zod estricto. Kernels: python/r/julia/ts/js/rust/go. HTML no indexado. |
| `parsearPptx` | `ingest/parsers/pptx/` | HU-32, ADR-023 | PPTX → PDF con LibreOffice ≥ 24.8.4 headless. Sandbox de proceso hijo. Sin dependencias npm de conversión. |
| `parsearCodigo` | `ingest/parsers/code/` | HU-33, ADR-024 | AST con tree-sitter@0.21.1. 5 lenguajes. Carga perezosa. Fallback sliding window. Whitelist estricta. |
| `chunkearTexto` | `chunk/semantic.ts` | HU-35, ADR-015 | Chunking semántico: bloques duros (código, fórmula, tabla, lista) + split por cabeceras + ventana deslizante. |
| `indexarLote` | `embed/batch.ts` | HU-36 | Agrupa chunks por familia (text/code) y los envía al `EmbeddingsRouter`. |
| `EventMapFase2` / `EVENTS_FASE2` / `comoFase2` | `events/topics.ts` | ADR-006 | Mapa de eventos extendido (6 nuevos) y cast tipado del bus de fase 1. |
| `hdbscanLite` | `categorize/hdbscan-lite/algorithm.ts` | HU-39, ADR-016 v2 | HDBSCAN-lite propio (MIT). Determinista bit a bit, seed=42, O(N²) < 500 ms para N=500. |
| `reordenadoEstructural` | `categorize/reordenado-estructural.ts` | HU-39 | Regla del 60% sobre `section_path`. Una sola pasada. |
| `nombrarCluster` / `nombrarClusters` | `categorize/cluster-names.ts` | HU-39, TM2-03 | Naming LLM con isolation XML, zod estricto, reintento, paralelización. |
| `detectarPrerequisitos` | `categorize/prerequisites.ts` | HU-39 | TF-IDF + retrieval cruzado. Determinista. Umbral configurable. |
| `generarPropuesta` / `serializarPropuestaYaml` | `categorize/proposal.ts` | HU-39 | Persiste `taxonomy.proposal.yml` en SQLite, emite `TOPIC_PROPOSED`. |
| `dbscan` (adaptador) | `categorize/dbscan/` | HU-39 | Fallback `density-clustering@1.3.0` (opcional). |
| `sanearTextoLibre` | `util/saneamiento.ts` | TM2-13 | Strip caracteres peligrosos + normalización RAE + truncado. |
| `aplicarAcciones` | `validate/apply.ts` | HU-40 | Motor transaccional SQLite `BEGIN IMMEDIATE`. 9 acciones tipadas. Rollback en fallo. |
| `AccionClusterSchema` / `AccionPrerequisitoSchema` / `DecisionTaxonomia` | `validate/actions.ts` | HU-40 | Tagged union zod de las 9 acciones. |
| `recogerDecisionesInteractivas` | `validate/prompts.ts` | HU-40 | Construcción de prompts para el modo interactivo. |
| `crearUiInquirer` / `crearUiMock` | `validate/ui.ts` | HU-40, ADR-019 | Port `UiPort`. Adaptador `@inquirer/prompts@8.4.3` y adaptador mock FIFO. |
| `temasPendientes` / `reanudar` | `validate/reanudacion.ts` | HU-40 | Abandono y reanudación de sesión. `TOPIC_VALIDATED` sin duplicados. |
| `proponerTaxonomia` / `revisarTaxonomia` / `kbTaxonomiaValidada` | `api.ts` | HU-39, HU-40 | API orquestadora. Headless y modo interactivo. Gate funcional para fases 3-6. |

### Stubs navegables (con `test.todo`)

| Módulo | Fichero | HU | Pendiente |
|---|---|---|---|
| Parser URL | `ingest/parsers/url.ts` | HU-34 | Fetch + HTML→Markdown; protección SSRF (ADR-020). |
| Parser vídeo/audio | `ingest/parsers/video-transcript.ts` | HU-34 | Transcripción. |
| Parser YAML de calendario | `calendar/yaml.ts` | HU-41 | Schema Zod de sesiones. |
| Parser iCal | `calendar/ical.ts` | HU-41 | `node-ical` + `ical-generator`. |
| Binding calendario-tema | `calendar/binding.ts` | HU-41 | Sesión ↔ tema(s) ↔ chunks. |
| Detección de huecos | `calendar/gaps.ts` | HU-42 | Sesiones sin tema, temas sin sesión, sobrecarga. |
| Sandbox matemático | `skin-in-the-game/math-verify.ts` | HU-43, ADR-017 | Verificación con MathJS. |
| Sandbox código | `skin-in-the-game/code-verify.ts` | HU-43 | Ejecución aislada. |
| Verificación tablas | `skin-in-the-game/table-verify.ts` | HU-43 | Cálculos de tablas. |
| Verificación citas internas | `skin-in-the-game/citation-verify.ts` | HU-43 | Resolución contra el índice. |
| Sandbox base | `skin-in-the-game/sandbox.ts` | HU-43, ADR-017 | Infraestructura común de verificación. |
| safeFetch | `web/safeFetch.ts` | ADR-020 | Fetch con protección SSRF para ingesta de URLs. |
| Manifiestos | `store/manifests.ts` | HU-44 | Trazabilidad bidireccional artefacto ↔ chunk. |
| Topics | `store/topics.ts` | HU-39, HU-40 | CRUD tabla `topics`. |
| Calendario (store) | `store/calendar.ts` | HU-41 | CRUD tablas `calendar_sessions` y `calendar_bindings`. |
| Verificaciones (store) | `store/verifications.ts` | HU-43 | CRUD tabla `verifications`. |
| Taxonomías (store) | `store/taxonomies.ts` | HU-39 | CRUD tabla `taxonomies`. |

## Referencia de API

Documentación completa de cada export público en [`docs/api.md`](docs/api.md).

## Arquitectura

Diagrama de componentes, flujo de datos y decisiones relevantes en

ADRs aplicables: ADR-014 (idempotencia), ADR-015 (chunking), ADR-016 v2 (clustering),
ADR-017 v2 (sandbox skin-in-the-game), ADR-018 (cifrado en reposo, diferido), ADR-019
(capa propia sobre dependencias maduras), ADR-020 (protección SSRF), ADR-022 (caché y
verificación de modelos tesseract), ADR-023 (detección de LibreOffice y degradación
accionable), ADR-024 (carga perezosa tree-sitter y fallback sliding window).

## Transparencia (RGPD / AI Act)

Este paquete procesa material académico que puede contener datos personales de estudiantes
u otras personas. A continuación se detalla qué persiste y qué no sale a internet.

**Qué persiste localmente:**

- Texto extraído del PDF, paginado y chunkeado, en `chunks` (SQLite).
- Vectores de embeddings en `chunks_vec` (sqlite-vec), generados sobre ese texto.
- Metadatos de la fuente (ruta, fingerprint SHA-256, idioma detectado, título) en `sources`.
- No se persiste ninguna clave de API ni credencial en el almacén.

**Qué no sale a internet en el slice implementado:**

- El texto del PDF no se envía a ningún servicio externo. Los parsers
  (`@llamaindex/liteparse` opcional y `pdfjs-dist` de fallback) son locales y se
  ejecutan sin red. En PDFs digitales, LiteParse se ejecuta sin OCR por defecto;
  el OCR completo solo entra en la rama `pdf-scanned`.
- Los embeddings en este slice usan `Transformers.js` local: el modelo se descarga una sola
  vez desde Hugging Face a `~/.cache/huggingface` y a partir de entonces funciona sin red.
- **OCR (HU-30):** el texto extraído de PDFs escaneados no sale del host. `pdfjs-dist`
  renderiza las páginas con `@napi-rs/canvas` cuando está disponible y el motor
  `tesseract.js@7.0.0` ejecuta íntegramente en WASM dentro del proceso Node. Los modelos
  de idioma `.traineddata` se descargan una sola vez desde la CDN oficial de tesseract
  (`tessdata.projectnaptha.com`) y se almacenan en `~/.cache/teacher-cli/tesseract-langdata/`.
  Después de esa descarga inicial, el OCR funciona completamente sin red. Las páginas con
  baja confianza quedan marcadas como revisables.
- **Parser .ipynb (HU-31):** el contenido de los notebooks se procesa localmente con
  `JSON.parse` nativo y validación Zod. Ningún dato sale del host.
- **Parser PPTX (HU-32):** la conversión a PDF la realiza LibreOffice instalado en el
  sistema, sin red. El proceso hijo se ejecuta con `unshare --net` en Linux cuando está
  disponible (sin acceso a red para el proceso LibreOffice). El PDF temporal se descarta
  tras la ingesta.
- **Parser código (HU-33):** tree-sitter es un analizador sintáctico que no ejecuta el
  código fuente del profesor. El análisis es 100 % local.
- Si el `EmbeddingsRouter` se configura con un backend remoto (Voyage AI, Ollama cloud),
  el texto de los chunks se enviará al servicio correspondiente. Esa decisión es del
  integrador y debe documentarse en el `course.config.yml` del profesor.

**Cifrado en reposo:** diferido a HU-48 (mini-iteración siguiente). El fichero SQLite no
se cifra en este slice. Si el store contiene material sensible, el integrador es
responsable de cifrar el directorio a nivel de sistema operativo hasta que HU-48 esté
implementado.

**Base legal (RGPD art. 6 y art. 25):** el tratamiento del material del temario se basa
en el interés legítimo del profesor para organizar y consultar su propio material docente.
El principio de minimización se aplica: solo se persiste lo necesario para el pipeline
(texto, vectores, metadatos de identificación).

### HU-39 — Nombrado de clusters por LLM

Cuando se ejecuta `proponerTaxonomia`, el sistema selecciona 3 chunks centroides
por cluster (típicamente entre 5 y 50 clusters por asignatura) y los envía al
LLM router para que genere un título y una descripción. Si el router está
configurado con un backend cloud (OpenAI, Anthropic, Voyage), el texto de esos
chunks centroides sale del host. El profesor ya ha consentido este tratamiento
al elegir el perfil del router en `course.config.yml`.

**Datos enviados al LLM:**

- Texto de los 3 chunks centroides por cluster (típicamente 1.500-3.000
  caracteres por cluster).
- Cabeceras h2/h3 detectadas en el cluster.

**Datos NO enviados:**

- Identificadores del profesor, asignatura o curso.
- Resto de chunks del cluster (sólo los 3 centroides).
- Decisiones de validación humana (HU-40 opera 100 % local).

**Protección contra prompt injection (TM2-03):**

- El contenido se envuelve en isolation tags `<material_no_confiable>...</material_no_confiable>`.
- La salida se valida con un schema zod estricto (`{titulo, descripcion, confianza}`).
- Cualquier desviación lanza `KB_LLM_NAMING_SCHEMA_INVALIDO` sin persistir nada.

**Bajo qué perfiles sale texto del host:**

- Perfil A (Ollama Cloud o proveedores cloud OpenAI/Anthropic): el texto sale al
  proveedor configurado.
- Perfil B (Ollama local o Transformers.js): ninguna red. Todo el procesamiento
  es local.
- El profesor puede desactivar HU-39 dejando la base de chunks indexada y
  organizando la taxonomía manualmente.

Para usar exclusivamente modelos locales (sin envío externo), configurar el
router con perfil A (Transformers.js) o B (Ollama local). Ver

### HU-40 — Validación humana (100 % local)

La validación humana de la taxonomía propuesta (acciones aceptar, renombrar,
fusionar, dividir, descartar, reasignar, confirmar/quitar/añadir prerrequisitos)
opera íntegramente sobre la base SQLite local. Ningún dato sale al exterior en
esta fase. Las decisiones del profesor se aplican dentro de una transacción
SQLite atómica (`BEGIN IMMEDIATE`).

**Defensa en profundidad para inputs libres (TM2-13):** todo título o texto
libre introducido por el profesor pasa por `sanearTextoLibre` antes de
persistir: strip de `<`, `>`, `&`, eliminación de caracteres de control
Unicode, normalización RAE (minúsculas, sin emojis) y truncado.

**Control de pertenencia (TM2-14):** las acciones `reasignar_chunks` y
`dividir_en` verifican que todos los `chunkIds` referenciados pertenecen al
topic origen antes de cualquier UPDATE. Si la verificación falla, ROLLBACK
completo y `KB_VALIDATION_ACCION_INVALIDA`.

## Instalación

Este paquete forma parte del monorepo `@uni-686f6c61/teacher` y no se publica en npm
hasta la fase 7. Para trabajar localmente:

```bash
pnpm install
pnpm --filter @uni-686f6c61/teacher-kb test
pnpm --filter @uni-686f6c61/teacher-kb run typecheck
```

## Licencia

MIT.
