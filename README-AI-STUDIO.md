# Fuego Pay · Google AI Studio (branch ai-studio)

Adaptador de desenvolvimento para Node.js 22.12 ou superior, usando os arquivos
da versão 11. A branch não altera a implantação atual em ChatGPT Sites e não
cria outro banco, contas, saldos ou gateway financeiro.

## Começar

1. Importe a branch `ai-studio` do repositório
   `tribopayeduh-art/gatewapay` no Build mode do Google AI Studio, escolhendo a
   branch se o importador oferecer essa seleção.
2. Use `npm run dev` para desenvolver e `npm start` para iniciar. O servidor
   escuta em 0.0.0.0 na porta `PORT` fornecida pelo ambiente (padrão 3000).
   Também aceita `--port 3000`.
3. Abra `/` (página inicial), `/acesso` (interface de login desativada na prévia)
   ou `/healthz` (estado do servidor). Modificações nos arquivos estáticos de
   páginas públicas em `dist/` aparecem ao atualizar a prévia.

```bash
npm ci
npm test
npm run dev
```

A prévia usa os arquivos estáticos prontos e não necessita de uma recompilação
para cada edição. `npm run build` regenera os componentes e o Worker de
produção. A inicialização, a prévia e os testes novos não necessitam de
dependências adicionais de Node.js.

## Segurança da prévia

- O padrão é `FUEGO_NODE_MODE=preview`. `npm run dev` e `npm run preview`
  forçam esse modo, inclusive se existirem outros valores no ambiente.
- Não há conexão de rede com a Safirion, contas ou saldo. O acesso financeiro,
  admin, usuário e checkout são bloqueados com mensagens explícitas.
- O formulário ilustrativo de login está desativado; não aceita credenciais.
- Nenhuma transação simulada se apresenta como pagamento real.
- Apenas páginas públicas e respectivos recursos são acessíveis no preview.
- A auditoria, a identificação do beneficiário, o fluxo de autorização de
  roteamento e o status real não foram alterados.
- Nunca inclua chaves reais no código, no prompt, no ZIP ou no repositório.

## Hospedagem autorizada (não configurada ou ativada neste trabalho)

O adaptador permite executar o Worker original dentro do Node.js apenas sob
os domínios HTTPS previamente aprovados pela integração central. Um domínio
de preview do Studio não pode ser usado para substituir ou falsificar uma
origem aprovada. Para uma implantação autorizada em um domínio já aprovado,
a equipe responsável deve validar DNS, HTTPS e o backend antes de configurar
o modo com os valores de ambiente apropriados, exclusivamente no servidor
de produção. O modo autorizado preserva as verificações do Worker original
para autenticação, CSRF, autorização, cookies e conciliação.

Não foi adicionada uma permissão para domínios novos no backend Safirion.
Cabeçalhos de IP e localização enviados pelo cliente não são encaminhados
como informação verificada; a infraestrutura precisaria de uma integração
de geolocalização confiável e devidamente validada. Não fornecemos chaves
financeiras no importador nem no ambiente de prévia.

O Google AI Studio não foi aberto ou publicado neste trabalho; a validação
foi feita com o servidor HTTP Node.js local e testes automatizados isolados.
A ativação com valores reais deve ser validada em um ambiente autorizado de
teste antes de qualquer mudança na operação financeira.

## Arquivos adicionados

- `server/ai-studio.mjs`: adaptador HTTP Node.js para prévia e Worker autorizado.
- `tests/ai-studio-server.test.mjs`: testes de inicialização, isolamento,
  restrições de origem e encaminhamento.
- `.env.example`: configuração de exemplo sem segredos.
- `package.json`: comandos dev, start, preview e teste.
