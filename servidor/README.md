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
- Atendimento automático (IA): **desligado por padrão** desde 28/12/2026, a
  pedido do Mateus. As conversas recebidas são gravadas e aparecem na aba
  **Conversas** do CRM, e quem responde é o Mateus, por lá (fila de envio).
  Só religa com `ATENDIMENTO_AUTOMATICO=1` no ambiente do servidor. Ligado,
  ele só responde quem chama primeiro, conversa individual, sem grupos,
  breve e humanizado, pergunta o curso de interesse, não promete
  preço/data/certificação, sem orientação clínica; resposta manual pausa a
  automação por 12h na conversa.
- A sessão fica na pasta `auth/` (`WA_AUTH_DIR`). **Ela é segredo**: nunca
  subir para o GitHub. Sem disco persistente, cada reinício pede pareamento
  de novo.

## Variáveis de ambiente

Ver `.env.example`. Obrigatórias: `SUPABASE_URL`, `SUPABASE_ANON_KEY`
(a pública). Recomendada: `SUPABASE_SERVICE_ROLE_KEY` (só no servidor,
nunca no GitHub Pages). `ORIGENS_PERMITIDAS` com a origem do CRM.

## Onde hospedar — Render pago (escolha do Mateus em 28/12/2026)

Mateus tentou a Oracle gratuita, não deu certo e escolheu o **Render
pago**. O `render.yaml` na raiz do repositório já declara tudo: serviço
web `crm-complevet-whatsapp`, plano Starter (sempre ligado, 512 MB),
região Virginia, `rootDir: servidor`, disco persistente de 1 GB em
`/var/data` (sessão em `/var/data/auth`), health check `/saude`.

Custo: **US$ 7/mês + US$ 0,25/mês do disco = US$ 7,25/mês** (workspace
Hobby gratuito; cartão internacional necessário). Render Free não serve:
dorme após 15 min e não tem disco, a sessão se perde.

### Passo do Mateus (uma vez)

1. Criar conta em render.com, de preferência **com o GitHub**
   (`mateusavelinoadv-code`), e cadastrar o cartão quando pedir.
2. **New → Blueprint**, conectar o repositório `crm-complevet`, branch
   `main`. O Render lê o `render.yaml` sozinho.
3. Quando pedir as variáveis `sync: false`, colar **só no painel do
   Render** (nunca no GitHub nem no chat):
   - `SUPABASE_ANON_KEY`: a chave pública anon (Supabase → Project
     Settings → API Keys).
   - `SUPABASE_SERVICE_ROLE_KEY`: a chave `service_role` do mesmo lugar.
     É segredo: só existe no painel do Render.
4. Confirmar a criação (plano Starter + disco de 1 GB) e aguardar o
   deploy ficar **Live**. A URL será
   `https://crm-complevet-whatsapp.onrender.com` (se o nome estiver
   ocupado, o Render acrescenta um sufixo — usar a URL que ele mostrar).
5. Avisar o Muse com a URL: ele cola em `config.js`
   (`CANAIS_CONFIG.whatsapp.endpoint`), republica o CRM e Mateus conecta
   qualquer número na aba **Conexões** → **Gerar código**.

Nada foi comprado nem conta criada pelo Muse: conta e cartão são do
Mateus.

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
