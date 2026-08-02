# @uni-686f6c61/teacher-correction

> **Madurez 0.x experimental.** La API pública de este package puede cambiar sin periodo de deprecación hasta 1.0. Úsalo con fijación de versión en el consumidor.

Informes de valoración de entregas con auditoría.

## Estado

Implementado: extracción de entregas, evaluación criterio a criterio con LLM
inyectado, verificación de citas literales y exportación de informes.

Desde el CLI, `teacher evaluar <carpeta>` detecta la entrega, la actividad o
enunciado y la rúbrica cuando estén en la misma carpeta. También puede trabajar
con una rúbrica guardada, con una rúbrica aportada en PDF/Markdown/texto o con
criterios provisionales en escala 0-100 cuando el docente no dispone aún de
criterios formales.

Cuando una rúbrica declara evidencias, condiciones de cumplimiento,
penalizaciones críticas y método de evaluación, el prompt de evaluación las
incluye explícitamente para puntuar de forma observable y no por impresión
general.

## Instalación

Este paquete forma parte del monorepo `@uni-686f6c61/teacher` y no se publica en npm hasta su fase. Para trabajar localmente:

```bash
pnpm install
pnpm --filter @uni-686f6c61/teacher-correction test
```

## Licencia

MIT.
