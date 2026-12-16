// Guardas estáticas: o que o site publica e como cada função se autentica.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,statSync,existsSync} from 'node:fs';
import {join} from 'node:path';

const read=path=>readFileSync(path,'utf8');
const walk=(dir,out=[])=>{for(const name of readdirSync(dir)){const full=join(dir,name);
  if(['node_modules','.git','.verification','supabase','docs'].includes(name))continue;
  statSync(full).isDirectory()?walk(full,out):/\.(js|html|css|json|md)$/.test(name)&&out.push(full);}return out;};

// ---- Nenhum segredo no que vai para o GitHub Pages --------------------------
test('the published site contains no provider, service or webhook secrets',()=>{
 const forbidden=/ASAAS_API_KEY|ASAAS_WEBHOOK_TOKEN|BILLING_JOB_TOKEN|SUPABASE_SERVICE_ROLE_KEY|SUPABASE_SECRET_KEYS|\$aact_|aact_[A-Za-z0-9_]{20,}|sb_secret_/;
 const hits=walk('.').filter(file=>!/\.test\./.test(file)&&forbidden.test(read(file)));
 assert.deepEqual(hits,[]);
});
test('every JWT embedded in the site is a public anon key',()=>{
 const jwt=/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;let found=0;
 for(const file of walk('.')){if(/\.test\./.test(file))continue;
  for(const token of read(file).match(jwt)||[]){found++;
   const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString());
   assert.equal(claims.role,'anon',`${file} embeds a JWT with role ${claims.role}`);}}
 assert.ok(found>=1,'expected the public anon key to be found');
});

// ---- Funções sem verificação de JWT da plataforma precisam se autenticar no código ----
const config=read('supabase/config.toml');
const open=[...config.matchAll(/\[functions\.([a-z0-9-]+)\]\s*\r?\nverify_jwt\s*=\s*false/g)].map(match=>match[1]);
const proofs={
 'billing-asaas':[/callerClient|auth\.getUser\(token\)/,/v2_my_access/,/billing\?\.edit !== true/],
 'billing-portal':[/callerClient\(request\)/,/billing_portal_can_pay/],
 'billing-pix-automatic':[/callerClient\(request\)/,/billing_portal_can_manage_subscription/],
 'billing-webhook':[/safeEqual\(request\.headers\.get\('asaas-access-token'\)/,/ASAAS_WEBHOOK_TOKEN/],
 'billing-reprice':[/safeEqual\(request\.headers\.get\('Authorization'\)/,/BILLING_JOB_TOKEN/],
 'billing-reenroll':[/safeEqual\(request\.headers\.get\('Authorization'\)/,/BILLING_JOB_TOKEN/,/!expected \|\|/],
 'billing-package':[/auth\.getUser\(token\)/,/billing_portal_can_use_athlete/,/v2_my_access/,/safeEqual\(request\.headers\.get\('x-job-token'\)/,/BILLING_JOB_TOKEN/],
 'uniform-order':[/auth\.getUser\(token\)/,/billing_portal_can_use_athlete/,/v2_my_access/,/Origin'\) !== origin/],
 'asaas-reconcile':[/safeEqual\(request\.headers\.get\('Authorization'\)/,/BILLING_JOB_TOKEN/,/callerClient\(request\)/,/asaas_recon_can_run/],
 'billing-withdraw-guard':[/safeEqual\(request\.headers\.get\('asaas-access-token'\)/,/ASAAS_WITHDRAW_TOKEN/,/status: 'REFUSED'/],
 'whatsapp-send':[/safeEqual\(req\.headers\.get\('Authorization'\)/,/BILLING_JOB_TOKEN/],
 'whatsapp-webhook':[/validSignature\(raw, req\.headers\.get\('X-Hub-Signature-256'\), Deno\.env\.get\('WHATSAPP_APP_SECRET'\)\)/,/WHATSAPP_VERIFY_TOKEN/],
};
test('every function with platform JWT verification disabled authenticates inside its own code',()=>{
 assert.ok(open.length>=6,'expected the billing functions to be listed');
 for(const name of open){
  assert.ok(proofs[name],`${name} has verify_jwt=false and no recorded authentication proof; add one or enable verify_jwt`);
  const source=read(`supabase/functions/${name}/index.ts`);
  for(const pattern of proofs[name])assert.match(source,pattern,`${name} must keep ${pattern}`);
 }
});
test('no function directory is left unlisted by accident with open access in config',()=>{
 for(const name of open)assert.ok(existsSync(`supabase/functions/${name}/index.ts`),`${name} is listed in config but has no function`);
});
test('secret comparisons use the constant-time helper and never plain equality',()=>{
 for(const [name,token] of [['billing-webhook','ASAAS_WEBHOOK_TOKEN'],['billing-reprice','BILLING_JOB_TOKEN'],['billing-reenroll','BILLING_JOB_TOKEN']]){
  const source=read(`supabase/functions/${name}/index.ts`);
  assert.doesNotMatch(source,new RegExp(`(!==|===)\\s*\`Bearer \\$\\{expected\\}\``),`${name} compares the bearer token with plain equality`);
  assert.match(source,/safeEqual/);assert.ok(source.includes(token));
 }
});
test('the Asaas environment defaults to the sandbox',()=>{
 for(const file of ['supabase/functions/billing-asaas/index.ts','supabase/functions/_shared/billing-runtime.ts','supabase/functions/billing-webhook/index.ts'])
  assert.match(read(file),/ASAAS_BASE_URL'\)\s*\|\|\s*'https:\/\/api-sandbox\.asaas\.com\/v3'/);
});
test('billing endpoints answer only to the Huddle origin',()=>{
 for(const file of ['supabase/functions/billing-asaas/index.ts','supabase/functions/_shared/billing-runtime.ts'])
  assert.match(read(file),/https:\/\/apollovoleibol\.github\.io/);
});
