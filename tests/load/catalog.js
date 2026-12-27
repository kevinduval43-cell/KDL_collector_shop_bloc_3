// Test de charge du catalogue public, exécuté dans le cluster.
// Scénario "capacite" : appelle catalog directement, sans la limite de débit de Traefik,
// pour mesurer le service et déclencher le HPA.
// Limite de débit de l'application (300 requêtes par minute et par adresse) : elle reste
// active. Chaque requête directe annonce un visiteur parmi 5 000 adresses (X-Forwarded-For),
// comme le ferait un trafic public. Ce n'est possible que depuis l'intérieur du cluster,
// réservé par NetworkPolicy ; Traefik remplace cet en-tête pour le trafic extérieur.
// Scénario "bout_en_bout" : passe par Traefik en HTTPS, sous la limite de débit (50 req/s).
import http from 'k6/http';
import { check } from 'k6';

export const options = {
  hosts: { 'collector.localhost': __ENV.TRAEFIK_IP },
  scenarios: {
    capacite: {
      executor: 'ramping-arrival-rate',
      startRate: 20,
      timeUnit: '1s',
      preAllocatedVUs: 50,
      maxVUs: 200,
      stages: [
        { duration: '30s', target: 100 },
        { duration: '30s', target: 300 },
        { duration: '60s', target: 300 },
        { duration: '20s', target: 0 },
      ],
      exec: 'direct',
    },
    bout_en_bout: { executor: 'constant-arrival-rate', rate: 10, timeUnit: '1s', duration: '140s', preAllocatedVUs: 10, exec: 'edge' },
  },
  thresholds: {
    'http_req_duration{scenario:capacite}': ['p(95)<500'],
    'http_req_duration{scenario:bout_en_bout}': ['p(95)<500'],
    http_req_failed: ['rate<0.01'],
    dropped_iterations: ['count<100'],
  },
};

function get(url, params) {
  check(http.get(url, params), { 'statut 200': (r) => r.status === 200 });
}

function visitor() {
  const n = Math.floor(Math.random() * 5000);
  return { headers: { 'X-Forwarded-For': `10.200.${Math.floor(n / 250)}.${(n % 250) + 1}` } };
}

export function direct() {
  get(`http://catalog:3000/api/${Math.random() < 0.2 ? 'categories' : 'articles'}`, visitor());
}

export function edge() {
  get('https://collector.localhost/api/articles');
}
