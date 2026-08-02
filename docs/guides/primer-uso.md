# Guía de Primer Uso

Esta guía está pensada para profesorado que quiere usar `teacher` sin pelearse
con la terminal. El objetivo es llegar desde cero hasta una asignatura indexada
y un primer pack de materiales revisable en navegador.

Si no usas terminal a diario, léela como una receta de cocina: cada bloque de
comando es una instrucción que puedes copiar, pegar y ejecutar. Cuando la guía
diga "ruta", se refiere a la ubicación de una carpeta o archivo en tu ordenador.
En macOS y Linux puedes arrastrar una carpeta al terminal para que se pegue la
ruta completa automáticamente.

Teacher no sustituye tu criterio docente. Su papel es hacer el trabajo pesado:
leer el temario, localizar evidencias, proponer materiales y dejar todo en
formatos revisables. Tú decides qué entra en clase, qué se ajusta al nivel del
grupo y qué necesita una vuelta más.

Si eres desarrollador y quieres tocar el código, empieza por
[docs/getting-started.md](../getting-started.md).

La guía está escrita para que puedas parar y volver sin perderte. Cada sección
contesta a una pregunta concreta: qué estoy preparando, qué tengo que escribir,
qué debería aparecer si todo va bien y qué hago si algo sale raro. No hace falta
leerla entera antes de empezar; puedes avanzar paso a paso y volver al índice
cuando el menú de `teacher` te pida una decisión.

![Flujo de primer uso de teacher](../assets/primer-uso-flujo.svg)

---

## 1. Qué Hace Teacher

Teacher convierte un temario en materiales docentes:

- Guiones de clase.
- Vocabulario.
- Bibliografía.
- Grafos conceptuales.
- Laboratorios y prácticas.
- Tests de opción única.
- Preguntas abiertas.
- Problemas guiados.
- Ejercicios de código.
- Rúbricas.
- Evaluaciones de entregas.
- Respuestas de foro.
- Exportaciones en Markdown, HTML, PDF, DOCX, LaTeX, Moodle e ICS.

Cuando usa el temario, debe indicar la referencia: tema, página y párrafo o
bloque si el PDF lo permite. El identificador de chunk queda en los JSON para
auditoría técnica, pero el material para el docente debe ser legible.

Vista general:

```mermaid
flowchart LR
  A["PDFs y documentos del temario"] --> B["Índice local de la asignatura"]
  B --> C["Materiales docentes"]
  C --> D["HTML, PDF, DOCX, Moodle o Markdown"]
  D --> E["Revisión del profesor"]
  E --> F["Clase, práctica o evaluación"]
```

La idea importante es que teacher trabaja con evidencias. No debería generar
una práctica, una pregunta de test o una explicación teórica como si saliera de
la nada: debe poder señalar de qué tema, página y bloque ha tomado la base. Esa
trazabilidad es lo que permite revisar el material sin tener que fiarse a ciegas
de un modelo de IA.

Piensa en teacher como un ayudante de preparación, no como una plataforma de
campus virtual. Su trabajo empieza antes de la clase: leer el temario, ordenar
conceptos, proponer actividades y dejarte una primera versión revisable. Después
puedes llevar ese material a Moodle, a un documento compartido, a PDF o a tu
propio formato de clase.

### Qué Sale De Cada Fase

| Fase | Qué produce | Cómo sabes que va bien |
|---|---|---|
| Configuración | Perfil de proveedor y modelo | `teacher status` muestra credenciales OK o te dice qué falta. |
| Asignatura | `course.config.yml` | El menú muestra la asignatura actual con su ID y nombre. |
| Ingesta | `store.db` con fragmentos del temario | El estado muestra fuentes, fragmentos, páginas y bloques. |
| Vectorización | Embeddings para búsqueda semántica | El estado muestra fragmentos vectorizados y dimensión. |
| Generación | JSON, Markdown y, si lo pides, HTML | Los artefactos tienen título, nivel, solución y referencias. |
| Exportación | HTML, PDF, DOCX, Moodle, LaTeX, ICS o visor RAG | Puedes abrir el resultado y revisarlo como docente. |

---

## 2. Antes De Empezar

Necesitas:

| Requisito | Cómo comprobarlo |
|---|---|
| Node.js 22.x LTS | `node --version` |
| pnpm 10 | `pnpm --version` |
| 8 GB RAM | Recomendado para ingesta y modelos locales |
| 3 GB libres | Dependencias, índices y artefactos |
| Una clave LLM | NaN, OpenAI, Anthropic, Google, Ollama Cloud u OpenRouter |

Plataformas: Teacher está preparado para Linux y macOS. Windows todavía no está
probado, así que no lo anunciamos como soportado hasta validarlo en una máquina
Windows real.

Teacher usa Node 22.x LTS como versión soportada. Node 20 queda fuera por fin de
vida útil, y Node 24 se certificará cuando pase la batería completa con
dependencias nativas.

Mini glosario para no técnicos:

| Palabra | Qué significa aquí |
|---|---|
| Terminal | Ventana donde escribes instrucciones de texto y pulsas Enter. |
| Comando | Una instrucción como `teacher status` o `teacher ingest`. |
| Ruta | Ubicación de una carpeta o archivo, por ejemplo `~/Temario-Curso`. |
| Índice | La memoria local que teacher crea a partir del temario. |
| Vectorizar | Preparar los fragmentos para buscar por significado, no solo por palabras exactas. |
| Artefacto | Un material generado: guion, test, laboratorio, rúbrica, HTML, etc. |
| Exportar | Convertir un artefacto a un formato cómodo de leer o entregar. |

Si usas Pi, la instalación pública será:

```bash
pi install npm:@uni-686f6c61/teacher
```

Después escribe `/teacher` dentro de Pi. Esa es la vía recomendada para
profesorado.

Si instalas desde el repositorio porque estás auditando o desarrollando:

```bash
git clone https://github.com/686f6c61/teacher.git
cd teacher-cli
corepack enable
pnpm install --frozen-lockfile
pnpm build
```

Para ejecutar desde el repo sin instalar globalmente:

```bash
pnpm --filter @uni-686f6c61/teacher exec teacher
```

Si ya lo tienes instalado como paquete global, basta con:

```bash
teacher
```

En Pi, los mismos pasos se invocan con prefijo `/teacher:*`, por ejemplo
`/teacher:setup`, `/teacher:ingest` o `/teacher:generar-laboratorio`.

Si estás usando la terminal normal, casi siempre escribirás `teacher ...`. Si
estás dentro de Pi, casi siempre escribirás `/teacher:...`. Son dos puertas de
entrada al mismo sistema. Para profesorado no técnico, el menú guiado `teacher`
suele ser más cómodo al principio porque enseña opciones numeradas y te
recomienda el siguiente paso.

Después del instalador desde GitHub, el comando de terminal queda en
`~/.local/bin/teacher`. Pi puede quedar en `~/.npm-global/bin/pi`, según el
instalador de `pi.dev`. Si acabas de instalar y la terminal todavía no encuentra
alguno de los dos comandos, abre una terminal nueva o ejecuta:

```bash
export PATH="$HOME/.local/bin:$PATH"
export PATH="$HOME/.npm-global/bin:$PATH"
```

Arranque mínimo en terminal:

```bash
teacher
```

Arranque dentro de Pi:

```bash
pi
```

Y después, ya dentro de Pi:

```text
/reload
/teacher
```

### Elegir La Entrada Correcta

| Estoy en... | Escribo... | Cuándo usarlo |
|---|---|---|
| Terminal normal | `teacher` | Primer uso, menú guiado, pruebas locales. |
| Terminal normal | `teacher status` | Comprobar rápidamente si todo está preparado. |
| Pi | `/teacher` | Ver propósito y comandos principales. |
| Pi | `/teacher:setup` | Configurar proveedor desde Pi. |
| Repo clonado | `pnpm --filter @uni-686f6c61/teacher exec teacher` | Cuando no has instalado el binario global. |

---

## 3. El Camino Más Fácil: Menú Guiado

Abre el menú:

```bash
teacher
```

Teacher mostrará un menú. No tienes que recordar comandos. Escribe solo el
número de la opción y pulsa Enter.

Flujo recomendado:

1. `2` Configurar proveedor y modelo.
2. `3` Crear o seleccionar una asignatura.
3. `4` Ingestar temario desde documentos o carpeta.
4. `1` Comprobar instalación, credenciales e índice.
5. Vectorizar si el estado indica que hay fragmentos pendientes.
6. `6` Elegir qué materiales crear, o `9` para más acciones guiadas.
7. Generar un primer material.

Si te equivocas y pegas una ruta en el lugar incorrecto, no pasa nada: el menú
vuelve a orientarte. Los comandos destructivos no se ejecutan sin intención
explícita.

El menú está pensado para que puedas usarlo como una conversación corta. Si no
sabes qué hacer, pulsa Enter para volver a verlo. Si tienes una carpeta de
documentos, puedes pegarla directamente y teacher intentará interpretarla como
temario. Si solo quieres confirmar que no has roto nada, escribe `1`: esa opción
no genera materiales, solo revisa instalación, credenciales e índice.

### Mapa De Decisiones Del Menú

| Si ves o necesitas... | Elige | Qué ocurre |
|---|---:|---|
| No sabes si está todo bien | `1` | Teacher revisa paquetes, claves, proveedor e índice. |
| Aún no has puesto API key | `2` | Te guía por proveedor, modelo y credenciales. |
| Cambiar de asignatura | `3` | Crea o actualiza `course.config.yml`. |
| Leer documentos desde cero | `4` | Crea o actualiza el índice de la asignatura. |
| Ya tienes un `store.db` | `5` | Lo importa como índice existente. |
| Elegir qué materiales crear | `6` o `configurador` | Muestra catálogo y abre selector de paquetes o artefactos concretos. |
| Crear prácticas de varios temas | `7` | Genera pack de prácticas/laboratorios. |
| Contestar una duda con citas | `8` | Busca en el temario y responde con referencias. |
| Idioma, portada, grafos, rúbricas, calendario, exportación o auditoría | `9` | Abre un submenú con más acciones navegables. |

El viaje completo sería este:

```mermaid
flowchart TD
  A["Abrir teacher"] --> B["Configurar proveedor y modelo"]
  B --> C["Crear o seleccionar asignatura"]
  C --> D["Ingestar documentos o carpeta"]
  D --> E["Comprobar estado"]
  E --> F{"¿Faltan vectores?"}
  F -- "Sí" --> G["Ejecutar reindex"]
  F -- "No" --> H["Crear materiales"]
  G --> H
  H --> I["Exportar a HTML"]
  I --> J["Revisar antes de clase"]
```

Si solo quieres probar sin pensar demasiado, quédate con esta secuencia: abrir
`teacher`, elegir `2`, luego `3`, luego `4`, luego `1` y finalmente `9`. El menú
te irá diciendo qué falta en cada momento.

---

## 4. Configurar Proveedor y Modelo

En el menú, elige:

```text
2
```

O ejecuta:

```bash
teacher setup
```

El asistente te pedirá:

1. Proveedor.
2. API key.
3. Modelo.
4. Carpeta raíz opcional para PDFs.
5. Si quieres guardar credenciales en disco.
6. Si quieres cifrado en reposo.

Las claves se guardan en:

```text
~/.config/teacher-cli/credentials.env
```

El perfil sin secretos se guarda en:

```text
~/.config/teacher-cli/profile.yml
```

Regla importante: no pegues claves en `course.config.yml`, en Markdown ni en
issues de GitHub.

Piensa en esta configuración como el enchufe que conecta teacher con el motor
de IA. El temario y los resultados siguen viviendo en tu equipo, pero las
generaciones pueden usar un proveedor externo si así lo decides. Si cambias de
proveedor más adelante, no tienes que volver a crear la asignatura: actualizas
el perfil y sigues trabajando.

Durante el primer uso, no intentes optimizar todos los parámetros. Lo importante
es que `setup` termine, que el modelo responda y que `status` pueda comprobar la
clave. Más adelante podrás cambiar proveedor, modelo, tokens o estrategia de
embeddings sin repetir todo el proceso de ingesta.

### Qué Contestar En Setup

| Pregunta del asistente | Respuesta recomendada en primer uso |
|---|---|
| Proveedor | El que tenga tu API key disponible. |
| Modelo | Uno multimodal o de chat potente si vas a generar materiales largos. |
| Guardar credenciales | Sí, si es tu ordenador personal o de trabajo protegido. |
| Carpeta raíz de PDFs | Déjala vacía si no lo tienes claro; puedes pegar rutas al ingestar. |
| Cifrado en reposo | Actívalo si manejas material sensible o entregas reales. |

### Proveedores Soportados

| Proveedor | Variable |
|---|---|
| NaN | `NAN_API_KEY` |
| Anthropic | `ANTHROPIC_API_KEY` |
| OpenAI | `OPENAI_API_KEY` |
| Google Gemini | `GOOGLE_API_KEY` |
| Ollama Cloud | `OLLAMA_API_KEY` |
| OpenRouter | `OPENROUTER_API_KEY` |

NaN usa por defecto `https://api.nan.builders/v1` y lista los modelos
multimodales `qwen3.6` y `gemma4`. Teacher desactiva el thinking de NaN en
generaciones largas para que el material final no mezcle razonamiento interno
con la respuesta visible.

---

## 5. Crear La Asignatura

En el menú, elige:

```text
3
```

O ejecuta:

```bash
teacher onboard --asignatura-id curso-101 --asignatura-nombre "Asignatura Demo"
```

Durante este paso Teacher también pregunta por tres datos de portada opcionales:
institución educativa, docente y materia visible. Si los dejas vacíos, no
aparecen en los HTML ni en los materiales exportados. La marca técnica del CLI
solo identifica la herramienta en terminal; no sustituye a la portada docente.

También puedes pasarlos por comando:

```bash
teacher onboard --asignatura-id curso-101 --asignatura-nombre "Asignatura Demo" \
  --institucion "Universidad Demo" --docente "Dra. Ada Lovelace" --materia "Historia Contemporánea"
```

Y cambiarlos después:

```bash
teacher
teacher> portada
```

Dentro del asistente, Enter conserva el valor actual y `-` borra un campo para
que no aparezca en los HTML. También puedes hacerlo con comandos directos:

```bash
teacher config --clave institucion --valor "Universidad Demo"
teacher config --clave docente --valor "Dra. Ada Lovelace"
teacher config --clave materia --valor "Historia Contemporánea"
```

### Idioma De Salida

Teacher puede redactar materiales nuevos en español o en inglés. En el menú,
escribe:

```text
idioma
```

Y elige `1` para español o `2` para English. También puedes hacerlo por comando:

```bash
teacher config --clave idioma-salida --valor en
teacher config --clave idioma-salida --valor es
```

Esto no traduce el temario ni las citas. Si el PDF está en español y pides
salida en inglés, el enunciado, la solución o la explicación se redactan en
inglés, pero el fragmento literal citado queda en español. Así el docente puede
comprobar que la cita aparece exactamente en el PDF.

El identificador (`curso-101`) debe ser corto, sin espacios y estable. Ejemplos:

- `CURSO-UNIVERSIDAD`
- `bd-2026`
- `programacion-1`

Esto crea o actualiza `course.config.yml` en la carpeta actual. Ese fichero no
contiene claves de API.

Una asignatura es el contenedor de trabajo. Puedes tener una para Inteligencia
Artificial, otra para Historia Contemporánea y otra para Programación. Lo
importante es no mezclar temarios distintos bajo el mismo identificador si luego
quieres que las citas y los materiales salgan ordenados.

El ID de asignatura es más importante de lo que parece. Teacher lo usa para
decidir dónde guarda el índice y qué materiales pertenecen a cada curso. Si
estás probando, usa un ID de prueba como `ia-demo`. Si ya vas en serio, usa un
ID estable como `ia-2026` o `historia-contemporanea-2026`.

### Ejemplos De IDs Buenos Y Malos

| Mejor | Evita |
|---|---|
| `historia-2026` | `Historia contemporánea de primero grupo A curso 2026` |
| `historia-1` | `historia nueva definitiva final` |
| `bd-avanzadas` | `bd/avanzadas` |
| `programacion-1` | `programación 1 con espacios` |

---

## 6. Ingestar El Temario

En el menú, elige:

```text
4
```

Pega o arrastra la carpeta de documentos al terminal.

Comando directo equivalente:

```bash
teacher ingest --origen ~/Temario-Curso --asignatura-id curso-101
```

Teacher:

- Lee documentos soportados, carpetas o URLs.
- Extrae texto por páginas.
- Crea fragmentos semánticos.
- Guarda referencias de tema, página y bloque.
- Detecta figuras embebidas en PDFs y las guarda con página y zona visual.
- Indexa en SQLite.
- Prepara búsqueda FTS.
- Omite carpetas ocultas (cualquier nombre que empiece por `.`, p. ej. `.git` o
  `.claude`) y basura habitual de herramientas (`node_modules`, `dist`, `data`,
  etc.), para no mezclar el temario con configuración de IDEs o scripts ajenos.

Formatos locales soportados: PDF digital o escaneado con OCR, PPTX, IPYNB,
Markdown, TXT, HTML/HTM, JSON/JSONL/NDJSON, CSV/TSV, YAML/YML, SRT/VTT, LaTeX
`.tex` y código fuente TS/JS/Python/Rust/Go. También puedes pegar URLs `http` o
`https` si devuelven HTML, texto o subtítulos seguros.

Aquí conviene una precisión: soportar ingesta significa que Teacher puede
convertir el origen en texto verificable para el índice. En PPTX, la versión
actual extrae el texto de las diapositivas mediante conversión a PDF; no debe
usarse todavía como promesa de comprensión visual completa de imágenes internas.

En PDFs, las figuras no se tratan como “ruido”: Teacher identifica imágenes
embebidas sin hacer OCR de toda la página, guarda su página, posición y hash, y
si tienes un proveedor multimodal configurado genera una descripción visual
contextualizada como chunk `figure_caption`. Eso permite que un grafo, un
diagrama o una captura con contenido del temario pueda alimentar después
guiones, ejercicios o laboratorios con referencia al documento original. Las
capturas de reproductores de vídeo, logos, controles o interfaces sin contenido
docente quedan inventariadas para revisión, pero no se vectorizan ni entran al
RAG. Los glifos sueltos de fórmulas, como letras aisladas, signos `+` o
paréntesis, se descartan antes de llamar a visión: una fórmula debe entrar como
texto o como imagen completa, no como piezas individuales. Cuando hay embeddings
activos, solo las descripciones docentes útiles se vectorizan para que el RAG
pueda encontrarlas por significado.

En una validación real de la línea `0.3.x`, Teacher detectó 19 figuras únicas, creó y
vectorizó 18 descripciones docentes, omitió 1 captura de vídeo por no aportar
contenido docente y dejó 0 microglifos en la tabla de auditoría. Si ves una tabla
de figuras, lo esperable es que describa diagramas, gráficas o capturas con valor
docente, no letras o signos sueltos de una fórmula.

La ingesta no crea todavía una "versión bonita" del documento. Crea una memoria
consultable del temario. Esa memoria permite que luego teacher encuentre el
trozo adecuado cuando le pides un guion, un laboratorio o una pregunta de test.
Por eso importa que el origen sea correcto y que el estado final diga que el
índice está OK.

```mermaid
flowchart LR
  A["Documentos del temario"] --> B["Texto separado por páginas si el formato lo permite"]
  B --> C["Fragmentos con tema, página y bloque"]
  C --> D["store.db de la asignatura"]
  D --> E["Vectorización"]
  E --> F["Búsqueda semántica con citas"]
```

Si `teacher status` muestra que hay fragmentos sin vectorizar, ejecuta:

```bash
teacher reindex --asignatura-id curso-101 --batch-size 64
```

Ese paso calcula embeddings y activa la búsqueda semántica.

El índice queda en:

```text
data/asignaturas/<asignatura-id>/store.db
```

Después comprueba:

```bash
teacher status
```

El estado debe decir que el índice de la asignatura está OK. También muestra
cuántos fragmentos hay, si están vectorizados, la dimensión del store y el
modelo de embeddings detectado.

Si el proceso termina muy rápido, no tiene por qué estar mal: puede que ya
hubiera documentos ingeridos y teacher los haya omitido por huella digital. En ese
caso fíjate en el resumen: archivos procesados, fuentes omitidas, fragmentos
creados y estado de vectorización.

La ingesta es el paso donde más conviene ir despacio. Si metes una carpeta
equivocada, teacher puede crear un índice correcto técnicamente pero inútil
docentemente. Antes de generar materiales, revisa que el resumen mencione los
documentos esperados y que el número de fragmentos tenga sentido para el tamaño
del temario.

### Cómo Preparar La Carpeta De Temario

| Recomendación | Por qué ayuda |
|---|---|
| Pon todos los documentos de la asignatura en una carpeta clara. | Reduce errores al pegar rutas. |
| Evita mezclar apuntes de otra asignatura. | Las generaciones no arrastran conceptos ajenos. |
| Mantén nombres de archivo con `Tema 1`, `Tema 2`, etc. | Teacher puede mostrar referencias más legibles. |
| Incluye laboratorios existentes solo si quieres que sean fuente documental. | Si quieres laboratorios nuevos, no los uses como base de diseño. |
| Comprueba `teacher status` después de ingestar. | Detecta índice vacío, falta de vectores o asignatura incorrecta. |

Si tu objetivo es crear laboratorios desde cero, no uses laboratorios antiguos
como el único material de referencia. Pueden servir para comparar cobertura,
pero el material nuevo debe apoyarse en la teoría del tema y en los objetivos
docentes que quieres trabajar.

---

## 7. Generar Un Primer Material

Para no empezar con una tanda enorme, prueba un tema.

También puedes abrir `teacher` y escribir `configurador`: permite elegir
“todo”, “clase completa”, “evaluación y repaso”, “prácticas y laboratorios”,
“relaciones y cobertura” o una selección manual como `1-5,8,12`.

```bash
teacher preparar-tema "Tema 1" --html --output-dir out/guiones
teacher generar-vocabulario "Tema 1" --html --output-dir out/vocabulario
teacher introductor-tema "Tema 1" --html --output-dir out/introductores
teacher diapositivas "Tema 1" --html --output-dir out/diapositivas
teacher ficha-actividad "Tema 1" --html --output-dir out/fichas
teacher preguntas-dinamizar "Tema 1" --html --output-dir out/dinamizacion
teacher simulador "Tema 1" --html --output-dir out/simuladores
teacher errores-frecuentes "Tema 1" --html --output-dir out/errores
teacher ejemplos-contraejemplos "Tema 1" --html --output-dir out/ejemplos
teacher ticket-salida "Tema 1" --html --output-dir out/tickets
teacher banco-analogias "Tema 1" --html --output-dir out/analogias
teacher matriz-competencias "Tema 1" --html --output-dir out/competencias
teacher generar-laboratorio "Tema 1" --asignatura-id curso-101 --output-dir out/lab-01
```

Un buen primer material debe ser útil aunque todavía no sea definitivo. Si un
guión docente te ayuda a ordenar una clase, si un vocabulario selecciona los
términos importantes y si un laboratorio tiene enunciado, entregables y solución
orientativa, teacher va por buen camino. Si sale genérico, hay que ajustar el
comando, el tema o la generación.

```mermaid
flowchart TB
  T["Tema del temario"] --> G["Guion docente"]
  T --> V["Vocabulario"]
  T --> D["Diapositivas"]
  T --> A["Ficha de actividad"]
  T --> S["Simulador"]
  T --> L["Laboratorio"]
  T --> E["Ejercicios por niveles"]
  T --> R["Rúbrica"]
  G --> H["HTML navegable"]
  V --> H
  L --> H
  E --> H
  R --> H
```

Para ver los resultados en navegador:

```bash
teacher export-html out --output-path out/index.html
```

Abre `out/index.html`.

Qué revisar:

- El título dice claramente el tema.
- El enunciado explica qué debe hacer el alumno.
- La solución o guía docente no es vaga.
- Las referencias se leen como tema, página y párrafo/bloque.
- No aparece texto técnico innecesario en el material del profesor.

No evalúes el primer material solo por si "suena bien". Míralo como si fueras a
usarlo mañana: ¿lo entiende un alumno sin que tú rellenes huecos?, ¿te ahorra
tiempo real como profesor?, ¿la solución ayuda a corregir?, ¿las citas permiten
volver al PDF sin buscar a mano? Si alguna respuesta es no, genera una nueva
versión más acotada o cambia de artefacto.

### Primera Revisión Rápida

| Pregunta | OK | KO |
|---|---|---|
| ¿El enunciado dice exactamente qué hay que entregar? | Entregables claros y verificables. | Pide "reflexionar" o "analizar" sin producto final. |
| ¿La dificultad encaja con universidad? | Exige aplicar, justificar o comparar. | Se queda en definiciones triviales. |
| ¿La solución sirve para corregir? | Da criterios, pasos y errores habituales. | Solo resume el tema. |
| ¿La cita es localizable? | Tema, página y párrafo/bloque. | Solo aparece un chunk técnico o una referencia vaga. |

---

## 8. Generar Ejercicios Por Niveles

Para un tema universitario, una tanda de 10 ejercicios por categoría debe
repartirse así:

- 3 fáciles: activación y comprensión básica universitaria.
- 3 medios: aplicación con decisiones justificadas.
- 4 difíciles: transferencia, análisis, diseño o depuración.

Comando:

```bash
teacher generar --asignatura-id curso-101 --tema-filtro "Tema 1" --num-ejercicios 10 --output-dir out/ejercicios-tema-1
```

Si no indicas tipos, teacher reparte entre:

- Tests de opción única.
- Preguntas abiertas.
- Problemas guiados.
- Ejercicios de código.

Cada ejercicio debe incluir solución y referencia al lugar del temario donde se
puede resolver.

Los niveles no significan "infantil, normal y difícil". Significan nivel
universitario progresivo. Un ejercicio fácil comprueba que se entiende una idea
del tema; uno medio obliga a aplicarla en un caso razonable; uno difícil pide
comparar, diseñar, depurar, justificar o transferir el concepto a una situación
nueva.

Una buena tanda mezcla situaciones cercanas al alumnado con rigor técnico. Por
ejemplo: una decisión profesional, una noticia actual, una tabla de datos, un
conflicto histórico, un caso clínico, una práctica de laboratorio o un problema
de aula. Lo cotidiano ayuda a entrar; la exigencia universitaria aparece en la
justificación, la solución y la evaluación.

### Qué Pedir Según El Nivel

| Nivel | Qué debe hacer el alumno | Ejemplo de exigencia |
|---|---|---|
| Fácil | Reconocer y explicar un concepto del tema. | Elegir la definición correcta y citar la página. |
| Medio | Aplicar el concepto a un caso concreto. | Construir una frontera de búsqueda o clasificar casos. |
| Difícil | Diseñar, comparar, depurar o justificar decisiones. | Proponer una heurística, analizar límites y defenderla con evidencias. |

---

## 9. Crear Un Pack De Prácticas

Para varios temas:

```bash
teacher generar-practica --asignatura-id curso-101 --temas "Tema 1,Tema 2,Tema 3" --output-dir out/practicas
teacher export-html out/practicas --output-path out/practicas/index.html
```

Los laboratorios existentes de una asignatura no deben copiarse. Sirven para
contrastar nivel y cobertura, pero el laboratorio propuesto debe diseñarse desde
cero a partir del tema.

En una práctica usable, el alumno debe entender tres cosas sin preguntar al
profesor: qué tiene que construir o responder, qué debe entregar y con qué
criterios se evaluará. La solución orientativa es para el docente; el enunciado
debe sostenerse por sí solo.

Cuando generes un pack grande, no lo revises como una lista infinita de
archivos. Abre el índice HTML y mira primero la cobertura: un laboratorio por
tema, variedad de niveles, entregables claros y referencias. Después entra en
dos o tres temas críticos y lee con calma. Si esos fallan, conviene regenerar
con instrucciones más concretas antes de revisar todo.

### Estructura Mínima De Una Práctica Buena

| Parte | Qué debe contener |
|---|---|
| Enunciado | Contexto, objetivo, tarea concreta y restricciones. |
| Entregables | Archivos, tablas, respuestas o capturas que el alumno debe entregar. |
| Recursos | Datos inline o archivos necesarios para no depender de material externo ambiguo. |
| Criterios | Qué se va a mirar y cuánto pesa. |
| Solución orientativa | Guía para corregir, errores habituales y referencia al temario. |

---

## 10. Rúbricas, Foro y Evaluación

Listar o crear rúbricas:

```bash
teacher rubrica --accion listar --asignatura-id curso-101
teacher rubrica --accion generar-asistida --asignatura-id curso-101
```

Una buena rúbrica tiene:

- Criterios técnicos.
- Criterios de realización y entrega.
- Criterios de comunicación o exposición.
- Pesos en porcentaje.
- Evidencias observables y penalizaciones claras.

Una rúbrica buena reduce interpretación. En vez de decir "calidad del trabajo",
conviene partirlo en criterios observables: corrección técnica, uso de
evidencias, completitud de la entrega, claridad de explicación, presentación o
defensa oral. Cada criterio debe poder mirarse en la entrega y puntuarse con una
decisión razonablemente determinista.

Si todavía no tienes una rúbrica oficial, teacher puede proponer una provisional.
Úsala como borrador de trabajo: revisa pesos, elimina criterios que no apliquen
y añade condiciones de entrega que sean propias de tu asignatura. La clave es
que un estudiante pueda leer la rúbrica antes de entregar y entender cómo
mejorar su trabajo.

Responder una duda de alumno:

```bash
teacher foro --asignatura-id curso-101 --pregunta "¿Qué diferencia hay entre el concepto A y el concepto B?"
```

Para evaluar entregas, lo más cómodo es que cada práctica de alumno esté en una
carpeta. Teacher intenta detectar dentro de esa carpeta el enunciado, la
rúbrica y la entrega. Si falta la rúbrica, propone criterios provisionales de 0
a 100; esto sirve para orientar, pero debe revisarse antes de convertirlo en
nota oficial.

```mermaid
flowchart TD
  C["Carpeta de la práctica"] --> D{"Teacher detecta documentos"}
  D --> E["Entrega del alumno"]
  D --> A["Actividad o enunciado"]
  D --> R{"¿Hay rúbrica?"}
  R -- "Sí" --> U["Usa la rúbrica detectada o guardada"]
  R -- "No" --> P["Genera criterios provisionales 0-100"]
  E --> I["Informe de valoración"]
  A --> I
  U --> I
  P --> I
```

Generar un informe de valoración de una entrega:

```bash
teacher evaluar practicas/ana-lab-01 --asignatura-id curso-101
```

Dentro de la carpeta, teacher busca nombres como `entrega`, `alumno`,
`submission`, `rubrica`, `criterios`, `actividad` o `enunciado`. Si no puede
distinguir la entrega, te pedirá que la indiques con `--entrega-path`.

Si prefieres indicar rutas manualmente:

```bash
teacher evaluar --asignatura-id curso-101 --rubrica-path rubrica-lab-01.pdf --actividad-path enunciado.pdf --entrega-path ~/entregas/alumno.pdf
```

Si todavía no tienes rúbrica:

```bash
teacher evaluar --asignatura-id curso-101 --entrega-path ~/entregas/alumno.pdf --descripcion "Actividad aplicada del tema 1"
```

En ese caso teacher crea criterios provisionales en escala 0-100, los guarda y
deja indicado en el informe que la nota debe revisarse antes de usarla como
calificación oficial.

El informe de evaluación debe separar tres cosas: qué ha hecho bien el alumno,
qué evidencia falta en la entrega y qué debe mejorar. Si el informe no cita la
entrega o no explica de dónde sale la puntuación, no lo uses como nota final:
regenera con una rúbrica más concreta o indica manualmente el enunciado y la
entrega.

---

## 11. Exportar

HTML navegable:

```bash
teacher export-html out --output-path out/index.html
```

Visor del índice RAG:

```bash
teacher visor-rag --output-dir out/visor-rag
```

Markdown/LaTeX desde JSON:

```bash
teacher exportar --artefacto-path out/lab-01/lab-01.json --formato md
teacher exportar --artefacto-path out/lab-01/lab-01.json --formato latex
```

Exportaciones específicas:

```bash
teacher export-md <artefacto>
teacher export-latex <artefacto>
teacher export-pdf <artefacto>
teacher export-docx <artefacto>
teacher export-moodle "<tema>"
teacher export-ics <calendario>
```

PDF, DOCX y LaTeX pueden requerir Pandoc, LaTeX o LibreOffice instalados.

Si dudas entre formatos, empieza por HTML. Es el más fácil de revisar en un
navegador, permite índices cómodos y evita pelearte con herramientas externas.
Cuando el contenido esté revisado, exporta a PDF, DOCX, Moodle o LaTeX según lo
que necesites entregar.

HTML es también el mejor formato para auditar una tanda grande. Permite navegar
por temas, comparar artefactos y detectar duplicados o materiales demasiado
genéricos. PDF y DOCX son buenos para compartir; HTML es mejor para revisar.

### Qué Formato Elegir

| Necesidad | Formato recomendado |
|---|---|
| Revisar muchos artefactos | HTML |
| Compartir con otros docentes | PDF o DOCX |
| Editar con calma | DOCX o Markdown |
| Subir preguntas a Moodle | Moodle XML |
| Incluir en apuntes técnicos | LaTeX o Markdown |
| Programar sesiones | ICS |

---

## 12. Si Algo No Cuadra

| Síntoma | Qué hacer |
|---|---|
| `teacher: command not found` | Abre una terminal nueva o ejecuta `export PATH="$HOME/.local/bin:$PATH"`. El instalador desde GitHub deja `teacher` en `~/.local/bin/teacher`. |
| `pi: command not found` | Abre una terminal nueva o ejecuta `export PATH="$HOME/.npm-global/bin:$PATH"`. |
| Falta una API key | Ejecuta `teacher setup` o revisa `~/.config/teacher-cli/credentials.env`. |
| El índice aparece vacío | Revisa la ruta de `teacher ingest --origen ...` y vuelve a ejecutar `teacher status`. |
| Los PDFs ya estaban ingeridos | Es normal que la ingesta omita fuentes existentes por fingerprint. |
| HTML no se abre bien | Regenera con `teacher export-html <carpeta> --output-path <carpeta>/index.html`. |
| PDF/DOCX falla | Comprueba Pandoc, LaTeX o LibreOffice. Usa HTML/Markdown mientras tanto. |
| Una cita parece mala | Ejecuta `teacher verify-sources` y revisa el JSON del artefacto. |
| Una generación tarda mucho | Los comandos con LLM pueden tardar varios minutos. Teacher debe terminar con salida o fallback citado. |
| Teacher no encuentra la entrega | Usa `teacher evaluar --entrega-path <archivo>` o renombra el archivo para que incluya `entrega`, `alumno` o `submission`. |
| El material parece demasiado genérico | Prueba con un tema más concreto, revisa que el índice esté vectorizado y genera de nuevo con más ejercicios o más contexto. |
| No sabes qué opción elegir en el menú | Pulsa Enter para ver el menú otra vez y elige `1` para comprobar estado. |
| El comando funciona pero no ves archivos | Añade `--output-dir out/<nombre>` o revisa la carpeta desde la que ejecutaste `teacher`. |
| Hay palabras raras como `chunk` en el material docente | Revisa si estás mirando JSON técnico; el Markdown/HTML para docentes debe mostrar tema, página y párrafo/bloque. |

---

## 13. Checklist Antes De Usarlo En Clase

- `teacher status` dice índice OK.
- Cada tema tiene al menos un material de preparación, aula y evaluación.
- Las referencias son legibles para el docente: tema, página y párrafo/bloque.
- Los ejercicios tienen niveles y solución.
- Los laboratorios tienen enunciado, entregables y criterios.
- Las rúbricas suman 100 %.
- `teacher export-html` genera un índice navegable.
- `teacher visor-rag` permite revisar chunks, figuras y vectorización antes de publicar.
- El material no contiene claves ni datos privados.
