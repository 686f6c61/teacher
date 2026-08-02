#!/usr/bin/env bash
#
# uninstall-local.sh — Quita el Pi package local de teacher-cli.
#
# Hace:
#   1. `pi remove <repo>/packages/teacher` si el CLI de Pi está disponible.
#   2. Limpia adaptadores legacy copiados en ~/.pi/agent/extensions/.
#
# NO toca el repo local. Para limpiar también el repo, borra el directorio
# manualmente.

set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
PI_EXT_DIR="${HOME}/.pi/agent/extensions"
TEACHER_BIN="${HOME}/.local/bin/teacher"

if command -v pi >/dev/null 2>&1; then
  echo "[..] Quitando Pi package local: ${ROOT}/packages/teacher"
  if pi remove "${ROOT}/packages/teacher"; then
    echo "[OK] Pi package eliminado de la configuración de Pi."
  else
    echo "[..] Pi no tenía registrado ese paquete local o no pudo quitarlo automáticamente."
  fi
else
  echo "[..] pi CLI no está disponible; solo limpiaré adaptadores legacy si existen."
fi

removidos=0
if [ -d "${PI_EXT_DIR}" ]; then
  for fichero in teacher.ts teacher-parse-args.ts teacher-deps.ts; do
    ruta="${PI_EXT_DIR}/${fichero}"
    if [ -f "${ruta}" ]; then
      rm "${ruta}"
      echo "[OK] Borrado adaptador legacy: ${ruta}"
      removidos=$((removidos + 1))
    fi
  done
fi

if [ "${removidos}" -eq 0 ]; then
  echo "[..] No había adaptadores legacy instalados."
else
  echo ""
  echo "============================================================"
  echo "[OK] Limpieza legacy completada (${removidos} fichero(s))."
  echo "============================================================"
fi

if [ -L "${TEACHER_BIN}" ]; then
  destino="$(readlink "${TEACHER_BIN}")"
  case "${destino}" in
    "${ROOT}/packages/teacher/dist/bin.js")
      rm "${TEACHER_BIN}"
      echo "[OK] Comando teacher eliminado: ${TEACHER_BIN}"
      ;;
    *)
      echo "[..] No borro ${TEACHER_BIN}: apunta a otra instalación (${destino})."
      ;;
  esac
fi

echo "Ejecuta /reload o reinicia Pi para actualizar los comandos visibles."

# Reversión de las líneas de PATH que install-from-github.sh añadió al
# perfil del shell (marcadas con "# teacher-cli:"). Se elimina el bloque
# marcador + export de forma conservadora y con copia de seguridad.
revertir_path_perfil() {
  local perfil="$1"
  [ -f "${perfil}" ] || return 0
  if grep -q '^# teacher-cli:' "${perfil}"; then
    cp "${perfil}" "${perfil}.teacher-cli.bak"
    # Borra cada línea marcador y la línea export inmediatamente posterior.
    sed -i.tmp '/^# teacher-cli:/{N;d;}' "${perfil}" && rm -f "${perfil}.tmp"
    echo "[OK] Líneas de PATH de teacher-cli eliminadas de ${perfil} (copia en ${perfil}.teacher-cli.bak)."
  fi
}

revertir_path_perfil "${HOME}/.bashrc"
revertir_path_perfil "${HOME}/.bash_profile"
revertir_path_perfil "${HOME}/.zshrc"
