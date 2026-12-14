// Cloudflare Worker da Calculadora RTC.
// Os arquivos de public/ são servidos direto pelo Cloudflare (Static Assets).
// Este código só roda para /api/* e repassa as chamadas para a calculadora oficial da Receita,
// que roda num Cloudflare Container (ver container/Dockerfile) com a base de produção.
//
// Para desenvolvimento local sem Docker, defina API_ORIGIN (ex.: http://localhost:8080):
// aí o Worker repassa para essa URL em vez de usar o container.

import { DurableObject } from 'cloudflare:workers';

const PREFIXO_PERMITIDO = '/api/calculadora/';
const TAMANHO_MAXIMO = 1024 * 1024; // 1 MB por requisição
const CACHE_DADOS_ABERTOS = 6 * 60 * 60; // tabelas oficiais mudam pouco: 6 horas
const PORTA = 8080;
const ROTA_PRONTIDAO = '/api/calculadora/dados-abertos/versao';
const ESPERA_MAXIMA_MS = 4 * 60 * 1000; // partida a frio do Java
const OCIOSIDADE_MS = 30 * 60 * 1000; // desliga o container após 30 min sem uso

const json = (status, corpo, extra = {}) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });

// ------------------------------------------------------------------ container da calculadora
export class CalculadoraApi extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.partindo = undefined;
    const c = ctx.container;
    if (c?.running) {
      ctx.blockConcurrencyWhile(() => c.setInactivityTimeout(OCIOSIDADE_MS));
    }
  }

  async fetch(request) {
    try {
      // Requisições simultâneas compartilham a mesma partida.
      this.partindo ??= this.iniciarEAguardar().finally(() => { this.partindo = undefined; });
      await this.partindo;
    } catch (e) {
      console.error('container não ficou pronto', e);
      return json(503, {
        title: 'Calculadora iniciando',
        detail: 'A calculadora está ligando (leva alguns segundos após um período sem uso). Tente de novo em instantes.',
      }, { 'retry-after': '15' });
    }
    const url = new URL(request.url);
    const destino = new Request(`http://container${url.pathname}${url.search}`, request);
    return this.ctx.container.getTcpPort(PORTA).fetch(destino);
  }

  async iniciarEAguardar() {
    const c = this.ctx.container;
    if (!c.running) {
      c.start({
        image: c.images.base,
        instance: 'standard-1',
        enableInternet: false,
        env: { SPRING_PROFILES_ACTIVE: 'offline' },
      });
    }
    await c.setInactivityTimeout(OCIOSIDADE_MS);

    const porta = c.getTcpPort(PORTA);
    const limite = Date.now() + ESPERA_MAXIMA_MS;
    let ultimoErro;
    while (Date.now() < limite) {
      try {
        const r = await porta.fetch(`http://container${ROTA_PRONTIDAO}`, { signal: AbortSignal.timeout(2000) });
        await r.body?.cancel();
        if (r.ok) return;
        ultimoErro = new Error(`prontidão respondeu ${r.status}`);
      } catch (e) {
        ultimoErro = e;
      }
      await scheduler.wait(500);
    }
    throw new Error('a calculadora não respondeu a tempo', { cause: ultimoErro });
  }
}

// ------------------------------------------------------------------ repasse
async function repassar(request, env, url) {
  const cabecalhos = new Headers();
  for (const nome of ['content-type', 'accept', 'accept-language']) {
    const v = request.headers.get(nome);
    if (v) cabecalhos.set(nome, v);
  }
  const init = {
    method: request.method,
    headers: cabecalhos,
    body: request.method === 'POST' ? request.body : undefined,
  };
  const origem = (env.API_ORIGIN || '').replace(/\/+$/, '');
  if (origem) return fetch(origem + url.pathname + url.search, init);
  return env.API.getByName('calculadora').fetch(new Request(url, init));
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (!url.pathname.startsWith(PREFIXO_PERMITIDO)) {
      return json(404, { title: 'Não encontrado' });
    }
    if (request.method !== 'GET' && request.method !== 'POST') {
      return json(405, { title: 'Método não permitido' }, { allow: 'GET, POST' });
    }
    const tamanho = Number(request.headers.get('content-length') || 0);
    if (tamanho > TAMANHO_MAXIMO) {
      return json(413, { title: 'Requisição grande demais', detail: 'O limite é 1 MB.' });
    }

    // Limite por IP, para o site não ser usado como serviço de cálculo em massa.
    if (env.LIMITE) {
      const ip = request.headers.get('cf-connecting-ip') || 'sem-ip';
      const { success } = await env.LIMITE.limit({ key: ip });
      if (!success) {
        return json(429, {
          title: 'Muitas requisições',
          detail: 'Você fez muitas consultas em pouco tempo. Aguarde um minuto e tente de novo.',
        }, { 'retry-after': '60' });
      }
    }

    const ehVersao = url.pathname.endsWith('/dados-abertos/versao');
    const cacheavel = request.method === 'GET' && url.pathname.startsWith('/api/calculadora/dados-abertos/') && !ehVersao;
    const chave = new Request(url.toString(), { method: 'GET' });
    if (cacheavel) {
      const guardada = await caches.default.match(chave);
      if (guardada) return guardada;
    }

    let resposta;
    try {
      resposta = await repassar(request, env, url);
    } catch (e) {
      console.error('falha no repasse', e);
      return json(502, {
        title: 'Calculadora fora do ar',
        detail: 'Não consegui falar com a calculadora. Tente de novo em alguns minutos.',
      });
    }

    const saida = new Headers(resposta.headers);
    saida.delete('set-cookie');
    saida.set('cache-control', cacheavel && resposta.ok ? `public, max-age=${CACHE_DADOS_ABERTOS}` : 'no-store');
    const final = new Response(resposta.body, { status: resposta.status, headers: saida });
    if (cacheavel && resposta.ok) ctx.waitUntil(caches.default.put(chave, final.clone()));
    return final;
  },
};
