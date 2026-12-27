# Compétences, recrutement et formation de l'équipe Collector.shop

Ce document cartographie les compétences nécessaires à la V1, propose des recrutements réalistes et décrit une action de formation pour l'équipe.

## 1. Équipe actuelle

L'équipe compte trois personnes :

- 1 lead developer, responsable du processus qualité, de la sécurité et du pipeline ;
- 2 développeurs confirmés, chacun avec 5 ans d'expérience.

## 2. Matrice de compétences

Échelle utilisée :

| Niveau | Signification |
|---|---|
| 0 | Aucune pratique |
| 1 | Notions, nécessite un accompagnement |
| 2 | Autonome sur les tâches courantes |
| 3 | Conçoit les solutions et peut former les autres |

Les niveaux actuels de l'équipe sont des **hypothèses**. Ils seront confirmés lors d'entretiens individuels avec chaque membre de l'équipe. Le niveau actuel retenu correspond au meilleur niveau présent dans l'équipe, sauf mention contraire.

| Compétence | Niveau actuel (hypothèse) | Niveau requis V1 | Écart | Commentaire |
|---|---|---|---|---|
| TypeScript et Node.js | 2 | 2 | 0 | Langage commun au front et aux services, Fastify |
| React et accessibilité | 1 | 2 | 1 | Accessibilité (WCAG) et internationalisation peu pratiquées |
| PostgreSQL | 2 | 3 | 1 | Transactions, migrations sous verrou, table outbox |
| RabbitMQ | 1 | 2 | 1 | Accusés de réception, file de rejet, idempotence |
| OAuth2 et OIDC (Keycloak) | 1 | 2 | 1 | Code et PKCE, validation des jetons, audience, rôles |
| Docker et Kubernetes | 1 | 2 | 1 | Sondes, réplicas, Ingress, secrets, kind en CI |
| CI/CD | 1 | 2 | 1 | Pipeline GitHub Actions, quality gate, publication GHCR |
| Sécurité applicative (OWASP) | 1 | 2 | 1 | Injections, contrôle d'accès, gestion des secrets |
| Automatisation des tests | 2 | 3 | 1 | Vitest, Testcontainers, Playwright, k6 |
| Observabilité | 1 | 2 | 1 | Prometheus, Grafana, journaux JSON, corrélation |

Lecture : les écarts les plus importants concernent l'exploitation (Kubernetes, CI/CD, observabilité) et la sécurité. Ces domaines sont aussi ceux où un défaut a le plus de conséquences sur les transactions. Les développeurs ont un niveau suffisant pour le code métier, mais l'équipe n'a pas encore de personne dédiée à la plateforme.

## 3. Recrutements

Le profil recherché doit couvrir un besoin précis. Aucun candidat idéal ne couvre tout le périmètre, c'est pourquoi chaque poste a une compétence principale.

| Priorité | Poste | Temps | Compétence principale | Raison |
|---|---|---|---|---|
| 1 | Ingénieur DevOps et plateforme | Temps plein | Kubernetes, CI/CD, Traefik, cert-manager, observabilité | Écart le plus élevé. Sans lui, le lead developer porte seul la plateforme et la sécurité, ce qui ralentit le projet |
| 2 | Ingénieur QA et automatisation des tests | Temps plein | Playwright, Vitest, k6, stratégie de tests | Porte les indicateurs A et C. Les développeurs gardent le temps de développer les fonctionnalités |
| 3 | Designer UX et accessibilité | Temps partiel (2 jours par semaine) | Accessibilité WCAG, parcours d'achat, maquettes | L'accessibilité est une exigence. Un besoin ponctuel et limité ne justifie pas un temps plein en V1 |
| 4 | Auditeur sécurité externe | Ponctuel (une ou deux missions par an) | Tests d'intrusion, revue d'architecture | Indépendance du regard sur les flux de paiement, avant la mise en production. Ce besoin est trop irrégulier pour un poste interne |

Points d'attention :

- Le recrutement du DevOps (priorité 1) doit précéder la mise en production, pas la V1 elle-même. Il peut être lancé en parallèle de la formation pour renforcer l'équipe sans l'arrêter.
- Le designer et l'auditeur peuvent être des prestataires. Le choix dépend du budget et du délai, qui ne sont pas contraints dans cet exercice.

## 4. Action de formation

### Intitulé

**Kubernetes et DevSecOps en pratique.**

### Objectifs

- Déployer et exploiter les services de Collector.shop sur Kubernetes (Minikube pour le développement, kind pour la CI).
- Configurer le TLS via Traefik et cert-manager, et l'authentification via Keycloak.
- Ajouter et lire les étapes de sécurité et de qualité du pipeline CI/CD.
- Exploiter les métriques et les journaux pour diagnostiquer un incident.

### Public

Les deux développeurs confirmés. Le lead developer participe comme référent et relecteur, sans suivre les exercices.

### Prérequis

- Docker : construire et lancer une image.
- Node.js et TypeScript : lancer les services localement.
- Git et GitHub : ouvrir une pull request, lire un résultat de CI.
- Notions de HTTP, JWT et OAuth2.

### Organisation

Trois journées de sept heures, espacées d'une semaine. Chaque journée est un bloc complet placé dans le sprint, sur un créneau fixé à l'avance.

| Semaine | Jour | Programme | Exercices sur le dépôt |
|---|---|---|---|
| 1 | Jour 1 : Kubernetes | Pods, déploiements, services, sondes `/health/live` et `/health/ready`, ConfigMap et Secret, Ingress | Déployer `catalog`, `control`, PostgreSQL et RabbitMQ sur Minikube. Configurer les sondes. Couper PostgreSQL et observer la sonde `/health/ready` passer à 503, pendant que `/health/live` reste verte |
| 2 | Jour 2 : sécurité | TLS avec cert-manager, Ingress Traefik, Keycloak (realm, client PKCE, rôles), validation des jetons (issuer, audience) | Activer le HTTPS sur `collector.localhost`. Tester les réponses 401 et 403 sur `POST /api/articles`. Lire le job Gitleaks et le job npm audit du pipeline, puis modifier le seuil d'audit et justifier l'exception Trivy de `deploy/security/trivy-ignore.rego` |
| 3 | Jour 3 : pipeline et exploitation | Pipeline GitHub Actions, kind en CI, Playwright, k6, Prometheus et Grafana | Ajouter un test d'acceptance sur un parcours des US1 à US6 et le faire passer dans le job de recette kind. Lancer `scripts/demo.sh charge` et lire le p95 dans Grafana. Lancer `scripts/demo.sh panne` et expliquer le résultat |

### Évaluation

- **Pendant la formation** : chaque exercice se termine par une vérification automatique (test, commande, sonde). Un exercice non validé est repris le jour suivant.
- **Fin du jour 3** : chaque développeur réalise seul une modification de déploiement (ajout d'une sonde, d'une règle d'Ingress ou d'une étape CI) et la présente en 15 minutes. Une grille de dix critères est utilisée : correction, sécurité, lisibilité, justification. Le seuil de réussite est de 7 critères sur 10.

### Mesures de succès à trois mois

| Indicateur | Cible |
|---|---|
| Déploiements de services réalisés sans aide du lead developer | Au moins 1 par semaine et par développeur |
| Échecs de pipeline diagnostiqués par l'auteur sans assistance | Au moins 80 % |
| Indicateur D (vulnérabilités critiques ou hautes) | 0 à chaque mise sur `main` |
| Pull requests revues par une personne autre que l'auteur | 100 % |
| Compétences Kubernetes, CI/CD et sécurité réévaluées à niveau 2 | Les deux développeurs |

### Organisation pour que le projet avance

- Pendant la semaine de formation, la charge du sprint est réduite. Les tickets sont choisis à l'avance pour ne pas être bloqués par la formation.
- Les tickets de la semaine sont découpés en tâches indépendantes de la formation (fonctionnalités métier, tests).
- Le lead developer assure les revues de pull request pendant les trois jours, pour que les développeurs ne soient pas interrompus.
- Les supports et les corrigés sont rédigés dans le dépôt, dans `docs/`, pour que les nouveaux arrivants puissent les reprendre.

## 5. Mesures continues

| Mesure | Fréquence | Contenu | Objectif |
|---|---|---|---|
| Pair programming | Deux séances d'une heure par semaine | Une personne code, l'autre relit en continu. Les rôles tournent. Sujets : infrastructure, sécurité, tests | Partager les pratiques sur les sujets où le niveau est encore à 1 |
| Revue de code | Chaque pull request | Au moins une relecture par une autre personne. Checklist : validation des entrées, contrôle d'accès, secrets, tests ajoutés | Détecter les défauts tôt et diffuser les bonnes pratiques |
| Session bac à sable | Une fois par mois, une heure | Présentation d'une technologie testée dans un environnement isolé, avec son protocole, ses difficultés et ses limites | Entretenir la veille technique et décider de l'adoption ou du rejet d'une technologie |
