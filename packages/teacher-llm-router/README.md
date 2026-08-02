# @uni-686f6c61/teacher-llm-router

> **Madurez 0.x experimental.** La API pública de este package puede cambiar sin periodo de deprecación hasta 1.0. Úsalo con fijación de versión en el consumidor.

Selección de modelo LLM, routing por perfil (A/B/C) y tarea, fallback en cascada con
reintentos exponenciales, verificación de tier mínimo y contador de presupuesto USD por
sesión. Abstrae al resto de la suite la elección del proveedor (Anthropic, OpenAI, Google,
Ollama Cloud/local, OpenRouter).

---

## Uso básico

```bash
pnpm install
pnpm --filter @uni-686f6c61/teacher-llm-router test
```

```ts
import { crearRouter } from '@uni-686f6c61/teacher-llm-router';
import { cargarConfig } from '@uni-686f6c61/core';

const config = await cargarConfig('./course.config.yml');
const router = crearRouter({ config });

const respuesta = await router.chat({
  tarea: 'reasoning_default',
  mensajes: [{ rol: 'user', contenido: 'Explica la integral de Riemann.' }],
});

console.log(respuesta.texto);
console.log(`Proveedor: ${respuesta.proveedorUsado}`);
console.log(`Coste: ${respuesta.costeUsd ?? 'suscripción'} USD`);
console.log(`Decisiones: ${respuesta.decisiones.join(', ')}`);
```

Para tests sin tocar red:

```bash
TEACHER_DRIVERS_MOCK=1 NODE_ENV=test npx vitest run
```

---

## Proveedores soportados y compliance

El texto del temario del profesor sale al proveedor activado en cada llamada. La
siguiente tabla indica el tipo de contenido enviado, la jurisdicción y el acuerdo de
tratamiento de datos (DPA) de cada proveedor.

| Proveedor | Tipo de contenido enviado | Jurisdicción | DPA | Cómo desactivar |
|-----------|--------------------------|--------------|-----|-----------------|
| Anthropic (Claude) | Prompts del profesor / temario | US | https://anthropic.com/legal/dpa | Omitir del perfil `modelos` o usar otro perfil |
| OpenAI (GPT) | Prompts del profesor / temario | US | https://openai.com/policies/data-processing-addendum | Omitir del perfil `modelos` |
| Google (Gemini) | Prompts del profesor / temario | US / UE según producto | https://cloud.google.com/terms/data-processing-addendum | Omitir del perfil `modelos` |
| Ollama Cloud | Prompts del profesor / temario | US | https://ollama.com/legal | Omitir del perfil; requiere `UNI_ALLOW_REMOTE_OLLAMA=1` |
| Ollama local (loopback) | Prompts del profesor / temario | En la máquina del profesor | n/a | Desactivar `ollama-local` del perfil |
| OpenRouter | Prompts del profesor (proxy a múltiples proveedores) | US | https://openrouter.ai/privacy | Omitir del perfil |

> El texto del temario sale al proveedor activado salvo que uses un backend local
> (Ollama local o Transformers.js). Verifica los DPA de tu institución antes de
> activar proveedores en la nube con material de alumnos o con temarios sensibles.

---

## Política de credenciales

- Las API keys solo se leen de `process.env`. Nunca se aceptan en `course.config.yml`.
- Fail-fast con código `MISSING_API_KEY` si la variable de entorno requerida falta o está vacía.
- El paquete nunca registra el valor de las claves en logs ni en mensajes de error.

| Proveedor | Env var |
|-----------|---------|
| Anthropic | `ANTHROPIC_API_KEY` |
| OpenAI | `OPENAI_API_KEY` |
| Google | `GOOGLE_API_KEY` |
| Ollama Cloud | `OLLAMA_API_KEY` |
| OpenRouter | `OPENROUTER_API_KEY` |
| Ollama local | Sin clave (acceso loopback) |

---

## Política de presupuesto

- `course.config.yml` campo `limites.presupuesto_usd_max` (defecto: 5 USD por sesión).
- Cuando el gasto estimado acumulado rebasa el límite, se aborta con `BUDGET_EXCEEDED`.
  El fallback se detiene inmediatamente: no se intenta el siguiente proveedor.
- Aviso al 80 % mediante el callback `onAvisoPresupuesto` (una sola vez por sesión).
- Los modelos de suscripción (Ollama Cloud) tienen coste 0 y no consumen presupuesto.

---

## Modo mock (doble llave)

El modo mock requiere dos condiciones simultáneas para activarse:

1. `TEACHER_DRIVERS_MOCK=1` (o `opciones.mock === true` al crear el router).
2. `NODE_ENV=test` o `CI=true`.

Si solo está la primera condición sin la segunda: lanza `MOCK_MODE_FORBIDDEN_IN_PRODUCTION`.
Esto evita que un `.env` copiado de un entorno de desarrollo active los mocks en producción
y genere material académico falso.

---

## Referencia completa

Ver `docs/api.md` en este paquete para la referencia completa de:

- `crearRouter` con todos sus parámetros
- `ChatRouterArgs` y `RespuestaRouter`
- `DriverLLM` y los cinco drivers reales
- Perfiles A, B y C (tabla de modelos por tarea)
- Resolución de perfil y fallback intra-perfil de `diagram_codegen`
- Catálogo de modelos con tier
- Política de reintentos (`conReintentos`, `clasificarError`)
- Tabla de precios (`PRECIOS`, `calcularCoste`, `estimarCosteMax`)
- `ContadorPresupuestoSesion`
- Política de host Ollama (`verificarHostOllama`)

ADR relevantes: ADR-007 (factory de drivers), ADR-008 (credenciales), ADR-009 (precios),
ADR-013 (cliente HTTP).

---

## Licencia

MIT.
