/**
 * @module @uni-686f6c61/teacher/lib/i18n-errors
 *
 * Mapeo de códigos `KB_*` (y compañía) a mensaje en castellano RAE
 * neutro + acción accionable. Centraliza CA-U2 del PRD.
 *
 * Reglas:
 *  - Castellano RAE neutro, sin latinismos.
 *  - Sin emojis.
 *  - El `mensaje` describe qué pasó; la `accion` qué hacer ahora.
 *  - Si el código no está mapeado, `traducir` degrada con un mensaje
 *    genérico que incluye el código original (sin crash).
 */
import type { CodigoError } from '@uni-686f6c61/core';

export interface EntradaI18n {
  readonly mensaje: string;
  readonly accion: string;
}

export const I18N_ERRORS = {
  // Configuración
  CFG_PERFIL_FALTANTE: {
    mensaje: 'No se ha definido el perfil de modelos en la configuración.',
    accion:
      'Ejecuta `teacher config --clave perfil --valor <frontier|nan|ollama|hybrid>` (en Pi: `/teacher:config`).',
  },
  CFG_PERFIL_DESCONOCIDO: {
    mensaje: 'El perfil indicado no existe.',
    accion: 'Usa uno de: frontier, nan, ollama, hybrid.',
  },
  CFG_CUSTOM_SIN_MODELOS: {
    mensaje: 'El perfil custom no declara modelos.',
    accion: 'Añade al menos un modelo en la sección modelos.',
  },
  CFG_CAMPO_DESCONOCIDO: {
    mensaje: 'Hay un campo no reconocido en la configuración.',
    accion:
      'Revisa course.config.yml: solo se admiten campos del esquema (asignatura, perfil, idioma, calidad, límites, embeddings, pdfs, presentación).',
  },
  CFG_MODELO_DESCONOCIDO: {
    mensaje: 'El modelo indicado no está soportado.',
    accion:
      'Consulta los modelos disponibles con `teacher cost --modelos` (en Pi: `/teacher:cost`).',
  },
  CFG_SCHEMA_VERSION_FUTURA: {
    mensaje: 'La configuración usa una versión de esquema más reciente que esta suite.',
    accion: 'Actualiza la suite con `pi update @uni-686f6c61/teacher`.',
  },
  CFG_INVALID: {
    mensaje: 'La configuración no supera la validación de esquema.',
    accion:
      'Ejecuta `teacher config --check` para validar course.config.yml, o `teacher config --clave <clave> --valor <valor>` para corregir un campo.',
  },
  CONFIG_TOO_LARGE: {
    mensaje: 'El fichero course.config.yml supera 1 MiB.',
    accion:
      'Reduce el contenido o reinicia la configuración con `teacher onboard` (en Pi: `/teacher:onboard`).',
  },
  // LLM
  LLM_PROVEEDOR_FALLO: {
    mensaje: 'El proveedor de modelos seleccionado ha fallado.',
    accion: 'Reinténtalo. Si persiste, comprueba el estado del proveedor o cambia de perfil.',
  },
  LLM_TODOS_FALLARON: {
    mensaje: 'Todos los proveedores configurados han fallado.',
    accion: 'Verifica conectividad y claves con `teacher status` (en Pi: `/teacher:status`).',
  },
  LLM_TIER_INSUFICIENTE: {
    mensaje: 'El modelo activo no tiene capacidad suficiente para esta tarea.',
    accion: 'Cambia el perfil a uno con modelos de mayor capacidad.',
  },
  LLM_PROVEEDOR_DESCONOCIDO: {
    mensaje: 'Proveedor de modelos no reconocido.',
    accion: 'Revisa el campo proveedor en la configuración.',
  },
  LLM_REQUIERE_NO_DEGRADAR: {
    mensaje:
      'El modelo no ha completado el artefacto y --require-llm impide la degradación determinista.',
    accion:
      'Comprueba el proveedor con `teacher status`, reintenta o quita --require-llm si aceptas plantilla local.',
  },
  MISSING_API_KEY: {
    mensaje: 'Falta una clave de API requerida por el perfil activo.',
    accion: 'Exporta la clave como variable de entorno y reinicia el comando.',
  },
  MOCK_MODE_FORBIDDEN_IN_PRODUCTION: {
    mensaje: 'El modo simulado no se permite fuera de desarrollo.',
    accion: 'No establezcas TEACHER_MOCK_MODE en producción.',
  },
  // Embeddings y Ollama
  EMB_PROVEEDOR_FALLO: {
    mensaje: 'El proveedor de embeddings ha fallado.',
    accion:
      'Reinténtalo o cambia de backend con `teacher config set embeddings.backend` (en Pi: `/teacher:config`).',
  },
  EMB_BACKEND_DESCONOCIDO: {
    mensaje: 'Backend de embeddings no reconocido.',
    accion: 'Usa uno de: voyage, openai, ollama, local.',
  },
  EMB_CAMBIO_BACKEND_SIN_CONFIRMAR: {
    mensaje: 'Vas a cambiar de backend de embeddings; afectará a búsquedas previas.',
    accion: 'Confirma con `teacher reindex --backend <nuevo> --yes` (en Pi: `/teacher:reindex`).',
  },
  EMB_DIM_NO_SOPORTADA: {
    mensaje: 'El modelo de embeddings no soporta esa dimensión.',
    accion: 'Consulta dimensiones admitidas en la documentación del modelo.',
  },
  EMB_MODELO_NO_PERMITIDO: {
    mensaje: 'El modelo de embeddings no está en la lista permitida.',
    accion: 'Cambia a un modelo permitido en course.config.yml.',
  },
  EMB_INPUT_INVALIDO: {
    mensaje: 'La entrada al proveedor de embeddings no es válida.',
    accion:
      'Revisa que envías texto o imagen con MIME admitido (png, jpeg, webp, gif) y un blob no vacío.',
  },
  OLLAMA_HOST_NOT_ALLOWED: {
    mensaje: 'El host de Ollama no está en la lista permitida.',
    accion: 'Exporta OLLAMA_HOST con un host válido (por defecto 127.0.0.1:11434).',
  },
  OLLAMA_HOST_INVALID: {
    mensaje: 'El host de Ollama tiene un formato inválido.',
    accion: 'Usa el formato host:puerto.',
  },
  BUDGET_EXCEEDED: {
    mensaje: 'Se ha superado el presupuesto configurado.',
    accion:
      'Revisa el gasto con `teacher cost` (en Pi: `/teacher:cost`) o sube el límite en la configuración.',
  },
  ID_INVALIDO: {
    mensaje: 'Identificador inválido.',
    accion: 'Comprueba el formato del identificador en la documentación.',
  },
  // Ingesta y parsers
  INGEST_PDF_INVALIDO: {
    mensaje: 'El PDF no es válido o está corrupto.',
    accion: 'Abre el PDF en un visor para confirmar y vuelve a exportar si es necesario.',
  },
  INGEST_PDF_PROTEGIDO: {
    mensaje: 'El PDF está protegido con contraseña o restricciones de apertura.',
    accion: 'Exporta una copia sin protección desde el visor original y vuelve a ingerirla.',
  },
  INGEST_FICHERO_DEMASIADO_GRANDE: {
    mensaje: 'El fichero supera el tamaño máximo admitido para ingesta (100 MiB).',
    accion: 'Divide el documento o comprímelo y vuelve a ingerir.',
  },
  INGEST_MIME_DESCONOCIDO: {
    mensaje: 'No se reconoce el tipo de fichero.',
    accion:
      'Revisa la extensión y el contenido; tipos soportados: PDF, PPTX, IPYNB, Markdown, texto, HTML, JSON/JSONL, CSV/TSV, YAML, subtítulos y código fuente.',
  },
  PARSER_NOT_IMPLEMENTED: {
    mensaje: 'Parser no implementado para este tipo de fichero.',
    accion: 'Convierte a un formato soportado (PDF, Markdown, etc.).',
  },
  KB_SOURCE_NO_ENCONTRADA: {
    mensaje: 'La fuente indicada no se ha encontrado en la base de conocimiento.',
    accion: 'Lista las fuentes con `teacher status --fuentes` (en Pi: `/teacher:status`).',
  },
  IPYNB_FORMAT_INVALIDO: {
    mensaje: 'El notebook no cumple el formato nbformat 4.x.',
    accion: 'Abre y guarda el notebook en una versión reciente de Jupyter.',
  },
  CODE_FILE_TOO_LARGE: {
    mensaje: 'El fichero de código supera 32 MiB.',
    accion: 'Divide el fichero o exclúyelo de la ingesta.',
  },
  OCR_LANGDATA_CHECKSUM_MISMATCH: {
    mensaje: 'El modelo OCR descargado no coincide con la suma de verificación.',
    accion: 'Borra ~/.cache/teacher/ocr/ y vuelve a intentarlo.',
  },
  OCR_LANGDATA_UNAVAILABLE: {
    mensaje: 'No se ha podido descargar el modelo OCR.',
    accion: 'Comprueba la conectividad de red y reinténtalo.',
  },
  OCR_NO_TEXT_EXTRACTED: {
    mensaje: 'OCR no ha extraído texto del documento.',
    accion: 'El documento se ha marcado para revisión manual.',
  },
  KB_CONVERSION_PPTX_FALLO: {
    mensaje: 'La conversión de PPTX a PDF ha fallado.',
    accion: 'Comprueba que LibreOffice está instalado y reinténtalo.',
  },
  LIBREOFFICE_NOT_FOUND: {
    mensaje: 'LibreOffice no está instalado.',
    accion: 'Instala LibreOffice (`apt install libreoffice`, `brew install libreoffice`).',
  },
  LIBREOFFICE_VERSION_UNSUPPORTED: {
    mensaje: 'La versión instalada de LibreOffice tiene vulnerabilidades conocidas.',
    accion: 'Actualiza LibreOffice a la versión 24.8.4 o superior.',
  },
  // Taxonomía
  KB_LLM_NAMING_SCHEMA_INVALIDO: {
    mensaje: 'La respuesta del modelo no encaja con el esquema esperado.',
    accion:
      'Reinténtalo. Si persiste, cambia de proveedor con `teacher config set perfil` (en Pi: `/teacher:config`).',
  },
  KB_VALIDATION_ACCION_INVALIDA: {
    mensaje: 'La acción de validación recibida no es coherente con el estado actual.',
    accion: 'Revisa la taxonomía con `teacher review-topics` (en Pi: `/teacher:review-topics`).',
  },
  KB_TAXONOMIA_NO_ENCONTRADA: {
    mensaje: 'No hay ninguna taxonomía para esta asignatura.',
    accion: 'Genera una con `teacher propose-topics` (en Pi: `/teacher:propose-topics`).',
  },
  KB_TAXONOMIA_NO_VALIDADA: {
    mensaje: 'La taxonomía aún no se ha validado.',
    accion: 'Aprueba la taxonomía con `teacher review-topics` (en Pi: `/teacher:review-topics`).',
  },
  KB_TAXONOMIA_YA_VALIDADA: {
    mensaje: 'La taxonomía ya estaba validada.',
    accion: 'No es necesario validar de nuevo.',
  },
  KB_TOPIC_NO_ENCONTRADO: {
    mensaje: 'El tema indicado no existe en la taxonomía.',
    accion: 'Lista los temas con `teacher review-topics --list` (en Pi: `/teacher:review-topics`).',
  },
  KB_PRERREQUISITO_DUPLICADO: {
    mensaje: 'La relación de prerrequisito ya estaba registrada.',
    accion: 'No es necesario añadirla de nuevo.',
  },
  // Búsqueda y manifiestos
  KB_BUSQUEDA_ALPHA_INVALIDO: {
    mensaje: 'El parámetro alpha está fuera del rango permitido (0 a 1).',
    accion: 'Indica un valor entre 0 y 1.',
  },
  KB_BUSQUEDA_TOPK_INVALIDO: {
    mensaje: 'El parámetro topK está fuera del rango permitido (1 a 100).',
    accion: 'Indica un entero entre 1 y 100.',
  },
  KB_BUSQUEDA_FTS_QUERY_INVALIDA: {
    mensaje: 'La consulta de búsqueda contiene caracteres no permitidos.',
    accion: 'Simplifica la consulta y reinténtalo.',
  },
  KB_MANIFIESTO_CHUNK_INEXISTENTE: {
    mensaje: 'Se ha intentado registrar un fragmento que no existe.',
    accion: 'Ingiere primero el material con `teacher ingest` (en Pi: `/teacher:ingest`).',
  },
  KB_MANIFIESTO_DUPLICADO: {
    mensaje: 'El artefacto ya estaba registrado.',
    accion: 'No es necesario registrarlo de nuevo.',
  },
  KB_MANIFIESTO_ARTEFACTO_NO_ENCONTRADO: {
    mensaje: 'El artefacto indicado no existe.',
    accion: 'Lista los artefactos con `teacher status --artefactos` (en Pi: `/teacher:status`).',
  },
  KB_MANIFIESTO_KIND_INVALIDO: {
    mensaje: 'Tipo de artefacto no reconocido.',
    accion: 'Tipos válidos: topic, vocabulary, test, practice, lab, rubric, correction.',
  },
  KB_MANIFIESTO_SOURCE_MODULE_INVALIDO: {
    mensaje: 'Módulo de origen no reconocido.',
    accion: 'Consulta la lista de módulos válidos en la documentación.',
  },
  // Calendario
  KB_CALENDAR_YAML_INVALIDO: {
    mensaje: 'El calendario YAML no cumple el esquema.',
    accion:
      'Revisa el ejemplo en `teacher export-calendar --yml --ejemplo` (en Pi: `/teacher:export-calendar`).',
  },
  KB_CALENDAR_ICAL_INVALIDO: {
    mensaje: 'El fichero .ics no es válido.',
    accion: 'Exporta el calendario de nuevo desde tu aula virtual.',
  },
  KB_CALENDAR_TEMA_DESCONOCIDO: {
    mensaje: 'El calendario referencia un tema que no existe.',
    accion:
      'Aprueba antes la taxonomía con `teacher review-topics` (en Pi: `/teacher:review-topics`).',
  },
  KB_CALENDAR_SESION_NO_ENCONTRADA: {
    mensaje: 'La sesión indicada no existe en el calendario.',
    accion:
      'Lista las sesiones con `teacher export-calendar --yml` (en Pi: `/teacher:export-calendar`).',
  },
  KB_CALENDAR_RUTA_INVALIDA: {
    mensaje: 'La ruta del calendario no es segura o no es accesible.',
    accion: 'Usa una ruta relativa al directorio del curso.',
  },
  KB_CALENDAR_DEMASIADO_GRANDE: {
    mensaje: 'El calendario excede el tamaño máximo permitido.',
    accion: 'Divide el calendario en cursos académicos separados.',
  },
  KB_CALENDAR_FORMATO_INVALIDO: {
    mensaje: 'Formato de calendario no reconocido.',
    accion: 'Usa --ics o --yml.',
  },
  // Skin-in-the-game
  KB_VERIFICACION_CHUNK_INEXISTENTE: {
    mensaje: 'Se ha intentado verificar un fragmento que no existe.',
    accion: 'Reingiere el material con `teacher ingest` (en Pi: `/teacher:ingest`).',
  },
  KB_SKIN_TIMEOUT: {
    mensaje: 'La verificación de código ha excedido el tiempo permitido.',
    accion: 'Reduce el tamaño del fragmento o simplifica el ejemplo.',
  },
  KB_SKIN_OUTPUT_DEMASIADO_GRANDE: {
    mensaje: 'La salida del código verificado supera 1 MiB.',
    accion: 'Reduce la verbosidad del fragmento.',
  },
  KB_SKIN_PYTHON_IMPORT_PROHIBIDO: {
    mensaje: 'El fragmento Python intenta importar un módulo no permitido.',
    accion: 'Reescribe el ejemplo sin os, subprocess o socket.',
  },
  KB_SKIN_PYTHON_NO_DISPONIBLE: {
    mensaje: 'Python 3 no está disponible en este sistema.',
    accion: 'Instala Python 3 o marca el fragmento como ejemplo no ejecutable.',
  },
  KB_SKIN_LENGUAJE_NO_SOPORTADO: {
    mensaje: 'Lenguaje no soportado para verificación de código.',
    accion: 'Lenguajes soportados: js, ts, python, bash.',
  },
  KB_SKIN_VERIFICACION_IMAGEN_FALLIDA: {
    mensaje: 'No se pudo verificar la imagen contra su descripción.',
    accion:
      'El sistema continuará pero marca la cita como no verificada. ' +
      'Revisa la imagen original antes de citarla como evidencia.',
  },
  KB_SKIN_AISLAMIENTO_INSUFICIENTE: {
    mensaje: 'El entorno no ofrece un aislamiento suficiente para ejecutar código de verificación.',
    accion:
      'Instala firejail o unshare en Linux, o marca el fragmento como no ejecutable en macOS/Windows.',
  },
  KB_SKIN_FORMULA_FUERA_DE_ALLOWLIST: {
    mensaje: 'La fórmula usa operadores o funciones no permitidos en la allowlist de mathjs.',
    accion:
      'Simplifica la expresión a operaciones aritméticas y funciones admitidas en la documentación.',
  },
  KB_SKIN_FORMULA_INVALIDA: {
    mensaje: 'La fórmula no se ha podido interpretar.',
    accion: 'Revisa la sintaxis matemática y vuelve a generar el material.',
  },
  KB_SKIN_NETWORK_ISOLATION_PARCIAL: {
    mensaje: 'El aislamiento de red del sandbox es parcial (sin firejail/unshare completos).',
    accion:
      'En producción docente usa Linux con firejail; en macOS la ejecución de código se rechaza en modo fail-closed.',
  },
  KB_SKIN_PYTHON_SYMPIFY_INSEGURO: {
    mensaje: 'El fragmento Python usa sympify o parse_expr sin evaluate=False.',
    accion: 'Reescribe el ejemplo con evaluate=False o sin evaluación simbólica dinámica.',
  },
  KB_SKIN_RLIMIT_NO_DISPONIBLE: {
    mensaje: 'No se pueden aplicar límites de recursos (prlimit) en esta plataforma.',
    accion: 'Ejecuta en un entorno Linux con prlimit o desactiva la verificación de código.',
  },
  KB_SKIN_TABLA_INVALIDA: {
    mensaje: 'La tabla Markdown está mal formada y no se puede verificar.',
    accion: 'Asegura cabecera, separador y el mismo número de columnas en cada fila.',
  },
  // Cifrado
  KB_ENCRYPTION_KEY_NOT_FOUND: {
    mensaje: 'No se ha encontrado la clave de cifrado.',
    accion: 'Ejecuta `teacher onboard` (en Pi: `/teacher:onboard`) para inicializar el almacén.',
  },
  KB_ENCRYPTION_DECRYPT_FAILED: {
    mensaje: 'Error al descifrar contenido cifrado.',
    accion: 'Restaura desde la copia de seguridad más reciente.',
  },
  KB_ENCRYPTION_TAMPER_DETECTED: {
    mensaje: 'Se ha detectado manipulación de datos cifrados.',
    accion: 'Restaura desde copia de seguridad y reporta el incidente.',
  },
  KB_ENCRYPTION_AAD_MISMATCH: {
    mensaje:
      'Los datos adicionales autenticados del cifrado no coinciden con el contexto esperado.',
    accion:
      'Restaura el almacén desde copia de seguridad; el blob puede pertenecer a otra asignatura.',
  },
  KB_ENCRYPTION_INVALID_CONTEXT: {
    mensaje: 'El contexto de cifrado (asignatura o clave) no es válido.',
    accion: 'Reinicia el onboard de la asignatura y no reutilices keystores entre cursos.',
  },
  KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED: {
    mensaje: 'El backend del almacén de claves ha fallado al leer o escribir.',
    accion: 'Comprueba permisos de ~/.config/teacher-cli y el soporte del keychain del sistema.',
  },
  // URLs y SSRF
  KB_URL_ESQUEMA_PROHIBIDO: {
    mensaje: 'La URL usa un esquema no permitido.',
    accion: 'Usa solo http:// o https://.',
  },
  KB_URL_HTTP_NO_PERMITIDO: {
    mensaje: 'La URL usa http:// y el modo seguro está activo.',
    accion: 'Usa https:// o activa --allow-http.',
  },
  KB_URL_SSRF_BLOQUEADA: {
    mensaje: 'La URL apunta a una IP privada o sospechosa. No se descargará.',
    accion: 'Verifica que la URL sea pública.',
  },
  KB_URL_DNS_FALLIDO: {
    mensaje: 'No se ha podido resolver el dominio.',
    accion: 'Comprueba la conectividad de red.',
  },
  KB_URL_TIMEOUT: {
    mensaje: 'La descarga ha excedido el tiempo permitido.',
    accion: 'Reinténtalo o sube el límite con --timeout.',
  },
  KB_URL_CREDENCIALES_EN_URL: {
    mensaje: 'La URL contiene credenciales usuario:clave.',
    accion: 'Quita las credenciales de la URL.',
  },
  KB_URL_CHARSET_NO_SOPORTADO: {
    mensaje: 'El Content-Type declara un charset que no se puede descodificar.',
    accion: 'Sirve el recurso en UTF-8 o un charset admitido por TextDecoder de Node.',
  },
  KB_URL_CONTENT_ENCODING_NO_SOPORTADO: {
    mensaje: 'El Content-Encoding de la respuesta no está soportado.',
    accion: 'El origen debe usar gzip, deflate, br o identity.',
  },
  KB_URL_CONTENT_TYPE_NO_SOPORTADO: {
    mensaje: 'El Content-Type de la respuesta no es apto para la ingesta solicitada.',
    accion: 'Comprueba la URL y el tipo de recurso esperado (HTML, PDF, VTT, etc.).',
  },
  KB_URL_DEMASIADOS_REDIRECTS: {
    mensaje: 'La descarga ha superado el número máximo de redirecciones permitidas.',
    accion: 'Usa una URL final estable o reduce la cadena de redirects en el origen.',
  },
  KB_URL_RESPUESTA_DEMASIADO_GRANDE: {
    mensaje: 'La respuesta remota supera el tamaño máximo permitido.',
    accion: 'Reduce el recurso en origen o sube el límite con maxBytes si confías en la fuente.',
  },
  KB_VIDEO_SUBTITLE_FORMATO_INVALIDO: {
    mensaje: 'El subtítulo descargado no es un VTT o SRT válido.',
    accion: 'Corrige el fichero de subtítulos o súbelo manualmente en formato WebVTT/SubRip.',
  },
  KB_VIDEO_TRANSCRIPT_UNAVAILABLE: {
    mensaje: 'No hay subtítulos públicos accesibles para el vídeo solicitado.',
    accion: 'Sube un .vtt o .srt manualmente junto al material del tema.',
  },
  // Bibliografía
  KB_BIB_LOOKUP_KEY_INVALID: {
    mensaje: 'Identificador bibliográfico con formato inválido.',
    accion: 'Usa doi:, isbn:, arxiv: u openalex: con un valor válido.',
  },
  KB_BIB_DOI_NOT_FOUND: {
    mensaje: 'El DOI indicado no se ha encontrado.',
    accion: 'Verifica el DOI en https://doi.org.',
  },
  KB_BIB_ISBN_NOT_FOUND: {
    mensaje: 'El ISBN indicado no se ha encontrado.',
    accion: 'Verifica el ISBN en Open Library o Worldcat.',
  },
  KB_BIB_RATE_LIMITED: {
    mensaje: 'El proveedor bibliográfico ha limitado la petición.',
    accion: 'Espera unos segundos y vuelve a intentarlo.',
  },
  KB_BIB_PROVIDER_UNAVAILABLE: {
    mensaje: 'El proveedor bibliográfico no responde.',
    accion: 'Reinténtalo más tarde.',
  },
  KB_BIB_APA_FORMAT_FAILED: {
    mensaje: 'No se ha podido generar la cita APA.',
    accion: 'Faltan metadatos obligatorios; completa la referencia manualmente.',
  },
  KB_BIB_CONTACT_EMAIL_INVALID: {
    mensaje: 'El correo de contacto bibliográfico no es válido.',
    accion: 'Configura un email de contacto válido en el perfil (política de cortesías de APIs).',
  },
  KB_BIB_XML_DOCTYPE_REJECTED: {
    mensaje: 'La respuesta XML del proveedor incluye DOCTYPE y se ha rechazado por seguridad.',
    accion: 'Usa otro proveedor o un endpoint sin DOCTYPE (defensa XXE).',
  },
  // Grafo
  KB_GRAPH_CICLO_DETECTADO: {
    mensaje: 'El grafo de prerrequisitos contiene un ciclo.',
    accion: 'Revisa la taxonomía con `teacher review-topics` (en Pi: `/teacher:review-topics`).',
  },
  KB_GRAPH_NODO_HUERFANO: {
    mensaje: 'Hay un concepto sin relaciones; revísalo.',
    accion: 'Considera eliminar el concepto o conectarlo con otros.',
  },
  KB_GRAPH_RENDER_FAILED: {
    mensaje: 'No se ha podido renderizar el grafo.',
    accion: 'El renderizado SVG está diferido; usa la salida Mermaid.',
  },
  KB_GRAPH_TEMA_NO_ENCONTRADO: {
    mensaje: 'El tema indicado no existe.',
    accion: 'Lista los temas con `teacher review-topics --list` (en Pi: `/teacher:review-topics`).',
  },
  KB_GRAPH_LIMIT_EXCEEDED: {
    mensaje: 'El grafo supera el límite de nodos o aristas.',
    accion: 'Divide el grafo por subtemas.',
  },
  KB_GRAPH_INVALID_ID: {
    mensaje: 'Identificador de nodo o tema con formato inválido.',
    accion: 'Usa solo letras, números, puntos, guiones y guiones bajos.',
  },
  KB_GRAPH_DEPTH_EXCEEDED: {
    mensaje: 'La expansión del grafo ha superado la profundidad máxima permitida.',
    accion: 'Reduce el alcance de la consulta o el número de saltos entre conceptos.',
  },
  KB_GRAPH_FIELD_TRUNCATED: {
    mensaje: 'Un campo del grafo se ha truncado por superar el tamaño máximo.',
    accion: 'Acorta etiquetas o descripciones de nodos y aristas.',
  },
  KB_GRAPH_KIND_INVALIDO: {
    mensaje: 'El tipo de relación o nodo del grafo no es válido.',
    accion: 'Usa solo los kinds admitidos en la documentación del package teacher-graph.',
  },
  KB_GRAPH_SCORE_INVALIDO: {
    mensaje: 'La puntuación de una arista o nodo está fuera del rango admitido.',
    accion: 'Usa valores numéricos en el intervalo documentado (normalmente 0–1).',
  },
  KB_VALIDATION_ASIGNATURA_ID_INVALIDO: {
    mensaje: 'El identificador de la asignatura no es válido.',
    accion: 'Usa solo letras, números, guiones y guiones bajos (máximo 64 caracteres).',
  },
  // Slash commands (nuevos en fase 7)
  KB_PATH_INVALID: {
    mensaje: 'La ruta indicada no es válida o contiene caracteres no permitidos.',
    accion: 'Indica una ruta sin caracteres de control y con longitud menor de 4096.',
  },
  KB_PATH_OUTSIDE_CWD: {
    mensaje: 'La ruta queda fuera del directorio del curso.',
    accion: 'Usa una ruta relativa al directorio donde ejecutas el comando.',
  },
  KB_PATH_RESERVED: {
    mensaje: 'La ruta apunta a una ubicación reservada del sistema.',
    accion: 'Elige una ruta dentro del directorio del curso.',
  },
  SLASH_COMANDO_DESCONOCIDO: {
    mensaje: 'El comando solicitado no existe.',
    accion: 'Escribe `teacher help` para ver comandos, o abre `teacher` para usar el menú guiado.',
  },
  SLASH_COMANDO_NO_IMPLEMENTADO: {
    mensaje:
      'Este comando está registrado, pero todavía no tiene una implementación real en el CLI directo.',
    accion:
      'No se ha creado ningún artefacto. Usa `teacher help` para ver lo que está listo ahora.',
  },
  SLASH_ARG_INVALIDO: {
    mensaje: 'Argumento inválido para el comando.',
    accion: 'Consulta el uso con --help.',
  },
  SLASH_CONFIG_BLOQUEADO: {
    mensaje: 'course.config.yml está siendo editado por otro proceso.',
    accion: 'Espera unos segundos o elimina course.config.yml.lock si no hay otro proceso.',
  },
  // Wizard /teacher:setup de primer uso (fase 9)
  KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO: {
    mensaje: 'No se ha podido obtener la lista de modelos del proveedor.',
    accion:
      'Verifica la conexión a internet y vuelve a intentarlo. Si persiste, omite este proveedor.',
  },
  KB_SETUP_API_KEY_INVALIDA: {
    mensaje: 'La clave de API ha sido rechazada por el proveedor (error 401 o 403).',
    accion: 'Introduce de nuevo la clave o pulsa intro para omitir este proveedor.',
  },
  KB_SETUP_RUTA_PDFS_NO_EXISTE: {
    mensaje: 'La carpeta indicada para los PDFs no existe o no es accesible.',
    accion: 'Indica una carpeta que exista y tenga permisos de lectura.',
  },
  KB_SETUP_HANDSHAKE_FALLIDO: {
    mensaje: 'No se ha podido completar la verificación de conexión con el LLM o los embeddings.',
    accion:
      'El perfil se ha guardado como incompleto. Vuelve a intentarlo más tarde con `teacher setup` (en Pi: `/teacher:setup`).',
  },
  KB_SETUP_PERFIL_BLOQUEADO: {
    mensaje: 'Otro proceso está modificando profile.yml en este momento.',
    accion: 'Espera unos segundos o elimina profile.yml.lock si no hay otro proceso activo.',
  },
  KB_SETUP_CIFRADO_PASSPHRASE_DEBIL: {
    mensaje:
      'La frase de paso para el cifrado en reposo no cumple los requisitos mínimos de seguridad.',
    accion:
      'Usa al menos 16 caracteres con tres de estas cuatro clases: minúsculas, mayúsculas, dígitos, símbolos.',
  },
  // Onboard integrado con profile.yml global (fase 9)
  KB_ONBOARD_PERFIL_GLOBAL_AUSENTE: {
    mensaje: 'No se encuentra el perfil global del profesor.',
    accion: 'Ejecuta `teacher setup` (en Pi: `/teacher:setup`) antes de crear asignaturas.',
  },
  KB_ONBOARD_PERFIL_GLOBAL_SIN_PROVEEDORES: {
    mensaje: 'El perfil global no tiene proveedores activos.',
    accion: 'Ejecuta `teacher setup` (en Pi: `/teacher:setup`) y activa al menos un proveedor.',
  },
  KB_ONBOARD_RUTA_PDFS_RAIZ_NO_ACCESIBLE: {
    mensaje: 'La carpeta raíz de PDFs declarada en el perfil no es accesible.',
    accion:
      'Verifica los permisos o ejecuta `teacher setup` (en Pi: `/teacher:setup`) para cambiar la ruta.',
  },
  KB_SETUP_MODO_INTERACTIVO_PENDIENTE: {
    mensaje: 'El asistente interactivo estará disponible en la próxima versión.',
    accion: 'Mientras tanto, consulta `docs/guides/primer-uso.md` para configurar tu perfil.',
  },
  KB_INDICE_NO_ENCONTRADO: {
    mensaje: 'No hay índice del temario para esta asignatura todavía.',
    accion:
      'Ingiere primero el temario con `teacher ingest --origen <carpeta-o-pdf> --asignatura-id <id>` (en Pi: `/teacher:ingest`).',
  },
  KB_SETUP_ENTRADA_INTERACTIVA_CERRADA: {
    mensaje: 'La entrada interactiva se cerró antes de terminar el asistente.',
    accion:
      'Ejecuta el asistente en una terminal interactiva. Si quieres automatizarlo, configura el perfil sin asistente siguiendo docs/profiles.md.',
  },
  KB_SETUP_PROVEEDOR_SIN_MODELO_MULTIMODAL: {
    mensaje: 'El proveedor seleccionado no expone ningún modelo multimodal disponible.',
    accion:
      'Selecciona otro proveedor o configura un modelo multimodal (con visión) en tu cuenta y vuelve a ejecutar `teacher setup` (en Pi: `/teacher:setup`).',
  },
  KB_SETUP_NINGUN_PROVEEDOR_CONFIGURADO: {
    mensaje:
      'No has configurado ningún proveedor LLM tras los reintentos permitidos. El perfil NO se ha modificado.',
    accion:
      'Ten al menos una API key válida (Anthropic, OpenAI, Google, Ollama Cloud u OpenRouter) y vuelve a ejecutar `teacher setup` (en Pi: `/teacher:setup`).',
  },
  // Fase 11 F11-R1 — teacher-rubrics.
  RUBRIC_PESOS_NO_SUMAN_UNO: {
    mensaje: 'La rúbrica tiene pesos de criterios que no suman 1.0.',
    accion:
      'Ajusta los pesos para que sumen 1.0 (tolerancia 0.001). Cada criterio aporta una fracción a la nota final ponderada.',
  },
  RUBRIC_DESCRIPTORES_INCOMPLETOS: {
    mensaje:
      'Un criterio tiene descriptores incompletos: niveles no consecutivos o puntuaciones fuera del rango [0, 1].',
    accion:
      'Asegúrate de que los niveles van de 1 a N sin saltos, y de que `puntuacion` de cada descriptor esté entre 0 y 1.',
  },
  RUBRIC_ID_INVALIDO: {
    mensaje: 'El id de la rúbrica o `asignaturaId` contiene caracteres no permitidos.',
    accion:
      'Para la rúbrica usa minúsculas, dígitos, guión y guión bajo. Para la asignatura también se admiten mayúsculas.',
  },
  RUBRIC_NO_ENCONTRADA: {
    mensaje: 'No se ha encontrado la rúbrica solicitada en el directorio de la asignatura.',
    accion:
      'Verifica el `id` y el `asignaturaId`, o crea la rúbrica con `teacher rubrica` (en Pi: `/teacher:rubrica`) antes de usarla.',
  },
  RUBRIC_GENERACION_INVALIDA: {
    mensaje: 'El LLM devolvió una rúbrica que no cumple el esquema esperado.',
    accion:
      'Reintenta la generación o crea la rúbrica manualmente con un YAML que respete el esquema (pesos suma 1.0, descriptores 1..N).',
  },
  // Fase 11 F11-G1 — teacher-generation.
  GEN_PARAMETROS_INVALIDOS: {
    mensaje: 'Parámetros de generación de ejercicios inválidos.',
    accion:
      'Verifica que `numEjercicios` está entre 1 y 50, `tipos` no está vacío, y `dificultadMin <= dificultadMax`.',
  },
  GEN_CHUNKS_VACIOS: {
    mensaje: 'No hay chunks de temario suficientes para generar ejercicios.',
    accion:
      'Ingiere material en la asignatura con `teacher ingest` (en Pi: `/teacher:ingest`) antes de generar.',
  },
  GEN_LLM_JSON_INVALIDO: {
    mensaje: 'El LLM devolvió un JSON que no encaja con el esquema esperado.',
    accion:
      'Reintenta con más `--max-tokens-salida` o con otro modelo. Si se repite, reduce el alcance del comando.',
  },
  GEN_INSUFICIENTES_EJERCICIOS: {
    mensaje: 'Menos del 50% de los ejercicios pedidos se han generado correctamente.',
    accion:
      'Indica problemas sistemáticos (modelo flojo, chunks irrelevantes, parámetros raros). Revisa el material ingerido y la configuración LLM.',
  },
  GEN_CITA_NO_VERIFICABLE: {
    mensaje:
      'El LLM citó un fragmento que no aparece literalmente en el chunk fuente: posible alucinación.',
    accion:
      'El ejercicio NO se publica. Se prefiere generar menos ejercicios a publicar contenido inventado.',
  },
  CORRECTION_ENTREGA_VACIA: {
    mensaje: 'La entrega del alumno no contiene texto suficiente para ser corregida.',
    accion:
      'Revisa el fichero entregado. Para PDFs escaneados, ejecuta primero el pipeline OCR; para entregas de texto, exige al menos 50 caracteres.',
  },
  CORRECTION_FORMATO_NO_SOPORTADO: {
    mensaje:
      'El formato de la entrega no se reconoce. Solo se admiten `texto`, `markdown` y `pdf`.',
    accion: 'Convierte la entrega a uno de los formatos admitidos antes de invocar la evaluación.',
  },
  CORRECTION_CITA_NO_VERIFICABLE: {
    mensaje:
      'El LLM citó un fragmento que no aparece literalmente en la entrega del alumno: posible alucinación del corrector.',
    accion:
      'Ese criterio queda con puntuación 0 y aviso explícito en el informe. Revisa el feedback antes de comunicarlo al alumno.',
  },
  CORRECTION_LLM_JSON_INVALIDO: {
    mensaje: 'El LLM devolvió un JSON que no encaja con el formato de puntuación esperado.',
    accion:
      'Ese criterio queda con puntuación 0 y aviso tipado. Si afecta a varios criterios, prueba con otro modelo o sube su capacidad de razonamiento.',
  },
  CORRECTION_NOTA_FUERA_DE_RANGO: {
    mensaje: 'La nota ponderada calculada cae fuera del rango permitido por la rúbrica.',
    accion:
      'No se entrega informe al alumno. Revisa la rúbrica (pesos, descriptores) y reabre el caso al equipo.',
  },
  CLI_GENERATE_OUTPUT_NO_ESCRIBIBLE: {
    mensaje: 'No se ha podido escribir el fichero de salida indicado.',
    accion:
      'Comprueba permisos, espacio en disco y que la carpeta padre exista. Para imprimir por consola, omite `--output`.',
  },
  CLI_RUBRIC_ACCION_INVALIDA: {
    mensaje:
      'La acción para `teacher rubrica` (en Pi: `/teacher:rubrica`) no es válida. Solo se admiten `crear`, `listar`, `eliminar` y `generar-asistida`.',
    accion:
      'Indica una acción válida; consulta `teacher rubrica --help` (en Pi: `/teacher:rubrica`) para ver ejemplos.',
  },
  CLI_CORRECT_ENTREGA_PATH_INVALIDA: {
    mensaje: 'La ruta de la entrega del alumno no existe o no se puede leer.',
    accion:
      'Verifica que la ruta apunta a un fichero regular con permisos de lectura y vuelve a invocar `teacher evaluar` (en Pi: `/teacher:evaluar`).',
  },
  FORUM_PREGUNTA_VACIA: {
    mensaje: 'La pregunta del alumno está vacía o solo contiene espacios.',
    accion: 'Pide al alumno que reformule su pregunta con al menos una frase completa.',
  },
  FORUM_CHUNKS_VACIOS: {
    mensaje: 'No hay material de temario sobre el que buscar contexto para esta pregunta.',
    accion:
      'Ingiere el material de la asignatura con `teacher ingest` (en Pi: `/teacher:ingest`) antes de habilitar el foro.',
  },
  FORUM_LLM_JSON_INVALIDO: {
    mensaje: 'El asistente del foro no produjo una respuesta interpretable.',
    accion:
      'La respuesta se ha abandonado tras un reintento. Si esto se repite, prueba con otro modelo o sube su capacidad de razonamiento.',
  },
  FORUM_CITA_NO_VERIFICABLE: {
    mensaje:
      'El asistente del foro citó un fragmento que no aparece literalmente en el temario: posible alucinación.',
    accion:
      'Esa referencia se ha descartado. Si todas las referencias del párrafo caen, el párrafo se marca como sin evidencia.',
  },
  FORUM_SIN_EVIDENCIA: {
    mensaje:
      'No se ha podido responder a la pregunta con ninguna cita verificable contra el temario.',
    accion:
      'Refuerza el material de la asignatura o reformula la pregunta para que se acerque a algún tema indexado.',
  },
  EXPORT_TIPO_NO_SOPORTADO: {
    mensaje: 'El tipo de artefacto a exportar no se reconoce.',
    accion:
      'Usa uno de los tipos admitidos: `ejercicio`, `lote_ejercicios`, `rubrica`, `correccion`, `bibliografia`, `grafo` o `calendar`.',
  },
  EXPORT_FORMATO_NO_SOPORTADO: {
    mensaje: 'El formato de exportación solicitado no se reconoce.',
    accion: 'Usa `md` para Markdown o `latex` para LaTeX.',
  },
  EXPORT_DATO_INCONSISTENTE: {
    mensaje: 'El contenido a exportar no encaja con el tipo de artefacto declarado.',
    accion:
      'Revisa la forma del campo `dato` (criterios para rúbrica, puntuaciones para evaluación, etc.) antes de invocar `exportar`.',
  },
  CLI_FORO_PREGUNTA_VACIA: {
    mensaje: 'La pregunta del foro está vacía o solo contiene espacios.',
    accion:
      'Pide al alumno que reformule su pregunta con al menos una frase completa antes de invocar `teacher foro` (en Pi: `/teacher:foro`).',
  },
  CLI_EXPORTAR_ARTEFACTO_INVALIDO: {
    mensaje: 'El fichero de artefacto no encaja con la forma esperada para exportación.',
    accion:
      'Verifica que el JSON tiene los campos `tipo` (de la lista cerrada) y `dato` con la forma adecuada.',
  },
  CLI_EXPORTAR_PATH_INVALIDO: {
    mensaje: 'La ruta del artefacto a exportar no existe o no se puede leer.',
    accion:
      'Verifica que la ruta apunta a un fichero JSON regular con permisos de lectura y vuelve a invocar `teacher exportar` (en Pi: `/teacher:exportar`).',
  },
} as const satisfies Record<string, EntradaI18n>;

export function traducir(codigo: CodigoError | string): EntradaI18n {
  if (codigo in I18N_ERRORS) {
    return I18N_ERRORS[codigo as keyof typeof I18N_ERRORS];
  }
  return {
    mensaje: `Se ha producido un error no clasificado: ${codigo}.`,
    accion: 'Reporta este código al equipo. Ejecuta con --verbose para más detalle.',
  };
}
