# Soporte

Teacher CLI es un proyecto **0.x experimental** de código abierto. Este
documento indica dónde pedir ayuda y qué esperar de los mantenedores.

## Canales

| Situación | Dónde |
|-----------|--------|
| Fallo reproducible o regresión | [Issue de bug](https://github.com/686f6c61/teacher/issues/new?template=bug.yml) |
| Idea o mejora | [Issue de feature](https://github.com/686f6c61/teacher/issues/new?template=feature.yml) |
| Duda de uso (no es bug) | [Issue de pregunta](https://github.com/686f6c61/teacher/issues/new?template=question.yml) |
| Vulnerabilidad de seguridad | [SECURITY.md](SECURITY.md) (divulgación responsable; no issues públicos) |
| Contribución de código | [CONTRIBUTING.md](CONTRIBUTING.md) y una PR |

No hay canal de soporte comercial ni SLA de respuesta. Los mantenedores
atienden en la medida de su disponibilidad.

## Antes de abrir un issue

1. Busca en issues abiertos y cerrados por el mismo síntoma.
2. Indica versión (`teacher --version`), SO, Node 22.x y pasos mínimos.
3. Redacta en castellano o inglés; preferimos castellano de España en la
   documentación del proyecto.
4. No pegues claves de API, `credentials.env` ni datos de alumnado.

## Qué no es un bug de Teacher

- El proveedor LLM no responde o cambia de API.
- Un PDF escaneado sin OCR usable o con contraseña.
- Expectativas de «perfecto sin revisión docente»: el diseño asume
  revisión humana de artefactos y citas.

## Documentación útil

- [README](README.md) — instalación y primer uso
- [docs/getting-started.md](docs/getting-started.md) — arranque local
- [docs/development.md](docs/development.md) — mapa del monorepo
