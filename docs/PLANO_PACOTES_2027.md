# Plano de implementação: pacotes de mensalidade 2027

Política decidida em 01/12/2026 (ver memória `politica-pacotes-2027`). Este documento só planeja; nada foi implementado.

## Regra de produto

- A família escolhe entre **mensal** (como hoje) e **pacote** (3 a 11 meses pagos adiantados).
- **O botão "Antecipar" deixa de existir.** Mês futuro avulso não pode mais ser pago; só o mês corrente/atrasado (mensal) ou um pacote.
- Janeiro é sempre mensal (com o crédito de R$ 40 da rematrícula). O pacote começa no mês seguinte ao último pago.
- Desconto: Pix 7% com 3 meses, +1,5 ponto por mês, teto 13%; cartão 5% com 3 meses, +1 ponto, teto 9%.
- Só atleta em dia compra; um pacote ativo por atleta; preço travado na data da compra.
- Desistência: meses usados voltam ao preço de pontualidade; 20% sobre o saldo não usado; sem taxa em lesão com atestado, mudança de cidade ou turma extinta; arrependimento de 7 dias.

## Princípio de segurança

O cálculo do preço **nunca** vem do navegador. O navegador envia só atleta, quantidade de meses e forma de pagamento; o servidor calcula, grava o resultado e cobra no Asaas. Reembolso nunca é automático: a família pede, a equipe aprova com segundo fator (aal2).

## Fase 0: antes de escrever código

1. Validar com o advogado a taxa de 20% e o texto do termo (item 3.2/3.4 do contrato diz o contrário hoje). Caminho: termo específico do pacote aceito na compra, sem trocar `CONTRATO_VERSION`.
2. Testar no sandbox do Asaas, **antes de tudo**, o que acontece com a assinatura/Pix Automático ao pular meses (ver Risco 1).
3. Trocar o Supabase para o plano Pro antes da primeira cobrança real (backup e sem pausa).
4. Confirmar o prazo de liquidação do cartão no Asaas (afeta o caixa que o pacote promete).

### Resultado do teste no sandbox (02/12/2026)

- A tela da assinatura no sandbox só oferece **Editar** e **Remover**; não há "suspender". Pausar (status `INACTIVE`) existe só na API e não foi testado por falta da chave de API.
- Pix Automático não tem pausa: só cancelar a autorização e pedir uma nova ([documentação](https://docs.asaas.com/reference/cancelar-uma-autorizacao-pix-automatico)).
- Decisão: usar o padrão que o código já tem em `billing-replace.mjs`: ao ativar o pacote, **remover** a assinatura e as cobranças pendentes dos meses cobertos; ao fim do pacote, **criar uma nova** assinatura com o vencimento certo. Quem usa Pix Automático precisa autorizar de novo no banco ao fim do pacote (custo de experiência a avisar na compra).
- Ainda aberto: se o cartão cadastrado pode ser reaproveitado na nova assinatura ou exige novo cadastro.

## Fase 1: banco de dados (migração 057) — escrita e testada, ainda não aplicada

- `billing_package_policies`: versão da escala (Pix/cartão, mínimo, teto, taxa de saída), no mesmo estilo de `billing_policy_versions`; cada pacote guarda um snapshot.
- `billing_packages`: atleta, env, status (`awaiting_payment`, `active`, `completed`, `exit_requested`, `exited`, `canceled`), mês inicial, nº de meses, forma, mensalidade de pontualidade (snapshot), % de desconto, total em centavos, id da cobrança no Asaas, quem aceitou o termo, versão do termo, data/hora do aceite, datas de pagamento e saída.
- `billing_package_months`: um registro por mês coberto (`covered`, `used`, `refunded`) para saber o saldo exato.
- `billing_package_exits`: pedido de saída, motivo, isenção (atestado etc.), valor devolvido, aprovador, data.
- RLS: família lê só os seus; escrita só pelas funções (chave de serviço). Entradas na `billing_audit_log` para toda ação.
- Restrição única: um pacote ativo por atleta.

## Fase 2: funções do servidor — publicada em produção (billing-package criada; billing-webhook atualizada); política ainda desligada

- Nova `billing-package` (verify_jwt desligado, autenticação no código, como as outras), ações:
  - `quote`: devolve preço dos cenários (cartão e Pix) calculado no servidor.
  - `purchase`: confere elegibilidade (em dia, sem pacote ativo, termo aceito), cria **uma** cobrança avulsa no Asaas, grava o pacote em `awaiting_payment`.
  - `status`: consulta o pacote da família.
  - `exit_quote` / `exit_request`: calcula o saldo e a taxa de 20%; registra o pedido.
- Admin (`billing-asaas` ou função própria): `approve_exit` com aal2, que cria o estorno no Asaas e fecha o pacote.
- `billing-webhook`: pagamento confirmado de cobrança de pacote ativa o pacote e marca os meses como cobertos.
- `billing-guard.mjs`: abrir exceção controlada nos limites de valor (hoje R$ 1.000 e 2x a mensalidade) **só** para cobrança de pacote, com teto calculado pelo próprio pacote. Sem isso o guard recusa.
- Tarefa agendada: ao fim do pacote ou na saída, reativar a cobrança mensal; avisar a família 30 dias antes do fim.

## Fase 3: área do atleta

- Nova seção "Meu ano" na aba Mensalidades, portada do protótipo (https://claude.ai/artifact/L7Gy7d4hMN6PvHtP4XqVaf), com o mesmo cálculo mostrado a partir de `quote` do servidor.
- Remover "Antecipar": em `portal-billing.js`, o rótulo `future ? 'Antecipar'` e a lista de mensalidades futuras deixam de oferecer pagamento; meses futuros ficam só informativos ("coberto pelo pacote" ou "previsto").
- Tela de compra: termo com a taxa de 20% em destaque, caixa de aceite, Pix ou cartão, confirmação.
- Tela do pacote ativo: meses usados e restantes, "o que acontece se eu sair" com os números reais.
- Reduzir leituras por visita (hoje `portalLoad` lê várias tabelas inteiras): carregar só o que a aba aberta usa.

## Fase 4: área administrativa

- Lista de pacotes por status, filtros e totais de caixa adiantado.
- Fila de pedidos de saída com cálculo pronto e botão de aprovar (aal2).
- Métricas de adesão por tipo de pagador, para o ajuste de percentuais depois do piloto.
- Atualizar o protótipo de gestão (`pacotes-apollo-2027.html`) para a regra de 20% e a escala contínua.

## Fase 5: testes e piloto

- Testes automatizados no estilo dos atuais (`billing-*.test.*`): cálculo da escala, saldo e taxa de saída, elegibilidade, valores recusados pelo guard, idempotência do webhook.
- Sandbox completo: compra, pagamento, saída com estorno.
- Piloto em fevereiro/março com um grupo pequeno; medir adesão e saídas antes de mexer nos percentuais.

## Riscos e perguntas em aberto

1. **Assinatura e Pix Automático ao pular meses.** Famílias com cartão recorrente ou Pix Automático seriam cobradas de novo nos meses cobertos. É preciso suspender/cancelar e recriar no fim. É o ponto mais delicado; validar no sandbox na Fase 0.
2. **Valor de estorno no cartão e no Pix.** Prazos e eventuais tarifas do Asaas reduzem a margem; confirmar.
3. **Validação jurídica da taxa de 20%** (CDC art. 51, IV; CC art. 413). Pode exigir ajuste do percentual ou da redação.
4. **Troca de turma mais cara no meio do pacote:** a regra diz que a família paga a diferença; falta definir como cobrar essa diferença.
5. **Quantas famílias?** Este plano não depende disso, mas o dimensionamento de uso do Supabase foi feito com uma suposição de 300.

## Ordem sugerida

Fase 0 → 1 → 2 → 3 (em sandbox) → 4 → 5. Nenhuma cobrança real de pacote antes do Pro e do parecer jurídico.
