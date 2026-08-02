# Changesets

Este directorio almacena los ficheros de "changeset" pendientes de aplicar en la próxima release.

Para registrar un cambio:

```bash
pnpm changeset
```

El asistente pregunta qué paquetes cambian y qué bump de versión aplicar (patch, minor, major). Se crea un fichero markdown que viaja con el PR y se consume al fusionar el "Release PR" abierto por la acción `changesets/action`.

Configuración completa en `config.json`.
