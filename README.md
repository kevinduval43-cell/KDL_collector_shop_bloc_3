# Collector.shop

Collector.shop est une plateforme de vente d'objets de collection entre particuliers. Un vendeur soumet un article, un contrôle automatique le publie ou le refuse avec ses motifs, puis les visiteurs consultent le catalogue. La V1 est un prototype qui valide ce parcours critique et la surveillance des changements de prix.

## Fonctionnalités de la V1

| Story | Fonctionnalité |
|---|---|
| US1 | Un vendeur soumet un article, qui part en contrôle |
| US2 | Le contrôle automatique publie un article conforme ou le refuse avec ses motifs |
| US3 | Un visiteur sans compte parcourt le catalogue publié, filtré par catégorie |
| US4 | Un administrateur est alerté d'une variation de prix supérieure à 50 % |
| US5 | Un acheteur suit un article et reçoit une notification au changement de prix |
| US6 | Seul un administrateur crée une catégorie |

Le paiement, la messagerie et les recommandations sont hors V1. Le détail des critères d'acceptation est dans [docs/backlog.md](docs/backlog.md).

## Architecture

```mermaid
flowchart LR
  U[Navigateur] -- HTTPS --> T[Traefik]
  T -- "/" --> W[web : React + nginx]
  T -- "/api" --> C[catalog-service]
  T -- "/api/control" --> F[control-service]
  T -- "/auth" --> K[Keycloak]
  C -- SQL --> PC[(PostgreSQL catalog)]
  F -- SQL --> PF[(PostgreSQL control)]
  C -- événements --> R{{RabbitMQ}}
  R --> F
  F -- événements --> R
  R --> C
```

Deux services Node.js, chacun avec sa base PostgreSQL. Les événements passent par RabbitMQ, avec une table outbox pour ne rien perdre. L'architecture complète, les choix et l'API sont dans [docs/architecture.md](docs/architecture.md).

## Technologies

| Domaine | Choix |
|---|---|
| Langage | TypeScript, Node.js 22 |
| Services | Fastify |
| Front | React, Vite, nginx |
| Données | PostgreSQL |
| Messages | RabbitMQ |
| Identité | Keycloak (OIDC, code et PKCE) |
| Exécution | Kubernetes (Minikube en local, kind en CI), Traefik, cert-manager |
| Observabilité | Prometheus, Grafana, journaux JSON |
| Tests | Vitest, Testcontainers, Playwright, k6 |
| Qualité et sécurité | SonarQube Cloud, CodeQL, Gitleaks, npm audit, Trivy |

## Démarrage rapide

Prérequis : Docker Desktop (8 Go de mémoire alloués, environ 15 Go de disque libres), Minikube 1.38 ou plus récent, kubectl, Helm, OpenSSL, Git, et Node.js 22.12 ou plus récent pour les tests. Sous Windows, lancer les commandes dans Git Bash. Les ports 8443 et 8080 doivent être libres.

```bash
scripts/up.sh
```

Le script crée le cluster local, installe la plateforme et ouvre <https://collector.localhost:8443>. Le premier démarrage prend au moins 8 minutes. Le navigateur signale une autorité inconnue : importer `.tls/collector-ca.crt` ou accepter l'avertissement.

Démonstrations :

```bash
scripts/demo.sh mots-de-passe   # comptes vendeur, acheteur, admin
scripts/demo.sh charge          # test de charge k6 et montée en charge
scripts/demo.sh panne           # suppression d'un pod pendant des requêtes
scripts/demo.sh grafana         # tableau de bord sur http://localhost:3000
```

Arrêt :

```bash
scripts/down.sh               # arrête le cluster, conserve les données
scripts/down.sh --supprimer   # détruit le profil collector
```

## Tests

```bash
npm ci
npm run lint
npm run typecheck
npm run build
npm run test:unit          # Vitest, couverture des services et du code partagé
npm run test:integration   # PostgreSQL et RabbitMQ éphémères (Docker requis)
npx playwright install chromium
npm run test:acceptance    # recette Playwright, cluster local démarré
```

La couverture unitaire porte sur `services/*/src` et `packages/shared/src`, avec un seuil de 80 %. Le front `web/` est couvert par la recette Playwright et n'entre pas dans ce taux. Les variables et la récupération des mots de passe de démonstration sont décrites dans [docs/exploitation.md](docs/exploitation.md).

## Intégration continue

Le pipeline est défini dans `.github/workflows/ci.yml`. Il s'exécute sur chaque pull request, sur chaque push sur `main` et chaque nuit.

- Contrôles en parallèle : lint et build, tests unitaires, tests d'intégration, CodeQL, Gitleaks, npm audit, Trivy sur les manifestes, build des images avec Trivy.
- SonarQube Cloud attend les tests unitaires et bloque sur son quality gate.
- Le déploiement sur cluster kind lance la recette Playwright et la suppression d'un pod.
- La publication sur GHCR n'a lieu que sur `main`, après tous les contrôles, avec le tag SHA du commit.
- La branche `main` est protégée : contrôles requis et pas de push direct.

La production est une cible, non implémentée dans la V1. Le détail du pipeline et de la politique de tests est dans [docs/processus-qualite.md](docs/processus-qualite.md).

## Documentation

| Document | Contenu |
|---|---|
| [docs/architecture.md](docs/architecture.md) | Architecture technique, API, événements, règles de contrôle |
| [docs/backlog.md](docs/backlog.md) | User stories et critères d'acceptation de la V1 |
| [docs/processus-qualite.md](docs/processus-qualite.md) | Indicateurs qualité, cycle DevSecOps, pipeline, politique de tests |
| [docs/exploitation.md](docs/exploitation.md) | Démarrage, démonstrations, dépannage, limites connues |
| [docs/experimentations.md](docs/experimentations.md) | Protocole et résultats des expérimentations en bac à sable |
| [docs/experimentations/](docs/experimentations/) | Notes détaillées de chaque expérimentation |
| [docs/plan-remediation.md](docs/plan-remediation.md) | Analyse de sécurité de la V1 et plan de remédiation |
| [docs/competences.md](docs/competences.md) | Compétences de l'équipe, recrutements et formation |
