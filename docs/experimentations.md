# Expérimentations en bac à sable

Quatre expérimentations ont précédé la construction de la plateforme ; des vérifications
sur la plateforme assemblée les complètent. Les sorties brutes sont dans
[`experimentations/`](experimentations/). Toutes les valeurs ont été mesurées le 27/12/2026
sur un seul poste : ce sont des ordres de grandeur, pas des performances de production.

## Environnement et protocole commun

| Élément | Version ou valeur |
|---|---|
| Poste | Windows 11 Famille, Intel Core i5-12450HX, 15,7 Gio de RAM |
| Docker Desktop | 28.4.0 (moteur du nœud Minikube : 29.2.0) |
| Minikube | 1.38.0, profil dédié `collector`, 6 CPU, 5 Gio |
| Kubernetes | 1.35.0 |
| CNI | Calico 3.31.3 |
| Helm | 4.1.1 |
| Traefik / cert-manager / metrics-server | 3.8.3 (chart 43.4.0) / 1.22.0 / 0.9.0 (chart 3.14.0) |
| RabbitMQ / Node.js / k6 | 4.3.9 / 22 / 2.4.0 |

Préparation commune :

```bash
minikube start -p collector --driver=docker --cpus=6 --memory=5g --cni=calico --keep-context
KCTX=collector scripts/install-infra.sh
```

Chaque script crée son namespace, mesure, écrit sa sortie puis supprime ce qu'il a créé.

## A. RabbitMQ : suppression brutale du broker en plein flux

**Question.** Que faut-il pour ne perdre aucun message si le pod du broker disparaît ?

**Montage.** Un StatefulSet RabbitMQ à un réplica, un pod client Node.js (amqplib 0.10.9)
qui publie 6 000 messages à 200 par seconde et les consomme à environ 100 par seconde, pour
qu'une file d'attente existe. Après 10 secondes : `kubectl delete pod rabbitmq-0
--grace-period=0 --force`. Perdu = envoyé mais jamais reçu ; doublon = livraison en trop.

**Reproduire.** `scripts/experimentations/rabbitmq.sh` (environ 6 minutes).

| Variante | Stockage | Message persistant | Confirmation | Envoyés | Reçus | Perdus | Doublons | Broker prêt (s) |
|---|---|---|---|---|---|---|---|---|
| V1 | PVC | non | non | 6000 | 3071 | **2929** | 0 | 6 |
| V2 | PVC | oui | non | 6000 | 4210 | **1790** | 10 | 9 |
| V3 | PVC | oui | oui | 6000 | 6000 | **0** | 19 | 7 |
| V4 | emptyDir | oui | oui | 6000 | 4840 | **1160** | 0 | 6 |

**Interprétation.** La persistance seule ne suffit pas (V2) : le producteur continue
d'écrire dans une connexion morte sans le savoir. Les confirmations seules ne suffisent pas
non plus (V4) : un message confirmé disparaît avec un volume éphémère. Il faut les trois
(PVC, message persistant, confirmation avec republication), et accepter des doublons.

**Décision : adopté.** RabbitMQ sur StatefulSet avec PVC, messages persistants, relais
`outbox` qui attend la confirmation, et consommateurs qui ignorent un `eventId` déjà traité.

**Difficulté rencontrée.** La première exécution est restée bloquée plus de 3 minutes :
aucun consommateur ne revenait après la suppression. L'option `heartbeat` était passée au
mauvais paramètre d'`amqp.connect` (options de socket au lieu de l'URL), donc ignorée, et
sans délai de connexion. Corrigé avec `?heartbeat=5` et `timeout: 3000`.

**Limites.** Un seul nœud broker (pas de files quorum), une seule exécution par variante ;
le nombre exact de pertes dépend du moment de la suppression.

## B. TLS avec cert-manager et une autorité interne

**Question.** Peut-on émettre, vérifier et renouveler un certificat sans intervention ?

**Montage.** Autorité auto-signée, certificat de serveur, IngressRoute Traefik. Durée de 1 h
avec `renewBefore: 58m` pour observer un renouvellement au bout de 2 minutes.

**Reproduire.** `scripts/experimentations/tls.sh` (environ 3 minutes).

| Mesure | Résultat |
|---|---|
| Émission initiale (autorité comprise) | 1 060 ms |
| Vérification OpenSSL avec la CA | code 0 (ok), TLS 1.3 |
| Sans la CA | code 21, chaîne non vérifiable (attendu) |
| `curl --cacert` | HTTP 200 |
| HTTP vers HTTPS | 301 |
| Ré-émission après suppression du Secret | 698 ms, nouveau numéro de série |
| Renouvellement automatique | observé après 123 s, HTTPS toujours vérifié |

Sur la plateforme assemblée, TLS 1.1 est refusé (`alert protocol version`) et TLS 1.2
accepté. La ligne `openssl_tls1.1` du fichier brut montre seulement qu'aucune suite n'a été
négociée (`Cipher is (NONE)`), sa mention « ok » étant trompeuse.

**Décision : adopté.** **Difficulté :** sous Git Bash, OpenSSL ne trouvait pas le fichier de
CA (`/tmp/...`) quand la conversion de chemins était désactivée ; corrigé avec `cygpath`.
**Limites :** l'autorité interne n'est pas reconnue par les navigateurs ; en production on
utiliserait un émetteur ACME.

## C. Montée en charge automatique (HPA)

**Question.** En combien de temps le service passe-t-il de 2 à 6 réplicas ?

**Montage.** Serveur Node.js consommant 5 ms de CPU par requête, demande de 100m, cible
70 %, 60 requêtes simultanées pendant 120 s. Relevé toutes les 10 s.

**Reproduire.** `scripts/experimentations/hpa.sh` (environ 4 minutes).

| Instant (s) | CPU / demande | Réplicas prêts |
|---|---|---|
| 0 | 4 % | 2 |
| 22 | 208 % | 6 |
| 33 | 500 % (plafond : limite de 500m) | 6 |
| 56 à 122 | 168 à 170 % | 6 |
| 198 | 2 % | 2 |

25 914 requêtes, 0 erreur. Retour à 2 réplicas avec une fenêtre de stabilisation de 60 s.

**Décision : adopté** pour le catalogue (2 à 6). **Limites :** charge CPU artificielle, nœud
unique ; au-delà de la capacité du nœud, des réplicas supplémentaires n'apportent rien.

## D. ingress-nginx comparé à Traefik, puis écarté

**Question.** Quel contrôleur d'entrée retenir ?

**Fait déterminant.** Le 11 novembre 2025, Kubernetes SIG Network et le Security Response
Committee ont annoncé le
[retrait d'Ingress NGINX](https://kubernetes.io/blog/2025/11/11/ingress-nginx-retirement/) :
maintenance au mieux jusqu'en mars 2026, puis plus aucune version ni correctif de sécurité.
Vérifié par l'API GitHub le 27/12/2026 : dépôt archivé, dernière version
`controller-v1.15.1` du 19/03/2026. Voir aussi le
[communiqué du 29 janvier 2026](https://www.kubernetes.io/blog/2026/01/29/ingress-nginx-statement/).

**Montage.** Même service `whoami` (2 réplicas), même charge k6 en HTTPS (500 requêtes par
seconde pendant 40 s), deux passages par contrôleur.

**Reproduire.** `scripts/experimentations/ingress.sh` (environ 4 minutes).

| Mesure | Traefik 3.8.3 | ingress-nginx 1.15.1 |
|---|---|---|
| Latence p95 (ms), passages 1 et 2 | 2,03 / 2,21 | 1,47 / 1,88 |
| Latence p99 (ms) | 15,89 / 6,15 | 1,79 / 4,25 |
| Erreurs | 0 % | 0 % |
| CPU observé en charge | 490m / 594m | 223m / 285m |
| Mémoire | 55 à 57 Mio | 147 à 154 Mio |
| Taille de l'image | 227 Mo | 327 Mo |

**Interprétation.** Les mesures ne condamnent pas ingress-nginx : il est légèrement plus
rapide et consomme moins de CPU ; Traefik utilise environ trois fois moins de mémoire. Les
deux tiennent largement le besoin (p95 visé : 500 ms).

**Décision : ingress-nginx rejeté**, parce qu'un composant exposé à Internet et sans
correctif de sécurité est inacceptable. Traefik est retenu.

**Limites.** Deux passages courts, réglages par défaut, relevé CPU instantané unique.
La Gateway API, recommandée par Kubernetes, n'a pas été essayée.

## Vérifications sur la plateforme assemblée

### E. NetworkPolicies réellement appliquées

Le CNI par défaut de Minikube n'applique pas les politiques : le profil utilise Calico.
Depuis le pod `web`, PostgreSQL, RabbitMQ et le catalogue sont bloqués ; politiques
supprimées, les trois s'ouvrent ; réappliquées, ils sont de nouveau bloqués. Depuis
`catalog`, seuls PostgreSQL, RabbitMQ et Keycloak répondent.

### F. Test de charge du catalogue

k6 en Job dans le cluster (`scripts/demo.sh charge`), 2 min 20 : montée à 300 requêtes par
seconde vers `catalog`, plus 10 par seconde à travers Traefik en HTTPS vérifié.

| Mesure | Résultat | Seuil |
|---|---|---|
| Requêtes | 30 200, soit 216 par seconde en moyenne | |
| p95 direct / à travers Traefik | 6,8 ms / 10,2 ms | < 500 ms |
| Erreurs | 0 % | < 1 % |
| Itérations abandonnées | 0 | < 100 |
| Réplicas | 2 puis 6, environ 1 minute après le début de la montée | |

**Difficulté rencontrée.** Le premier passage a échoué avec 91,94 % d'erreurs : le service a
sa propre limite de débit (300 requêtes par minute et par adresse) et tout k6 partage une
adresse. La limite reste active ; chaque requête directe annonce désormais un visiteur parmi
5 000 (`X-Forwarded-For`), ce qui n'est accepté que d'un voisin du réseau privé, et seuls
Traefik, Prometheus et k6 peuvent joindre le catalogue. La limite de Traefik (50 par seconde,
rafale de 100) a été vérifiée séparément : 400 requêtes simultanées donnent 112 réponses 200
et 288 réponses 429.

### G. Perte d'un pod

`scripts/demo.sh panne` : suppression d'un pod du catalogue pendant 100 requêtes HTTPS
successives.

Les premiers passages (100 réussites sur 100) ont eu lieu juste après le test de charge, donc
avec **6 réplicas** du catalogue : ils prouvaient peu. Un passage sur un déploiement à froid a
donné **1 échec** : le processus s'arrêtait dès le signal alors que Traefik pouvait encore lui
adresser une requête. Après ajout d'un délai `preStop` de 5 secondes : 300 requêtes sur 300 en
trois passages (encore à 6 réplicas), puis, cas significatif avec **2 réplicas**, 100 sur 100
([sortie](experimentations/g-panne-pod.txt)).

### H. Démarrage à froid et recette

Profil `collector` détruit puis `scripts/up.sh`. Un premier essai a échoué : la résolution
DNS de Docker Desktop (`lookup registry-1.docker.io ... no such host`) a fait échouer les
téléchargements d'images et expirer Helm. Au démarrage à froid final, `up.sh` a abouti du
premier coup en 470 s, création du cluster et téléchargements compris. La recette Playwright
a réussi (15 tests sur 15), comme le scan Trivy des trois images (aucune vulnérabilité haute
ou critique corrigeable).

### I. Arrêt du broker

RabbitMQ réduit à zéro réplica : l'alerte `BrokerDeconnecte` passe à l'état `firing` pour les
deux services après 93 s (seuil : 1 minute), qui restent prêts (2/2) ; elle disparaît 31 s
après le retour du broker.

### J. Figeage du nœud après un test de charge

**Constat.** À 16:15 UTC, peu après une charge k6 : API Kubernetes en erreur 500, PostgreSQL
et RabbitMQ redémarrés.

**Analyse.** Le journal noyau du nœud ([extrait](experimentations/j-oom-rabbitmq.txt)) montre
que le conteneur RabbitMQ a atteint sa propre limite de 600 Mio (`CONSTRAINT_MEMCG`), avec 11
processus `rabbitmq-diagnostics` en cours : chaque sonde `exec` démarre une machine Erlang,
et processeur saturé (scans Trivy lancés dans le nœud en plus de la charge) elles
s'accumulaient. PostgreSQL a été redémarré par sa sonde de vie, limitée à 1 s par défaut.

**Corrections.** Sondes TCP pour RabbitMQ, délais de sonde portés à 5 s, limites mémoire
réduites pour que leur somme reste compatible avec un nœud de 5 Gio à 6 réplicas du catalogue.

**Limite.** Le kubelet du pilote Docker voit la mémoire de toute la machine virtuelle (7,6 Gio)
et non les 5 Gio du nœud : il n'évince pas de pods par anticipation.

### K. Exposition de Keycloak

La console d'administration et le realm `master` répondaient à travers Traefik (défaut relevé
en recette indépendante). Seuls `/auth/realms/collector/` et `/auth/resources/` sont désormais
publiés ; les autres chemins sous `/auth`, quelle que soit la casse, répondent 403. La CI le
vérifie à chaque exécution (`scripts/check-exposure.sh`)
([sortie](experimentations/k-keycloak-exposition.txt)). L'administration passe par `kubectl exec` (`kcadm.sh`).
