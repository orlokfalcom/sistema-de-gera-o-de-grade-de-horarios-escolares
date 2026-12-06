/**
 * HIE — Motor de Ajuda Inteligente com Recursos de IA (F1)
 * - Atalho global F1 para abrir/fechar o Assistente de Ajuda
 * - Motor de busca semântica local (BM25/TF-IDF + detecção de intenções + contexto ao vivo da escola)
 * - Diagnóstico inteligente em linguagem natural com botões de ação direta
 * - Integração opcional com Gemini API (chave salva apenas no navegador) com fallback local automático
 */
(function (global) {
  'use strict';

  const GEMINI_KEY_STORAGE = 'hie_gemini_api_key';

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[c]));
  }

  function tokenize(text) {
    return String(text || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2);
  }

  const STOPWORDS = new Set([
    'de', 'da', 'do', 'das', 'dos', 'em', 'no', 'na', 'nos', 'nas', 'um', 'uma', 'uns', 'umas',
    'para', 'por', 'com', 'sem', 'que', 'qual', 'quais', 'como', 'onde', 'quando', 'porque',
    'eu', 'voce', 'ele', 'ela', 'isso', 'este', 'esta', 'aqui', 'ali', 'mais', 'menos', 'muito',
    'fazer', 'posso', 'quero', 'preciso', 'sistema', 'hie', 'hei', 'ajuda', 'favor', 'ola', 'oi'
  ]);

  function cleanTokens(text) {
    return tokenize(text).filter((t) => !STOPWORDS.has(t));
  }

  // Base de conhecimento estruturada do HIE + Regras SEE-MG
  const KNOWLEDGE_BASE = [
    {
      id: 'getting_started',
      title: 'Primeiros passos no H.E.I',
      keywords: ['comecar', 'inicio', 'passo', 'usar', 'funciona', 'fluxo', 'tutorial', 'guia', 'novo', 'exemplo'],
      answer:
        'Para montar o horário da escola no H.E.I (Horário Escolar Inteligente), siga 4 passos rápidos:\n' +
        '1. **Configurações**: verifique as regras da SEE-MG, turnos ativos e horários das aulas.\n' +
        '2. **Ementas ou Cadastros**: cadastre Turmas, Disciplinas, Professores e Salas (ou importe via Excel / Ementa SEE-MG).\n' +
        '3. **Cargas horárias**: vincule cada disciplina da turma a um professor e defina a quantidade semanal de aulas.\n' +
        '4. **Gerar horários**: clique em **✦ Gerar horários** para otimizar automaticamente sem conflitos.',
      actions: [
        { label: 'Carregar Exemplo EMTI 45h', fn: 'HIE.loadDemoIntegral(); HIEHelp.close();' },
        { label: 'Abrir Configurações', fn: "HIE.tab('settings'); HIEHelp.close();" }
      ]
    },
    {
      id: 'integral_seemg',
      title: 'Tempo Integral SEE-MG (EMTI e EFTI)',
      keywords: ['integral', 'emti', 'efti', '45', '35', '9', '7', 'almoco', 'almoço', 'pedagogico', 'integradoras', 'tempo'],
      answer:
        'O H.E.I é compatível com o **Tempo Integral SEE-MG (Resoluções SEE nº 5.314/2026 e nº 5.327/2026)**:\n' +
        '• **Oferta configurável no Integral**: escolha em *Configurações* entre **Apenas Médio (EMTI)**, **Apenas Fundamental (EFTI)**, **Fundamental e Médio** ou **Turno inativo**.\n' +
        '• **9 módulos-aula/dia (45 aulas/sem · 1.500h/ano)** ou **7 módulos-aula/dia (35 aulas/sem)** com módulo-aula de **50 minutos**.\n' +
        '• **3 pausas automáticas**: 1º Intervalo (Manhã, 15–20 min), **Almoço Pedagógico obrigatório** (60–80 min) e 2º Intervalo (Tarde, 15–20 min).\n' +
        '• **Separação física Manhã/Tarde** e proteção para que blocos geminados nunca cruzem o almoço.',
      actions: [
        { label: 'Integral Apenas Médio (EMTI)', fn: "HIE.tab('settings'); HIE.applySeeMgPreset('integral_medio'); HIEHelp.close();" },
        { label: 'Integral Apenas Fundamental (EFTI)', fn: "HIE.tab('settings'); HIE.applySeeMgPreset('integral_fundamental'); HIEHelp.close();" }
      ]
    },
    {
      id: 'rules_seemg',
      title: 'Regras oficiais SEE-MG (todos os turnos)',
      keywords: ['regra', 'regras', 'seemg', 'see', 'mg', 'resolucao', 'resolução', 'minuto', 'minutos', '50', '45', 'noturno', 'noite', 'fundamental', 'medio', 'conformidade'],
      answer:
        'Com a **Conformidade SEE-MG** ativa em Configurações, o H.E.I garante automaticamente:\n' +
        '• **Calendário**: 5 dias letivos semanais (Seg–Sex · 40 semanas = 200 dias letivos).\n' +
        '• **Módulo-aula**: 50 min no Diurno/Integral; 50 ou 45 min no Noturno.\n' +
        '• **Ensino Fundamental Regular (Manhã/Tarde)**: 5 módulos-aula/dia (25 aulas/sem).\n' +
        '• **Ensino Médio Regular Diurno (Manhã/Tarde)**: 6 módulos-aula/dia (30 aulas/sem).\n' +
        '• **Turno Noturno**: 4 ou 5 aulas/dia (20–25 aulas/sem), restrito a Ensino Médio/Profissional.\n' +
        '• **Intervalos**: Regular 15–20 min; Noturno 10–15 min; Almoço Integral 60–80 min.',
      actions: [
        { label: 'Ir para Configurações SEE-MG', fn: "HIE.tab('settings'); HIEHelp.close();" }
      ]
    },
    {
      id: 'teacher_peb',
      title: 'Professores, carga PEB e disponibilidade',
      keywords: ['professor', 'professores', 'peb', '16', '24', '32', 'carga', 'disponibilidade', 'folga', 'bloquear', 'indisponivel', 'janela', 'janelas', 'extensao'],
      answer:
        'Na aba **Professores**, você define o limite semanal de regência (Lei Estadual nº 20.592/2012):\n' +
        '• **1 Cargo PEB (24h)**: **16 aulas** de regência + 8h extraclasse.\n' +
        '• **1 Cargo + Extensão**: até **24 aulas** semanais.\n' +
        '• **2 Cargos PEB / Teto**: **32 aulas** semanais.\n' +
        'Para bloquear dias inteiros ou horários específicos, use a seção **Disponibilidade semanal** (clique em **Por aula** para bloquear períodos individuais da 1ª à 9ª aula). O motor também minimiza **janelas docentes** automaticamente.',
      actions: [
        { label: 'Abrir Professores', fn: "HIE.tab('teachers'); HIEHelp.close();" }
      ]
    },
    {
      id: 'interactive_grid',
      title: 'Mover, trocar e travar aulas na grade',
      keywords: ['grade', 'mover', 'trocar', 'arrastar', 'drag', 'drop', 'travar', 'trava', 'cadeado', 'fixar', 'editar', 'manual', 'ajuste'],
      answer:
        'Na aba **Grade de horários** (visualização *Por Turma*), a grade é totalmente interativa:\n' +
        '• **Mover ou trocar**: arraste uma aula para outro horário **ou** clique na aula e depois clique no destino. Os horários válidos ficam destacados em **verde** e conflitos são bloqueados com explicação.\n' +
        '• **Travar aula (🔒/🔓)**: clique no ícone de cadeado na aula para fixá-la naquele horário. Ao clicar em **Gerar novamente**, todas as aulas travadas são preservadas exatamente onde estão!',
      actions: [
        { label: 'Abrir Grade de horários', fn: "HIE.tab('schedule'); HIEHelp.close();" }
      ]
    },
    {
      id: 'syllabi',
      title: 'Ementas BNCC e Técnico SEE-MG',
      keywords: ['ementa', 'ementas', 'matriz', 'curricular', 'bncc', 'tecnico', 'técnico', 'aplicar', 'csv', 'txt', 'modelo'],
      answer:
        'Na aba **Ementas (BNCC / SEE-MG)** você pode:\n' +
        '• Usar um dos modelos prontos em 1 clique (**EMTI Integral 45h**, **EFTI Integral 45h** ou **Técnico 30h**).\n' +
        '• Colar ou importar um arquivo `.txt`/`.csv` no formato `Disciplina; Aulas/sem (ou 160h); Origem; Laboratório`.\n' +
        '• Clicar em **Aplicar à turma** para criar todas as disciplinas e cargas automaticamente, restando apenas vincular os professores em *Cargas horárias*.',
      actions: [
        { label: 'Abrir Ementas', fn: "HIE.tab('syllabi'); HIEHelp.close();" }
      ]
    },
    {
      id: 'excel_backup',
      title: 'Excel (.xlsx), Impressão/PDF e Backup JSON',
      keywords: ['excel', 'xlsx', 'planilha', 'importar', 'exportar', 'imprimir', 'pdf', 'backup', 'json', 'salvar', 'restaurar'],
      answer:
        '• **Excel**: clique em **Modelo Excel** no topo para baixar a planilha-padrão, preencha as abas e clique em **Importar Excel**. Após gerar a grade, clique em **Exportar Excel** para gerar 3 abas (*Grade Geral*, *Por Turma* com horários/almoço e *Por Professor*).\n' +
        '• **Impressão / PDF**: na Grade de horários, marque **1 pág./grade** e clique em **Imprimir / PDF** para gerar folhas individuais prontas para mural.\n' +
        '• **Backup JSON**: em *Configurações*, exporte e restaure todo o banco de dados da escola em `.json`.',
      actions: [
        { label: 'Baixar Modelo Excel', fn: 'HIE.downloadTemplate(); HIEHelp.close();' },
        { label: 'Ir para Configurações (Backup)', fn: "HIE.tab('settings'); HIEHelp.close();" }
      ]
    },
    {
      id: 'conflicts',
      title: 'Resolver conflitos e erros ao gerar',
      keywords: ['erro', 'conflito', 'nao gera', 'não gera', 'falha', 'impossivel', 'impossível', 'bloqueio', 'pendencia', 'pendência', 'diagnostico', 'diagnóstico', 'sem professor'],
      answer:
        'Quando o H.E.I não consegue gerar a grade, as causas mais comuns são:\n' +
        '1. **Cargas sem professor** atribuído.\n' +
        '2. **Professor sobrecarregado** (aulas atribuídas acima do limite semanal ou dos períodos disponíveis).\n' +
        '3. **Turma com mais aulas que o limite do turno** (ex.: 32 aulas em turno de 30).\n' +
        '4. **Aulas travadas (🔒)** que bloqueiam o encaixe das demais — tente destravar algumas aulas.\n' +
        'Use o botão **✦ Analisar minha escola agora** aqui no assistente para ver exatamente o que está pendente!',
      actions: [
        { label: '✦ Analisar minha escola agora', fn: 'HIEHelp.runSmartDiagnosis();' },
        { label: 'Ver Cargas sem professor', fn: "HIE.goFix('loads', true); HIEHelp.close();" }
      ]
    }
  ];

  const TAB_CONTEXT_TIPS = {
    overview: {
      name: 'Visão geral',
      tip: 'Aqui você acompanha os indicadores da escola, o Painel de Diagnóstico pré-geração e pode testar 1 clique com **Exemplo Regular** ou **Exemplo EMTI Integral (45h)**.'
    },
    syllabi: {
      name: 'Ementas (BNCC / SEE-MG)',
      tip: 'Cadastre a matriz curricular do curso (ou clique em **Modelo EMTI Integral 45h** / **EFTI 45h**) e clique em **Aplicar à turma** para gerar as cargas automaticamente.'
    },
    classes: {
      name: 'Turmas',
      tip: 'Cadastre cada turma informando Turno e Etapa. Com a conformidade SEE-MG ativa, Fundamental Regular usa 5 aulas/dia (25/sem), Médio Diurno 6 aulas/dia (30/sem) e Integral 9 ou 7 aulas/dia.'
    },
    subjects: {
      name: 'Disciplinas',
      tip: 'Classifique cada componente em BNCC, Técnico SEE-MG, Atividades Integradoras ou Itinerário para que o motor aplique as prioridades pedagógicas corretas.'
    },
    teachers: {
      name: 'Professores',
      tip: 'Defina o limite semanal de regência (PEB SEE-MG: 16, 24 ou 32 aulas) e configure bloqueios por dia ou clicando em **Por aula** na Disponibilidade semanal.'
    },
    rooms: {
      name: 'Salas e ambientes',
      tip: 'Cadastre laboratórios, quadras e oficinas técnicas. O motor garante que duas turmas do mesmo turno nunca ocupem o mesmo ambiente no mesmo horário.'
    },
    loads: {
      name: 'Cargas horárias',
      tip: 'Vincule turma, disciplina, professor e quantidade semanal. Use os filtros no topo (como **Sem professor**) para localizar pendências rapidamente.'
    },
    schedule: {
      name: 'Grade de horários',
      tip: 'Alterne entre **Por Turma**, **Por Professor** e **Por Sala**. Na visão Por Turma, arraste ou clique para mover/trocar aulas e use o cadeado **🔒** para fixar horários.'
    },
    tools: {
      name: 'Ferramentas BR',
      tip: 'Use o **Substituto Rápido** para cobrir faltas em tempo real, compartilhe horários formatados no **WhatsApp**, exporte calendários **.ics** (Google/Outlook) e confira a conformidade **LDB / Lei 14.945 / Lei do Piso (1/3 hora-atividade)**.'
    },
    settings: {
      name: 'Configurações',
      tip: 'Use os botões **Padrão SEE-MG** para configurar automaticamente módulos de 50 min, 5 dias letivos, intervalos e Almoço Pedagógico do Tempo Integral.'
    }
  };

  let isOpen = false;
  let activeHelpTab = 'ai'; // 'ai' | 'guide' | 'shortcuts'
  let chatHistory = [];

  function getActiveAppTab() {
    const active = document.querySelector('.tab.active');
    return active ? active.dataset.tab : 'overview';
  }

  async function getLiveSchoolSnapshot() {
    try {
      const data = await global.HIEStore.getData();
      const diag = global.HIEEngine.diagnoseData(data);
      const analytics = global.HIEEngine.computeTeacherAnalytics(data);
      const lockedCount = (data.timetable || []).filter((x) => x.locked).length;
      return { data, diag, analytics, lockedCount };
    } catch {
      return null;
    }
  }

  function scoreDoc(queryTokens, doc) {
    if (!queryTokens.length) return 0;
    const kwSet = new Set(doc.keywords.map((k) => tokenize(k)[0] || k));
    const titleTokens = cleanTokens(doc.title);
    const bodyTokens = cleanTokens(doc.answer);
    let score = 0;

    for (const qt of queryTokens) {
      if (kwSet.has(qt)) score += 6;
      else {
        for (const kw of kwSet) {
          if (kw.startsWith(qt) || qt.startsWith(kw)) {
            score += 3.5;
            break;
          }
        }
      }
      if (titleTokens.some((t) => t.includes(qt) || qt.includes(t))) score += 3;
      if (bodyTokens.some((t) => t === qt)) score += 1.2;
    }
    return score;
  }

  function buildSmartDiagnosisMessage(snap) {
    if (!snap) {
      return {
        text: 'Não consegui ler os dados atuais da escola. Tente recarregar a página.',
        actions: []
      };
    }
    const { data, diag, analytics, lockedCount } = snap;
    const lines = [];
    const actions = [];

    lines.push(`**Diagnóstico IA — ${data.settings.school_name || 'Sua Escola'}**`);
    lines.push(
      `• **Cadastros**: ${data.classes.length} turma(s), ${data.subjects.length} disciplina(s), ${data.teachers.length} professor(es), ${data.requirements.length} carga(s) horária(s).`
    );

    if (!data.classes.length) {
      lines.push('• **Próximo passo recomendado**: você ainda não cadastrou turmas. Carregue um exemplo (Regular ou EMTI Integral 45h) ou cadastre sua primeira turma.');
      actions.push({ label: 'Carregar Exemplo EMTI 45h', fn: 'HIE.loadDemoIntegral(); HIEHelp.close();' });
      actions.push({ label: 'Cadastrar Turma', fn: "HIE.tab('classes'); HIEHelp.close();" });
      return { text: lines.join('\n'), actions };
    }

    if (!diag.ready) {
      lines.push(`• **Pendências bloqueantes (${diag.errors.length})**:`);
      for (const e of diag.errors.slice(0, 4)) {
        lines.push(`  - ${e.message}`);
      }
      if (diag.missingTeacherCount > 0) {
        actions.push({
          label: `Corrigir ${diag.missingTeacherCount} carga(s) sem professor`,
          fn: "HIE.goFix('loads', true); HIEHelp.close();"
        });
      } else if (diag.errors[0]) {
        actions.push({
          label: 'Ir para a aba com pendência',
          fn: `HIE.goFix('${diag.errors[0].tab}', false); HIEHelp.close();`
        });
      }
    } else {
      lines.push('• **Status**: ✓ Todos os cadastros estão consistentes e prontos para gerar a grade!');
      if (!data.timetable.length) {
        lines.push('• Ainda não há uma grade gerada. Clique abaixo para gerar agora.');
        actions.push({ label: '✦ Gerar horários agora', fn: 'HIE.generate(); HIEHelp.close();' });
      }
    }

    if (diag.warnings.length) {
      lines.push(`• **Avisos (${diag.warnings.length})**: ${diag.warnings[0].message}`);
    }

    if (data.timetable.length) {
      const worstTeacher = [...analytics.teachers].sort((a, b) => b.gaps - a.gaps)[0];
      lines.push(
        `• **Grade atual**: ${data.timetable.length} aulas alocadas, **${analytics.totalGaps} janela(s) docente(s)**${
          lockedCount ? ` e **${lockedCount} aula(s) travada(s)**` : ''
        }.`
      );
      if (worstTeacher && worstTeacher.gaps > 0) {
        lines.push(
          `• **Dica de otimização**: ${worstTeacher.teacher_name} possui ${worstTeacher.gaps} janela(s). Você pode ajustar manualmente na grade ou clicar em *Gerar novamente* com "Minimizar janelas" ativado.`
        );
      }
      actions.push({ label: 'Abrir Grade de horários', fn: "HIE.tab('schedule'); HIEHelp.close();" });
    }

    return { text: lines.join('\n'), actions };
  }

  async function askGeminiIfConfigured(question, snap) {
    const apiKey = (localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim();
    if (!apiKey) return null;

    const activeTab = getActiveAppTab();
    const tabInfo = TAB_CONTEXT_TIPS[activeTab]?.name || activeTab;
    const summary = snap
      ? `Escola: ${snap.data.settings.school_name}; Turmas: ${snap.data.classes.length}; Professores: ${snap.data.teachers.length}; Cargas: ${snap.data.requirements.length}; Aulas geradas: ${snap.data.timetable.length}; Bloqueios diagnóstico: ${snap.diag.errors.length} (${snap.diag.errors.slice(0, 3).map((e) => e.message).join(' | ')}); Janelas docentes: ${snap.analytics.totalGaps}; Conformidade SEE-MG: ${snap.data.settings.see_mg_strict !== false ? 'ativa' : 'flexível'}.`
      : 'Sem dados carregados.';

    const systemPrompt =
      'Você é o Assistente IA oficial do H.E.I (Horário Escolar Inteligente), especializado em organização escolar no Brasil (LDB 9.394/1996, Novo Ensino Médio Lei 14.945/2024, Lei do Piso 11.738/2008, BNCC e SEE-MG). ' +
      'Responda em português do Brasil, de forma objetiva, prática e passo a passo (máximo 140 palavras). ' +
      `Contexto atual do usuário — Aba aberta: ${tabInfo}. Estado da escola: ${summary}`;

    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: `${systemPrompt}\n\nPergunta do usuário: ${question}` }] }],
            generationConfig: { temperature: 0.3, maxOutputTokens: 320 }
          })
        }
      );
      if (!res.ok) return null;
      const json = await res.json();
      const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
      return text ? text.trim() : null;
    } catch {
      return null;
    }
  }

  async function answerQuestion(question) {
    const q = String(question || '').trim();
    if (!q) return;

    chatHistory.push({ role: 'user', text: q });
    renderChat();

    const snap = await getLiveSchoolSnapshot();
    const qNorm = q.toLowerCase();

    // Intenção de diagnóstico ao vivo da escola
    const wantsDiag = /(analis|diagn|status|minha escola|o que falta|pend[eê]ncia|por que n[aã]o gera|problema na minha)/i.test(qNorm);
    if (wantsDiag) {
      const diagReply = buildSmartDiagnosisMessage(snap);
      chatHistory.push({ role: 'ai', badge: 'IA Local · Diagnóstico ao Vivo', ...diagReply });
      renderChat();
      return;
    }

    // Se houver chave Gemini configurada, tenta IA generativa com contexto completo
    const hasKey = Boolean((localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim());
    if (hasKey) {
      chatHistory.push({ role: 'ai', text: 'Consultando Gemini IA...', pending: true });
      renderChat();
      const geminiText = await askGeminiIfConfigured(q, snap);
      chatHistory = chatHistory.filter((m) => !m.pending);
      if (geminiText) {
        chatHistory.push({ role: 'ai', badge: 'Gemini IA', text: geminiText, actions: [] });
        renderChat();
        return;
      }
    }

    // Motor Semântico Local (BM25 simplificado)
    const tokens = cleanTokens(q);
    let bestDoc = null;
    let bestScore = 0;
    for (const doc of KNOWLEDGE_BASE) {
      const s = scoreDoc(tokens, doc);
      if (s > bestScore) {
        bestScore = s;
        bestDoc = doc;
      }
    }

    if (bestDoc && bestScore >= 2.5) {
      chatHistory.push({
        role: 'ai',
        badge: 'Motor IA H.E.I',
        text: `**${bestDoc.title}**\n${bestDoc.answer}`,
        actions: bestDoc.actions || []
      });
    } else {
      const activeTab = getActiveAppTab();
      const ctx = TAB_CONTEXT_TIPS[activeTab] || TAB_CONTEXT_TIPS.overview;
      chatHistory.push({
        role: 'ai',
        badge: 'Motor IA H.E.I',
        text:
          `Você está na aba **${ctx.name}**. ${ctx.tip}\n\n` +
          'Posso ajudar com **Tempo Integral SEE-MG (45h/35h)**, **regras de módulo-aula e PEB**, **mover/travar aulas na grade**, **Excel/PDF** ou **analisar pendências da sua escola**. Experimente clicar em uma das sugestões abaixo!',
        actions: [
          { label: '✦ Analisar minha escola agora', fn: 'HIEHelp.runSmartDiagnosis();' },
          { label: 'Ver Guia Passo a Passo', fn: "HIEHelp.setTab('guide');" }
        ]
      });
    }
    renderChat();
  }

  function formatMarkdownLite(text) {
    return esc(text)
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/`(.+?)`/g, '<code>$1</code>')
      .replace(/\n/g, '<br>');
  }

  function renderChat() {
    const el = document.getElementById('helpChatMessages');
    if (!el) return;
    el.innerHTML = chatHistory
      .map((m) => {
        const actionsHtml =
          m.actions && m.actions.length
            ? `<div class="help-msg-actions">${m.actions
                .map((a) => `<button type="button" class="help-action-pill" onclick="${a.fn}">${esc(a.label)}</button>`)
                .join('')}</div>`
            : '';
        return `
          <div class="help-msg ${m.role === 'user' ? 'from-user' : 'from-ai'}">
            ${m.badge ? `<span class="help-ai-badge">${esc(m.badge)}</span>` : ''}
            <div class="help-msg-text">${formatMarkdownLite(m.text)}</div>
            ${actionsHtml}
          </div>`;
      })
      .join('');
    el.scrollTop = el.scrollHeight;
  }

  function renderContextBanner() {
    const el = document.getElementById('helpContextBanner');
    if (!el) return;
    const activeTab = getActiveAppTab();
    const ctx = TAB_CONTEXT_TIPS[activeTab] || TAB_CONTEXT_TIPS.overview;
    el.innerHTML = `<b>Dica da aba atual (${esc(ctx.name)}):</b> ${formatMarkdownLite(ctx.tip)}`;
  }

  function updateGeminiStatus() {
    const input = document.getElementById('helpGeminiKey');
    const status = document.getElementById('helpGeminiStatus');
    const key = (localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim();
    if (input && document.activeElement !== input) input.value = key;
    if (status) {
      status.textContent = key ? '✓ Gemini IA conectado (com fallback local)' : 'Motor IA Local ativo (100% offline)';
      status.className = 'help-gemini-status ' + (key ? 'connected' : '');
    }
  }

  function open(tabName) {
    if (global.HIEAuth && !global.HIEAuth.isAuthenticated()) return;
    const drawer = document.getElementById('hieHelpDrawer');
    if (!drawer) return;
    isOpen = true;
    drawer.hidden = false;
    if (tabName) setTab(tabName);
    renderContextBanner();
    updateGeminiStatus();

    if (!chatHistory.length) {
      const activeTab = getActiveAppTab();
      const ctx = TAB_CONTEXT_TIPS[activeTab] || TAB_CONTEXT_TIPS.overview;
      chatHistory.push({
        role: 'ai',
        badge: 'Assistente IA · H.E.I',
        text:
          `Olá! Sou o **Assistente IA do H.E.I (Horário Escolar Inteligente)** (atalho **F1**). Você está em **${ctx.name}**.\n` +
          'Pergunte qualquer dúvida sobre o sistema, regras da **SEE-MG** (Regular ou Tempo Integral EMTI/EFTI) ou clique abaixo para eu analisar os dados da sua escola agora.',
        actions: [
          { label: '✦ Analisar minha escola agora', fn: 'HIEHelp.runSmartDiagnosis();' },
          { label: 'Como funciona o Tempo Integral SEE-MG?', fn: "HIEHelp.ask('Como funciona o Tempo Integral SEE-MG?');" },
          { label: 'Como mover e travar aulas?', fn: "HIEHelp.ask('Como mover e travar aulas na grade?');" }
        ]
      });
    }
    renderChat();
    setTimeout(() => document.getElementById('helpAskInput')?.focus(), 60);
  }

  function close() {
    const drawer = document.getElementById('hieHelpDrawer');
    if (!drawer) return;
    isOpen = false;
    drawer.hidden = true;
  }

  function toggle() {
    if (isOpen) close();
    else open();
  }

  function setTab(name) {
    activeHelpTab = name;
    document.querySelectorAll('.help-tab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.helptab === name);
    });
    document.querySelectorAll('.help-pane').forEach((p) => {
      p.classList.toggle('active', p.id === `helpPane_${name}`);
    });
  }

  async function runSmartDiagnosis() {
    setTab('ai');
    const snap = await getLiveSchoolSnapshot();
    const reply = buildSmartDiagnosisMessage(snap);
    chatHistory.push({ role: 'user', text: 'Analisar minha escola agora' });
    chatHistory.push({ role: 'ai', badge: 'IA Local · Diagnóstico ao Vivo', ...reply });
    renderChat();
  }

  function submitAsk(e) {
    e.preventDefault();
    const input = document.getElementById('helpAskInput');
    if (!input) return;
    const q = input.value.trim();
    if (!q) return;
    input.value = '';
    answerQuestion(q);
  }

  function saveGeminiKey() {
    const input = document.getElementById('helpGeminiKey');
    if (!input) return;
    const val = input.value.trim();
    if (val) localStorage.setItem(GEMINI_KEY_STORAGE, val);
    else localStorage.removeItem(GEMINI_KEY_STORAGE);
    updateGeminiStatus();
  }

  // Atalho global F1 (abre/fecha Assistente de Ajuda) e Esc (fecha)
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F1') {
      e.preventDefault();
      toggle();
    } else if (e.key === 'Escape' && isOpen) {
      e.stopImmediatePropagation();
      close();
    }
  });

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('hieHelpDrawer')?.addEventListener('click', (e) => {
      if (e.target.id === 'hieHelpDrawer') close();
    });
  });

  global.HIEHelp = {
    open,
    close,
    toggle,
    setTab,
    ask: answerQuestion,
    submitAsk,
    runSmartDiagnosis,
    saveGeminiKey
  };
})(window);
