# Guía de contribución

Bienvenido al monorepo `@uni-686f6c61/teacher`. Esta guía cubre todo lo que necesitas
saber para contribuir sin sorpresas.

## Filosofía del proyecto

Tres principios rigen cada decisión técnica y cada línea de código:

**Skin in the game.** Ningún artefacto se entrega sin evidencia. En el código, eso significa
que cada función nueva tiene tests que verifican su comportamiento real. En el producto,
significa que cada material generado lleva manifiestos de trazabilidad (`sources: [chunk_id,
...]`) apuntando a fragmentos reales del temario del profesor. Si no puedes citar la fuente,
no lo incluyas.

**Castellano RAE.** El idioma de salida del producto es castellano neutro según la RAE. Sin
latinismos, sin emojis, títulos en minúsculas (solo la primera letra en mayúscula). Aplica
a código, comentarios, tests, documentación y mensajes de error. Los anglicismos técnicos
asentados (endpoint, middleware, hook, callback, bundle, deploy, pipeline) se aceptan tal
cual. Ver las instrucciones completas en el design doc, sección 2.4.

**No inventar.** Prohibido inventar, asumir o fabricar datos, valores o comportamientos. Si
no tienes la información real, ejecuta el comando, lee el fichero o pregunta. Nunca rellenes
huecos con verosimilitudes. Esta regla aplica al código (no mockear resultados reales sin
marcarlos explícitamente como mock) y a la documentación (no describir comportamientos no
implementados como si existieran).

## Requisitos previos

Antes de tu primera contribución necesitas:

- Node.js 22.x LTS (el fichero `.nvmrc` declara `22`).
- pnpm 10.33.4 (`corepack enable` lo impone vía `packageManager` en `package.json`).
- Git configurado con tu nombre y email reales.

Consulta la guía paso a paso en `docs/getting-started.md`.

Para entender la arquitectura interna antes de tocar código, lee también
`docs/development.md`. Esa guía explica el mapa del monorepo, el flujo Pi/CLI,
la anatomía de comandos y la política de documentación inline.

## Ejecutar la suite localmente

```bash
pnpm install           # instala todas las dependencias del monorepo
pnpm -r typecheck      # TypeScript estricto en los 15 paquetes
pnpm -r test           # vitest en los 15 paquetes
pnpm lint              # biome lint sobre todo el repositorio
pnpm audit             # sin vulnerabilidades moderate o superiores
```

Los cinco comandos deben terminar con código 0 antes de abrir cualquier PR.

Para trabajar en un paquete concreto sin ejecutar la suite completa:

```bash
pnpm --filter @uni-686f6c61/teacher-kb test
pnpm --filter @uni-686f6c61/teacher-kb typecheck
```

## Convenciones de commit

Formato obligatorio:

```
<tipo>: <descripción concisa en minúsculas>

<cuerpo opcional: explica el por qué, no el qué>
```

Tipos válidos:

| Tipo | Cuándo usarlo |
|------|---------------|
| `feat` | Nueva funcionalidad visible para el usuario o para otro paquete. |
| `fix` | Corrección de un bug. |
| `refactor` | Cambio interno que no altera el comportamiento observable. |
| `test` | Añadir o corregir tests. |
| `docs` | Solo documentación. |
| `chore` | Mantenimiento: actualizar dependencias, configuración de CI, etc. |
| `security` | Cambio motivado por una consideración de seguridad. |

Reglas:

- La descripción va en minúsculas y sin punto final.
- El cuerpo explica el **por qué** del cambio, no el qué (el qué se lee en el diff).
- Sin líneas `Co-Authored-By`, `Generated-by` ni ninguna referencia a herramientas de IA.
- Sin emojis en ningún campo del commit.

Ejemplos correctos:

```
feat: añadir verificación de fórmulas con SymPy en teacher-skins

La verificación ejecuta el cálculo en un proceso hijo aislado porque
SymPy puede tardar varios segundos en fórmulas complejas y no queremos
bloquear el hilo principal del CLI.
```

```
fix: corregir resolución de chunk_id cuando el PDF tiene páginas vacías
```

```
chore: alinear @types/node con runtime Node 22
```

## Registrar un changeset

Cuando tu cambio modifica la interfaz pública de uno o más paquetes (es decir, afecta a
consumidores de esos paquetes), debes registrar un changeset. El changeset describe qué
cambia y qué tipo de bump de versión corresponde según semver (major, minor, patch).

```bash
pnpm changeset
```

El asistente interactivo te pregunta:

1. Qué paquetes han cambiado (usa el espacio para seleccionar, intro para confirmar).
2. Si el cambio es major, minor o patch para cada paquete afectado.
3. Un resumen del cambio (una línea; se incluye en el CHANGELOG).

El fichero generado en `.changeset/` va incluido en el mismo commit o PR que el cambio.

No registres changeset si tu PR solo afecta a tests, documentación o configuración interna
que no altera la interfaz pública.

## Añadir un paquete nuevo

Antes de añadir un paquete:

1. Comprueba que no existe ya uno con responsabilidad equivalente (consulta la tabla de
   paquetes en `README.md`).
2. Verifica que el nuevo paquete encaja en el DAG sin crear ciclos (diagrama en
   `docs/development.md`). Cualquier arista nueva que cierre un ciclo es bloqueante y
   requiere documentar la decisión en la PR.
3. Lee el mapa de paquetes en `docs/development.md`.

Pasos para materializar el nuevo paquete:

1. Crear `packages/<nombre>/` con la estructura estándar:
   ```
   packages/<nombre>/
   ├── README.md
   ├── package.json
   ├── tsconfig.json
   ├── vitest.config.ts
   └── src/
       ├── index.ts
       └── index.test.ts
   ```
2. El `package.json` declara nombre, versión alineada con la raíz y dependencias
   internas correctas según el DAG de paquetes del monorepo.
3. El `tsconfig.json` extiende `../../tsconfig.base.json`.
4. El `src/index.ts` incluye cabecera JSDoc de módulo (nombre, propósito, enlace al README).
5. El `src/index.test.ts` tiene al menos un test trivial que verifique que el módulo se
   importa sin errores.
6. El `README.md` describe el propósito del paquete, su posición en el DAG, los comandos
   disponibles y sus dependencias internas.
7. Ejecuta la suite completa y confirma código 0 en los cinco comandos.
8. Registra un changeset de tipo `minor` si el paquete es nuevo y tiene interfaz pública.

## Añadir un slash command nuevo

Todos los slash commands siguen el mismo patrón. El flujo para añadir `/teacher:mi-comando`:

### Paso 1 — Lógica de negocio en el paquete correspondiente

Escribe **primero el test** (TDD), luego la implementación. Coloca ambos ficheros en el
paquete adecuado (por ejemplo `teacher-generation`):

```
packages/teacher-generation/src/
  mi-comando.ts          # lógica de negocio
  mi-comando.test.ts     # tests unitarios
```

`packages/teacher-forum/src/` es el ejemplo más reciente y limpio para tomar como
referencia de estructura y estilo.

### Paso 2 — Catálogo, handler y superficies de entrada

En el paquete umbrella `@uni-686f6c61/teacher` registra el comando en las piezas
que correspondan:

1. `packages/teacher/src/lib/workflows-schema.ts`: añade el nombre a
   `NOMBRES_COMANDO_VALIDOS`.
2. `packages/teacher/src/commands/index.ts`: añade la entrada en `HANDLERS` y el
   adaptador de argumentos necesario.
3. `packages/teacher/workflows/teacher-<comando>.yml`: describe uso, ejemplos,
   categoría, modo y shape de entrada.
4. `packages/teacher/src/cli.ts`: actualiza ayuda, menú o alias si el comando debe
   aparecer en el journey interactivo.
5. `packages/teacher/pi-extension/index.js`: normalmente no hace falta tocarlo; solo
   añade descripción o alias posicional si mejora la UX Pi.

### Paso 3 — Tests obligatorios

- Tests unitarios para la lógica de negocio (paquete correspondiente).
- Test del handler del comando en el umbrella (al menos un happy path y un error esperado).
- Si el comando afecta a Pi, añade o actualiza cobertura en `pi-package.test.ts`.

### Paso 4 — Documentación obligatoria

- Cabecera de módulo en cada fichero nuevo.
- Docstring en cada función pública nueva.
- Actualiza la tabla de comandos en `README.md`.
- Si hay una decisión de diseño no obvia, documéntala en la PR y enlaza la sección
  relevante de `docs/development.md` o la guía afectada.
- Registra un changeset para los paquetes afectados.

## Política de TDD y cero deuda nueva

El proyecto aplica estas reglas sin excepción:

- **TDD estricto**: el test debe existir y fallar antes de que exista la implementación.
- **Cero deuda técnica nueva**: no se fusiona código con `TODO` sin ticket asociado,
  tipos `any` sin justificación documentada, ni funciones públicas sin docstring.
- **Cero vulnerabilidades nuevas**: `pnpm audit` debe seguir a 0 tras el cambio.
- **Tipos estrictos**: `tsconfig.base.json` activa `strict: true`. No añadas
  supresiones de tipos (`@ts-ignore`, cast forzado) sin un comentario que explique el motivo.

## Entorno de desarrollo con Docker

Si prefieres no instalar Node y pnpm en tu máquina local:

```bash
git clone https://github.com/686f6c61/teacher.git
cd teacher-cli
cp .env.example .env
# Edita .env con tu clave de proveedor LLM
docker compose up --build
```

El servicio monta los ficheros del host en el contenedor, así que los cambios son
inmediatos. Consulta [docs/deployment/docker-quickstart.md](docs/deployment/docker-quickstart.md)
para la guía detallada con variables de entorno y comandos de depuración.

## Migraciones SQL del store (multi-paquete)

El store SQLite vive en `packages/teacher-kb` (`store.db` por asignatura). Las
migraciones están numeradas y se aplican en orden estricto. Cualquier package
del monorepo que necesite nuevas tablas o columnas **no** escribe SQL suelto:
la migración se registra en `teacher-kb`.

### Reglas

1. **Ownership único.** Solo `packages/teacher-kb/src/store/migrations.ts` (y
   ficheros SQL bajo `packages/teacher-kb/src/store/migrations/`) definen el
   esquema. Otros packages consumen el store vía la API pública de `teacher-kb`.
2. **Numeración monotónica.** El siguiente id es `max(existentes) + 1`. No
   reutilices ids saltados (el salto histórico 005 → 009 está documentado y no
   se rellena).
3. **Forward + rollback.** Cada migración aporta SQL de ida y, cuando sea
   viable en SQLite, de vuelta. Si el rollback es destructivo o imposible,
   documenta la advertencia en el comentario de la migración y en el test.
4. **Tests de ida/vuelta.** Añade casos en `migrations.test.ts` que apliquen
   la migración sobre un store vacío o fixture, comprueben el esquema y, si
   hay rollback, lo ejerzan.
5. **Sin `exec` con SQL dinámico del usuario.** Solo DDL/DML estáticos en
   migraciones; en runtime, prepared statements.
6. **Conflicto multi-paquete.** Si `teacher-graph`, `teacher-bibliography` u
   otro package necesita columnas, abre la PR contra `teacher-kb` (o una PR
   acoplada) y menciona el consumidor en el cuerpo del commit. Evita dos
   migraciones concurrentes con el mismo número en ramas paralelas: rebaja
   renumerando antes de merge.
7. **Documentación.** Actualiza o enlaza los documentos de migraciones en
   cabecera de `migrations.ts` cuando el cambio sea de diseño (no solo un
   índice).

### Plantilla mínima

```text
packages/teacher-kb/src/store/migrations/
  NNN-descripcion-corta.sql
  NNN-descripcion-corta.rollback.sql   # si aplica
packages/teacher-kb/src/store/migrations.ts   # registro
packages/teacher-kb/src/store/migrations.test.ts
```

## Política de seguridad

Para reportar una vulnerabilidad de seguridad, consulta `SECURITY.md`. No abras un issue
público para vulnerabilidades; usa el canal de divulgación responsable indicado allí.

**Reglas de seguridad para contributors:**

- **NUNCA** commitees `.env`, `credentials.env`, claves de API, tokens ni contraseñas.
  El `.gitignore` ya los excluye, pero la responsabilidad también es tuya. Si por error
  incluyes una clave en un commit, rótalas inmediatamente y contacta con el mantenedor.
- Antes de añadir una dependencia nueva, verifica que no tiene CVEs conocidos (`pnpm audit`).
  Fija la versión exacta (sin `^` ni `~`) y documenta la justificación en el PR.
- No uses `child_process.exec` con entrada de usuario. Si una integración necesita un
  proceso externo, usa argumentos separados, valida rutas con las utilidades del paquete
  correspondiente y añade tests de entrada maliciosa.
- El código que necesite ejecutar código arbitrario externo debe pasar por el sandbox del
  paquete `teacher-skins`; documenta el motivo en la PR y añade pruebas adversariales.
- Las actions de GitHub deben pinarse a SHA40, no a tags flotantes.

## Revisión de PR

Toda PR necesita:

- Los cinco comandos en verde (`install`, `typecheck`, `test`, `lint`, `audit`).
- Tests que cubran la nueva funcionalidad o la corrección.
- Documentación actualizada (cabecera de módulo, docstrings, README del paquete si aplica).
- Changeset registrado si el cambio es visible para consumidores del paquete.

Una PR sin tests o sin documentación no pasa la gate de QA.
