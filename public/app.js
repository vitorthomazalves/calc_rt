// Interface da Calculadora RTC (CBS, IBS e IS).
// Fala com a API oficial da Receita via /api/calculadora (repassada pelo server.mjs).

const API = '/api/calculadora';
const DADOS = `${API}/dados-abertos`;

const $ = (sel, raiz = document) => raiz.querySelector(sel);
const $$ = (sel, raiz = document) => [...raiz.querySelectorAll(sel)];

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const pct = (v) => (v == null || v === '' ? '—' : `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`);
const moeda = (v) => (v == null || v === '' ? '—' : brl.format(Number(v)));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hoje = () => new Date().toLocaleDateString('sv-SE'); // AAAA-MM-DD no fuso local

// ------------------------------------------------------------------ API
let ultimoErro = null; // vai no reporte de erro, se a pessoa permitir
async function chamar(caminho, opcoes = {}) {
  const resp = await fetch(caminho, opcoes);
  const tipo = resp.headers.get('content-type') || '';
  const corpo = tipo.includes('json') ? await resp.json().catch(() => null) : await resp.text();
  if (!resp.ok) {
    const erro = new Error(mensagemErro(corpo, resp.status));
    ultimoErro = { quando: new Date().toISOString(), caminho: String(caminho).split('?')[0], status: resp.status, mensagem: erro.message.slice(0, 400) };
    erro.status = resp.status;
    erro.corpo = corpo;
    throw erro;
  }
  return { corpo, resp };
}

function mensagemErro(corpo, status) {
  if (corpo && typeof corpo === 'object') {
    const partes = [corpo.title, corpo.detail].filter(Boolean);
    if (Array.isArray(corpo.errors) && corpo.errors.length) {
      partes.push(corpo.errors.map((e) => e.detail || e.title || e.message).filter(Boolean).join(' · '));
    }
    if (partes.length) return partes.join(': ');
  }
  if (status === 404) return 'Nada encontrado para os dados informados.';
  return typeof corpo === 'string' && corpo.trim() ? corpo.slice(0, 300) : `Erro HTTP ${status}`;
}

const cache = new Map();
async function buscarCache(url) {
  if (!cache.has(url)) {
    cache.set(url, chamar(url).then((r) => r.corpo).catch((e) => { cache.delete(url); throw e; }));
  }
  return cache.get(url);
}

// ------------------------------------------------------------------ abas
$$('.aba').forEach((b) => b.addEventListener('click', () => {
  $$('.aba').forEach((x) => x.classList.toggle('ativa', x === b));
  $$('.painel').forEach((p) => p.classList.toggle('ativo', p.id === `aba-${b.dataset.aba}`));
}));

// ------------------------------------------------------------------ status da API
async function verificarStatus() {
  const el = $('#status');
  try {
    const { corpo } = await chamar(`${DADOS}/versao`);
    const v = Array.isArray(corpo) ? corpo[0] : corpo;
    const versaoApp = v?.versaoApp || v?.versao || v?.versaoAplicacao;
    const versaoDb = v?.versaoDb || v?.versaoBaseDados || v?.versaoBanco;
    el.className = 'status status-ok';
    $('#status-texto').textContent = ['API no ar', versaoApp && `v${versaoApp}`, versaoDb && `base ${versaoDb}`].filter(Boolean).join(' · ');
  } catch (e) {
    el.className = 'status status-erro';
    $('#status-texto').textContent = e.status === 502 ? 'API da Receita fora do ar' : 'API com problema';
    el.title = e.message;
  }
}

// ------------------------------------------------------------------ operação: UF, município, data
const elData = $('#op-data');
const elUf = $('#op-uf');
const elMun = $('#op-municipio');

async function carregarUfs() {
  try {
    const ufs = await buscarCache(`${DADOS}/ufs`);
    ufs.sort((a, b) => a.sigla.localeCompare(b.sigla));
    elUf.innerHTML = '<option value="">Selecione</option>' +
      ufs.map((u) => `<option value="${esc(u.sigla)}">${esc(u.sigla)} · ${esc(u.nome)}</option>`).join('');
  } catch (e) {
    elUf.innerHTML = '<option value="">Erro ao carregar UFs</option>';
  }
}

async function carregarMunicipios(uf, selecionar) {
  elMun.disabled = true;
  if (!uf) { elMun.innerHTML = '<option value="">Escolha a UF</option>'; return; }
  elMun.innerHTML = '<option value="">Carregando…</option>';
  try {
    const muns = await buscarCache(`${DADOS}/ufs/municipios?siglaUf=${encodeURIComponent(uf)}`);
    muns.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    elMun.innerHTML = '<option value="">Selecione</option>' +
      muns.map((m) => `<option value="${m.codigo}">${esc(m.nome)} (${m.codigo})</option>`).join('');
    elMun.disabled = false;
    if (selecionar) elMun.value = String(selecionar);
  } catch (e) {
    elMun.innerHTML = '<option value="">Erro ao carregar municípios</option>';
  }
  if (!exigeAliquotas()) atualizarAliquotas();
}
elUf.addEventListener('change', () => carregarMunicipios(elUf.value));

// A partir de 2027 as alíquotas nominais são obrigatórias; antes disso, proibidas.
function exigeAliquotas() {
  return Number((elData.value || hoje()).slice(0, 4)) >= 2027;
}
// Valores digitados para 2027+ ficam guardados enquanto a data estiver em 2026.
const aliqDigitadas = { cbs: '8.8', ibsuf: '0.05', ibsmun: '0.05' };
let aliqEmUso2026 = false;
let aliqSeq = 0;
async function atualizarAliquotas() {
  const usar = exigeAliquotas();
  const campos = { cbs: $('#aliq-cbs'), ibsuf: $('#aliq-ibsuf'), ibsmun: $('#aliq-ibsmun') };
  $('#bloco-aliquotas').classList.toggle('desligado', !usar);
  Object.values(campos).forEach((i) => { i.disabled = !usar; });
  const aviso = $('#aliquotas-aviso');
  if (usar) {
    if (aliqEmUso2026) Object.entries(campos).forEach(([k, i]) => { i.value = aliqDigitadas[k]; });
    aliqEmUso2026 = false;
    aviso.textContent = 'Obrigatórias a partir de 2027. Valores de exemplo: confira as alíquotas vigentes. O resultado sai como cálculo simulado.';
    return;
  }
  if (!aliqEmUso2026) Object.entries(campos).forEach(([k, i]) => { aliqDigitadas[k] = i.value; });
  aliqEmUso2026 = true;
  // Em 2026 a API usa as alíquotas de referência da base oficial: mostramos quais são.
  const seq = ++aliqSeq;
  const data = dataRef();
  const mun = elMun.value;
  const uf = mun ? mun.slice(0, 2) : '';
  Object.values(campos).forEach((i) => { i.value = ''; i.placeholder = '…'; });
  aviso.textContent = 'Em 2026 a calculadora aplica as alíquotas de referência da base oficial (mostradas abaixo); não é possível alterá-las.';
  const pegar = async (url) => { try { return (await buscarCache(url)).aliquotaReferencia; } catch { return null; } };
  const [cbs, ibsuf, ibsmun] = await Promise.all([
    pegar(`${DADOS}/aliquota-uniao?data=${data}`),
    uf ? pegar(`${DADOS}/aliquota-uf?codigoUf=${uf}&data=${data}`) : null,
    mun ? pegar(`${DADOS}/aliquota-municipio?codigoMunicipio=${mun}&data=${data}`) : null,
  ]);
  if (seq !== aliqSeq || exigeAliquotas()) return;
  campos.cbs.value = cbs ?? '';
  campos.ibsuf.value = ibsuf ?? '';
  campos.ibsmun.value = ibsmun ?? '';
  Object.values(campos).forEach((i) => { i.placeholder = i.value === '' ? 'escolha UF e município' : ''; });
}
elData.addEventListener('change', () => {
  atualizarAliquotas();
  $$('.item').forEach((it) => carregarCsts(it));
});
elMun.addEventListener('change', () => { if (!exigeAliquotas()) atualizarAliquotas(); });

// ------------------------------------------------------------------ CST e classificações
function dataRef() { return elData.value || hoje(); }

async function cstsCbsIbs() {
  return buscarCache(`${DADOS}/situacoes-tributarias/cbs-ibs?data=${dataRef()}`);
}
async function cstsIs() {
  return buscarCache(`${DADOS}/situacoes-tributarias/imposto-seletivo?data=${dataRef()}`);
}

function opcoesCst(lista, atual) {
  return '<option value="">—</option>' + lista.map((c) =>
    `<option value="${esc(c.codigo)}" ${c.codigo === atual ? 'selected' : ''} title="${esc(c.descricao)}">${esc(c.codigo)} · ${esc(curto(c.descricao, 40))}</option>`).join('');
}
function opcoesClass(lista, atual) {
  return '<option value="">—</option>' + (lista || []).map((c) =>
    `<option value="${esc(c.codigo)}" ${c.codigo === atual ? 'selected' : ''} title="${esc(c.descricao)}">${esc(c.codigo)} · ${esc(curto(c.descricao, 90))}</option>`).join('');
}
function curto(s, n) { s = String(s ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; }

async function carregarCsts(item, valores = {}) {
  const selCst = $('.f-cst', item);
  const selClass = $('.f-class', item);
  const cstAtual = valores.cst ?? selCst.value;
  const classAtual = valores.cClassTrib ?? selClass.value;
  try {
    const csts = await cstsCbsIbs();
    selCst.innerHTML = opcoesCst(csts, cstAtual);
    const preencherClass = (cls) => {
      const cst = csts.find((c) => c.codigo === selCst.value);
      selClass.innerHTML = opcoesClass(cst?.classificacoesTributarias, cls);
    };
    preencherClass(classAtual);
    selCst.onchange = () => preencherClass();
  } catch (e) {
    selCst.innerHTML = '<option value="">Erro</option>';
  }

  const selIsCst = $('.f-is-cst', item);
  const selIsClass = $('.f-is-class', item);
  const isCstAtual = valores.isCst ?? selIsCst.value;
  const isClassAtual = valores.isClass ?? selIsClass.value;
  try {
    const csts = await cstsIs();
    selIsCst.innerHTML = opcoesCst(csts, isCstAtual);
    const preencher = async (cls) => {
      const cst = selIsCst.value;
      if (!cst) { selIsClass.innerHTML = opcoesClass([], ''); return; }
      selIsClass.innerHTML = '<option value="">Carregando…</option>';
      try {
        const lista = await buscarCache(`${DADOS}/classificacoes-tributarias/imposto-seletivo/${encodeURIComponent(cst)}?data=${dataRef()}`);
        selIsClass.innerHTML = opcoesClass(lista, cls);
      } catch {
        selIsClass.innerHTML = '<option value="">Nenhuma classificação</option>';
      }
    };
    await preencher(isClassAtual);
    selIsCst.onchange = () => preencher();
  } catch {
    selIsCst.innerHTML = '<option value="">Indisponível</option>';
  }
}

// ------------------------------------------------------------------ itens
const lista = $('#lista-itens');

function renumerar() {
  $$('.item', lista).forEach((it, i) => { $('.item-num', it).textContent = `Item ${i + 1}`; });
}

function definirTipo(item, tipo) {
  item.dataset.tipo = tipo;
  $$('.seg-btn', item).forEach((b) => b.classList.toggle('ativo', b.dataset.tipo === tipo));
  const lbl = $('.lbl-codigo', item);
  lbl.firstChild.textContent = tipo === 'ncm' ? 'NCM' : 'NBS';
  $('.f-codigo', item).placeholder = tipo === 'ncm' ? '8 dígitos' : '9 dígitos';
  $('.f-codigo-desc', item).textContent = '';
}

async function descreverCodigo(item) {
  const input = $('.f-codigo', item);
  const desc = $('.f-codigo-desc', item);
  const codigo = input.value.replace(/\D/g, '');
  input.value = codigo;
  desc.className = 'f-codigo-desc';
  if (!codigo) { desc.textContent = ''; return; }
  const tipo = item.dataset.tipo;
  desc.textContent = 'Consultando…';
  try {
    const r = await buscarCache(`${DADOS}/${tipo}?${tipo}=${codigo}&data=${dataRef()}`);
    const texto = r.descricao || r.subitem || r.item || r.subposicao || r.posicao || r.capitulo || 'Código encontrado';
    desc.textContent = curto(texto, 80);
    desc.title = [r.capitulo, r.posicao, r.subposicao, r.item, r.subitem].filter(Boolean).join(' › ');
    if (tipo === 'ncm' && r.tributadoPeloImpostoSeletivo) {
      desc.textContent += ' · sujeito ao IS';
      const det = $('details.is', item);
      det.open = true;
      if (r.aliquotaAdValorem != null && !$('.f-is-adval', item).value) $('.f-is-adval', item).value = r.aliquotaAdValorem;
    }
  } catch (e) {
    desc.textContent = e.status === 404 ? 'Código não encontrado' : 'Não foi possível consultar';
    desc.classList.add('erro');
  }
}

function adicionarItem(v = {}) {
  const item = $('#tpl-item').content.firstElementChild.cloneNode(true);
  lista.append(item);
  definirTipo(item, v.nbs ? 'nbs' : 'ncm');
  $('.f-codigo', item).value = v.nbs || v.ncm || '';
  $('.f-base', item).value = v.baseCalculo ?? '';
  $('.f-qtd', item).value = v.quantidade ?? '';
  $('.f-un', item).value = v.unidade ?? '';
  const is = v.impostoSeletivo;
  if (is) {
    $('details.is', item).open = true;
    $('.f-is-base', item).value = is.baseCalculo ?? '';
    $('.f-is-inf', item).value = is.impostoInformado ?? '';
    $('.f-is-adval', item).value = v.aliquotasNominais?.impostoSeletivo?.adValorem ?? '';
    $('.f-is-adrem', item).value = v.aliquotasNominais?.impostoSeletivo?.adRem ?? '';
  }

  $$('.seg-btn', item).forEach((b) => b.addEventListener('click', () => {
    definirTipo(item, b.dataset.tipo);
    $('.f-codigo', item).value = '';
  }));
  $('.f-codigo', item).addEventListener('change', () => descreverCodigo(item));
  $('.btn-remover', item).addEventListener('click', () => {
    if ($$('.item', lista).length === 1) return;
    item.remove();
    renumerar();
  });

  renumerar();
  carregarCsts(item, { cst: v.cst, cClassTrib: v.cClassTrib, isCst: is?.cst, isClass: is?.cClassTrib });
  if ($('.f-codigo', item).value) descreverCodigo(item);
  return item;
}

$('#btn-add-item').addEventListener('click', () => {
  const novo = adicionarItem();
  $('.f-codigo', novo).focus();
});

// ------------------------------------------------------------------ monta a requisição
const num = (el) => (el.value === '' ? undefined : Number(el.value));

function montarOperacao() {
  const usarAliq = exigeAliquotas();
  const aliq = {
    cbs: num($('#aliq-cbs')),
    ibsEstadual: num($('#aliq-ibsuf')),
    ibsMunicipal: num($('#aliq-ibsmun')),
  };
  const itens = $$('.item', lista).map((it, i) => {
    const tipo = it.dataset.tipo;
    const item = {
      numero: i + 1,
      [tipo]: $('.f-codigo', it).value.trim(),
      cst: $('.f-cst', it).value,
      cClassTrib: $('.f-class', it).value,
      baseCalculo: num($('.f-base', it)),
      quantidade: num($('.f-qtd', it)),
      unidade: $('.f-un', it).value.trim().toUpperCase() || undefined,
    };
    const isCst = $('.f-is-cst', it).value;
    if (isCst) {
      item.impostoSeletivo = {
        cst: isCst,
        cClassTrib: $('.f-is-class', it).value,
        baseCalculo: num($('.f-is-base', it)),
        quantidade: item.quantidade,
        unidade: item.unidade,
        impostoInformado: num($('.f-is-inf', it)),
      };
    }
    if (usarAliq) {
      item.aliquotasNominais = { ...aliq };
      const adValorem = num($('.f-is-adval', it));
      const adRem = num($('.f-is-adrem', it));
      if (isCst && (adValorem != null || adRem != null)) {
        item.aliquotasNominais.impostoSeletivo = { adValorem, adRem };
      }
    }
    return item;
  });
  return {
    id: crypto.randomUUID().replace(/-/g, ''),
    versao: '1.0.0',
    dhFatoGerador: `${dataRef()}T12:00:00-03:00`,
    municipio: Number(elMun.value) || undefined,
    uf: elUf.value || undefined,
    itens,
  };
}

// ------------------------------------------------------------------ cálculo
const resultado = $('#resultado');
let ultimaOperacao = null;

$('#form-operacao').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const op = montarOperacao();
  ultimaOperacao = op;
  const btn = $('#btn-calcular');
  btn.disabled = true;
  btn.textContent = 'Calculando…';
  resultado.hidden = false;
  resultado.innerHTML = '<div class="carregando">Calculando na API da Receita…</div>';
  try {
    const { corpo, resp } = await chamar(`${API}/observabilidade/regime-geral`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(op),
    });
    mostrarResultado(corpo, op, resp.headers.get('x-warning-dados-simulados'));
  } catch (e) {
    resultado.innerHTML = `<div class="aviso erro"><strong>Não foi possível calcular.</strong> ${esc(e.message)}</div>`;
    if (e.corpo) resultado.innerHTML += `<button class="btn-sec" id="btn-ver-erro">Ver resposta completa</button>`;
    $('#btn-ver-erro')?.addEventListener('click', () => abrirDialogo('Resposta da API', JSON.stringify(e.corpo, null, 2), 'erro.json'));
  } finally {
    btn.disabled = false;
    btn.textContent = 'Calcular tributos';
  }
  resultado.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

const ESTADOS = {
  CALCULADO: ['Calculado', 'selo-ok'],
  CALCULO_SIMULADO: ['Cálculo simulado', 'selo-sim'],
  INCONSISTENCIA_ENTRADA: ['Inconsistência na entrada', 'selo-erro'],
  NAO_IMPLEMENTADO: ['Não implementado', 'selo-alerta'],
  FALHA_TECNICA: ['Falha técnica', 'selo-erro'],
};

function mostrarResultado(r, op, avisoSimulado) {
  const tot = r?.total?.tribCalc || {};
  const t = tot.IBSCBSTot || {};
  const vIS = Number(tot.ISTot?.vIS || 0);
  const vCBS = Number(t.gCBS?.vCBS || 0);
  const vIBS = Number(t.gIBS?.vIBS || 0);
  const vIBSUF = t.gIBS?.gIBSUF?.vIBSUF;
  const vIBSMun = t.gIBS?.gIBSMun?.vIBSMun;
  const objetos = r?.objetos || [];
  const comErro = objetos.filter((o) => o.erros?.length || !['CALCULADO', 'CALCULO_SIMULADO'].includes(o.estadoItem));

  let html = '';
  if (avisoSimulado) html += `<div class="aviso"><strong>Cálculo simulado.</strong> Foram usadas as alíquotas informadas por você, não as da base oficial (aviso da API: ${esc(avisoSimulado)}).</div>`;
  if (comErro.length) {
    html += `<div class="aviso alerta">${comErro.length} de ${objetos.length} item(ns) não foram calculados. Os totais somam só os itens calculados.</div>`;
  }

  html += `<div class="resumo">
    <div class="kpi"><span>Base CBS/IBS</span><strong>${moeda(t.vBCIBSCBS)}</strong></div>
    <div class="kpi"><span>CBS</span><strong>${moeda(vCBS)}</strong><small>federal</small></div>
    <div class="kpi"><span>IBS</span><strong>${moeda(vIBS)}</strong><small>${vIBSUF != null ? `UF ${moeda(vIBSUF)} · Mun ${moeda(vIBSMun)}` : 'estadual + municipal'}</small></div>
    <div class="kpi"><span>Imposto Seletivo</span><strong>${moeda(vIS)}</strong></div>
    <div class="kpi destaque"><span>Total de tributos</span><strong>${moeda(vCBS + vIBS + vIS)}</strong></div>
  </div>`;

  html += objetos.map((o) => cartaoItem(o, op.itens[o.nObj - 1])).join('');

  html += `<div class="barra-acao">
    <button class="btn-sec" id="btn-resp-json">Ver JSON da resposta</button>
    <button class="btn-sec" id="btn-xml" ${comErro.length ? 'disabled title="Corrija os itens com erro para gerar o XML"' : ''}>Gerar XML do grupo (NF-e)</button>
  </div>`;

  resultado.innerHTML = html;
  $('#btn-resp-json').addEventListener('click', () => abrirDialogo('Resposta da API', JSON.stringify(r, null, 2), 'resposta.json'));
  $('#btn-xml').addEventListener('click', () => gerarXml(op));
}

function cartaoItem(o, entrada) {
  const [rotulo, classe] = ESTADOS[o.estadoItem] || [o.estadoItem || '—', 'selo-alerta'];
  const codigo = entrada?.ncm ? `NCM ${entrada.ncm}` : entrada?.nbs ? `NBS ${entrada.nbs}` : '';
  let corpo = '';

  if (o.erros?.length) {
    corpo += `<ul class="erros-lista">${o.erros.map((e) => `<li><strong>${esc(e.code)} · ${esc(e.title)}</strong><br>${esc(e.detail)}${e.pointer ? ` <code>${esc(e.pointer)}</code>` : ''}</li>`).join('')}</ul>`;
  }

  const trib = o.tribCalc || {};
  const linhas = [];
  const memorias = [];
  if (trib.IS) {
    const is = trib.IS;
    linhas.push(['Imposto Seletivo', is.vBCIS, is.pIS ?? is.pISEspec, null, is.vIS]);
    if (is.memoriaCalculo) memorias.push(['Imposto Seletivo', is.memoriaCalculo]);
  }
  const ib = trib.IBSCBS;
  if (ib) {
    const g = ib.gIBSCBS || {};
    const red = (x) => (x?.gRed ? `${pct(x.gRed.pRedAliq)} → ${pct(x.gRed.pAliqEfet)}` : null);
    if (g.gCBS) linhas.push(['CBS', g.vBC, g.gCBS.pCBS, red(g.gCBS), g.gCBS.vCBS]);
    if (g.gIBSUF) linhas.push(['IBS estadual', g.vBC, g.gIBSUF.pIBSUF, red(g.gIBSUF), g.gIBSUF.vIBSUF]);
    if (g.gIBSMun) linhas.push(['IBS municipal', g.vBC, g.gIBSMun.pIBSMun, red(g.gIBSMun), g.gIBSMun.vIBSMun]);
    if (ib.memoriaCalculo) memorias.push(['CBS/IBS', ib.memoriaCalculo]);
    if (g.memoriaCalculo) memorias.push(['CBS/IBS', g.memoriaCalculo]);
  }
  if (o.memoriaCalculo) memorias.push(['Item', o.memoriaCalculo]);

  if (linhas.length) {
    const total = linhas.reduce((s, l) => s + Number(l[4] || 0), 0);
    corpo += `<table>
      <thead><tr><th>Tributo</th><th class="num">Base</th><th class="num">Alíquota</th><th class="num">Redução → efetiva</th><th class="num">Valor</th></tr></thead>
      <tbody>${linhas.map(([n, b, a, r, v]) => `<tr><td>${n}</td><td class="num">${moeda(b)}</td><td class="num">${pct(a)}</td><td class="num">${r ?? '—'}</td><td class="num">${moeda(v)}</td></tr>`).join('')}
      <tr class="total"><td colspan="4">Total do item</td><td class="num">${moeda(total)}</td></tr></tbody>
    </table>`;
  }
  const NOMES_MEM = { cbs: 'CBS', ibsUF: 'IBS estadual', ibsMun: 'IBS municipal', is: 'Imposto Seletivo' };
  memorias.forEach(([t, m]) => {
    const texto = typeof m === 'string' ? m
      : Object.entries(m).map(([k, v]) => `■ ${NOMES_MEM[k] || k}\n${typeof v === 'string' ? v : JSON.stringify(v, null, 2)}`).join('\n\n');
    corpo += `<details class="memoria"><summary>Memória de cálculo · ${t}</summary><pre>${esc(texto)}</pre></details>`;
  });
  if (!corpo) corpo = '<p class="dica">Sem valores calculados para este item.</p>';

  const classTrib = ib?.cClassTrib || entrada?.cClassTrib;
  return `<div class="cartao res-item">
    <div class="res-item-topo">
      <h3>Item ${o.nObj}</h3>
      <span class="selo ${classe}">${rotulo}</span>
      <span class="sub">${esc(codigo)}${classTrib ? ` · CST ${esc(ib?.CST || entrada?.cst)} · cClassTrib ${esc(classTrib)}` : ''}</span>
    </div>
    ${corpo}
  </div>`;
}

async function gerarXml(op) {
  const btn = $('#btn-xml');
  btn.disabled = true;
  btn.textContent = 'Gerando XML…';
  try {
    const { corpo: calc } = await chamar(`${API}/regime-geral`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(op),
    });
    const { corpo: xml } = await chamar(`${API}/xml/generate?tipo=nfe`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(calc),
    });
    const texto = typeof xml === 'string' ? xml : JSON.stringify(xml, null, 2);
    let validacao = '';
    try {
      await chamar(`${API}/xml/validate?tipo=nfe&subtipo=grupo`, {
        method: 'POST', headers: { 'content-type': 'application/xml' }, body: texto,
      });
      validacao = '✔ Válido contra o XSD da NF-e';
    } catch (e) {
      validacao = `✘ Inválido contra o XSD: ${e.message}`;
    }
    abrirDialogo(`XML do grupo de tributação · ${validacao}`, texto, 'grupo-tributacao.xml');
  } catch (e) {
    abrirDialogo('Não foi possível gerar o XML', e.corpo ? JSON.stringify(e.corpo, null, 2) : e.message, 'erro.json');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Gerar XML do grupo (NF-e)';
  }
}

// ------------------------------------------------------------------ diálogo
const dlg = $('#dlg');
let dlgArquivo = 'dados.txt';
function abrirDialogo(titulo, conteudo, arquivo) {
  $('#dlg-titulo').textContent = titulo;
  $('#dlg-conteudo').textContent = conteudo;
  dlgArquivo = arquivo;
  dlg.showModal();
}
$('#dlg-fechar').addEventListener('click', () => dlg.close());
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
$('#dlg-copiar').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('#dlg-conteudo').textContent);
  $('#dlg-copiar').textContent = 'Copiado!';
  setTimeout(() => { $('#dlg-copiar').textContent = 'Copiar'; }, 1500);
});
$('#dlg-baixar').addEventListener('click', () => {
  const blob = new Blob([$('#dlg-conteudo').textContent], { type: 'text/plain;charset=utf-8' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: dlgArquivo });
  a.click();
  URL.revokeObjectURL(a.href);
});
$('#btn-json').addEventListener('click', () => abrirDialogo('JSON da requisição', JSON.stringify(montarOperacao(), null, 2), 'operacao.json'));

// ------------------------------------------------------------------ exemplo e limpar
// Mesmo exemplo da documentação oficial (docs/exemplos.md), sem o item com erro proposital.
const EXEMPLO = {
  data: '2027-03-10', uf: 'RS', municipio: 4314902,
  itens: [
    { ncm: '10063021', cst: '200', cClassTrib: '200003', baseCalculo: 100, quantidade: 20, unidade: 'KG' },
    {
      ncm: '22030000', cst: '000', cClassTrib: '000001', quantidade: 12, unidade: 'LT',
      impostoSeletivo: { cst: '000', cClassTrib: '000001', baseCalculo: 150, impostoInformado: 15 },
      aliquotasNominais: { impostoSeletivo: { adValorem: 10 } },
    },
    { nbs: '122011200', cst: '200', cClassTrib: '200028', baseCalculo: 1200 },
  ],
};

async function carregarExemplo() {
  elData.value = EXEMPLO.data;
  atualizarAliquotas();
  if (exigeAliquotas()) { $('#aliq-cbs').value = 8.8; $('#aliq-ibsuf').value = 0.05; $('#aliq-ibsmun').value = 0.05; }
  elUf.value = EXEMPLO.uf;
  await carregarMunicipios(EXEMPLO.uf, EXEMPLO.municipio);
  lista.innerHTML = '';
  EXEMPLO.itens.forEach((i) => adicionarItem(i));
  resultado.hidden = true;
}
$('#btn-exemplo').addEventListener('click', carregarExemplo);
$('#btn-limpar').addEventListener('click', () => {
  lista.innerHTML = '';
  adicionarItem();
  resultado.hidden = true;
});

// ------------------------------------------------------------------ consultas
const consTipo = $('#cons-tipo');
const PLACEHOLDER = { ncm: 'Ex.: 22030000', nbs: 'Ex.: 122011200', classtrib: 'Ex.: 200028', cst: 'Filtro opcional (ex.: 200)', fundamentacao: 'Filtro opcional (texto)' };
consTipo.addEventListener('change', () => { $('#cons-codigo').placeholder = PLACEHOLDER[consTipo.value]; $('#cons-codigo').value = ''; });

const ROTULOS = {
  descricao: 'Descrição', codigo: 'Código', nomenclatura: 'Nomenclatura', tipoAliquota: 'Tipo de alíquota',
  descricaoTratamentoTributario: 'Tratamento tributário', percentualReducaoCbs: 'Redução CBS (%)',
  percentualReducaoIbsUf: 'Redução IBS UF (%)', percentualReducaoIbsMun: 'Redução IBS Mun (%)',
  tributadoPeloImpostoSeletivo: 'Sujeito ao Imposto Seletivo', aliquotaAdValorem: 'Alíquota IS ad valorem (%)',
  aliquotaAdRem: 'Alíquota IS ad rem', temAliquotaAdValorem: 'Tem alíquota ad valorem', temAliquotaAdRem: 'Tem alíquota ad rem',
  unidade: 'Unidade', capitulo: 'Capítulo', posicao: 'Posição', subposicao: 'Subposição', item: 'Item', subitem: 'Subitem',
  dataAtualizacao: 'Atualizado em', possuiPercentualReducao: 'Possui redução',
};

function valorLegivel(v) {
  if (v === true) return 'Sim';
  if (v === false) return 'Não';
  if (v == null || v === '') return '—';
  if (Array.isArray(v)) return v.length ? v.map((x) => (typeof x === 'object' ? Object.values(x).filter((y) => typeof y !== 'object').join(' · ') : x)).join('<br>') : '—';
  if (typeof v === 'object') return esc(JSON.stringify(v));
  return esc(v);
}

function tabelaKv(obj) {
  return `<div class="kv">${Object.entries(obj).map(([k, v]) => `<div>${esc(ROTULOS[k] || k)}</div><div>${valorLegivel(v)}</div>`).join('')}</div>`;
}

$('#form-consulta').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const tipo = consTipo.value;
  const codigo = $('#cons-codigo').value.trim();
  const data = $('#cons-data').value;
  const alvo = $('#cons-resultado');
  const precisaCodigo = ['ncm', 'nbs', 'classtrib'].includes(tipo);
  if (precisaCodigo && !codigo) { $('#cons-codigo').focus(); return; }
  alvo.innerHTML = '<div class="cartao carregando">Consultando…</div>';
  const urls = {
    ncm: `${DADOS}/ncm?ncm=${encodeURIComponent(codigo.replace(/\D/g, ''))}&data=${data}`,
    nbs: `${DADOS}/nbs?nbs=${encodeURIComponent(codigo.replace(/\D/g, ''))}&data=${data}`,
    classtrib: `${DADOS}/classificacoes-tributarias/cbs-ibs/class-trib/${encodeURIComponent(codigo)}?data=${data}`,
    cst: `${DADOS}/situacoes-tributarias/cbs-ibs?data=${data}`,
    fundamentacao: `${DADOS}/fundamentacoes-legais?data=${data}`,
  };
  try {
    const { corpo } = await chamar(urls[tipo]);
    if (tipo === 'cst') {
      const filtro = codigo.toLowerCase();
      const csts = corpo.filter((c) => !filtro || c.codigo.startsWith(filtro) || c.descricao.toLowerCase().includes(filtro));
      alvo.innerHTML = `<div class="cartao">${csts.map((c) => `<div class="cst-bloco">
          <h3>CST ${esc(c.codigo)} · ${esc(c.descricao)}</h3>
          <table><thead><tr><th>cClassTrib</th><th>Descrição</th></tr></thead><tbody>
          ${(c.classificacoesTributarias || []).map((k) => `<tr><td class="mono">${esc(k.codigo)}</td><td>${esc(k.descricao)}</td></tr>`).join('')}
          </tbody></table></div>`).join('') || '<div class="vazio">Nada encontrado.</div>'}</div>`;
    } else if (Array.isArray(corpo)) {
      const filtro = codigo.toLowerCase();
      const itens = corpo.filter((x) => !filtro || JSON.stringify(x).toLowerCase().includes(filtro));
      const cols = [...new Set(itens.flatMap((x) => Object.keys(x).filter((k) => typeof x[k] !== 'object')))].slice(0, 6);
      alvo.innerHTML = `<div class="cartao"><p class="dica filtro">${itens.length} registro(s)</p><table>
        <thead><tr>${cols.map((c) => `<th>${esc(ROTULOS[c] || c)}</th>`).join('')}</tr></thead>
        <tbody>${itens.slice(0, 500).map((x) => `<tr>${cols.map((c) => `<td>${valorLegivel(x[c])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    } else {
      alvo.innerHTML = `<div class="cartao">${tabelaKv(corpo)}</div>`;
    }
  } catch (e) {
    alvo.innerHTML = `<div class="aviso erro">${esc(e.message)}</div>`;
  }
});

// ------------------------------------------------------------------ base unificada
$('#form-base').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const fd = new FormData(ev.target);
  const corpo = {};
  for (const [k, v] of fd) {
    if (k === 'natureza') corpo[k] = v;
    else if (v !== '') corpo[k] = Number(v);
  }
  const alvo = $('#base-resultado');
  alvo.innerHTML = '<div class="cartao carregando">Calculando…</div>';
  try {
    const { corpo: r } = await chamar(`${API}/base-calculo/base-calculo-unificada`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo),
    });
    alvo.innerHTML = `<div class="resumo" style="grid-template-columns: repeat(3, 1fr)">
        <div class="kpi"><span>Base regime regular (RG)</span><strong>${moeda(r.baseRG)}</strong></div>
        <div class="kpi"><span>Base Imposto Seletivo (IS)</span><strong>${moeda(r.baseIS)}</strong></div>
        <div class="kpi"><span>Base Simples Nacional (SN)</span><strong>${moeda(r.baseSN)}</strong></div>
      </div>
      ${(r.avisos || []).map((a) => `<div class="aviso alerta">${esc(a)}</div>`).join('')}`;
  } catch (e) {
    alvo.innerHTML = `<div class="aviso erro">${esc(e.message)}</div>`;
  }
});

// ------------------------------------------------------------------ início
elData.value = hoje();
$('#cons-data').value = hoje();
atualizarAliquotas();
verificarStatus();
setInterval(verificarStatus, 30000);
carregarUfs();
adicionarItem();

// ================================================================== VALIDAR XML
// Lê uma NF-e/NFC-e, recalcula CBS, IBS e IS na calculadora oficial e compara com a nota.

const NS_NFE = 'http://www.portalfiscal.inf.br/nfe';
const TOL_VALOR = 0.01;   // R$ 0,01 de tolerância de arredondamento
const TOL_PCT = 0.005;    // 0,005 ponto percentual

// Navega só por filhos diretos: 'imposto/IBSCBS/gIBSCBS/vBC'
function no(el, caminho) {
  let atual = el;
  for (const parte of caminho.split('/')) {
    if (!atual) return null;
    atual = [...atual.children].find((c) => c.localName === parte) || null;
  }
  return atual;
}
const val = (el, caminho) => {
  const n = no(el, caminho);
  return n ? n.textContent.trim() : null;
};
const numx = (v) => (v == null || v === '' ? null : Number(v));
// Procura em qualquer profundidade (para ICMS00, ICMS20…, PISAliq, PISOutr…)
const desc = (el, nome) => {
  const n = el?.getElementsByTagNameNS('*', nome)[0];
  return n ? n.textContent.trim() : null;
};

let xmlAtual = null;     // { doc, texto, nome }
let notaAtual = null;    // dados extraídos

const elXmlArquivo = $('#xml-arquivo');
const elDrop = $('#xml-drop');
elXmlArquivo.addEventListener('change', () => {
  const f = elXmlArquivo.files[0];
  if (f) lerArquivoXml(f);
  elXmlArquivo.value = '';
});
['dragenter', 'dragover'].forEach((t) => elDrop.addEventListener(t, (e) => { e.preventDefault(); elDrop.classList.add('arrastando'); }));
['dragleave', 'drop'].forEach((t) => elDrop.addEventListener(t, (e) => { e.preventDefault(); elDrop.classList.remove('arrastando'); }));
elDrop.addEventListener('drop', (e) => {
  const f = e.dataTransfer.files[0];
  if (f) lerArquivoXml(f);
});
$('#xml-usar-exemplo').addEventListener('click', async () => {
  const resp = await fetch('exemplos/nfe-exemplo.xml');
  carregarXml(await resp.text(), 'nfe-exemplo.xml');
});
$('#xml-revalidar').addEventListener('click', () => notaAtual && validarNota());

async function lerArquivoXml(arquivo) {
  carregarXml(await arquivo.text(), arquivo.name);
}

function carregarXml(texto, nome) {
  const alvo = $('#xml-resultado');
  const doc = new DOMParser().parseFromString(texto, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) {
    $('#xml-config').hidden = true;
    alvo.innerHTML = `<div class="aviso erro"><strong>${esc(nome)}</strong> não é um XML válido.</div>`;
    return;
  }
  const inf = doc.getElementsByTagNameNS('*', 'infNFe')[0];
  if (!inf || !no(inf, 'ide')) {
    $('#xml-config').hidden = true;
    alvo.innerHTML = `<div class="aviso erro"><strong>${esc(nome)}</strong> não parece uma NF-e/NFC-e (não achei <code>infNFe/ide</code>). Por enquanto a validação aceita os modelos 55 e 65.</div>`;
    return;
  }
  xmlAtual = { doc, texto, nome };
  notaAtual = extrairNota(inf);
  mostrarCabecalhoNota(notaAtual);
  validarNota();
}

function extrairNota(inf) {
  const ide = no(inf, 'ide');
  const emit = no(inf, 'emit');
  const dest = no(inf, 'dest');
  const mod = val(ide, 'mod');
  const itens = [...inf.children].filter((c) => c.localName === 'det').map((det, i) => {
    const prod = no(det, 'prod');
    const imp = no(det, 'imposto');
    const ibscbs = no(imp, 'IBSCBS');
    const g = no(ibscbs, 'gIBSCBS');
    const is = no(imp, 'IS');
    return {
      indice: i,
      nItem: det.getAttribute('nItem') || String(i + 1),
      xProd: val(prod, 'xProd'),
      ncm: val(prod, 'NCM'),
      quantidade: numx(val(prod, 'qTrib') ?? val(prod, 'qCom')),
      unidade: val(prod, 'uTrib') ?? val(prod, 'uCom'),
      composicao: {
        vProd: numx(val(prod, 'vProd')), vFrete: numx(val(prod, 'vFrete')), vSeg: numx(val(prod, 'vSeg')),
        vOutro: numx(val(prod, 'vOutro')), vDesc: numx(val(prod, 'vDesc')),
        vICMS: numx(desc(no(imp, 'ICMS'), 'vICMS')), vFCP: numx(desc(no(imp, 'ICMS'), 'vFCP')),
        vPIS: numx(desc(no(imp, 'PIS'), 'vPIS')), vCOFINS: numx(desc(no(imp, 'COFINS'), 'vCOFINS')),
        vIS: numx(val(is, 'vIS')),
      },
      ibscbs: ibscbs && {
        CST: val(ibscbs, 'CST'), cClassTrib: val(ibscbs, 'cClassTrib'),
        temGrupoComum: !!g,
        vBC: numx(val(g, 'vBC')),
        pIBSUF: numx(val(g, 'gIBSUF/pIBSUF')), efIBSUF: numx(val(g, 'gIBSUF/gRed/pAliqEfet')), vIBSUF: numx(val(g, 'gIBSUF/vIBSUF')),
        pIBSMun: numx(val(g, 'gIBSMun/pIBSMun')), efIBSMun: numx(val(g, 'gIBSMun/gRed/pAliqEfet')), vIBSMun: numx(val(g, 'gIBSMun/vIBSMun')),
        vIBS: numx(val(g, 'vIBS')),
        pCBS: numx(val(g, 'gCBS/pCBS')), efCBS: numx(val(g, 'gCBS/gRed/pAliqEfet')), vCBS: numx(val(g, 'gCBS/vCBS')),
      },
      is: is && {
        CSTIS: val(is, 'CSTIS'), cClassTribIS: val(is, 'cClassTribIS'),
        vBCIS: numx(val(is, 'vBCIS')), pIS: numx(val(is, 'pIS')), pISEspec: numx(val(is, 'pISEspec')),
        uTrib: val(is, 'uTrib'), qTrib: numx(val(is, 'qTrib')), vIS: numx(val(is, 'vIS')),
      },
      elIS: is, elIBSCBS: ibscbs,
    };
  });
  const tot = no(inf, 'total');
  return {
    mod, tipo: mod === '65' ? 'nfce' : 'nfe',
    numero: val(ide, 'nNF'), serie: val(ide, 'serie'),
    dhEmi: val(ide, 'dhEmi'),
    cMun: val(ide, 'cMunFGIBS') || val(ide, 'cMunFG'),
    emitente: [val(emit, 'xNome'), val(emit, 'CNPJ') || val(emit, 'CPF')].filter(Boolean).join(' · '),
    destinatario: [val(dest, 'xNome'), val(dest, 'CNPJ') || val(dest, 'CPF')].filter(Boolean).join(' · '),
    chave: (inf.getAttribute('Id') || '').replace(/^NFe/, ''),
    itens,
    total: {
      vBCIBSCBS: numx(val(tot, 'IBSCBSTot/vBCIBSCBS')),
      vCBS: numx(val(tot, 'IBSCBSTot/gCBS/vCBS')),
      vIBSUF: numx(val(tot, 'IBSCBSTot/gIBS/gIBSUF/vIBSUF')),
      vIBSMun: numx(val(tot, 'IBSCBSTot/gIBS/gIBSMun/vIBSMun')),
      vIBS: numx(val(tot, 'IBSCBSTot/gIBS/vIBS')),
      vIS: numx(val(tot, 'ISTot/vIS')),
    },
    elTotal: tot,
  };
}

const anoNota = (n) => Number((n.dhEmi || '').slice(0, 4));

function mostrarCabecalhoNota(n) {
  $('#xml-config').hidden = false;
  $('#xml-titulo').textContent = `${n.mod === '65' ? 'NFC-e' : 'NF-e'} ${n.numero || ''}${n.serie ? ` · série ${n.serie}` : ''}`;
  const dados = {
    Arquivo: xmlAtual.nome,
    Emissão: n.dhEmi ? new Date(n.dhEmi).toLocaleString('pt-BR') : '—',
    Emitente: n.emitente || '—',
    Destinatário: n.destinatario || '—',
    'Município do fato gerador': n.cMun || '—',
    Itens: n.itens.length,
  };
  if (n.chave) dados.Chave = n.chave;
  $('#xml-cabecalho').innerHTML = Object.entries(dados).map(([k, v]) => `<div>${esc(k)}</div><div>${esc(v)}</div>`).join('');

  const usar = anoNota(n) >= 2027;
  const primeiro = n.itens.find((i) => i.ibscbs?.pCBS != null)?.ibscbs;
  $('#xml-aliq-cbs').value = primeiro?.pCBS ?? 8.8;
  $('#xml-aliq-ibsuf').value = primeiro?.pIBSUF ?? 0.05;
  $('#xml-aliq-ibsmun').value = primeiro?.pIBSMun ?? 0.05;
  $$('#xml-bloco-aliquotas input').forEach((i) => { i.disabled = !usar; });
  $('#xml-bloco-aliquotas').classList.toggle('desligado', !usar);
  $('#xml-aliquotas-aviso').textContent = usar
    ? 'Preenchidas com as alíquotas da própria nota. Se a nota usou uma alíquota errada, corrija aqui e clique em Revalidar. A alíquota do IS vem de cada item.'
    : 'Nota de 2026: a calculadora usa as alíquotas de referência da base oficial.';
}

async function ufDoMunicipio(cMun) {
  const ufs = await buscarCache(`${DADOS}/ufs`);
  return ufs.find((u) => String(u.codigo) === String(cMun).slice(0, 2))?.sigla;
}

function montarOperacaoDaNota(n) {
  const usar = anoNota(n) >= 2027;
  const aliq = { cbs: num($('#xml-aliq-cbs')), ibsEstadual: num($('#xml-aliq-ibsuf')), ibsMunicipal: num($('#xml-aliq-ibsmun')) };
  const enviados = n.itens.filter((it) => it.ibscbs?.CST && it.ibscbs?.cClassTrib);
  const itens = enviados.map((it, i) => {
    const item = {
      numero: i + 1,
      ncm: it.ncm || undefined,
      cst: it.ibscbs.CST,
      cClassTrib: it.ibscbs.cClassTrib,
      quantidade: it.quantidade ?? undefined,
      unidade: it.unidade || undefined,
    };
    if (it.is) {
      // Com IS, a base de CBS/IBS é derivada: base do IS + valor do IS (a API recalcula os dois).
      item.impostoSeletivo = {
        cst: it.is.CSTIS, cClassTrib: it.is.cClassTribIS, baseCalculo: it.is.vBCIS ?? undefined,
        quantidade: it.is.qTrib ?? it.quantidade ?? undefined, unidade: it.is.uTrib || it.unidade || undefined,
      };
    } else {
      item.baseCalculo = it.ibscbs.vBC ?? undefined;
    }
    if (usar) {
      item.aliquotasNominais = { ...aliq };
      if (it.is && (it.is.pIS != null || it.is.pISEspec != null)) {
        item.aliquotasNominais.impostoSeletivo = { adValorem: it.is.pIS ?? undefined, adRem: it.is.pISEspec ?? undefined };
      }
    }
    return item;
  });
  return { enviados, op: { id: crypto.randomUUID().replace(/-/g, ''), versao: '1.0.0', dhFatoGerador: n.dhEmi, municipio: Number(n.cMun) || undefined, itens } };
}

// XML só com os grupos de tributação (det/imposto/IS+IBSCBS e total/ISTot+IBSCBSTot), validado contra o XSD oficial.
function montarXmlGrupos(n) {
  const ser = new XMLSerializer();
  const s = (el) => (el ? ser.serializeToString(el) : '');
  const dets = n.itens.filter((it) => it.elIS || it.elIBSCBS)
    .map((it) => `<det nItem="${esc(it.nItem)}"><imposto>${s(it.elIS)}${s(it.elIBSCBS)}</imposto></det>`).join('');
  const tot = n.elTotal ? `<total>${s(no(n.elTotal, 'ISTot'))}${s(no(n.elTotal, 'IBSCBSTot'))}</total>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?><infNFe xmlns="${NS_NFE}">${dets}${tot}</infNFe>`;
}

async function validarXsd(n) {
  try {
    await chamar(`${API}/xml/validate?tipo=${n.tipo}&subtipo=grupo`, {
      method: 'POST', headers: { 'content-type': 'application/xml' }, body: montarXmlGrupos(n),
    });
    return { ok: true, msg: 'Grupos IBSCBS/IS válidos contra o XSD oficial' };
  } catch (e) {
    return { ok: false, msg: e.message };
  }
}

async function baseEsperada(n, it) {
  const c = it.composicao;
  if (c.vProd == null) return null;
  const corpo = { anoFatoGerador: anoNota(n), tipoDocumento: Number(n.mod) || 55, natureza: 'bem' };
  for (const [k, v] of Object.entries(c)) if (v != null) corpo[k] = v;
  try {
    const { corpo: r } = await chamar(`${API}/base-calculo/base-calculo-unificada`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo),
    });
    return r;
  } catch {
    return null;
  }
}

async function validarNota() {
  const n = notaAtual;
  const alvo = $('#xml-resultado');
  const btn = $('#xml-revalidar');
  btn.disabled = true;
  alvo.innerHTML = '<div class="cartao carregando">Recalculando na calculadora oficial…</div>';
  try {
    if (!n.itens.some((it) => it.ibscbs)) {
      alvo.innerHTML = '<div class="aviso alerta">Esta nota não tem o grupo <code>IBSCBS</code> em nenhum item. Não há CBS/IBS para validar.</div>';
      return;
    }
    const { enviados, op } = montarOperacaoDaNota(n);
    op.uf = await ufDoMunicipio(n.cMun);
    const [calcResp, xsd, bases] = await Promise.all([
      chamar(`${API}/observabilidade/regime-geral`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(op) }),
      validarXsd(n),
      Promise.all(n.itens.map((it) => baseEsperada(n, it))),
    ]);
    mostrarValidacao(n, enviados, op, calcResp.corpo, xsd, bases, calcResp.resp.headers.get('x-warning-dados-simulados'));
  } catch (e) {
    alvo.innerHTML = `<div class="aviso erro"><strong>Não foi possível validar.</strong> ${esc(e.message)}</div>`;
  } finally {
    btn.disabled = false;
  }
}

// Linha de comparação: [rótulo, valor na nota, valor calculado, tipo]
function linhaCmp(rotulo, nota, calc, tipo = 'moeda') {
  if (nota == null && calc == null) return { html: '', diverge: false };
  const fmt = tipo === 'pct' ? pct : moeda;
  const tol = tipo === 'pct' ? TOL_PCT : TOL_VALOR;
  const comparavel = nota != null && calc != null;
  const dif = comparavel ? Number(nota) - Number(calc) : null;
  const diverge = comparavel ? Math.abs(dif) > tol + 1e-9 : nota != null || calc != null;
  const classe = !comparavel ? 'diverge' : diverge ? 'diverge' : 'confere';
  const txtDif = comparavel ? (diverge ? (tipo === 'pct' ? `${dif > 0 ? '+' : ''}${dif.toLocaleString('pt-BR', { maximumFractionDigits: 4 })} p.p.` : `${dif > 0 ? '+' : '−'} ${moeda(Math.abs(dif))}`) : 'confere') : (nota == null ? 'falta na nota' : 'não calculado');
  return {
    diverge,
    html: `<tr class="${classe}"><td class="status">${diverge ? '✘' : '✔'}</td><td>${rotulo}</td><td class="num">${fmt(nota)}</td><td class="num">${fmt(calc)}</td><td class="num dif">${txtDif}</td></tr>`,
  };
}
const cabCmp = '<table class="cmp"><thead><tr><th></th><th>Campo</th><th class="num">Na nota</th><th class="num">Calculado</th><th class="num">Diferença</th></tr></thead><tbody>';
const secao = (t) => `<tr class="secao"><td></td><td colspan="4">${t}</td></tr>`;

function mostrarValidacao(n, enviados, op, r, xsd, bases, avisoSimulado) {
  const objetos = r?.objetos || [];
  let totalDiverg = 0;
  let itensComProblema = 0;

  const cartoes = n.itens.map((it) => {
    const idxEnviado = enviados.indexOf(it);
    const o = idxEnviado >= 0 ? objetos.find((x) => x.nObj === idxEnviado + 1) : null;
    const titulo = `<div class="res-item-topo"><h3>Item ${esc(it.nItem)}</h3>`;
    const sub = `<span class="sub">${esc(curto(it.xProd || '', 60))}${it.ncm ? ` · NCM ${esc(it.ncm)}` : ''}${it.ibscbs ? ` · CST ${esc(it.ibscbs.CST)} · cClassTrib ${esc(it.ibscbs.cClassTrib)}` : ''}</span>`;

    if (!it.ibscbs) {
      return `<div class="cartao res-item">${titulo}<span class="selo selo-alerta">Sem grupo IBSCBS</span>${sub}</div><p class="dica">Item sem CBS/IBS na nota; não foi validado.</p></div>`;
    }
    if (!o || o.erros?.length || !['CALCULADO', 'CALCULO_SIMULADO'].includes(o.estadoItem)) {
      itensComProblema++;
      const erros = (o?.erros || []).map((e) => `<li><strong>${esc(e.code)} · ${esc(e.title)}</strong><br>${esc(e.detail)}</li>`).join('');
      return `<div class="cartao res-item">${titulo}<span class="selo selo-erro">${esc(ESTADOS[o?.estadoItem]?.[0] || 'Não calculado')}</span>${sub}</div>
        <p class="dica">A calculadora recusou os dados deste item, então os valores da nota não puderam ser conferidos.</p>
        ${erros ? `<ul class="erros-lista">${erros}</ul>` : ''}</div>`;
    }

    const t = o.tribCalc || {};
    const g = t.IBSCBS?.gIBSCBS || {};
    const is = t.IS || {};
    const a = it.ibscbs;
    const linhas = [];
    const base = bases[it.indice];
    linhas.push(secao('Base de cálculo'));
    linhas.push(linhaCmp('Base CBS/IBS (vBC)', a.vBC, g.vBC));
    if (base && base.baseRG != null) {
      const l = linhaCmp('vBC × composição do item (base unificada)', a.vBC, base.baseRG);
      linhas.push(l);
    }
    if (it.is) {
      linhas.push(secao('Imposto Seletivo'));
      linhas.push(linhaCmp('Base do IS (vBCIS)', it.is.vBCIS, is.vBCIS));
      if (base && base.baseIS != null) linhas.push(linhaCmp('vBCIS × composição do item', it.is.vBCIS, base.baseIS));
      linhas.push(linhaCmp('Alíquota do IS (pIS)', it.is.pIS, is.pIS, 'pct'));
      linhas.push(linhaCmp('Valor do IS (vIS)', it.is.vIS, is.vIS));
    }
    linhas.push(secao('CBS'));
    linhas.push(linhaCmp('Alíquota (pCBS)', a.pCBS, g.gCBS?.pCBS, 'pct'));
    if (a.efCBS != null || g.gCBS?.gRed) linhas.push(linhaCmp('Alíquota efetiva (pAliqEfet)', a.efCBS, g.gCBS?.gRed?.pAliqEfet, 'pct'));
    linhas.push(linhaCmp('Valor (vCBS)', a.vCBS, g.gCBS?.vCBS));
    linhas.push(secao('IBS'));
    linhas.push(linhaCmp('Alíquota estadual (pIBSUF)', a.pIBSUF, g.gIBSUF?.pIBSUF, 'pct'));
    if (a.efIBSUF != null || g.gIBSUF?.gRed) linhas.push(linhaCmp('Alíquota efetiva estadual', a.efIBSUF, g.gIBSUF?.gRed?.pAliqEfet, 'pct'));
    linhas.push(linhaCmp('Valor estadual (vIBSUF)', a.vIBSUF, g.gIBSUF?.vIBSUF));
    linhas.push(linhaCmp('Alíquota municipal (pIBSMun)', a.pIBSMun, g.gIBSMun?.pIBSMun, 'pct'));
    if (a.efIBSMun != null || g.gIBSMun?.gRed) linhas.push(linhaCmp('Alíquota efetiva municipal', a.efIBSMun, g.gIBSMun?.gRed?.pAliqEfet, 'pct'));
    linhas.push(linhaCmp('Valor municipal (vIBSMun)', a.vIBSMun, g.gIBSMun?.vIBSMun));
    linhas.push(linhaCmp('Total do IBS (vIBS)', a.vIBS, g.vIBS));

    const diverg = linhas.filter((l) => typeof l === 'object' && l.diverge).length;
    totalDiverg += diverg;
    if (diverg) itensComProblema++;
    const selo = diverg ? `<span class="selo selo-erro">${diverg} divergência(s)</span>` : '<span class="selo selo-ok">Confere</span>';
    const corpo = linhas.map((l) => (typeof l === 'string' ? l : l.html)).join('');
    const avisoGrupo = a.temGrupoComum ? '' : '<p class="dica">A nota não tem o grupo comum <code>gIBSCBS</code> neste item (ex.: monofasia ou diferimento); só os campos presentes foram comparados.</p>';
    return `<div class="cartao res-item">${titulo}${selo}${sub}</div>${avisoGrupo}${cabCmp}${corpo}</tbody></table></div>`;
  });

  // Totais
  const tc = r?.total?.tribCalc || {};
  const tt = tc.IBSCBSTot || {};
  const linhasTot = [
    linhaCmp('Base total (vBCIBSCBS)', n.total.vBCIBSCBS, tt.vBCIBSCBS),
    linhaCmp('CBS total (vCBS)', n.total.vCBS, tt.gCBS?.vCBS),
    linhaCmp('IBS estadual total (vIBSUF)', n.total.vIBSUF, tt.gIBS?.gIBSUF?.vIBSUF),
    linhaCmp('IBS municipal total (vIBSMun)', n.total.vIBSMun, tt.gIBS?.gIBSMun?.vIBSMun),
    linhaCmp('IBS total (vIBS)', n.total.vIBS, tt.gIBS?.vIBS),
    linhaCmp('IS total (vIS)', n.total.vIS, tc.ISTot?.vIS),
  ];
  // Coerência interna: o total declarado bate com a soma dos itens da própria nota?
  const soma = (f) => {
    const vals = n.itens.map(f).filter((v) => v != null);
    return vals.length ? Math.round(vals.reduce((s, v) => s + v, 0) * 100) / 100 : null;
  };
  const coerencia = [
    ['Base total × soma dos vBC', n.total.vBCIBSCBS, soma((i) => i.ibscbs?.vBC)],
    ['CBS total × soma dos itens', n.total.vCBS, soma((i) => i.ibscbs?.vCBS)],
    ['IBS estadual total × soma dos itens', n.total.vIBSUF, soma((i) => i.ibscbs?.vIBSUF)],
    ['IBS municipal total × soma dos itens', n.total.vIBSMun, soma((i) => i.ibscbs?.vIBSMun)],
    ['IS total × soma dos itens', n.total.vIS, soma((i) => i.is?.vIS)],
  ].filter(([, a, b]) => a != null || b != null);
  if (coerencia.length) {
    linhasTot.push({ html: secao('Coerência interna da nota (total declarado × soma dos itens declarados)'), diverge: false });
    coerencia.forEach(([rot, a, b]) => linhasTot.push(linhaCmp(rot, a, b)));
  }
  linhasTot.unshift({ html: secao('Total declarado × total recalculado'), diverge: false });
  const divTot = linhasTot.filter((l) => l.diverge).length;
  const validados = n.itens.filter((it) => it.ibscbs).length;
  const itensOk = validados - itensComProblema;

  let html = '';
  if (avisoSimulado) html += '<div class="aviso">Nota de 2027 em diante: o recálculo usou as alíquotas nominais informadas acima (cálculo simulado).</div>';
  html += `<div class="resumo resumo-xml">
    <div class="kpi ${itensOk === validados ? 'ok' : 'ruim'}"><span>Itens que conferem</span><strong>${itensOk} de ${validados}</strong></div>
    <div class="kpi ${totalDiverg ? 'ruim' : 'ok'}"><span>Divergências nos itens</span><strong>${totalDiverg}</strong></div>
    <div class="kpi ${divTot ? 'ruim' : 'ok'}"><span>Divergências nos totais</span><strong>${divTot}</strong></div>
    <div class="kpi ${xsd.ok ? 'ok' : 'ruim'}"><span>Schema (XSD)</span><strong>${xsd.ok ? 'Válido' : 'Inválido'}</strong></div>
  </div>`;
  html += `<div class="aviso ${xsd.ok ? '' : 'erro'}">${xsd.ok ? '✔' : '✘'} ${esc(xsd.msg)}</div>`;
  html += `<div class="cartao res-item"><div class="res-item-topo"><h3>Totais da nota</h3>${divTot ? `<span class="selo selo-erro">${divTot} divergência(s)</span>` : '<span class="selo selo-ok">Confere</span>'}</div>
    ${cabCmp}${linhasTot.map((l) => l.html).join('')}</tbody></table>
    <p class="dica" style="margin-top:8px">O total calculado soma só os itens que a calculadora aceitou.</p></div>`;
  html += cartoes.join('');
  html += `<div class="barra-acao">
    <button class="btn-sec" id="xml-ver-req">Ver JSON enviado à calculadora</button>
    <button class="btn-sec" id="xml-ver-resp">Ver resposta da calculadora</button>
    <button class="btn-sec" id="xml-ver-grupos">Ver XML dos grupos validados</button>
  </div>`;

  const alvo = $('#xml-resultado');
  alvo.innerHTML = html;
  $('#xml-ver-req').addEventListener('click', () => abrirDialogo('JSON enviado à calculadora', JSON.stringify(op, null, 2), 'operacao-da-nota.json'));
  $('#xml-ver-resp').addEventListener('click', () => abrirDialogo('Resposta da calculadora', JSON.stringify(r, null, 2), 'resposta.json'));
  $('#xml-ver-grupos').addEventListener('click', () => abrirDialogo('Grupos de tributação enviados ao XSD', montarXmlGrupos(n), 'grupos.xml'));
}

// ------------------------------------------------------------------ reportar erro (vira issue no GitHub)
const dlgRp = $('#dlg-reportar');
const NOMES_ABA = { calcular: 'Calcular operação', xml: 'Validar XML', consultar: 'Consultas', base: 'Base unificada' };
const abaAtual = () => $('.aba.ativa')?.dataset.aba || 'calcular';

$('#fab-reportar').addEventListener('click', () => {
  $('#rp-ferramenta').value = NOMES_ABA[abaAtual()] || 'Outro';
  $('#rp-msg').textContent = '';
  $('#rp-msg').className = 'dica';
  $('#rp-enviar').disabled = false;
  dlgRp.showModal();
  $('#rp-descricao').focus();
});
$('#rp-fechar').addEventListener('click', () => dlgRp.close());

function contextoTecnico() {
  return {
    aba: NOMES_ABA[abaAtual()],
    dataFatoGerador: elData.value || null,
    uf: elUf.value || null,
    municipio: elMun.value ? (elMun.selectedOptions[0]?.textContent || '').trim() : null,
    itens: $$('.item').length,
    status: $('#status-texto')?.textContent || null,
    ultimoErro,
    navegador: navigator.userAgent,
    tela: `${innerWidth}x${innerHeight}`,
  };
}

$('#rp-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const msg = $('#rp-msg');
  const descricao = $('#rp-descricao').value.trim();
  if (descricao.length < 10) {
    msg.className = 'dica erro';
    msg.textContent = 'Descreva o erro com pelo menos algumas palavras.';
    $('#rp-descricao').focus();
    return;
  }
  const botao = $('#rp-enviar');
  botao.disabled = true;
  msg.className = 'dica';
  msg.textContent = 'Enviando…';
  try {
    const { corpo } = await chamar('/api/reportar', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ferramenta: $('#rp-ferramenta').value,
        descricao,
        nome: $('#rp-nome').value.trim(),
        site: $('#rp-site').value,
        contexto: $('#rp-contexto').checked ? contextoTecnico() : null,
      }),
    });
    msg.className = 'dica ok';
    msg.innerHTML = corpo?.url
      ? `Obrigado! O reporte virou a issue <a href="${esc(corpo.url)}" target="_blank" rel="noopener">#${esc(corpo.numero)}</a> no GitHub.`
      : 'Obrigado! Reporte enviado.';
    $('#rp-descricao').value = '';
  } catch (e) {
    msg.className = 'dica erro';
    msg.textContent = `Não consegui enviar: ${e.message}`;
    botao.disabled = false;
  }
});
