#!/usr/bin/env bash
#
# install-from-github.sh — Instalador de prueba desde GitHub.
#
# Descarga o actualiza el repositorio, instala dependencias, recompila binarios
# nativos, construye los paquetes y registra teacher en Pi si el CLI `pi`
# está disponible. Si Pi no está instalado, pregunta antes de instalarlo con
# el instalador oficial de https://pi.dev.
#
# Uso rápido:
#   bash install-from-github.sh
#
# Uso desde otro ordenador, cuando el script ya esté en GitHub:
#   curl -fsSL https://raw.githubusercontent.com/686f6c61/teacher-cli/main/install-from-github.sh | bash -s -- --yes
#
# Probar una rama concreta:
#   curl -fsSL https://raw.githubusercontent.com/686f6c61/teacher-cli/main/install-from-github.sh \
#     | bash -s -- --ref nombre-de-rama

set -euo pipefail

PREFIX_OK="[OK]"
PREFIX_ERR="[!]"
PREFIX_INFO="[..]"

REPO_URL="https://github.com/686f6c61/teacher.git"
REF="main"
INSTALL_DIR="${HOME}/.local/share/teacher-cli"
TEACHER_BIN_DIR="${HOME}/.local/bin"
INSTALL_PI="1"
AUTO_YES="0"
PI_CMD=""
PI_PACKAGE_INSTALLED="0"
TEACHER_CMD=""

usage() {
  cat <<'USAGE'
Instala teacher-cli desde GitHub para pruebas en otro ordenador.

Opciones:
  --repo <url>       Repositorio Git. Defecto: https://github.com/686f6c61/teacher.git
  --ref <ref>        Rama, tag o commit. Defecto: main
  --dir <ruta>       Carpeta de instalación. Defecto: ~/.local/share/teacher-cli
  --skip-pi          No ejecutar `pi install`; solo instalar, compilar y probar el CLI.
  -y, --yes          Acepta preguntas. Si falta Pi, lo instala con https://pi.dev/install.sh.
  -h, --help         Muestra esta ayuda.

Ejemplos:
  ./install-from-github.sh --ref main
  ./install-from-github.sh --yes
  ./install-from-github.sh --ref nombre-de-rama --dir ~/teacher-cli-test
USAGE
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --repo)
      REPO_URL="${2:?Falta el valor de --repo}"
      shift 2
      ;;
    --ref)
      REF="${2:?Falta el valor de --ref}"
      shift 2
      ;;
    --dir)
      INSTALL_DIR="${2:?Falta el valor de --dir}"
      shift 2
      ;;
    --skip-pi)
      INSTALL_PI="0"
      shift
      ;;
    -y | --yes)
      AUTO_YES="1"
      shift
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      echo "${PREFIX_ERR} Opción desconocida: $1"
      usage
      exit 2
      ;;
  esac
done

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "${PREFIX_ERR} Falta el comando requerido: $1"
    exit 1
  fi
}

ask_yes_no() {
  local prompt="$1"

  if [ "${AUTO_YES}" = "1" ]; then
    return 0
  fi

  if [ ! -r /dev/tty ]; then
    return 1
  fi

  local answer
  while true; do
    printf "%s [s/N] " "${prompt}" >/dev/tty
    IFS= read -r answer </dev/tty || return 1
    case "${answer}" in
      s | S | si | Si | SI | sí | Sí | SÍ | y | Y | yes | Yes | YES)
        return 0
        ;;
      "" | n | N | no | No | NO)
        return 1
        ;;
      *)
        echo "Responde s o n." >/dev/tty
        ;;
    esac
  done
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

check_node() {
  if ! command -v node >/dev/null 2>&1; then
    load_nvm || true
  fi

  if ! command -v node >/dev/null 2>&1; then
    echo "${PREFIX_ERR} Node.js no está instalado."
    echo "    Instala Node 22.x LTS con nvm: nvm install 22 && nvm use 22"
    exit 1
  fi

  local node_ver
  node_ver="$(node --version)"
  local major
  major="$(node -p "process.versions.node.split('.')[0]")"
  if [ "${major}" -eq 22 ]; then
    echo "${PREFIX_OK} node: ${node_ver}"
    return 0
  fi

  echo "${PREFIX_INFO} teacher necesita Node.js 22.x LTS; encontrado: ${node_ver}"
  if load_nvm; then
    if nvm use 22 >/dev/null 2>&1; then
      hash -r 2>/dev/null || true
      echo "${PREFIX_OK} node: $(node --version)"
      return 0
    fi

    if ask_yes_no "¿Quieres instalar Node 22 con nvm ahora?"; then
      nvm install 22
      nvm use 22
      hash -r 2>/dev/null || true
      echo "${PREFIX_OK} node: $(node --version)"
      return 0
    fi
  fi

  echo "${PREFIX_ERR} No puedo continuar sin Node 22.x LTS."
  echo "    Ejecuta: nvm install 22 && nvm use 22"
  echo "    Después vuelve a lanzar este instalador."
  exit 1
}

ensure_pnpm() {
  if ! command -v pnpm >/dev/null 2>&1; then
    echo "${PREFIX_INFO} pnpm no está en PATH; intento activar Corepack."
    require_cmd corepack
    corepack enable
  fi
  if ! command -v pnpm >/dev/null 2>&1; then
    echo "${PREFIX_ERR} pnpm no está disponible. Ejecuta: corepack enable"
    exit 1
  fi
  echo "${PREFIX_OK} pnpm: $(pnpm --version)"
}

git_auth() {
  local token="${GITHUB_TOKEN:-${GH_TOKEN:-}}"
  if [ -n "${token}" ]; then
    GIT_CONFIG_COUNT=1 \
      GIT_CONFIG_KEY_0='http.https://github.com/.extraheader' \
      GIT_CONFIG_VALUE_0="AUTHORIZATION: bearer ${token}" \
      git "$@"
  else
    git "$@"
  fi
}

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

install_teacher_command() {
  local target="${INSTALL_DIR}/packages/teacher/dist/bin.js"
  if [ ! -f "${target}" ]; then
    echo "${PREFIX_ERR} No encuentro el binario compilado de teacher: ${target}"
    exit 1
  fi

  mkdir -p "${TEACHER_BIN_DIR}"
  chmod +x "${target}"
  ln -sfn "${target}" "${TEACHER_BIN_DIR}/teacher"
  TEACHER_CMD="${TEACHER_BIN_DIR}/teacher"
  echo "${PREFIX_OK} Comando teacher instalado: ${TEACHER_CMD}"
  ensure_dir_on_path "${TEACHER_BIN_DIR}" "teacher"

  if path_has_dir "${TEACHER_BIN_DIR}"; then
    "${TEACHER_CMD}" --version
  fi
}

ensure_pi() {
  if [ "${INSTALL_PI}" != "1" ]; then
    return 0
  fi

  if PI_CMD="$(find_pi_cmd)"; then
    echo "${PREFIX_OK} pi: ${PI_CMD}"
    ensure_dir_on_path "$(dirname "${PI_CMD}")" "Pi"
    return 0
  fi

  echo ""
  echo "${PREFIX_INFO} Pi no está instalado o no está en PATH."
  echo "    Para que la instalación quede completa, teacher necesita registrar el paquete con Pi."

  if ask_yes_no "¿Quieres instalar Pi ahora con el instalador oficial de pi.dev?"; then
    require_cmd curl
    echo "${PREFIX_INFO} Instalando Pi desde https://pi.dev/install.sh ..."
    echo "${PREFIX_INFO} Aviso: el instalador remoto se ejecuta sin verificación de integridad"
    echo "    (pi.dev no publica checksums). Se descarga primero a un fichero temporal"
    echo "    para que el script no se ejecute a medias si la conexión se corta."
    instalador_pi="$(mktemp /tmp/pi-install-XXXXXX.sh)"
    if curl -fsSL https://pi.dev/install.sh -o "${instalador_pi}"; then
      sh "${instalador_pi}"
      rm -f "${instalador_pi}"
    else
      rm -f "${instalador_pi}"
      echo "${PREFIX_ERR} No se pudo descargar el instalador de Pi."
      exit 1
    fi
    hash -r 2>/dev/null || true

    if PI_CMD="$(find_pi_cmd)"; then
      echo "${PREFIX_OK} Pi instalado: ${PI_CMD}"
      ensure_dir_on_path "$(dirname "${PI_CMD}")" "Pi"
      return 0
    fi

    echo "${PREFIX_ERR} El instalador de Pi terminó, pero no encuentro el comando pi."
    echo "    Abre una terminal nueva o añade ~/.local/bin al PATH y ejecuta:"
    echo "    pi install \"${INSTALL_DIR}/packages/teacher\""
    exit 1
  fi

  echo "${PREFIX_INFO} Instalación de Pi omitida."
  echo "    Cuando tengas Pi instalado, ejecuta:"
  echo "    pi install \"${INSTALL_DIR}/packages/teacher\""
}

echo "${PREFIX_INFO} Repositorio: ${REPO_URL}"
echo "${PREFIX_INFO} Ref:         ${REF}"
echo "${PREFIX_INFO} Destino:     ${INSTALL_DIR}"
echo ""

require_cmd git
check_node
ensure_pnpm

echo ""
if [ -d "${INSTALL_DIR}/.git" ]; then
  echo "${PREFIX_INFO} Actualizando repositorio existente..."
  git_auth -C "${INSTALL_DIR}" fetch --prune origin
elif [ -e "${INSTALL_DIR}" ]; then
  echo "${PREFIX_ERR} La ruta de instalación ya existe pero no es un repo Git: ${INSTALL_DIR}"
  echo "    Usa --dir con otra carpeta o borra/mueve esa ruta."
  exit 1
else
  echo "${PREFIX_INFO} Clonando repositorio..."
  mkdir -p "$(dirname "${INSTALL_DIR}")"
  git_auth clone "${REPO_URL}" "${INSTALL_DIR}"
fi

git_auth -C "${INSTALL_DIR}" checkout "${REF}"
# El clon de instalación es de solo consumo: se alinea SIEMPRE con el
# remoto. Un `pull --ff-only || true` silenciaba la divergencia y dejaba
# instalada una versión antigua sin avisar (detectado reinstalando sobre
# un clon viejo: reportaba v0.1.0 con main en v0.5.1).
if git -C "${INSTALL_DIR}" rev-parse --verify --quiet "origin/${REF}" >/dev/null; then
  git_auth -C "${INSTALL_DIR}" reset --hard "origin/${REF}"
fi

cd "${INSTALL_DIR}"

echo ""
echo "${PREFIX_INFO} Instalando dependencias..."
pnpm install --frozen-lockfile

echo ""
echo "${PREFIX_INFO} Recompilando dependencias nativas..."
pnpm run rebuild:native

echo ""
echo "${PREFIX_INFO} Compilando workspace..."
pnpm build

echo ""
echo "${PREFIX_INFO} Probando CLI compilado..."
node packages/teacher/dist/bin.js --version

echo ""
echo "${PREFIX_INFO} Instalando comando de terminal teacher..."
install_teacher_command

if [ "${INSTALL_PI}" = "1" ]; then
  ensure_pi
  if [ -n "${PI_CMD}" ]; then
    echo ""
    echo "${PREFIX_INFO} Registrando paquete local en Pi..."
    "${PI_CMD}" install "${INSTALL_DIR}/packages/teacher"
    PI_PACKAGE_INSTALLED="1"
    echo "${PREFIX_OK} Paquete instalado en Pi desde ${INSTALL_DIR}/packages/teacher"
  fi
fi

echo ""
echo "============================================================"
echo "${PREFIX_OK} teacher-cli queda preparado para pruebas."
echo ""
echo "Siguientes pasos:"
if [ "${PI_PACKAGE_INSTALLED}" = "1" ]; then
  echo "  1. Abre una terminal nueva o activa PATH en esta:"
  echo "       export PATH=\"${TEACHER_BIN_DIR}:\$PATH\""
  if [ -n "${PI_CMD}" ]; then
    echo "       export PATH=\"$(dirname "${PI_CMD}"):\$PATH\""
  fi
  echo "  2. Terminal normal:"
  echo "       teacher"
  echo "  3. Pi:"
  echo "       pi"
  echo "       /reload"
  echo "       /teacher"
elif [ "${INSTALL_PI}" = "1" ]; then
  echo "  1. Instala Pi y registra teacher cuando quieras usarlo dentro de Pi:"
  echo "       pi install \"${INSTALL_DIR}/packages/teacher\""
  echo "  2. Terminal normal:"
  echo "       export PATH=\"${TEACHER_BIN_DIR}:\$PATH\""
  echo "       teacher"
else
  echo "  1. Terminal normal:"
  echo "       export PATH=\"${TEACHER_BIN_DIR}:\$PATH\""
  echo "       teacher"
  echo "  2. Si después quieres usarlo en Pi:"
  echo "       pi install \"${INSTALL_DIR}/packages/teacher\""
fi
echo "============================================================"
