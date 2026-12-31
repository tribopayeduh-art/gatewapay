# Fuego Pay — cópia do código-fonte da versão 11

Publicação confirmada: 31/12/2026.
Commit de origem: 249a01af3290c4b29557affb8532ccfbb7ac9f10
Site: https://fuegopay.space

Este ZIP contém todos os arquivos rastreados no repositório Fuego Pay nesse
commit, junto deste guia. É uma cópia de código, sem registros de clientes,
saldos, arquivos KYC, credenciais privadas, cookies ou dados de produção.

## Estrutura
- dist/: interface publicada, recursos estáticos, checkout, login, seller,
  admin e Worker ESM compilado em dist/server/index.js.
- ui/: fontes dos componentes da interface.
- server/: fontes do Worker, ponte de integração autenticada e módulos legados.
- supabase/: arquivos SQL e TypeScript históricos de referência. Não execute
  essas migrações contra a base de produção. O backend atual é centralizado
  na Safirion Pag, conforme supabase/README-FUEGO.md.
- scripts/: rotinas de build.
- tests/: testes automatizados.
- package.json e package-lock.json: dependências e comandos.
- .openai/hosting.json: identidade do projeto atual (não é credencial).

## Verificação e build
Na pasta raiz, com Node.js instalado, execute:
  npm ci
  npm test
  npm run build

O código já compilado da versão publicada está em dist/.
O build do Worker também pode ser reproduzido com:
  node scripts/build-hosted.mjs

Na exportação, a suíte npm test passou em 43 testes. Dados simulados nas
fixtures de testes não são dados financeiros reais.

## Integração e operação
A implantação ativa da Fuego é white label: o backend financeiro, as
contas, o saldo, a conciliação e a autorização são operados pela Safirion.
O Worker publicado da Fuego é a camada de transporte autenticada, gerada a
partir de server/white-label-proxy.mjs. Não é um sistema financeiro
independente. Os arquivos antigos foram mantidos apenas como parte do
repositório e não descrevem o deploy vigente.

As credenciais e segredos de transporte não integram esta cópia. Para uma
implantação autorizada, a configuração segura deve ser realizada no ambiente
de hospedagem e no backend central. Não exponha chaves no frontend.
Não implante a cópia no projeto de produção sem confirmar o ambiente e validar
autenticação, autorização, assinaturas, idempotência e conciliação.
Um ZIP de código não constitui backup do banco de dados.
