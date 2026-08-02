# Privacidad y tratamiento de datos

Esta guía explica qué datos maneja Teacher, cuáles salen de tu ordenador y
hacia dónde, y cómo usar la herramienta de forma compatible con el RGPD
cuando trabajas con datos de estudiantes.

## Qué datos se procesan y dónde

| Dato | Dónde se procesa | Sale de tu ordenador |
|---|---|---|
| Temario (PDFs, documentos, URLs) | Localmente (ingesta y troceado) | Solo los fragmentos relevantes que se envían al proveedor LLM al generar materiales con IA |
| Índice vectorial (`store.db`) | Localmente; los embeddings del índice se calculan con un modelo local | No |
| Figuras de PDFs | Localmente; la descripción con visión envía la imagen al proveedor multimodal configurado | Sí, si hay proveedor de visión configurado |
| Materiales generados | Se escriben en la carpeta que indiques | No (salvo que tú los publiques) |
| Preguntas del foro y entregas a evaluar | Los fragmentos de contexto y el texto de la pregunta o entrega se envían al proveedor LLM | Sí |
| Claves de API | `~/.config/teacher-cli/credentials.env` (permisos restringidos) | Solo al autenticarte con el proveedor correspondiente |
| Telemetría | Side-car JSON local junto a cada artefacto (tokens y modelo) | No; Teacher no envía telemetría a ningún servicio |

## El punto crítico: entregas de estudiantes

`teacher evaluar` y `teacher foro` envían texto al proveedor LLM que tengas
configurado (NaN, Anthropic, OpenAI, Google, Ollama Cloud u OpenRouter). Si
ese texto contiene **datos personales de estudiantes** (nombre, correo,
identificador, o el propio trabajo, que es dato personal de su autor), ese
envío constituye un tratamiento de datos que requiere base jurídica y, según
el proveedor y su región, puede implicar una transferencia internacional.

### Recomendaciones prácticas

1. **Pseudonimiza antes de evaluar.** Sustituye nombre y identificadores del
   estudiante por un código (por ejemplo `ALUMNO-07`) antes de pasar la
   entrega a `teacher evaluar`. Mantén la tabla de correspondencia fuera de
   la carpeta del curso. La nota y el informe generados se asocian al código
   y tú los reasocias después.
2. **Revisa el contrato de tu institución con el proveedor.** Muchas
   universidades tienen acuerdos (DPA) con proveedores concretos; usa el
   proveedor cubierto por ese acuerdo. El perfil de Teacher permite elegirlo.
3. **No ingieras al índice documentos con datos personales** que no necesites
   para la docencia: el índice es local, pero los fragmentos del índice se
   envían al LLM como contexto al generar materiales.
4. **Informa al alumnado** si las entregas se corrigen con asistencia de IA,
   conforme a la política de tu institución y al principio de transparencia.
5. **Borrado:** todo el estado local vive en `data/asignaturas/<id>/` y en la
   carpeta de salida. Borrar esas carpetas elimina índice, imágenes y
   materiales. Las claves están en `~/.config/teacher-cli/`.

## Qué hace Teacher para minimizar el riesgo

- La ingesta y la vectorización del índice son locales: el temario completo
  no se sube a ningún sitio para indexarse.
- Al generar materiales solo se envía al LLM el subconjunto de fragmentos
  relevantes (típicamente 10-16 fragmentos), no el temario entero.
- Las claves de API nunca se muestran, ni se registran, ni viajan en flags
  de línea de comandos.
- El cifrado en reposo del índice puede activarse en `teacher setup`.
- No hay telemetría remota: los contadores de tokens son ficheros locales.

## Responsabilidad

Teacher es una herramienta local: el responsable del tratamiento de los
datos de estudiantes sigue siendo el docente o su institución. Esta guía no
es asesoramiento jurídico; ante dudas, consulta al delegado de protección de
datos de tu universidad.
