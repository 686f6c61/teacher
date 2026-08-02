# Artefactos Docentes

Un artefacto docente es cualquier pieza que ayuda a preparar, impartir,
evaluar o mejorar una clase. La regla práctica es: si un profesor puede usarlo
antes, durante o después de una sesión, cuenta.

Teacher debe producir materiales útiles para docentes y alumnos, no solo texto
bonito. Todo artefacto apoyado en el temario debe incluir referencias legibles:
tema, página y párrafo o bloque cuando el PDF lo permite. El chunk técnico queda
en el JSON de auditoría.

Para usuarios no técnicos, la idea es esta:

| Necesidad docente | Artefactos recomendados |
|---|---|
| Preparar una clase | Guion docente, introductor, diapositivas, preguntas para dinamizar, banco de analogías, errores frecuentes. |
| Dar una tarea breve | Ficha de actividad, ticket de salida, preguntas abiertas, problemas guiados, ejercicios de código. |
| Hacer una práctica larga | Laboratorio, pack de prácticas, rúbrica, Moodle. |
| Revisar si el alumnado entendió | Simulador, ticket de salida, tests de opción única, preguntas abiertas, foro/FAQ. |
| Corregir una entrega | Rúbrica e informe de valoración con escala 0-100. |
| Entender relaciones del temario | Grafo conceptual por tema, grafo global del curso, bibliografía, matriz de competencias. |
| Revisar calidad antes de usar | Export HTML y auditoría OK/Revisar/KO. |

---

## Pack Recomendado Por Tema

Para una asignatura completa, cada tema debería tener:

No siempre hay que generarlo todo. En el menú guiado `teacher`, escribe
`configurador` para elegir todos los paquetes, un paquete concreto o una lista
manual de artefactos. El configurador también pregunta el idioma de salida para
esa tanda: español o inglés. Las citas literales se mantienen en el idioma
original del temario para conservar la verificación.

1. **Guion docente**: objetivos, secuencia de clase, preguntas de activación,
   ejemplos, errores frecuentes y cierre.
2. **Vocabulario**: términos importantes ordenados, definición breve, ejemplo
   y referencia si aparece en el temario.
3. **Bibliografía**: libros, papers o recursos externos relacionados, con
   formato APA y conexión clara con el contenido del tema.
4. **Introductor al tema**: lectura previa breve que explica de qué va el tema,
   por qué importa hoy, un caso cotidiano y 1-5 lecturas de autoridad para
   profundizar. Las lecturas deben salir de fuentes verificadas/curadas o de
   bibliografía/enlaces que aparezcan literalmente en el temario, sin catálogos
   específicos de una materia como ruta por defecto.
5. **Caso docente**: situación de actualidad para método del caso, con dilema,
   evidencias, 4-6 preguntas abiertas, notas docentes y referencias APA 7.
6. **Diapositivas**: secuencia de clase con idea principal, casos cercanos al
   día a día, ejemplos actuales, fórmulas/tablas/esquemas si proceden, bullets,
   notas para impartir y diapositiva final de síntesis.
7. **Ficha de actividad**: hoja breve para el alumnado con instrucciones,
   entregable, tiempo y criterios.
8. **Preguntas para dinamizar**: preguntas orales del profesor al alumnado,
   siempre conectadas con situaciones actuales.
9. **Simulador**: 10 preguntas que el alumnado debería saber contestar tras el
   tema, con guía de respuesta.
10. **Errores frecuentes**: malentendidos típicos, señales de detección e
   intervenciones rápidas del profesor.
11. **Ejemplos y contraejemplos**: ejemplos correctos, contraejemplos y casos
   límite por concepto, pensados para explicar y corregir.
12. **Ticket de salida**: 3-5 preguntas breves de cierre, respuesta esperada,
   señal OK/KO y acción docente.
13. **Banco de analogías**: analogías útiles, analogías peligrosas y límites
   explícitos para no deformar conceptos difíciles.
14. **Matriz de competencias**: resultados de aprendizaje, actividades,
   evidencias observables, criterios e instrumentos alineados.
15. **Grafo conceptual**: conceptos del tema y relaciones no lineales,
   incluyendo prerrequisitos.
16. **Banco de tests de opción única**: preguntas teóricas y prácticas, solución
   y lugar del temario donde se resuelven.
17. **Preguntas abiertas**: enunciado, respuesta modelo, criterios de corrección
   y referencia.
18. **Problemas guiados**: pasos de resolución, solución y errores habituales.
19. **Ejercicios de código**: enunciado, datos mínimos, tests o validación,
   solución orientativa y referencia.
20. **Laboratorio original**: actividad completa diseñada desde cero para el
   tema, con enunciado claro, materiales, entregables, solución y criterios.
21. **Rúbrica**: criterios técnicos, criterios de entrega y comunicación, pesos
    en porcentaje y tabla.
22. **Informe de valoración**: valoración de una entrega de alumno
    con nota, evidencias literales, feedback y rúbrica usada.
23. **FAQ/foro**: dudas probables del alumnado con respuesta citada.
24. **Export HTML**: índice navegable para revisar todo en navegador.
25. **Visor RAG**: revisión local de fuentes, chunks, figuras, referencias,
    linaje de creación/visionado y vectorización del índice.
26. **Auditoría**: cobertura, citas, dificultad, tokens, modelos y decisión OK/KO.

Además, el curso completo debería incluir:

- Grafo global de todos los temas.
- Calendario y exportación ICS.
- Banco Moodle.
- Informe de coste/tokens.

---

## Niveles De Dificultad

Para tandas de 10 elementos por tema y categoría:

- **3 fáciles**: comprensión y activación universitaria. No deben ser triviales
  de primaria; deben exigir leer el tema y usar vocabulario correcto.
- **3 medios**: aplicación con decisiones justificadas, comparación de métodos
  o resolución de un caso.
- **4 difíciles**: transferencia, diseño, depuración, análisis de límites o
  combinación de conceptos.

Los ejemplos deben ser cercanos cuando ayuden al aprendizaje: horarios, rutas,
juegos sencillos, recomendadores, formularios, sensores, datos de clase,
diagnóstico, planificación cotidiana o sistemas de decisión. Cercano no
significa simplista.

---

## Laboratorios Existentes

Si una asignatura ya trae un PDF de laboratorios, teacher no debe copiarlo ni
usarlo como plantilla principal.

Usos permitidos:

- **Referencia curricular**: detectar nivel, herramientas y estilo esperado.
- **Contraste de cobertura**: comprobar que el laboratorio nuevo no olvida
  competencias importantes.
- **Evitar duplicados**: medir solapamiento y marcar propuestas demasiado
  parecidas.

El artefacto entregado al profesor debe ser un `laboratorio_propuesto`, no un
`laboratorio_existente` reescrito.

---

## Requisitos Por Tipo

### Guion Docente

Debe permitir impartir una sesión:

- Objetivos de aprendizaje.
- Prerrequisitos.
- Secuencia por bloques.
- Preguntas para activar conocimientos.
- Ejemplos y contraejemplos.
- Puntos de pizarra.
- Cierre y comprobación final.
- Referencias al temario.
- Export HTML cuando se pida `--html`.

### Vocabulario

Debe parecer un glosario de estudio:

- Palabra o expresión.
- Definición breve.
- Ejemplo.
- Confusión habitual o contraejemplo si aporta valor.
- Referencia al tema si el término aparece en el temario.
- Sin referencia si el término es prerrequisito necesario pero no aparece en el
  PDF, marcándolo como ampliación o prerrequisito.
- Tabla final resumida.

No sirve un vocabulario hecho con frases de transición del PDF.

### Bibliografía

Debe buscar fuentes externas relacionadas con el contenido real del tema, no
limitarse a listar páginas internas.

Debe incluir:

- Tema y conceptos usados para buscar.
- Referencias APA verificadas.
- Tipo de fuente: libro, paper, recurso técnico o estándar.
- Por qué ayuda al docente o al alumno.
- Fuentes internas del temario usadas como contexto.

### Grafos

Un grafo útil no es una lista lineal.

Grafo por tema:

- Nodo central del tema.
- Conceptos relevantes.
- Relaciones entre conceptos.
- Prerrequisitos.
- Dependencias o aplicaciones.
- Referencias al temario.

Grafo global:

- Relaciona temas entre sí.
- Muestra prerrequisitos inter-tema.
- Conecta contenidos repetidos o reutilizados.
- Exporta Mermaid y HTML navegable.

### Tests De Opción Única

El título debe decir `opción única` si solo hay una respuesta correcta.

Cada pregunta necesita:

- Enunciado sobre contenido teórico o práctico del tema.
- Opciones plausibles.
- Una única opción correcta.
- Explicación de por qué es correcta.
- Referencia exacta al lugar del temario.

No son válidas preguntas sobre el propio sistema de citas, salvo que el tema
tratase explícitamente documentación o verificación.

### Preguntas Abiertas

Cada pregunta necesita:

- Enunciado claro.
- Respuesta modelo.
- Puntos esperados.
- Criterios de corrección.
- Referencia al temario.

### Problemas Guiados

Cada problema necesita:

- Contexto comprensible.
- Datos suficientes.
- Pasos de resolución.
- Solución orientativa.
- Errores frecuentes.
- Referencia.

### Ejercicios De Código

Cada ejercicio necesita:

- Objetivo.
- Entrada y salida esperada.
- Restricciones.
- Datos mínimos inline o generables.
- Tests o criterios de validación.
- Solución orientativa.
- Referencia al temario.

### Laboratorios y Prácticas

Cada laboratorio necesita:

- Enunciado para el alumno, claro y completo.
- Objetivos.
- Duración.
- Materiales.
- Preparación docente.
- Actividades por tiempos.
- Entregables.
- Criterios de evaluación.
- Solución orientativa.
- Referencias al temario.
- Contraste anti-duplicado si hay laboratorios existentes.

### Rúbricas

Las rúbricas se asocian a entregables concretos: laboratorio, práctica,
ejercicio o proyecto.

Deben tener:

- Tabla con pesos en porcentaje.
- Criterios técnicos.
- Criterios de realización y entrega.
- Criterios de comunicación, exposición o colaboración si aplican.
- Evidencias observables.
- Descriptores de nivel.
- Penalizaciones deterministas.
- Suma total del 100 %.

La nota no debe depender de una impresión vaga del profesor.

### Informes de Valoración

El informe de valoración se usa cuando un alumno entrega una actividad,
prueba, práctica o trabajo. Debe aceptar entregas en PDF, Markdown o texto.

Puede usar:

- Una carpeta de práctica con entrega, actividad/enunciado y rúbrica opcional.
- Una rúbrica guardada por id.
- Una rúbrica aportada como PDF, Markdown o texto.
- Una rúbrica provisional generada por teacher cuando no existe rúbrica oficial.

La evaluación debe:

- Evaluar criterio a criterio.
- Citar evidencia de la entrega del alumno.
- Citar el temario si se usa como referencia.
- Dar puntuación y feedback accionable.
- Separar error conceptual, error de ejecución y error de comunicación.
- Indicar claramente qué rúbrica se ha usado y si era provisional.
- Usar escala 0-100 cuando teacher genera criterios provisionales.

Si la rúbrica es provisional, la nota debe tratarse como valoración orientativa
hasta que el docente revise los criterios.

---

## Rúbrica OK/KO De Artefactos

Un artefacto con cualquier bloqueante queda KO aunque esté bien escrito.

### Bloqueantes

- **Sin trazabilidad**: no indica fuente o zona del temario.
- **Cita no verificable**: el fragmento citado no aparece literalmente.
- **Solución no localizable**: no se puede encontrar dónde resolverlo.
- **Alucinación**: introduce contenido no respaldado ni marcado como ampliación.
- **No usable por docente**: obliga a rehacer objetivos, instrucciones o criterios.
- **No usable por alumno**: no se entiende qué hacer, entregar o estudiar.
- **Laboratorio duplicado**: copia una práctica existente.
- **RAG inválido**: usa chunks fuera de tema, embeddings ausentes o dimensión
  incompatible sin advertirlo.
- **Formato roto**: tablas, grafos, listas, código o fórmulas no se renderizan.

### Puntuación 0-3

| Criterio | 0 | 1 | 2 | 3 |
|---|---|---|---|---|
| Utilidad docente | No accionable | Requiere rehacer mucho | Usable con retoques | Listo para clase |
| Utilidad alumno | Confuso | Comprensible con ayuda | Claro | Claro y autónomo |
| Fidelidad al temario | Inventado | Parcial | Correcto | Correcto y bien acotado |
| Trazabilidad | Sin fuentes | Fuentes genéricas | Zona suficiente | Tema, página, párrafo y fragmento |
| Cobertura | Anecdótica | Cubre poco | Cubre lo esencial | Cubre objetivos y conexiones |
| Dificultad | Desajustada | Poco graduada | Adecuada | Graduada y justificada |
| Solución/feedback | Ausente | Insuficiente | Correcta | Correcta y localizable |
| Formato | Roto | Legible con fricción | Correcto | Pulido y exportable |

### Decisión

- **OK**: ningún bloqueante, todos los criterios >= 2 y media >= 2.4.
- **Revisar**: ningún bloqueante, pero algún criterio < 2 o media < 2.4.
- **KO**: cualquier bloqueante o material inutilizable sin rehacerlo.

---

## Presupuestos De Contexto y Tokens

Los valores de `v0.6.0` priorizan calidad:

- Ejercicios: hasta `131072` tokens de salida por llamada LLM.
- Laboratorio de un tema: hasta `131072` tokens de salida.
- Pack de prácticas: hasta `131072` tokens de salida por tema.
- Foro: recupera varios chunks y puede ampliarse con `--max-chunks-contexto`.
- Evaluación de entregas: usa presupuesto por criterio y resumen.

Aunque el límite sea alto, el sistema debe seguir generando materiales
concretos, no relleno. Más tokens solo ayudan si hay mejor estructura, mejor
contexto y mejor auditoría.

---

## Checklist De Auditoría

Antes de aceptar una tanda:

- Cada tema aparece numerado y localizable.
- Cada categoría tiene índice.
- HTML navega sin duplicados confusos.
- Los grafos se renderizan en HTML.
- No hay referencias `??`.
- No aparecen chunks técnicos en lugar de tema/página/párrafo en materiales
  destinados al docente.
- Los JSON conservan chunk, fuente y telemetría.
- Hay niveles 3/3/4 cuando se generan 10 elementos por categoría.
- Las soluciones tienen referencia.
- Las rúbricas suman 100 %.
- El informe de coste detecta modelos y tokens.
- La auditoría marca OK/Revisar/KO con motivos.
