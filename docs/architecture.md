# Architecture technique de la V1

Collector.shop met en vente des objets de collection entre particuliers. La V1 valide un parcours critique :
**soumission d'un article, contrôle automatique, publication, puis surveillance des changements de prix**.

## Vue d'ensemble

```mermaid
flowchart LR
  U[Navigateur] -- HTTPS / TLS --> T[Traefik Ingress]
  CM[cert-manager] -. certificat .-> T
  T -- "/" --> W[web : React + nginx]
  T -- "/api" --> C[catalog-service]
  T -- "/api/control" --> F[control-service]
  T -- "/auth" --> K[Keycloak]
  C -- SQL --> PC[(PostgreSQL : catalog)]
  F -- SQL --> PF[(PostgreSQL : control)]
  C -- article.submitted / article.price_changed --> R{{RabbitMQ}}
  R --> F
  F -- article.reviewed --> R
  R --> C
  P[Prometheus] -. /metrics .-> C
  P -. /metrics .-> F
  G[Grafana] --> P
```

## Choix et justifications

| Besoin | Choix | Raison |
|---|---|---|
| Découpage | 2 services, 1 base logique chacun | Le contrôle/fraude pourra être remplacé par un outil acheté sans toucher au catalogue |
| Services | Node.js 22, TypeScript, Fastify | Même langage que le front, adapté à une équipe de trois développeurs |
| Front | React, Vite | Compétence courante, internationalisation et accessibilité faciles à intégrer |
| Messages | RabbitMQ (AMQP) | Découplage, accusés de réception, file de rejet |
| Données | PostgreSQL | Transactions ACID, nécessaires pour un site marchand |
| Identité | Keycloak (OIDC, code + PKCE) | Mots de passe hors de l'application, rôles centralisés |
| Entrée | Traefik, cert-manager | TLS terminé à un seul endroit, certificats renouvelés automatiquement |
| Exécution | Kubernetes (Minikube) | Réplicas, sondes de santé, montée en charge automatique |
| Observabilité | Prometheus, Grafana | Latence, erreurs et trafic par service |

## Contrat d'exécution

- URL publique : `https://collector.localhost:8443` (Keycloak sous `/auth`, realm `collector`, client public `collector-web`).
- Émetteur des jetons : `https://collector.localhost:8443/auth/realms/collector`. Les services lisent les clés par l'URL interne.
- Audience exigée : `collector-api`. Rôles de realm (`realm_access.roles`) : `buyer`, `seller`, `admin`.
- Namespace : `collector`. Services : `web:8080`, `catalog:3000`, `control:3001`, `postgres:5432`, `rabbitmq:5672`, `keycloak:8080`.
- Images : `collector/web`, `collector/catalog`, `collector/control`. Conteneurs non root, système de fichiers en lecture seule (`/tmp` inscriptible).
- Chaque service expose `/health/live`, `/health/ready` (base joignable) et `/metrics`. Traefik ne publie jamais ces chemins.
- Une panne du broker ne rend pas un service indisponible : la table `outbox` conserve les messages. Elle est signalée par la métrique `rabbitmq_connected` et une alerte.
- Migrations SQL exécutées au démarrage sous verrou consultatif PostgreSQL.
- Arrêt propre sur `SIGTERM`. Journaux JSON sur la sortie standard, avec identifiant de corrélation.

| Variable | Services | Exemple |
|---|---|---|
| `PORT` | tous | `3000` |
| `DATABASE_URL` | catalog, control | `postgres://catalog:***@postgres:5432/catalog` |
| `RABBITMQ_URL` | catalog, control | `amqp://collector:***@rabbitmq:5672` |
| `OIDC_ISSUER` | catalog, control | voir ci-dessus |
| `OIDC_JWKS_URL` | catalog, control | `http://keycloak:8080/auth/realms/collector/protocol/openid-connect/certs` |
| `OIDC_AUDIENCE` | catalog, control | `collector-api` |

## API

| Méthode et chemin | Accès | Effet |
|---|---|---|
| `GET /api/categories` | public | Catégories |
| `GET /api/articles?category=&page=` | public | Articles publiés, paginés |
| `GET /api/articles/:id` | public | Détail si publié (sinon 404, sauf propriétaire) |
| `POST /api/articles` | seller | Crée un article `pending`, réponse 202 |
| `GET /api/me/articles` | seller | Mes articles, statut et motifs de refus |
| `PATCH /api/articles/:id/price` | seller propriétaire | Change le prix d'un article publié |
| `PUT /api/articles/:id/interest` | buyer | Suit un article |
| `GET /api/me/notifications` | authentifié | Mes notifications |
| `POST /api/admin/categories` | admin | Crée une catégorie |
| `GET /api/control/alerts` | admin | Alertes de fraude |

Article : `title`, `description`, `categoryId`, `priceCents`, `shippingCents`, `photos[]` (URL `https://` ou `/samples/...`).
Les montants sont des entiers en centimes. L'API renvoie aussi `commissionCents` (5 % du prix) au propriétaire.
Le catalogue ne contient aucune donnée personnelle du vendeur. Erreurs : 400 invalide, 401, 403, 404, 409 état incompatible.

## Événements

Échange topic durable `collector.events`. Enveloppe : `{ eventId, type, occurredAt, correlationId, data }`.

| Type | Émetteur | Données |
|---|---|---|
| `article.submitted` | catalog | `articleId, sellerId, title, description, priceCents, photos, categoryId, referenceMaxCents` |
| `article.reviewed` | control | `articleId, decision (approved/rejected), reasons[]` |
| `article.price_changed` | catalog | `articleId, sellerId, oldPriceCents, newPriceCents, referenceMaxCents` |

- **Pas de perte :** table `outbox` écrite dans la même transaction que la donnée, relais avec confirmation du broker.
- **Pas de double effet :** `eventId` déjà traité ignoré. Après 3 échecs, le message part en file de rejet.

## Règles de contrôle

| Code | Règle | Effet |
|---|---|---|
| `PHOTO_MISSING` | aucune photo | refus |
| `DESCRIPTION_TOO_SHORT` | moins de 30 caractères utiles | refus |
| `CONTACT_INFO` | email ou téléphone dans le titre ou la description, même déguisé | refus |
| `PRICE_SUSPICIOUS` | prix supérieur au plafond de référence de la catégorie | refus et alerte à la soumission ; alerte seule après un changement de prix |
| `PRICE_JUMP` | variation de plus de 50 % | alerte, l'article reste en ligne |

L'API accepte une liste de photos vide ou une description courte : c'est le contrôle qui décide et explique le refus.
