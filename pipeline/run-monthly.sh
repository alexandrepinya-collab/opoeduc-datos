#!/usr/bin/env bash
# Genera (o actualiza) el pack del mes de las comunidades indicadas. NO está programado: lo lanzas tú o un cron/launchd.
#
#   pipeline/run-monthly.sh illes-balears            # una comunidad
#   pipeline/run-monthly.sh illes-balears madrid     # varias (una tras otra)
#   MAX_LLM_CALLS=1000 MAX_PREGUNTAS=150 pipeline/run-monthly.sh illes-balears
#
# Variables opcionales: MAX_LLM_CALLS (800) · MAX_PREGUNTAS (150) · DESDE (1 de enero del año en curso) · HASTA (hoy)
# Requisitos: Node ≥ 20 y un `.env` en la raíz de OpoEduc con GROQ_API_KEY (y, opcional, OPENROUTER_API_KEY). Sin claves el pack
# se genera igual pero SIN preguntas (las convocatorias, temarios y leyes no necesitan IA).
# Es repetible y reanudable: todo lo descargado y todo lo preguntado a la IA está en pipeline/cache (si se corta, relanza el mismo comando).
set -uo pipefail
cd "$(dirname "$0")/.."
[ "$#" -ge 1 ] || { echo "uso: pipeline/run-monthly.sh <ccaa> [<ccaa> …]   (ids en docs/packs-contrato.md §2)" >&2; exit 2; }
command -v node >/dev/null || { echo "falta node (>= 20)" >&2; exit 2; }
[ -f .env ] || echo "AVISO: no hay .env → sin claves de IA: el pack saldrá sin preguntas nuevas (las ya cacheadas sí se reutilizan)." >&2

LOCK="pipeline/work/.lock"
mkdir -p pipeline/work pipeline/logs
if ! mkdir "$LOCK" 2>/dev/null; then echo "Ya hay una ejecución en marcha ($LOCK). Si es un resto de un corte, bórralo: rmdir $LOCK" >&2; exit 3; fi
trap 'rmdir "$LOCK" 2>/dev/null' EXIT

HASTA="${HASTA:-$(date +%Y-%m-%d)}"
DESDE="${DESDE:-${HASTA%%-*}-01-01}"
fallos=0
for ccaa in "$@"; do
  log="pipeline/logs/$(date +%Y%m%d-%H%M)-$ccaa.log"
  echo "== $ccaa ($DESDE → $HASTA) · log: $log"
  if [ -f .env ]; then ENVARG=(--env-file=.env); else ENVARG=(); fi
  if ! node "${ENVARG[@]}" pipeline/build.mjs --ccaa "$ccaa" --desde "$DESDE" --hasta "$HASTA" \
        --max-llm-calls "${MAX_LLM_CALLS:-800}" --max-preguntas "${MAX_PREGUNTAS:-150}" 2>&1 | tee "$log"; then
    echo "!! $ccaa falló (ver $log)" >&2; fallos=$((fallos+1))
  fi
done
echo "== validando packs/manifest.json y los packs que referencia"
node pipeline/validate.mjs packs/manifest.json || fallos=$((fallos+1))
exit $((fallos>0))
