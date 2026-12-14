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

// ------------------------------------------------------------------ reportar erro → issue no GitHub
// Precisa do segredo GITHUB_TOKEN (token fine-grained só com Issues: leitura e escrita no repositório
// GITHUB_REPO). O texto vem de qualquer visitante: vai para a issue como citação, sem menções (@).
const limpar = (t, max) => String(t ?? '').replace(/\r/g, '').slice(0, max).trim();
const semMencao = (t) => t.replace(/@/g, '@​');
const citar = (t) => semMencao(t).split('\n').map((l) => `> ${l}`).join('\n');

async function reportarErro(request, env) {
  if (request.method !== 'POST') return json(405, { title: 'Método não permitido' }, { allow: 'POST' });
  if (Number(request.headers.get('content-length') || 0) > 32 * 1024) {
    return json(413, { title: 'Reporte grande demais' });
  }
  const origem = request.headers.get('origin');
  if (origem && origem !== new URL(request.url).origin) return json(403, { title: 'Origem não permitida' });

  if (env.LIMITE_REPORTES) {
    const ip = request.headers.get('cf-connecting-ip') || 'sem-ip';
    const { success } = await env.LIMITE_REPORTES.limit({ key: ip });
    if (!success) {
      return json(429, { title: 'Muitos reportes', detail: 'Aguarde um minuto antes de enviar outro reporte.' }, { 'retry-after': '60' });
    }
  }

  let dados;
  try { dados = await request.json(); } catch { return json(400, { title: 'Reporte inválido' }); }
  if (dados?.site) return json(200, { ok: true }); // campo-isca preenchido: robô
  const descricao = limpar(dados?.descricao, 3000);
  if (descricao.length < 10) return json(400, { title: 'Descreva o erro', detail: 'A descrição está vazia ou curta demais.' });
  const ferramenta = limpar(dados?.ferramenta, 60) || 'Outro';
  const nome = limpar(dados?.nome, 80);
  const contexto = dados?.contexto && typeof dados.contexto === 'object'
    ? semMencao(JSON.stringify(dados.contexto, null, 2).slice(0, 4000)).replace(/```/g, "'''")
    : null;

  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) {
    return json(503, { title: 'Reporte indisponível', detail: 'O envio de reportes ainda não foi configurado.' });
  }

  const primeiraLinha = descricao.split('\n')[0].slice(0, 70);
  const titulo = `[Site] ${ferramenta}: ${primeiraLinha}${descricao.length > primeiraLinha.length ? '…' : ''}`;
  const corpo = [
    `**Ferramenta:** ${semMencao(ferramenta)}`,
    nome ? `**Reportado por:** ${semMencao(nome)}` : '**Reportado por:** (não informado)',
    `**Quando:** ${new Date().toISOString()}`,
    '',
    '**Descrição**',
    '',
    citar(descricao),
    ...(contexto ? ['', '<details><summary>Contexto técnico</summary>', '', '```json', contexto, '```', '', '</details>'] : []),
    '',
    '_Enviado pelo botão "Reportar erro" de calculadora.vitorthomazalves.com.br._',
  ].join('\n');

  let resp;
  try {
    resp = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/issues`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.GITHUB_TOKEN.trim()}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'calc-rt-worker',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ title: titulo, body: corpo, labels: ['reportado-pelo-site'] }),
    });
  } catch (e) {
    console.error('github indisponível', e);
    return json(502, { title: 'GitHub indisponível', detail: 'Tente de novo em alguns minutos.' });
  }
  if (!resp.ok) {
    console.error('github recusou a issue', resp.status, await resp.text());
    return json(502, { title: 'Não consegui criar a issue', detail: 'Tente de novo em alguns minutos.' });
  }
  const issue = await resp.json();
  return json(201, { ok: true, numero: issue.number, url: issue.html_url });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/api/reportar') return reportarErro(request, env);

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
