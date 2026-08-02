# 686f6c61/teacher-cli

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-0.2.1-green.svg)](CHANGELOG.md)

> Spanish is the primary language of this project. For the full user guide,
> see [README.md](README.md).

Teacher converts course materials into verifiable teaching artifacts with exact
citations to the source chunk.

It is primarily distributed as a Pi package for university instructors. It
ingests PDFs or folders, builds a local course index and generates practical
teaching materials: lesson plans, glossaries, bibliography, concept graphs,
labs, practice packs, exercises, rubrics, forum answers, assessment reports and
navigable HTML exports.

---

## Install

Teacher is prepared for Linux and macOS. Windows has not been tested yet, so it
is not listed as a supported platform until installation, native binaries, CLI,
Pi package and exports pass on a real Windows environment.

Recommended Pi install:

```bash
pi install npm:@uni-686f6c61/teacher
```

Then reload Pi and start:

```text
/reload
/teacher
/teacher:setup
```

Local Pi package smoke before publishing:

```bash
git clone https://github.com/686f6c61/teacher.git
cd teacher-cli
corepack enable
pnpm install --frozen-lockfile
pnpm build
pi install ./packages/teacher
```

Advanced CLI install:

```bash
npm install -g @uni-686f6c61/teacher
teacher
```

---

## Quickstart In Pi

Help command:

```text
/teacher
```

Typical flow:

```text
/teacher:setup
/teacher:onboard --asignatura-id ia-101 --asignatura-nombre "Artificial Intelligence"
/teacher:ingest --origen ~/materials/IA-101 --asignatura-id ia-101
/teacher:status
/teacher:reindex --asignatura-id ia-101 --batch-size 64
/teacher:preparar-tema "Tema 1" --html --output-dir out/lesson-plans
/teacher:generar-vocabulario "Tema 1" --html --output-dir out/glossary
/teacher:generar --asignatura-id ia-101 --tema-filtro "Tema 1" --num-ejercicios 10 --output-dir out/exercises
/teacher:generar-laboratorio "Tema 1" --asignatura-id ia-101 --output-dir out/lab-01
/teacher:export-html out --output-path out/index.html
```

`ingest` extracts pages, chunks and source references. `reindex` computes
embeddings for semantic search. The local embedding backend is
`Xenova/paraphrase-multilingual-MiniLM-L12-v2` with 384-dimensional vectors;
in the Pi package it is an optional extra, so install
`@huggingface/transformers@4.2.0` only if you need local embeddings.

---

## Supported Providers

| Provider | Env var | Notes |
|---|---|---|
| NaN | `NAN_API_KEY` | OpenAI-compatible. Default base URL: `https://api.nan.builders/v1`. Teacher lists multimodal `qwen3.6` and `gemma4`. |
| Anthropic | `ANTHROPIC_API_KEY` | Claude models available to your account. |
| OpenAI | `OPENAI_API_KEY` | OpenAI models available to your account. |
| Google Gemini | `GOOGLE_API_KEY` | Canonical Google env var. |
| Ollama Cloud | `OLLAMA_API_KEY` | Cloud models available to your account. |
| OpenRouter | `OPENROUTER_API_KEY` | OpenRouter-routed models. |

Secrets are stored in `~/.config/teacher-cli/credentials.env`, not in
`course.config.yml`.

---

## Generated Artifacts

Teacher can generate:

- Lesson plans.
- Glossaries.
- Bibliography.
- Per-topic and global concept graphs.
- Labs and practice packs.
- Single-answer multiple-choice tests.
- Open questions.
- Guided problems.
- Coding exercises.
- Moodle banks.
- Forum answers.
- Rubrics.
- Assessment/grading reports for student submissions, with a stored rubric, a rubric file or a provisional rubric.
- Calendar and ICS files.
- Markdown, HTML, LaTeX, PDF, DOCX and Moodle exports.
- Audits for citations, coverage, difficulty, tokens and cost.

---

## Release Candidate Status

Current version: `0.2.1`.

Local release checks passed on June 7, 2026:

- `pnpm lint`
- `pnpm typecheck`
- `pnpm build`
- `pnpm test`
- `pnpm audit --audit-level=moderate`
- `pnpm pack:release`
- clean install from tarballs

---

## Documentation

| Document | Purpose |
|---|---|
| [README.md](README.md) | Full Spanish README. |
| [docs/guides/primer-uso.md](docs/guides/primer-uso.md) | Step-by-step guide for instructors. |
| [docs/guides/quickstart-local.md](docs/guides/quickstart-local.md) | Local installation quickstart. |
| [docs/guides/artefactos-docentes.md](docs/guides/artefactos-docentes.md) | Quality criteria for teaching artifacts. |
| [docs/profiles.md](docs/profiles.md) | Providers, profiles and custom inference servers. |
| [docs/releases/v0.2.1.md](docs/releases/v0.2.1.md) | Release notes for v0.2.1. |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Contributor guide. |

License: [MIT](LICENSE).
