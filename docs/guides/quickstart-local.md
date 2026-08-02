# Quickstart Local

Guía corta para instalar, arrancar y comprobar `teacher` en una máquina local.
Para explicación paso a paso, usa [primer-uso.md](./primer-uso.md).

Plataformas preparadas: Linux y macOS. Windows todavía no está probado.

---

## 1. Instalar Desde El Repo

### Instalador Desde GitHub

Para instalar en otro ordenador sin preparar el repo a mano:

**Comando exacto para instalar todo de corrido si el repo es público:**

```bash
curl -fsSL https://raw.githubusercontent.com/686f6c61/teacher-cli/main/install-from-github.sh | bash -s -- --yes
```

Cópialo tal cual. Instala teacher, compila, crea el comando `teacher`, instala
Pi si falta y registra el paquete en Pi.

Si el repo sigue privado, el `curl` público de arriba devuelve 404. Usa este
comando autenticado con GitHub CLI:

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

El script instala en `~/.local/share/teacher-cli`, recompila dependencias nativas,
construye el workspace, prueba el CLI compilado, crea `~/.local/bin/teacher` y
registra el paquete en Pi. Si Pi no está instalado, te preguntará si quieres
instalarlo con el instalador oficial de `https://pi.dev/install.sh`. Para aceptar
automáticamente esa pregunta, añade `--yes` al final del comando.

### Arrancar Después De Instalar

Hay dos formas de usar teacher:

| Dónde estás | Qué escribes | Para qué sirve |
|---|---|---|
| Terminal normal | `teacher` | Abre el menú guiado de teacher. |
| Terminal normal | `teacher status` | Ejecuta un comando directo. |
| Dentro de Pi | `/teacher` | Abre la ayuda guiada dentro de Pi. |
| Dentro de Pi | `/teacher:status` | Ejecuta el comando desde Pi. |

Si acabas de instalar y la misma terminal dice `teacher: command not found` o
`pi: command not found`, abre una terminal nueva o ejecuta:

```bash
export PATH="$HOME/.local/bin:$PATH"
export PATH="$HOME/.npm-global/bin:$PATH"
```

Después:

```bash
teacher
pi
```

Y dentro de Pi:

```text
/reload
/teacher
```

### Instalación Manual

```bash
git clone https://github.com/686f6c61/teacher.git
cd teacher-cli
corepack enable
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @uni-686f6c61/teacher exec teacher --version
```

Salida esperada:

```text
686f6c61/teacher-cli v0.6.0
```

Abrir el menú guiado:

```bash
pnpm --filter @uni-686f6c61/teacher exec teacher
```

Si lo instalas globalmente desde una release local:

```bash
pnpm pack:release
npm install -g release/uni-686f6c61-teacher-0.6.0.tgz
teacher
```

---

## 2. Primer Flujo

Consola guiada:

```bash
teacher
```

Elige:

1. `[2]` Configurar proveedor y modelo.
2. `[3]` Crear o seleccionar una asignatura.
3. `[4]` Ingestar temario desde documentos o carpeta.
4. `[1]` Comprobar instalación, credenciales e índice.
5. `[6]` Ver todo lo que puede crear teacher.

Comandos equivalentes:

```bash
teacher setup
teacher onboard --asignatura-id curso-101 --asignatura-nombre "Asignatura Demo"
teacher ingest --origen ~/Temario-Curso --asignatura-id curso-101
teacher status
```

---

## 3. Generar Materiales

```bash
teacher preparar-tema "Tema 1" --html --output-dir out/guiones
teacher generar-vocabulario "Tema 1" --html --output-dir out/vocabulario
teacher bibliografia "Tema 1"
teacher grafo-conceptual "Tema 1" --html --interactivo --gexf --output-dir out/grafos
teacher generar-laboratorio "Tema 1" --asignatura-id curso-101 --output-dir out/lab-01
teacher generar --asignatura-id curso-101 --tema-filtro "Tema 1" --num-ejercicios 10 --output-dir out/ejercicios
teacher export-html out --output-path out/index.html
```

Para varios temas:

```bash
teacher generar-practica --asignatura-id curso-101 --temas "Tema 1,Tema 2,Tema 3" --output-dir out/practicas
teacher export-html out/practicas --output-path out/practicas/index.html
```

---

## 4. Comandos Disponibles

Teacher registra 44 comandos.

### Primeros Pasos

| Comando | Uso |
|---|---|
| `teacher setup` | Configura proveedor, modelo y credenciales. |
| `teacher onboard --asignatura-id <id> --asignatura-nombre <nombre>` | Crea la asignatura local. |
| `teacher ingest --origen <ruta> --asignatura-id <id>` | Ingiere documentos, URLs o carpetas. |
| `teacher status` | Comprueba paquetes, claves e índice. |
| `teacher config --clave <k> --valor <v>` | Edita `course.config.yml` de forma validada. |
| `teacher config --check` | Valida el YAML de la asignatura sin modificarlo. |
| `teacher idioma` | Cambia el idioma de salida de materiales nuevos: español o inglés. |

### Curación Del Temario

| Comando | Uso |
|---|---|
| `teacher reindex --asignatura-id <id> [--batch-size 64]` | Vectoriza fragmentos pendientes sin perder el temario. |
| `teacher propose-topics` | Propone una taxonomía inicial. |
| `teacher review-topics` | Revisa, renombra o fusiona temas. |
| `teacher gaps` | Detecta huecos de material o prerrequisitos. |
| `teacher verify-sources` | Comprueba fuentes y referencias. |

### Materiales Docentes

Para elegir sin memorizar comandos, abre `teacher` y escribe `configurador`.
Puedes seleccionar todos los paquetes, un paquete completo o artefactos sueltos
por números y rangos. El asistente también pregunta el idioma de salida de la
tanda.

| Comando | Uso |
|---|---|
| `teacher preparar-tema "<tema>"` | Genera un guion docente. |
| `teacher generar-vocabulario "<tema>"` | Genera glosario con referencias. |
| `teacher introductor-tema "<tema>" --html --output-dir out/introductores` | Genera una introducción previa con caso cotidiano y 1-5 lecturas de autoridad. |
| `teacher caso "<tema>" --html --output-dir out/casos` | Genera un caso docente de actualidad con 4-6 preguntas abiertas y 5 APA 7. |
| `teacher diapositivas "<tema>" --html --output-dir out/diapositivas` | Genera diapositivas con casos cercanos, notas, fórmulas/tablas si proceden y esquema final. |
| `teacher ficha-actividad "<tema>" --html --output-dir out/fichas` | Genera una ficha breve para el alumnado. |
| `teacher preguntas-dinamizar "<tema>" --html --output-dir out/dinamizacion` | Genera preguntas orales para activar conversación en clase. |
| `teacher simulador "<tema>" --html --output-dir out/simuladores` | Genera 10 preguntas que deberías saber contestar tras el tema. |
| `teacher errores-frecuentes "<tema>" --html --output-dir out/errores` | Genera malentendidos típicos y cómo corregirlos. |
| `teacher ejemplos-contraejemplos "<tema>" --html --output-dir out/ejemplos` | Genera ejemplos correctos, contraejemplos y casos límite. |
| `teacher ticket-salida "<tema>" --html --output-dir out/tickets` | Genera preguntas rápidas de cierre con lectura docente. |
| `teacher banco-analogias "<tema>" --html --output-dir out/analogias` | Genera analogías útiles, peligrosas y límites. |
| `teacher matriz-competencias "<tema>" --html --output-dir out/competencias` | Genera alineación entre competencias, evidencias y evaluación. |
| `teacher generar --asignatura-id <id> --num-ejercicios <n>` | Genera ejercicios auditables. |
| `teacher generar-laboratorio "<tema>" --asignatura-id <id>` | Genera un laboratorio de un tema. |
| `teacher generar-practica --asignatura-id <id> --temas "Tema 1,Tema 2"` | Genera pack de prácticas/laboratorios. |

### Bibliografía y Grafos

| Comando | Uso |
|---|---|
| `teacher bibliografia "<tema>"` | Busca y verifica bibliografía externa relacionada. |
| `teacher verificar-refs <archivo>` | Verifica referencias en un fichero. |
| `teacher grafo-conceptual "<tema>" --html --interactivo --gexf` | Crea el grafo del tema en Markdown/Mermaid, HTML estático revisable, HTML interactivo sin instalación y GEXF para Gephi. |
| `teacher grafo-curso --html --interactivo --gexf` | Crea el grafo global denso del curso con temas, conceptos, relaciones y exportación Gephi. |

### Evaluación

| Comando | Uso |
|---|---|
| `teacher foro --asignatura-id <id> --pregunta "<texto>"` | Responde una duda con citas. |
| `teacher rubrica --accion <crear\|listar\|eliminar\|generar-asistida\|exportar-md> --asignatura-id <id>` | Gestiona rúbricas. |
| `teacher evaluar <carpeta> [--asignatura-id <id>]` | Detecta entrega, actividad/rúbrica y genera un informe de valoración. |
| `teacher evaluar --asignatura-id <id> --entrega-path <ruta> [--rubric-id <id>\|--rubrica-path <ruta>\|--actividad-path <ruta>\|--descripcion "<texto>"]` | Evalúa indicando rutas manualmente. |

### Exportación y Calendario

| Comando | Uso |
|---|---|
| `teacher export-html <carpeta> --output-path <ruta>` | Crea un índice HTML navegable. |
| `teacher visor-rag [--asignatura-id <id>] --output-dir out/visor-rag` | Crea un visor local del índice RAG: chunks, figuras, páginas/bloques, vectores y linaje de cada figura. |
| `teacher exportar --artefacto-path <json> --formato <md\|latex>` | Exporta JSON a Markdown o LaTeX. |
| `teacher export-md <artefacto>` | Exporta a Markdown. |
| `teacher export-latex <artefacto>` | Exporta a LaTeX. |
| `teacher export-pdf <artefacto>` | Exporta a PDF. |
| `teacher export-docx <artefacto>` | Exporta a DOCX. |
| `teacher export-moodle "<tema>"` | Exporta banco Moodle. |
| `teacher bind-calendar <calendario>` | Vincula calendario y temas. |
| `teacher export-calendar` | Exporta calendario. |
| `teacher export-ics <calendario>` | Exporta iCal. |

### Operativa

| Comando | Uso |
|---|---|
| `teacher cost` | Muestra tokens, llamadas y coste local detectado. |

Usa `teacher help <comando>` para ver argumentos y ejemplos.

---

## 5. Proveedores

| Perfil | Cuándo usarlo | Clave principal |
|---|---|---|
| `nan` | NaN u otro endpoint OpenAI-compatible configurado como NaN. | `NAN_API_KEY` |
| `frontier` | Proveedores de máxima calidad por token. | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` o `GOOGLE_API_KEY` |
| `ollama` | Ollama Cloud. | `OLLAMA_API_KEY` |
| `hybrid` | Mezcla de proveedor frontier y Ollama Cloud. | Depende del perfil |

`teacher setup` descubre modelos online y guarda las claves en
`~/.config/teacher-cli/credentials.env` con permisos restrictivos.

---

## 6. Integración Con Pi

La distribución pública se hace como Pi package:

```bash
pi install npm:@uni-686f6c61/teacher
```

Para probar esta copia local antes de publicar:

```bash
pnpm build
pi install ./packages/teacher
```

Pi lee el manifest `pi.extensions` del paquete y registra `/teacher` y
`/teacher:*`. Si ya tenías Pi abierto, recarga:

```text
/reload
```

El adaptador legacy sigue disponible con `./install-local.sh`, pero solo para
desarrollo local. La vía pública debe ser `pi install`.

---

## 7. Resolver Problemas

| Síntoma | Solución |
|---|---|
| `teacher: command not found` | Abre una terminal nueva o ejecuta `export PATH="$HOME/.local/bin:$PATH"`. El instalador deja el comando en `~/.local/bin/teacher`. |
| `pi: command not found` después de instalar Pi | Abre una terminal nueva o ejecuta `export PATH="$HOME/.npm-global/bin:$PATH"`. |
| `pnpm: command not found` | Ejecuta `corepack enable`. |
| Error con binarios nativos | Ejecuta `pnpm run rebuild:native` y después `pnpm build`. |
| No aparecen comandos en Pi | Ejecuta `/reload` o `pi update --extensions`. |
| Falta API key | Ejecuta `teacher setup` y revisa `credentials.env`. |
| Ingesta crea 0 chunks | Revisa que la ruta contenga PDFs/documentos legibles y que no sean duplicados ya indexados. |
| Export PDF/DOCX falla | Instala Pandoc, LaTeX o LibreOffice, o usa HTML/Markdown. |
| Un comando tarda mucho | Las llamadas LLM largas pueden tardar minutos. En laboratorios/prácticas hay fallback determinista citado. |

---

## 8. Checks De Release Local

```bash
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm audit --audit-level=moderate
pnpm pack:release
```
