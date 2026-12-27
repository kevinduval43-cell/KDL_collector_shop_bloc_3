// Test de charge du catalogue public, exécuté dans le cluster.
// Scénario "capacite" : appelle catalog directement, sans la limite de débit de Traefik,
// pour mesurer le service et déclencher le HPA.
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

function get(url) {
  check(http.get(url), { 'statut 200': (r) => r.status === 200 });
}

export function direct() {
  get(`http://catalog:3000/api/${Math.random() < 0.2 ? 'categories' : 'articles'}`);
}

export function edge() {
  get('https://collector.localhost/api/articles');
}
