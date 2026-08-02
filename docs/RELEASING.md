# Cómo publicar una release

Guía para mantenedores. Teacher CLI es **0.x experimental**: se puede
compartir con honestidad; no se presenta como producto 1.0 estable.

## Canal recomendado hoy

| Canal | Cuándo |
|-------|--------|
| **GitHub Release + `install-from-github.sh`** | Canal principal para docentes y CI externa |
| **tarballs `pnpm pack:release`** | Auditoría offline y smoke de instalación limpia |
| **npm público** | Solo cuando el checklist OSS y el de release estén en verde y se acepte el coste de semver 0.x |

Hasta que npm sea el canal oficial, la documentación debe preferir
instalación desde GitHub (Pi o script).

## Checklist de release

1. **Working tree limpio** en la rama de release.
2. Ejecutar la suite local:
   ```bash
   pnpm install --frozen-lockfile
   pnpm lint
   pnpm typecheck
   pnpm test
   pnpm audit --audit-level=moderate
   ./scripts/check-undici.sh
   ./scripts/check-doc-refs.sh
   ./scripts/check-oss-ready.sh
   pnpm build
   pnpm pack:release
   ```
3. **Versiones alineadas**: `PACKAGE_VERSION` en packages, `package.json`,
   badge del README y entrada en `CHANGELOG.md` (sección de la versión).
4. **SECURITY.md** y residuales al día para esa versión.
5. **Changesets** si se publicará en npm (`pnpm changeset` + version).
6. Tag anotado semver: `vX.Y.Z` (solo dígitos; el auto-update lo exige).
7. GitHub Release con notas copiadas del CHANGELOG (sin secretos).
8. Probar en máquina limpia:
   - `install-from-github.sh --yes --ref vX.Y.Z`
   - o instalación desde tarball de `release/`
9. Smoke docente mínimo: `teacher --version`, `teacher help`, setup en
   dry-run si aplica, ingest de un PDF de prueba.

## Versionado

- **0.x**: breaking changes permitidos con minor o patch si el CHANGELOG
  lo deja claro; preferir minor al romper API de packages.
- **1.0**: solo cuando el checklist OSS marque «estable» (cobertura,
  monolitos troceados, API de dominio congelada, firmas de instalador).

## Auto-actualización

El CLI descarga el instalador del **tag** de la release (no de `main`),
valida forma del script y calcula SHA-256 local. No hay cosign todavía:
documentar el residual en `SECURITY.md` en cada release.
