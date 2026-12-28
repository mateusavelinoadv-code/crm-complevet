// Cole aqui somente a URL do projeto e a chave pública anon do Supabase.
// Nunca cole a chave service_role neste arquivo: ele vai para o GitHub Pages.
window.SUPABASE_CONFIG = {
  url: "https://ybaiivdbxnjmcgcitetp.supabase.co",
  anonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InliYWlpdmRieG5qbWNnY2l0ZXRwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTg0Mzk5MjMsImV4cCI6MjExNDAxNTkyM30.rICHOXXfBqEfAVR-MB7YGxuUOMKINsxBniPEU6Ukk3M"
};

// Estado dos canais (atualizado quando um canal conecta/desconecta).
window.CANAIS_CONFIG = {
  // endpoint: URL pública do servidor em servidor/ (quem gera o código e
  // segura a sessão). Preencher depois de hospedar; sem ele, a tela avisa
  // que o servidor ainda não está ligado. Nenhuma chave secreta aqui.
  whatsapp: { estado: "conectado", numero: "62 98161-8773", detalhe: "Conectado em 28/12/2026 às 10:14 no número 62 98161-8773. A sessão está rodando localmente; o servidor ainda não está hospedado (Render adiado), então gerar código e desconectar por esta tela só funcionam depois da hospedagem, e as conversas ainda não entram sozinhas na caixa de entrada do CRM.", endpoint: "" },
  instagram: { conta: "@comple_vet", estado: "aguardando autorização", detalhe: "Falta autorizar o acesso no Meta (conta profissional vinculada a uma Página do Facebook e permissão de mensagens). Sem isso, o Instagram não conecta." }
};
