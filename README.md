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
                └─ /api/calculadora/* → API oficial online da Receita (piloto-cbs.tributos.gov.br)
```

| Arquivo/pasta | O que é |
|---|---|
| `public/` | A interface. Sem build e sem dependências |
| `worker/index.js` | Worker: repassa só `/api/calculadora/*`, limita requisições por IP e faz cache das tabelas oficiais |
| `wrangler.jsonc` | Configuração do Cloudflare (domínio, limite, `API_ORIGIN`) |
| `server.mjs` | Servidor Node local, para usar com a calculadora rodando no seu PC |
| `iniciar.ps1` / `iniciar.cmd` / `parar.ps1` | Sobem/param a calculadora Java local + a interface (Windows) |

Para apontar o site para outra instância da calculadora (por exemplo, uma sua em container), troque
`API_ORIGIN` no `wrangler.jsonc`.

## Rodar localmente

**Sem Java (usa a API online da Receita):**

```powershell
npm install
npm run dev
```

Abre em http://localhost:8787.

**Com a calculadora rodando no seu PC (Windows):** clique duas vezes em `iniciar.cmd`. Na primeira vez ele clona
a calculadora da Receita, gera o banco e compila (precisa de internet e do **Java 25**: use o do sistema ou extraia
um JDK 25 portátil na pasta `jdk/`). Depois abre http://localhost:3000. Para parar: feche a janela e rode `parar.ps1`.

Observações do Windows:
- Não deixe o projeto dentro do OneDrive: a compilação trava e o banco SQLite não convive bem com a sincronização.
- O `iniciar.ps1` usa `-Djdk.net.unixdomain.tmpdir=tmp`, porque em alguns PCs o Java 25 falha ao abrir a porta
  ("Unable to establish loopback connection") com o socket interno na pasta TEMP.

## Publicar

```powershell
npx wrangler login
npm run deploy
```

O domínio `calculadora.vitorthomazalves.com.br` é criado automaticamente pelo `wrangler deploy` (custom domain do
Workers), desde que a zona `vitorthomazalves.com.br` esteja na mesma conta do Cloudflare.

**Deploy automático:** a cada push na `main`, o GitHub Actions publica de novo, se os segredos
`CLOUDFLARE_API_TOKEN` (permissão *Edit Cloudflare Workers*) e `CLOUDFLARE_ACCOUNT_ID` estiverem configurados no
repositório. Sem eles, o workflow só avisa e não faz nada.

## Créditos

Cálculos: [ReceitaFederal/calculadora-rtc-regime-regular](https://github.com/ReceitaFederal/calculadora-rtc-regime-regular) (licença MIT).
