/** Catégories et articles de démonstration. Le vendeur est fictif : personne ne peut s'y connecter. */
const SEED_SELLER = 'demo-collector';

export const SEED_CATEGORIES = [
  { id: '7a1f0c52-0d1e-4a55-9a0e-1c1b6a3e0001', slug: 'jouets', name: 'Jouets et miniatures', max: 50_000 },
  { id: '7a1f0c52-0d1e-4a55-9a0e-1c1b6a3e0002', slug: 'photo', name: 'Photo et cinéma', max: 150_000 },
  { id: '7a1f0c52-0d1e-4a55-9a0e-1c1b6a3e0003', slug: 'musique', name: 'Disques et musique', max: 40_000 },
  { id: '7a1f0c52-0d1e-4a55-9a0e-1c1b6a3e0004', slug: 'maison', name: 'Cuisine et maison', max: 30_000 },
  { id: '7a1f0c52-0d1e-4a55-9a0e-1c1b6a3e0005', slug: 'jeux-video', name: 'Jeux vidéo rétro', max: 80_000 },
  { id: '7a1f0c52-0d1e-4a55-9a0e-1c1b6a3e0006', slug: 'papiers', name: 'Affiches et papiers', max: 60_000 },
];

const ARTICLES = [
  ['jouets', 'robot', 'Robot en tôle à remontoir', 8500, 690,
    "Robot mécanique en tôle lithographiée, années 1960. La clé d'origine est fournie, le mécanisme tourne bien. Petits éclats de peinture sur les pieds."],
  ['photo', 'appareil-photo', 'Appareil photo télémétrique', 14500, 890,
    'Boîtier en métal et simili noir, objectif 45 mm. Les vitesses répondent, la cellule ne marche plus. Vendu avec son étui en cuir.'],
  ['musique', 'vinyle', 'Lot de cinq 45 tours yéyé', 2400, 450,
    'Cinq disques des années 1960 dans leurs pochettes. Deux pochettes sont annotées au dos, les disques ont été nettoyés et écoutés.'],
  ['maison', 'cafetiere', 'Cafetière émaillée à fleurs', 3800, 790,
    "Émail jaune à décor de marguerites, contenance d'un litre. Un éclat près du bec, aucune trace de rouille à l'intérieur."],
  ['jeux-video', 'console', 'Console portable à deux boutons', 6200, 550,
    "Coque grise un peu jaunie, écran sans rayure. Le compartiment à piles est propre. Testée avec une cartouche, qui n'est pas fournie."],
  ['papiers', 'affiche', 'Affiche de station balnéaire', 9500, 990,
    'Affiche touristique entoilée de 1957, format 60 x 100 cm. Couleurs vives, deux plis anciens restaurés dans la partie basse.'],
  ['maison', 'telephone', 'Téléphone à cadran orange', 4500, 850,
    'Poste à cadran des années 1970, combiné et cordon en bon état. Le cadran revient bien. À garder pour la décoration ou à adapter.'],
  ['jouets', 'voiture', 'Berline miniature au 1/43', 3200, 420,
    "Voiture en métal, portières ouvrantes et suspensions souples. Peinture d'origine, quelques traces de jeu sur le toit. Boîte absente."],
] as const;

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;

export function seedStatements(): string[] {
  const categories = SEED_CATEGORIES.map(
    ({ id, slug, name, max }) => `(${quote(id)}, ${quote(slug)}, ${quote(name)}, ${max})`,
  );
  const articles = ARTICLES.map(([slug, image, title, price, shipping, description], index) => {
    const category = SEED_CATEGORIES.find((candidate) => candidate.slug === slug);
    if (!category) throw new Error(`Catégorie de démonstration inconnue : ${slug}`);
    const photos = JSON.stringify([`/samples/${image}.svg`]);
    return `(${quote(SEED_SELLER)}, ${quote(category.id)}, ${quote(title)}, ${quote(description)}, ${price},
      ${shipping}, ${quote(photos)}, 'published', now() - interval '${index + 1} hours')`;
  });
  return [
    `INSERT INTO categories (id, slug, name, reference_max_cents) VALUES ${categories.join(', ')}`,
    `INSERT INTO articles (seller_id, category_id, title, description, price_cents, shipping_cents, photos,
      status, published_at) VALUES ${articles.join(', ')}`,
  ];
}
