# Fuego Pay · integração Pixup

Worker de pré-produção para uma conta lojista. O painel estático continua em demonstração. Este Worker tem uma API autenticada para gerar Pix e consultar a situação da cobrança. A rota de webhook aceita origens da Pixup e confirma o evento com uma consulta autenticada antes de atualizar o registro.

## Configuração

Vincule um banco D1 como `DB` e aplique `schema.sql`. Configure `FUEGO_PIXUP_CLIENT_ID`, `FUEGO_PIXUP_CLIENT_SECRET` e uma `FUEGO_API_KEY` aleatória como secrets do Worker. Configure `FUEGO_MERCHANT_ID` e `FUEGO_ORIGIN` com a identificação da loja e a origem HTTPS do Worker. O token da Fuego serve para integração servidor a servidor.

A primeira verificação usa `GET /api/v1/provider/auth-check` com a credencial da Fuego. Ela autentica no provedor e faz uma leitura do extrato sem devolver seus dados. Para habilitar operações financeiras, confirme com a Pixup o ambiente associado às credenciais e valide o webhook e a reconciliação nesse ambiente.

## Cobrança

Envie `POST /api/v1/pix/charges` com `reference` e `amount_cents`. Consulte com `GET /api/v1/pix/charges/{reference}`. A cobrança é reservada antes da chamada ao provedor. Em caso de timeout, repita a mesma referência com o mesmo payload. O pagamento deve ser reconhecido após o status `paid`.

O saque real precisa de saldo por lojista, reserva atômica, autorização operacional e reconciliação. O protótipo da carteira continua simulado, com o contrato de cash-out separado desta API.
