# Política de seguridad

## Versiones con soporte activo

| Versión | Con soporte |
|---------|-------------|
| `0.6.x` (versión actual) | Sí |
| `0.5.x` | Solo parches críticos |
| `< 0.5.0` | No |

La versión actual del monorepo es `0.6.0` (2026-06-14, con endurecimientos de
auditoría de 2026-08). Las versiones anteriores al último release publicado no
reciben parches de seguridad salvo que la vulnerabilidad sea crítica
(CVSS >= 9.0) y no exista una actualización a la versión actual viable.

## Cómo reportar una vulnerabilidad

**No abras un issue público para reportar vulnerabilidades de seguridad.**

Usa el canal de divulgación responsable:

- Correo: `rafael.benitez@sparring.dev`
- Asunto: `[SECURITY] @uni-686f6c61 — <resumen breve>`
- Adjunta toda la información disponible: descripción del problema, pasos para
  reproducirlo, impacto estimado, versión afectada y, si la tienes, una prueba
  de concepto.

Compromiso de respuesta: **acuse de recibo en un plazo máximo de 72 horas** desde
la recepción del correo. El mantenedor evaluará la severidad con CVSS 3.1 o CVSS 4.0
y mantendrá informado al reportador hasta la resolución.

## Plazo de divulgación

El plazo de divulgación pública coordinada es de **90 días** desde la recepción del
reporte, o inmediatamente tras la publicación del parche si ocurre antes. Si el parche
requiere un plazo mayor por razones técnicas justificadas, el mantenedor lo comunicará
al reportador antes de que venza el plazo.

## Alcance de esta política

Está dentro del alcance:

- Vulnerabilidades en el código fuente de cualquiera de los paquetes del monorepo
  (`packages/*`).
- Problemas en los workflows de CI/CD (`.github/workflows/`) que permitan
  inyección de código, escalada de privilegios o exfiltración de secretos.
- Dependencias directas con CVE que afecten a la cadena de suministro del
  paquete publicado.
- Configuraciones que expongan accidentalmente secretos o material académico
  de los profesores.
- Tratamiento de datos del profesor y del alumno.

Está fuera del alcance:

- Vulnerabilidades en las dependencias `@pi-unipi/*` y `pi-*` (pertenecen a
  otro repositorio; repórtalas allí).
- Ingeniería social dirigida al mantenedor.
- Render SVG vía `mermaid-cli` (diferido; el stub actual lanza
  `KB_GRAPH_RENDER_FAILED` sin invocar subprocesos).

## Controles cerrados y residuales (0.6.x)

### Cerrados (defensa en profundidad verificada)

| Área | Mitigación |
|------|------------|
| SSRF en ingesta/bibliografía | `safeFetch`: esquemas, IPs privadas/metadata, pin de IP en socket por defecto, redirects revalidados, límites de bytes/timeout |
| Credenciales | `profile.yml` sin claves; `credentials.env` 0600; escritura atómica |
| Path traversal en salidas de curso | `resolverPathSeguro` / `resolverOutputPath` anclados a `baseDir` |
| XSS en HTML docente (href/src) | Allowlist de esquemas (`http`, `https`, `mailto`, relativos; `data:image` solo en img) |
| XSS Mermaid labels | Escape HTML + `securityLevel: 'strict'` |
| SQL injection | Prepared statements; `exec` solo en migraciones DDL estáticas |
| XXE arXiv | DOCTYPE rechazado, profundidad acotada |
| Cifrado en reposo | AES-256-GCM con AAD inyectivo + keystore scrypt/HKDF |
| Command injection CLI | Sin `child_process` en paquete teacher; spawn con `shell: false` |
| Citas de foro | Fragmento literal y `chunkId` del top-K |

### Residuales conocidos (honestos)

| Residual | Riesgo | Estado |
|----------|--------|--------|
| DNS rebinding / TOCTOU en `safeFetch` | Si el caller inyecta un `fetch` propio, no hay pin de IP | Con el cliente por defecto, el socket usa la IP ya validada (`lookup` fijado); residual solo en mocks/inyección |
| Sandbox de código sin unshare/firejail (p. ej. macOS) | Nivel `minimo`: la ejecución de código se rechaza (`fail-closed`) | Aceptable |
| Sandbox con unshare (sin private mount) | Red aislada; FS no es chroot completo | Firejail usa `--private=<tmpdir>` cuando está disponible |
| Auto-actualización del instalador | Script del tag de la release + validación de forma + SHA-256 local; sin firma cosign | Preferir cosign/attestations en releases futuras |
| Prompt injection en RAG | Detección heurística; el texto marcado puede entrar al índice | Residual inherente a RAG; mitigar con revisión docente |
| HTML con Mermaid desde CDN | Sin SRI si se abre con red | Preferir offline o pin SRI |

## Proceso de resolución

1. Recepción y acuse de recibo (<= 72 h).
2. Triage CVSS y alcance.
3. Parche en rama de seguridad o release de parche.
4. Divulgación coordinada y entrada en CHANGELOG.

## Referencias internas

- `docs/privacidad.md` — tratamiento de datos y RGPD.
