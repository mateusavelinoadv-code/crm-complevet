// Cole aqui somente a URL do projeto e a chave pública anon do Supabase.
// Nunca cole a chave service_role neste arquivo: ele vai para o GitHub Pages.
window.SUPABASE_CONFIG = {
  url: "https://ybaiivdbxnjmcgcitetp.supabase.co",
  anonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InliYWlpdmRieG5qbWNnY2l0ZXRwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTg0Mzk5MjMsImV4cCI6MjExNDAxNTkyM30.rICHOXXfBqEfAVR-MB7YGxuUOMKINsxBniPEU6Ukk3M"
};

// Estado dos canais (atualizado quando um canal conecta/desconecta).
window.CANAIS_CONFIG = {
  whatsapp: { numero: "+55 62 98161-8773", estado: "aguardando pareamento", detalhe: "Teste autorizado em 28/12/2026 no número corporativo. Digite o código de pareamento no WhatsApp do celular para conectar." },
  instagram: { conta: "@comple_vet", estado: "aguardando autorização", detalhe: "Falta autorizar o acesso no Meta (conta profissional vinculada a uma Página do Facebook e permissão de mensagens). Sem isso, o Instagram não conecta." }
};
