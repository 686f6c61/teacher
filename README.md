# Teacher


[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-0.6.0-green.svg)](CHANGELOG.md)
[![Node](https://img.shields.io/badge/node-22.x-brightgreen.svg)](.nvmrc)
[![CI](https://github.com/686f6c61/teacher/actions/workflows/ci.yml/badge.svg)](https://github.com/686f6c61/teacher/actions/workflows/ci.yml)

> **Versión 0.6.0** · Linux y macOS · Node.js 22.x  
> Instalación: [`install-from-github.sh`](install-from-github.sh) o Pi.  
> Web: [teacher.686f6c61.dev](https://teacher.686f6c61.dev) · Guías: [docs/README.md](docs/README.md)  
> Seguridad: [SECURITY.md](SECURITY.md) · Changelog: [CHANGELOG.md](CHANGELOG.md) · Notas: [v0.6.0](docs/releases/v0.6.0.md)

Convierte temarios en materiales docentes verificables, con citas exactas al
fragmento del temario.

`teacher` es un paquete para Pi pensado para profesorado universitario. Lee
documentos o carpetas de una asignatura, crea un índice local y genera
materiales listos para clase: guiones, vocabulario, bibliografía, diapositivas,
fichas de actividad, preguntas para dinamizar, simuladores, errores frecuentes,
ejemplos y contraejemplos, tickets de salida, bancos de analogías, matrices de
competencias, grafos, introductores al tema, casos docentes, laboratorios,
prácticas, ejercicios, rúbricas, respuestas de foro, evaluaciones de entregas y
exportaciones navegables en HTML.

Creamos artefactos docentes verificables y evaluables con reglas deterministas,
apoyados por IA. Cuando un material se basa en el temario, muestra tema, página
y párrafo o bloque siempre que el documento lo permita; la traza técnica queda
guardada en JSON para auditoría.

Si no eres una persona técnica, piensa en Teacher como un asistente que:

1. Lee el temario de una asignatura.
2. Lo divide en fragmentos localizables.
3. Busca en esos fragmentos cuando genera materiales.
4. Escribe recursos que un docente pueda revisar, usar y corregir.
5. Señala la fuente para reducir invenciones y facilitar la comprobación.

---



## Capturas de la web de producto

Web pública: [teacher.686f6c61.dev](https://teacher.686f6c61.dev)

### Inicio y descarga

Hero con acceso a GitHub, clon e instalación.

![Inicio de Teacher](docs/assets/screenshots/01-inicio.jpg)

### Materiales de clase

Catálogo filtrable con el comando directo de cada pieza.

![Materiales de clase](docs/assets/screenshots/02-materiales.jpg)

### Instalación desde cero

Guía paso a paso (Node 22, repositorio, PATH, setup y primera asignatura).

![Guía de instalación](docs/assets/screenshots/03-instalar.jpg)

### Bajar el repositorio e instalar

Clone del repo público e instalador oficial.

![Clonar e instalar](docs/assets/screenshots/04-instalar-pasos.jpg)

### Cómo funciona

Recorrido de uso: setup, onboard, ingest, generación y exportación.

![Cómo funciona](docs/assets/screenshots/05-flujo.jpg)

### Comandos directos

Referencia de comandos `teacher` por grupos.

![Comandos directos](docs/assets/screenshots/06-comandos.jpg)

### Configuración

Proveedor, perfiles y claves (local-first).

![Configuración](docs/assets/screenshots/07-configuracion.jpg)

### Changelog

Versión de producto actual.

![Changelog](docs/assets/screenshots/08-changelog.jpg)


## Para quién es

- Profesorado que quiere preparar clases, prácticas y evaluación desde su temario.
- Coordinadores que necesitan revisar cobertura, dificultad y trazabilidad.
- Equipos técnicos que quieren integrar un generador docente auditable en su flujo.

No hace falta saber programar. Puedes usarlo desde Pi con comandos como
`/teacher:setup`, `/teacher:ingest` o `/teacher:generar-laboratorio`, o abrir
`teacher` y trabajar desde un menú guiado paso a paso.

En el menú guiado puedes escribir `configurador` para elegir qué generar:
todos los paquetes, un paquete docente completo o artefactos concretos por
números y rangos.

También puedes cambiar el idioma de salida desde el menú con `idioma`. Teacher
genera materiales nuevos en español o inglés, pero conserva siempre las citas
literales en el idioma original del documento para que sigan siendo
verificables contra el PDF, página y párrafo/bloque.

---

## Qué puede crear

Teacher puede generar y exportar estos materiales:

| Artefacto | Qué es | Para qué sirve |
|---|---|---|
| Guion docente | Plan de clase por tema, con objetivos, secuencia, preguntas, ejemplos y cierre. | Llegar a clase con una estructura impartible, no solo con apuntes. |
| Vocabulario | Glosario de términos importantes, con definición, ejemplo y referencia si aparece en el temario. | Preparar explicación, repaso y preguntas de conceptos clave. |
| Bibliografía | Libros, papers o recursos externos relacionados con el contenido del tema, en APA cuando se puedan verificar. | Ampliar el tema sin inventar fuentes; si no hay verificación, lo marca. |
| Introductor al tema | Texto breve que explica de qué va el tema, por qué importa hoy, un caso cotidiano y 1-5 lecturas de autoridad. | Dar contexto antes de clase y motivar al alumnado. |
| Caso docente | Caso de actualidad para método del caso, con dilema y 4-6 preguntas abiertas. | Crear debate, análisis y reflexión sin una única respuesta cerrada. |
| Diapositivas | Secuencia de diapositivas con ejemplos cercanos, notas docentes, fórmulas, tablas o esquemas si proceden. | Impartir una sesión con apoyo visual revisable. |
| Ficha de actividad | Hoja corta para el alumnado con instrucciones, entregable, tiempo y criterios. | Encargar una tarea sin convertirla en un laboratorio largo. |
| Preguntas para dinamizar | Preguntas orales conectadas con situaciones actuales y el temario. | Activar participación durante la clase. |
| Simulador | 10 preguntas que el alumnado debería saber contestar tras el tema. | Comprobar comprensión antes de examen o práctica. |
| Errores frecuentes | Malentendidos típicos, señales de detección e intervención docente. | Anticipar problemas y corregirlos a tiempo. |
| Ejemplos y contraejemplos | Banco de ejemplos correctos, contraejemplos y casos límite por concepto. | Explicar mejor, corregir respuestas y detectar comprensión superficial. |
| Ticket de salida | 3-5 preguntas rápidas de cierre con respuesta esperada, señal OK/KO y acción docente. | Saber si conviene avanzar, repasar o reforzar. |
| Banco de analogías | Analogías útiles, analogías peligrosas y límites de uso. | Explicar conceptos difíciles sin deformarlos. |
| Matriz de competencias | Relación entre resultados de aprendizaje, actividades, evidencias y criterios. | Alinear enseñanza, práctica y evaluación con criterios observables. |
| Grafo conceptual | Mapa de conceptos del tema y grafo global del curso, con HTML y GEXF para Gephi. | Ver relaciones, prerrequisitos y conexiones no lineales. |
| Laboratorio | Actividad completa diseñada desde cero, con enunciado, entregables, solución y criterios. | Llevar el tema a una práctica profunda. |
| Pack de prácticas | Laboratorios o prácticas para varios temas de una vez. | Preparar una tanda completa de trabajo aplicado. |
| Ejercicios | Tests de opción única, preguntas abiertas, problemas guiados y ejercicios de código. | Evaluar teoría, práctica y aplicación graduada. |
| Banco Moodle | Exportación de preguntas para Moodle. | Pasar parte de la evaluación a un LMS. |
| Foro/FAQ | Respuestas a dudas del alumnado con citas verificables. | Responder preguntas sin perder trazabilidad. |
| Rúbrica | Tabla con pesos, criterios atómicos y evidencias observables. | Corregir de forma más determinista y transparente. |
| Evaluación de entregas | Informe de valoración de una práctica, PDF o texto de alumno, con nota 0-100. | Corregir entregas usando rúbrica existente o criterios provisionales. |
| Calendario | Planificación de sesiones y exportación ICS. | Conectar temas con fechas de clase. |
| Exportaciones | HTML navegable, Markdown, LaTeX, PDF, DOCX, Moodle e ICS. | Revisar, compartir o publicar materiales. |
| Visor RAG | HTML local del índice con fuentes, chunks, figuras, referencias, linaje y estado de vectorización. | Auditar si el temario está bien partido, si las figuras son recuperables para creación y si todo se puede revisar visualmente. |
| Auditoría | Informe de cobertura, citas, dificultad, tokens, coste local y OK/KO. | Saber si los materiales son suficientes y verificables. |

---

## Requisitos

| Herramienta | Versión recomendada |
|---|---|
| Pi | Última versión estable de [pi.dev](https://pi.dev) |
| Node.js | 22.x LTS |
| pnpm | 10.33.x |
| RAM | 8 GB mínimo |
| Disco | 3 GB libres para dependencias, modelos locales e índices |

Teacher está preparado para Linux y macOS. Windows todavía no está probado; no
lo marcamos como plataforma soportada hasta pasar instalación, CLI, Pi package,
binarios nativos y exportaciones en un entorno Windows real.

Node 20 ya no se considera runtime soportado para Teacher. Node 24 se podrá
certificar después de validar los binarios nativos de SQLite, OCR y análisis de
código; para la publicación inicial usamos Node 22.x LTS como contrato estable.

Para exportar a PDF, DOCX o LaTeX pueden hacer falta herramientas externas como
Pandoc, LaTeX o LibreOffice. Markdown, JSON y HTML funcionan sin ellas.

---

## Instalación

**¿Primera vez y no usas un entorno de desarrollo a diario?** Sigue la guía
desde cero (Node 22 con nvm, PATH, setup y primera asignatura) en la web de
producto:
[Instalar](https://teacher.686f6c61.dev/instalar.html),
o en [docs/guides/primer-uso.md](docs/guides/primer-uso.md).

### Opción A: Pi package

Pi packages se ejecutan con permisos completos del usuario. Instala teacher
desde el paquete oficial y revisa la guía de seguridad/distribución antes de
publicarlo o instalar forks: [docs/guides/pi-dev.md](docs/guides/pi-dev.md).

```bash
pi install npm:@uni-686f6c61/teacher
```

Después reinicia Pi o ejecuta:

```text
/reload
```

Comprueba que aparece el paquete:

```bash
pi list
```

Primeros comandos dentro de Pi:

```text
/teacher
/teacher:setup
/teacher:onboard --asignatura-id curso-101 --asignatura-nombre "Asignatura Demo"
/teacher:ingest --origen ~/Temario-Curso --asignatura-id curso-101
/teacher:status
```

Portada docente opcional para HTML y materiales exportados:

```text
/teacher:onboard --asignatura-id curso-101 --asignatura-nombre "Asignatura Demo" \
  --institucion "Universidad Demo" --docente "Dra. Ada Lovelace" --materia "Historia Contemporánea"
```

Si no configuras estos campos, no se muestra institución, docente ni materia, y
Teacher no usa la marca técnica `686f6c61/teacher-cli` como sustituto en la
portada de los materiales.

### Opción B: instalador desde GitHub

Si quieres instalar teacher en otro ordenador desde GitHub:

**Comando exacto para instalar todo de corrido si el repo es público:**

```bash
curl -fsSL https://raw.githubusercontent.com/686f6c61/teacher-cli/main/install-from-github.sh | bash -s -- --yes
```

Es el comando que debes copiar tal cual. Instala teacher, compila, crea el
comando `teacher`, instala Pi si falta y registra el paquete en Pi.

**Si el repo sigue privado, el `curl` público de arriba devuelve 404. Usa este
comando autenticado con GitHub CLI:**

```bash
gh auth login
gh auth setup-git
gh api -H "Accept: application/vnd.github.raw" \
  "repos/686f6c61/teacher-cli/contents/install-from-github.sh?ref=main" \
  | bash -s -- --yes
```

Alternativa con token si no quieres usar `gh`:

```bash
GITHUB_TOKEN=<token-con-acceso-al-repo> bash -c 'curl -fsSL \
  -H "Authorization: Bearer $GITHUB_TOKEN" \
  -H "Accept: application/vnd.github.raw" \
  "https://api.github.com/repos/686f6c61/teacher-cli/contents/install-from-github.sh?ref=main" \
  | bash -s -- --yes'
```

El instalador clona o actualiza el repositorio en `~/.local/share/teacher-cli`,
verifica Node 22.x LTS, instala dependencias, recompila binarios nativos,
construye el workspace, crea `~/.local/bin/teacher` y registra
`packages/teacher` en Pi. Si Pi no está instalado, pregunta antes de instalarlo
con el instalador oficial de `https://pi.dev/install.sh`; para aceptar
automáticamente esa pregunta, añade `--yes` al final del comando.

Después de instalar, hay dos formas de arrancar:

```bash
# Terminal normal
teacher
```

```text
# Dentro de Pi
/reload
/teacher
```

Si acabas de instalar y tu terminal todavía dice `teacher: command not found` o
`pi: command not found`, abre una terminal nueva. También puedes activar el PATH
en la sesión actual:

```bash
export PATH="$HOME/.local/bin:$PATH"
export PATH="$HOME/.npm-global/bin:$PATH"
teacher
pi
```

La primera línea suele activar `teacher`; la segunda suele activar `pi` cuando
lo ha instalado `pi.dev`.

Si ya tienes el repositorio clonado y estás auditando una release local:

```bash
git clone https://github.com/686f6c61/teacher.git
cd teacher-cli
corepack enable
pnpm install --frozen-lockfile
pnpm build
pi install ./packages/teacher
```

Pi cargará la extensión declarada en `packages/teacher/package.json`.

### Opción C: CLI avanzado

```bash
npm install -g @uni-686f6c61/teacher
teacher
```

El CLI directo usa el mismo motor que los slash commands de Pi. Al ejecutar
`teacher` se abre un menú guiado. También acepta comandos directos para
automatizaciones, CI o usuarios técnicos.

### Opción D: adaptador local legacy

```bash
./install-local.sh
```

Esto copia un adaptador en `~/.pi/agent/extensions/`. Se mantiene para
desarrollo local, pero la distribución pública recomendada es `pi install`.

---

## Primer uso guiado en Pi

La forma más cómoda es empezar con el comando de ayuda:

```text
/teacher
```

Para una asignatura nueva, sigue este orden:

1. `/teacher:setup` configura proveedor y modelo.
2. `/teacher:onboard` crea o selecciona una asignatura.
3. `/teacher:ingest` ingiere el temario desde documentos, URLs o carpeta.
4. `/teacher:status` comprueba credenciales e índice.
5. `/teacher:reindex` vectoriza si quedan fragmentos pendientes.
6. Genera un primer material o un pack completo.

Si trabajas con el menú guiado, abre `teacher` y escribe `configurador`. El
asistente permite elegir “todo”, “clase completa”,
“evaluación y repaso”, “prácticas y laboratorios”, “relaciones y cobertura” o
una selección manual como `1-5,8,12`.

Ejemplo:

```text
/teacher:setup
/teacher:onboard --asignatura-id curso-101 --asignatura-nombre "Asignatura Demo"
/teacher:ingest --origen ~/Temario-Curso --asignatura-id curso-101
/teacher:status
/teacher:reindex --asignatura-id curso-101 --batch-size 64
/teacher:preparar-tema "Tema 1" --html --output-dir out/guiones
/teacher:generar-vocabulario "Tema 1" --html --output-dir out/vocabulario
/teacher:introductor-tema "Tema 1" --html --output-dir out/introductores
/teacher:caso "Tema 1" --html --output-dir out/casos
/teacher:diapositivas "Tema 1" --html --output-dir out/diapositivas
/teacher:ficha-actividad "Tema 1" --html --output-dir out/fichas
/teacher:preguntas-dinamizar "Tema 1" --html --output-dir out/dinamizacion
/teacher:simulador "Tema 1" --html --output-dir out/simuladores
/teacher:errores-frecuentes "Tema 1" --html --output-dir out/errores
/teacher:ejemplos-contraejemplos "Tema 1" --html --output-dir out/ejemplos
/teacher:ticket-salida "Tema 1" --html --output-dir out/tickets
/teacher:banco-analogias "Tema 1" --html --output-dir out/analogias
/teacher:matriz-competencias "Tema 1" --html --output-dir out/competencias
/teacher:generar --asignatura-id curso-101 --tema-filtro "Tema 1" --num-ejercicios 10 --output-dir out/ejercicios
/teacher:generar-laboratorio "Tema 1" --asignatura-id curso-101 --output-dir out/lab-01
/teacher:visor-rag --asignatura-id curso-101 --output-dir out/visor-rag
/teacher:export-html out --output-path out/index.html
```

Puedes cambiar la portada después sin editar YAML:

```text
teacher
teacher> portada
```

O, si prefieres comandos directos:

```text
/teacher:config --clave institucion --valor "Universidad Demo"
/teacher:config --clave docente --valor "Dra. Ada Lovelace"
/teacher:config --clave materia --valor "Historia Contemporánea"
```

Puedes cambiar el idioma de salida igual de fácil:

```text
teacher
teacher> idioma
```

O por comando directo:

```text
/teacher:config --clave idioma-salida --valor en
/teacher:config --clave idioma-salida --valor es
```

La salida nueva se redacta en el idioma elegido. Las citas literales del
temario no se traducen, porque esa literalidad es lo que permite auditar que el
material no alucina.

Guía completa para usuarios no técnicos:
[docs/guides/primer-uso.md](docs/guides/primer-uso.md).

Guía de instalación y distribución en Pi:
[docs/guides/pi-dev.md](docs/guides/pi-dev.md).

Referencia rápida de instalación:
[docs/guides/quickstart-local.md](docs/guides/quickstart-local.md).

Notas de la release actual:
[docs/releases/v0.6.0.md](docs/releases/v0.6.0.md).

---

## Proveedores y claves

El asistente `/teacher:setup` guarda la configuración global en:

- `~/.config/teacher-cli/profile.yml`
- `~/.config/teacher-cli/credentials.env`

Las claves nunca deben ir en `course.config.yml` ni en Git.

Proveedores soportados:

| Proveedor | Variable de entorno | Notas |
|---|---|---|
| NaN | `NAN_API_KEY` | OpenAI-compatible. Base URL por defecto: `https://api.nan.builders/v1`. Lista solo modelos multimodales `qwen3.6` y `gemma4`. |
| Anthropic | `ANTHROPIC_API_KEY` | Modelos Claude disponibles para tu cuenta. |
| OpenAI | `OPENAI_API_KEY` | Modelos OpenAI disponibles para tu cuenta. |
| Google Gemini | `GOOGLE_API_KEY` | `GEMINI_API_KEY` se acepta como fallback en drivers antiguos, pero la variable canónica es `GOOGLE_API_KEY`. |
| Ollama Cloud | `OLLAMA_API_KEY` | Modelos cloud de tu cuenta. |
| OpenRouter | `OPENROUTER_API_KEY` | Modelos enrutados por OpenRouter. |

NaN y otros servidores compatibles con OpenAI se configuran mediante `base_url`,
modelo y variable de entorno. En NaN, teacher desactiva el thinking por defecto
en generaciones largas para evitar que el razonamiento interno contamine los
materiales docentes.

Más detalle:
[docs/profiles.md](docs/profiles.md).

Guía de privacidad y tratamiento de datos (RGPD):
[docs/privacidad.md](docs/privacidad.md).

---

## Comandos principales

```text
/teacher
/teacher:status
/teacher:generar --asignatura-id curso-101 --tema-filtro "Tema 1" --num-ejercicios 10 --output-dir out/ejercicios
/teacher:grafo-conceptual "Tema 1" --html --interactivo --gexf --output-dir out/grafos
/teacher:grafo-curso --html --interactivo --gexf --output-dir out/grafo-curso
/teacher:visor-rag --asignatura-id curso-101 --output-dir out/visor-rag
/teacher:export-html out --output-path out/index.html
```

Tabla completa:
[packages/teacher/docs/commands.md](packages/teacher/docs/commands.md).

Utilidades de operativa:

```bash
teacher doctor                 # diagnostica el entorno con remedios (--json para automatizar)
teacher config --check         # valida course.config.yml sin modificarlo
teacher config --clave perfil --valor nan
teacher completions bash       # autocompletado de shell (también zsh)
teacher setup --proveedor nan --modelo qwen3.6   # configurar sin asistente; la clave va en su variable de entorno
```

La ingesta de una carpeta **omite** directorios ocultos (p. ej. `.git`,
`.claude`) y basura habitual (`node_modules`, `dist`, …) para no mezclar el
temario con configuración de herramientas.

Flags útiles en la generación de materiales: `--require-llm` (falla en vez
de degradar a plantilla determinista), `--timeout-ms <n>` (amplía el tiempo
de espera del modelo; el defecto de 60 s puede quedarse corto con modelos en
cloud) y `--output-dir` / `--salida` para guardar el material en disco.

Si usas `teacher`, tienes un menú guiado con atajos: `estado`, `configurar`,
`idioma`, `portada`, `configurador`, `todo`, `clase`, `temas`, `calendario`,
`rúbrica`, `lab`, `prácticas`, `ejercicios`, `preguntar`, `preparar`,
`vocabulario`, `biblio`, `actualizar`, `menú` y `salir`.

Al abrir `teacher`, el CLI comprueba si hay una release nueva. Si existe, pide
confirmación para instalarla y al terminar solicita reiniciar `teacher`. Puedes
forzarlo en cualquier momento con:

```bash
teacher update
teacher update --yes
```

Si el repositorio sigue privado durante pruebas internas, define
`GITHUB_TOKEN` o `GH_TOKEN` con permisos de lectura del repo. Sin token, GitHub
responde 404 aunque la release exista.

---

## Dónde guarda los datos

- Configuración global: `~/.config/teacher-cli/`.
- Configuración de la asignatura actual: `course.config.yml`.
- Índices locales: `data/asignaturas/<asignatura-id>/store.db`.
- Artefactos generados: la carpeta que indiques con `--output-dir`.

Puedes copiar un `store.db` existente con el menú guiado si ya indexaste una
asignatura en otro ordenador.

---

## Ingesta, vectorización y citas

En lenguaje normal: Teacher no “lee un PDF y se lo inventa todo”. Primero
convierte el temario en fragmentos pequeños, cada uno con su procedencia:
documento, tema, página y bloque. Después calcula una huella matemática de esos
fragmentos para poder encontrar los más relevantes cuando le pides un guion, un
laboratorio o una corrección. Esa huella se llama vector o embedding; no se
muestra al profesor, pero ayuda a recuperar la parte correcta del temario.

Teacher separa dos pasos para que el proceso sea auditable:

1. **Ingesta**: lee documentos, carpetas o URLs, extrae texto por páginas cuando
   el formato lo permite, crea fragmentos del temario y guarda tema, página,
   bloque y fuente en SQLite.
2. **Vectorización**: calcula embeddings de esos fragmentos para activar la
   búsqueda semántica y el RAG citado.

Formatos de ingesta local: PDF digital o escaneado con OCR local, PPTX,
IPYNB, Markdown, TXT, HTML/HTM, JSON/JSONL/NDJSON, CSV/TSV, YAML/YML,
SRT/VTT, LaTeX `.tex` y código fuente TS/JS/Python/Rust/Go. Las URLs `http` y
`https` se aceptan si el contenido remoto es HTML, texto o subtítulos seguros.

Para PDFs digitales, Teacher usa `@llamaindex/liteparse` cuando está disponible
en la instalación. Es el motor que usa `pi-docparser` y aporta texto por página
con coordenadas de cada elemento textual. Si no está instalado o falla en una
plataforma concreta, Teacher cae automáticamente al parser histórico
`pdfjs-dist`, así la ingesta no se queda bloqueada. En PDFs con capa de texto,
el OCR se mantiene apagado: solo se activa como segundo paso si el documento
parece escaneado o si las páginas no contienen texto extraíble.

El OCR usa `pdfjs-dist` para renderizar páginas y `tesseract.js` en local para
leerlas. El rasterizador nativo `@napi-rs/canvas` se instala como dependencia
opcional y solo se carga en ese flujo. Cuando la lectura no alcanza suficiente
confianza, Teacher conserva el texto pero marca la página como revisable, en vez
de presentarla como cita perfecta.

En el índice, cada fragmento conserva metadatos de auditoría: parser usado,
página, bloque, y, cuando LiteParse lo permite, tamaño de página, número de
elementos textuales y una zona `bbox` aproximada del fragmento. Eso no sustituye
la cita visible para docentes, pero prepara el camino para referencias más
precisas a fórmulas, tablas, figuras y zonas del PDF.

Importante: “soportado” significa que Teacher puede convertir el documento a
texto verificable para el índice. PPTX se procesa hoy por conversión a PDF y
extracción de texto; las imágenes internas de diapositivas todavía no se
describen con visión en la ingesta principal. El pipeline multimodal existe en
la base técnica, pero no se anuncia como cobertura completa hasta quedar
cableado en `teacher ingest`.

En PDFs, Teacher trata las imágenes embebidas como entidades propias, sin usar
OCR sobre la página completa: detecta figuras, guarda página, zona visual
(`bbox`), hash y blob PNG en `data/asignaturas/<id>/imagenes`. Si hay un
proveedor multimodal configurado en `teacher setup`, además genera un chunk
`figure_caption` con una descripción contextualizada y citada por PDF/Tema y
página. Ese chunk se vectoriza como texto cuando hay embeddings activos, de modo
que el RAG puede recuperar figuras por significado, no solo por coincidencia
literal. Las capturas de reproductores de vídeo, logos, controles o navegación
sin contenido docente no se indexan: quedan inventariadas para auditoría, pero
no crean chunk ni embedding. Los glifos sueltos de fórmulas (`V`, `+`,
paréntesis, letras aisladas) se descartan antes de llamar a visión para no
convertir una fórmula en piezas individuales. Si no hay visión disponible, la
figura queda inventariada para auditoría y para una reingesta posterior con
visión.

Al elegir proveedor y modelo en `teacher setup`, Teacher no se limita a creer el
catálogo del servidor: hace una prueba real de lectura de fragmento/documento y
otra de imagen con una imagen mínima embebida. Si el modelo no supera ambas, el
resumen de configuración lo muestra como verificación fallida para no generar
material multimodal con una configuración que no sirve.

Una prueba real de la línea `0.3.x` con una asignatura universitaria validó este
comportamiento con 19 figuras únicas detectadas, 18 captions docentes creadas y
vectorizadas, 1 captura de vídeo omitida por no docente, 0 errores multimodales y
0 microglifos en la tabla de auditoría. La regla práctica es: una figura útil
entra con contexto; un elemento decorativo o una pieza suelta de fórmula no
contamina el RAG.

Robustez visual ya incorporada: timeouts duros por llamada multimodal y
reintentos con backoff para `429/5xx/timeout`. Pendiente para declarar la
ingesta de figuras “perfecta” en cualquier servidor: cola `retry-figures` para
reprocesar solo las figuras fallidas y un informe OK/KO por figura que se pueda
revisar desde HTML.

Las capturas de herramientas docentes sí entran si muestran contenido de
aprendizaje: software especializado, notebooks, IDEs, hojas de cálculo,
simuladores, datasets, histogramas, resultados, parámetros o evidencias de una
práctica. Si una captura muestra información académica interpretable, se indexa
aunque tenga limitaciones de lectura; esas limitaciones se anotan, pero no
convierten una figura útil en decorativa.

La vectorización usada por el CLI para el índice docente es local:
`Xenova/paraphrase-multilingual-MiniLM-L12-v2`, con vectores de `384`
dimensiones. Esto mantiene el `store.db` portable y evita mezclar índices con
dimensiones distintas cuando cambias de proveedor de generación.

Cómo funciona la recuperación (RAG) por dentro:

1. **Ventanas de embedding**: el modelo local solo "ve" 128 tokens por
   pasada; los fragmentos largos se trocean en ventanas con solape y se
   agrega su vector medio renormalizado, de modo que el final de cada
   fragmento también cuenta para la búsqueda semántica. Si vienes de una
   versión anterior, reindexa (`teacher reindex`) para beneficiarte.
2. **Vectores siempre normalizados**: la normalización se garantiza al
   insertar y al consultar, así el ranking por distancia equivale al
   coseno sin depender del backend de embeddings.
3. **Búsqueda híbrida**: la rama vectorial (sqlite-vec) se fusiona con la
   léxica (FTS5/BM25, con diacríticos normalizados para español). La
   fusión por defecto es min-max ponderada; existe RRF como opción,
   evaluada con corpus real en
   [docs/benchmarks/recuperacion-2026-06.md](docs/benchmarks/recuperacion-2026-06.md).
4. **Visor RAG**: `teacher visor-rag` crea un HTML local para revisar
   fuentes, chunks, páginas/bloques, figuras y vectores sin llamar al LLM.
   Sirve para comprobar si el índice está listo antes de pedir materiales.
4. **Trazabilidad**: cada material generado con LLM deja un side-car
   `<artefacto>.telemetria.json` (tokens, modelo, fecha) que `teacher
   cost` agrega. La degradación a plantilla determinista nunca es
   silenciosa: se avisa con el motivo y el Markdown queda marcado; con
   `--require-llm` el comando falla en vez de degradar.

NaN se usa como proveedor OpenAI-compatible para generación, visión y modelos
multimodales (`qwen3.6` y `gemma4`). Aunque la API de NaN publique embeddings de
`4096` dimensiones, ese backend remoto no está activado todavía para el índice
principal de teacher; si se añade en una versión futura, deberá requerir
reindexado explícito.

El backend local es un extra opcional en la distribución Pi: si quieres
vectorizar sin proveedor remoto, instala también `@huggingface/transformers@4.2.0`.
El estado del índice se revisa con:

```text
/teacher:status
```

Si ves fragmentos sin vectorizar:

```text
/teacher:reindex --asignatura-id curso-101 --batch-size 64
```

Cuando un material usa el temario, la salida para el docente debe mostrar una
referencia legible: tema, página y párrafo o bloque. El identificador técnico
del chunk se conserva en JSON para auditoría, pero no debe sustituir a la cita
docente.

---

## Calidad esperada de los artefactos

Un artefacto docente es aceptable si:

- Se entiende sin reconstruir el enunciado.
- Tiene solución, criterios de corrección o uso docente claro.
- Cita tema, página y párrafo/bloque cuando proceda.
- No copia laboratorios existentes: los usa solo como referencia de cobertura.
- Está graduado para alumnado universitario.
- Se puede exportar y revisar en HTML.

La guía de criterios y rúbrica OK/KO está en
[docs/guides/artefactos-docentes.md](docs/guides/artefactos-docentes.md).

---

## Estado de la release

Versión actual: `0.6.0`.

Validación local de la candidata de release:

- `pnpm lint`
- `pnpm typecheck`
- `pnpm build`
- `pnpm test`
- `pnpm audit --audit-level=moderate`
- `pnpm pack:release`
- instalación limpia desde tarballs en `/tmp`
- instalación limpia desde `install-from-github.sh` contra el commit de release
- ingesta real de una asignatura universitaria con figuras PDF, captions
  contextualizadas y vectorización RAG

Estado: OK en la auditoría local del 7 de junio de 2026 con Node.js 22.x LTS.

---

## Monorepo

| Paquete | Responsabilidad |
|---|---|
| `@uni-686f6c61/core` | Tipos, eventos, errores y utilidades compartidas. |
| `@uni-686f6c61/teacher` | CLI principal, menú guiado y workflows. |
| `@uni-686f6c61/teacher-kb` | Ingesta, chunking, SQLite, FTS y búsqueda. |
| `@uni-686f6c61/teacher-llm-router` | Drivers LLM y descubrimiento de modelos. |
| `@uni-686f6c61/teacher-embeddings-router` | Backends de embeddings. |
| `@uni-686f6c61/teacher-generation` | Ejercicios y bancos docentes. |
| `@uni-686f6c61/teacher-lab` | Laboratorios y prácticas. |
| `@uni-686f6c61/teacher-rubrics` | Rúbricas. |
| `@uni-686f6c61/teacher-correction` | Evaluación de entregas. |
| `@uni-686f6c61/teacher-forum` | Foro y FAQ citada. |
| `@uni-686f6c61/teacher-bibliography` | Bibliografía verificada. |
| `@uni-686f6c61/teacher-graph` | Grafos conceptuales y de curso. |
| `@uni-686f6c61/teacher-calendar` | Calendario e ICS. |
| `@uni-686f6c61/teacher-export` | Exportaciones. |
| `@uni-686f6c61/teacher-skins` | Verificadores de fórmulas, código y citas. |

---

## Estado del repositorio (0.6.0)

- **Producto**: CLI `teacher` + paquete Pi; sin portal SaaS en este monorepo.
- **Documentación pública**: solo guías de uso, perfiles, privacidad y releases
  ([docs/README.md](docs/README.md)). No se publican ADRs ni modelos de amenaza.
- **CI**: lint, typecheck, tests, cobertura crítica y `pnpm audit` (nivel high).
- **Web de marketing / guía visual**: rama
  [teacher.686f6c61.dev](https://teacher.686f6c61.dev) (HTML
  estático; no es el código del CLI).

## Contribuir

Lee [CONTRIBUTING.md](CONTRIBUTING.md) antes de abrir una PR. Si vas a tocar
comandos, proveedores, vectorización o artefactos docentes, empieza por la
[guía para mantenedores](docs/development.md).

- Documentación de producto: [docs/README.md](docs/README.md)
- Soporte y canales: [SUPPORT.md](SUPPORT.md)
- Publicar una release: [docs/RELEASING.md](docs/RELEASING.md)
- Código de conducta: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- Seguridad: [SECURITY.md](SECURITY.md)
- Historial de cambios: [CHANGELOG.md](CHANGELOG.md)

Licencia: [MIT](LICENSE).
