# Guía de inicio

Desde el clone hasta los tests verdes. Sin pasos intermedios inventados.

**Audiencia:** cualquier persona que llegue nueva al proyecto, incluyendo contributors
futuros y el propio mantenedor en una máquina limpia.

---

## Prerrequisitos

Necesitas estas herramientas antes de empezar:

| Herramienta | Versión requerida | Cómo comprobarla |
|-------------|-------------------|------------------|
| Git | Cualquier versión reciente | `git --version` |
| nvm | Cualquier versión reciente | `nvm --version` |
| Node.js | 22.x LTS | `node --version` |
| Corepack | Incluido con Node 16.9+ | `corepack --version` |
| pnpm | 10.33.4 (via Corepack) | `pnpm --version` |

Teacher declara `engines.node: ">=22.0.0 <23"`. Node 20 queda fuera porque ya no
es una base adecuada para una distribución pública. Node 24 se tratará como
runtime candidato cuando exista una pasada de CI y smoke tests con binarios
nativos reconstruidos.

Si no tienes nvm instalado, instálalo siguiendo la guía oficial en
`https://github.com/nvm-sh/nvm`. Si prefieres `fnm` o `mise`, también leen `.nvmrc` y
funcionan igual para este proyecto.

pnpm **no** se instala manualmente. Corepack lo gestiona automáticamente usando la versión
declarada en `packageManager` del `package.json` raíz. No ejecutes `npm install -g pnpm`.

---

## Paso 1 — Clonar el repositorio

```bash
git clone https://github.com/686f6c61/teacher.git
cd teacher-cli
```

Si ves esto al entrar al directorio:

```
Found '.nvmrc' with version '22'
Now using node v22.x (npm v10.x)
```

nvm ha activado Node 22 automáticamente. Si no lo ves, ejecuta `nvm use` manualmente.

---

## Paso 2 — Activar Corepack

```bash
corepack enable
```

Corepack ya viene con Node 16.9+. Si el comando falla, comprueba que tienes Node 22
activo (`node --version`).

Después de este paso, cada vez que ejecutes `pnpm` en este directorio, Corepack usará
exactamente la versión `10.33.4` declarada en `package.json`. No importa qué versión de
pnpm tengas instalada globalmente.

---

## Paso 3 — Instalar dependencias

```bash
pnpm install
```

Si el comando termina con código 0, verás algo similar a:

```
Lockfile is up to date, resolution step is skipped
Progress: resolved 150, reused 150, downloaded 0, added 0, done

dependencies:
Done in 2.1s
```

Si ves warnings de `Unsupported engine`, comprueba que estás usando Node 22.x o
otra versión mayor. Cualquier otra major debe tratarse como no soportada hasta que la
validemos con dependencias nativas.

Si ves un error `ERR_PNPM_WORKSPACE_PKG_NOT_FOUND` o similar, es probable que la versión
de pnpm no sea la correcta. Comprueba con `pnpm --version` que devuelve `10.33.4`.

---

## Paso 4 — Verificar TypeScript

```bash
pnpm -r typecheck
```

Resultado esperado: 15 paquetes procesados, 0 errores. Si ves algo como:

```
@uni-686f6c61/core typecheck
@uni-686f6c61/teacher-llm-router typecheck
...
@uni-686f6c61/teacher typecheck
```

sin líneas de error entre medias, el TypeScript estricto está verde.

---

## Paso 5 — Ejecutar los tests

```bash
pnpm -r test
```

Resultado esperado: 30 tests en verde (2 por paquete, en los 15 paquetes).

```
 ✓ packages/core/src/index.test.ts (2)
 ✓ packages/teacher-llm-router/src/index.test.ts (2)
...
 Test Files  15 passed (15)
 Tests       30 passed (30)
```

Si ves algún test en rojo, es un fallo de regresión. No continúes hasta resolverlo.

---

## Paso 6 — Lint y auditoría (opcional pero recomendado)

```bash
pnpm lint    # biome sobre el código del monorepo
pnpm audit   # 0 vulnerabilidades moderate o superiores
```

Estos dos comandos también los ejecuta CI en cada PR. Si tu entorno local los pasa, la PR
tiene más probabilidades de pasar CI sin intervención.

---

## Trabajar en un paquete concreto

No necesitas ejecutar la suite completa cada vez. Puedes filtrar a un paquete concreto:

```bash
# Solo tests de teacher-kb
pnpm --filter @uni-686f6c61/teacher-kb test

# Solo typecheck de teacher-generation
pnpm --filter @uni-686f6c61/teacher-generation typecheck

# Tests de teacher-kb y todos sus dependientes (los que dependen de él en el DAG)
pnpm --filter @uni-686f6c61/teacher-kb... test
```

El DAG de dependencias se infiere de los `package.json` de cada paquete con `pnpm list --recursive`.
Úsalo para saber qué paquetes afecta un cambio.

---

## Errores frecuentes

**Error: `Unsupported engine`**

Ocurre cuando Node instalado no entra en el rango soportado. El proyecto declara
`engines.node: ">=22.0.0 <23"`. Solución: usa Node 22.x LTS y ejecuta `nvm use` en el directorio del
proyecto.

**Error: `ERR_PNPM_MISMATCHED_LOCKFILE`**

El lockfile no coincide con el `package.json`. Ocurre si alguien añadió una dependencia
sin actualizar el lockfile. Solución: `pnpm install` (sin `--frozen-lockfile`) para
regenerar el lockfile y después confirmar el cambio en Git.

**Error: `ERR_PNPM_FROZEN_LOCKFILE`**

CI ejecuta `pnpm install --frozen-lockfile` y el lockfile no coincide. Solución en local:
regenera el lockfile con `pnpm install` y añade `pnpm-lock.yaml` al commit.

**Warning: `corepack is not supported by your version of npm`**

Asegúrate de tener Node 22 activo. Versiones de Node anteriores a la 16.9 no incluyen
Corepack. Solución: `nvm use` en el directorio del proyecto.

**Error de TypeScript: `Cannot find module '@uni-686f6c61/core'`**

Las dependencias internas del workspace no están enlazadas. Solución: `pnpm install` en la
raíz del monorepo para que pnpm cree los enlaces simbólicos en `node_modules`.

**biome reporta errores en ficheros de `node_modules` o `dist`**

Verifica que `biome.json` excluye `node_modules` y `dist` en `files.includes`.
Si has añadido rutas fuera de esos directorios, biome las procesa. Mueve los
artefactos generados a `dist/` o ajusta la configuración.

---

## Siguiente paso

Una vez con la suite verde, lee `CONTRIBUTING.md` para conocer las convenciones de commit,
el flujo de changesets y cómo añadir un paquete nuevo.
