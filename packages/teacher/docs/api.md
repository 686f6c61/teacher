# Referencia De Comandos `teacher`

Paquete: `@uni-686f6c61/teacher` v0.4.0.

Esta página es la referencia pública del paquete umbrella. Para una tabla rápida
con ejemplos copiables, consulta [commands.md](./commands.md).

En terminal:

```bash
teacher <comando> [argumentos]
```

En Pi:

```text
/teacher:<comando> [argumentos]
```

Los nombres de argumentos se escriben en kebab-case para usuarios
(`--asignatura-id`) y el adaptador los transforma a camelCase internamente
(`asignaturaId`).

---

## Contrato De Salida

- Código `0`: operación completada.
- Código distinto de `0`: error con mensaje legible y acción sugerida cuando es
  posible.
- Las claves de API nunca se imprimen.
- Las salidas docentes usan referencias legibles: tema, página y párrafo/bloque
  cuando el PDF lo permite.
- Los JSON de artefactos conservan la traza técnica: chunks, fuentes,
  fragmentos, modelo y telemetría cuando existe.

---

## Plataforma

### `teacher setup`

Configura proveedor, modelo y credenciales.

```bash
teacher setup
```

Escribe:

- `~/.config/teacher-cli/profile.yml`
- `~/.config/teacher-cli/credentials.env`

### `teacher onboard`

Crea o actualiza la asignatura local.

```bash
teacher onboard --asignatura-id curso-101 --asignatura-nombre "Asignatura Demo"
```

Portada docente opcional para HTML:

```bash
teacher onboard --asignatura-id curso-101 --asignatura-nombre "Asignatura Demo" \
  --institucion "Universidad Demo" --docente "Dra. Ada Lovelace" --materia "Historia Contemporánea"
```

En el menú guiado también puedes escribir `portada` para cambiar estos datos con
preguntas paso a paso.

### `teacher status`

Comprueba paquetes, claves, asignatura activa e índice.

```bash
teacher status
```

### `teacher config`

Edita `course.config.yml` con validación.

```bash
teacher config --clave institucion --valor "Universidad Demo"
teacher config --clave docente --valor "Dra. Ada Lovelace"
teacher config --clave materia --valor "Historia Contemporánea"
```

---

## Ingesta y Curación

### `teacher ingest`

Ingiere PDFs, documentos o carpetas.

```bash
teacher ingest --origen ~/Temario-Curso --asignatura-id curso-101
```

### `teacher reindex`

Vectoriza los fragmentos pendientes sin perder el temario. Úsalo después de
`ingest` si `teacher status` muestra menos vectores que fragmentos.

```bash
teacher reindex --asignatura-id curso-101 --batch-size 64
```

### `teacher propose-topics`

Propone una taxonomía inicial.

```bash
teacher propose-topics
```

### `teacher review-topics`

Revisa, renombra o fusiona temas.

```bash
teacher review-topics
```

### `teacher gaps`

Detecta huecos de material o prerrequisitos.

```bash
teacher gaps
```

### `teacher verify-sources`

Comprueba fuentes y referencias del corpus.

```bash
teacher verify-sources
```

---

## Materiales Docentes

### `teacher preparar-tema`

Genera un guión docente verificado.

```bash
teacher preparar-tema "Tema 1" --html --output-dir out/guiones
```

### `teacher generar-vocabulario`

Genera un glosario con definiciones, ejemplos y referencias.

```bash
teacher generar-vocabulario "Tema 1" --html --output-dir out/vocabulario
```

### `teacher caso`

Genera un caso docente de actualidad para método del caso. Incluye narrativa,
dilema, evidencias, 4-6 preguntas abiertas, notas para el profesor, referencias
internas al temario y 5 referencias APA 7.

```bash
teacher caso "Tema 1" --html --output-dir out/casos
```

### `teacher introductor-tema`

Genera una introducción previa al tema. Explica de qué va, por qué importa,
propone un caso práctico del día a día y añade entre 1 y 5 lecturas de
autoridad para profundizar. Las URLs deben venir de lecturas sugeridas o fuentes
verificadas; si el modelo inventa enlaces, teacher rechaza la salida y usa
fallback determinista.

```bash
teacher introductor-tema "Tema 1" --html --output-dir out/introductores
```

### `teacher diapositivas`

Genera una secuencia de 10-12 diapositivas docentes con idea principal,
casos cercanos al día a día, ejemplo actual, bullets y notas para el profesor.
Si el temario contiene fórmulas, tablas, algoritmos, figuras o esquemas, los
incorpora como recursos de diapositiva y añade una diapositiva final de
síntesis.

```bash
teacher diapositivas "Tema 1" --html --output-dir out/diapositivas
```

### `teacher ficha-actividad`

Genera una ficha corta para el alumnado: propósito, contexto, instrucciones,
entregable, criterios de evaluación y tiempo sugerido.

```bash
teacher ficha-actividad "Tema 1" --html --output-dir out/fichas
```

### `teacher preguntas-dinamizar`

Genera preguntas orales para abrir, sostener y cerrar la clase conectando el
temario con situaciones actuales.

```bash
teacher preguntas-dinamizar "Tema 1" --html --output-dir out/dinamizacion
```

### `teacher simulador`

Genera 10 preguntas que el alumnado debería saber contestar tras estudiar el
tema, con guía de respuesta y criterios de autoevaluación.

```bash
teacher simulador "Tema 1" --html --output-dir out/simuladores
```

### `teacher errores-frecuentes`

Genera malentendidos típicos, señales de detección e intervenciones rápidas del
profesor para corregirlos en clase o tutoría.

```bash
teacher errores-frecuentes "Tema 1" --html --output-dir out/errores
```

### `teacher ejemplos-contraejemplos`

Genera un banco de ejemplos correctos, contraejemplos y casos límite por
concepto. Está pensado para explicar, corregir y detectar si el alumnado solo
ha memorizado etiquetas.

```bash
teacher ejemplos-contraejemplos "Tema 1" --html --output-dir out/ejemplos
```

### `teacher ticket-salida`

Genera 3-5 preguntas rápidas para cerrar clase. Incluye respuesta esperada,
señal OK/KO y acción docente según los resultados.

```bash
teacher ticket-salida "Tema 1" --html --output-dir out/tickets
```

### `teacher banco-analogias`

Genera analogías útiles, analogías peligrosas y límites de uso para explicar
conceptos difíciles sin deformarlos.

```bash
teacher banco-analogias "Tema 1" --html --output-dir out/analogias
```

### `teacher matriz-competencias`

Genera una matriz que alinea resultados de aprendizaje, actividades,
evidencias observables, criterios de evaluación, instrumentos y niveles.

```bash
teacher matriz-competencias "Tema 1" --html --output-dir out/competencias
```

### `teacher generar`

Genera ejercicios auditables.

```bash
teacher generar --asignatura-id curso-101 --tema-filtro "Tema 1" --num-ejercicios 10 --output-dir out/ejercicios
```

Si se generan 10 elementos por tema y categoría, la distribución esperada es 3
fáciles, 3 medios y 4 difíciles.

### `teacher generar-laboratorio`

Genera un laboratorio original y completo para un tema.

```bash
teacher generar-laboratorio "Tema 1" --asignatura-id curso-101 --output-dir out/lab-01
```

### `teacher generar-practica`

Genera prácticas/laboratorios para varios temas.

```bash
teacher generar-practica --asignatura-id curso-101 --temas "Tema 1,Tema 2" --output-dir out/practicas
```

---

## Bibliografía y Grafos

### `teacher bibliografia`

Busca libros, papers y recursos externos relacionados con el tema, verifica la
referencia y muestra el contexto interno usado.

```bash
teacher bibliografia "Tema 1"
```

### `teacher verificar-refs`

Verifica referencias en un fichero.

```bash
teacher verificar-refs out/bibliografia/tema-01.md
```

### `teacher grafo-conceptual`

Crea un mapa conceptual del tema. Puede guardar Markdown/Mermaid, HTML estático
revisable, HTML interactivo sin instalación y GEXF para Gephi.

```bash
teacher grafo-conceptual "Tema 1" --html --interactivo --gexf --output-dir out/grafos/tema-01
```

### `teacher grafo-curso`

Crea el grafo global denso del curso con temas, conceptos y relaciones
transversales. Puede exportarse también como HTML estático, HTML interactivo y
GEXF.

```bash
teacher grafo-curso --html --interactivo --gexf --output-dir out/grafos/curso
```

Para revisar grafos:

```bash
teacher export-html out/grafos --output-path out/grafos/index.html
```

---

## Evaluación

### `teacher foro`

Responde dudas de alumnos con citas verificables.

```bash
teacher foro --asignatura-id curso-101 --pregunta "¿Qué diferencia hay entre el concepto A y el concepto B?"
```

### `teacher rubrica`

Crea, lista, elimina o exporta rúbricas.

```bash
teacher rubrica --accion listar --asignatura-id curso-101
teacher rubrica --accion generar-asistida --asignatura-id curso-101
teacher rubrica --accion exportar-md --asignatura-id curso-101 --rubric-id r1
```

### `teacher evaluar`

Genera un informe de valoración de una entrega de alumno. Lo más cómodo es
pasar una carpeta de práctica: teacher intenta detectar entrega, actividad o
enunciado y rúbrica. Si hay rúbrica guardada, usa `--rubric-id`. Si la rúbrica
está en un fichero, usa `--rubrica-path`. Si no hay rúbrica, teacher crea
criterios provisionales en escala 0-100 y los guarda para que el informe sea
reproducible.

```bash
teacher evaluar practicas/ana-lab-01 --asignatura-id curso-101
teacher evaluar --asignatura-id curso-101 --rubric-id r1 --entrega-path ~/entregas/alumno.pdf
teacher evaluar --asignatura-id curso-101 --rubrica-path rubrica-lab-01.pdf --actividad-path enunciado.pdf --entrega-path ~/entregas/alumno.pdf
teacher evaluar --asignatura-id curso-101 --entrega-path ~/entregas/alumno.pdf --descripcion "Actividad aplicada del tema 1"
```

---

## Exportación y Calendario

### `teacher export-html`

Renderiza artefactos Markdown/Mermaid en HTML navegable.

```bash
teacher export-html out --output-path out/index.html
```

### `teacher exportar`

Convierte un artefacto JSON a Markdown o LaTeX.

```bash
teacher exportar --artefacto-path out/lab-01/lab-01.json --formato md
```

### `teacher visor-rag`

Crea un HTML local para auditar el índice RAG: fuentes, chunks,
páginas/bloques, figuras y estado de vectorización. No llama al LLM.

```bash
teacher visor-rag --asignatura-id curso-101 --output-dir out/visor-rag
```

### Exportaciones Específicas

```bash
teacher export-md <artefacto>
teacher export-latex <artefacto>
teacher export-pdf <artefacto>
teacher export-docx <artefacto>
teacher export-moodle "<tema>"
teacher export-ics <calendario>
```

PDF, DOCX y LaTeX pueden requerir herramientas externas.

### Calendario

```bash
teacher bind-calendar calendario.yml
teacher export-calendar
```

---

## Operativa

### `teacher cost`

Muestra tokens, llamadas, modelos y coste cuando hay tabla de precios
verificable.

```bash
teacher cost
```
