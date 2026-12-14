// Servidor da interface Web da Calculadora RTC.
// Serve a pasta ./public e repassa /api/* para a API oficial da Receita
// (calculadora-rtc-regime-regular), que roda em http://localhost:8080/api.
// Sem dependências: basta Node 18+.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORTA = Number(process.env.PORTA || 3000);
const API = new URL(process.env.API_URL || 'http://localhost:8080');
const PUBLICO = join(dirname(fileURLToPath(import.meta.url)), 'public');

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function repassar(req, res) {
  const destino = http.request(
    {
      hostname: API.hostname,
      port: API.port,
      path: req.url,
      method: req.method,
      headers: { ...req.headers, host: API.host },
    },
    (resp) => {
      res.writeHead(resp.statusCode, resp.headers);
      resp.pipe(res);
    },
  );
  destino.on('error', () => {
    if (res.headersSent) return res.end();
    res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      title: 'Calculadora fora do ar',
      detail: `Não consegui falar com a API em ${API.origin}. Ela está rodando?`,
    }));
  });
  req.pipe(destino);
}

async function servirArquivo(req, res) {
  const caminho = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const relativo = normalize(caminho === '/' ? '/index.html' : caminho).replace(/^([/\\])+/, '');
  const arquivo = join(PUBLICO, relativo);
  if (!arquivo.startsWith(PUBLICO)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const dados = await readFile(arquivo);
    res.writeHead(200, {
      'content-type': TIPOS[extname(arquivo)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(dados);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Não encontrado');
  }
}

http
  .createServer((req, res) => {
    if (req.url.startsWith('/api/')) return repassar(req, res);
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
    servirArquivo(req, res);
  })
  .listen(PORTA, '127.0.0.1', () => {
    console.log(`Interface: http://localhost:${PORTA}`);
    console.log(`API da Receita: ${API.origin}/api`);
  });
