/**
 * @module @uni-686f6c61/core/errors/codigos
 *
 * Catálogo cerrado de códigos de error del monorepo. Cualquier error
 * tipado del sistema debe usar uno de estos códigos.
 *
 * Reglas:
 * - Un código por situación operativa distinta.
 * - Prefijo de dominio: `CFG_` (config), `LLM_` (router LLM),
 *   `EMB_` (embeddings), `OLLAMA_` (política de host), `BUDGET_`,
 *   `ID_` (utilidades).
 * - Los códigos son `as const`: el tipo `CodigoError` se infiere y
 *   garantiza exhaustividad en switch.
 *
 */

export const CODIGOS_ERROR = {
  // Configuración
  CFG_PERFIL_FALTANTE: 'CFG_PERFIL_FALTANTE',
  CFG_PERFIL_DESCONOCIDO: 'CFG_PERFIL_DESCONOCIDO',
  CFG_CUSTOM_SIN_MODELOS: 'CFG_CUSTOM_SIN_MODELOS',
  CFG_CAMPO_DESCONOCIDO: 'CFG_CAMPO_DESCONOCIDO',
  CFG_MODELO_DESCONOCIDO: 'CFG_MODELO_DESCONOCIDO',
  CFG_SCHEMA_VERSION_FUTURA: 'CFG_SCHEMA_VERSION_FUTURA',
  CFG_INVALID: 'CFG_INVALID',
  /**
   * SF1-05: el documento de configuración supera el tamaño máximo
   * permitido (1 MiB). Se detecta antes de invocar al parser YAML para
   * acotar superficie de ataque por documento patológico.
   */
  CONFIG_TOO_LARGE: 'CONFIG_TOO_LARGE',
  // LLM
  LLM_PROVEEDOR_FALLO: 'LLM_PROVEEDOR_FALLO',
  LLM_TODOS_FALLARON: 'LLM_TODOS_FALLARON',
  /**
   * Tier del modelo seleccionado por el perfil es inferior al `minimumTier`
   * exigido por la tarea. Único código de la situación (PRD HU-23).
   */
  LLM_TIER_INSUFICIENTE: 'LLM_TIER_INSUFICIENTE',
  /**
   * SF1-06: la factory LLM recibe un proveedor que no coincide con
   * ninguno de los soportados. Antes era un `throw new Error` genérico
   * que escapaba al contrato de errores tipados del monorepo.
   */
  LLM_PROVEEDOR_DESCONOCIDO: 'LLM_PROVEEDOR_DESCONOCIDO',
  /**
   * El flag `--require-llm` prohíbe degradar a plantilla determinista
   * cuando el proveedor LLM falla o no devuelve una respuesta usable.
   * Metadatos: `{ etiqueta?, motivo }`.
   */
  LLM_REQUIERE_NO_DEGRADAR: 'LLM_REQUIERE_NO_DEGRADAR',
  // Credenciales
  MISSING_API_KEY: 'MISSING_API_KEY',
  // Política de mocks (SF1-01, TM1-03): el modo mock requiere doble llave.
  MOCK_MODE_FORBIDDEN_IN_PRODUCTION: 'MOCK_MODE_FORBIDDEN_IN_PRODUCTION',
  // Embeddings
  EMB_PROVEEDOR_FALLO: 'EMB_PROVEEDOR_FALLO',
  EMB_BACKEND_DESCONOCIDO: 'EMB_BACKEND_DESCONOCIDO',
  EMB_CAMBIO_BACKEND_SIN_CONFIRMAR: 'EMB_CAMBIO_BACKEND_SIN_CONFIRMAR',
  EMB_DIM_NO_SOPORTADA: 'EMB_DIM_NO_SOPORTADA',
  EMB_MODELO_NO_PERMITIDO: 'EMB_MODELO_NO_PERMITIDO',
  /**
   * Fase 10: la API multimodal recibe argumentos inválidos. Casos
   * típicos: ni texto ni imagen, imagen sin `imagenMime`, MIME no
   * soportado (la API Voyage acepta `image/png`, `image/jpeg`,
   * `image/webp`, `image/gif`), blob vacío. El driver valida antes
   * de tocar la red. Metadatos: `{ proveedor, motivo }`.
   */
  EMB_INPUT_INVALIDO: 'EMB_INPUT_INVALIDO',
  // Ollama host policy (ADR-008 v1.1)
  OLLAMA_HOST_NOT_ALLOWED: 'OLLAMA_HOST_NOT_ALLOWED',
  OLLAMA_HOST_INVALID: 'OLLAMA_HOST_INVALID',
  // Presupuesto (ADR-009 v1.1)
  BUDGET_EXCEEDED: 'BUDGET_EXCEEDED',
  // Utilidades
  ID_INVALIDO: 'ID_INVALIDO',
  // Fase 2 — teacher-kb: ingesta y parser
  INGEST_PDF_INVALIDO: 'INGEST_PDF_INVALIDO',
  /** Fichero de ingesta por encima de la cota de bytes (anti-DoS). */
  INGEST_FICHERO_DEMASIADO_GRANDE: 'INGEST_FICHERO_DEMASIADO_GRANDE',
  /**
   * Fase 10: el PDF entregado está cifrado y exige una contraseña que
   * el sistema no posee. `pdfjs-dist` levanta `PasswordException` con
   * `code: 1 (NEED_PASSWORD)` o `code: 2 (INCORRECT_PASSWORD)`. La
   * ingesta no maneja PDFs protegidos en el modo desatendido: el
   * extractor de imágenes y el parser textual rechazan el documento
   * con este código en lugar de propagar la excepción opaca de pdfjs.
   * El profesor debe desproteger el PDF antes de re-ingerirlo.
   */
  INGEST_PDF_PROTEGIDO: 'INGEST_PDF_PROTEGIDO',
  INGEST_MIME_DESCONOCIDO: 'INGEST_MIME_DESCONOCIDO',
  PARSER_NOT_IMPLEMENTED: 'PARSER_NOT_IMPLEMENTED',
  KB_SOURCE_NO_ENCONTRADA: 'KB_SOURCE_NO_ENCONTRADA',
  /**
   * HU-31: el contenido de un Jupyter notebook no encaja con el schema
   * nbformat 4.x esperado. Cubre JSON malformado, schema incompatible,
   * fichero excesivamente grande, número de celdas patológico, etc.
   */
  IPYNB_FORMAT_INVALIDO: 'IPYNB_FORMAT_INVALIDO',
  /**
   * HU-33: un fichero de código supera el tamaño máximo duro (32 MiB).
   * El parser AST de código rechaza el fichero sin parsearlo para
   * acotar superficie de ataque y consumo de memoria.
   */
  CODE_FILE_TOO_LARGE: 'CODE_FILE_TOO_LARGE',
  /**
   * HU-30: el modelo `.traineddata` descargado para Tesseract no
   * coincide con el SHA-256 esperado por el manifest. Se aborta antes
   * de pasar el modelo al worker (TM2-16, política descarga OCR).
   */
  OCR_LANGDATA_CHECKSUM_MISMATCH: 'OCR_LANGDATA_CHECKSUM_MISMATCH',
  /**
   * HU-30: no hay forma de obtener el modelo `.traineddata` requerido
   * (URL no accesible, cache rota, permisos, etc.). Se lanza antes de
   * intentar OCR.
   */
  OCR_LANGDATA_UNAVAILABLE: 'OCR_LANGDATA_UNAVAILABLE',
  /**
   * HU-30: Tesseract no devuelve texto para ninguna página tras correr
   * sobre el PDF escaneado. El documento queda marcado `needs_review`.
   */
  OCR_NO_TEXT_EXTRACTED: 'OCR_NO_TEXT_EXTRACTED',
  /**
   * HU-32: la conversión de un fichero PPTX a PDF mediante LibreOffice
   * headless ha fallado. Agrupa cualquier causa: binario no encontrado,
   * versión insegura, timeout del proceso, ruta de salida vacía o
   * cualquier error reportado por el propio LibreOffice. La causa
   * concreta se discrimina en `metadatos.razon`.
   */
  KB_CONVERSION_PPTX_FALLO: 'KB_CONVERSION_PPTX_FALLO',
  /**
   * HU-32 (TM2-18): el binario de LibreOffice no se ha encontrado en el
   * PATH del proceso. Subcódigo discriminado de `KB_CONVERSION_PPTX_FALLO`
   * para mensajes accionables de instalación por SO.
   */
  LIBREOFFICE_NOT_FOUND: 'LIBREOFFICE_NOT_FOUND',
  /**
   * HU-32 (TM2-18): el binario de LibreOffice instalado es de una
   * versión vulnerable a CVE-2024-12425 y CVE-2024-12426 (versiones
   * inferiores a 24.8.4). Se rechaza ejecutar la conversión.
   */
  LIBREOFFICE_VERSION_UNSUPPORTED: 'LIBREOFFICE_VERSION_UNSUPPORTED',
  // Fase 2 mini-iteración HU-39 + HU-40 (ADR-021): categorización y validación
  /** Salida del LLM nombrador no encaja con el schema zod tras reintento (TM2-03). */
  KB_LLM_NAMING_SCHEMA_INVALIDO: 'KB_LLM_NAMING_SCHEMA_INVALIDO',
  /** Una acción de validación humana falla la verificación (pertenencia, existencia, etc.). */
  KB_VALIDATION_ACCION_INVALIDA: 'KB_VALIDATION_ACCION_INVALIDA',
  /** Operación referida a una taxonomía que no existe en la BD. */
  KB_TAXONOMIA_NO_ENCONTRADA: 'KB_TAXONOMIA_NO_ENCONTRADA',
  /**
   * Se exige una taxonomía validada pero existe con status != 'validated'
   * (`proposed`, `superseded`, `rejected`). Semánticamente distinto de
   * `KB_TAXONOMIA_NO_ENCONTRADA`: aquí la fila existe pero no está validada.
   */
  KB_TAXONOMIA_NO_VALIDADA: 'KB_TAXONOMIA_NO_VALIDADA',
  /** Se intenta validar una taxonomía que ya está en estado 'validated'. */
  KB_TAXONOMIA_YA_VALIDADA: 'KB_TAXONOMIA_YA_VALIDADA',
  /** Acción de validación hace referencia a un topic que no existe. */
  KB_TOPIC_NO_ENCONTRADO: 'KB_TOPIC_NO_ENCONTRADO',
  /** Intento de insertar una arista de prerrequisito que ya existe (colisión UNIQUE). */
  KB_PRERREQUISITO_DUPLICADO: 'KB_PRERREQUISITO_DUPLICADO',
  // Fase 2 mini-iteración HU-38 + HU-44 (ADR-025, ADR-026): búsqueda híbrida
  // y manifiestos bidireccionales con staleness.
  /**
   * TM2-22a: parámetro `alpha` de la búsqueda híbrida fuera del rango
   * permitido `[0, 1]` o no finito (NaN, Infinity). Se valida antes de
   * ejecutar la fusión lineal para evitar scores inválidos.
   */
  KB_BUSQUEDA_ALPHA_INVALIDO: 'KB_BUSQUEDA_ALPHA_INVALIDO',
  /**
   * TM2-22b: parámetro `topK` de la búsqueda híbrida fuera del rango
   * permitido `[1, 100]` o no entero. Acota el coste de la búsqueda
   * (DoS local por consumo de CPU/memoria, RGPD art. 32).
   */
  KB_BUSQUEDA_TOPK_INVALIDO: 'KB_BUSQUEDA_TOPK_INVALIDO',
  /**
   * Reservado para uso futuro si se expone la DSL FTS5 al caller. En la
   * mini-iteración HU-38 la sanitización por whitelist Unicode evita
   * llegar a este caso (degradación silenciosa con `decisiones.ftsOmitido`).
   */
  KB_BUSQUEDA_FTS_QUERY_INVALIDA: 'KB_BUSQUEDA_FTS_QUERY_INVALIDA',
  /**
   * HU-44: `registrarManifiesto` recibió un `chunkId` que no existe en
   * la tabla `chunks`. La transacción se revierte por completo.
   */
  KB_MANIFIESTO_CHUNK_INEXISTENTE: 'KB_MANIFIESTO_CHUNK_INEXISTENTE',
  /**
   * HU-44: violación de UNIQUE al insertar en `manifest_artifacts`
   * (`artifact_id` ya registrado) o en `manifests` (par
   * `(artifact_id, chunk_id)` repetido si aplica).
   */
  KB_MANIFIESTO_DUPLICADO: 'KB_MANIFIESTO_DUPLICADO',
  /**
   * HU-44: operación que requiere un artefacto existente (consulta,
   * marcado stale estricto) sobre un `artifactId` inexistente.
   */
  KB_MANIFIESTO_ARTEFACTO_NO_ENCONTRADO: 'KB_MANIFIESTO_ARTEFACTO_NO_ENCONTRADO',
  /**
   * HU-44: `registrarManifiesto` o `consultarArtefacto` recibió un
   * `kind` fuera de la lista cerrada documentada en
   * `architecture-hu38-hu44.md` § 4.2. Lista cerrada para evitar
   * fragmentación silenciosa por mayúsculas o sinónimos.
   */
  KB_MANIFIESTO_KIND_INVALIDO: 'KB_MANIFIESTO_KIND_INVALIDO',
  /**
   * HU-44: `registrarManifiesto` recibió un `sourceModule` fuera de la
   * lista cerrada documentada en `architecture-hu38-hu44.md` § 4.2.
   * Se separa de `KB_MANIFIESTO_KIND_INVALIDO` para que un consumidor
   * que haga `switch` sobre el código sepa exactamente qué validó mal
   * el caller (kind vs sourceModule) sin tener que parsear el mensaje.
   */
  KB_MANIFIESTO_SOURCE_MODULE_INVALIDO: 'KB_MANIFIESTO_SOURCE_MODULE_INVALIDO',
  // =========================================================================
  // Fase 2 mini-iteración HU-41 + HU-42 (ADR-027 + ADR-028):
  // calendario YAML/iCal, binding, detección de huecos.
  // =========================================================================
  /**
   * HU-41 (TM2.1-01..04): el `calendar.yml` falla validación Zod, contiene
   * valores fuera de enum, fechas no ISO, tema_ids fuera de la regex, o
   * tamaño/forma inválida tras el parser YAML.
   */
  KB_CALENDAR_YAML_INVALIDO: 'KB_CALENDAR_YAML_INVALIDO',
  /**
   * HU-41 (TM2.1-01..04): el `.ics` no parsea, le faltan cabeceras, un
   * VEVENT está corrupto, un tema_id extraído de la DESCRIPTION viola la
   * regex, o un RRULE patológico fue rechazado.
   */
  KB_CALENDAR_ICAL_INVALIDO: 'KB_CALENDAR_ICAL_INVALIDO',
  /**
   * HU-41 (binding): un `tema_id` referenciado por el calendario no existe
   * en la tabla `topics`. Se valida antes de insertar para preservar
   * integridad referencial en `calendar_bindings`.
   */
  KB_CALENDAR_TEMA_DESCONOCIDO: 'KB_CALENDAR_TEMA_DESCONOCIDO',
  /**
   * HU-41 (binding): `aplicarBinding` recibió un `sessionId` que no existe
   * en `calendar_sessions`. La transacción se revierte por completo.
   */
  KB_CALENDAR_SESION_NO_ENCONTRADA: 'KB_CALENDAR_SESION_NO_ENCONTRADA',
  /**
   * HU-41 (TM2.1-03): la ruta recibida por `importarCalendario` está fuera
   * del directorio permitido, contiene `..` literal, apunta a un symlink
   * o no es un fichero regular accesible. Defensa contra path traversal.
   */
  KB_CALENDAR_RUTA_INVALIDA: 'KB_CALENDAR_RUTA_INVALIDA',
  /**
   * HU-41 (TM2.1-02): el `.ics` o `calendar.yml` supera el límite de
   * tamaño (1 MiB) o el `.ics` contiene más de 10 000 VEVENT. DoS por
   * documento patológico.
   */
  KB_CALENDAR_DEMASIADO_GRANDE: 'KB_CALENDAR_DEMASIADO_GRANDE',
  /**
   * HU-41: la opción `formato` no es `'yaml'` ni `'ical'`, o la extensión
   * del fichero al autodetectar no es reconocible.
   */
  KB_CALENDAR_FORMATO_INVALIDO: 'KB_CALENDAR_FORMATO_INVALIDO',
  // =========================================================================
  // Fase 2 mini-iteración HU-43 (ADR-017 v2, ADR-029, ADR-030, ADR-031):
  // skin-in-the-game (sandbox y verificadores).
  // =========================================================================
  /**
   * HU-43.e: `verificarArtefacto` recibe un `chunkId` que no existe en la
   * tabla `chunks`. Único error de precondición que propaga al caller.
   */
  KB_VERIFICACION_CHUNK_INEXISTENTE: 'KB_VERIFICACION_CHUNK_INEXISTENTE',
  /**
   * HU-43.b/V-06: el subproceso del sandbox excedió `code_timeout_ms` y
   * fue matado con SIGKILL. Capturado por `verificarCodigo` y reflejado
   * como `status='fallo'` en el registro.
   */
  KB_SKIN_TIMEOUT: 'KB_SKIN_TIMEOUT',
  /**
   * HU-43.b/V-18: stdout o stderr del subproceso excedió la cota dura
   * (1 MiB por defecto). El proceso se mata con SIGKILL.
   */
  KB_SKIN_OUTPUT_DEMASIADO_GRANDE: 'KB_SKIN_OUTPUT_DEMASIADO_GRANDE',
  /**
   * HU-43.b/ADR-031: el AST allowlist Python rechazó un import o llamada
   * prohibida (`os`, `subprocess`, `socket`, `ctypes`, `__import__`, etc.).
   * Reservado; Python se ejecuta vía `-I -B -E -S` sin AST allowlist en
   * HU-43 (Sympy diferido).
   */
  KB_SKIN_PYTHON_IMPORT_PROHIBIDO: 'KB_SKIN_PYTHON_IMPORT_PROHIBIDO',
  /**
   * HU-43.b/ADR-031: el AST detectó `sympify` o `parse_expr` sin
   * `evaluate=False`. Reservado para futura activación de Sympy.
   */
  KB_SKIN_PYTHON_SYMPIFY_INSEGURO: 'KB_SKIN_PYTHON_SYMPIFY_INSEGURO',
  /**
   * HU-43.b: `python3` no está en `PATH` y `verificarCodigo` recibió un
   * chunk con `lenguaje='python'`. Warning estructurado; el resultado es
   * `needs_review`, no se aborta.
   */
  KB_SKIN_PYTHON_NO_DISPONIBLE: 'KB_SKIN_PYTHON_NO_DISPONIBLE',
  /**
   * HU-43.f/R-02: `prlimit` no está disponible en la plataforma. El
   * aislamiento queda registrado como `medio` o `minimo`.
   */
  KB_SKIN_RLIMIT_NO_DISPONIBLE: 'KB_SKIN_RLIMIT_NO_DISPONIBLE',
  /**
   * HU-43.f/R-03/V-08: `unshare -rn` y `firejail --net=none` no
   * disponibles; el aislamiento de red cae a `parcial` o `minimo`.
   */
  KB_SKIN_NETWORK_ISOLATION_PARCIAL: 'KB_SKIN_NETWORK_ISOLATION_PARCIAL',
  /**
   * HU-43.f/§6: el aislamiento detectado es `minimo` y se solicitó
   * verificar código (`python`, `bash`, `js`, `ts`). Fail-loud antes del
   * spawn: el sistema rehúsa ejecutar sin garantías mínimas.
   */
  KB_SKIN_AISLAMIENTO_INSUFICIENTE: 'KB_SKIN_AISLAMIENTO_INSUFICIENTE',
  /**
   * HU-43.b/V-17: `verificarCodigo` recibió un lenguaje fuera del set
   * `{js,ts,javascript,typescript,python,bash}`. Resultado `needs_review`
   * con detalle; no se ejecuta nada.
   */
  KB_SKIN_LENGUAJE_NO_SOPORTADO: 'KB_SKIN_LENGUAJE_NO_SOPORTADO',
  /**
   * HU-43.a/ADR-030: la expresión enviada a `verificarFormula` no pudo
   * parsearse con mathjs.parse (sintaxis inválida).
   */
  KB_SKIN_FORMULA_INVALIDA: 'KB_SKIN_FORMULA_INVALIDA',
  /**
   * HU-43.a/ADR-030: la expresión contiene un identificador o llamada a
   * función fuera del allowlist (eval, import, Function, process,
   * AccessorNode con propiedades arbitrarias, etc.). Defensa contra
   * CVE-2026-40897 y CVE-2026-41139.
   */
  KB_SKIN_FORMULA_FUERA_DE_ALLOWLIST: 'KB_SKIN_FORMULA_FUERA_DE_ALLOWLIST',
  /**
   * HU-43.c: la tabla Markdown está mal formada (sin cabecera, sin
   * separador, columnas inconsistentes) y no puede analizarse.
   */
  KB_SKIN_TABLA_INVALIDA: 'KB_SKIN_TABLA_INVALIDA',
  /**
   * Fase 10 bloque A8: el verificador de imagen (`verificarImagen`)
   * no ha podido completar la verificación anti-alucinación. Causas
   * típicas:
   *   - El driver vision lanzó un error tipado (timeout, 401, body
   *     inesperado). Se propaga como causa anidada.
   *   - El calculador de similitud textual falló (modelo no cargado,
   *     dimensiones incompatibles).
   *   - La imagen es inválida (blob vacío, MIME no soportado).
   *
   * El caller (typically la capa de respuesta al alumno) debe tratar
   * este error como "cita NO verificada" y mostrarla con etiqueta
   * explícita. El sistema NO bloquea la respuesta; sólo señala
   * inverificable.
   *
   * Metadatos: `{ motivo, modelo, tiempoMs? }`.
   */
  KB_SKIN_VERIFICACION_IMAGEN_FALLIDA: 'KB_SKIN_VERIFICACION_IMAGEN_FALLIDA',
  // =========================================================================
  // Fase 2 mini-iteración HU-48 (ADR-032, ADR-033): cifrado en reposo
  // AES-256-GCM por chunk + keystore jerárquico. Cierre TM2-05.
  // =========================================================================
  /**
   * HU-48: el keystore no pudo obtener una clave maestra para la asignatura.
   * Se ha agotado la cascada de backends (keychain SO → fichero 0o600 → env
   * var con opt-in). El error indica en `metadatos.backendsConsultados` los
   * backends que se han intentado y la razón de cada fallo, sin filtrar
   * paths sensibles.
   */
  KB_ENCRYPTION_KEY_NOT_FOUND: 'KB_ENCRYPTION_KEY_NOT_FOUND',
  /**
   * HU-48: error genérico de descifrado no clasificable como tamper ni
   * como AAD mismatch. Cubre ciphertext malformado (longitud inválida,
   * authTag con longitud distinta de 16, etc.). Defensa antes de invocar
   * `setAuthTag` para no filtrar información por el mensaje de OpenSSL.
   */
  KB_ENCRYPTION_DECRYPT_FAILED: 'KB_ENCRYPTION_DECRYPT_FAILED',
  /**
   * HU-48: `decipher.final()` ha fallado por authTag inválido. Indica
   * manipulación del ciphertext, del IV o del authTag en disco. El mensaje
   * sugiere restaurar desde backup. Sin distinción de timing observable
   * respecto a otros errores criptográficos (mitigación oráculo).
   */
  KB_ENCRYPTION_TAMPER_DETECTED: 'KB_ENCRYPTION_TAMPER_DETECTED',
  /**
   * HU-48: el AAD pasado al descifrado no coincide con el AAD usado al
   * cifrar. Variante específica de tamper para casos de swap entre chunks
   * o asignaturas. Solo se etiqueta así cuando el llamante lo solicita
   * explícitamente con `opciones.etiquetaErrorAAD = true`.
   */
  KB_ENCRYPTION_AAD_MISMATCH: 'KB_ENCRYPTION_AAD_MISMATCH',
  /**
   * HU-48: un backend del keystore falló de forma reportable: spawn
   * devolvió exit code distinto de 0, el binario tardó más de 2 s (timeout
   * abortado con SIGKILL), el binario no estaba en la ruta absoluta
   * esperada, o el fichero `keystore.enc` tiene permisos relajados
   * (`!= 0o600`). El detalle se devuelve en `metadatos` con stderr
   * redactado y sin paths sensibles.
   */
  KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED: 'KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED',
  /**
   * HU-48: el `contexto` AAD (`{asignaturaId, chunkId}`) recibido por
   * `encriptar`/`desencriptar` no supera la validación de formato. Cubre
   * caracteres fuera del regex `^[a-zA-Z0-9_-]{1,N}$` y longitudes UTF-8
   * fuera de rango. Antes se reciclaba `KB_ENCRYPTION_DECRYPT_FAILED` para
   * estos casos, lo que mezclaba errores de validación de entrada con
   * errores criptográficos genuinos y dificultaba el triage operativo.
   *
   * Defensa contra inyección en AAD (TM2-05 exigencia 12). El error se
   * lanza ANTES de cualquier operación con el cipher, así que no filtra
   * información de OpenSSL.
   */
  KB_ENCRYPTION_INVALID_CONTEXT: 'KB_ENCRYPTION_INVALID_CONTEXT',
  /**
   * HU-49 (cierre QA): el `asignaturaId` recibido por `insertarChunk`,
   * `reindexarConCifrado` o cualquier ruta de `chunks.ts` no cumple el
   * regex `^[a-zA-Z0-9_-]{1,64}$`. Defensa contra shell-injection y
   * AAD-swap aguas abajo. Antes se reciclaba
   * `KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED`, lo que mezclaba un error de
   * validación de entrada con fallos genuinos del backend del keystore
   * y dificultaba el triage operativo. Semánticamente, este código indica
   * "validación del id de asignatura falló antes de tocar la BD" sin
   * acoplarse al keystore.
   */
  KB_VALIDATION_ASIGNATURA_ID_INVALIDO: 'KB_VALIDATION_ASIGNATURA_ID_INVALIDO',
  // =========================================================================
  // Fase 2 mini-iteración HU-34 (ADR-020, ADR-034, ADR-035, ADR-036):
  // safeFetch (SSRF) y parsers de URL y vídeo. Cierre TM2-01.
  // =========================================================================
  /**
   * HU-34/ADR-020 §regla 1: la URL usa un esquema fuera de la whitelist
   * cerrada `{http, https}`. Cubre `file://`, `gopher://`, `dict://`,
   * `ldap://`, `javascript:`, `data:`, etc. El error se lanza ANTES de
   * tocar la red.
   */
  KB_URL_ESQUEMA_PROHIBIDO: 'KB_URL_ESQUEMA_PROHIBIDO',
  /**
   * HU-34/ADR-020 §regla 2: la URL usa `http://` y `allowHttp=false`. El
   * profesor debe activar el opt-in explícito si su caso lo requiere o
   * reescribir la URL como `https://`.
   */
  KB_URL_HTTP_NO_PERMITIDO: 'KB_URL_HTTP_NO_PERMITIDO',
  /**
   * HU-34/ADR-020 §reglas 3-4: la resolución DNS, una IP literal en
   * cualquier notación (decimal, hex, octal, IPv6 mapeada/NAT64/6to4/
   * Teredo) o un hop de redirect cae en un bloque privado, loopback,
   * link-local, ULA o hostname de metadata cloud (AWS/Azure/GCP/Oracle/
   * Alibaba). El error se emite también en el bus como `URL_FETCH_BLOCKED`.
   */
  KB_URL_SSRF_BLOQUEADA: 'KB_URL_SSRF_BLOQUEADA',
  /**
   * HU-34/ADR-020: la resolución DNS del hostname ha fallado (ENOTFOUND,
   * ESERVFAIL, EAI_AGAIN, etc.). Distinto de SSRF: el host es legítimo
   * pero no resuelve. Reintentable tras backoff.
   */
  KB_URL_DNS_FALLIDO: 'KB_URL_DNS_FALLIDO',
  /**
   * HU-34/ADR-020 §regla 6: el `AbortSignal.timeout(timeoutMs)` ha
   * disparado antes de que la respuesta termine. El cuerpo parcial NO se
   * devuelve al caller.
   */
  KB_URL_TIMEOUT: 'KB_URL_TIMEOUT',
  /**
   * HU-34/ADR-020 §regla 7 + ADR-035: el cuerpo acumulado supera
   * `maxBytes` (16 MiB por defecto). La lectura del stream se aborta y
   * los bytes leídos NO se devuelven al caller.
   */
  KB_URL_RESPUESTA_DEMASIADO_GRANDE: 'KB_URL_RESPUESTA_DEMASIADO_GRANDE',
  /**
   * HU-34/ADR-035: el contador de redirects seguidos excede `maxRedirects`
   * (3 por defecto). Cada hop re-resuelve DNS y revalida IP.
   */
  KB_URL_DEMASIADOS_REDIRECTS: 'KB_URL_DEMASIADOS_REDIRECTS',
  /**
   * HU-34/ADR-020 §regla 8: la URL contiene `user:pass@` en el componente
   * authority. Se rechaza antes de tocar la red para no propagar
   * credenciales del profesor.
   */
  KB_URL_CREDENCIALES_EN_URL: 'KB_URL_CREDENCIALES_EN_URL',
  /**
   * HU-34 (TM3-08): el `Content-Type` de la respuesta no figura en la
   * whitelist del parser (`text/html`, `text/plain`,
   * `application/xhtml+xml`, `text/vtt`, `application/x-subrip`).
   */
  KB_URL_CONTENT_TYPE_NO_SOPORTADO: 'KB_URL_CONTENT_TYPE_NO_SOPORTADO',
  /**
   * HU-34: el `Content-Type` declara un charset que el `TextDecoder` de
   * Node no soporta. Se rechaza antes de pasar al parser HTML para evitar
   * mojibake silencioso.
   */
  KB_URL_CHARSET_NO_SOPORTADO: 'KB_URL_CHARSET_NO_SOPORTADO',
  /**
   * HU-34 (TM3-05): la respuesta declara un `Content-Encoding` no soportado.
   * `gzip`, `deflate` y `br` se aceptan porque fetch entrega el cuerpo ya
   * descodificado y `safeFetch` aplica el límite sobre el stream leído.
   */
  KB_URL_CONTENT_ENCODING_NO_SOPORTADO: 'KB_URL_CONTENT_ENCODING_NO_SOPORTADO',
  /**
   * HU-34: el wrapper de captions YouTube/Vimeo no consiguió ningún
   * subtítulo público accesible para el vídeo solicitado. Sugiere subir
   * manualmente `.vtt` o `.srt`.
   */
  KB_VIDEO_TRANSCRIPT_UNAVAILABLE: 'KB_VIDEO_TRANSCRIPT_UNAVAILABLE',
  /**
   * HU-34: el `.vtt` o `.srt` descargado no parsea como WebVTT/SubRip
   * (cabecera ausente, timestamps mal formados, bloques corruptos).
   */
  KB_VIDEO_SUBTITLE_FORMATO_INVALIDO: 'KB_VIDEO_SUBTITLE_FORMATO_INVALIDO',
  // =========================================================================
  // Fase 3 hito 3 — teacher-bibliography (HU-BIB.a..h, ADR-037, ADR-038):
  // verificación de referencias contra Crossref, OpenAlex, arXiv y Open Library.
  // Cierre threat model TM-BIB (12 condiciones obligatorias).
  // =========================================================================
  /**
   * HU-BIB (TM-BIB-03): la `lookup_key` de la caché no encaja con la
   * regex obligatoria `^(doi|isbn|arxiv|openalex):[A-Za-z0-9._\-/+=]{1,128}$`.
   * Defensa contra inyección SQL/cache poisoning antes de tocar la BD.
   */
  KB_BIB_LOOKUP_KEY_INVALID: 'KB_BIB_LOOKUP_KEY_INVALID',
  /**
   * HU-BIB: DOI no encontrado por Crossref (404 HTTP). Se diferencia
   * de `PROVIDER_UNAVAILABLE` para que el caller distinga entre "el
   * dato no existe" y "el proveedor no responde".
   */
  KB_BIB_DOI_NOT_FOUND: 'KB_BIB_DOI_NOT_FOUND',
  /**
   * HU-BIB: ISBN no encontrado por Open Library (respuesta `{}`). Mismo
   * razonamiento que `KB_BIB_DOI_NOT_FOUND`.
   */
  KB_BIB_ISBN_NOT_FOUND: 'KB_BIB_ISBN_NOT_FOUND',
  /**
   * HU-BIB (TM-BIB-06): el proveedor devuelve 429. La sugerencia de
   * espera se acota a `[1, 300]` segundos como mensaje accionable; el
   * paquete NO reintenta automáticamente.
   */
  KB_BIB_RATE_LIMITED: 'KB_BIB_RATE_LIMITED',
  /**
   * HU-BIB: 5xx, timeout, JSON malformado, XML malformado, redirect
   * inesperado u otro fallo no clasificable. El cuerpo recibido NO se
   * incluye en el mensaje (TM3-10).
   */
  KB_BIB_PROVIDER_UNAVAILABLE: 'KB_BIB_PROVIDER_UNAVAILABLE',
  /**
   * HU-BIB: el formateador APA no puede producir cita porque el tipo
   * está fuera del catálogo o falta metadata obligatoria para ese tipo.
   */
  KB_BIB_APA_FORMAT_FAILED: 'KB_BIB_APA_FORMAT_FAILED',
  /**
   * HU-BIB (TM-BIB-02): el XML Atom de arXiv contiene una declaración
   * DOCTYPE. Se rechaza explícitamente antes de pasar al parser para
   * defenderse de XXE y billion laughs.
   */
  KB_BIB_XML_DOCTYPE_REJECTED: 'KB_BIB_XML_DOCTYPE_REJECTED',
  /**
   * HU-BIB (TM-BIB-05, TM-BIB-11): el email del polite pool falla la
   * validación regex (carácter de control, CRLF, formato incorrecto).
   * Se ignora y se cae al User-Agent genérico; no se lanza al caller
   * para no romper la verificación por mala config.
   */
  KB_BIB_CONTACT_EMAIL_INVALID: 'KB_BIB_CONTACT_EMAIL_INVALID',
  // =========================================================================
  // Fase 3 hito final — teacher-graph 0.1.0 (ADR-039, threat model graph).
  // Migración 008 + 8 exigencias del Paranoico + 13 tests adversariales.
  // =========================================================================
  /**
   * teacher-graph: el grafo (o el subgrafo de `kind='prerequisito'`) contiene
   * un ciclo. La detección sucede en `ciclos.ts` o como precondición de
   * `guardarGrafo`. El error incluye en `metadatos.ciclos` el listado de
   * ids implicados.
   */
  KB_GRAPH_CICLO_DETECTADO: 'KB_GRAPH_CICLO_DETECTADO',
  /**
   * teacher-graph: análisis estructural detecta un concepto sin aristas
   * entrantes ni salientes. Warning estructurado emitido por `analisis.ts`.
   */
  KB_GRAPH_NODO_HUERFANO: 'KB_GRAPH_NODO_HUERFANO',
  /**
   * teacher-graph: stub `renderizarSvg` o el render real falla (binario
   * mermaid-cli no disponible, timeout, etc.). En 0.1.0 siempre lo lanza
   * el stub porque la implementación SVG está diferida.
   */
  KB_GRAPH_RENDER_FAILED: 'KB_GRAPH_RENDER_FAILED',
  /**
   * teacher-graph: el `kind` de una arista cae fuera del enum cerrado de
   * `AristaKind`. Se lanza en validación TS y como red de seguridad cuando
   * el motor SQLite rechaza por CHECK.
   */
  KB_GRAPH_KIND_INVALIDO: 'KB_GRAPH_KIND_INVALIDO',
  /**
   * teacher-graph: el `score` de una arista cae fuera de `[0.0, 1.0]` o no
   * es finito. Se lanza en validación TS y como red de seguridad cuando el
   * motor SQLite rechaza por CHECK.
   */
  KB_GRAPH_SCORE_INVALIDO: 'KB_GRAPH_SCORE_INVALIDO',
  /**
   * teacher-graph: `extraerGrafo` recibió un `temaId` que no existe en
   * `topics`. La extracción no puede continuar.
   */
  KB_GRAPH_TEMA_NO_ENCONTRADO: 'KB_GRAPH_TEMA_NO_ENCONTRADO',
  /**
   * teacher-graph (TM-GRAPH-03): grafo excede los límites duros de tamaño
   * (más de 1000 nodos o más de 10000 aristas). Defensa contra DoS
   * algorítmico antes de tocar la BD.
   */
  KB_GRAPH_LIMIT_EXCEEDED: 'KB_GRAPH_LIMIT_EXCEEDED',
  /**
   * teacher-graph (TM-GRAPH-03): `detectarCiclos` o `cadenasPrereqProfundas`
   * supera la cota de profundidad de DFS (256). Indica un grafo patológico
   * o una cadena de prerrequisitos demasiado larga; defensa contra agotar
   * memoria del proceso.
   */
  KB_GRAPH_DEPTH_EXCEEDED: 'KB_GRAPH_DEPTH_EXCEEDED',
  /**
   * teacher-graph (TM-GRAPH-02): un `topic_id` o `node_id` no cumple la
   * regex `^[A-Za-z0-9._\-]{1,128}$`. Defensa preventiva contra SQLi y
   * caracteres de control antes de tocar la BD.
   */
  KB_GRAPH_INVALID_ID: 'KB_GRAPH_INVALID_ID',
  /**
   * teacher-graph (TM-GRAPH-04): un campo de un `Concepto` supera la cota
   * dura (definicion > 4 KiB, label > 80 chars, chunkIds > 256). Warning
   * estructurado, no error fatal: el campo se trunca y el grafo continúa
   * persistiéndose.
   */
  KB_GRAPH_FIELD_TRUNCATED: 'KB_GRAPH_FIELD_TRUNCATED',
  // =========================================================================
  // Fase 7 — slash commands `/teacher:*` (ADR-040, threat model TM-SLASH).
  // Validación de rutas y dispatcher con whitelist (TM-SLASH-01, 06, 08).
  // =========================================================================
  /**
   * TM-SLASH-01: la ruta contiene un byte nulo, caracteres de control o
   * un formato sospechoso que `resolverPathSeguro` rechaza antes de
   * tocar el disco.
   */
  KB_PATH_INVALID: 'KB_PATH_INVALID',
  /**
   * TM-SLASH-01: la ruta resuelta queda fuera del `baseDir` permitido
   * (típicamente `process.cwd()`). Cubre payloads `../../etc/passwd`
   * tras `path.normalize` y casos de symlink que escapan del jail.
   */
  KB_PATH_OUTSIDE_CWD: 'KB_PATH_OUTSIDE_CWD',
  /**
   * TM-SLASH-01: la ruta resuelta apunta a una ubicación reservada del
   * sistema (`/etc`, `/proc`, `/sys`, `/dev`, `/root`, `~/.ssh`,
   * `~/.aws`, `~/.gnupg`).
   */
  KB_PATH_RESERVED: 'KB_PATH_RESERVED',
  /**
   * TM-SLASH-06: el comando solicitado no figura en la whitelist
   * estática de 29 comandos del catálogo `/teacher:*`. El dispatcher
   * rechaza la invocación sin cargar ningún módulo dinámico.
   */
  SLASH_COMANDO_DESCONOCIDO: 'SLASH_COMANDO_DESCONOCIDO',
  /** El comando existe en el catálogo, pero el CLI directo aún no lo ejecuta realmente. */
  SLASH_COMANDO_NO_IMPLEMENTADO: 'SLASH_COMANDO_NO_IMPLEMENTADO',
  /**
   * TM-SLASH-07/08: un argumento de un slash command falla la
   * validación zod (longitud, regex, tipo). El handler no llama al
   * paquete hijo.
   */
  SLASH_ARG_INVALIDO: 'SLASH_ARG_INVALIDO',
  /**
   * TM-SLASH-04: `course.config.yml` está bloqueado por otro proceso
   * (existe `course.config.yml.lock` y no ha expirado).
   */
  SLASH_CONFIG_BLOQUEADO: 'SLASH_CONFIG_BLOQUEADO',
  // =========================================================================
  // Fase 9 — wizard `/teacher:setup` de primer uso (ADR-041).
  // Configuración global del profesor: proveedores LLM + carpeta PDFs +
  // cifrado en reposo opt-in.
  // =========================================================================
  /**
   * Wizard `/teacher:setup`: la llamada al endpoint de descubrimiento de
   * modelos del proveedor falló (5xx, timeout, JSON inválido, redirect
   * inesperado, todos los endpoints de fallback agotados). El detalle
   * concreto va en `metadatos.intentos` con la lista de endpoints
   * intentados y su status. Distinto de `KB_SETUP_API_KEY_INVALIDA`:
   * aquí el problema no es la clave sino la disponibilidad del
   * proveedor o un cambio en su API.
   */
  KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO: 'KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO',
  /**
   * Wizard `/teacher:setup`: el proveedor devolvió 401/403 al
   * descubridor. Indica que la API key proporcionada no es válida o
   * no tiene permisos suficientes. El wizard permite al profesor
   * reintroducirla.
   */
  KB_SETUP_API_KEY_INVALIDA: 'KB_SETUP_API_KEY_INVALIDA',
  /**
   * Wizard `/teacher:setup`: la ruta indicada como `pdfs.raiz` no
   * existe, no es un directorio, no tiene permisos de lectura, o queda
   * fuera del `baseDir` permitido tras `resolverPathSeguro`.
   */
  KB_SETUP_RUTA_PDFS_NO_EXISTE: 'KB_SETUP_RUTA_PDFS_NO_EXISTE',
  /**
   * Wizard `/teacher:setup`: el handshake final falló. Cubre dos casos:
   * (a) la llamada de 1 token al primer LLM activado devolvió error o
   * timeout > 30 s; (b) el embedding local con Transformers.js no
   * produjo un vector. El wizard marca el perfil como incompleto y
   * permite continuar; el código se reporta en el resumen.
   */
  KB_SETUP_HANDSHAKE_FALLIDO: 'KB_SETUP_HANDSHAKE_FALLIDO',
  /**
   * Wizard `/teacher:setup`: otro proceso tiene el `profile.yml`
   * bloqueado (existe `profile.yml.lock` y no ha expirado). El usuario
   * debe esperar o eliminar el lockfile manualmente si está obsoleto.
   */
  KB_SETUP_PERFIL_BLOQUEADO: 'KB_SETUP_PERFIL_BLOQUEADO',
  /**
   * Wizard `/teacher:setup`: la passphrase para cifrar el keystore en
   * reposo no cumple las reglas mínimas (longitud >= 16 caracteres y
   * al menos 3 de las 4 clases: minúscula, mayúscula, dígito, símbolo).
   * El mensaje accionable indica qué clase falta o si la longitud es
   * insuficiente.
   */
  KB_SETUP_CIFRADO_PASSPHRASE_DEBIL: 'KB_SETUP_CIFRADO_PASSPHRASE_DEBIL',
  /**
   * Onboard (fase 9): el caller pasó `rutaPerfilGlobal` pero el fichero
   * no existe. Indica que el profesor intentó crear una asignatura sin
   * haber ejecutado antes el wizard de primer uso `/teacher:setup`.
   */
  KB_ONBOARD_PERFIL_GLOBAL_AUSENTE: 'KB_ONBOARD_PERFIL_GLOBAL_AUSENTE',
  /**
   * Onboard (fase 9): el `profile.yml` global existe pero no contiene
   * ningún proveedor con `activo: true`. La asignatura no puede
   * inferir un perfil de modelos.
   */
  KB_ONBOARD_PERFIL_GLOBAL_SIN_PROVEEDORES: 'KB_ONBOARD_PERFIL_GLOBAL_SIN_PROVEEDORES',
  /**
   * Onboard (fase 9): el `profile.yml` global declara `pdfs.raiz` pero
   * la carpeta no existe, no es un directorio, o no se tienen
   * permisos. La asignatura no puede crear su sub-carpeta de PDFs.
   */
  KB_ONBOARD_RUTA_PDFS_RAIZ_NO_ACCESIBLE: 'KB_ONBOARD_RUTA_PDFS_RAIZ_NO_ACCESIBLE',
  /**
   * Wizard `/teacher:setup` (fase 9, hallazgo H-01 del ux-review):
   * el profesor invocó el comando sin `--no-interactive` y el
   * cableado interactivo con `node:readline/promises` está pendiente
   * (deuda **TD-CLI-01**). El handler devuelve un mensaje orientado
   * al usuario apuntándole a la guía de primer uso en lugar de un
   * `SLASH_ARG_INVALIDO` con jerga interna.
   */
  KB_SETUP_MODO_INTERACTIVO_PENDIENTE: 'KB_SETUP_MODO_INTERACTIVO_PENDIENTE',
  /**
   * La entrada interactiva (stdin) se cerró mientras el asistente
   * esperaba una respuesta: típico al ejecutar `teacher setup` con la
   * entrada redirigida (pipe, script, CI) o al pulsar Ctrl+D. Antes de
   * este código, el cierre acababa en "error inesperado" sin pista
   * (auditoría 2026-06, hallazgo D-1).
   */
  KB_SETUP_ENTRADA_INTERACTIVA_CERRADA: 'KB_SETUP_ENTRADA_INTERACTIVA_CERRADA',
  /**
   * Se ha pedido un material o consulta sobre una asignatura cuyo
   * índice (store.db) no existe todavía. Es el primer error que ve un
   * usuario nuevo si genera antes de ingerir: debe ser accionable, no
   * un fallo críptico de SQLite (auditoría 2026-06, hallazgo D-7).
   */
  KB_INDICE_NO_ENCONTRADO: 'KB_INDICE_NO_ENCONTRADO',
  /**
   * Fase 10: el wizard `/teacher:setup` exige modelo multimodal
   * (vision obligatoria) para alimentar la ingesta de imágenes. Si el
   * proveedor configurado no expone ningún modelo con
   * `capabilities.vision === true` tras el descubrimiento, el wizard
   * registra advertencia y pasa al siguiente proveedor (o aborta la
   * configuración del actual si era el único). Metadatos esperados:
   * `{ proveedor, modelos_descartados_count }`.
   */
  KB_SETUP_PROVEEDOR_SIN_MODELO_MULTIMODAL: 'KB_SETUP_PROVEEDOR_SIN_MODELO_MULTIMODAL',
  /**
   * Fase 10 B4 (cierre TD-UX-NO-PROV-01): tras agotar los reintentos
   * permitidos, el wizard `/teacher:setup` sigue sin ningún proveedor
   * configurado. Se queda como advertencia bloqueante (perfil NO
   * escrito) en lugar de un mero aviso silencioso. Metadatos:
   * `{ reintentosUsados }`.
   */
  KB_SETUP_NINGUN_PROVEEDOR_CONFIGURADO: 'KB_SETUP_NINGUN_PROVEEDOR_CONFIGURADO',

  // =========================================================================
  // Fase 11 F11-R1: teacher-rubrics (rúbricas de evaluación).
  // =========================================================================

  /**
   * La rúbrica declara criterios cuyos pesos NO suman 1.0 dentro de la
   * tolerancia (defecto 0.001). Sin esto, las notas finales ponderadas
   * NO suman al `notaMaxima` declarado. Metadatos:
   * `{ pesosSumados, tolerancia, criteriosIds }`.
   */
  RUBRIC_PESOS_NO_SUMAN_UNO: 'RUBRIC_PESOS_NO_SUMAN_UNO',
  /**
   * Un criterio declara descriptores con niveles no consecutivos
   * (p. ej. 1, 2, 4 saltándose el 3) o con `puntuacion` fuera de
   * [0, 1]. La continuidad de niveles es contrato del esquema: si
   * el profesor quiere 3 niveles, debe declararlos como 1, 2, 3.
   */
  RUBRIC_DESCRIPTORES_INCOMPLETOS: 'RUBRIC_DESCRIPTORES_INCOMPLETOS',
  /**
   * El id de la rúbrica o el `asignaturaId` no cumple el regex
   * `^[a-z0-9_-]{1,64}$`. Coherente con `keystore.ts` (TM2-05) y
   * con los ids de chunks (HU-49) para evitar shell-injection.
   */
  RUBRIC_ID_INVALIDO: 'RUBRIC_ID_INVALIDO',
  /**
   * `cargarRubric` no encuentra el fichero YAML en
   * `<rutaBase>/<asignaturaId>/rubrics/<id>.yml`. Distinto de
   * `RUBRIC_ID_INVALIDO`: el id tiene formato correcto pero no hay
   * fichero. Metadatos: `{ rutaBuscada, asignaturaId, id }`.
   */
  RUBRIC_NO_ENCONTRADA: 'RUBRIC_NO_ENCONTRADA',
  /**
   * `generarRubricDesdeDescripcion` recibió del LLM un JSON que NO
   * pasa la validación zod (faltan criterios, pesos mal, descriptores
   * incompletos, JSON malformado). Metadatos: `{ erroresZod }` sin
   * la respuesta cruda (puede contener PII del prompt).
   */
  RUBRIC_GENERACION_INVALIDA: 'RUBRIC_GENERACION_INVALIDA',

  // =========================================================================
  // Fase 11 F11-G1: teacher-generation (generador de ejercicios).
  // =========================================================================

  /**
   * Parámetros de generación inválidos antes de tocar el LLM. Casos:
   *   - `numEjercicios` fuera de [1..50].
   *   - `tipos` vacío.
   *   - `dificultadMin > dificultadMax`.
   *   - `distribucionPorTema` no suma 100 (tolerancia 0.5).
   *   - `asignaturaId` no cumple regex.
   */
  GEN_PARAMETROS_INVALIDOS: 'GEN_PARAMETROS_INVALIDOS',
  /**
   * No hay chunks de temario suficientes para generar los ejercicios
   * solicitados. Si la distribución por tema exige chunks de un tema
   * que no existe, se emite con metadatos del tema ausente.
   */
  GEN_CHUNKS_VACIOS: 'GEN_CHUNKS_VACIOS',
  /**
   * El LLM devolvió un JSON que no cumple el esquema del tipo de
   * ejercicio solicitado. Tras el reintento automático con prompt
   * corregido, si vuelve a fallar se omite el ejercicio y se emite
   * advertencia con este código.
   */
  GEN_LLM_JSON_INVALIDO: 'GEN_LLM_JSON_INVALIDO',
  /**
   * Tras procesar todos los ejercicios pedidos, menos del 50% se
   * generaron correctamente. Esto indica un problema sistemático
   * (LLM mal configurado, chunks irrelevantes, parámetros raros).
   * El sistema aborta con este código en lugar de devolver una
   * lista incompleta engañosa. Metadatos: `{ pedidos, generados }`.
   */
  GEN_INSUFICIENTES_EJERCICIOS: 'GEN_INSUFICIENTES_EJERCICIOS',
  /**
   * **Defensa anti-alucinación crítica (skin-in-the-game)**: el LLM
   * devolvió un `cita.fragmentoLiteral` que NO aparece como
   * substring exacto en el chunk fuente. El ejercicio se descarta
   * sin publicar. Metadatos: `{ chunkId, fragmentoEsperado,
   * intentos }`. Se prefiere un ejercicio menos a un ejercicio
   * inventado.
   */
  GEN_CITA_NO_VERIFICABLE: 'GEN_CITA_NO_VERIFICABLE',

  // =========================================================================
  // Fase 11 F11-C1: teacher-correction (pipeline de corrección de entregas).
  // =========================================================================

  /**
   * El texto extraído de la entrega del alumno tiene menos de 50
   * caracteres tras la normalización. Se rechaza ANTES de invocar al
   * LLM porque no hay suficiente material para evaluar ningún
   * criterio de la rúbrica. Cubre PDFs vacíos, ficheros TXT con un
   * salto de línea, markdowns con solo título, etc. Metadatos:
   * `{ entregaId, formato, longitudExtraida }`.
   */
  CORRECTION_ENTREGA_VACIA: 'CORRECTION_ENTREGA_VACIA',
  /**
   * El formato declarado en `entrega.formato` no figura en la lista
   * cerrada `{texto, markdown, pdf}`. El extractor rechaza la
   * entrega antes de tocar parsers. Metadatos:
   * `{ entregaId, formatoRecibido }`.
   */
  CORRECTION_FORMATO_NO_SOPORTADO: 'CORRECTION_FORMATO_NO_SOPORTADO',
  /**
   * **Defensa anti-alucinación (skin-in-the-game)**: el LLM devolvió
   * un `cita.fragmentoLiteral` que NO aparece como substring exacto
   * en el texto de la entrega del alumno. Tras el reintento con
   * prompt corregido, si vuelve a fallar el criterio se puntúa con 0
   * y `feedbackFormativo` explícito ("no se pudo verificar la
   * respuesta del alumno para este criterio") en lugar de propagar
   * una puntuación inventada. NO aborta el resto de criterios.
   * Metadatos: `{ criterioId, fragmentoEsperado, intentos }`.
   */
  CORRECTION_CITA_NO_VERIFICABLE: 'CORRECTION_CITA_NO_VERIFICABLE',
  /**
   * El LLM devolvió un JSON que no cumple el esquema de
   * `PuntuacionCriterio` para el criterio en curso. Tras el
   * reintento, si vuelve a fallar el criterio se puntúa con 0 con
   * advertencia tipada. No aborta el resto del informe. Metadatos:
   * `{ criterioId, motivo }` (la respuesta cruda NO se incluye,
   * puede contener fragmentos del alumno).
   */
  CORRECTION_LLM_JSON_INVALIDO: 'CORRECTION_LLM_JSON_INVALIDO',
  /**
   * La nota ponderada calculada cae fuera del rango `[0, notaMaxima]`
   * declarado por la rúbrica. Indica una corrupción interna: un
   * `puntuacion` de criterio fuera de `[0, 1]`, un `peso` que
   * incumple la suma 1.0, o un error de cálculo. Se aborta el
   * informe para no entregar al alumno una nota inválida. Metadatos:
   * `{ notaCalculada, notaMaxima }`.
   */
  CORRECTION_NOTA_FUERA_DE_RANGO: 'CORRECTION_NOTA_FUERA_DE_RANGO',

  // =========================================================================
  // Fase 11 F11-CLI: handlers slash command /teacher:generate, /teacher:rubric,
  // /teacher:correct.
  // =========================================================================

  /**
   * F11-CLI: el handler `/teacher:generate` o `/teacher:correct`
   * recibió un `outputPath` que apunta a una ruta no escribible:
   * fallo al crear el directorio padre, error de permisos, disco
   * lleno, etc. Distinto de `KB_PATH_INVALID` (validación previa) y
   * `KB_PATH_OUTSIDE_CWD` (defensa traversal). Metadatos:
   * `{ outputPath, causa }`.
   */
  CLI_GENERATE_OUTPUT_NO_ESCRIBIBLE: 'CLI_GENERATE_OUTPUT_NO_ESCRIBIBLE',
  /**
   * F11-CLI: el handler `/teacher:rubric` recibió una `accion` fuera
   * de la lista cerrada `{crear, listar, eliminar, generar-asistida}`.
   * Defensa contra dispatch por cadena arbitraria. Metadatos:
   * `{ accionRecibida }`.
   */
  CLI_RUBRIC_ACCION_INVALIDA: 'CLI_RUBRIC_ACCION_INVALIDA',
  /**
   * F11-CLI: el handler `/teacher:correct` recibió una `entregaPath`
   * que no existe, no es un fichero regular o no es legible. Cubre
   * todos los fallos del filesystem que el extractor luego no sabría
   * propagar como ruta. Metadatos: `{ entregaPath, causa }`.
   */
  CLI_CORRECT_ENTREGA_PATH_INVALIDA: 'CLI_CORRECT_ENTREGA_PATH_INVALIDA',

  // =========================================================================
  // Fase 13 F13-F1: teacher-forum (foro con cita verificable).
  // =========================================================================

  /**
   * F13-F1: la pregunta del alumno está vacía o solo tiene
   * whitespace. Se rechaza ANTES de invocar embeddings o LLM porque
   * no hay nada que recuperar ni que responder. Metadatos:
   * `{ longitud }`.
   */
  FORUM_PREGUNTA_VACIA: 'FORUM_PREGUNTA_VACIA',
  /**
   * F13-F1: no hay chunks de temario sobre los que buscar contexto
   * (la asignatura no se ha ingerido o el filtro no devolvió nada).
   * Distinto de `GEN_CHUNKS_VACIOS` (que es para generación): en
   * foro el flujo es de consulta, no de creación. Metadatos:
   * `{ asignaturaId }`.
   */
  FORUM_CHUNKS_VACIOS: 'FORUM_CHUNKS_VACIOS',
  /**
   * F13-F1: el LLM devolvió un JSON que no encaja con el esquema
   * de `RespuestaForo`. Tras reintento, si vuelve a fallar se
   * abandona la respuesta. Metadatos: `{ motivo }` (la respuesta
   * cruda NO se incluye: puede contener fragmentos del temario).
   */
  FORUM_LLM_JSON_INVALIDO: 'FORUM_LLM_JSON_INVALIDO',
  /**
   * **Defensa anti-alucinación crítica (skin-in-the-game)**: el LLM
   * devolvió un `referencia.fragmentoLiteral` que NO aparece como
   * substring exacto en el chunk citado. La referencia se descarta
   * y, si todas las referencias del párrafo caen, el párrafo se
   * marca con confianza `sin_evidencia`. Metadatos:
   * `{ chunkId, fragmentoEsperado, intentos }`.
   */
  FORUM_CITA_NO_VERIFICABLE: 'FORUM_CITA_NO_VERIFICABLE',
  /**
   * F13-F1: tras procesar todas las referencias del LLM, ninguna
   * cita resultó verificable. La respuesta devuelta tiene
   * `parrafos: []` y `confianza: 'sin_evidencia'`. Este código se
   * propaga en `metadatos.motivos[]` de la respuesta para que el
   * caller pueda diferenciar "fallo total de cita" de "respuesta
   * sin contexto suficiente". Metadatos: `{ motivos }`.
   */
  FORUM_SIN_EVIDENCIA: 'FORUM_SIN_EVIDENCIA',

  // =========================================================================
  // Fase 13 F13-X1: teacher-export (exportador universal MD + LaTeX).
  // =========================================================================

  /**
   * F13-X1: el `tipo` del `ArtefactoExportable` cae fuera de la
   * lista cerrada `{ejercicio, lote_ejercicios, rubrica, correccion,
   * bibliografia, grafo, calendar}`. Defensa contra dispatch por
   * cadena arbitraria; el `assertNever` interno del switch nunca
   * debería disparar en TypeScript estricto, pero si llega a runtime
   * es señal de que el caller bypassó la validación. Metadatos:
   * `{ tipoRecibido }`.
   */
  EXPORT_TIPO_NO_SOPORTADO: 'EXPORT_TIPO_NO_SOPORTADO',
  /**
   * F13-X1: el `formato` solicitado cae fuera de la lista cerrada
   * `{md, latex}`. Metadatos: `{ formatoRecibido }`.
   */
  EXPORT_FORMATO_NO_SOPORTADO: 'EXPORT_FORMATO_NO_SOPORTADO',
  /**
   * F13-X1: el campo `dato` del `ArtefactoExportable` no encaja con
   * el `tipo` declarado (p. ej. `tipo: 'rubrica'` con `dato` que no
   * tiene `criterios`). Defensa antes de pasar al template para que
   * el `string` resultante no salga malformado. Metadatos:
   * `{ tipo, motivo }`.
   */
  EXPORT_DATO_INCONSISTENTE: 'EXPORT_DATO_INCONSISTENTE',

  // =========================================================================
  // Fase 13 F13-CLI: handlers /teacher:foro y /teacher:exportar.
  // =========================================================================

  /**
   * F13-CLI: el handler `/teacher:foro` recibió una pregunta vacía
   * o solo con whitespace. Distinto de `FORUM_PREGUNTA_VACIA`
   * (validación interna del paquete `teacher-forum`): aquí
   * rechazamos ANTES de construir el driver LLM para no consumir
   * recursos. Metadatos: `{ longitud }`.
   */
  CLI_FORO_PREGUNTA_VACIA: 'CLI_FORO_PREGUNTA_VACIA',
  /**
   * F13-CLI: el JSON leído desde `artefactoPath` no encaja con la
   * forma esperada de `ArtefactoExportable` (falta `tipo`, falta
   * `dato`, o el `tipo` cae fuera de la lista cerrada). Defensa
   * antes de pasar al exportador para que el error venga del CLI,
   * no del paquete hijo. Metadatos: `{ tipo, motivo }`.
   */
  CLI_EXPORTAR_ARTEFACTO_INVALIDO: 'CLI_EXPORTAR_ARTEFACTO_INVALIDO',
  /**
   * F13-CLI: el `artefactoPath` no existe, no es un fichero regular
   * o no es legible. Distinto de `KB_PATH_INVALID` (validación
   * regex previa): aquí el fichero no llega al filesystem.
   * Metadatos: `{ artefactoPath, causa }`.
   */
  CLI_EXPORTAR_PATH_INVALIDO: 'CLI_EXPORTAR_PATH_INVALIDO',
} as const;

export type CodigoError = (typeof CODIGOS_ERROR)[keyof typeof CODIGOS_ERROR];
