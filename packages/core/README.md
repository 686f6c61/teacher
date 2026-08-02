# @uni-686f6c61/core

> **Madurez 0.x experimental.** La API pública de este package puede cambiar sin periodo de deprecación hasta 1.0. Úsalo con fijación de versión en el consumidor.

Paquete raíz del DAG del monorepo `@uni-686f6c61/teacher`. Expone los tipos del dominio,
los tipos de plataforma LLM, el event bus tipado, el schema y el cargador de
`course.config.yml`, los códigos de error y las utilidades compartidas.

No tiene dependencias internas: todo el monorepo depende de él, nunca al revés.

---

## Uso básico

```bash
pnpm install
pnpm --filter @uni-686f6c61/core test
```

Dentro de un paquete del workspace:

```ts
import {
  cargarConfig,
  crearEventBus,
  EVENTS,
  ErrorTipado,
  CODIGOS_ERROR,
  fingerprint,
  validarId,
} from '@uni-686f6c61/core';

// Cargar y validar course.config.yml
const config = await cargarConfig('./course.config.yml');
console.log(config.perfil); // 'A' | 'B' | 'C' | 'custom'

// Event bus
const bus = crearEventBus();
bus.on(EVENTS.ARTIFACT_GENERATED, async ({ manifiesto }) => {
  console.log('artefacto generado:', manifiesto.artefacto);
});
await bus.emit(EVENTS.ARTIFACT_GENERATED, { manifiesto: miManifiesto });

// Fingerprint SHA-256
const fp = fingerprint(Buffer.from('contenido del chunk'));

// Validar un id de tema
const { ok } = validarId('tema-03-busqueda-heuristica');
```

---

## Referencia completa

Ver `docs/api.md` en este paquete para la referencia completa de:

- Tipos del dominio (`Asignatura`, `Tema`, `Manifiesto`, `ChunkMetadata`, `VerificationRecord`, etc.)
- Tipos de plataforma (`TareaLLM`, `ProveedorLLM`, `Tier`, `PerfilModelos`)
- Schema Zod y `cargarConfig` / `parsearConfig`
- Event bus: `crearEventBus`, `EVENTS`, `EventMapFase1`
- Códigos de error (`CODIGOS_ERROR`) y `ErrorTipado`
- Constantes (`MIME_SOPORTADOS`, `SCHEMA_VERSION_TIPOS`)
- Utilidades (`fingerprint`, `validarId`, `normalizarRAE`)

---

## Diseño

`core` es el único paquete sin dependencias internas. Esta restricción es deliberada: si
`core` dependiera de algún otro paquete del monorepo, se crearía un ciclo en el DAG.

El event bus es asíncrono por diseño. Los handlers devuelven `Promise<void>`; `emit`
usa `Promise.allSettled` para que un handler que lanza no derribe al productor.
Los errores de handlers se canalizan por `onError`.

---

## Licencia

MIT.
