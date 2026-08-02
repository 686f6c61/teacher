#!/usr/bin/env bash
# scripts/check-oss-ready.sh
#
# Comprobaciones baratas de preparación pública (sin red, sin ripgrep).
# Solo exige documentación de producto y scripts/CI operativos.
#
# Uso: ./scripts/check-oss-ready.sh

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

fallos=0
aviso() { echo "  [AVISO] $*" >&2; }
fallo() { echo "  [FALLO] $*" >&2; fallos=$((fallos + 1)); }
ok() { echo "  [OK] $*"; }

contiene() {
  local fichero="$1"
  local patron="$2"
  [[ -f "$fichero" ]] && grep -Eq "$patron" "$fichero"
}

echo "[check-oss-ready] documentos de producto obligatorios…"
for f in \
  LICENSE \
  README.md \
  SECURITY.md \
  CONTRIBUTING.md \
  CODE_OF_CONDUCT.md \
  SUPPORT.md \
  CHANGELOG.md \
  docs/README.md \
  docs/RELEASING.md \
  docs/profiles.md \
  docs/privacidad.md \
  docs/guides/primer-uso.md \
  docs/guides/artefactos-docentes.md \
  docs/releases/v0.6.0.md
do
  if [[ -f "$f" ]]; then ok "$f"
  else fallo "falta $f"
  fi
done

echo "[check-oss-ready] no publicar documentación interna…"
if [[ -d docs/project ]]; then
  fallo "docs/project/ no debe existir en el árbol público (ADRs/arquitectura interna)"
else
  ok "sin docs/project/"
fi
if [[ -f .github/dependabot.yml ]]; then
  fallo ".github/dependabot.yml no debe publicarse (política del proyecto)"
else
  ok "sin dependabot.yml"
fi

echo "[check-oss-ready] versiones alineadas a package.json raíz…"
ROOT_VER="$(node -p "require('./package.json').version")"
ok "versión raíz ${ROOT_VER}"
while IFS= read -r pj; do
  ver="$(node -p "require('./${pj}').version")"
  priv="$(node -p "String(require('./${pj}').private === true)")"
  name="$(node -p "require('./${pj}').name")"
  if [[ "$ver" != "$ROOT_VER" ]]; then
    fallo "${pj}: version ${ver} != ${ROOT_VER}"
  fi
  if [[ "$priv" == "true" ]]; then
    aviso "${name}: private=true (no se publicará en npm)"
  fi
done < <(find packages -name package.json -not -path '*/node_modules/*' | sort)

echo "[check-oss-ready] PACKAGE_VERSION en código core/teacher…"
if contiene packages/core/src/index.ts "${ROOT_VER}"; then
  ok "core menciona ${ROOT_VER}"
else
  fallo "packages/core/src/index.ts no refleja ${ROOT_VER}"
fi
if contiene packages/teacher/src/lib/branding.ts "${ROOT_VER}" \
  || contiene packages/teacher/src/lib/branding.ts "CLI_VERSION"; then
  ok "teacher branding presente"
else
  aviso "no se encontró branding de versión en teacher (revisar si se renombró)"
fi

echo "[check-oss-ready] README de producto…"
if contiene README.md "0\\.6\\.0|versión 0\\.|Teacher"; then
  ok "README identifica el producto"
else
  fallo "README no identifica el producto"
fi

echo "[check-oss-ready] scripts de política…"
if [[ -x scripts/check-undici.sh ]]; then ok "check-undici ejecutable"
else fallo "scripts/check-undici.sh no ejecutable"
fi

echo "[check-oss-ready] CI mínima…"
if [[ -f .github/workflows/ci.yml ]]; then ok "ci.yml"
else fallo "falta .github/workflows/ci.yml"
fi

if [[ "${fallos}" -gt 0 ]]; then
  echo
  echo "[check-oss-ready] ${fallos} fallo(s). No listo para publicar." >&2
  exit 1
fi

echo
echo "[check-oss-ready] OK: mínimo de producto público superado."
