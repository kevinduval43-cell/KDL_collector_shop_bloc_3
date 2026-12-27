# Audit de sécurité de la V1 et plan de remédiation

## 1. Méthode

L'audit croise quatre sources : les scans du pipeline (CodeQL, SonarQube Cloud, Trivy, npm audit, Gitleaks), des
tentatives d'attaque manuelles, les tests de charge et de panne, et une relecture du code.
Le référentiel est l'OWASP Top 10 (2021).

Chaque risque est noté **probabilité × impact**, de 1 à 4. L'impact tient compte du contexte :
Collector.shop encaissera des paiements et garantit la qualité des vendeurs. Sa réputation est son premier actif.

| Score | Niveau | Délai |
|---|---|---|
| 12 à 16 | Critique | Bloque l'ouverture au public |
| 8 à 9 | Élevé | Avant l'ouverture des paiements |
| 4 à 6 | Moyen | Dans les trois mois |
| 1 à 3 | Faible | Accepté et suivi |

## 2. Ce que la V1 protège déjà

| Mesure | Vérification |
|---|---|
| HTTPS partout, TLS 1.2 minimum, HSTS, redirection depuis HTTP | Certificat vérifié avec l'autorité interne, refusé sans elle |
| Authentification OIDC avec PKCE, jetons de 5 minutes gardés en mémoire | Jetons expirés, d'une autre audience ou d'un autre algorithme refusés |
| Rôles et propriété contrôlés par chaque service | Réponses 401, 403 et 404 testées sur les routes protégées |
| Réseau interne fermé par défaut | Un pod sans rôle déclaré n'atteint aucun service |
| Conteneurs non root, lecture seule, sans privilège | Manifestes contrôlés par Trivy |
| Secrets générés à l'installation | Aucun secret trouvé dans l'historique Git |

## 3. Défauts trouvés et corrigés pendant l'audit

| Défaut | Découvert par | Correction |
|---|---|---|
| Adresse cliente falsifiable, limite de débit contournable (A01) | Relecture | Seule la dernière adresse ajoutée par Traefik est prise en compte |
| Essais de faux jetons non limités (A07) | Attaque manuelle | Les réponses 401, 403 et 404 comptent dans la limite |
| Vulnérabilités critiques et hautes dans les images (A06) | Trivy | Images de base mises à jour, seuil du pipeline étendu aux vulnérabilités hautes |
| Console d'administration Keycloak publique (A05) | Attaque manuelle | Seules les pages de connexion du realm `collector` sont publiées |
| Images publiables malgré un échec de la recette (A08) | Relecture du pipeline | La publication attend la recette ; `main` est protégée |

## 4. Risques restants

| N° | Risque | Constat dans la V1 | P | I | Score |
|---|---|---|---|---|---|
| R1 | Prise de contrôle d'un compte administrateur ou vendeur (A07) | Pas de second facteur ni de règle de mot de passe | 3 | 4 | **12** |
| R2 | Perte des données ou arrêt prolongé | Un seul PostgreSQL, un seul RabbitMQ, un seul Keycloak, un seul nœud, aucune sauvegarde. Mesuré : Keycloak supprimé, environ 30 s sans connexion possible | 3 | 4 | **12** |
| R3 | Photo remplacée après le contrôle (A08) | Les photos sont des liens externes : le contenu peut changer après publication, et l'hébergeur voit l'adresse des visiteurs | 3 | 3 | **9** |
| R4 | Saturation du service | Limite de débit comptée par réplica ; pas de protection en amont | 3 | 3 | **9** |
| R5 | Secrets lisibles par un administrateur du cluster (A02) | Kubernetes Secrets, sans rotation ni coffre | 2 | 4 | **8** |
| R6 | Écoute ou usurpation dans le cluster (A02) | Trafic interne en clair ; l'autorisation réseau repose sur un label de pod | 2 | 4 | **8** |
| R7 | Attaque non détectée (A09) | Journaux non centralisés, pas d'alerte sur les échecs de connexion | 3 | 2 | **6** |
| R8 | Paiement hors plateforme | La détection des coordonnées repère les déguisements courants, pas tous ; le texte dans les images n'est pas lu | 3 | 2 | **6** |
| R9 | Image modifiée entre la CI et la production (A08) | Images identifiées par SHA mais non signées | 1 | 4 | **4** |

## 5. Plan d'action

| Priorité | Action | Risque | Pourquoi cette place | Responsable | Charge estimée | Preuve attendue |
|---|---|---|---|---|---|---|
| 1 | Second facteur obligatoire pour `admin`, proposé aux vendeurs ; 12 caractères minimum et refus des mots de passe connus | R1 | Risque le plus élevé, simple réglage de Keycloak | Lead developer | 2 jours | Connexion admin refusée sans second facteur |
| 2 | Sauvegarde quotidienne chiffrée, hors du cluster, restauration testée chaque mois | R2 | Sans sauvegarde, une erreur est définitive | DevOps | 3 jours | Restauration chronométrée |
| 3 | PostgreSQL répliqué, RabbitMQ à trois nœuds, cluster sur trois zones chez un hébergeur français | R2 | Supprime les points uniques de panne constatés | DevOps | 10 jours | Perte d'un nœud sans perte de donnée |
| 4 | Copie des photos dans un stockage interne, contrôle du type, empreinte enregistrée | R3 | Le contrôle avant publication n'a de valeur que si l'image ne change plus | Développeurs | 5 jours | Une photo publiée ne peut plus changer |
| 5 | Limite de débit partagée entre réplicas, pare-feu applicatif et anti-DDoS de l'hébergeur | R4 | La montée en charge absorbe un pic, pas une attaque, et elle coûte cher | DevOps | 4 jours | Limite identique avec 2 ou 6 réplicas |
| 6 | Coffre de secrets avec rotation automatique | R5 | Avant l'arrivée des clés du prestataire de paiement | DevOps | 4 jours | Rotation sans interruption |
| 7 | Chiffrement mutuel entre services, identité par compte de service | R6 | Remplace la confiance dans un label par une identité vérifiée | DevOps | 5 jours | Pod usurpant un label refusé |
| 8 | Journaux centralisés, alertes sur les échecs de connexion et les refus 403 | R7 | Réduit le temps de détection | DevOps, QA | 4 jours | Attaque simulée détectée en moins de 5 minutes |
| 9 | Contrôle des images et signalement par les utilisateurs, relecture des cas ambigus | R8 | Impact limité, les règles seules ne suffiront jamais | Développeurs | 6 jours | Taux de contournement mesuré |
| 10 | Signature des images, vérifiée au déploiement | R9 | Peu probable aujourd'hui, `main` étant protégée | DevOps | 2 jours | Image non signée refusée |

**Paiement par carte (hors V1).** Il sera délégué à un prestataire certifié PCI DSS : aucun numéro de carte ne
passera par nos serveurs. Un test d'intrusion externe est requis avant l'ouverture, une fois les actions 1 à 6 terminées.

## 6. Calendrier et suivi

- **Mois 1 :** actions 1 et 2, début de l'action 3.
- **Mois 2 :** actions 3 à 6, puis test d'intrusion.
- **Mois 3 :** actions 7 à 10.

Chaque action devient un ticket du backlog avec sa preuve attendue. Elle n'est close qu'une fois la preuve produite.
Le lead developer revoit les scores chaque mois et après chaque incident.
