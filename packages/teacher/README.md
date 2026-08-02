# @uni-686f6c61/teacher

> **Madurez 0.x experimental.** La API pública de este package puede cambiar sin periodo de deprecación hasta 1.0. Úsalo con fijación de versión en el consumidor.

Paquete Pi principal de `686f6c61/teacher-cli`.

Convierte temarios en materiales docentes verificables, con citas exactas al chunk.

---

## Instalación

Uso recomendado desde Pi:

```bash
pi install npm:@uni-686f6c61/teacher
```

Después, dentro de Pi:

```text
/reload
/teacher
/teacher:setup
```

Desde el monorepo, para auditar una candidata local:

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm build
pi install ./packages/teacher
```

CLI avanzado:

```bash
npm install -g @uni-686f6c61/teacher
teacher
```

El CLI y los comandos `/teacher:*` comparten el mismo motor.

---

## Uso Básico En Pi

```text
/teacher
/teacher:status
/teacher:setup
/teacher:onboard --asignatura-id ia-101 --asignatura-nombre "Inteligencia Artificial"
/teacher:ingest --origen ./Temario-IA --asignatura-id ia-101
/teacher:preparar-tema "Tema 1" --html --output-dir out/guiones
/teacher:generar-vocabulario "Tema 1" --html --output-dir out/vocabulario
/teacher:generar-laboratorio "Tema 1" --asignatura-id ia-101 --output-dir out/lab
/teacher:generar --asignatura-id ia-101 --tema-filtro "Tema 1" --num-ejercicios 10 --output-dir out/ejercicios
/teacher:export-html out --output-path out/index.html
```

`/teacher` muestra versión, propósito y el camino recomendado. El CLI `teacher`
sin argumentos abre una consola guiada equivalente para uso avanzado en
terminal.

---

## Proveedores

Soporta NaN, Anthropic, OpenAI, Google Gemini, Ollama Cloud y OpenRouter.
NaN usa `https://api.nan.builders/v1` por defecto y funciona como servidor
OpenAI-compatible con `base_url`, modelo y `NAN_API_KEY`.

Las claves viven en `~/.config/teacher-cli/credentials.env`. Nunca se guardan
en `course.config.yml`.

---

## Documentación

- [README principal](../../README.md)
- [Guía de primer uso](../../docs/guides/primer-uso.md)
- [Uso desde Pi](../../docs/guides/pi-dev.md)
- [Quickstart local](../../docs/guides/quickstart-local.md)
- [Comandos](./docs/commands.md)
- [Proveedores y perfiles](../../docs/profiles.md)

## Licencia

MIT.
