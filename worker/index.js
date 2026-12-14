// Cloudflare Worker da Calculadora RTC.
// Os arquivos de public/ são servidos direto pelo Cloudflare (Static Assets).
// Este código só roda para /api/* e repassa as chamadas para a API oficial online da Receita
// (ou para outra instância da calculadora, se API_ORIGIN for trocado no wrangler.jsonc).

const PREFIXO_PERMITIDO = '/api/calculadora/';
const TAMANHO_MAXIMO = 1024 * 1024; // 1 MB por requisição
const CACHE_DADOS_ABERTOS = 6 * 60 * 60; // tabelas oficiais mudam pouco: 6 horas

const json = (status, corpo, extra = {}) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });

export default {
  async fetch(request, env) {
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

    // Limite por IP, para não sobrecarregar o serviço da Receita a partir deste site.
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

    const origem = (env.API_ORIGIN || '').replace(/\/+$/, '');
    if (!origem) return json(500, { title: 'API_ORIGIN não configurado' });
    const destino = origem + url.pathname + url.search;

    const cabecalhos = new Headers();
    for (const nome of ['content-type', 'accept', 'accept-language']) {
      const v = request.headers.get(nome);
      if (v) cabecalhos.set(nome, v);
    }
    cabecalhos.set('user-agent', 'calc-rt-proxy/1.0');

    const ehDadosAbertos = request.method === 'GET' && url.pathname.startsWith('/api/calculadora/dados-abertos/');
    const ehVersao = url.pathname.endsWith('/dados-abertos/versao');

    let resposta;
    try {
      resposta = await fetch(destino, {
        method: request.method,
        headers: cabecalhos,
        body: request.method === 'POST' ? request.body : undefined,
        redirect: 'follow',
        cf: ehDadosAbertos && !ehVersao ? { cacheEverything: true, cacheTtl: CACHE_DADOS_ABERTOS } : undefined,
      });
    } catch (e) {
      return json(502, {
        title: 'Calculadora fora do ar',
        detail: 'Não consegui falar com a API da calculadora. Tente de novo em alguns minutos.',
      });
    }

    const saida = new Headers(resposta.headers);
    saida.delete('set-cookie');
    saida.set('cache-control', ehDadosAbertos && !ehVersao ? `public, max-age=${CACHE_DADOS_ABERTOS}` : 'no-store');
    return new Response(resposta.body, { status: resposta.status, headers: saida });
  },
};
