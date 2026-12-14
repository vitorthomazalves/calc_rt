// Cloudflare Worker da Calculadora RTC.
// Os arquivos de public/ são servidos direto pelo Cloudflare (Static Assets).
// Este código só roda para /api/* e repassa as chamadas para a calculadora oficial da Receita,
// que roda com a base de produção na VPS (ver vps/ e container/Dockerfile), em API_ORIGIN.
// A VPS só aceita chamadas com o cabeçalho X-Calc-Chave (segredo CALC_CHAVE do Worker).

const PREFIXO_PERMITIDO = '/api/calculadora/';
const TAMANHO_MAXIMO = 1024 * 1024; // 1 MB por requisição
const CACHE_DADOS_ABERTOS = 6 * 60 * 60; // tabelas oficiais mudam pouco: 6 horas

const json = (status, corpo, extra = {}) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });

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
  if (env.CALC_CHAVE) cabecalhos.set('x-calc-chave', env.CALC_CHAVE);
  cabecalhos.set('user-agent', 'calc-rt-worker/1.0');
  const origem = (env.API_ORIGIN || '').replace(/\/+$/, '');
  if (!origem) throw new Error('API_ORIGIN não configurado');
  return fetch(origem + url.pathname + url.search, init);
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
