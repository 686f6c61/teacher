## Resumen

<!--
Describe los cambios principales en 1-3 puntos. Qué se ha cambiado y por qué.
No repitas lo que se ve en el diff; explica la motivación.
-->

- 
- 

## Issues relacionados

<!--
Enlaza los issues que esta PR resuelve. GitHub cerrará automáticamente los que uses con "Closes #N".
Si no resuelve ningún issue directamente, escribe "Ninguno".
-->

Closes #

## Tipo de cambio

<!-- Marca con una X las casillas que apliquen. -->

- [ ] Corrección de error (`fix`)
- [ ] Nueva funcionalidad (`feat`)
- [ ] Refactorización interna sin cambio de comportamiento (`refactor`)
- [ ] Documentación (`docs`)
- [ ] Tests (`test`)
- [ ] Mantenimiento / configuración (`chore`)
- [ ] Seguridad (`security`)
- [ ] Cambio que rompe la compatibilidad anterior (breaking change)

## Plan de pruebas

<!--
Describe cómo verificar que el cambio funciona correctamente.
Incluye los comandos exactos que el revisor debe ejecutar.
-->

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm lint
pnpm audit
```

Pasos adicionales de verificación manual (si aplica):

1. 

## Lista de comprobación

<!-- Revisa cada punto antes de marcar la PR como lista para revisión. -->

- [ ] Los cinco comandos de la suite terminan con código 0: `install`, `typecheck`, `test`, `lint`, `audit`.
- [ ] He añadido tests que cubren el nuevo comportamiento o la corrección.
- [ ] He actualizado la documentación afectada (cabeceras JSDoc, README del paquete, docs/ si aplica).
- [ ] He creado un changeset (`pnpm changeset`) si el cambio es visible para consumidores del paquete.
- [ ] Los cambios que rompen la compatibilidad anterior están documentados en el cuerpo de este PR y en el changeset.
- [ ] El historial de commits sigue el formato `<tipo>: <descripción en minúsculas>` sin punto final.
- [ ] Ningún commit incluye líneas `Co-Authored-By`, `Generated-by` ni referencias a herramientas de IA.
- [ ] No he añadido dependencias nuevas sin justificación en el cuerpo del PR y verificación con `pnpm audit`.
- [ ] Las GitHub Actions nuevas o modificadas están pinadas a SHA40, no a tags flotantes.

## Notas para el revisor

<!--
Información adicional que ayude al revisor: decisiones de diseño no obvias,
partes del código que merecen atención especial, o contexto que no queda claro en el diff.
Escribe "Ninguna" si no hay notas adicionales.
-->

Ninguna.

---

**Convención del proyecto**: los commits y PRs de este repositorio no incluyen líneas
`Co-Authored-By`, `Generated-by` ni ninguna referencia a herramientas de IA. Los artefactos
de Git son del equipo, sin coautoría de terceros.
