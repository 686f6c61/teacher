# Tabla De Referencia Rápida - `teacher`

Versión CLI: `0.5.1`.

`teacher` no solo genera laboratorios. El catálogo registrado contiene 47
comandos para instalación, ingesta, curación del temario, generación de
materiales, bibliografía, grafos, evaluación, exportación y operativa.

En terminal se usan como `teacher <comando>`. En Pi se invocan con el prefijo
`/teacher:<comando>`.

---

## Ayuda

```bash
teacher help
teacher help generar
teacher help generar-practica
teacher help export-html
teacher help visor-rag
```

Abrir el menú guiado:

```bash
teacher
```

Dentro del menú puedes escribir `configurador` para elegir todos los
paquetes, un paquete docente o artefactos concretos por números/rangos.
También puedes escribir `idioma`, `portada`, `temas`, `calendario`, `rúbrica`,
`grafos`, `evaluar`, `exportar` o `auditar` para abrir asistentes guiados.

---

## Primeros Pasos

| Comando | Cuándo usarlo |
|---|---|
| `teacher setup` | Configurar proveedor, modelo y credenciales con el asistente. |
| `teacher setup --proveedor <id> --modelo <id>` | Configurar sin asistente (aulas, contenedores, scripts). La clave se lee de la variable de entorno del proveedor (por ejemplo `NAN_API_KEY`), nunca de un flag. |
| `teacher configurador` | Abrir el selector de paquetes y artefactos del menú guiado; si no puede preguntar paso a paso, muestra el catálogo. |
| `teacher onboard --asignatura-id <id> --asignatura-nombre <nombre> [--institucion <nombre>] [--docente <nombre>] [--materia <nombre>]` | Crear o seleccionar la asignatura local y, si quieres, su portada docente. |
| `teacher> portada` | Cambiar institución, docente y materia desde el menú guiado. |
| `teacher ingest --origen <ruta> --asignatura-id <id>` | Ingerir PDFs, documentos o carpetas. |
| `teacher status` | Ver paquetes, claves, asignatura activa e índice. |
| `teacher config` | Editar `course.config.yml` de forma validada. |
| `teacher idioma` | Cambiar el idioma de salida de nuevos materiales: español o inglés. |

---

## Curación Del Temario

| Comando | Cuándo usarlo |
|---|---|
| `teacher reindex --asignatura-id <id> [--batch-size 64]` | Vectorizar fragmentos pendientes sin perder el temario. |
| `teacher propose-topics` | Proponer una taxonomía inicial del corpus. |
| `teacher review-topics` | Revisar, renombrar o fusionar temas. |
| `teacher gaps` | Detectar huecos de material o prerrequisitos. |
| `teacher verify-sources` | Comprobar fuentes y referencias del corpus. |

---

## Materiales Docentes

| Comando | Cuándo usarlo |
|---|---|
| `teacher preparar-tema "<tema>" [--html] [--output-dir <dir>]` | Generar un guion docente verificado. |
| `teacher generar-vocabulario "<tema>" [--html] [--output-dir <dir>]` | Crear glosario con definiciones, ejemplos y referencias. |
| `teacher introductor-tema "<tema>" [--html] [--output-dir <dir>]` | Crear una introducción previa con explicación clara, caso cotidiano y 1-5 lecturas de autoridad. |
| `teacher caso "<tema>" [--html] [--output-dir <dir>]` | Crear un caso docente de actualidad, con método del caso, 4-6 preguntas abiertas y 5 referencias APA 7. |
| `teacher diapositivas "<tema>" [--html] [--output-dir <dir>]` | Crear diapositivas docentes con casos cercanos, ejemplos, fórmulas/tablas si proceden, notas y esquema final. |
| `teacher ficha-actividad "<tema>" [--html] [--output-dir <dir>]` | Crear una ficha breve para el alumnado con instrucciones, entregable y criterios. |
| `teacher preguntas-dinamizar "<tema>" [--html] [--output-dir <dir>]` | Crear preguntas del profesor al alumnado para dinamizar la clase. |
| `teacher simulador "<tema>" [--html] [--output-dir <dir>]` | Crear 10 preguntas que deberías saber contestar tras el tema. |
| `teacher errores-frecuentes "<tema>" [--html] [--output-dir <dir>]` | Crear malentendidos típicos, señales de alerta e intervenciones docentes. |
| `teacher ejemplos-contraejemplos "<tema>" [--html] [--output-dir <dir>]` | Crear ejemplos correctos, contraejemplos y casos límite por concepto. |
| `teacher ticket-salida "<tema>" [--html] [--output-dir <dir>]` | Crear un cierre rápido de clase con preguntas, respuesta esperada y acción docente. |
| `teacher banco-analogias "<tema>" [--html] [--output-dir <dir>]` | Crear analogías útiles, límites y analogías peligrosas para explicar conceptos difíciles. |
| `teacher matriz-competencias "<tema>" [--html] [--output-dir <dir>]` | Crear una matriz de resultados, actividades, evidencias y criterios evaluables. |
| `teacher generar --asignatura-id <id> --num-ejercicios <n> [--tema-filtro "<tema>"] [--output-dir <dir>]` | Generar ejercicios verificables con solución y citas. |
| `teacher generar-laboratorio "<tema>" --asignatura-id <id> [--output-dir <dir>]` | Crear un laboratorio completo y auditable. |
| `teacher generar-practica --asignatura-id <id> --temas "Tema 1,Tema 2" --output-dir <dir>` | Crear prácticas/laboratorios para varios temas. |

Notas:

- Si `generar` recibe 10 ejercicios por tema y categoría, el reparto esperado es
  3 fáciles, 3 medios y 4 difíciles.
- Los materiales por tema y los laboratorios usan fallback determinista citado
  si el proveedor LLM falla o no responde dentro del timeout. La degradación
  nunca es silenciosa: el aviso de consola incluye el motivo y el Markdown
  generado lleva una cabecera "generado en modo determinista". Con
  `--require-llm` el comando falla en vez de degradar.
- Los materiales visibles deben mostrar tema, página y párrafo/bloque cuando el
  PDF lo permite. Los chunks técnicos quedan para auditoría JSON.
- Si configuras `idiomaSalida: en`, Teacher redacta los materiales nuevos en
  inglés, pero mantiene cada fragmento literal citado en el idioma original del
  documento.

---

## Bibliografía y Mapas

| Comando | Cuándo usarlo |
|---|---|
| `teacher bibliografia "<tema>"` | Buscar libros y papers externos relacionados con el tema, verificarlos en APA y mostrar el contexto interno usado. |
| `teacher verificar-refs <archivo>` | Detectar citas mal formadas o no localizables. |
| `teacher grafo-conceptual "<tema>" --html --interactivo --gexf` | Crear un mapa del tema en Markdown/Mermaid, HTML estático revisable, HTML interactivo sin instalación y GEXF para Gephi. |
| `teacher grafo-curso --html --interactivo --gexf` | Visualizar el grafo denso del curso con prerrequisitos, conceptos, relaciones transversales y exportación Gephi. |

Para revisar grafos sin depender del visor Markdown del editor:

```bash
teacher export-html out/grafos --output-path out/grafos/index.html
```

El HTML estático es la vista principal para revisión docente: genera un SVG
jerárquico en blanco y negro y conserva el código Mermaid en un desplegable. El
HTML interactivo se abre como archivo local: incluye búsqueda, filtros por tipo
de relación y panel de detalle con referencias.

---

## Evaluación

| Comando | Cuándo usarlo |
|---|---|
| `teacher foro --asignatura-id <id> --pregunta "<texto>"` | Responder dudas de alumnos con citas verificables. |
| `teacher rubrica --accion <crear\|listar\|eliminar\|generar-asistida\|exportar-md> --asignatura-id <id>` | Gestionar rúbricas. |
| `teacher evaluar <carpeta> [--asignatura-id <id>]` | Detectar entrega, actividad y rúbrica de una práctica y generar el informe. |
| `teacher evaluar --asignatura-id <id> --entrega-path <ruta> [--rubric-id <id>\|--rubrica-path <ruta>\|--actividad-path <ruta>\|--descripcion "<texto>"]` | Generar un informe de valoración indicando rutas manualmente. |

Una rúbrica publicable debe tener criterios atómicos, pesos en porcentaje,
evidencias observables y penalizaciones deterministas.

---

## Exportación y Calendario

| Comando | Cuándo usarlo |
|---|---|
| `teacher export-html <artefacto\|carpeta\|id> --output-path <ruta>` | Renderizar artefactos Markdown/Mermaid en HTML navegable. |
| `teacher visor-rag [--asignatura-id <id>] --output-dir out/visor-rag` | Crear un HTML local para auditar chunks, figuras, referencias y vectores del índice RAG. |
| `teacher exportar --artefacto-path <json> --formato <md\|latex>` | Exportar artefactos JSON a Markdown o LaTeX. |
| `teacher export-md <artefacto>` | Exportar un artefacto a Markdown estable. |
| `teacher export-latex <artefacto>` | Exportar un artefacto a LaTeX compilable. |
| `teacher export-pdf <artefacto>` | Exportar un artefacto a PDF. |
| `teacher export-docx <artefacto>` | Exportar un artefacto a DOCX editable. |
| `teacher export-moodle "<tema>"` | Exportar banco de preguntas a Moodle. |
| `teacher bind-calendar <calendario>` | Vincular sesiones del calendario a temas. |
| `teacher export-calendar` | Exportar el calendario del curso. |
| `teacher export-ics <calendario>` | Exportar un calendario a fichero `.ics`. |

PDF, DOCX y LaTeX pueden requerir Pandoc, LaTeX o LibreOffice. HTML y Markdown
son la ruta más cómoda para revisión.

---

## Operativa

| Comando | Cuándo usarlo |
|---|---|
| `teacher cost` | Ver tokens, llamadas, modelos detectados y coste si hay tabla de precios verificable. |
| `teacher doctor [--json]` | Diagnosticar el entorno: binarios nativos, proveedor LLM con latencia real, herramientas de exportación, índice y permisos. Cada problema sale con su remedio. |
| `teacher update` / `teacher actualizar` | Comprobar GitHub Releases, instalar una versión nueva y reiniciar el CLI. |

---

## Flujo Recomendado

```bash
teacher setup
teacher onboard --asignatura-id curso-101 --asignatura-nombre "Asignatura Demo"
teacher config --clave institucion --valor "Universidad Demo"
teacher config --clave docente --valor "Dra. Ada Lovelace"
teacher config --clave materia --valor "Historia Contemporánea"
teacher ingest --origen ~/Temario-Curso --asignatura-id curso-101
teacher status
teacher preparar-tema "Tema 1" --html --output-dir out/guiones
teacher generar-vocabulario "Tema 1" --html --output-dir out/vocabulario
teacher introductor-tema "Tema 1" --html --output-dir out/introductores
teacher caso "Tema 1" --html --output-dir out/casos
teacher diapositivas "Tema 1" --html --output-dir out/diapositivas
teacher ficha-actividad "Tema 1" --html --output-dir out/fichas
teacher preguntas-dinamizar "Tema 1" --html --output-dir out/dinamizacion
teacher simulador "Tema 1" --html --output-dir out/simuladores
teacher errores-frecuentes "Tema 1" --html --output-dir out/errores
teacher ejemplos-contraejemplos "Tema 1" --html --output-dir out/ejemplos
teacher ticket-salida "Tema 1" --html --output-dir out/tickets
teacher banco-analogias "Tema 1" --html --output-dir out/analogias
teacher matriz-competencias "Tema 1" --html --output-dir out/competencias
teacher generar --asignatura-id curso-101 --tema-filtro "Tema 1" --num-ejercicios 10 --output-dir out/ejercicios
teacher generar-practica --asignatura-id curso-101 --temas "Tema 1,Tema 2" --output-dir out/practicas
teacher export-html out --output-path out/index.html
```
