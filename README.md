# CRM CompleVET — versão web com login

CRM da CompleVET para abrir por link (GitHub Pages), com login por e-mail e
senha e dados na nuvem (Supabase). Aba **💬 Conversas** em primeiro lugar no
menu (lista de conversas, conversa aberta e caixa de resposta), funil de
atendimento, ficha do lead, tarefas, cursos, modelos de mensagem
e importar/exportar CSV. Começa vazio, sem nenhum lead.

O WhatsApp está conectado desde 28/12/2026 às 10:14 no número
62 98161-8773, com a sessão rodando localmente; a aba **Conexões** mostra
esse estado. O servidor em `servidor/` ainda não está hospedado (Render
adiado): gerar código e desconectar pela tela, a entrada automática das
conversas na aba Conversas e o botão **Enviar pelo WhatsApp** (rota
`POST /whatsapp/enviar` do servidor) só funcionam depois da hospedagem e de
preencher a URL do servidor em `config.js`. Até lá, a aba Conversas mostra
esse aviso e permite só registrar a mensagem no CRM, sem enviar.
O Instagram aguarda autorização no Meta.

## Como funciona o acesso

- Cada pessoa da equipe cria a própria conta (e-mail e senha) na tela de login.
- Criar conta **não** libera os dados: só enxerga o CRM quem estiver na tabela
  `equipe_membros` do Supabase, como membro ativo. O isolamento é feito por
  Row Level Security no banco, não só na tela.
- O código pode ficar em repositório público (necessário para o GitHub Pages
  gratuito): nenhum dado de lead vai no código, tudo fica no Supabase.

## Passo a passo para colocar no ar

### 1. Criar o projeto no Supabase (gratuito)

1. Criar conta em https://supabase.com e um projeto novo (região São Paulo).
2. Abrir **SQL Editor**, colar todo o conteúdo de `supabase.sql` e clicar em **Run**.
3. Abrir **Project Settings → API** e copiar:
   - **Project URL** (`https://algumacoisa.supabase.co`)
   - **anon public key** (a identificada como `anon`)
4. Passar só esses dois valores para colar em `config.js`.
   Nunca passar a senha da conta nem a chave `service_role`.
   A chave `anon` é pública por desenho; quem protege os dados é o RLS.

### 2. Publicar no GitHub

1. Criar um repositório novo chamado `crm-complevet`, público e vazio.
2. Na instalação do Muse no GitHub, selecionar esse repositório
   (ou deixar em "All repositories") e salvar.
3. Subir os arquivos desta pasta (`index.html`, `app.js`, `core.js`,
   `config.js` já preenchido, `logo-complevet.jpg`, `README.md`,
   `supabase.sql`, `tests.mjs`).
4. No repositório: **Settings → Pages → Source: Deploy from a branch**,
   branch `main`, pasta `/ (root)`, **Save**.
5. O link fica `https://mateusavelinoadv-code.github.io/crm-complevet/`.

### 3. Liberar a equipe

1. Abrir o link, clicar em **Criar conta** e cadastrar e-mail e senha.
2. No SQL Editor do Supabase, rodar o insert comentado no fim do
   `supabase.sql`, trocando pelo e-mail cadastrado, para virar administrador.
3. Entrar de novo no app: o CRM abre.
4. Para cada pessoa da equipe: ela cria a conta no app e o administrador roda
   o mesmo insert com o e-mail dela e papel `atendente`.
5. Depois que a equipe estiver cadastrada, dá para fechar cadastros novos em
   **Authentication → Providers → Email**, desligando "Allow new users to
   sign up". Mesmo sem desligar, conta nova sem liberação não vê dado nenhum.

## Arquivos

- `index.html` — telas e visual verde da CompleVET
- `app.js` — interface e sincronização
- `core.js` — funil, CSV e cliente Supabase (testável em Node)
- `config.js` — URL do projeto e chave pública `anon`
- `supabase.sql` — tabelas, equipe, RLS e políticas
- `tests.mjs` — testes da lógica e do login com mocks (`node tests.mjs`)
- `logo-complevet.jpg` — logo do escudo com cavalo e cachorro
- `servidor/` — servidor do WhatsApp (código de pareamento, sessão e atendimento)
