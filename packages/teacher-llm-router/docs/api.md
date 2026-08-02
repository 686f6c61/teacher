# API reference — @uni-686f6c61/teacher-llm-router

Selección de LLM, routing por perfil y tarea, fallback en cascada con reintentos
exponenciales y contador de presupuesto USD por sesión. Abstrae al resto de la suite la
elección de modelo (Anthropic, OpenAI, Google, Ollama, OpenRouter).

---

## Índice

1. [Punto de entrada: crearRouter](#1-punto-de-entrada-crearrouter)
2. [Interfaz DriverLLM y tipos compartidos](#2-interfaz-driverllm-y-tipos-compartidos)
3. [Drivers disponibles](#3-drivers-disponibles)
4. [Fábrica de drivers](#4-fábrica-de-drivers)
5. [Perfiles A, B y C](#5-perfiles-a-b-y-c)
6. [Resolución de perfil y modelo](#6-resolución-de-perfil-y-modelo)
7. [Catálogo de modelos y tiers](#7-catálogo-de-modelos-y-tiers)
8. [Política de reintentos](#8-política-de-reintentos)
9. [Tabla de precios y contador de presupuesto](#9-tabla-de-precios-y-contador-de-presupuesto)
10. [Política de host Ollama](#10-política-de-host-ollama)

---

## 1. Punto de entrada: crearRouter

```ts
import { crearRouter } from '@uni-686f6c61/teacher-llm-router';
import { cargarConfig } from '@uni-686f6c61/core';

const config = await cargarConfig('./course.config.yml');
const router = crearRouter({ config });

const respuesta = await router.chat({
  tarea: 'reasoning_default',
  mensajes: [{ rol: 'user', contenido: '¿Qué es la transformada de Fourier?' }],
});

console.log(respuesta.texto);
console.log(respuesta.costeUsd);    // null si modelo de suscripción
console.log(respuesta.decisiones);  // trazabilidad de fallback
```

### `OpcionesRouter`

```ts
interface OpcionesRouter {
  readonly config: ProfesorConfig;
  readonly bus?: EventBus;
  readonly mock?: boolean;
  readonly fetch?: typeof fetch;
  readonly onAvisoPresupuesto?: (estado: EstadoPresupuesto) => void;
  readonly fallback?: ReadonlyArray<string>;
  readonly crearDriverPersonalizado?: (proveedor: ProveedorLLM) => DriverLLM;
  readonly reintentos?: OpcionesReintentos;
}
```

| Campo | Descripción |
|-------|-------------|
| `config` | Configuración del profesor, resultado de `cargarConfig`. Obligatorio. |
| `bus` | Event bus de `core`. Si se proporciona, los callers pueden emitir `ARTIFACT_GENERATED`. El router no emite eventos por sí mismo. |
| `mock` | Si `true` y `NODE_ENV=test` o `CI=true`, activa los drivers mock (doble llave SF1-01). |
| `fetch` | Override de `globalThis.fetch` para tests. |
| `onAvisoPresupuesto` | Callback disparado exactamente una vez cuando el gasto acumulado supera el 80 % del límite. |
| `fallback` | Lista de model ids alternativos en orden. Si el primario falla, se intenta cada uno. |
| `crearDriverPersonalizado` | Inyección de drivers para tests sin tocar la fábrica. |
| `reintentos` | Política de reintentos por proveedor. Defecto: 2 reintentos, backoff 250 ms / 500 ms. |

### `ChatRouterArgs`

```ts
interface ChatRouterArgs {
  readonly tarea: TareaLLM;
  readonly mensajes: ReadonlyArray<{ rol: 'system' | 'user' | 'assistant'; contenido: string }>;
  readonly minimumTier?: Tier;
  readonly modeloOverride?: string;
  readonly maxTokens?: number;
  readonly temperatura?: number;
}
```

| Campo | Descripción |
|-------|-------------|
| `tarea` | Tipo de tarea para seleccionar el modelo del perfil. |
| `mensajes` | Mensajes en orden cronológico. El orden no se altera. |
| `minimumTier` | Si se indica, el router rechaza con `LLM_TIER_INSUFICIENTE` si el modelo del perfil no lo cumple. |
| `modeloOverride` | Omite la resolución de perfil y usa este model id directamente. |
| `maxTokens` | Techo de tokens de salida. Defecto 1024. Usado en la estimación de presupuesto. |
| `temperatura` | Pasado al driver si este lo soporta. |

### `RespuestaRouter`

```ts
interface RespuestaRouter {
  readonly texto: string;
  readonly tokensEntrada: number;
  readonly tokensSalida: number;
  readonly modeloUsado: string;
  readonly proveedorUsado: ProveedorLLM;
  readonly proveedoresIntentados: ReadonlyArray<ProveedorLLM>;
  readonly fallbacksAplicados: number;
  readonly costeUsd: number | null;
  readonly modeloDeFacturacion: ModeloDeFacturacion;
  readonly fecha: string;         // ISO8601 UTC
  readonly decisiones: ReadonlyArray<string>;
  readonly presupuesto: EstadoPresupuesto;
}
```

`costeUsd` es `null` para modelos no listados en la tabla de precios. Es `0` para modelos
de suscripción. `decisiones` registra el rastro de fallback y avisos de presupuesto.

### `Router`

```ts
interface Router {
  chat(args: ChatRouterArgs): Promise<RespuestaRouter>;
  estadoPresupuesto(): EstadoPresupuesto;
}
```

Tests de referencia: `packages/teacher-llm-router/src/router/router.test.ts`.

---

## 2. Interfaz DriverLLM y tipos compartidos

Fuente: `src/drivers/base.ts`. Trazabilidad: HU-19, ADR-007.

```ts
interface MensajeLLM {
  readonly rol: 'system' | 'user' | 'assistant';
  readonly contenido: string;
}

interface ChatArgs {
  readonly mensajes: ReadonlyArray<MensajeLLM>;
  readonly modelo: string;
  readonly temperatura?: number;
  readonly maxTokens?: number;
  readonly señalAbort?: AbortSignal;
}

interface RespuestaLLM {
  readonly texto: string;
  readonly tokensEntrada: number;
  readonly tokensSalida: number;
  readonly modeloUsado: string;
  readonly proveedor: ProveedorLLM;
}

interface DriverLLM {
  readonly proveedor: ProveedorLLM;
  chat(args: ChatArgs): Promise<RespuestaLLM>;
}

interface OpcionesDriver {
  readonly proveedor: ProveedorLLM;
  readonly mock?: boolean;
  readonly baseUrl?: string;
  readonly fetch?: typeof fetch;
}
```

---

## 3. Drivers disponibles

Cada driver expone una función `crearDriver*`. En producción se obtienen a través de la
fábrica (`crearDriver`); se exportan individualmente para tests e inyección directa.

### Driver Anthropic

```ts
import { crearDriverAnthropic } from '@uni-686f6c61/teacher-llm-router';

interface OpcionesAnthropic extends OpcionesDriver {
  readonly cliente?: ClienteAnthropic; // inyección en tests
}

function crearDriverAnthropic(opciones?: OpcionesAnthropic): DriverLLM
```

Env var requerida: `ANTHROPIC_API_KEY`. Lanza `MISSING_API_KEY` si falta.
Utiliza `@anthropic-ai/sdk@0.95.1`.

### Driver OpenAI

```ts
import { crearDriverOpenAI } from '@uni-686f6c61/teacher-llm-router';

interface OpcionesOpenAI extends OpcionesDriver {
  readonly cliente?: ClienteOpenAI;
}

function crearDriverOpenAI(opciones?: OpcionesOpenAI): DriverLLM
```

Env var requerida: `OPENAI_API_KEY`. Lanza `MISSING_API_KEY` si falta.
Utiliza `openai@6.37.0`.

### Driver Google (Gemini)

```ts
import { crearDriverGoogle } from '@uni-686f6c61/teacher-llm-router';

interface OpcionesGoogle extends OpcionesDriver {
  readonly cliente?: ClienteGoogle;
  readonly apiKey?: string;
  readonly fetch?: typeof fetch;
}

function crearDriverGoogle(opciones?: OpcionesGoogle): DriverLLM
```

Env var requerida: `GOOGLE_API_KEY`. Lanza `MISSING_API_KEY` si falta.
Usa la API REST `generateContent`; no instala el SDK `@google/genai` en runtime.

### Driver Ollama (cloud y local)

```ts
import { crearDriverOllama } from '@uni-686f6c61/teacher-llm-router';

interface OpcionesOllama extends OpcionesDriver {
  readonly host?: string;
  readonly optInRemoto?: string;
}

function crearDriverOllama(opciones?: OpcionesOllama): DriverLLM
```

Usa `fetch` nativo al endpoint `/api/chat` de Ollama (no la compat OpenAI, según ADR-013).
Para modo cloud: env var `OLLAMA_API_KEY`. Para modo local (loopback): sin clave.
La política de host (`OLLAMA_HOST`) aplica ADR-008. Ver sección 10.

### Driver OpenRouter

```ts
import { crearDriverOpenRouter } from '@uni-686f6c61/teacher-llm-router';

interface OpcionesOpenRouter extends OpcionesDriver {
  readonly cliente?: ClienteOpenAI;
}

function crearDriverOpenRouter(opciones?: OpcionesOpenRouter): DriverLLM
```

Env var requerida: `OPENROUTER_API_KEY`. Lanza `MISSING_API_KEY` si falta.
Usa la compatibilidad OpenAI de OpenRouter con `baseUrl` apuntando a `openrouter.ai`.

### Driver mock determinista

```ts
import { crearDriverMock } from '@uni-686f6c61/teacher-llm-router';

function crearDriverMock(proveedor: ProveedorLLM): DriverLLM
```

No toca red ni requiere API key. La respuesta es determinista en función del hash del
input. Solo activo con doble llave: `TEACHER_DRIVERS_MOCK=1` y (`NODE_ENV=test` o
`CI=true`).

---

## 4. Fábrica de drivers

```ts
import { crearDriver } from '@uni-686f6c61/teacher-llm-router';

function crearDriver(opciones: OpcionesDriver): DriverLLM
```

Selecciona el driver real o mock según `opciones.proveedor` y `opciones.mock`.
Lanza `ErrorTipado(CFG_INVALID)` si `proveedor` no está en `ProveedorLLM`.

Tests de referencia: `packages/teacher-llm-router/src/drivers/factory.test.ts`.

---

## 5. Perfiles A, B y C

Fuente: `src/router/perfil.ts`. Modelos según design doc sección 5.3, verificados a
2026-05-11.

```ts
import { PERFILES } from '@uni-686f6c61/teacher-llm-router';
```

| Tarea | Perfil A | Perfil B | Perfil C |
|-------|----------|----------|----------|
| `reasoning_heavy` | `claude-opus-4-7` (Anthropic, frontier) | `deepseek-v4-pro:cloud` (Ollama Cloud, frontier) | `claude-opus-4-7` (Anthropic, frontier) |
| `reasoning_default` | `claude-sonnet-4-6` (Anthropic, balanced) | `qwen3.5:122b-cloud` (Ollama Cloud, balanced) | `deepseek-v4-pro:cloud` (Ollama Cloud, frontier) |
| `creative_cheap` | `claude-haiku-4-5` (Anthropic, cheap) | `gemma4:26b-cloud` (Ollama Cloud, cheap) | `gemma4:26b-cloud` (Ollama Cloud, cheap) |
| `vision_ocr` | `claude-sonnet-4-6` (Anthropic, balanced) | `qwen3-vl:cloud` (Ollama Cloud, balanced) | `qwen3-vl:cloud` (Ollama Cloud, balanced) |
| `diagram_codegen` | — (fallback a `reasoning_default`) | `qwen3-coder-next:cloud` (Ollama Cloud, balanced) | `qwen3-coder-next:cloud` (Ollama Cloud, balanced) |
| `embeddings` | `voyage-4-large` | `snowflake-arctic-embed2:cloud` | `snowflake-arctic-embed2:cloud` |

El campo `embeddings` del perfil LLM es decorativo en este paquete: quien consume embeddings
usa `teacher-embeddings-router`, no este router.

---

## 6. Resolución de perfil y modelo

### `resolverPerfil`

```ts
function resolverPerfil(config: ProfesorConfig): PerfilModelos
```

Devuelve el `PerfilModelos` efectivo: perfil base (A, B o C) más overrides declarados
en `course.config.yml`. Para `perfil: custom` usa `config.modelos` directamente.

### `resolverModelo`

```ts
function resolverModelo(perfil: PerfilModelos, tarea: TareaLLM): ProveedorModelo
```

Devuelve el `{provider, model}` para la tarea. Lanza `CFG_MODELO_DESCONOCIDO` si la
tarea no está declarada en el perfil.

### `aProveedorModelo`

```ts
function aProveedorModelo(entrada: string | ProveedorModelo): ProveedorModelo
```

Normaliza una entrada del perfil (string o par) a `{provider, model}`. Si la entrada es
un string, infiere el proveedor por el catálogo o por convención de sufijo/prefijo.

---

## 7. Catálogo de modelos y tiers

Fuente: `src/router/catalogo.ts`. Datos verificados a 2026-05-11 (design doc sección 5.3).

```ts
import { CATALOGO_MODELOS, buscarModelo } from '@uni-686f6c61/teacher-llm-router';
```

| Modelo | Proveedor | Tier | Contexto |
|--------|-----------|------|----------|
| `claude-opus-4-7` | anthropic | frontier | 1 M tokens |
| `claude-sonnet-4-6` | anthropic | balanced | 1 M tokens |
| `claude-haiku-4-5` | anthropic | cheap | 200 K tokens |
| `gpt-5.5` | openai | frontier | 922 K tokens |
| `gpt-5.3-codex` | openai | balanced | 400 K tokens |
| `gemini-3.1-pro` | google | frontier | 1 M tokens |
| `deepseek-v4-pro:cloud` | ollama-cloud | frontier | 1 M tokens |
| `qwen3.5:122b-cloud` | ollama-cloud | balanced | 200 K tokens |
| `gemma4:26b-cloud` | ollama-cloud | cheap | 128 K tokens |
| `qwen3-vl:cloud` | ollama-cloud | balanced | 128 K tokens |
| `qwen3-coder-next:cloud` | ollama-cloud | balanced | 256 K tokens |

### Verificación de tier mínimo

```ts
import { verificarTierMinimo, tierDe, cumpleTierMinimo } from '@uni-686f6c61/teacher-llm-router';

// Lanza LLM_TIER_INSUFICIENTE si el modelo no cumple el mínimo
verificarTierMinimo('claude-haiku-4-5', 'frontier');

// Booleano
cumpleTierMinimo('claude-opus-4-7', 'balanced'); // true (frontier cumple balanced)

// Tier del modelo
tierDe('claude-opus-4-7'); // 'frontier'
```

Lanza `ErrorTipado(LLM_TIER_INSUFICIENTE)` con mensaje que sugiere qué cambio de perfil
resolvería el problema.

Tests de referencia: `packages/teacher-llm-router/src/router/minimum_tier.test.ts`.

---

## 8. Política de reintentos

Fuente: `src/router/reintentos.ts`. Implementado con `p-retry@8.0.0`. Trazabilidad: HU-21.

```ts
import { conReintentos, clasificarError } from '@uni-686f6c61/teacher-llm-router';
```

### `OpcionesReintentos`

```ts
interface OpcionesReintentos {
  retries?: number;         // Defecto 2
  minTimeoutMs?: number;    // Defecto 250 ms
  maxTimeoutMs?: number;    // Defecto 5000 ms
  factor?: number;          // Defecto 2 (250 → 500 → 1000)
  onReintento?: (info: InfoReintento) => void;
}

interface InfoReintento {
  intento: number;
  causaCodigo: string | undefined;
  causaMensaje: string;
}
```

### Clasificación de errores

| Tipo de error | Clasificación | Acción |
|--------------|---------------|--------|
| HTTP 429, 5xx | Transitorio | Reintenta con backoff |
| Timeout, `ECONNRESET`, `ETIMEDOUT` | Transitorio | Reintenta |
| HTTP 400, 401, 403 | Permanente | No reintenta; salta al siguiente proveedor del fallback |
| `MISSING_API_KEY`, `LLM_TIER_INSUFICIENTE` | Permanente | Aborta inmediatamente |
| `BUDGET_EXCEEDED` | Permanente | Aborta todo el fallback |

```ts
// Clasificar un error manualmente
const clasificacion = clasificarError(miError);
// 'transitorio' | 'permanente'
```

### `conReintentos`

```ts
async function conReintentos<T>(
  fn: () => Promise<T>,
  opciones?: OpcionesReintentos,
): Promise<T>
```

Ejecuta `fn` con la política de reintentos. Si el error es permanente, lanza
inmediatamente sin esperar. Si se agotan los reintentos, propaga el último error.

Tests de referencia: `packages/teacher-llm-router/src/router/reintentos.test.ts`.

---

## 9. Tabla de precios y contador de presupuesto

Fuente: `src/precios/tabla.ts`, `src/precios/contador.ts`.
Trazabilidad: HU-22, ADR-009 v1.1. Fuente de precios: design doc sección 5.1,
verificada 2026-05-11.

### `PRECIOS`

```ts
import { PRECIOS, FECHA_VERIFICACION_PRECIOS, FUENTE_PRECIOS } from '@uni-686f6c61/teacher-llm-router';
```

| Modelo | Proveedor | Entrada (USD/M tokens) | Salida (USD/M tokens) | Facturación |
|--------|-----------|----------------------|----------------------|-------------|
| `claude-opus-4-7` | anthropic | 5 | 25 | token |
| `claude-sonnet-4-6` | anthropic | 3 | 15 | token |
| `claude-haiku-4-5` | anthropic | 1 | 5 | token |
| `gpt-5.5` | openai | 11.25 | 11.25 | token |
| `gpt-5.3-codex` | openai | 4.81 | 4.81 | token |
| `gemini-3.1-pro` | google | 4.5 | 4.5 | token |
| `deepseek-v4-pro:cloud` | ollama-cloud | — | — | suscripción |
| `qwen3.5:122b-cloud` | ollama-cloud | — | — | suscripción |
| `gemma4:26b-cloud` | ollama-cloud | — | — | suscripción |
| `qwen3-vl:cloud` | ollama-cloud | — | — | suscripción |
| `qwen3-coder-next:cloud` | ollama-cloud | — | — | suscripción |

Fuente: `FECHA_VERIFICACION_PRECIOS = '2026-05-11'`,
`FUENTE_PRECIOS = 'design interno sección 5.1'`.

### `calcularCoste`

```ts
function calcularCoste(modelo: string, tokensIn: number, tokensOut: number): ResultadoCoste
// ResultadoCoste = { costeUsd: number | null; modeloDeFacturacion: ModeloDeFacturacion }
// ModeloDeFacturacion = 'token' | 'suscripcion' | 'variable' | 'desconocido'
```

Ejemplo con `claude-sonnet-4-6`, 1000 tokens in, 500 out:
```
costeUsd = (1000 * 3 / 1_000_000) + (500 * 15 / 1_000_000) = 0.003 + 0.0075 = 0.0105
```

### `estimarCosteMax`

```ts
function estimarCosteMax(modelo: string, tokensIn: number, maxTokensSalida: number): ResultadoCoste
```

Estimación conservadora antes de la llamada. Usa el máximo posible de tokens de salida.

### `ContadorPresupuestoSesion`

```ts
class ContadorPresupuestoSesion {
  constructor(opciones: OpcionesPresupuestoSesion);
  verificarCabe(costeEstimadoUsd: number | null): void;
  confirmarGasto(costeRealUsd: number): void;
  estado(): EstadoPresupuesto;
}

interface EstadoPresupuesto {
  maxUsd: number;
  acumuladoUsd: number;
  pct: number;         // acumulado / max
  llamadas: number;
  avisoDisparado: boolean;
}
```

- `verificarCabe(null)` lanza `BUDGET_EXCEEDED` con `metadatos.razon: 'modelo_desconocido'`.
- `verificarCabe(n)` lanza `BUDGET_EXCEEDED` si `acumulado + n > max`.
- `confirmarGasto(0)` para modelos de suscripción contabiliza la llamada sin descontar.
- El aviso al 80 % se dispara como máximo una vez por instancia.

Tests de referencia: `packages/teacher-llm-router/src/precios/precios.test.ts`.

---

## 10. Política de host Ollama

Fuente: `src/drivers/ollama-host-policy.ts`. Trazabilidad: ADR-008 v1.1.

```ts
import { verificarHostOllama } from '@uni-686f6c61/teacher-llm-router';

function verificarHostOllama(
  urlHost: string,
  optIn?: string,
): ResultadoVerificacionHost
// ResultadoVerificacionHost = { permitido: true } | { permitido: false; codigo: CodigoError }
```

La whitelist de hosts locales incluye: `localhost`, `127.0.0.1`, `::1`, `[::1]`,
`0.0.0.0`. Comparación insensible a mayúsculas.

Para hosts remotos se requiere `UNI_ALLOW_REMOTE_OLLAMA=1` (opt-in explícito).
Sin el opt-in: lanza `OLLAMA_HOST_NOT_ALLOWED`.
URL no parseable: lanza `OLLAMA_HOST_INVALID`.

Tests de referencia: `packages/teacher-llm-router/src/drivers/ollama-host-policy.test.ts`.
