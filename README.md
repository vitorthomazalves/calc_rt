# Calculadora RTC · CBS, IBS e Imposto Seletivo

Interface Web para a [calculadora oficial da Receita Federal](https://github.com/ReceitaFederal/calculadora-rtc-regime-regular)
da Reforma Tributária do Consumo (LC 214/2025, regime regular).

**No ar em: https://calculadora.vitorthomazalves.com.br**

> Projeto independente, sem vínculo com a Receita Federal. Os cálculos são feitos pela API oficial da Receita;
> os resultados são simulações e não substituem a orientação de um contador.

## O que dá para fazer

- **Calcular operação**: data, UF, município e itens (NCM/NBS, CST, cClassTrib, base, Imposto Seletivo).
  Mostra CBS, IBS (estadual e municipal), IS, reduções, memória de cálculo e erros por item.
  Gera e valida o XML do grupo de tributação da NF-e.
- **Validar XML**: carregue o XML de uma NF-e/NFC-e (modelos 55 e 65). A tela:
  - recalcula CBS, IBS e IS de cada item na calculadora oficial e compara com o que está na nota;
  - confere se o `vBC` bate com a composição do item (vProd + frete + seguro + outros − desconto − ICMS/FCP…),
    usando a base unificada da Receita;
  - confere se os totais da nota batem com o recalculado e com a soma dos próprios itens;
  - valida os grupos `IBSCBS`/`IS` contra o XSD oficial.

  [`public/exemplos/nfe-exemplo.xml`](public/exemplos/nfe-exemplo.xml) é uma nota fictícia com um erro proposital
  no item 3 (base de CBS/IBS sem deduzir o ICMS).
- **Consultas**: NCM, NBS, cClassTrib, CSTs e fundamentações legais.
- **Base unificada**: bases RG, IS e Simples Nacional a partir dos valores da NF-e/NFC-e.

Regra da API: em 2026 a calculadora usa as alíquotas de referência da base oficial. A partir de 2027 as alíquotas
nominais são obrigatórias e o resultado sai como **cálculo simulado**. Na validação de XML de 2027 em diante,
as alíquotas vêm preenchidas com as da própria nota; dá para corrigi-las e clicar em Revalidar.

## Como funciona

```
navegador ──► Cloudflare Worker (calculadora.vitorthomazalves.com.br)
                ├─ /            → arquivos de public/ (HTML, CSS, JS puros)
                └─ /api/calculadora/* → VPS (calc-api.vitorthomazalves.com.br, Caddy + Docker)
                                         calculadora oficial em Java, com a base de produção
```

Por que uma instância própria e não a API online da Receita? A API online (`piloto-cbs.tributos.gov.br`) é o ambiente de
**homologação**: para fatos geradores a partir de 01/11/2026 ela aplica alíquotas de teste (CBS 11,2%, IBS 0,05% +
0,05%). A base de produção da própria calculadora aplica as alíquotas de referência de 2026 (CBS 0,9%, IBS 0,1%).

| Arquivo/pasta | O que é |
|---|---|
| `public/` | A interface. Sem build e sem dependências |
| `worker/index.js` | Worker: repassa só `/api/calculadora/*` à VPS (com o cabeçalho secreto `X-Calc-Chave`), limita requisições por IP e faz cache das tabelas oficiais |
| `container/Dockerfile` | Compila a calculadora oficial (commit fixo do repositório da Receita) e gera a base de produção |
| `vps/docker-compose.yml` | Sobe a calculadora na VPS (container `calc-api`, rede `web` do Caddy) |
| `wrangler.jsonc` | Configuração do Cloudflare (domínio, limite, `API_ORIGIN`) |
| `server.mjs` | Servidor Node local, para usar com a calculadora rodando no seu PC |
| `iniciar.ps1` / `iniciar.cmd` / `parar.ps1` | Sobem/param a calculadora Java local + a interface (Windows) |

Na VPS, o Caddy só repassa `/api/calculadora/*` quando o cabeçalho `X-Calc-Chave` confere com o segredo
`CALC_CHAVE` do Worker; qualquer outro acesso recebe 403.

## Rodar localmente

**Com a calculadora rodando no seu PC (Windows):** clique duas vezes em `iniciar.cmd`. Na primeira vez ele clona
a calculadora da Receita, gera o banco e compila (precisa de internet e do **Java 25**: use o do sistema ou extraia
um JDK 25 portátil na pasta `jdk/`). Depois abre http://localhost:3000. Para parar: feche a janela e rode `parar.ps1`.

**Testar o Worker localmente:** com a calculadora local no ar (porta 8080), copie `.dev.vars.example` para
`.dev.vars` e rode `npm install` e `npm run dev` (abre em http://localhost:8787). Assim o Worker usa a calculadora
local em vez do container e não precisa de Docker.

Observações do Windows:
- Não deixe o projeto dentro do OneDrive: a compilação trava e o banco SQLite não convive bem com a sincronização.
- O `iniciar.ps1` usa `-Djdk.net.unixdomain.tmpdir=tmp`, porque em alguns PCs o Java 25 falha ao abrir a porta
  ("Unable to establish loopback connection") com o socket interno na pasta TEMP.

## Publicar

**Interface e Worker** (com `npx wrangler login` feito):

```powershell
npm run deploy
```

O domínio `calculadora.vitorthomazalves.com.br` é criado automaticamente pelo `wrangler deploy` (custom domain do
Workers), desde que a zona `vitorthomazalves.com.br` esteja na mesma conta do Cloudflare.

**Calculadora na VPS** (pasta `/root/calc-rt`, com `container/` e `vps/` deste repositório):

```bash
cd /root/calc-rt/vps && docker compose build && docker compose up -d
```

Para atualizar a versão da calculadora, troque o `COMMIT` no `container/Dockerfile` e rode o comando acima.

## Créditos

Cálculos: [ReceitaFederal/calculadora-rtc-regime-regular](https://github.com/ReceitaFederal/calculadora-rtc-regime-regular) (licença MIT).
