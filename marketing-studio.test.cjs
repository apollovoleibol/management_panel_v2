const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const ctx = vm.createContext({ module: { exports: {} } });
vm.runInContext(fs.readFileSync(__dirname + '/js/marketing-studio-core.js', 'utf8'), ctx);
const C = ctx.module.exports;
vm.runInContext(fs.readFileSync(__dirname + '/js/marketing-layouts.js', 'utf8'), ctx);
const L = ctx.module.exports;
const pricing = { text: { input: 0.3, output: 2.5 }, image: { unit: 0.039 }, video: { unit: 0.15 } };
const assets = Object.fromEntries(Object.keys(C.MK_LOGOS).map(k => [k, 'data:image/png;base64,' + k]));
const render = (slide, fmt, i = 0, n = 1, strip = [], sv = {}) => C.mkSlideHtml(slide, fmt, { assets }, i, n, strip, sv);
const withPhoto = (slide, lay) => { for (const e of slide.e) if (e.type === 'image') { slide.v[e.slot] = 'x'; C.MK_BMP.set(C.mkImgKey(e, 'x'), 'data:image/jpeg;base64,AA'); } return slide; };

test('todo layout renderiza nos formatos aceitos, em XHTML válido e sem valores soltos', () => {
  assert.ok(L.MK_LAYOUTS.length >= 9);
  for (const lay of L.MK_LAYOUTS) {
    assert.ok(lay.formats.length && lay.formats.every(f => C.MK_FORMATS[f]), lay.id);
    for (const f of lay.formats) {
      const html = render(withPhoto(C.mkNewSlide(lay)), f);
      assert.match(html, new RegExp(`width:${C.MK_FORMATS[f].w}px;height:${C.MK_FORMATS[f].h}px`), `${lay.id}/${f}`);
      assert.ok(!/undefined|NaN|\[object/.test(html), `${lay.id}/${f} contém valor inválido`);
      assert.ok(!/<(img|br)(?![^>]*\/>)[^>]*>/.test(html), `${lay.id}/${f}: tag não fechada (precisa ser XHTML)`);
    }
  }
});

test('logo automática: assinatura branca em fundo escuro e azul em fundo claro; só as logos escolhidas existem', () => {
  assert.deepEqual(Object.keys(C.MK_LOGOS).sort(), ['assinatura-azul', 'assinatura-branca', 'assinatura-cinza', 'assinatura-vermelha', 'selo-azul', 'selo-contorno', 'selo-contorno-vermelho']);
  const dark = render(C.mkNewSlide(L.mkBaseLayout('numero')), 'feed'), light = render(C.mkNewSlide(L.mkBaseLayout('comunicado')), 'feed');
  assert.ok(dark.includes('base64,assinatura-branca') && !dark.includes('base64,assinatura-azul'));
  assert.ok(light.includes('base64,assinatura-azul') && !light.includes('base64,assinatura-branca'));
  const slide = C.mkNewSlide(L.mkBaseLayout('numero')); slide.e.find(e => e.type === 'logo').variant = 'selo-contorno';
  assert.ok(render(slide, 'feed').includes('base64,selo-contorno'));
});

test('elemento oculto some, estilo por elemento é aplicado e texto é escapado', () => {
  const slide = C.mkNewSlide(L.mkBaseLayout('destaque'));
  slide.v.title = 'Vôlei <b>&</b>'; slide.e.find(e => e.id === 'kicker').hid = true; slide.e.find(e => e.id === 'subtitle').st.color = 'navy';
  const html = render(slide, 'feed');
  assert.ok(!html.includes('data-el="kicker"') && html.includes('Vôlei &lt;b&gt;&amp;&lt;/b&gt;'));
  assert.match(html, /data-el="subtitle"[^>]*color:#0f1332/);
});

test('geometria: mover e redimensionar preserva a âncora (topo/base em u ou %) e a ida e volta é exata', () => {
  const f = C.MK_FORMATS.feed, Hu = f.h / f.w * 100;
  for (const base of [{ t: 10 }, { tp: 20 }, { b: 12 }, { bp: 8 }]) {
    const el = { x: 7, w: 40, h: 10, ...base }, r = C.mkRectU(el, f), keys = Object.keys(base)[0];
    r.x += 5; r.y += 3; r.w += 4; r.h += 2; C.mkSetRectU(el, f, r);
    assert.ok(el[keys] != null && Object.keys(el).filter(k => ['t', 'tp', 'b', 'bp'].includes(k)).length === 1, 'âncora preservada');
    const r2 = C.mkRectU(el, f);
    assert.ok(Math.abs(r2.x - r.x) < 0.11 && Math.abs(r2.y - r.y) < 0.11 && Math.abs(r2.w - r.w) < 0.11 && Math.abs(r2.h - r.h) < 0.11, JSON.stringify(base));
  }
  assert.ok(Math.abs(Hu - 125) < 0.001);
});

test('pressão: sem textura é sólida; com textura varia, entra e levanta no fim; opacidade cresce com a pressão', () => {
  const solid = Array.from({ length: 21 }, (_, i) => C.mkPressureAt(i / 20, 5, 0));
  assert.ok(solid[10] > 0.95);
  const tex = Array.from({ length: 41 }, (_, i) => C.mkPressureAt(i / 40, 5, 0.8)), min = Math.min(...tex), max = Math.max(...tex);
  assert.ok(max - min > 0.25, 'a pressão precisa variar para a textura aparecer');
  const soft = [0, 0.5, 1].map(t => C.mkPressureAt(t, 5, 0.1)); assert.ok(soft[0] < soft[1] && soft[2] < soft[1], 'entra e levanta no fim');
  assert.ok(C.mkStampAlpha(0.2, 0.26) < C.mkStampAlpha(0.5, 0.26) && C.mkStampAlpha(0.5, 0.26) < C.mkStampAlpha(1, 0.26));
  assert.equal(C.mkPressureAt(0.3, 9, 0.6), C.mkPressureAt(0.3, 9, 0.6), 'determinístico: o mesmo desenho renderiza igual sempre');
  assert.equal(C.mkSimplify([[0, 0, 1], [0.1, 0, 1], [5, 0, 1], [5.2, 0, 1], [9, 0, 1]], 1).length, 3);
});

test('duotone usa só as cores da paleta: preto vira sombra, branco vira luz, intensidade 0 mantém a foto', () => {
  const navy = C.mkRgb('navy'), red = C.mkRgb('red');
  const px = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]);
  C.mkDuotonePixels(px, navy, red, 1, 1, 0, true);
  assert.equal(JSON.stringify([...px.slice(0, 3)]), JSON.stringify(navy)); assert.equal(JSON.stringify([...px.slice(4, 7)]), JSON.stringify(red));
  const keep = new Uint8ClampedArray([10, 20, 30, 255]); C.mkDuotonePixels(keep, navy, red, 0, 1, 0, true);
  assert.equal(JSON.stringify([...keep.slice(0, 3)]), '[10,20,30]');
});

test('carrossel: elemento contínuo atravessa as lâminas deslocado de 100u por lâmina', () => {
  const slide = C.mkNewSlide(L.mkBaseLayout('conteudo')), strip = L.MK_STRIP_PRESETS.pincelada.build(3);
  C.MK_BMP.set(C.mkBrushKey(strip[0], C.MK_FORMATS.carousel), 'data:image/png;base64,AA');
  const left = i => Number(render(slide, 'carousel', i, 3, strip).match(new RegExp(`data-el="${strip[0].id}"[^>]*left:(-?[\\d.]+)px`))[1]);
  assert.ok(Math.abs((left(0) - left(1)) - 1080) < 0.01 && Math.abs((left(1) - left(2)) - 1080) < 0.01);
});

test('trocar o layout mantém o que já foi escrito nos campos de mesmo nome', () => {
  const slide = C.mkNewSlide(L.mkBaseLayout('destaque')); slide.v.title = 'Meu título'; slide.v.photo = 'storage:uploads/a.jpg';
  const next = C.mkApplyLayout(slide, L.mkBaseLayout('conteudo'));
  assert.equal(next.l, 'conteudo'); assert.equal(next.v.title, 'Meu título'); assert.equal(next.v.photo, 'storage:uploads/a.jpg');
  assert.ok(next.e !== L.mkBaseLayout('conteudo').els, 'a lâmina tem a própria cópia dos elementos');
});

test('validação aponta texto acima do limite e foto obrigatória ausente', () => {
  const slide = C.mkNewSlide(L.mkBaseLayout('pessoa')); slide.v.name = 'x'.repeat(60);
  const issues = C.mkValidate(slide);
  assert.ok(issues.some(i => /Nome/.test(i)) && issues.some(i => /sem imagem/.test(i)));
});

test('calculadora: texto por tokens, imagem e vídeo por unidade, em reais', () => {
  const e = C.mkEstimate({ copies: [{ briefChars: 320, slots: [28, 42, 110] }], images: 2, reviews: 1, videoSeconds: 6 }, pricing, 5.5);
  const by = Object.fromEntries(e.lines.map(l => [l.label, l])), img = by['Imagens (Gemini)'], vid = by['Vídeo (Veo)'], copy = by['Textos (Gemini)'];
  assert.ok(Math.abs(img.usdMax - 0.078) < 1e-9 && img.usdMin === img.usdMax);
  assert.ok(Math.abs(vid.usdMax - 0.9) < 1e-9 && Math.abs(vid.brlMax - 0.9 * 5.5) < 1e-9);
  assert.equal(copy.tokens.input, 220 + C.mkTok(320) + 45 * 3);
  assert.ok(copy.usdMax > copy.usdMin && copy.usdMin > 0);
  assert.equal(C.mkEstimate({}, pricing, 5.5).lines.length, 0);
  assert.equal(C.mkBrl(0.004), '< R$ 0,01'); assert.equal(C.mkRange(0.5, 0.5), C.mkBrl(0.5));
});

test('degradê usa uma só cor da paleta indo até transparente; texto vazado usa contorno', () => {
  const slide = C.mkNewSlide(L.mkBaseLayout('destaque')), html = render(slide, 'feed');
  assert.match(html, /data-el="fade"[^>]*linear-gradient\(to top,rgba\(15,19,50,1\) 0%,rgba\(15,19,50,1\) 18%,rgba\(15,19,50,0\) 100%\)/);
  const echo = render(C.mkNewSlide(L.mkBaseLayout('peneira')), 'feed');
  assert.match(echo, /data-el="echo"[^>]*color:transparent;-webkit-text-stroke:[\d.]+px #ffffff/);
});

test('foto vazia: espaço reservado só no editor, nunca na exportação', () => {
  const slide = C.mkNewSlide(L.mkBaseLayout('destaque'));
  assert.ok(!C.mkSlideHtml(slide, 'feed', { assets }).includes('Arraste uma foto aqui'));
  assert.ok(C.mkSlideHtml(slide, 'feed', { assets, ph: true }).includes('Arraste uma foto aqui'));
});

test('fundo contínuo marcado como frente fica por cima dos elementos da lâmina', () => {
  const slide = C.mkNewSlide(L.mkBaseLayout('conteudo')), strip = L.MK_STRIP_PRESETS.linha.build(2);
  const html = render(slide, 'carousel', 0, 2, strip);
  assert.ok(html.indexOf('data-el="sp-line"') > html.indexOf('data-el="body"'), 'na frente');
  const back = render(slide, 'carousel', 0, 2, strip.map(e => ({ ...e, front: false })));
  assert.ok(back.indexOf('data-el="sp-line"') < back.indexOf('data-el="body"'), 'atrás');
});

test('biblioteca: layout em branco e textos prontos renderizam com a marca', () => {
  assert.equal(L.mkBaseLayout('branco').id, 'branco');
  const slide = C.mkNewSlide(L.MK_BLANK);
  for (const p of L.MK_TEXT_PRESETS) { slide.e.push({ id: 'p_' + p.k, type: 'text', slot: 'p_' + p.k, x: 6, w: p.el.w, t: 10, lines: p.el.lines, inl: p.el.inl, st: p.el.st }); slide.v['p_' + p.k] = p.def; }
  const html = render(slide, 'story');
  for (const p of L.MK_TEXT_PRESETS) assert.ok(html.includes(`data-el="p_${p.k}"`), p.k);
  assert.ok(!/undefined|NaN/.test(html));
});

test('portfólio de layouts: ids únicos, categoria válida, campos únicos por layout e textos de exemplo dentro do limite', () => {
  const ids = L.MK_LAYOUTS.map(l => l.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const original of ['destaque', 'resultado', 'comunicado', 'atleta', 'foto', 'numero']) assert.ok(ids.includes(original), `layout original ${original} preservado`);
  assert.ok(L.MK_LAYOUTS.length >= 25);
  for (const lay of L.MK_LAYOUTS) {
    assert.ok(L.mkCats.includes(lay.cat), `${lay.id}: categoria`);
    const slots = lay.els.filter(e => e.slot).map(e => e.slot), elIds = lay.els.map(e => e.id);
    assert.equal(new Set(slots).size, slots.length, `${lay.id}: campos repetidos`);
    assert.equal(new Set(elIds).size, elIds.length, `${lay.id}: elementos com id repetido`);
    for (const e of lay.els) if (e.type === 'text') assert.ok(!e.max || String(e.def).length <= e.max, `${lay.id}/${e.id}: exemplo maior que o limite`);
  }
});

test('peça pronta: valor em reais vira centavos e valores inválidos são recusados', () => {
  assert.equal(C.mkParseBrl('150'), 15000);
  assert.equal(C.mkParseBrl('150,5'), 15050);
  assert.equal(C.mkParseBrl('R$ 1.250,00'), 125000);
  assert.equal(C.mkParseBrl('1.250'), 125000);
  assert.equal(C.mkParseBrl('80.5'), 8050);
  assert.equal(C.mkParseBrl('0'), 0);
  assert.equal(C.mkParseBrl(''), null);
  for (const bad of ['abc', '-10', '1,234', '10,5,0', '200000']) assert.ok(Number.isNaN(C.mkParseBrl(bad)), bad);
});

test('peça pronta: arquivos conferidos por formato, tipo e tamanho', () => {
  const img = { type: 'image/png', size: 1e6 }, mp4 = { type: 'video/mp4', size: 15e6 }, mov = { type: 'video/quicktime', size: 1e6 };
  assert.equal(C.mkExtFilesProblem('feed', [img]), '');
  assert.match(C.mkExtFilesProblem('feed', []), /Escolha/);
  assert.match(C.mkExtFilesProblem('feed', [img, img]), /Carrossel/);
  assert.equal(C.mkExtFilesProblem('carousel', Array(10).fill(img)), '');
  assert.match(C.mkExtFilesProblem('carousel', Array(11).fill(img)), /10/);
  assert.equal(C.mkExtFilesProblem('video', [mp4]), '');
  assert.equal(C.mkExtFilesProblem('video', [mov]), '');
  assert.match(C.mkExtFilesProblem('video', [img]), /MP4/);
  assert.match(C.mkExtFilesProblem('story', [mp4]), /Vídeo/);
  // 127: imagem grande passa (o navegador reduz para 5 MB); acima de 60 MB, não; vídeo até 20 MB
  assert.equal(C.mkExtFilesProblem('feed', [{ type: 'image/png', size: 51 * 1024 * 1024 }]), '');
  assert.match(C.mkExtFilesProblem('feed', [{ type: 'image/png', size: 61 * 1024 * 1024 }]), /60 MB/);
  assert.match(C.mkExtFilesProblem('video', [{ type: 'video/mp4', size: 21 * 1024 * 1024 }]), /20 MB/);
  assert.match(C.mkExtFilesProblem('feed', [{ type: 'application/pdf', size: 10 }]), /PNG/);
});

test('peça pronta: rótulo do valor', () => {
  assert.equal(C.mkPriceLabel({ price_cents: 15000 }).replace(/\s/g, ' '), 'R$ 150,00');
  assert.equal(C.mkPriceLabel({ price_cents: 0 }), 'Sem cobrança');
  assert.equal(C.mkPriceLabel({ in_campaign_fee: true, price_cents: null }), 'Incluída na campanha');
  assert.equal(C.mkPriceLabel({ price_cents: null }), '');
  assert.equal(C.MK_EXT_FORMATS.video, 'Vídeo');
});

test('migração 125: valor obrigatório no envio e travado depois, layout opcional só para peça pronta', () => {
  const sql = fs.readFileSync(__dirname + '/supabase/migrations/125_pecas_prontas_valor.sql', 'utf8');
  assert.match(sql, /check \(source = 'externa' or template_id is not null\)/);
  assert.match(sql, /format <> 'video' or source = 'externa'/);
  assert.match(sql, /new\.price_cents is null and not new\.in_campaign_fee/);
  assert.match(sql, /or new\.price_cents is distinct from old\.price_cents or new\.in_campaign_fee is distinct from old\.in_campaign_fee\) then\s+raise exception 'Peça em aprovação/);
  assert.match(sql, /new\.source := old\.source/);
  assert.match(sql, /A aprovação não altera o valor/);
  assert.match(sql, /file_size_limit = 52428800/);
  assert.ok(fs.existsSync(__dirname + '/supabase/migrations/ROLLBACK_125.sql') && fs.existsSync(__dirname + '/supabase/migrations/VERIFY_125.sql'));
});

// Codificador falso: o tamanho cresce com a área e a qualidade, como num JPEG de verdade
const fakeIo = log => ({
  decode: async b => ({ w: b.w, h: b.h }),
  encode: async (img, w, h, q) => { log.push([w, h, q]); return { size: Math.round(w * h * q * 1.2), type: 'image/jpeg' }; },
});
test('127: imagem pequena sobe como está; grande é reduzida até caber em 5 MB, primeiro pela qualidade', async () => {
  const log = [], small = { size: 900e3, type: 'image/png', w: 1080, h: 1350 };
  assert.equal(await C.mkFitImage(small, 5 * 1024 * 1024, {}, fakeIo(log)), small); assert.equal(log.length, 0);
  const big = { size: 40e6, type: 'image/png', w: 6000, h: 4000 };
  const out = await C.mkFitImage(big, 5 * 1024 * 1024, {}, fakeIo(log));
  assert.ok(out.size <= 5 * 1024 * 1024); assert.equal(out.type, 'image/jpeg');
  assert.equal(Math.max(log[0][0], log[0][1]), 4096, 'nunca passa de 4096 px no lado maior');
  assert.ok(log.slice(0, 3).every(([w]) => w === log[0][0]), 'baixa a qualidade antes de baixar a resolução');
  assert.ok(log.every(([, , q]) => q >= 0.6));
});
test('127: prévia de até 500 KB com no máximo 1080 px; WEBP e HEIC grandes viram JPEG', async () => {
  const log = [], out = await C.mkFitImage({ size: 3e6, type: 'image/webp', w: 1080, h: 1920 }, 500 * 1024, { maxSide: 1080 }, fakeIo(log));
  assert.ok(out.size <= 500 * 1024); assert.ok(log.every(([w, h]) => Math.max(w, h) <= 1080));
  const heic = await C.mkFitImage({ size: 2e6, type: 'image/heic', w: 800, h: 600 }, 5 * 1024 * 1024, {}, fakeIo([]));
  assert.equal(heic.type, 'image/jpeg', 'formato fora da lista é convertido mesmo se for pequeno');
  await assert.rejects(C.mkFitImage({ size: 9e9, type: 'image/png', w: 100, h: 100 }, 10, {}, fakeIo([])), /reduzir/);
});
test('127: depois de apagado o original, a tela mostra e baixa só a prévia; aviso do prazo', () => {
  const p = { export_paths: ['pieces/a/1.png'], preview_paths: ['previews/a/1.jpg'], originals_expire_at: null, originals_purged_at: null };
  assert.deepEqual([...C.mkShownPaths(p)], ['pieces/a/1.png']); assert.equal(C.mkThumbPath(p), 'previews/a/1.jpg');
  assert.equal(C.mkMediaNote(p), '');
  assert.match(C.mkMediaNote({ ...p, originals_expire_at: '2027-01-20T12:00:00Z' }, new Date('2027-01-01')), /apagado em 20\/01/);
  const gone = { ...p, originals_purged_at: '2027-01-21T12:00:00Z' };
  assert.deepEqual([...C.mkShownPaths(gone)], ['previews/a/1.jpg']); assert.match(C.mkMediaNote(gone), /Original apagado em 21\/01/);
  assert.equal(C.mkThumbPath({ export_paths: ['pieces/b/1.png'] }), 'pieces/b/1.png');
});
test('127: migração trava as colunas da prévia, prazo só ao publicar e bucket de 20 MB', () => {
  const sql = fs.readFileSync(__dirname + '/supabase/migrations/127_midia_leve.sql', 'utf8');
  assert.match(sql, /new\.preview_paths := old\.preview_paths/);
  assert.match(sql, /m\.status = 'publicado'/); assert.match(sql, /interval '30 days'/);
  assert.match(sql, /x not like 'previews\/' \|\| p_piece::text/);
  assert.match(sql, /originals_expire_at > now\(\)/);
  assert.match(sql, /file_size_limit = 20971520/);
  assert.ok(fs.existsSync(__dirname + '/supabase/migrations/ROLLBACK_127.sql') && fs.existsSync(__dirname + '/supabase/migrations/VERIFY_127.sql'));
  const ui = fs.readFileSync(__dirname + '/js/marketing-pronta.js', 'utf8') + fs.readFileSync(__dirname + '/js/marketing.js', 'utf8');
  assert.doesNotMatch(ui, /50&nbsp;MB/); assert.match(ui, /mkFitImage\(files\[i\], MK_IMG_MAX_MB \* MB\)/); assert.match(ui, /mkFitImage\(blobs\[i\], MK_IMG_MAX_MB \* MB\)/);
  assert.match(ui, /\.\.\.\(p\.preview_paths \|\| \[\]\)/, 'excluir a peça apaga também a prévia');
});
