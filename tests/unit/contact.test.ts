import { describe, expect, it } from 'vitest';
import { containsContactInfo, containsEmail, containsPhone, numberWordsToDigits } from '../../services/control/src/contact.js';

describe('emails, même déguisés', () => {
  it.each([
    'jean.dupont@mail.fr',
    'JEAN@MAIL.COM',
    'écrire à jean+vente@sous.domaine.photography',
    'jean (at) mail point fr',
    'jean [at] mail [dot] com',
    'jean arobase gmail point com',
    'jean AROBASE orange.fr',
    'jean @ mail . fr',
    'jean at mail dot com',
    'jean_at_mail_dot_com',
    'j e a n @ m a i l . f r',
    'jean＠mail．fr',
    'jean&#64;mail.fr',
    'je\u200ban@mail.fr',
    'jean(at)gmail',
    'jean.dupont gmail com',
    'jean(a)laposte(point)net',
    'jean{at}mail{point}fr',
    'jean@live.fr',
    'jean (at) live point fr',
    'jean arobase laposte',
    'jean.dupont chez gmail',
    'jean75 chez yahoo',
  ])('détecte « %s »', (text) => expect(containsEmail(text)).toBe(true));
});

describe('téléphones, même déguisés', () => {
  it.each([
    '0612345678',
    '06 12 34 56 78',
    '06 12.34-56 78',
    '06/12/34/56/78',
    '06,12,34,56,78',
    '+33 6 12 34 56 78',
    '+33 (0)6 12 34 56 78',
    '0033612345678',
    '+33612345678',
    'o6 12 34 56 78',
    '0 6 1 2 3 4 5 6 7 8',
    '01 42 68 53 00',
    '(06) 12-34-56-78',
    '06\u00a012\u00a034\u00a056\u00a078',
    '06•12•34•56•78',
    '０６１２３４５６７８',
    'zéro six douze trente-quatre cinquante-six soixante-dix-huit',
    'zero six, 12 34 56 78',
    'appelez le 06 quatre-vingt-dix-neuf 34 56 78',
    '+32 470 12 34 56',
    '06, 12, 34, 56, 78',
    '06x12x34x56x78',
    '06=12=34=56=78',
    '06~12~34~56~78',
    '06 et 12 et 34 et 56 et 78',
    '06🎈12🎈34🎈56🎈78',
    '0️⃣6️⃣1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣',
    'mon numéro : 06 12 34 56 78',
    'réf 06 12 34 56 78',
    'n° 06, 12, 34, 56, 78',
    'lot 06, 12, 34, 56, 78',
    '06!12!34!56!78',
    '06?12?34?56?78',
    '06+12+34+56+78',
    '06 17 28 39 50',
    'Série 01 02 03 04 05, appelez le 01 42 68 53 00',
    '+33 1 42 68 53 00',
    'réf +33 1 42 68 53 00',
  ])('détecte « %s »', (text) => expect(containsPhone(text)).toBe(true));
});

describe('descriptions normales', () => {
  it.each([
    'Fabriqué entre 1965 et 1972, restauré en 2019.',
    'Dimensions 30 x 40 x 12 cm, poids 1,250 kg.',
    'Acheté le 01/02/1987, facture du 12.03.2004.',
    'Du 01/02/1987 12 30 exemplaires',
    'Édition limitée 0123/1000 de 1985 signée',
    'Tirage 012/500 1985',
    'Numéros 01, 02, 03, 04, 05 de la revue',
    'Numéros 06, 07, 08, 09, 10 de la revue',
    'Un disque live. Me contacter ici',
    'Album live fr 1972',
    'Album live com. rare',
    'Envoi par laposte fr, suivi inclus',
    'Lot 01 02 03 04 05 : cinq figurines',
    'Cartes 01 03 05 07 09',
    'Tomes 01 02 03 04 05 06 07 08 09 10',
    'Numéros 06, 12, 15, 22, 31 de la revue',
    'Timbres 0.10 0.20 0.30 0.40 0.50',
    'Timbres 0,10 0,20 0,30 0,40 0,50 et 1,00',
    'Référence 0123456789',
    'Téléphone à cadran 0 1 2 3 4 5 6 7 8 9',
    'Acheté chez Yahoo',
    'Acheté en 1998 chez Yahoo',
    'Belle montre. Chez Yahoo elle valait plus',
    'Cartes 06 12 18 24 30',
    'Montre Omega réf. 02 10 30 42 20',
    'Boîte de 0,5 x 12 x 30 x 40 cm',
    'Référence 4006381333931',
    'Lot de 10 cartes de 1998 1999 2000',
    'Échelle 1/43, modèle 1969, série 2000',
    'Prix 1 200 euros, frais 15 euros',
    'Vendu avec sa boîte. Très bon état.',
    'Vis à vis du point de vue de la patine, rien à dire',
    'Il a deux roues, trois phares et un moteur. Six places, dix vitres.',
    'Bought at Paris. Great point of interest.',
    'At this point it is a rare toy',
    'Look at the box. Common wear on the corners.',
    'Lot de 3 @ 5.50 euros',
    'Disque 45 tours, face A 3:25, face B 2:58',
    'Du 2024-01-12 au 2024-02-15',
    'Téléphone orange à cadran, livré gratuit',
  ])('accepte « %s »', (text) => expect(containsContactInfo(text)).toBe(false));
});

it.each([
  ['soixante-dix-huit', '78'],
  ['quatre-vingt-dix-neuf', '99'],
  ['quatre-vingt-un', '81'],
  ['soixante et onze', '71'],
  ['dix-sept', '17'],
  ['vingt et un', '21'],
])('convertit %s en %s', (words, digits) => expect(numberWordsToDigits(words).trim()).toBe(digits));

it('reste rapide sur un texte hostile de taille maximale', () => {
  const start = performance.now();
  for (const text of ['a'.repeat(5000), '0 '.repeat(2500), 'a at '.repeat(1000), '@.'.repeat(2500), '('.repeat(5000), 'a.a-'.repeat(1250), ' '.repeat(5000), '06.. '.repeat(1000), '0.10 '.repeat(1000), '0x'.repeat(2500), '~'.repeat(5000), '0 et '.repeat(1000)]) {
    containsContactInfo(text);
  }
  expect(performance.now() - start).toBeLessThan(1000);
});
