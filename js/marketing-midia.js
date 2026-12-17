/* Arquivos leves no Estúdio (migração 127): prévia de até 500 KB na aprovação e limpeza dos originais
   30 dias depois de a peça ser publicada. Roda no navegador da administração; o banco só aceita as
   colunas da prévia e do prazo pelas funções marketing_set_preview e marketing_mark_purged. */
'use strict';

const MK_MEDIA = { busy: false, tried: new Set() };

// Um quadro do vídeo (1 s, ou o meio se for mais curto) como imagem: é a prévia possível sem guardar o vídeo
async function mkVideoPoster(path) {
  const { data, error } = await mkDb().storage.from('marketing').createSignedUrl(path, 600); if (error) throw error;
  const v = document.createElement('video'); v.crossOrigin = 'anonymous'; v.muted = true; v.preload = 'auto'; v.src = data.signedUrl;
  const wait = ev => new Promise((res, rej) => { v.addEventListener(ev, res, { once: true }); v.addEventListener('error', () => rej(new Error('Vídeo indisponível.')), { once: true }); });
  await wait('loadedmetadata');
  v.currentTime = Math.min(1, (v.duration || 2) / 2); await wait('seeked');
  const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0);
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('Não foi possível gerar a prévia do vídeo.')), 'image/jpeg', 0.85));
}

// Gera e registra a prévia de uma peça aprovada. Devolve true se gravou.
async function mkMakePreview(p) {
  if (!p || p.approval_status !== 'aprovada' || p.originals_purged_at || (p.preview_paths || []).length || !(p.export_paths || []).length) return false;
  const db = mkDb(), stamp = Date.now(), paths = [];
  for (let i = 0; i < p.export_paths.length; i++) {
    const src = p.export_paths[i];
    const raw = mkExtIsVideo(src) ? await mkVideoPoster(src) : await mkSignedBlob(src);
    const blob = await mkFitImage(raw, MK_PREVIEW_KB * 1024, { maxSide: 1080 });
    const path = `previews/${p.id}/${stamp}-${i + 1}.${mkBlobExt(blob)}`;
    await mkUploadBlob(path, blob, blob.type); paths.push(path);
  }
  const { error } = await db.rpc('marketing_set_preview', { p_piece: p.id, p_paths: paths });
  if (error) { db.storage.from('marketing').remove(paths); throw error; }
  return true;
}

// Ao abrir o Estúdio (administração): prévia das aprovadas que ainda não têm e limpeza dos originais vencidos
async function mkMediaSweep() {
  if (MK_MEDIA.busy || !mkIsAdmin() || S.previewRole) return;
  const now = Date.now();
  const noPreview = MK.pieces.filter(p => p.approval_status === 'aprovada' && !p.originals_purged_at && !(p.preview_paths || []).length && (p.export_paths || []).length && !MK_MEDIA.tried.has('p' + p.id));
  const due = MK.pieces.filter(p => p.originals_expire_at && !p.originals_purged_at && (p.preview_paths || []).length && new Date(p.originals_expire_at).getTime() <= now && !MK_MEDIA.tried.has('x' + p.id));
  if (!noPreview.length && !due.length) return;
  MK_MEDIA.busy = true; let changed = 0;
  for (const p of noPreview) {
    MK_MEDIA.tried.add('p' + p.id);
    try { if (await mkMakePreview(p)) changed++; } catch (e) { console.warn('Prévia da peça', p.id, mkErr(e)); }
  }
  for (const p of due) {
    MK_MEDIA.tried.add('x' + p.id);
    try {
      const originals = (p.export_paths || []).filter(x => x.startsWith('pieces/'));
      if (originals.length) { const { error } = await mkDb().storage.from('marketing').remove(originals); if (error) throw error; }
      const { error } = await mkDb().rpc('marketing_mark_purged', { p_piece: p.id }); if (error) throw error;
      originals.forEach(x => MK_RAW.delete(x)); changed++;
    } catch (e) { console.warn('Limpeza da peça', p.id, mkErr(e)); }
  }
  MK_MEDIA.busy = false;
  if (changed) await mkLoad(true);
}
