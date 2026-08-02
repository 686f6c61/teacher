# Proveedores, Perfiles y Servidores Personalizados

Teacher separa dos decisiones:

1. **Proveedor LLM**: quién genera texto, visión o razonamiento.
2. **Perfil de asignatura**: cómo se agrupan esos proveedores para una materia
   concreta.

Las claves viven en `~/.config/teacher-cli/credentials.env`. La asignatura usa
`course.config.yml`, pero ese fichero nunca debe contener secretos.

---

## Perfiles Del CLI

| Perfil | Cuándo usarlo | Claves habituales |
|---|---|---|
| `nan` | Usar NaN como servidor principal OpenAI-compatible. | `NAN_API_KEY` |
| `frontier` | Usar proveedores de pago por token para máxima calidad. | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_API_KEY` |
| `ollama` | Usar Ollama Cloud como proveedor principal. | `OLLAMA_API_KEY` |
| `hybrid` | Mezclar un proveedor frontier con Ollama Cloud. | Depende de la mezcla |

`teacher setup` intenta inferir el perfil adecuado según los proveedores activos.
`teacher onboard` crea `course.config.yml` para la asignatura.

Ejemplo mínimo (lo escribe `teacher onboard`):

```yaml
schemaVersion: "1"
asignatura:
  id: ia-101
  nombre: Inteligencia Artificial
idioma: es-ES
idiomaSalida: es
perfil: nan
calidad:
  evaluar: true
```

`idioma` describe el idioma administrativo del curso. `idiomaSalida` controla
cómo se redactan los materiales nuevos: `es` para español o `en` para inglés.
Las citas literales del temario se mantienen siempre en el idioma original del
documento para poder verificarlas.

`calidad.evaluar` activa la rúbrica de calidad tras generar un material (side-car
`.calidad.json`). Pon `evaluar: false` o `TEACHER_SIN_CALIDAD=1` si no la quieres.

### Editar y validar la asignatura

```bash
teacher config --check
teacher config --clave perfil --valor nan
teacher config --clave idioma-salida --valor en
teacher config --clave institucion --valor "Universidad Demo"
```

`teacher config` valida el esquema estricto de `course.config.yml`. No admite
claves de API en ese fichero. Si el setup global tiene un solo proveedor activo,
`teacher onboard` infiere el perfil de la asignatura desde
`~/.config/teacher-cli/profile.yml` (sin forzar un valor por defecto).

---

## Proveedores Soportados

| Proveedor | Variable de entorno | Descubrimiento | Notas |
|---|---|---|---|
| NaN | `NAN_API_KEY` | `GET https://api.nan.builders/v1/models` | OpenAI-compatible. Teacher lista solo `qwen3.6` y `gemma4` porque son multimodales. |
| Anthropic | `ANTHROPIC_API_KEY` | API del proveedor | Modelos Claude disponibles en la cuenta. |
| OpenAI | `OPENAI_API_KEY` | API del proveedor | Modelos OpenAI disponibles en la cuenta. |
| Google Gemini | `GOOGLE_API_KEY` | API del proveedor | Variable canónica: `GOOGLE_API_KEY`. |
| Ollama Cloud | `OLLAMA_API_KEY` | API del proveedor | Modelos cloud disponibles en la cuenta. |
| OpenRouter | `OPENROUTER_API_KEY` | API del proveedor | Modelos enrutados por OpenRouter. |

Teacher no imprime ni guarda valores reales de claves en documentación,
`course.config.yml` ni salidas de estado.

---

## NaN

NaN se trata como un servidor de inferencia compatible con OpenAI:

```text
Base URL: https://api.nan.builders/v1
Auth: Authorization: Bearer <NAN_API_KEY>
Chat: /v1/chat/completions
Models: /v1/models
```

Modelos listados por teacher:

| Modelo | Capacidades usadas |
|---|---|
| `qwen3.6` | Texto, visión, tool calling, reasoning. |
| `gemma4` | Texto, visión, reasoning. |

Aunque NaN publique embeddings, audio u otros modelos, el wizard solo enseña
modelos multimodales verificados para generación docente. Para generaciones
largas, teacher desactiva el thinking por defecto en el driver NaN para evitar
que el razonamiento interno aparezca mezclado en el material final.

Perfil global generado por `teacher setup`:

```yaml
version: 1
profesor:
  nombre: Profesor
  idioma: es-ES
proveedores:
  nan:
    activo: true
    modelo_default: qwen3.6
    base_url: https://api.nan.builders/v1
    env_var_clave: NAN_API_KEY
cifrado_reposo:
  activado: false
```

Credenciales:

```env
NAN_API_KEY=<tu_clave>
```

---

## Servidores OpenAI-Compatible Personalizados

Para un servidor compatible con OpenAI, el patrón recomendado es usar el
proveedor `nan` con otro `base_url` en `profile.yml`.

Ejemplo:

```yaml
version: 1
profesor:
  nombre: Profesor
  idioma: es-ES
proveedores:
  nan:
    activo: true
    modelo_default: qwen3.6
    base_url: https://api.mi-servidor.example/v1
    env_var_clave: NAN_API_KEY
cifrado_reposo:
  activado: false
```

Requisitos:

- Debe aceptar `Authorization: Bearer <api-key>`.
- Debe exponer un endpoint compatible con OpenAI Chat Completions.
- El modelo elegido debe aceptar el formato que teacher envía.
- Si quieres visión, debe aceptar mensajes multimodales con `image_url`.

Para servicios enterprise de Helmcode, usa su URL compatible y conserva el resto
del contrato OpenAI-compatible.

---

## Embeddings y Vectorización

La ingesta local del CLI puede usar embeddings locales con Transformers.js. En el paquete Pi
base, Transformers.js es un extra opcional para evitar instalar modelos pesados y dependencias
locales si el profesor usa embeddings remotos.

| Backend | Dimensión | Red | Nota |
|---|---:|---|---|
| `paraphrase-multilingual-MiniLM-L12-v2` | 384 | No, salvo descarga inicial | Backend local. Requiere instalar `@huggingface/transformers@4.2.0`. |
| `bge-m3` vía Ollama local | Depende del modelo | Local | Requiere Ollama local. |
| `snowflake-arctic-embed2` vía Ollama Cloud | Depende del proveedor | Sí | Requiere `OLLAMA_API_KEY`. |
| Voyage | Configurable | Sí | Uso avanzado desde router. |

`teacher status` muestra:

- Número de fragmentos.
- Fragmentos vectorizados.
- Dimensión del store.
- Modelo de embeddings detectado.

Si una asignatura se reingesta con otro backend o dimensión, conviene ejecutar
`teacher reindex` para evitar búsquedas inconsistentes. Si cambias a un modelo
con otra dimensión de vector, recrea el índice o migra el store: la tabla
vectorial de SQLite fija la dimensión al crearse.

---

## Tokens y Coste

Los comandos con LLM registran telemetría local cuando el proveedor devuelve
uso de tokens. Consulta:

```bash
teacher cost
```

El informe puede calcular tokens de entrada/salida y modelos detectados. El
coste USD solo se calcula si existe una tabla de precios verificable para el
proveedor/modelo. En proveedores de suscripción o servidores propios, teacher
informa tokens y deja el coste monetario sin calcular.

---

## Qué Perfil Elegir

| Situación | Perfil recomendado |
|---|---|
| Quieres probar NaN con `qwen3.6` o `gemma4`. | `nan` |
| Tienes presupuesto por token y quieres máxima calidad. | `frontier` |
| Tu institución usa Ollama Cloud. | `ollama` |
| Quieres usar frontier solo para tareas complejas y cloud para volumen. | `hybrid` |
| Tienes un servidor OpenAI-compatible propio. | `nan` con `base_url` personalizado |

Para usuarios no técnicos, lo mejor es dejar que `teacher setup` pregunte y
genere el perfil. Para usuarios técnicos, revisa `profile.yml` y
`course.config.yml` antes de ejecutar tandas grandes.

---

## Seguridad Operativa

- No guardes claves en el repo.
- No pegues claves en issues, logs ni capturas.
- Revisa permisos:

```bash
chmod 700 ~/.config/teacher-cli
chmod 600 ~/.config/teacher-cli/profile.yml ~/.config/teacher-cli/credentials.env
```

- Si cambias de proveedor, ejecuta `teacher status` antes de generar.
- Si un proveedor falla o tarda demasiado, teacher debe devolver error claro o
  fallback determinista citado en comandos que lo soportan.

---

## Cambiar De Modelo (O Adoptar Uno Nuevo)

Hay tres formas, de más guiada a más directa:

1. **Asistente**: `teacher setup` (en Pi: `/teacher:setup`). Descubre los
   modelos disponibles en tu cuenta del proveedor y te deja elegir. Es la
   vía recomendada cuando sale un modelo nuevo, porque el descubridor lo
   listará automáticamente: no hay ninguna lista fija que actualizar en
   Teacher.
2. **Sin asistente**: `teacher setup --proveedor <id> --modelo <id>` con
   la clave en su variable de entorno. Ejemplos:

   ```bash
   teacher setup --proveedor openai --modelo gpt-5.5
   teacher setup --proveedor nan --modelo qwen3.6
   teacher setup --proveedor openrouter --modelo <slug-del-modelo>
   ```

3. **Editando el perfil**: cambia `modelo_default` del proveedor en
   `~/.config/teacher-cli/profile.yml`. Es lo más rápido si ya tienes el
   proveedor configurado y solo quieres apuntar a otro modelo.

El modelo de **embeddings** del índice es independiente y local
(`Xenova/paraphrase-multilingual-MiniLM-L12-v2`); cambiar el modelo de
generación no obliga a reindexar.

### Consejos al adoptar un modelo nuevo

- **Verifica que es un modelo de chat.** Algunas variantes solo existen
  en otros endpoints: por ejemplo, los `gpt-5.5-pro` de OpenAI van por
  `v1/responses` y Teacher no puede usarlos; el `gpt-5.5` base sí
  funciona. Si el modelo aparece en el descubridor pero falla al generar,
  prueba con `teacher doctor` (mide el handshake real) y con la variante
  base del modelo.
- **Modelos razonadores** (gpt-5.x, series "thinking"): Teacher ya envía
  `max_completion_tokens` y se adapta si el modelo solo admite la
  temperatura por defecto; no necesitas configurar nada.
- **Límites de salida**: el defecto de Teacher es 65.536 tokens por
  generación. Si tu modelo admite menos, ajusta con
  `--max-tokens-salida <n>`; si la generación se corta, súbelo.
- **Tiempos**: los modelos en cloud con razonamiento pueden superar el
  timeout por defecto (60 s); usa `--timeout-ms 240000` o más.
- Si el proveedor es **OpenAI-compatible** pero no está en la lista
  (servidor propio, otro agregador), usa el patrón del proveedor `nan`
  con tu `base_url`, como se describe más arriba.
