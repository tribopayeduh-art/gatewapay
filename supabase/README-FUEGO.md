# Fuego Pay — white label do backend Safirion Pag
A partir da integração white label, a Fuego é somente a interface visual e um transporte autenticado para o Worker Safirion.
Nenhuma migração SQL deste diretório deve ser aplicada: os dados reais já são operados pelo projeto Safirion. Os arquivos SQL legados permanecem como referência histórica e não são executados.
O Worker Fuego não abre R2, Supabase, Pixup ou outra adquirente diretamente. Não há saldo local, cadastro independente, novo ledger ou repasse entre sellers.
Cada sessão ou token Safirion identifica o titular real. O backend central mantém idempotência, 2FA, controle de acesso, conciliação e autorização administrativa.
O segredo de transporte é exclusivo do servidor: FUEGO_SAFIRION_BRIDGE_KEY e SAFIRION_FUEGO_BRIDGE_KEY. Nunca compartilhar com o navegador.
Webhooks de adquirentes devem continuar apontando para o endereço central Safirion. Vega pode receber a URL Fuego, encaminhada com autenticação ao backend central. Os links de pagamento e API pública gerados pela interface Fuego usam o domínio Fuego.
As passkeys compartilham o RP Safirion através de Related Origin Requests em navegadores compatíveis. Senha e 2FA continuam disponíveis. E-mails de recuperação são emitidos pelo backend Safirion.
