# @uni-686f6c61/teacher-rubrics

> **Madurez 0.x experimental.** La API pública de este package puede cambiar sin periodo de deprecación hasta 1.0. Úsalo con fijación de versión en el consumidor.

Creación y validación de rúbricas para la suite @uni-686f6c61/teacher.

## Estado

Implementado: esquema estricto, persistencia YAML, generación asistida con LLM
inyectado y validación de pesos/descriptores.

Las rúbricas se asocian a laboratorios, prácticas o ejercicios. Cada criterio
puede declarar:

- categoría docente: técnico, realización/entrega, comunicación/exposición o
  habilidades transversales;
- entregable asociado;
- evidencias observables;
- condiciones atómicas de cumplimiento;
- penalizaciones críticas objetivas;
- método de evaluación para elegir nivel sin juicio subjetivo.

## Instalación

Este paquete forma parte del monorepo `@uni-686f6c61/teacher` y no se publica en npm hasta su fase. Para trabajar localmente:

```bash
pnpm install
pnpm --filter @uni-686f6c61/teacher-rubrics test
```

## Licencia

MIT.
