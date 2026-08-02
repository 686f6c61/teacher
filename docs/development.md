# Guía Para Mantenedores

Esta guía es para quien vaya a mantener o ampliar `teacher-cli`. No sustituye a
la documentación de usuario: explica dónde vive cada pieza, qué contratos no se
deben romper y cómo documentar cambios para que el siguiente dev no tenga que
reconstruir el sistema leyendo todo el monorepo.

---

## Principios De Código

- La trazabilidad manda: si un artefacto usa el temario, debe conservar fuente,
  tema, página y párrafo/bloque cuando existan.
- La lógica de dominio vive en paquetes pequeños; `@uni-686f6c61/teacher` solo
  orquesta CLI, Pi, configuración y handlers.
- Los errores que cruzan la frontera de usuario deben ser tipados o traducidos.
  No devuelvas stacks crudos de proveedores ni claves.
- No se ejecuta shell con entrada de usuario. Los comandos Pi y CLI usan parser
  propio y whitelist de handlers.
- Las dependencias pesadas deben cargarse de forma perezosa u opcional si no son
  necesarias para el flujo principal.

```mermaid
flowchart TD
  core["@uni-686f6c61/core"]
  llm["teacher-llm-router"]
  emb["teacher-embeddings-router"]
  kb["teacher-kb"]
  gen["teacher-generation"]
  lab["teacher-lab"]
  rub["teacher-rubrics"]
  cor["teacher-correction"]
  forum["teacher-forum"]
  graph["teacher-graph"]
  bib["teacher-bibliography"]
  exp["teacher-export"]
  teacher["@uni-686f6c61/teacher"]
  pi["pi-extension"]
  cli["CLI teacher"]

  core --> llm
  core --> emb
  core --> kb
  llm --> kb
  emb --> kb
  kb --> lab
  kb --> graph
  kb --> bib
  llm --> gen
  llm --> rub
  rub --> cor
  llm --> cor
  llm --> forum
  emb --> forum
  gen --> exp
  graph --> exp
  rub --> exp
  cor --> exp
  kb --> teacher
  gen --> teacher
  lab --> teacher
  exp --> teacher
  teacher --> pi
  teacher --> cli
```

---

## Mapa Del Monorepo

| Paquete | Responsabilidad | Evitar |
|---|---|---|
| `core` | Errores, tipos, eventos, `safeFetch`, utilidades compartidas. | Meter lógica docente. |
| `teacher-llm-router` | Drivers LLM, descubrimiento de modelos, costes. | Filtrar claves o depender de UI. |
| `teacher-embeddings-router` | Backends de embeddings y cambio de backend. | Instalar modelos pesados como dependencia obligatoria sin necesidad. |
| `teacher-kb` | Ingesta, parsers, chunking, SQLite, FTS/vector, citas. | Generar materiales finales. |
| `teacher-generation` | Tests, preguntas, problemas, ejercicios de código. | Leer directamente PDFs o store. |
| `teacher-lab` | Laboratorios y packs de prácticas. | Reutilizar laboratorios existentes del PDF como si fueran nuevos. |
| `teacher-rubrics` | Rúbricas deterministas con pesos. | Criterios vagos o no puntuables. |
| `teacher-correction` | Evaluación de entregas 0-100 con rúbrica o criterios provisionales. | Corregir sin evidencias de la entrega. |
| `teacher-forum` | Respuestas citadas a dudas de alumnado. | Responder sin verificar contexto. |
| `teacher-graph` | Grafos conceptuales y globales. | Mermaid no renderizable o grafos lineales sin relaciones. |
| `teacher-bibliography` | Bibliografía externa verificada. | Inventar referencias. |
| `teacher-export` | Markdown, LaTeX y formatos derivados de artefactos. | Mezclar generación con exportación. |
| `teacher` | CLI, Pi package, handlers, configuración, estado y UX. | Duplicar lógica de dominio. |

---

## Flujo De Ejecución

### Desde Pi

```mermaid
sequenceDiagram
  participant U as Profesor
  participant Pi as Pi
  participant Ext as pi-extension/index.js
  participant H as HANDLERS
  participant D as Paquete de dominio
  participant S as store.db / out

  U->>Pi: /teacher:generar-laboratorio "Tema 1"
  Pi->>Ext: handler(lineaArgs, ctx)
  Ext->>Ext: tokenizar + parsear flags sin shell
  Ext->>H: obtenerHandler("teacher:generar-laboratorio")
  H->>D: handler puro + dependencias productivas
  D->>S: lee chunks / escribe artefacto
  H-->>Ext: ResultadoHandler
  Ext-->>Pi: notificación legible
```

### Desde CLI

El CLI directo usa el mismo mapa `HANDLERS`, pero añade consola guiada, menú,
aliases y ayuda humana en `packages/teacher/src/cli.ts`.

```mermaid
flowchart LR
  A["teacher o teacher <comando>"] --> B["cli.ts"]
  B --> C["tokenizarLineaComando / parsearFlags"]
  C --> D["construirArgsComando"]
  D --> E["obtenerHandler"]
  E --> F["handler puro"]
  F --> G["ResultadoHandler traducido"]
```

---

## Anatomía De Un Comando

Para añadir o modificar un comando público revisa siempre estas piezas:

1. `packages/teacher/src/lib/workflows-schema.ts`
   Define la whitelist `NOMBRES_COMANDO_VALIDOS`. Si no está aquí, no existe.

2. `packages/teacher/src/commands/index.ts`
   Registra el comando en `HANDLERS` y normaliza argumentos de CLI/Pi hacia el
   handler puro.

3. `packages/teacher/workflows/teacher-*.yml`
   Describe uso, ejemplos, input y categoría para catálogo técnico.

4. `packages/teacher/src/cli.ts`
   Solo si el comando debe aparecer en menú, ayuda, alias o journey guiado.

5. `packages/teacher/pi-extension/index.js`
   Normalmente no necesita cambios si el comando está en la whitelist. Tócalo
   solo para mejorar descripciones o alias posicionales de uso Pi.

6. Tests mínimos:
   `workflows-schema.test.ts`, `commands/index.test.ts`, test del handler, y si
   afecta a Pi, `pi-package.test.ts`.

No añadas un comando “prometido” al catálogo si no tiene handler real.

---

## Anatomía De Un Artefacto Docente

Un artefacto útil para un profesor debe tener:

- Enunciado claro para el alumno.
- Objetivo docente concreto.
- Nivel universitario y dificultad explícita si aplica.
- Solución o guía de corrección usable.
- Referencias legibles: `PDF/Tema`, página y párrafo/bloque.
- JSON auditable cuando se necesite trazabilidad técnica.
- Exportación humana, normalmente Markdown y HTML.

Cuando un artefacto use LLM, conserva telemetría de modelo y tokens si el driver
la ofrece. Cuando el LLM falle o produzca citas no verificables, degrada a salida
determinista antes que entregar material inventado.

---

## Ingesta, Chunks Y Vectores

```mermaid
flowchart TD
  A["PDF/carpeta/URL"] --> B["parser"]
  B --> C["texto por página"]
  C --> D["chunking semántico"]
  D --> E["chunks con source_id, page, metadata_json"]
  E --> F["store.db"]
  F --> G["reindex"]
  G --> H["embeddings + chunks_vec"]
  H --> I["búsqueda híbrida para foro/RAG"]
```

Reglas importantes:

- El chunk técnico no debe ser la cita visible principal para docentes.
- La cita visible debe intentar mostrar tema, página y párrafo/bloque.
- Para PDFs digitales, `parsearPdfDigital` usa `@llamaindex/liteparse` en modo
  `auto` cuando está disponible. Este es el mismo motor que expone
  `pi-docparser`; aporta coordenadas por elemento textual. Si falla o no está
  instalado, cae a `pdfjs-dist` sin romper la ingesta.
- LiteParse debe ejecutarse con `ocrEnabled: false` cuando el PDF ya tiene capa
  textual. El OCR completo queda reservado a la rama `pdf-scanned`, después de
  la heurística de densidad textual.
- No guardes todos los `textItems` en `metadata_json`: crece demasiado rápido.
  La persistencia actual conserva backend, tamaño de página, número de elementos
  y `bbox`/rango pequeño por chunk cuando existe.
- La dimensión del vector pertenece al backend activo; no mezcles stores con
  dimensiones distintas sin reindexar.
- `@huggingface/transformers` es extra opcional. Si usas embeddings locales,
  informa al usuario de que debe instalarlo.

---

## Proveedores LLM

Para añadir un proveedor:

1. Crea driver en `teacher-llm-router/src/drivers/`.
2. Si lista modelos, añade discovery en `teacher-llm-router/src/discovery/`.
3. Registra el proveedor en la factory correspondiente.
4. Nunca incluyas claves en error, stack, telemetría o logs.
5. Usa `safeFetch` cuando el proveedor pueda funcionar por REST.
6. Añade tests de éxito, error HTTP, cuerpo inválido, timeout y no filtrado de
   credenciales.
7. Actualiza `docs/profiles.md` y la guía de setup si cambia la UX.

Los servidores compatibles con OpenAI, como NaN, deben preferir el contrato
base URL + API key para no duplicar drivers innecesarios.

### Salvaguarda de modelos multimodales

El catálogo de un proveedor no es suficiente para declarar que un modelo sirve.
`teacher setup` debe validar el modelo elegido con dos llamadas reales:

1. **Fragmento/documento**: envía un texto corto de temario y exige una marca de
   respuesta exacta. Si falla, no podemos confiar en guiones, casos, ejercicios
   ni RAG citado.
2. **Imagen**: envía una imagen PNG mínima embebida y exige una marca de
   respuesta exacta. Si falla, el modelo no debe usarse para describir figuras,
   tablas visuales ni capturas docentes.

El resultado se guarda como verificación de configuración y el resumen distingue
documento OK/KO e imagen OK/KO. Si un driver nuevo usa formato propio, añade el
probe equivalente en `packages/teacher/src/lib/setup-handshake.ts`.

### Plan de robustez para figuras

La ingesta visual debe tratar cada figura como un elemento auditable: fuente,
tema, página, zona visual, motivo de indexación u omisión, descripción docente y
estado de vectorización. Para llegar a publicación robusta en cualquier servidor:

- Añadir timeout externo duro en cada llamada de visión, con `AbortSignal` real y
  limpieza de recursos.
- Reintentar errores recuperables (`429`, `5xx`, timeout, conexión cerrada) con
  backoff y límite de intentos por figura.
- Guardar `LLM_PROVEEDOR_FALLO` con causa normalizada, proveedor, intento y
  duración, sin claves ni prompts completos.
- Crear un comando `retry-figures` o equivalente que reprocesa solo figuras
  fallidas, no toda la asignatura.
- Mantener filtros previos para no enviar glifos sueltos, controles de vídeo,
  navegación, logos o piezas aisladas de fórmulas.
- Generar un HTML de auditoría de figuras con estados `OK`, `KO`, `Omitida` y
  `Reintentar`, útil para revisión humana rápida.

---

## Documentación Inline

No necesitamos comentar cada línea. Sí necesitamos documentar los contratos que
un dev futuro podría romper sin darse cuenta.

Usa comentarios para:

- Módulos públicos: `@module`, responsabilidad y frontera.
- Funciones públicas: qué contrato garantizan y qué errores lanzan.
- Invariantes de seguridad: whitelist, no shell, no eval, no filtrado de claves.
- Fallbacks deliberados: por qué degradamos a salida determinista.
- Decisiones de dependencias: por qué algo es opcional, lazy o nativo.
- Normalizaciones no obvias: alias CLI/Pi, nombres de flags, rutas seguras.

Evita comentarios que repitan el código:

```ts
// Mal: incrementa contador
contador += 1;
```

Prefiere comentarios que protegen intención:

```ts
// Este fallback mantiene el comando usable cuando el índice aún no tiene
// vectores; no debe ocultar errores de citas verificables.
```

Si un comentario menciona números de comandos, fases o paquetes, debe actualizarse
en el mismo PR que cambia el catálogo. Mejor describir la regla que fijar un
número salvo en tests.

---

## Checklist De Cambio

Antes de abrir PR:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm audit --audit-level=moderate
pnpm pack:release
```

Para cambios Pi:

```bash
pnpm --filter @uni-686f6c61/teacher test
tar -tf release/uni-686f6c61-teacher-0.6.0.tgz | grep pi-extension/index.js
```

Para cambios de generación docente, añade además una revisión manual de salida:

- ¿El material ayuda de verdad al profesor?
- ¿El alumno entiende qué debe entregar?
- ¿La solución permite corregir?
- ¿Las citas son localizables sin saber qué es un chunk?
- ¿El HTML renderiza bien?
