// ============================================================
// Apollo Peneira — e-mail de confirmação da inscrição (migração 128)
// Criar em https://script.google.com ENTRANDO COM apollovoleibol@gmail.com (o e-mail sai da conta dona do script).
// 1. Novo projeto "Apollo Peneira", colar este arquivo inteiro.
// 2. Configurações do projeto → Propriedades do script → adicionar PENEIRA_SECRET com um segredo longo (o mesmo
//    valor vai para o segredo PENEIRA_MAIL_SECRET do Supabase). O segredo nunca fica no código.
// 3. Implantar → Nova implantação → App da Web: Executar como "Eu", Quem pode acessar "Qualquer pessoa".
// 4. Copiar a URL /exec para o segredo PENEIRA_MAIL_URL do Supabase.
// Sem o segredo certo, nada é enviado.
// ============================================================

function doPost(e) {
  try {
    var p = JSON.parse(e.postData.contents);
    var secret = PropertiesService.getScriptProperties().getProperty('PENEIRA_SECRET');
    if (!secret || !p.secret || !iguais(String(p.secret), secret)) return json({ success: false, error: 'Não autorizado' });
    var to = String(p.to || '').trim();
    if (!/^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(to)) return json({ success: false, error: 'Destinatário inválido' });
    if (!p.subject || !(p.html || p.text)) return json({ success: false, error: 'Mensagem vazia' });
    if (MailApp.getRemainingDailyQuota() < 1) return json({ success: false, error: 'Cota diária de e-mails do Google esgotada. Tente amanhã.' });
    MailApp.sendEmail({
      to: to,
      subject: String(p.subject).slice(0, 200),
      body: String(p.text || ''),
      htmlBody: p.html ? String(p.html) : undefined,
      name: p.name || 'Apollo Voleibol',
      replyTo: 'apollovoleibol@gmail.com'
    });
    return json({ success: true, quota: MailApp.getRemainingDailyQuota() });
  } catch (err) {
    return json({ success: false, error: String(err.message || err) });
  }
}

// Health-check: abrir a URL /exec no navegador mostra se está no ar (não envia nada)
function doGet() {
  return json({ status: 'Apollo Peneira online' });
}

// Comparação sem atalho (não revela pelo tempo quantos caracteres batem)
function iguais(a, b) {
  var diff = a.length ^ b.length;
  for (var i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
