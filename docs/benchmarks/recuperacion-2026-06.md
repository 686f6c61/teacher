# Benchmark de calidad de recuperación — junio 2026

Corpus: asignatura real de Ingeniería de Software (10 PDFs, 790 chunks,
176 captions de figuras). 13 preguntas con tema esperado conocido.
Métricas: acierto top-1 (el primer resultado procede del PDF del tema
correcto), precision@5 (fracción del top-5 del tema correcto) y top-1 de
la rama vectorial aislada (`alpha=1`).

Motivación: la auditoría 2026-06 detectó que los chunks de 1.800
caracteres se truncaban a la ventana de 128 tokens de MiniLM (hallazgo
V-1); el backend ahora trocea por ventanas y agrega. Este benchmark mide
el efecto de ese cambio y compara las fusiones min-max y RRF (C5).

## Resultados

| Configuración | top-1 | precision@5 | top-1 solo vector |
|---|---|---|---|
| Embeddings truncados + min-max | 11/13 | 84,6 % | 11/13 |
| Embeddings truncados + RRF | 12/13 | 80,0 % | 11/13 |
| Embeddings con ventanas + min-max | 12/13 | 83,1 % | 12/13 |
| Embeddings con ventanas + RRF | 12/13 | 80,0 % | 12/13 |

## Conclusiones

1. **El troceo por ventanas mejora la rama vectorial**: top-1 solo
   vector sube de 11/13 a 12/13. La mejora es modesta en este corpus
   porque la rama FTS5 ya compensaba la pérdida en consultas con
   palabras clave; en consultas puramente semánticas (sin solape
   léxico) la diferencia será mayor.
2. **RRF no supera a min-max en este corpus**: empata en top-1 y queda
   ~3 puntos por debajo en precision@5. Decisión: **min-max sigue como
   fusión por defecto**; RRF queda disponible vía
   `buscarHibrido({ fusion: 'rrf' })` para corpus donde los scores de
   una rama tengan outliers fuertes.
3. Tras actualizar a una versión con el troceo de ventanas conviene
   reindexar (`DELETE FROM chunks_vec` + `teacher reindex`) para que el
   índice se beneficie; los índices antiguos siguen funcionando.

## Reproducción

Las 13 preguntas y el script están en el historial de la auditoría; el
procedimiento: embeber cada pregunta con el backend local, ejecutar
`buscarHibrido` con `topK=5` por cada fusión y comprobar la fuente de
cada resultado contra el tema esperado.
