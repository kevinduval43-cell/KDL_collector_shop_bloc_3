#!/usr/bin/env bash
# Expérimentation A : supprime le pod RabbitMQ en plein flux et compte les messages.
# Usage : scripts/experimentations/rabbitmq.sh   (contexte kubectl : KCTX, défaut "collector")
set -euo pipefail
cd "$(dirname "$0")/../.."
K="kubectl --context ${KCTX:-collector} -n exp-rabbit"
OUT=docs/experimentations/a-rabbitmq.txt
export MSYS_NO_PATHCONV=1
kubectl --context "${KCTX:-collector}" create namespace exp-rabbit
trap 'kubectl --context "${KCTX:-collector}" delete namespace exp-rabbit --wait=false' EXIT
$K create secret generic exp-rabbitmq --from-literal=password="$(openssl rand -hex 16)"
$K create configmap client --from-file=scripts/experimentations/rabbit-client.js
: > "$OUT"

run() { # nom volume persistent confirm
  local name=$1 volume=$2 persistent=$3 confirm=$4
  $K delete statefulset rabbitmq --ignore-not-found --wait=true >/dev/null
  $K delete pod -l app=rabbitmq --ignore-not-found --wait=true >/dev/null
  $K delete pvc rabbitmq-data --ignore-not-found --wait=true >/dev/null
  sed "s|DATA_VOLUME|$volume|" deploy/experimentations/rabbitmq.yaml | $K apply -f - >/dev/null
  $K rollout status statefulset/rabbitmq --timeout=180s >/dev/null
  $K delete pod client --ignore-not-found >/dev/null
  $K apply -f - >/dev/null <<YAML
apiVersion: v1
kind: Pod
metadata: { name: client }
spec:
  restartPolicy: Never
  containers:
    - name: client
      image: node:22-alpine
      command: [sh, -c, "cd /tmp && npm install --silent --no-audit --no-fund amqplib@0.10.9 && NODE_PATH=/tmp/node_modules node /app/rabbit-client.js"]
      env:
        - { name: PERSISTENT, value: "$persistent" }
        - { name: CONFIRM, value: "$confirm" }
        - { name: CONSUME_MS, value: "100" }
        - name: PASS
          valueFrom: { secretKeyRef: { name: exp-rabbitmq, key: password } }
      volumeMounts: [{ name: app, mountPath: /app }]
  volumes: [{ name: app, configMap: { name: client } }]
YAML
  until $K logs client 2>/dev/null | grep -q PUBLISH_START; do sleep 1; done
  sleep 10 # en plein flux : environ 2000 messages publiés
  local t0=$(date +%s)
  $K delete pod rabbitmq-0 --grace-period=0 --force >/dev/null 2>&1
  $K rollout status statefulset/rabbitmq --timeout=180s >/dev/null
  local t1=$(date +%s)
  $K wait --for=jsonpath='{.status.phase}'=Succeeded pod/client --timeout=300s >/dev/null
  echo "$name brokerReadyAgainS=$((t1 - t0)) $($K logs client | grep RESULT)" | tee -a "$OUT"
}

PVC='persistentVolumeClaim: { claimName: rabbitmq-data }'
run "V1-pvc-transient-sans-confirm   " "$PVC" false false
run "V2-pvc-persistant-sans-confirm  " "$PVC" true false
run "V3-pvc-persistant-avec-confirm  " "$PVC" true true
run "V4-emptydir-persistant-confirm  " "emptyDir: {}" true true
