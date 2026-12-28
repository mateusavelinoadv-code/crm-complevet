# CRM CompleVET — versão web com login

CRM da CompleVET para abrir por link (GitHub Pages), com login por e-mail e
senha e dados na nuvem (Supabase). Funil de atendimento, caixa de entrada,
ficha do lead com conversa registrada, tarefas, cursos, modelos de mensagem
e importar/exportar CSV. Começa vazio, sem nenhum lead.

O WhatsApp conecta pela aba **Conexões**: digite qualquer número, toque em
**Gerar código** e confirme no celular. Quem gera o código e mantém a sessão
é o servidor em `servidor/` (precisa ficar hospedado e ligado; ver
`servidor/README.md` para as opções gratuita e paga). Sem o servidor no ar e
a URL dele em `config.js`, a tela avisa que ele ainda não está ligado. O
Instagram aguarda autorização no Meta.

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
