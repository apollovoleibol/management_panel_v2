/* Estúdio de peças · peça pronta (feita em outra ferramenta) e valor do trabalho.
   A pessoa do Marketing envia os arquivos prontos com o valor em reais; a aprovação é a mesma das peças do Estúdio.
   Regras e travas no banco (migração 125). Depende de marketing.js e marketing-studio-core.js. */
'use strict';

const MK_EXT_WAIT = new Set(), MK_EXT_FAIL = new Set();
const mkIsExt = p => p && p.source === 'externa';
const mkExtLabel = fmt => MK_EXT_FORMATS[fmt] || fmt;
const mkExtIsVideo = path => /\.(mp4|mov)$/i.test(path);
const mkExtExt = f => ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/quicktime': 'mov' })[f.type] || 'bin';
const mkCentsInput = c => c == null ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Campo de valor usado no envio de peça pronta e no envio das peças do Estúdio
function mkPriceFields(prefix, { price = null, inFee = false, campaignId = '' } = {}) {
  return `<div class="field"><label for="${prefix}Price">Valor do seu trabalho (R$) *</label>
      <input class="input" id="${prefix}Price" inputmode="decimal" placeholder="Ex.: 150,00" value="${esc(mkCentsInput(price))}" ${inFee ? 'disabled' : ''}>
      <span class="hint">Entra na folha de pagamento quando a peça for aprovada. Use 0 se não houver cobrança.</span></div>
    <label class="check mk-fee" ${campaignId ? '' : 'hidden'}><input type="checkbox" id="${prefix}Fee" ${inFee ? 'checked' : ''}> Incluída no valor combinado da campanha (sem valor próprio)</label>`;
}
function mkReadPrice(prefix, campaignId) {
  const fee = !!campaignId && !!$('#' + prefix + 'Fee')?.checked;
  if (fee) return { in_campaign_fee: true, price_cents: null };
  const c = mkParseBrl($('#' + prefix + 'Price').value);
  if (c === null) return { error: 'Informe o valor do seu trabalho.' };
  if (Number.isNaN(c)) return { error: 'Valor inválido. Use, por exemplo, 150,00.' };
  return { in_campaign_fee: false, price_cents: c };
}
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'mkxFee' || t.id === 'mksFee') { const p = $('#' + t.id.slice(0, 3) + 'Price'); if (p) p.disabled = t.checked; }
  if (t.id === 'mkxCamp') { const box = $('#mkxFee')?.closest('.mk-fee'); if (box) { box.hidden = !t.value; if (!t.value) { $('#mkxFee').checked = false; $('#mkxPrice').disabled = false; } } }
  if (t.id === 'mkxFiles') { const out = $('#mkxPicked'); if (out) out.textContent = t.files.length ? Array.from(t.files).map(f => f.name).join(', ') : ''; }
});

// Peça do Estúdio: pergunta o valor antes de enviar. Devolve { price_cents, in_campaign_fee } ou null.
function mkAskPrice(ed) {
  return new Promise(res => {
    const d = $('#dlg2');
    d.innerHTML = `<div class="d-head"><div><h2 id="dlg2Title">Enviar para aprovação</h2></div></div><div class="d-body">
      <p class="muted" style="margin-top:0">A peça será exportada, ficará bloqueada para edição e os administradores serão avisados.</p>
      ${mkPriceFields('mks', { price: ed.price_cents ?? null, inFee: !!ed.in_campaign_fee, campaignId: ed.campaignId })}
      <div class="banner warn" id="mksErr" hidden></div></div>
      <div class="d-foot"><button class="btn" data-r="no">Cancelar</button><button class="btn primary" data-r="yes">Enviar para aprovação</button></div>`;
    d.onclick = e => {
      const b = e.target.closest('[data-r]'); if (!b) return;
      if (b.dataset.r === 'no') { d.close(); return res(null); }
      const v = mkReadPrice('mks', ed.campaignId);
      if (v.error) return mkDialogErr('mksErr', v.error);
      d.close(); res(v);
    };
    d.oncancel = () => res(null); d.showModal(); setTimeout(() => $('#mksPrice')?.focus(), 30);
  });
}

/* ─── Formulário: enviar ou corrigir uma peça pronta ─── */
function mkExtForm(id) {
  if (!mkCan('studio')) return toast('Seu perfil não pode enviar peças.', true);
  const p = id ? mkPiece(id) : { title: '', format: 'feed', campaign_id: '', price_cents: null, in_campaign_fee: false, export_paths: [] };
  if (!p) return;
  const fmts = Object.entries(MK_EXT_FORMATS).map(([k, l]) => `<option value="${k}" ${p.format === k ? 'selected' : ''}>${esc(l)}</option>`).join('');
  openDialog(dHead('Peça pronta', id ? 'Corrigir e reenviar' : 'Enviar peça pronta', 'Para artes feitas em outra ferramenta. A peça passa pela mesma aprovação das criadas no Estúdio.') + `<form class="d-body" novalidate>
    ${id && p.review_note ? `<div class="banner warn">${icon('alert')}<span><b>Motivo da reprovação:</b> ${esc(p.review_note)}</span></div>` : ''}
    <div class="field"><label for="mkxTitle">Nome da peça *</label><input class="input" id="mkxTitle" maxlength="140" value="${esc(p.title)}" placeholder="Ex.: Convocação Sub-15 para a final"></div>
    <div class="row2"><div class="field"><label for="mkxFmt">Formato</label><select class="select" id="mkxFmt">${fmts}</select></div>
      <div class="field"><label for="mkxCamp">Campanha</label><select class="select" id="mkxCamp"><option value="">Sem campanha</option>${MK.campaigns.map(c => `<option value="${c.id}" ${p.campaign_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div></div>
    <div class="field"><label for="mkxFiles">Arquivos${id ? '' : ' *'}</label><input class="input" type="file" id="mkxFiles" multiple accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime">
      <span class="hint">${id && p.export_paths?.length ? `Já enviados: ${p.export_paths.length} arquivo(s). Escolha novos só se quiser trocar. ` : ''}Imagens PNG, JPG ou WEBP (até 10 no carrossel): o Huddle reduz cada uma para até 5&nbsp;MB. Ou um vídeo MP4/MOV com até 20&nbsp;MB.</span>
      <span class="hint" id="mkxPicked"></span></div>
    ${mkPriceFields('mkx', { price: p.price_cents, inFee: p.in_campaign_fee, campaignId: p.campaign_id })}
    <div class="banner warn" id="mkxErr" hidden></div></form>
  <div class="d-foot"><button class="btn" data-act="close-dialog">Cancelar</button><button class="btn primary" data-mk="ext-send" data-id="${id || ''}">${icon('shield')} Enviar para aprovação</button></div>`);
}
async function mkExtSend(id, btn) {
  const p = id ? mkPiece(id) : null;
  const title = $('#mkxTitle').value.trim(), format = $('#mkxFmt').value, campaign = $('#mkxCamp').value || '';
  const files = Array.from($('#mkxFiles').files || []);
  if (title.length < 2) return mkDialogErr('mkxErr', 'Dê um nome à peça.');
  if (p && !files.length && !p.export_paths?.length) return mkDialogErr('mkxErr', 'Escolha o arquivo da peça.');
  if (files.length || !p) { const prob = mkExtFilesProblem(format, files); if (prob) return mkDialogErr('mkxErr', prob); }
  else if ((format === 'video') !== mkExtIsVideo(p.export_paths[0] || '') || (format !== 'carousel' && format !== 'video' && p.export_paths.length > 1))
    return mkDialogErr('mkxErr', 'O formato mudou: escolha os arquivos de novo.');
  const price = mkReadPrice('mkx', campaign);
  if (price.error) return mkDialogErr('mkxErr', price.error);
  if (btn) { btn.disabled = true; btn.textContent = 'Enviando…'; }
  const db = mkDb(), row = { title, format, campaign_id: campaign || null, ...price };
  try {
    let pid = id;
    if (pid) { const { error } = await db.from('marketing_pieces').update(row).eq('id', pid); if (error) throw error; }
    else {
      const { data, error } = await db.from('marketing_pieces').insert({ ...row, source: 'externa', template_id: null, slides: [] }).select('id').single();
      if (error) throw error; pid = data.id;
      if (btn) btn.dataset.id = pid; // nova tentativa depois de falha no envio atualiza a mesma peça
    }
    let paths = p?.export_paths || [];
    if (files.length) {
      const stamp = Date.now(); paths = [];
      for (let i = 0; i < files.length; i++) {
        // Imagem acima de 5 MB é reduzida no navegador antes de subir; vídeo sobe como está (até 20 MB)
        if (btn && files.length > 1) btn.textContent = `Enviando ${i + 1} de ${files.length}…`;
        const blob = MK_EXT_VIDEO.includes(files[i].type) ? files[i] : await mkFitImage(files[i], MK_IMG_MAX_MB * MB);
        const path = `pieces/${pid}/${stamp}-${i + 1}.${mkBlobExt(blob)}`;
        await mkUploadBlob(path, blob, blob.type); paths.push(path);
      }
    }
    const { error } = await db.from('marketing_pieces').update({ approval_status: 'em_aprovacao', export_paths: paths }).eq('id', pid);
    if (error) throw error;
    if (files.length && p?.export_paths?.length) db.storage.from('marketing').remove(p.export_paths.filter(x => x.startsWith('pieces/')));
    closeDialog(); toast('Peça enviada. Os administradores foram avisados.'); await mkLoad(true);
  } catch (e) {
    mkDialogErr('mkxErr', mkErr(e)); await mkLoad(true);
    if (btn) { btn.disabled = false; btn.innerHTML = `${icon('shield')} Enviar para aprovação`; }
  }
}

/* ─── Ver uma peça pronta: arquivos, valor, aprovar ou reprovar ─── */
function mkExtView(id) {
  const p = mkPiece(id); if (!p) return;
  const admin = mkIsAdmin(), camp = mkCampaign(p.campaign_id), price = mkPriceLabel(p), paths = mkShownPaths(p), media = mkMediaNote(p);
  const canFix = ['rascunho', 'reprovada'].includes(p.approval_status) && mkCan('studio');
  const canDel = mkCan('studio') && (admin || !['em_aprovacao', 'aprovada'].includes(p.approval_status));
  openDialog(dHead('Peça pronta', esc(p.title), '') + `<div class="d-body">
    <div class="mk-ext-meta">${mkTag(MK_APPR[p.approval_status])}<span>${esc(mkExtLabel(p.format))}</span>${camp ? `<span>${esc(camp.name)}</span>` : ''}${price ? `<span class="mk-price">${esc(price)}</span>` : ''}${p.submitted_at ? `<span class="hint">enviada em ${mkWhen(p.submitted_at)}</span>` : ''}</div>
    ${media ? `<div class="banner note">${icon('info')}<span>${esc(media)}</span></div>` : ''}
    ${p.approval_status === 'reprovada' && p.review_note ? `<div class="banner warn">${icon('alert')}<span><b>Reprovada:</b> ${esc(p.review_note)}</span></div>` : ''}
    <div class="mk-ext-files">${paths.map((x, i) => `<figure class="mk-ext-file" data-path="${esc(x)}"><span class="muted small">carregando…</span><figcaption>${paths.length > 1 ? `${i + 1} de ${paths.length}` : ''}</figcaption></figure>`).join('') || '<p class="hint">Nenhum arquivo enviado ainda.</p>'}</div></div>
  <div class="d-foot">${canDel ? `<button class="btn danger left" data-mk="ext-del" data-id="${p.id}">${icon('trash')} Excluir</button>` : ''}
    ${paths.length ? `<button class="btn" data-mk="ext-download" data-id="${p.id}">${icon('download')} Baixar</button>` : ''}
    ${canFix ? `<button class="btn primary" data-mk="ext-edit" data-id="${p.id}">${p.approval_status === 'reprovada' ? 'Corrigir e reenviar' : 'Enviar para aprovação'}</button>` : ''}
    ${admin && p.approval_status === 'em_aprovacao' ? `<button class="btn danger" data-mk="ext-reject" data-id="${p.id}">${icon('x')} Reprovar</button><button class="btn ok" data-mk="ext-approve" data-id="${p.id}">${icon('check')} Aprovar</button>` : ''}</div>`, 'mk-wide');
  mkExtLoadFiles(p);
}
async function mkExtLoadFiles(p) {
  for (const path of mkShownPaths(p)) {
    const fig = document.querySelector(`.mk-ext-file[data-path="${CSS.escape(path)}"]`); if (!fig) continue;
    try {
      if (mkExtIsVideo(path)) {
        const { data, error } = await mkDb().storage.from('marketing').createSignedUrl(path, 600); if (error) throw error;
        fig.firstElementChild.outerHTML = `<video controls preload="metadata" src="${esc(data.signedUrl)}"></video>`;
      } else fig.firstElementChild.outerHTML = `<img alt="" src="${await mkResolveImage(path)}">`;
    } catch (e) { fig.firstElementChild.textContent = 'Arquivo indisponível.'; }
  }
}
async function mkExtDownload(id) {
  const p = mkPiece(id); if (!p) return;
  try {
    const base = `apollo-${mkSlug(p.title)}${p.originals_purged_at ? '-previa' : ''}`, paths = mkShownPaths(p);
    const ext = x => x.split('.').pop();
    if (paths.length === 1) return mkSaveAs(await mkSignedBlob(paths[0]), `${base}.${ext(paths[0])}`);
    const zip = new JSZip();
    for (let i = 0; i < paths.length; i++) zip.file(`${base}-${i + 1}.${ext(paths[i])}`, await mkSignedBlob(paths[i]));
    mkSaveAs(await zip.generateAsync({ type: 'blob' }), `${base}.zip`);
  } catch (e) { toast('Não foi possível baixar: ' + mkErr(e), true); }
}
async function mkExtDelete(id) {
  const p = mkPiece(id); if (!p) return;
  if (!await confirmBox({ title: 'Excluir a peça?', text: `“${esc(p.title)}” e seus arquivos serão removidos. Posts ligados continuam, sem peça.`, ok: 'Excluir', danger: true })) return;
  const { error } = await mkDb().from('marketing_pieces').delete().eq('id', id);
  if (error) return toast(mkErr(error), true);
  const files = [...(p.export_paths || []), ...(p.preview_paths || [])];
  if (files.length) mkDb().storage.from('marketing').remove(files);
  closeDialog(); toast('Peça excluída.'); await mkLoad(true);
}
// Miniatura do cartão: primeira imagem ou ícone de vídeo
function mkExtThumb(p) {
  const path = mkThumbPath(p);
  if (!path) return '<span class="muted small">sem arquivo</span>';
  if (mkExtIsVideo(path)) return `<span class="mk-ext-video">${icon('file')}<small>Vídeo</small></span>`;
  if (MK_RAW.has(path)) return `<img class="mk-ext-img" alt="" src="${MK_RAW.get(path)}">`;
  if (MK_EXT_FAIL.has(path)) return '<span class="muted small">arquivo indisponível</span>';
  if (!MK_EXT_WAIT.has(path)) { MK_EXT_WAIT.add(path); mkResolveImage(path).then(() => { if (S.page === 'studio' && !MK.ed) render(); }).catch(() => MK_EXT_FAIL.add(path)).finally(() => MK_EXT_WAIT.delete(path)); }
  return '<span class="muted small">carregando…</span>';
}
