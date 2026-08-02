#!/usr/bin/env bash
#
# install-local.sh — Instala teacher-cli como Pi package local.
#
# Pasos:
#   1. Comprueba requisitos: pi CLI, Node 22.x LTS, pnpm.
#   2. Instala dependencias y compila el monorepo.
#   3. Registra packages/teacher en Pi con `pi install`.
#
# Uso:
#   ./install-local.sh
#
# Desinstalar:
#   ./uninstall-local.sh

set -euo pipefail

# Colores mínimos sin escapes ANSI (compatibilidad).
PREFIX_OK="[OK]"
PREFIX_ERR="[!]"
PREFIX_INFO="[..]"

ROOT="$(cd "$(dirname "$0")" && pwd)"
TEACHER_BIN_DIR="${HOME}/.local/bin"
PI_CMD=""

echo "${PREFIX_INFO} Repo:          ${ROOT}"
echo "${PREFIX_INFO} Paquete Pi:    ${ROOT}/packages/teacher"
echo ""

find_pi_cmd() {
  local detected
  detected="$(command -v pi 2>/dev/null || true)"
  if [ -n "${detected}" ] && [ -x "${detected}" ]; then
    printf '%s\n' "${detected}"
    return 0
  fi

  local candidate
  for candidate in \
    "${HOME}/.local/bin/pi" \
    "${HOME}/.npm-global/bin/pi" \
    "${HOME}/.pnpm-global/bin/pi"; do
    if [ -x "${candidate}" ]; then
      printf '%s\n' "${candidate}"
      return 0
    fi
  done

  return 1
}

path_has_dir() {
  case ":${PATH}:" in
    *":$1:"*) return 0 ;;
    *) return 1 ;;
  esac
}

shell_profile_path() {
  case "$(basename "${SHELL:-}")" in
    zsh)
      printf '%s\n' "${HOME}/.zshrc"
      ;;
    bash)
      if [ "$(uname -s 2>/dev/null || true)" = "Darwin" ]; then
        printf '%s\n' "${HOME}/.bash_profile"
      else
        printf '%s\n' "${HOME}/.bashrc"
      fi
      ;;
    *)
      return 1
      ;;
  esac
}

ensure_dir_on_path() {
  local dir="$1"
  local label="$2"

  if path_has_dir "${dir}"; then
    return 0
  fi

  local profile
  profile="$(shell_profile_path 2>/dev/null || true)"
  if [ -n "${profile}" ]; then
    mkdir -p "$(dirname "${profile}")"
    touch "${profile}"
    if ! grep -F "${dir}" "${profile}" >/dev/null 2>&1; then
      {
        echo ""
        echo "# teacher-cli: ${label}"
        echo "export PATH=\"${dir}:\$PATH\""
      } >>"${profile}"
      echo "${PREFIX_INFO} He añadido ${dir} al PATH en ${profile}."
    fi
  fi

  echo "${PREFIX_INFO} ${dir} no está activo en esta terminal todavía."
  echo "    Para usar ${label} ahora mismo, ejecuta:"
  echo "    export PATH=\"${dir}:\$PATH\""
}

load_nvm() {
  local nvm_dir="${NVM_DIR:-${HOME}/.nvm}"
  if [ -s "${nvm_dir}/nvm.sh" ]; then
    # shellcheck disable=SC1090
    . "${nvm_dir}/nvm.sh"
    return 0
  fi
  return 1
}

ensure_node22() {
  if ! command -v node >/dev/null 2>&1; then
    load_nvm || true
  fi

  if command -v node >/dev/null 2>&1; then
    local node_ver
    local node_major
    node_ver="$(node --version)"
    node_major="$(node -p "process.versions.node.split('.')[0]")"
    if [ "${node_major}" -eq 22 ]; then
      echo "${PREFIX_OK} node:           ${node_ver}"
      return 0
    fi
    echo "${PREFIX_INFO} Se requiere Node 22.x LTS; encontrado: ${node_ver}"
  else
    echo "${PREFIX_INFO} Node.js no está instalado o no está en PATH."
  fi

  if load_nvm; then
    if ! nvm use 22 >/dev/null 2>&1; then
      echo "${PREFIX_INFO} Instalando Node 22 con nvm..."
      nvm install 22
      nvm use 22
    fi
    hash -r 2>/dev/null || true
    echo "${PREFIX_OK} node:           $(node --version)"
    return 0
  fi

  echo "${PREFIX_ERR} No puedo continuar sin Node 22.x LTS."
  echo "    Instala nvm y ejecuta: nvm install 22 && nvm use 22"
  exit 1
}

install_teacher_command() {
  local target="${ROOT}/packages/teacher/dist/bin.js"
  if [ ! -f "${target}" ]; then
    echo "${PREFIX_ERR} No encuentro el binario compilado de teacher: ${target}"
    exit 1
  fi

  mkdir -p "${TEACHER_BIN_DIR}"
  chmod +x "${target}"
  ln -sfn "${target}" "${TEACHER_BIN_DIR}/teacher"
  echo "${PREFIX_OK} Comando teacher instalado: ${TEACHER_BIN_DIR}/teacher"
  ensure_dir_on_path "${TEACHER_BIN_DIR}" "teacher"

  if path_has_dir "${TEACHER_BIN_DIR}"; then
    "${TEACHER_BIN_DIR}/teacher" --version
  fi
}

# ---------------------------------------------------------------------------
# 1. Comprobaciones previas
# ---------------------------------------------------------------------------

echo "${PREFIX_INFO} Comprobando requisitos..."

if ! PI_CMD="$(find_pi_cmd)"; then
  echo "${PREFIX_ERR} pi CLI no está instalado."
  echo "    Instálalo desde https://pi.dev antes de continuar."
  exit 1
fi
echo "${PREFIX_OK} pi CLI:         $("${PI_CMD}" --version 2>&1 | head -1)"
ensure_dir_on_path "$(dirname "${PI_CMD}")" "Pi"

ensure_node22

if ! command -v pnpm >/dev/null 2>&1; then
  echo "${PREFIX_ERR} pnpm no está instalado."
  echo "    Ejecuta: corepack enable"
  exit 1
fi
echo "${PREFIX_OK} pnpm:           $(pnpm --version)"

echo ""

# ---------------------------------------------------------------------------
# 2. Instalación y compilación
# ---------------------------------------------------------------------------

echo "${PREFIX_INFO} Instalando dependencias (pnpm install --frozen-lockfile)..."
cd "${ROOT}"
pnpm install --frozen-lockfile

echo ""
echo "${PREFIX_INFO} Recompilando binarios nativos (better-sqlite3, sqlite-vec, sharp, tree-sitter)..."
pnpm run rebuild:native

echo ""
echo "${PREFIX_INFO} Compilando paquetes del workspace (pnpm -r build)..."
pnpm -r --filter "./packages/**" --workspace-concurrency=1 run build

echo ""

# ---------------------------------------------------------------------------
# 3. Comando de terminal
# ---------------------------------------------------------------------------

echo "${PREFIX_INFO} Instalando comando teacher para terminal..."
install_teacher_command

echo ""

# ---------------------------------------------------------------------------
# 4. Instalación del Pi package local
# ---------------------------------------------------------------------------

echo "${PREFIX_INFO} Registrando paquete local en Pi..."
"${PI_CMD}" install "${ROOT}/packages/teacher"
echo "${PREFIX_OK} Pi package registrado desde ${ROOT}/packages/teacher"

echo ""
echo "============================================================"
echo "${PREFIX_OK} Instalación completada."
echo ""
echo "Próximos pasos:"
echo "  1. Abre una terminal nueva o activa PATH en esta:"
echo "       export PATH=\"${TEACHER_BIN_DIR}:\$PATH\""
echo "       export PATH=\"$(dirname "${PI_CMD}"):\$PATH\""
echo "  2. Terminal normal:"
echo "       teacher"
echo "  3. Pi:"
echo "       pi"
echo "       /reload"
echo "       /teacher"
echo "  4. Configura proveedor y modelo:"
echo "       /teacher:setup"
echo "     o en terminal:"
echo "       teacher setup"
echo "  5. Consulta docs/guides/pi-dev.md para el flujo completo."
echo ""
echo "Para desinstalar: ./uninstall-local.sh"
echo "============================================================"
