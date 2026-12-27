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

**A. Couverture unitaire.** Mesure la part des lignes et des branches du code de service exécutées par les tests unitaires. Le seuil s'applique au nouveau code de chaque pull request, ce qui évite qu'une dette ancienne bloque l'équipe. Le rapport est produit par Vitest au format lcov et importé dans SonarQube Cloud.

**B. Duplication et maintenabilité.** Mesure le pourcentage de blocs de code dupliqués et la note de maintenabilité calculée par SonarQube Cloud (A à E, selon la dette estimée). Une duplication élevée multiplie les corrections à faire en plusieurs endroits.

**C. Performance sous charge.** Mesure la latence au 95e percentile et le taux de réponses en erreur (5xx) pendant un scénario k6 reproduisant le parcours acheteur et vendeur. Prometheus collecte les métriques exposées sur `/metrics` pour corréler la latence avec les ressources des pods.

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

```mermaid
flowchart TD
  PR[Pull request] --> P1[Lint et vérification des types]
  PR --> P2[Tests unitaires et couverture]
  PR --> P3[Tests d'intégration Testcontainers]
  PR --> P4[CodeQL]
  PR --> P5[Gitleaks]
  PR --> P6[npm audit]
  P1 --> Q{SonarQube Cloud : quality gate}
  P2 --> Q
  P3 --> Q
  P4 --> Q
  P5 --> Q
  P6 --> Q
  Q -->|échec| X[Fusion bloquée, retour à l'auteur]
  Q -->|succès| B[Construction de l'image et scan Trivy]
  B -->|vulnérabilité critique ou haute| X
  B -->|succès| M[Fusion sur main]
  M --> G[Push GHCR avec tag SHA]
  G --> K[Déploiement sur cluster kind éphémère]
  K --> A[Tests d'acceptance Playwright]
  A --> R[Contrôle de résilience : suppression d'un pod]
  R -->|échec| X2[Pipeline rouge, pas de production]
  R -->|succès| O[Approbation manuelle]
  O -.->|cible, non implémenté en V1| PROD[Production]
```

Points clés :

- Les six jobs de la pull request s'exécutent en parallèle. Le quality gate SonarQube attend leurs résultats.
- L'image est construite et analysée par Trivy avant toute publication. Elle n'est poussée dans GHCR qu'après la fusion sur `main`.
- Le tag SHA identifie l'image exacte testée. Un retour arrière consiste à redéployer un autre SHA.
- Le cluster kind est créé et détruit à chaque exécution, ce qui garantit un environnement propre.

## 4. Politique de tests

| Type | Objectif | Outil | Responsable | Quand | Résultat attendu | Statut |
|---|---|---|---|---|---|---|
| Unitaire | Vérifier les règles de contrôle et la validation des entrées | Vitest | Développeurs | Chaque pull request | Tests verts, couverture ≥ 80 % sur le code de service | V1 |
| Intégration | Vérifier SQL, outbox et échanges RabbitMQ avec de vraies dépendances | Vitest, Testcontainers (PostgreSQL, RabbitMQ) | Développeurs | Chaque pull request | Base et broker éphémères, tests verts | V1 |
| Acceptance | Vérifier le parcours soumission, contrôle, publication (US1 à US4) | Playwright | Lead developer | Sur cluster kind, après fusion | Parcours complet vert | V1 |
| Non-régression | Garantir que les fonctionnalités validées restent valides | Suites Vitest et Playwright relancées | Toute l'équipe | Chaque pull request | Aucun test précédemment vert ne passe au rouge | V1 |
| Charge | Mesurer la latence p95 et le taux d'erreur | k6, Prometheus, Grafana | Responsable DevOps | Avant chaque mise en production et pour la soutenance | p95 < 500 ms, erreurs < 1 % | V1, hors pipeline obligatoire |
| Résilience | Vérifier la continuité après la perte d'un pod ou de l'arrêt du contrôle (US2) | `kubectl delete pod`, Playwright | Responsable DevOps | Sur `main`, après déploiement | Soumission acceptée pendant l'arrêt, contrôle repris au retour | V1 |
| Sécurité | Détecter vulnérabilités, secrets et défauts d'autorisation | npm audit, Trivy, CodeQL, Gitleaks | Lead developer | Chaque pull request et chaque nuit | 0 vulnérabilité critique ou haute corrigeable | V1 (tests d'intrusion : prévu) |
| Accessibilité | Vérifier automatiquement les critères WCAG du parcours | axe (outil envisagé) | Développeurs, designer UX | Prévu après la V1 | Aucun défaut bloquant | Prévu |
| RGPD | Vérifier que le catalogue ne contient aucune coordonnée vendeur | Test d'API et revue manuelle | Lead developer, responsable administratif et RH | Prévu avant mise en production | Revue signée, test de non-exposition vert | Prévu |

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
