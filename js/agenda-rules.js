/* Agenda do sistema · regras: transforma os fatos do banco (ops_agenda, migração 138) nos itens de cada sistema.
   Sem DOM: roda no navegador (global AGENDA_RULES) e no node (testes). Nada aqui grava ou dispara.
   Cada item: { id, lane, t: 'HH:MM', st: done|next|action|off|idle|bad, title, who, what, job?, to?: [ids], action?: { text, where }, list? } */
'use strict';
(function (root) {
  const LANES = [
    { id: 'robo', name: 'Robôs do banco', sub: 'Agendador do Supabase: roda sozinho', ico: 'R', bg: '#0f1332' },
    { id: 'asaas', name: 'Asaas', sub: 'Cobranças, Pix e pagamentos', ico: '$', bg: '#1d7a55' },
    { id: 'huddle', name: 'Huddle', sub: 'Painel da administração', ico: 'H', bg: '#ee4036' },
    { id: 'atleta', name: 'Atleta Apollo', sub: 'App de atletas e responsáveis (push)', ico: 'A', bg: '#2b67ad' },
    { id: 'manager', name: 'Manager App', sub: 'App dos técnicos (push)', ico: 'M', bg: '#6a48b3' },
    { id: 'arko', name: 'Arko', sub: 'WhatsApp da Apollo', ico: 'W', bg: '#11777a' },
    { id: 'chatbot', name: 'Chatbot', sub: 'Agendamentos e matrícula pelo chat', ico: 'C', bg: '#c4851f' },
    { id: 'email', name: 'E-mail', sub: 'apollovoleibol@gmail.com', ico: '@', bg: '#8a55c4' }
  ];
  const STATUS = {
    done: 'Já aconteceu', next: 'Vai acontecer', action: 'Precisa de você', off: 'Desligado: não vai sair', idle: 'Roda, sem nada a fazer', bad: 'Falhou'
  };
  // Datas fixas do ciclo que não estão no banco
  const REENROLL_DEADLINE = '2027-01-10';
  const PAYROLL_FROM = '2027-01-01'; // dezembro/2026 já foi pago (call-reminder)

  const pl = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const dm = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  const addDays = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const daysBetween = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
  const lastDayOfMonth = iso => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7), 0)).getUTCDate();
  const sum = o => Object.values(o || {}).reduce((n, v) => n + (typeof v === 'number' ? v : (v.created || 0)), 0);
  const pushed = (o, keys) => keys.reduce((n, k) => n + (o?.[k]?.pushed || 0), 0);
  const created = (o, keys) => keys.reduce((n, k) => n + (o?.[k]?.created || 0), 0);

  // Horário de São Paulo de um robô diário ("0 12 * * *" em UTC → "09:00"); null para os que rodam o dia todo
  function cronTime(schedule) {
    const m = /^(\d+) (\d+) \* \* \*$/.exec(String(schedule || '').trim());
    if (!m) return null;
    const h = (Number(m[2]) - 3 + 24) % 24;
    return `${String(h).padStart(2, '0')}:${String(m[1]).padStart(2, '0')}`;
  }
  const job = (data, name) => (data.cron || []).find(j => j.name === name) || null;

  // Situação de um item no tempo: passado/hoje antes de agora = done; depois = next
  function when(day, t, ctx) {
    if (day < ctx.today) return 'past';
    if (day > ctx.today) return 'future';
    return t <= ctx.now ? 'past' : 'future';
  }

  function buildDay(data, day) {
    const days = data.days || [], f = days.find(x => x.day === day);
    if (!f) return [];
    const nextF = days.find(x => x.day === addDays(day, 1)) || null;
    const ctx = { today: data.today, now: data.now || '12:00' };
    const S = data.settings || {}, reen = data.reenroll || {}, portal = data.portal || {};
    const waOff = (S.whatsapp_mode || 'off') === 'off';
    const season = S.season || {};
    const out = [];
    const add = e => { out.push(e); return e; };
    const robot = (name, fallback) => { const j = job(data, name); return { j, t: (j && cronTime(j.schedule)) || fallback, active: !j || j.active !== false }; };

    // ── Mensalidades automáticas (billing-reenroll, a cada 5 min) ──
    if (!S.auto_reenroll_billing && day >= ctx.today) {
      add({ id: 'gen-off', lane: 'robo', t: '08:00', st: 'off', title: 'Mensalidades automáticas', who: 'Interruptor desligado',
        what: 'Quem conclui a rematrícula não ganha a mensalidade no Asaas sozinho.', job: 'billing-reenroll',
        action: { text: 'A geração automática das mensalidades está desligada.', where: 'Mensalidades → Configurações' } });
    }
    const billed = f.reenroll_billed || {};
    if (billed.ok > 0) {
      add({ id: 'gen', lane: 'robo', t: '08:00', st: 'done', title: 'Mensalidades geradas', who: pl(billed.ok, 'rematrícula concluída', 'rematrículas concluídas'),
        what: 'Quem concluiu a rematrícula ganhou a assinatura no Asaas, com a 1ª cobrança e as seguintes.', job: 'billing-reenroll', to: f.subs_created ? ['subs'] : [] });
    }
    if (f.subs_created > 0) {
      add({ id: 'subs', lane: 'asaas', t: '08:01', st: 'done', title: 'Assinaturas criadas', who: pl(f.subs_created, 'assinatura nova', 'assinaturas novas'),
        what: 'As cobranças ficam no Asaas e aparecem em Mensalidades.', to: ['mens'] });
      add({ id: 'mens', lane: 'huddle', t: '08:02', st: 'done', title: 'Mensalidades atualizadas', who: 'Huddle → Mensalidades', what: 'As cobranças novas aparecem na lista.' });
    }
    if (day === ctx.today && reen.done_unbilled > 0 && S.auto_reenroll_billing) {
      add({ id: 'gen-wait', lane: 'robo', t: ctx.now, st: 'next', title: 'Mensalidades na fila', who: pl(reen.done_unbilled, 'rematrícula sem mensalidade', 'rematrículas sem mensalidade'),
        what: 'O robô gera 3 a cada 5 minutos.', job: 'billing-reenroll' });
    }
    if (day === ctx.today && reen.done_manual > 0) {
      add({ id: 'gen-manual', lane: 'huddle', t: '08:00', st: 'idle', title: 'Mensalidade lançada à mão', who: pl(reen.done_manual, 'rematrícula', 'rematrículas'),
        what: 'Rematrículas marcadas como "manual": o robô não gera a mensalidade. Ela é lançada e acompanhada em Mensalidades.' });
    }
    if (day === ctx.today && reen.done_exempt > 0) {
      add({ id: 'gen-exempt', lane: 'huddle', t: '08:00', st: 'idle', title: 'Isentos: sem mensalidade', who: pl(reen.done_exempt, 'atleta isento', 'atletas isentos'),
        what: 'Rematrículas com o plano isento (técnico ou equipe administrativa): não há cobrança, e não é preciso fazer nada.' });
    }

    // ── Aviso de cobrança no app, 9h (portal-billing) ──
    const pb = robot('portal-billing', '09:00');
    const soon = f.due_soon || { total: 0, app: 0 }, late = f.late || { total: 0, app: 0 };
    const payKinds = ['payment_open', 'payment_due', 'payment_late'];
    const billTimeDone = when(day, pb.t, ctx) === 'past';
    const sentPay = created(f.portal_push, payKinds), gotPay = pushed(f.portal_push, payKinds);
    const toWarn = soon.total + (day === ctx.today || day < ctx.today ? late.total : 0);
    const reach = soon.app + (day <= ctx.today ? late.app : 0);
    if (toWarn > 0 || sentPay > 0) {
      const ids = ['bill-app'];
      if (toWarn > reach) ids.push('bill-arko', 'bill-mail');
      add({ id: 'bill', lane: 'robo', t: pb.t, st: !pb.active ? 'off' : billTimeDone ? 'done' : 'next', title: 'Aviso de cobrança',
        who: `${pl(soon.total, 'cobrança vence', 'cobranças vencem')} em até 3 dias${day <= ctx.today && late.total ? ` · ${late.total} em atraso` : ''}`,
        what: 'Às 9h o robô procura cobranças que vencem em 1 a 3 dias e as atrasadas, e avisa quem tem o Atleta Apollo. Quem paga no cartão ou no Pix automático só recebe o "vence em".',
        job: 'portal-billing', to: ids });
      add({ id: 'bill-app', lane: 'atleta', t: pb.t, st: billTimeDone ? (sentPay ? 'done' : 'idle') : 'next', title: 'Push de cobrança',
        who: billTimeDone ? `${pl(sentPay, 'aviso criado', 'avisos criados')} · ${gotPay} no celular` : `${pl(reach, 'pessoa com o app', 'pessoas com o app')}`,
        what: `Só recebe quem tem conta no Atleta Apollo: hoje ${portal.with_app || 0} de ${portal.athletes || 0} atletas.` });
      if (toWarn > reach) {
        const miss = toWarn - reach;
        add({ id: 'bill-arko', lane: 'arko', t: pb.t, st: waOff ? 'off' : 'next', title: 'Cobrança pelo WhatsApp',
          who: waOff ? `${pl(miss, 'pagador fica', 'pagadores ficam')} sem aviso` : 'Pela fila do Arko',
          what: 'Com o Arko ligado, quem não tem o app recebe o lembrete e o aviso de atraso pelo WhatsApp.',
          action: waOff ? { text: `${pl(miss, 'pagador não recebe', 'pagadores não recebem')} nenhum aviso de cobrança: sem o app, com o Arko desligado e sem o e-mail de cobrança.`, where: 'Finanças → Mensageria' } : null });
        add({ id: 'bill-mail', lane: 'email', t: pb.t, st: 'off', title: 'Cobrança por e-mail', who: 'Ainda não montado',
          what: 'Decidido em 20/12/2026: o aviso de cobrança por e-mail sairá de apollovoleibol@gmail.com. Ainda não existe.' });
      }
    }

    // ── Vencimentos e pagamentos (Asaas) ──
    const due = f.due || { total: 0 };
    if (due.total > 0) {
      const past = day < ctx.today;
      add({ id: 'due', lane: 'asaas', t: '00:05', st: past ? 'done' : 'next', title: past ? 'Venceram' : day === ctx.today ? 'Vencem hoje' : 'Vencem neste dia',
        who: `${pl(due.total, 'cobrança', 'cobranças')} · ${due.paid} paga${due.paid === 1 ? '' : 's'} · ${due.open} em aberto`,
        what: `Total de ${(due.cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}. ${due.auto ? `${due.auto} no cartão ou Pix automático. ` : ''}Quem não pagar até o vencimento entra em atraso no dia seguinte.`,
        list: (due.list || []).map(x => `${x.name}${x.team ? ` · ${x.team}` : ''}${x.app ? ' · tem o app' : ''}`), to: ['due-h'] });
      add({ id: 'due-h', lane: 'huddle', t: '00:06', st: past ? 'done' : 'next', title: 'Mensalidades do dia', who: 'Huddle → Mensalidades', what: 'Acompanhe quem pagou e quem falta.' });
    }
    if (f.paid > 0) {
      add({ id: 'paid', lane: 'asaas', t: day === ctx.today ? ctx.now : '12:00', st: 'done', title: 'Pagamentos recebidos', who: pl(f.paid, 'pagamento', 'pagamentos'),
        what: 'Cada pagamento chega pelo aviso do Asaas e marca a cobrança como paga.' });
    }
    if (day === ctx.today && late.total > 0) {
      add({ id: 'late', lane: 'asaas', t: '00:10', st: 'action', title: 'Em atraso', who: pl(late.total, 'cobrança vencida', 'cobranças vencidas'),
        what: 'Cobranças vencidas nos últimos 60 dias que seguem em aberto.', action: { text: `${pl(late.total, 'cobrança está', 'cobranças estão')} em atraso.`, where: 'Mensalidades → Em atraso' } });
    }

    // ── Treinos: lembrete de chamada (Manager) e véspera (Atleta Apollo) ──
    const tr = f.trainings || { teams: 0 };
    const fromT = season.trainings_from;
    if (tr.teams > 0) {
      const t = String(tr.last_end || '21:00').slice(0, 5);
      const sent = f.staff_push?.call_reminder;
      add({ id: 'call', lane: 'manager', t, st: when(day, t, ctx) === 'past' ? 'done' : 'next', title: 'Lembrete de chamada',
        who: `${pl(tr.sessions, 'treino', 'treinos')} de ${pl(tr.teams, 'equipe', 'equipes')}${sent ? ` · ${sent.created} lembrete${sent.created === 1 ? '' : 's'}` : ''}`,
        what: 'Depois de cada treino, se a chamada não foi feita, o técnico recebe o push e a tarefa no Manager App.', job: 'call-reminder',
        list: (tr.list || []).map(x => `${x.team} · ${String(x.start).slice(0, 5)} às ${String(x.end).slice(0, 5)}`) });
    } else if (fromT && day < fromT) {
      add({ id: 'call', lane: 'manager', t: '19:00', st: 'idle', title: 'Sem treinos', who: `Recesso até ${dm(addDays(fromT, -1))}`,
        what: `As equipes voltam a treinar em ${dm(fromT)}. O lembrete de chamada volta junto.`, job: 'call-reminder' });
    }
    const ev = robot('portal-eve', '18:00');
    const ntr = nextF?.trainings || { teams: 0 }, ncomp = nextF?.competitions || 0;
    const eveSent = created(f.portal_push, ['training_tomorrow', 'competition_tomorrow']);
    if (ntr.teams > 0 || ncomp > 0 || eveSent > 0) {
      const done = when(day, ev.t, ctx) === 'past';
      add({ id: 'eve', lane: 'robo', t: ev.t, st: !ev.active ? 'off' : done ? 'done' : 'next', title: 'Véspera do treino',
        who: `${pl(ntr.teams, 'equipe treina', 'equipes treinam')} amanhã${ncomp ? ` · ${pl(ncomp, 'competição', 'competições')}` : ''}`,
        what: 'Às 18h avisa quem treina ou compete amanhã. O atleta marca se vai, e o técnico vê no Manager App.', job: 'portal-eve', to: ['eve-app'] });
      add({ id: 'eve-app', lane: 'atleta', t: ev.t, st: done ? (eveSent ? 'done' : 'idle') : 'next', title: 'Push "amanhã tem treino"',
        who: done ? `${pl(eveSent, 'aviso criado', 'avisos criados')} · ${pushed(f.portal_push, ['training_tomorrow', 'competition_tomorrow'])} no celular`
          : `${ntr.athletes_app || 0} de ${ntr.athletes || 0} atletas têm o app`,
        what: 'Quem não tem o Atleta Apollo não recebe. Quem avisou ausência não recebe.' });
    }

    // ── Folha: "Revise suas horas" 3 dias antes do fim do mês, 9h ──
    if (day >= PAYROLL_FROM && lastDayOfMonth(day) - Number(day.slice(8, 10)) === 3) {
      const sent = f.staff_push?.payroll_review;
      add({ id: 'payroll', lane: 'manager', t: '09:00', st: when(day, '09:00', ctx) === 'past' ? 'done' : 'next', title: 'Revise suas horas do mês',
        who: sent ? `${sent.created} técnicos · ${sent.pushed} no celular` : 'Todos os técnicos ativos',
        what: 'Faltam 3 dias para fechar a folha: o técnico confere as horas de treino e as diárias de competição.', job: 'call-reminder' });
    }

    // ── Agendamentos (chatbot → Huddle) e lembretes ──
    if (f.tryouts_new > 0) {
      add({ id: 'chat', lane: 'chatbot', t: day === ctx.today ? ctx.now : '10:00', st: 'done', title: 'Agendamentos novos', who: pl(f.tryouts_new, 'agendamento', 'agendamentos'),
        what: 'Agendamentos gravados no dia, a maioria pelo chatbot.', to: ['book-in'] });
      add({ id: 'book-in', lane: 'huddle', t: day === ctx.today ? ctx.now : '10:01', st: 'done', title: 'Agendamentos recebidos', who: 'Huddle → Agendamentos', what: 'Entram na lista para a secretaria acompanhar.' });
    }
    if (f.tryouts?.total > 0) {
      add({ id: 'book-day', lane: 'huddle', t: f.tryouts.list?.[0]?.time || '09:00', st: day < ctx.today ? 'done' : 'next', title: 'Agendamentos do dia',
        who: pl(f.tryouts.total, 'pessoa', 'pessoas'), what: 'Aulas experimentais, testes e seletiva marcados para o dia.',
        list: (f.tryouts.list || []).map(x => `${x.time} · ${x.name}${x.team ? ` · ${x.team}` : ''}`) });
    }
    const nt = nextF?.tryouts;
    if (nt?.total > 0 && day >= ctx.today) {
      add({ id: 'remind', lane: 'huddle', t: '14:00', st: 'action', title: 'Lembrete de amanhã', who: `${pl(nt.total, 'agendamento', 'agendamentos')} em ${dm(nextF.day)}`,
        what: 'O lembrete do agendamento não sai sozinho: é enviado pelo botão de WhatsApp em cada agendamento.',
        action: { text: `Envie o lembrete a ${pl(nt.total, 'pessoa agendada', 'pessoas agendadas')} para amanhã, pelo botão de WhatsApp de cada agendamento. Nenhum sistema envia esse lembrete sozinho.`, where: 'Agendamentos → amanhã' },
        list: (nt.list || []).map(x => `${x.time} · ${x.name}${x.team ? ` · ${x.team}` : ''}`), to: ['remind-arko'] });
      add({ id: 'remind-arko', lane: 'arko', t: '14:00', st: 'off', title: 'Lembrete automático', who: 'Não existe ainda',
        what: 'O Arko não tem mensagem de lembrete de agendamento: só cobrança, uniformes, horas dos técnicos e resumo da administração. Para sair sozinho, seria preciso criar o modelo e o disparo.' });
    }

    // ── Rematrícula: prazo e o dia seguinte ──
    if (day === ctx.today && day <= REENROLL_DEADLINE && reen.pending > 0) {
      const left = daysBetween(day, REENROLL_DEADLINE);
      add({ id: 'reen', lane: 'huddle', t: '16:00', st: 'action', title: left ? `Rematrícula: faltam ${pl(left, 'dia', 'dias')}` : 'Rematrícula: prazo hoje',
        who: `${reen.pending} de ${reen.active} sem concluir`, what: `O prazo é ${dm(REENROLL_DEADLINE)}. Os lembretes de rematrícula são enviados à mão.`,
        action: { text: `Mande o lembrete de rematrícula a quem ainda não concluiu (${reen.pending}).`, where: 'Rematrículas 2027 → Lembretes' } });
    }
    if (day === addDays(REENROLL_DEADLINE, 1) && day >= ctx.today) {
      add({ id: 'reen-after', lane: 'huddle', t: '09:00', st: 'action', title: 'Quem não rematriculou', who: `${reen.pending || 0} sem concluir em ${dm(REENROLL_DEADLINE)}`,
        what: 'Nada acontece sozinho: quem não rematriculou segue ativo na chamada, na Liga e nas campanhas.',
        action: { text: 'Decida o que fazer com quem não rematriculou até o prazo.', where: 'Rematrículas 2027' } });
    }

    // ── Avisos aos técnicos e comunicados (o que de fato saiu) ──
    const staffOther = Object.entries(f.staff_push || {}).filter(([k]) => !['call_reminder', 'payroll_review', 'ops_alert'].includes(k));
    if (staffOther.length) {
      const n = staffOther.reduce((s, [, v]) => s + v.created, 0), p = staffOther.reduce((s, [, v]) => s + v.pushed, 0);
      add({ id: 'staff', lane: 'manager', t: day === ctx.today ? ctx.now : '12:00', st: 'done', title: 'Avisos aos técnicos', who: `${n} criados · ${p} no celular`,
        what: 'Tarefas, mudanças de treino e outros avisos do Manager App.' });
    }
    if (f.announcements > 0) {
      add({ id: 'ann', lane: 'huddle', t: '12:00', st: 'done', title: 'Comunicado enviado', who: pl(f.announcements, 'comunicado', 'comunicados'),
        what: 'Comunicados aparecem no Atleta Apollo de quem tem o app.' });
    }
    const wa = f.whatsapp || {};
    if (sum(wa) > 0) {
      add({ id: 'wa', lane: 'arko', t: '12:00', st: wa.failed ? 'bad' : 'done', title: 'Mensagens do Arko', who: Object.entries(wa).map(([k, v]) => `${v} ${k}`).join(' · '),
        what: 'Mensagens da fila do WhatsApp criadas no dia.' });
    }

    // ── Saúde dos robôs (só hoje) ──
    if (day === ctx.today) {
      const failing = (data.cron || []).filter(j => j.active !== false && (j.last_status === 'failed' || j.failures_24h > 0));
      if (failing.length) {
        add({ id: 'cron-bad', lane: 'robo', t: ctx.now, st: 'bad', title: 'Robô falhando', who: failing.map(j => j.name).join(', '),
          what: 'Um ou mais robôs agendados falharam nas últimas 24 h.', action: { text: `Robô com falha: ${failing.map(j => j.name).join(', ')}.`, where: 'Visão geral → Saúde do sistema' } });
      }
      const h = data.http || {};
      if (h.failed > 0) {
        add({ id: 'http-bad', lane: 'robo', t: ctx.now, st: 'bad', title: 'Chamadas sem resposta', who: `${h.failed} de ${h.total} nas últimas 6 h`,
          what: (h.timeout && h.timeout === h.failed
            ? 'Todas passaram do limite de 5 s: o robô desistiu de esperar a resposta. Na maioria das vezes a função termina o trabalho mesmo assim; o risco é um aviso sair atrasado ou em dobro.'
            : 'Os robôs chamam funções do servidor, e algumas chamadas voltaram com erro ou não responderam a tempo.') + ' O agendador mostra "ok" mesmo assim.',
          action: { text: h.timeout && h.timeout === h.failed
            ? `${h.failed} de ${h.total} chamadas dos robôs passaram de 5 s sem resposta nas últimas 6 h.`
            : `${h.failed} de ${h.total} chamadas dos robôs às funções falharam ou demoraram demais nas últimas 6 h.`, where: 'Saúde do sistema (achados OPS-02 e OPS-08)' } });
      }
      if (waOff) {
        add({ id: 'arko-off', lane: 'arko', t: '08:00', st: 'off', title: 'Arko desligado', who: 'Nenhuma mensagem sai pelo WhatsApp',
          what: 'O Arko está em modo desligado: lembretes de cobrança, de agendamento e os disparos não saem.',
          action: { text: 'O Arko está desligado: nenhuma mensagem automática sai pelo WhatsApp.', where: 'Finanças → Mensageria' } });
      }
    }
    return out.sort((a, b) => a.t.localeCompare(b.t));
  }

  // Ritmo dos robôs que rodam o dia todo, por linha (lido do agendador: robô desligado some daqui)
  function pulses(data) {
    const on = n => { const j = job(data, n); return j && j.active !== false; };
    const out = {};
    const robo = [on('billing-reenroll') && 'mensalidades a cada 5 min', on('billing-reprice') && 'valores a cada 5 min', on('ops-alert') && 'saúde a cada 15 min'].filter(Boolean);
    if (robo.length) out.robo = robo.join(' · ');
    if (on('asaas-reconcile')) out.asaas = 'extrato do Asaas copiado toda hora';
    if (on('call-reminder')) out.manager = 'lembrete de chamada conferido a cada 10 min';
    if (on('whatsapp-send')) out.arko = 'fila conferida a cada 10 min';
    return out;
  }

  // Marcos do período (aparecem no Mês)
  function milestones(data) {
    const out = [], S = data.settings || {}, from = data.from, to = data.to;
    const inRange = d => d >= from && d <= to;
    if (inRange(REENROLL_DEADLINE)) out.push([REENROLL_DEADLINE, 'Prazo da rematrícula']);
    if (inRange(addDays(REENROLL_DEADLINE, 1))) out.push([addDays(REENROLL_DEADLINE, 1), 'Nada acontece sozinho com quem não rematriculou']);
    if (S.season?.trainings_from && inRange(S.season.trainings_from)) out.push([S.season.trainings_from, 'Volta dos treinos']);
    (data.days || []).filter(d => d.due?.total >= 5).forEach(d => out.push([d.day, `Vencem ${d.due.total} cobranças`]));
    return out.sort((a, b) => a[0].localeCompare(b[0]));
  }

  const API = { LANES, STATUS, buildDay, pulses, milestones, cronTime, addDays };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.AGENDA_RULES = API;
})(typeof window !== 'undefined' ? window : globalThis);
