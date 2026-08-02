# @uni-686f6c61/teacher-export

> **Madurez 0.x experimental.** La API pública de este package puede cambiar sin periodo de deprecación hasta 1.0. Úsalo con fijación de versión en el consumidor.

Exporta artefactos docentes a Markdown y LaTeX.

## Estado

Implementado: exportación de ejercicios, lotes, rúbricas, correcciones,
bibliografía, grafos y calendario.

Las rúbricas exportadas muestran el artefacto evaluado, entregables esperados,
una tabla resumen de criterios con pesos en porcentaje, criterios por categoría,
evidencias observables, condiciones de cumplimiento, penalizaciones críticas,
método de evaluación y descriptores de nivel.

## Instalación

Este paquete forma parte del monorepo `@uni-686f6c61/teacher` y no se publica en npm hasta su fase. Para trabajar localmente:

```bash
pnpm install
pnpm --filter @uni-686f6c61/teacher-export test
```

## Licencia

MIT.
