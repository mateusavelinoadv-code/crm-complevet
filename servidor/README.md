# Servidor do WhatsApp — CRM CompleVET

A página do CRM no GitHub Pages é estática: ela **não** gera código de
pareamento nem segura a sessão do WhatsApp. Quem faz isso é este servidor,
que precisa ficar ligado 24h numa hospedagem. A tela **Conexões** do CRM
chama este servidor com o número digitado (qualquer número) e o login do
CRM, e mostra o código e o estado (aguardando / conectado) que ele devolve.

## Como funciona

- `POST /whatsapp/codigo` `{ "numero": "62 99999-9999" }` → gera o código
  de pareamento daquele número e devolve `{ codigo, estado, ... }`.
- `GET /whatsapp/status` → estado atual da conexão.
- `POST /whatsapp/desconectar` → encerra a sessão.
- `GET /saude` → verificação simples, sem código.
- Todos os pedidos `/whatsapp/*` exigem o token de login do CRM
  (`Authorization: Bearer ...`) e o servidor confere no Supabase se a pessoa
  é membro ativo da equipe. Sem login liberado, não gera código.
- Se o WhatsApp responder `rate-overlimit` (excesso de tentativas), o
  servidor para de pedir código por 15 minutos e avisa na tela. Insistir só
  aumenta o bloqueio.
- Atendimento: só responde quem chama primeiro, conversa individual, sem
  grupos, breve e humanizado, pergunta o curso de interesse, não promete
  preço/data/certificação, sem orientação clínica; resposta manual pausa a
  automação por 12h na conversa. Com `SUPABASE_SERVICE_ROLE_KEY` no servidor,
  lead e conversa caem no CRM (caixa de entrada).
- A sessão fica na pasta `auth/` (`WA_AUTH_DIR`). **Ela é segredo**: nunca
  subir para o GitHub. Sem disco persistente, cada reinício pede pareamento
  de novo.

## Variáveis de ambiente

Ver `.env.example`. Obrigatórias: `SUPABASE_URL`, `SUPABASE_ANON_KEY`
(a pública). Recomendada: `SUPABASE_SERVICE_ROLE_KEY` (só no servidor,
nunca no GitHub Pages). `ORIGENS_PERMITIDAS` com a origem do CRM.

## Onde hospedar (verificado em 28/12/2026)

O servidor precisa ficar **sempre ligado** e guardar a sessão em disco.
Opções:

1. **Oracle Cloud Always Free (grátis, viável)** — VM gratuita permanente
   (Ampere A1, 2 OCPU/12 GB, 200 GB de disco) na região escolhida no
   cadastro. Custo R$ 0 dentro dos limites. Exige criar conta nova e cartão
   para verificação de identidade; a Oracle pode retomar VM ociosa por 7
   dias e há relatos de falta de capacidade na região. É a opção gratuita
   que mantém sessão e atendimento 24h.
2. **Render Starter (pago, mais simples)** — US$ 7/mês o serviço sempre
   ligado + disco persistente US$ 0,25/GB/mês (1 GB basta). Deploy direto
   do GitHub, sem administrar VM.
3. **Render Free (grátis, NÃO serve para atendimento)** — dorme após 15 min
   sem acesso e não tem disco persistente: a sessão se perde e mensagem de
   cliente não acorda o servidor. Serve só para testar a geração do código.

Nada foi comprado nem conta criada: a escolha é do Mateus.

## Subir (resumo)

1. Hospedar esta pasta (`npm install`, `npm start`), com as variáveis acima
   e `WA_AUTH_DIR` no disco persistente.
2. Copiar a URL pública do servidor (ex.: `https://crm-complevet-whatsapp.onrender.com`)
   para `config.js` do CRM, em `CANAIS_CONFIG.whatsapp.endpoint`.
3. Publicar o CRM de novo. Na aba **Conexões**, digitar o número, tocar em
   **Gerar código** e digitar o código no WhatsApp do celular, em
   Configurações → Aparelhos conectados → Conectar aparelho →
   Conectar com número de telefone.
4. A tela passa a mostrar **conectado** com o número. Para trocar de número:
   **Desconectar** na tela e gerar código para o novo número.

## Testes

`node tests.mjs` — número, saúde e trava de login, sem tocar no WhatsApp.
