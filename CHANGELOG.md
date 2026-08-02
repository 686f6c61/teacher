# Changelog

Versión de producto actual: **0.6.0**.

## 0.6.0 - 2026-08

### Producto

#### Correcciones de uso real

- `course.config.yml` con `calidad.evaluar` (escrito por `onboard`) vuelve a
  ser válido: el esquema estricto de `teacher config` ya no rechaza el YAML
  recién creado.
- `teacher config --check` valida la configuración sin modificarla; los
  errores de esquema muestran el detalle de Zod (ruta y mensaje).
- Alias de salida en castellano: `--salida` y `--dir-salida` además de
  `outputPath` / `outputDir`.
- La ingesta omite carpetas ocultas (`.claude`, `.git`, …) y basura habitual
  (`node_modules`, `dist`, `data`, …) para no indexar scripts ni settings de
  herramientas junto al temario.
- `teacher onboard` por CLI infiere el perfil desde `profile.yml` cuando no
  se pasa `--perfil`; si no hay perfil global y sí hay `--perfil`, usa el
  camino retrocompatible (no exige un `profile.yml` inexistente).
- Mensajes i18n de configuración actualizados: perfiles `nan` incluidos y
  sintaxis `teacher config --clave … --valor …`.

#### Superficie pública y documentación

- El repositorio público se limita a **documentación de producto**: guías de
  uso, perfiles, privacidad, releases y contribución. Se retiran
  `docs/project/` (ADRs, threat models, arquitectura por fase), el plan
  interno de troceo y el checklist OSS de proceso.
- Índice de docs: [docs/README.md](docs/README.md).
- Rama `landing`: web estática de producto (brutalism), SVG animados y guía
  de instalación desde cero para macOS/Linux.
- README y notas de release alineados con este estado 0.6.0.

#### CI y dependencias

- CI: lint (Biome), typecheck, tests, cobertura crítica y
  `pnpm audit --audit-level=high`. Sin Dependabot ni CodeQL (el repo privado
  no tiene code scanning; CodeQL fallaba por configuración de GitHub).
- `check-oss-ready` y `check-doc-refs` exigen docs de producto y prohíben
  referencias a documentación interna o `dependabot.yml`.
- Tooling: TypeScript 7, Biome 2.5, Vitest 4.1.10, Vite 8.2, tsx 4.23.
- Runtime destacado: better-sqlite3 13, openai 7, Anthropic SDK 0.115,
  p-retry 8, pdfjs-dist 5.7, liteparse 2.10, ical-generator 11.
- Overrides de seguridad (sharp, js-yaml, protobufjs, adm-zip, …) con audit
  high limpio en la línea actual.

#### Seguridad (auditoría previa, sigue en 0.6.0)

- `resolverOutputPath` ancla salidas al curso con `resolverPathSeguro`.
- HTML docente: allowlist de esquemas en `href`/`src`.
- `--require-llm` → `LLM_REQUIERE_NO_DEGRADAR` (exit 2) también en lab,
  foro, evaluación y ejercicios.
- Cota 100 MiB en ingesta; máximo 1000 páginas en pdfjs; visor RAG resuelve
  symlinks bajo la asignatura.
- Sandbox firejail con `--private=<tmpdir>`; `teacher update` valida tag
  semver, descarga el instalador del **tag** y comprueba el script.
- `safeFetch` fija la IP validada en el socket (anti DNS rebinding).
- Catálogo i18n de códigos de error de core en castellano.

#### Gobernanza de código (sin docs internas)

- Corte de ayuda CLI en `cli-ayuda.ts` y tests de catálogo.
- Gobernanza de migraciones SQL multi-paquete en `CONTRIBUTING.md`.
- Umbral de cobertura del package `teacher` subido (líneas/stmts 34,
  branches 26, functions 38).
- `SUPPORT.md` y `docs/RELEASING.md` para comunidad y releases.

### Release base (2026-06-14)

- Ingesta PDF más robusta: `@llamaindex/liteparse` se usa como parser digital
  preferente cuando está disponible, conserva metadatos de página/zona y cae a
  `pdfjs-dist` si el motor no está presente o falla.
- OCR local reforzado: `@napi-rs/canvas` queda como dependencia opcional para
  renderizar páginas escaneadas, los modelos Tesseract corruptos o incompletos
  se detectan y se vuelven a descargar, y los fallos oficiales de PDF se
  normalizan como errores de ingesta accionables.
- Figuras docentes más fiables: la visión usa timeout duro, menos concurrencia,
  más reintentos con backoff y errores seguros con detalle redactado. La prueba
  real del Tema 6 queda en 18/18 figuras docentes descritas y vectorizadas como
  chunks RAG tras `reindex`, con 1 reproductor de vídeo omitido.
- `teacher setup` valida modelos multimodales con una prueba real de documento
  y otra de imagen antes de darlos por buenos.
- Exportaciones LaTeX más portables: `export-latex` deja de depender de
  `enumitem`, evita saltos de línea inválidos y los `.tex` generados compilan
  con `pdflatex` en una instalación TinyTeX mínima.
- Los JSON públicos de ejercicios ya no incluyen `modeloUsado` ni `proveedor`;
  conservan tokens, intentos y duración para auditoría/coste sin exponer el
  modelo de inferencia usado.
- Nuevo `teacher visor-rag`: genera un HTML local para auditar el índice RAG,
  chunks, referencias humanas, figuras, linaje de creación/visionado y estado
  de vectorización sin llamar al LLM.
- El visor RAG enlaza cada chunk de figura con su imagen original, limpia
  referencias técnicas de figuras contextualizadas y añade acciones rápidas de
  mapa para mostrar figuras, vectorizados o pendientes. También copia las
  imágenes al paquete HTML (`assets/imagenes`) para que se vean tanto en
  `file://` como servidas por localhost.
- Los valores técnicos largos del visor RAG (hashes, IDs, rutas de blob y
  preview de vectores) se parten dentro de su recuadro para no desbordar el
  panel lateral ni las tarjetas de figura.
- El antiguo “Mapa de fragmentos” pasa a llamarse “Proyección 2D del índice
  RAG”: sus ejes se explican como PC1/PC2 de una PCA local cuando hay
  embeddings, y como posición documental cuando un fragmento no está
  vectorizado.
- El filtro y la tabla del visor RAG dejan de decir “Pendiente de reindex” y
  pasan a mostrar “Sin embedding”, con la acción recomendada `teacher reindex`.
- `teacher export-html` pasa a ser un índice público navegable: no incrusta el
  contenido completo de los artefactos, abre cada salida en pestaña nueva,
  ordena por secuencia docente y oculta datos internos como `course.config.yml`,
  `store.db`, auditorías, coste, telemetría y snapshots técnicos.
- Los comandos que escriben Markdown generan también HTML al lado para revisión
  humana: ejercicios por categoría, laboratorios, packs de prácticas, rúbricas,
  informes de evaluación, respuestas de foro y materiales docentes.
- Los grafos conceptuales incorporan una vista Mermaid/editorial en blanco y
  negro con zoom, ajuste, desplazamiento y descarga PNG en alta resolución,
  además de la exportación GEXF para Gephi.
- El catálogo y la UX renombran “ejercicios de código” a “ejercicios aplicados”
  para no limitar el artefacto a programación cuando el tema o la materia piden
  actividades aplicadas de otro tipo.
- La bibliografía docente y las reglas de auditoría se endurecen: las referencias
  externas deben tener valor real para el tema y los artefactos se validan con
  criterios más específicos antes de considerarse listos.

## 0.5.1 - 2026-06-12

Calidad multimodelo, validada con una batería real de 4 proveedores
(NaN/qwen3.6, OpenAI/gpt-5.5, OpenRouter/mimo-v2.5-pro y
Anthropic/claude-opus-4-7) sobre un curso universitario:

- Reintento correctivo en caso docente y en los 11 artefactos por tema:
  si el modelo se sale de los límites del spec, se le repite la
  petición con el motivo exacto antes de degradar.
- Prompts reforzados con los patrones de fallo observados: límites
  cuantitativos con instrucción de poda, regla de comillas
  anti-paráfrasis y formato de tablas.
- Las tablas Markdown con columnas inconsistentes se detectan en
  generación y disparan el reintento (antes solo las cazaba
  verificar-refs a posteriori).
- Las fórmulas LaTeX no parseables por MathJS pasan a needs_review en
  vez de fallo: no verificable no significa incorrecto.
- El contador del simulador acepta los formatos reales de numeración
  de los modelos (negrita, P-numerado con categoría).
- Driver Anthropic: compatibilidad con Claude 4.7+ (temperature
  deprecada) y streaming automático para salidas largas.
- Las evidencias de los artefactos excluyen captions técnicos de
  figuras ('Zona visual: ...') cuando hay texto docente suficiente.

Con estos cambios, los packs completos de 13 artefactos del mismo tema
quedaron en 13/13 generados y verificados con NaN y con Claude.

## 0.5.0 - 2026-06-11

Mejoras del plan de auditoría 2026-06 (PR #9 y #10):

- Compatibilidad con los modelos gpt-5.x de OpenAI: el driver envía
  max_completion_tokens (los gpt-5.x rechazan max_tokens), reintenta sin
  temperature cuando el modelo solo admite la de defecto, y los límites
  de salida por defecto bajan a 65.536 tokens (131.072 excedía el máximo
  de gpt-5.5). Verificado generando material real con gpt-5.5.

- Fiabilidad del camino LLM: la degradación a plantilla determinista deja
  de ser silenciosa (aviso con motivo y cabecera en el Markdown), nuevo
  flag `--require-llm`, reintento correctivo cuando el modelo devuelve
  citas débiles, y `--verbose` muestra el detalle técnico real.
- Recuperación (RAG): los fragmentos largos se embeben por ventanas con
  agregación (la ventana del modelo local es de 128 tokens), los vectores
  se normalizan siempre (ranking equivalente a coseno garantizado) y la
  búsqueda híbrida acepta fusión RRF opcional. Conviene reindexar
  (`teacher reindex`) tras actualizar.
- Nuevos comandos: `teacher doctor` (diagnóstico del entorno con
  remedios) y `teacher completions bash|zsh`. `teacher setup` admite modo
  no interactivo con `--proveedor` y `--modelo`.
- Telemetría: cada material generado con LLM escribe un side-car
  `.telemetria.json` que `teacher cost` agrega.
- `teacher ingest` acepta rutas absolutas y `~`, y anuncia el progreso
  por archivo. Las descripciones de figuras con visión van en paralelo.
- Seguridad: el sandbox exige aislamiento de red para ejecutar código;
  guía de privacidad RGPD en `docs/privacidad.md`; corregidos 12 bugs
  detectados por SonarQube; política `OLLAMA_HOST` unificada en core.
- Operativa: CI de GitHub Actions con cobertura bajo umbral, errores de
  primer contacto accionables, sugerencias para comandos mal escritos.
- Arquitectura interna: `dependencias-prod.ts` (8.304 líneas) y `cli.ts`
  (6.275) troceados en módulos por dominio sin cambios de comportamiento.

## 0.4.0 - 2026-06-10

- Mejora la navegación de la consola interactiva: `[6]` abre ahora un submenú
  compacto de materiales docentes en lugar de mezclar catálogo largo y
  configurador en la misma pantalla. Todas las pantallas guiadas muestran
  cabecera, ruta y ayuda de navegación; los submenús con opciones incluyen
  `[0] Volver` antes de pedir IDs, rutas o datos de generación.

## 0.3.1 - 2026-06-08

- Añade idioma de salida por asignatura (`idiomaSalida: es|en`) y asistente
  `teacher idioma`. Los materiales nuevos pueden redactarse en español o inglés
  manteniendo las citas literales del temario en el idioma original para que
  sigan verificando contra PDF, página y párrafo/bloque.
- Amplía el menú interactivo para que las acciones principales sean navegables:
  selector de materiales, idioma, portada, grafos, evaluación, exportaciones,
  auditoría, rúbricas, curación de temas, calendario y actualización.
- Añade cuatro artefactos docentes por tema: `teacher ejemplos-contraejemplos`,
  `teacher ticket-salida`, `teacher banco-analogias` y
  `teacher matriz-competencias`, todos con HTML opcional, evidencias del
  temario y fallback determinista.
- Los flujos guiados `todo` y `clase` generan también ejemplos, tickets de
  salida, analogías y matrices de competencias.
- Añade `teacher configurador` y el atajo interactivo `configurador`: permite
  elegir todos los paquetes, paquetes docentes concretos o artefactos sueltos
  por números/rangos antes de generar.
- Hace más robusta la detección de figuras docentes en PDF aumentando el margen
  de resolución de XObjects visuales sin relajar los filtros contra glifos,
  iconos o piezas sueltas de fórmulas.

## 0.3.0 - 2026-06-08

- Añade portada docente opcional por curso (`presentacion.institucion`,
  `presentacion.docente`, `presentacion.materia`). Los HTML y materiales
  exportados muestran esos campos solo si están configurados y dejan de usar la
  marca técnica `686f6c61/teacher-cli` como cabecera de materiales. También se
  puede editar desde la consola interactiva con `portada`.
- Añade el artefacto `teacher introductor-tema`: explica de qué va un tema,
  por qué importa, propone un caso cotidiano y recomienda 1-5 lecturas de
  autoridad. La generación valida que las URLs pertenezcan a lecturas sugeridas
  o fuentes verificadas, y usa fallback determinista si el modelo inventa
  enlaces.
- Profundiza la sección “Por qué importa hoy” del introductor: debe conectar el
  tema con decisiones actuales, impacto, riesgos, consecuencias y preguntas de
  criterio, no solo con una justificación genérica.
- Hace agnóstico por materia el flujo de artefactos docentes: elimina lecturas,
  conceptos obligatorios, escenarios y grafos precatalogados específicos de IA
  como ruta por defecto. Las lecturas de autoridad salen de referencias
  verificadas/curadas o de enlaces y bibliografía que aparezcan literalmente en
  el temario.
- Añade el artefacto `teacher caso`: genera un caso docente de actualidad para
  método del caso, con narrativa, dilema, 4-6 preguntas abiertas, notas para el
  profesor, referencias internas al temario y 5 referencias APA 7.
- Añade cinco artefactos docentes nuevos por tema: `teacher diapositivas`,
  `teacher ficha-actividad`, `teacher preguntas-dinamizar`, `teacher simulador`
  y `teacher errores-frecuentes`, todos con HTML opcional, evidencias del
  temario, referencias APA y fallback determinista.
- Mejora `teacher diapositivas`: fuerza casos cercanos al día a día del
  alumnado y, cuando el temario contiene fórmulas, tablas, algoritmos, figuras o
  esquemas, los incorpora como recursos de diapositiva y añade una diapositiva
  final de síntesis.
- Añade exportación de grafos docentes a GEXF 1.3 para Gephi.
- Añade HTML estático de grafos con SVG jerárquico en blanco y negro, pensado
  para revisión docente sin depender del render Mermaid del editor.
- Añade HTML interactivo autosuficiente para grafos, sin dependencias ni
  instalación: búsqueda, filtros por tipo de relación y panel de detalle con
  referencias.
- Cambia la generación de grafos a un modelo estructurado reutilizable para
  materias no IA, con fallback universal desde taxonomía y chunks del temario.
- Mejora etiquetas de relaciones, tildes y “Prerrequisitos”; los packs guiados
  generan ahora Markdown/Mermaid, HTML estático, HTML interactivo y GEXF.
- Limpia la vista HTML estática de grafos: las etiquetas de arista quedan fuera
  del lienzo para evitar solapes, pero siguen presentes en Markdown, GEXF e
  interactivo bajo demanda.

## 0.2.6 - 2026-06-07

- Corrige la clasificación de figuras PDF útiles que son capturas de software
  docente: Weka, Orange, notebooks, IDEs, hojas de cálculo, simuladores o
  paneles con datasets, histogramas, resultados o parámetros sí se indexan.
- Limpia respuestas multimodales contradictorias en las que el modelo redacta
  una descripción docente útil y luego añade `NO_INDEXAR` al final. Teacher
  conserva la parte útil, elimina esa coletilla y mantiene el chunk
  `figure_caption` vectorizado.
- Mantiene fuera del RAG los casos realmente no docentes: reproductores de
  vídeo, controles, logos, navegación, iconos decorativos y glifos aislados de
  fórmulas.
- Añade regresión específica para la captura de Weka/Iris del Tema 6, página 49.

## 0.2.5 - 2026-06-07

- Mejora la ingesta multimodal de PDFs: las figuras docentes se describen con
  contexto de página y se vectorizan como chunks `figure_caption` cuando hay
  proveedor de visión y embeddings activos.
- Filtra capturas de reproductores de vídeo, logos, controles, navegación y
  otras imágenes sin contenido docente: quedan inventariadas para revisión, pero
  no entran al RAG ni cuentan como error multimodal.
- Descarta antes de visión los microglifos de fórmulas y símbolos aislados
  (`V`, `+`, paréntesis o letras sueltas), para no fragmentar una fórmula en
  falsas figuras.
- Deduplica figuras por hash antes de llamar a visión y separa claramente
  “omitidas por no docentes” de errores reales del pipeline.
- Actualiza README, guía de primer uso y release notes con la validación de
  fuego real sobre el Tema 6 de IA: 19 candidatas únicas, 18 captions docentes,
  18 captions vectorizadas, 1 captura de vídeo omitida, 0 errores multimodales y
  0 microglifos en la tabla de auditoría.

## 0.2.1 - 2026-06-07

- Añade comprobación automática de nuevas releases al abrir la consola
  interactiva `teacher`, con caché de 12 horas para no molestar en cada
  arranque.
- Añade `teacher update` y `teacher actualizar` para comprobar GitHub Releases,
  instalar la última versión publicada con confirmación y pedir reiniciar el
  CLI al terminar.
- Ejecuta la actualización descargando el instalador oficial del repositorio y
  usando la última tag publicada, sin ejecutar comandos mediante shell
  interpolada.

## 0.2.0 - 2026-06-07

- Rediseña la consola `teacher` para uso guiado: menú con siguiente paso
  recomendado, atajos humanos, flujos paso a paso y mensajes de progreso para
  ingesta, vectorización, generación, exportación y auditoría.
- Añade flujos guiados para preparar clases completas, generar packs de
  artefactos, exportar materiales, evaluar entregas y auditar índice, citas,
  fuentes, huecos, coste/tokens y carpetas completas.
- Amplía el catálogo docente: guiones HTML, vocabularios con índice navegable,
  grafos conceptuales HTML, laboratorios, prácticas, tests de opción única,
  preguntas abiertas, problemas guiados, ejercicios de código, Moodle,
  rúbricas deterministas y evaluaciones de entregas en escala 0-100.
- Mejora trazabilidad docente: las salidas deben mostrar tema, página y
  párrafo/bloque cuando usan el temario; los identificadores técnicos de chunk
  quedan como auditoría JSON, no como sustituto de una cita legible.
- Añade soporte de proveedor NaN como servidor de inferencia OpenAI-compatible
  y documentación para servidores propios, junto a OpenAI, Anthropic, Google,
  Ollama Cloud y OpenRouter.
- Fija Node.js 22.x LTS como único runtime soportado, actualiza `@types/node`,
  y mejora los instaladores para activar o instalar Node 22 con `nvm`.
- Actualiza README, guías de primer uso, quickstart local, documentación Pi y
  notas de release para preparar publicación pública.

## 0.1.0 - 2026-05-18

- Publica la primera versión auditable de `teacher-cli`: consola interactiva,
  generación de laboratorios y prácticas por tema, exportación de artefactos
  docentes, auditorías de citas/chunks y trazabilidad RAG.
- Añade identidad de CLI para `686f6c61/teacher-cli` con versión visible,
  ayuda directa y atajos de uso para profesorado.
