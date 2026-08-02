# @uni-686f6c61/teacher-embeddings-router

> **Madurez 0.x experimental.** La API pública de este package puede cambiar sin periodo de deprecación hasta 1.0. Úsalo con fijación de versión en el consumidor.

Selección de backend de embeddings por familia de contenido (texto / código). Política
dura: un backend por familia por asignatura. El cambio de backend exige confirmación
explícita y emite un evento al bus de `core` para que `teacher-kb` orqueste el reindexado
en fase 2.

---

## Uso básico

```bash
pnpm install
pnpm --filter @uni-686f6c61/teacher-embeddings-router test
```

```ts
import { crearEmbeddingsRouter } from '@uni-686f6c61/teacher-embeddings-router';
import { cargarConfig } from '@uni-686f6c61/core';

const config = await cargarConfig('./course.config.yml');
const router = crearEmbeddingsRouter({
  asignaturaId: 'algebra-lineal-2026',
  backendTexto: 'voyage-4-large',
  backendCodigo: 'voyage-code-3',
  dimTexto: 1024,
});

const resultado = await router.embeddear({
  textos: ['La transformada de Fourier descompone una señal en sus frecuencias'],
  familia: 'text',
});

console.log(`Dim: ${resultado.dim}`);          // 1024
console.log(`Modelo: ${resultado.modelo}`);    // 'voyage-4-large'
console.log(`Generado: ${resultado.generadoEn}`);
```

Para tests sin tocar red:

```bash
UNI_MOCK_MODE=1 NODE_ENV=test npx vitest run
```

---

## Backends soportados y compliance

Los textos embebidos salen al proveedor activado salvo que uses un backend local. El
texto del temario incluye el material del profesor; verifica los DPA de tu institución.

| Proveedor | Id de backend | Tipo de contenido | Jurisdicción | DPA | Cómo desactivar |
|-----------|--------------|-------------------|--------------|-----|-----------------|
| Voyage AI | `voyage-4-large`, `voyage-code-3` | Textos para embeddings | US | https://voyageai.com/privacy | Cambiar `backendTexto` / `backendCodigo` |
| Ollama Cloud (Snowflake) | `snowflake-arctic-embed2` | Textos para embeddings | US | https://ollama.com/legal | Cambiar backend; requiere `UNI_ALLOW_REMOTE_OLLAMA=1` |
| Ollama local (bge-m3) | `bge-m3` | Textos para embeddings | En la máquina del profesor | n/a | Cambiar backend |
| Transformers.js local | `paraphrase-multilingual-MiniLM-L12-v2` | Nada sale de la máquina | Local | n/a | Máxima privacidad; requiere instalar el extra `@huggingface/transformers@4.2.0` |

> El texto del temario sale al proveedor activado salvo backend local. El backend
> `snowflake-arctic-embed2` usa por defecto `https://ollama.com`, que es un host remoto;
> requiere establecer `UNI_ALLOW_REMOTE_OLLAMA=1` o se produce `OLLAMA_HOST_NOT_ALLOWED`.

---

## Política de credenciales

- Las API keys solo se leen de `process.env`. Nunca se aceptan en `course.config.yml`.
- Fail-fast con código `MISSING_API_KEY` si la variable de entorno requerida falta.

| Backend | Env var |
|---------|---------|
| `voyage-4-large`, `voyage-code-3` | `VOYAGE_API_KEY` |
| `snowflake-arctic-embed2` | `OLLAMA_API_KEY` |
| `bge-m3` | Sin clave (Ollama local) |
| `paraphrase-multilingual-MiniLM-L12-v2` | Sin clave (ejecución local) |

---

## Modo mock (doble llave)

El modo mock requiere dos condiciones simultáneas para activarse:

1. `UNI_MOCK_MODE=1` (o `TEACHER_DRIVERS_MOCK=1`, o `opciones.mock === true`).
2. `NODE_ENV=test` o `CI=true`.

Si solo está la primera condición sin la segunda: lanza `MOCK_MODE_FORBIDDEN_IN_PRODUCTION`.
Esto evita generar embeddings falsos en producción por una variable de entorno heredada de
un entorno de desarrollo.

---

## Advertencias de uso en producción

**Límite de batch en Voyage AI:** la API acepta hasta 128 textos por llamada. Enviar más
de 128 textos en un solo `embeddear()` causará un error HTTP 400. El chunking automático
se implementará en fase 2. Por ahora, el caller debe dividir los textos en lotes de 128.

**Primera carga de Transformers.js:** el modelo `paraphrase-multilingual-MiniLM-L12-v2`
descarga ~118 MB en la primera ejecución. Se cachea en `~/.cache/huggingface/`. Las
ejecuciones siguientes toman 2-8 s en hardware de portátil.

En la distribución Pi, Transformers.js es un peer opcional: el paquete base no lo instala
para evitar dependencias pesadas y warnings transitivos si el profesor usa embeddings remotos.
Instálalo explícitamente solo cuando necesites el backend local.

---

## Referencia completa

Ver `docs/api.md` en este paquete para la referencia completa de:

- `crearEmbeddingsRouter` con todos sus parámetros
- `ArgsEmbeddearRouter` y `RespuestaEmbeddings`
- `BackendEmbeddings` y los cuatro backends reales
- `crearBackend` (fábrica) y doble llave de mock
- Whitelist de modelos locales (`MODELOS_TRANSFORMERS_LOCAL_PERMITIDOS`)
- Manifiesto del vector (`construirManifiesto`, `ManifiestoVector`)
- Cambio de backend con confirmación
- Política de host Ollama (`verificarHostOllama`)

ADR relevantes: ADR-010 (política de embeddings), ADR-012 (whitelist Transformers.js),
ADR-008 (credenciales y host Ollama), ADR-013 (cliente HTTP).

---

## Licencia

MIT.
