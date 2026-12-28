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
  whatsapp: { estado: "não conectado", detalhe: "Digite qualquer número, toque em Gerar código e confirme no WhatsApp do celular em Aparelhos conectados.", endpoint: "" },
  instagram: { conta: "@comple_vet", estado: "aguardando autorização", detalhe: "Falta autorizar o acesso no Meta (conta profissional vinculada a uma Página do Facebook e permissão de mensagens). Sem isso, o Instagram não conecta." }
};
