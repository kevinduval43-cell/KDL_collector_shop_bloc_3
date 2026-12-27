# Backlog de la V1

**Epic : mettre un objet en vente en toute confiance.** Priorité : M (indispensable), S (important).

## US1 (M) Soumettre un article
En tant que **vendeur**, je veux soumettre un article afin de le proposer à la vente.
- Étant donné un vendeur connecté, quand il envoie un article valide, alors l'article est créé « en contrôle » et n'apparaît pas au catalogue.
- Un visiteur non connecté reçoit une erreur 401, un acheteur sans rôle vendeur une erreur 403.
- La commission de 5 % est affichée au vendeur avant l'envoi.

## US2 (M) Contrôler automatiquement un article
En tant que **Collector**, je veux contrôler chaque article sans intervention humaine afin de garantir la qualité du catalogue.
- Un article conforme est publié en moins de 5 secondes.
- Un article sans photo, trop peu décrit, contenant un email ou un téléphone, ou au prix suspect est refusé.
- Le vendeur voit tous les motifs de refus dans son espace.
- Si le service de contrôle est arrêté, la soumission fonctionne toujours et le contrôle reprend à son retour.

## US3 (M) Parcourir le catalogue
En tant que **visiteur**, je veux consulter les articles publiés sans compte.
- Seuls les articles publiés sont visibles, filtrables par catégorie.
- Aucune coordonnée du vendeur n'est affichée.

## US4 (M) Surveiller les changements de prix
En tant qu'**administrateur**, je veux être alerté des variations anormales afin de détecter les fraudes.
- Seul le propriétaire peut changer le prix de son article publié.
- Une variation de plus de 50 % crée une alerte visible par l'administrateur uniquement.

## US5 (S) Suivre un article
En tant qu'**acheteur**, je veux être prévenu quand le prix d'un article suivi change.
- Une notification avec l'ancien et le nouveau prix apparaît dans mon espace.

## US6 (S) Gérer les catégories
En tant qu'**administrateur**, je suis le seul à pouvoir créer une catégorie.

## Hors V1
Paiement par carte, chat modéré, évaluations, boutiques multiples, recommandations, notifications par email, publicité ciblée.
