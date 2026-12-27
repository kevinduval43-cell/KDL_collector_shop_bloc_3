# Processus qualité et DevSecOps de Collector.shop (V1)

Ce document fixe les objectifs qualité, le cycle de vie du développement, le pipeline CI/CD et la politique de tests de la V1. Il s'appuie sur la norme ISO/IEC 25010 et sur l'architecture décrite dans `architecture.md`.

## 1. Objectifs qualité

Collector.shop traitera des transactions financières, même si le paiement est hors V1. Quatre indicateurs couvrent donc les caractéristiques ISO 25010 jugées prioritaires : maintenabilité, fiabilité, performance et sécurité.

| Id | Indicateur | Caractéristique ISO 25010 | Outil | Seuil | Mesure V1 |
|---|---|---|---|---|---|
| A | Couverture des tests unitaires du code de service | Maintenabilité, fiabilité | Vitest, SonarQube Cloud | ≥ 80 % | À COMPLÉTER |
| B | Taux de duplication et note de maintenabilité | Maintenabilité | SonarQube Cloud | Duplication < 3 %, note A | À COMPLÉTER |
| C | Latence p95 et taux d'erreur sous charge | Performance, fiabilité | k6, Prometheus | p95 < 500 ms, erreurs < 1 % | À COMPLÉTER |
| D | Vulnérabilités critiques ou hautes corrigeables | Sécurité | npm audit, Trivy, CodeQL, Gitleaks | 0 | À COMPLÉTER |

### Détail des indicateurs

**A. Couverture unitaire.** Mesure la part des lignes du code exécutées par les tests unitaires, calculée par Vitest (couverture v8) sur les services et le code partagé (`services/*/src` et `packages/shared/src`). Le seuil de 80 % porte sur le total de ces lignes. Le front est volontairement exclu de ce taux : il est couvert par la recette Playwright. Le rapport lcov est transmis à SonarQube Cloud.

**B. Duplication et maintenabilité.** Mesure le pourcentage de blocs de code dupliqués et la note de maintenabilité calculée par SonarQube Cloud (A à E, selon la dette estimée). Une duplication élevée multiplie les corrections à faire en plusieurs endroits.

**C. Performance sous charge.** Mesure la latence au 95e percentile et le taux d'échec HTTP pendant le scénario k6 `tests/load/catalog.js`, exécuté dans le cluster (`scripts/demo.sh charge`). Ce scénario lit le catalogue public. Un scénario de capacité appelle directement le service catalogue et déclenche le HPA. Un scénario de bout en bout passe par Traefik en HTTPS, sous la limite de débit de l'application. Les deux scénarios ont le même seuil. Prometheus collecte les métriques exposées sur `/metrics` pour corréler la latence avec les ressources des pods.

**D. Sécurité.** Compte les vulnérabilités critiques ou hautes pour lesquelles un correctif existe. Tout secret détecté par Gitleaks est traité comme critique. Le seuil est atteint lorsque le compteur vaut 0 sur la branche principale.

### Comment le suivi évite la dette technique

- Les seuils s'appliquent à chaque pull request : un écart est corrigé avant la fusion, lorsque le coût est le plus faible.
- La duplication et la note de maintenabilité détectent les zones qui deviennent coûteuses à modifier avant qu'elles ne bloquent une évolution (par exemple la future intégration d'un outil de détection de fraude).
- Les tests de charge fixent une référence de performance. Une régression est visible à la date où elle apparaît, et non lors d'un incident en production.
- Les vulnérabilités sont comptées à chaque build. Une dépendance vulnérable ne reste pas dans le projet pendant des mois sans que personne le sache.

### Ce que l'équipe fait en cas de dégradation

| Situation | Action immédiate | Suite |
|---|---|---|
| Seuil A ou B non atteint | Fusion bloquée, l'auteur corrige la pull request | Si la dette existante se dégrade, un ticket de dette est ajouté au backlog et priorisé en revue de sprint |
| Seuil C non atteint en charge | Pas de mise en production, analyse des traces et des métriques Prometheus | Correctif, puis nouveau test de charge avant validation |
| Vulnérabilité critique ou haute | Fusion bloquée, correctif ou mise à jour de la dépendance | Si aucun correctif n'existe, mesure de contournement documentée et échéance fixée par le lead developer |
| Secret détecté | Révocation immédiate du secret, réécriture de l'historique si nécessaire | Analyse de la cause, ajout d'une règle dans la revue de code |

## 2. Cycle de vie DevSecOps

| Étape | Activité | Mesure de sécurité | Outil | Responsable |
|---|---|---|---|---|
| Planifier | Rédaction du backlog et des critères d'acceptation | Exigences de sécurité écrites dans les user stories (HTTPS, rôles, pas de coordonnées dans le catalogue) | Tableau de backlog | Lead developer |
| Coder | Développement et revue de code | Revue obligatoire, validation des entrées, aucun secret dans le dépôt | Git, revue de pull request | Développeurs |
| Construire | Compilation et création des images | Dépendances verrouillées (`npm ci`), image non root, système de fichiers en lecture seule | Docker, Trivy | Développeurs |
| Tester | Tests unitaires, intégration, acceptance, analyses statiques | Analyse de code (CodeQL), audit des dépendances (npm audit), détection de secrets (Gitleaks), tests d'autorisation (401 et 403) | Vitest, Testcontainers, Playwright, SonarQube Cloud | Développeurs, lead developer |
| Livrer | Publication de l'image | Tag immuable par SHA de commit, push uniquement depuis `main`, scan Trivy avant publication | GitHub Actions, GHCR | Lead developer |
| Déployer | Déploiement sur cluster éphémère (kind), production cible | Secrets dans Kubernetes Secrets, TLS géré par cert-manager, approbation manuelle avant production | Kubernetes, Traefik, cert-manager | Responsable DevOps |
| Exploiter | Surveillance, alertes, rotation des accès | Journaux JSON avec identifiant de corrélation, `/health` et `/metrics` non publiés par Traefik, alertes de fraude visibles par l'administrateur | Prometheus, Grafana, Keycloak | Responsable DevOps, administrateur |

## 3. Pipeline CI/CD

Le pipeline s'exécute sur chaque pull request et sur chaque push sur `main`. Une pull request ne peut être fusionnée que si tous les contrôles sont verts. Les étapes de production sont une cible : elles ne sont pas implémentées dans la V1.

Le pipeline est défini dans `.github/workflows/ci.yml`. Il s'exécute sur chaque pull request, sur chaque push sur `main` et chaque nuit (analyse de sécurité sans nouveau commit).

```mermaid
flowchart TD
  PR[Pull request] --> S[Lint, build, typage]
  PR --> U[Tests unitaires et couverture]
  PR --> I[Tests d'intégration Testcontainers]
  PR --> C[CodeQL]
  PR --> G[Gitleaks, historique complet]
  PR --> N[npm audit, niveau high]
  PR --> T[Trivy sur manifestes et Dockerfiles]
  U --> Q[SonarQube Cloud, quality gate]
  U --> IM[Build des 3 images et Trivy]
  S --> D[Déploiement kind éphémère et recette]
  I --> D
  IM --> D
  D --> A[Acceptance Playwright US1 à US6]
  A --> P[Suppression d'un pod pendant des requêtes]
  Q --> V{Tous les contrôles verts ?}
  S --> V
  I --> V
  C --> V
  G --> V
  N --> V
  T --> V
  IM --> V
  P --> V
  V -->|non| X[Fusion bloquée, retour à l'auteur]
  V -->|oui| M[Fusion sur main]
  M --> R[Mêmes contrôles sur main]
  R --> PUB[Push GHCR avec tag SHA]
  PUB --> O[Approbation manuelle]
  O -.->|cible, non implémenté en V1| PROD[Production]
```

Points clés :

- Le quality gate SonarQube ne dépend que des tests unitaires. Les autres jobs ne le bloquent pas.
- La recette (déploiement kind, Playwright, suppression d'un pod) s'exécute sur chaque pull request, et pas seulement après fusion.
- La publication GHCR ne vient qu'en dernier, sur `main`, après la recette. Seules les images qui ont passé toutes les portes sont publiées, avec le tag SHA du commit.
- Le blocage de la fusion repose sur la règle de protection de la branche `main`, qui doit exiger ces contrôles. Ce réglage reste à confirmer sur le dépôt.
- Le cluster kind est créé et détruit à chaque exécution, ce qui garantit un environnement propre.

## 4. Politique de tests

| Type | Objectif | Outil | Responsable | Quand | Résultat attendu | Statut |
|---|---|---|---|---|---|---|
| Unitaire | Vérifier les règles de contrôle et la validation des entrées | Vitest | Développeurs | Chaque pull request | Tests verts, couverture ≥ 80 % sur le code de service | V1 |
| Intégration | Vérifier SQL, outbox et échanges RabbitMQ avec de vraies dépendances | Vitest, Testcontainers (PostgreSQL, RabbitMQ) | Développeurs | Chaque pull request | Base et broker éphémères, tests verts | V1 |
| Acceptance | Vérifier les parcours des US1 à US6 (soumission, contrôle, catalogue, prix, catégories) | Playwright | Lead developer | Sur cluster kind, à chaque pull request et sur `main` | Parcours complet vert | V1 |
| Non-régression | Garantir que les fonctionnalités validées restent valides | Suites Vitest et Playwright relancées | Toute l'équipe | Chaque pull request | Aucun test précédemment vert ne passe au rouge | V1 |
| Charge | Mesurer la latence p95 et le taux d'erreur du catalogue | k6, Prometheus, Grafana | Responsable DevOps | Sur demande et pour la soutenance (`scripts/demo.sh charge`), hors pipeline | p95 < 500 ms, erreurs < 1 % | V1, hors pipeline obligatoire |
| Résilience | Vérifier qu'un pod supprimé n'interrompt pas le service | `scripts/demo.sh panne` (suppression d'un pod pendant 100 requêtes) | Responsable DevOps | À chaque pull request, dans la recette kind | Zéro requête en échec sur les 100 envoyées | V1 |
| Sécurité | Détecter vulnérabilités, secrets et défauts d'autorisation | npm audit, Trivy, CodeQL, Gitleaks | Lead developer | Chaque pull request et chaque nuit | 0 vulnérabilité critique ou haute corrigeable | V1 (tests d'intrusion : prévu) |
| Accessibilité | Vérifier automatiquement les critères WCAG 2.x de niveaux A et AA | axe-core (`@axe-core/playwright`) | Développeurs | À chaque pull request, dans la recette sur plusieurs pages. Revue manuelle prévue | Aucune violation axe | V1 (automatisé) ; revue manuelle prévue |
| RGPD | Vérifier que l'API publique n'expose ni coordonnées ni identité du vendeur | Tests unitaires et recette Playwright ; revue manuelle | Lead developer, responsable administratif et RH | Tests : à chaque pull request. Revue signée : prévue avant mise en production | Tests verts ; revue signée | V1 (tests) ; revue signée prévue |

## 5. Outil et indicateur

| Outil | Indicateur alimenté | Donnée produite |
|---|---|---|
| Vitest | A | Rapport de couverture lcov |
| SonarQube Cloud | A, B, D (points de sécurité) | Couverture importée, duplication, note de maintenabilité, quality gate |
| k6 | C | Latence p95 et taux d'erreur par scénario |
| Prometheus, Grafana | C | Latence et erreurs par service, ressources des pods |
| npm audit, Trivy | D | Liste des vulnérabilités par dépendance et par image |
| CodeQL | D | Alertes de code (injection, mauvaise gestion des données) |
| Gitleaks | D | Secrets détectés |
| Testcontainers, Playwright | Fiabilité (sans indicateur direct) | Preuve de non-régression et de résilience |
