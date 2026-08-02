# Uso Desde Pi

Esta es la guía de distribución principal de teacher. La idea es que el usuario
no tenga que clonar el repositorio ni instalar el CLI a mano: instala el paquete
en Pi y trabaja con comandos `/teacher:*`.

Pi es la puerta de entrada. El CLI `teacher` sigue existiendo para desarrollo,
automatizaciones y pruebas, pero el flujo público recomendado es `pi install`.

---

## 1. Qué Instala

Al instalar `@uni-686f6c61/teacher`, Pi carga una extensión declarada en el
`package.json` del paquete. Esa extensión registra los comandos:

- `/teacher`
- `/teacher:setup`
- `/teacher:onboard`
- `/teacher:ingest`
- `/teacher:status`
- `/teacher:reindex`
- `/teacher:preparar-tema`
- `/teacher:generar-vocabulario`
- `/teacher:generar-laboratorio`
- `/teacher:generar`
- `/teacher:evaluar`
- y el resto del catálogo `/teacher:*`.

```mermaid
flowchart LR
  A["pi install npm:@uni-686f6c61/teacher"] --> B["Pi carga la extensión"]
  B --> C["Aparecen /teacher y /teacher:*"]
  C --> D["Teacher lee el temario"]
  D --> E["Teacher genera materiales docentes"]
  E --> F["El profesor revisa HTML, Markdown, PDF o Moodle"]
```

El paquete guarda datos en tu máquina: configuración global en
`~/.config/teacher-cli/`, configuración de asignatura en `course.config.yml` e
índices en `data/asignaturas/<asignatura-id>/store.db`.

---

## 2. Instalación Pública

Cuando el paquete esté publicado:

```bash
pi install npm:@uni-686f6c61/teacher
```

Después recarga Pi:

```text
/reload
```

Comprueba que el paquete aparece:

```bash
pi list
```

Y empieza:

```text
/teacher
/teacher:setup
```

Si después de instalar no existe el comando `pi`, normalmente está instalado
pero su carpeta todavía no está activa en la terminal. Abre una terminal nueva
o ejecuta:

```bash
export PATH="$HOME/.npm-global/bin:$PATH"
pi
```

Si los comandos no aparecen, ejecuta:

```bash
pi update --extensions
```

---

## 3. Criterios Pi Que Debe Cumplir

Pi permite instalar paquetes desde npm, git o rutas locales. Para que teacher
sea publicable como paquete Pi y aparezca de forma comprensible en el ecosistema,
debe cumplir estos puntos:

| Criterio | Estado En Teacher |
|---|---|
| `package.json` declara `pi.extensions` | OK: `./pi-extension/index.js`. |
| El paquete incluye `keywords: ["pi-package"]` | OK, necesario para descubrimiento. |
| El entrypoint está dentro del tarball npm | OK: `files` incluye `pi-extension`. |
| Las dependencias runtime están en `dependencies` | OK: Pi instala dependencias de producción. |
| No se importan paquetes core de Pi sin `peerDependencies` | OK: el entrypoint usa JSDoc local y no importa `@earendil-works/*`. |
| No hay rutas absolutas del repo en el entrypoint público | OK: importa desde `../dist`. |
| La documentación advierte de permisos completos | OK: ver sección de seguridad. |
| Instalación limpia desde tarball registra comandos | Debe probarse en cada release. |
| `pi install npm:@uni-686f6c61/teacher` funciona | Pendiente hasta publicar en npm. |

```mermaid
flowchart TD
  A["package.json"] --> B{"¿Tiene keyword pi-package?"}
  A --> C{"¿Tiene pi.extensions?"}
  A --> D{"¿Incluye pi-extension en files?"}
  C --> E["Pi carga ./pi-extension/index.js"]
  D --> E
  B --> F["Aparece como paquete Pi discoverable"]
  E --> G["Registra /teacher y /teacher:*"]
```

Estos criterios están alineados con la documentación pública de Pi: los paquetes
declaran recursos bajo la clave `pi`, usan `pi-package` para descubrimiento y
deben mantener dependencias runtime en `dependencies`.

---

## 4. Seguridad y Permisos

Los paquetes Pi se ejecutan con permisos completos del sistema del usuario. Por
eso teacher debe ser fácil de auditar:

- El entrypoint público no usa `eval`, `Function`, `vm` ni rutas dinámicas desde
  input de usuario.
- Los comandos registrados salen de la whitelist interna
  `NOMBRES_COMANDO_VALIDOS`.
- Los argumentos se parsean con un tokenizer propio, no con shell.
- Las claves se guardan en `~/.config/teacher-cli/credentials.env` y no se
  imprimen.
- La ingesta y las exportaciones escriben en rutas explícitas o en
  `data/asignaturas/<id>`.
- Los artefactos docentes deben mostrar referencias legibles; el chunk técnico
  queda para auditoría.
- Los backends pesados u opcionales, como Transformers.js local, no se instalan
  en el paquete Pi base; se activan instalando el extra correspondiente si el
  profesor lo necesita.

Antes de instalar cualquier paquete Pi de terceros, Pi recomienda revisar el
código fuente porque las extensiones pueden ejecutar código con permisos del
usuario. Teacher debe aplicar esa misma transparencia consigo mismo.

---

## 5. Prueba Local Antes De Publicar

Para auditar una candidata desde el repositorio:

```bash
git clone https://github.com/686f6c61/teacher.git
cd teacher-cli
corepack enable
pnpm install --frozen-lockfile
pnpm build
pi install ./packages/teacher
```

Esta instalación local usa el mismo manifest que la publicación npm:

```json
{
  "pi": {
    "extensions": ["./pi-extension/index.js"]
  }
}
```

Si cambias código y recompilas, recarga Pi con `/reload`.

---

## 6. Primer Flujo Docente

```text
/teacher:setup
/teacher:onboard --asignatura-id curso-101 --asignatura-nombre "Asignatura Demo"
/teacher:ingest --origen ~/Temario-Curso --asignatura-id curso-101
/teacher:status
/teacher:reindex --asignatura-id curso-101 --batch-size 64
/teacher:preparar-tema "Tema 1" --html --output-dir out/guiones
/teacher:introductor-tema "Tema 1" --html --output-dir out/introductores
/teacher:diapositivas "Tema 1" --html --output-dir out/diapositivas
/teacher:ficha-actividad "Tema 1" --html --output-dir out/fichas
/teacher:ticket-salida "Tema 1" --html --output-dir out/tickets
/teacher:ejemplos-contraejemplos "Tema 1" --html --output-dir out/ejemplos
/teacher:banco-analogias "Tema 1" --html --output-dir out/analogias
/teacher:matriz-competencias "Tema 1" --html --output-dir out/competencias
/teacher:simulador "Tema 1" --html --output-dir out/simuladores
/teacher:generar-laboratorio "Tema 1" --asignatura-id curso-101 --output-dir out/lab-01
/teacher:export-html out --output-path out/index.html
```

```mermaid
flowchart TD
  A["Configurar proveedor"] --> B["Crear asignatura"]
  B --> C["Ingestar documentos"]
  C --> D["Comprobar estado"]
  D --> E{"¿Faltan vectores?"}
  E -- "Sí" --> F["Reindexar"]
  E -- "No" --> G["Generar materiales"]
  F --> G
  G --> H["Exportar HTML"]
  H --> I["Revisar antes de clase"]
```

Para profesorado no técnico, lo importante es no memorizar todos los comandos:
empieza con `/teacher`, ejecuta `/teacher:setup` una vez y después trabaja por
asignatura con `/teacher:onboard`, `/teacher:ingest`, `/teacher:status` y los
materiales que necesites.

---

## 7. Release Checklist

Antes de publicar:

```bash
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm audit --audit-level=moderate
pnpm pack:release
```

Checks específicos Pi:

```bash
pnpm --filter @uni-686f6c61/teacher test
tar -tf release/uni-686f6c61-teacher-0.6.0.tgz | grep pi-extension/index.js
tar -xOf release/uni-686f6c61-teacher-0.6.0.tgz package/package.json | grep -A8 '"pi"'
```

Comprueba que el tarball principal incluye la extensión Pi:

```bash
tar -tf release/uni-686f6c61-teacher-0.6.0.tgz | grep pi-extension
tar -xOf release/uni-686f6c61-teacher-0.6.0.tgz package/package.json | grep -A4 '"pi"'
```

Publicación:

```bash
pnpm changeset:publish
```

Todos los paquetes públicos llevan `publishConfig.access=public` para evitar que
npm intente publicar el scope como privado.

---

## 8. Problemas Frecuentes

| Síntoma | Qué hacer |
|---|---|
| No aparecen `/teacher:*` | Ejecuta `/reload` o `pi update --extensions`. |
| `pi: command not found` | Abre una terminal nueva o ejecuta `export PATH="$HOME/.npm-global/bin:$PATH"`. |
| `pi install` no encuentra el paquete | Comprueba que la versión está publicada en npm. |
| Falta una API key | Ejecuta `/teacher:setup`. |
| El índice está vacío | Revisa la ruta usada en `/teacher:ingest`. |
| La generación tarda mucho | Es normal con LLMs grandes; revisa `teacher cost` o `/teacher:cost` después. |
| Quieres usar terminal clásica | Instala también `npm install -g @uni-686f6c61/teacher`. |
