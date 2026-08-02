#!/usr/bin/env bash
# setup-github-labels.sh
#
# Crea el conjunto canónico de labels del repositorio uni-686f6c61/teacher.
# Elimina primero los labels por defecto de GitHub y luego crea los propios.
#
# Requisitos:
#   - gh instalado y autenticado (gh auth status)
#   - El repositorio ya debe existir en GitHub
#
# Uso:
#   bash scripts/setup-github-labels.sh
#   # O con un repo distinto:
#   REPO=otro-owner/otro-repo bash scripts/setup-github-labels.sh

set -euo pipefail

REPO="${REPO:-uni-686f6c61/teacher}"

echo "[*] Configurando labels para el repositorio: ${REPO}"
echo ""

# ---------------------------------------------------------------------------
# 1. Eliminar labels por defecto de GitHub
# ---------------------------------------------------------------------------
echo "[*] Eliminando labels por defecto de GitHub..."

DEFAULT_LABELS=(
  "bug"
  "documentation"
  "duplicate"
  "enhancement"
  "good first issue"
  "help wanted"
  "invalid"
  "question"
  "wontfix"
)

for label in "${DEFAULT_LABELS[@]}"; do
  if gh label delete "${label}" --repo "${REPO}" --yes 2>/dev/null; then
    echo "    [-] Eliminado: ${label}"
  else
    echo "    [!] No existia o ya eliminado: ${label}"
  fi
done

echo ""

# ---------------------------------------------------------------------------
# 2. Funcion auxiliar para crear labels
# ---------------------------------------------------------------------------
create_label() {
  local name="$1"
  local color="$2"
  local description="$3"

  if gh label create "${name}" \
    --color "${color}" \
    --description "${description}" \
    --repo "${REPO}" \
    --force 2>/dev/null; then
    echo "    [+] ${name}"
  else
    echo "    [!] Error al crear: ${name}"
  fi
}

# ---------------------------------------------------------------------------
# 3. Categoria: tipo de cambio (type:*)
# ---------------------------------------------------------------------------
echo "[*] Creando labels de tipo..."

create_label "type:bug"      "d73a4a" "Comportamiento incorrecto o regresion."
create_label "type:feature"  "0075ca" "Funcionalidad nueva o mejora significativa."
create_label "type:docs"     "0052cc" "Solo documentacion: README, guias, comentarios."
create_label "type:refactor" "e4e669" "Cambio interno sin alteracion del comportamiento observable."
create_label "type:security" "b60205" "Cambio motivado por una consideracion de seguridad o CVE."
create_label "type:question" "d876e3" "Pregunta o solicitud de aclaracion; no implica cambio de codigo."

echo ""

# ---------------------------------------------------------------------------
# 4. Categoria: prioridad (prio:*)
# ---------------------------------------------------------------------------
echo "[*] Creando labels de prioridad..."

create_label "prio:critical" "b60205" "Bloquea una funcionalidad central o introduce regresion en produccion."
create_label "prio:high"     "e11d48" "Debe resolverse en el sprint o ciclo actual."
create_label "prio:medium"   "f97316" "Importante pero no urgente; puede esperar al siguiente ciclo."
create_label "prio:low"      "fbbf24" "Mejora menor; se atiende si hay capacidad."

echo ""

# ---------------------------------------------------------------------------
# 5. Categoria: estado (status:*)
# ---------------------------------------------------------------------------
echo "[*] Creando labels de estado..."

create_label "status:triage"        "ededed" "Recibido y pendiente de clasificacion."
create_label "status:in-progress"   "0075ca" "Trabajo activo en curso."
create_label "status:blocked"       "d73a4a" "Bloqueado por una dependencia externa o decision pendiente."
create_label "status:needs-review"  "a2eeef" "Listo para revision; a la espera de feedback."
create_label "status:ready"         "0e8a16" "Clasificado y priorizado; listo para ser tomado."

echo ""

# ---------------------------------------------------------------------------
# 6. Categoria: paquete (pkg:*)
# ---------------------------------------------------------------------------
echo "[*] Creando labels de paquete..."

PKG_COLOR="5c6bc0"

create_label "pkg:core"                       "${PKG_COLOR}" "Paquete @uni-686f6c61/core — utilidades compartidas."
create_label "pkg:teacher-llm-router"         "${PKG_COLOR}" "Paquete @uni-686f6c61/teacher-llm-router."
create_label "pkg:teacher-embeddings-router"  "${PKG_COLOR}" "Paquete @uni-686f6c61/teacher-embeddings-router."
create_label "pkg:teacher-kb"                 "${PKG_COLOR}" "Paquete @uni-686f6c61/teacher-kb — base de conocimiento."
create_label "pkg:teacher-bibliography"       "${PKG_COLOR}" "Paquete @uni-686f6c61/teacher-bibliography."
create_label "pkg:teacher-calendar"           "${PKG_COLOR}" "Paquete @uni-686f6c61/teacher-calendar."
create_label "pkg:teacher-graph"              "${PKG_COLOR}" "Paquete @uni-686f6c61/teacher-graph."
create_label "pkg:teacher-skins"              "${PKG_COLOR}" "Paquete @uni-686f6c61/teacher-skins — formatos de salida."
create_label "pkg:teacher-generation"         "${PKG_COLOR}" "Paquete @uni-686f6c61/teacher-generation."
create_label "pkg:teacher-rubrics"            "${PKG_COLOR}" "Paquete @uni-686f6c61/teacher-rubrics."
create_label "pkg:teacher-correction"         "${PKG_COLOR}" "Paquete @uni-686f6c61/teacher-correction."
create_label "pkg:teacher-forum"              "${PKG_COLOR}" "Paquete @uni-686f6c61/teacher-forum."
create_label "pkg:teacher-lab"                "${PKG_COLOR}" "Paquete @uni-686f6c61/teacher-lab."
create_label "pkg:teacher-export"             "${PKG_COLOR}" "Paquete @uni-686f6c61/teacher-export."
create_label "pkg:teacher"                    "${PKG_COLOR}" "Paquete @uni-686f6c61/teacher — CLI raiz del producto."

echo ""

# ---------------------------------------------------------------------------
# 7. Categoria: fase del roadmap (phase:*)
# ---------------------------------------------------------------------------
echo "[*] Creando labels de fase..."

PHASE_COLOR="c5def5"

create_label "phase:0" "${PHASE_COLOR}" "Fase 0 — scaffold y configuracion inicial."
create_label "phase:1" "${PHASE_COLOR}" "Fase 1 — ingesta de temario (PDF/DOCX)."
create_label "phase:2" "${PHASE_COLOR}" "Fase 2 — generacion de materiales docentes."
create_label "phase:3" "${PHASE_COLOR}" "Fase 3 — rubricas y correccion automatizada."
create_label "phase:4" "${PHASE_COLOR}" "Fase 4 — exportacion multi-formato."
create_label "phase:5" "${PHASE_COLOR}" "Fase 5 — calendario y planificacion docente."
create_label "phase:6" "${PHASE_COLOR}" "Fase 6 — entrega y publicacion."
create_label "phase:7" "${PHASE_COLOR}" "Fase 7 — onboarding y cumplimiento."
create_label "phase:8" "${PHASE_COLOR}" "Fase 8 — forum y comunidad."
create_label "phase:9" "${PHASE_COLOR}" "Fase 9 — laboratorio experimental."

echo ""
echo "[OK] Labels configurados correctamente en ${REPO}."
echo "     Verifica en: https://github.com/${REPO}/labels"
