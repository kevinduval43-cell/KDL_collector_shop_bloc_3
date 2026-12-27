#!/usr/bin/env bash
# Expérimentation C : temps de montée en charge du HPA. Prérequis : scripts/install-infra.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
export MSYS_NO_PATHCONV=1
CTX=${KCTX:-collector}
K="kubectl --context $CTX -n exp-hpa"
OUT=docs/experimentations/c-hpa.txt
kubectl --context "$CTX" create namespace exp-hpa
trap 'kubectl --context "$CTX" delete namespace exp-hpa --wait=false' EXIT
$K apply -f deploy/experimentations/hpa.yaml >/dev/null
$K rollout status deployment/burn --timeout=180s >/dev/null
# Attendre que les premières métriques soient disponibles avant de charger.
until $K get hpa burn -o jsonpath='{.status.currentMetrics[0].resource.current.averageUtilization}' | grep -q '[0-9]'; do sleep 3; done
# 60 requêtes simultanées en boucle pendant LOAD_S secondes.
LOAD_S=${LOAD_S:-120}
$K run load --image=node:22-alpine --restart=Never --env=LOAD_S="$LOAD_S" --command -- node -e \
  "const end=Date.now()+process.env.LOAD_S*1000;let n=0,e=0;const w=async()=>{while(Date.now()<end){try{await (await fetch('http://burn:8080/')).text();n++}catch{e++}}};Promise.all(Array.from({length:60},w)).then(()=>console.log('requetes='+n+' erreurs='+e))" >/dev/null
$K wait --for=condition=Ready pod/load --timeout=120s >/dev/null
: > "$OUT"
start=$(date +%s)
echo "t_s cpu_pct_de_la_demande replicas_voulus replicas_prets" | tee -a "$OUT"
while :; do
  t=$(($(date +%s) - start))
  cpu=$($K get hpa burn -o jsonpath='{.status.currentMetrics[0].resource.current.averageUtilization}')
  want=$($K get deployment burn -o jsonpath='{.spec.replicas}')
  ready=$($K get deployment burn -o jsonpath='{.status.readyReplicas}')
  echo "$t $cpu $want ${ready:-0}" | tee -a "$OUT"
  # Fin : charge terminée et retour au minimum, ou délai maximal atteint.
  { [ "$t" -gt $((LOAD_S + 30)) ] && [ "$want" = 2 ]; } && break
  [ "$t" -gt $((LOAD_S + 240)) ] && break
  sleep 10
done
$K logs load | tee -a "$OUT"
$K get events --field-selector involvedObject.name=burn --no-headers | grep -i rescale | sed 's/^/evenement: /' >> "$OUT" || true
