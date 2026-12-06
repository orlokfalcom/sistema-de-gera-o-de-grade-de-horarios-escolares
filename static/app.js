/**
 * HIE — Controlador de Interface (UI)
 */
(function () {
  'use strict';

  const DAYNAMES = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  const THEME_KEY = 'hie_theme_mode';
  let DATA = null;
  let scheduleView = 'class'; // 'class' | 'teacher' | 'room' | 'mural'
  let expandedTeachers = new Set();
  let selectedSlot = null; // { classId, day, period }
  let dragSource = null; // { classId, day, period }
  let undoStack = [];
  let redoStack = [];
  let toastTimer = null;
  let activeModalResolver = null;
  let lastHeatmapData = null;
  let selectedHeatmapSlot = null;
  let cmdList = [];
  let cmdActiveIdx = 0;
  let cachedAuditLogs = [];

  function pushUndoSnapshot() {
    if (!DATA || !DATA.timetable || window.HIEStore.mode === 'server') return;
    undoStack.push(DATA.timetable.map((x) => ({ ...x })));
    if (undoStack.length > 25) undoStack.shift();
    redoStack = [];
  }

  function updateUndoRedoButtons() {
    const uBtn = document.getElementById('undoBtn');
    const rBtn = document.getElementById('redoBtn');
    const sBtn = document.getElementById('saveScenarioBtn');
    const isBrowser = window.HIEStore && window.HIEStore.mode !== 'server';
    const hasTT = DATA && DATA.timetable && DATA.timetable.length > 0;
    if (uBtn) uBtn.style.display = isBrowser && undoStack.length ? 'inline-flex' : 'none';
    if (rBtn) rBtn.style.display = isBrowser && redoStack.length ? 'inline-flex' : 'none';
    if (sBtn) sBtn.style.display = isBrowser && hasTT ? 'inline-flex' : 'none';
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[c]));
  }

  function norm(s) {
    return String(s ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  function toast(msg, isError = false) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.className = 'toast' + (isError ? ' error' : '');
    t.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      t.style.display = 'none';
    }, 4500);
  }

  function tab(name) {
    document.querySelectorAll('.panel').forEach((x) => x.classList.remove('active'));
    document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
    const panel = document.getElementById(name);
    const btn = document.querySelector(`[data-tab="${name}"]`);
    if (panel) panel.classList.add('active');
    if (btn) btn.classList.add('active');
  }

  // ===== Theme (Dark / Light) =====
  function applyTheme(mode) {
    const isDark = mode === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    for (const id of ['themeToggle', 'authThemeToggle']) {
      const btn = document.getElementById(id);
      if (btn) {
        btn.textContent = isDark ? '☀' : '☾';
        btn.title = isDark ? 'Alternar para modo claro' : 'Alternar para modo escuro';
      }
    }
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved) applyTheme(saved);
  }

  // ===== Modals =====
  function openModal({ title, bodyHtml, footHtml }) {
    const modal = document.getElementById('hieModal');
    document.getElementById('modalTitle').textContent = title || '';
    document.getElementById('modalBody').innerHTML = bodyHtml || '';
    document.getElementById('modalFoot').innerHTML = footHtml || '';
    modal.hidden = false;
  }

  function closeModal(result = false) {
    const modal = document.getElementById('hieModal');
    if (modal) modal.hidden = true;
    if (activeModalResolver) {
      const resolve = activeModalResolver;
      activeModalResolver = null;
      resolve(result);
    }
  }

  function confirmModal(title, message, confirmLabel = 'Confirmar', danger = false) {
    return new Promise((resolve) => {
      activeModalResolver = resolve;
      openModal({
        title,
        bodyHtml: `<p class="modal-msg">${esc(message)}</p>`,
        footHtml: `
          <button type="button" class="btn light" onclick="HIE.closeModal(false)">Cancelar</button>
          <button type="button" class="btn ${danger ? 'danger-btn' : 'primary'}" onclick="HIE.closeModal(true)">${esc(confirmLabel)}</button>
        `
      });
    });
  }

  function getTeacherLoadMap() {
    const map = new Map();
    for (const r of DATA.requirements) {
      if (r.teacher_id) {
        map.set(r.teacher_id, (map.get(r.teacher_id) || 0) + Number(r.lessons_per_week));
      }
    }
    return map;
  }

  function getClassLoadMap() {
    const map = new Map();
    for (const r of DATA.requirements) {
      map.set(r.class_id, (map.get(r.class_id) || 0) + Number(r.lessons_per_week));
    }
    return map;
  }

  async function refresh() {
    if (window.HIEAuth && !window.HIEAuth.isAuthenticated()) return;
    DATA = await window.HIEStore.getData();
    renderAll();
  }

  function renderAuthState(user) {
    const gate = document.getElementById('authGate');
    const badge = document.getElementById('authUserBadge');
    const passBtn = document.getElementById('changePassBtn');
    const logoutBtn = document.getElementById('logoutBtn');
    const errBox = document.getElementById('authError');

    if (user) {
      document.body.classList.remove('auth-locked');
      if (gate) gate.hidden = true;
      if (badge) {
        badge.textContent = `${user.name} · ${user.role}`;
        badge.hidden = false;
      }
      if (passBtn) passBtn.hidden = false;
      if (logoutBtn) logoutBtn.hidden = false;
      if (errBox) {
        errBox.hidden = true;
        errBox.textContent = '';
      }
      const form = document.getElementById('authLoginForm');
      if (form) form.reset();
      const passInput = document.getElementById('authPassword');
      if (passInput) passInput.type = 'password';
      refresh().catch((e) => toast(e.message, true));
    } else {
      document.body.classList.add('auth-locked');
      if (gate) gate.hidden = false;
      if (badge) {
        badge.textContent = '';
        badge.hidden = true;
      }
      if (passBtn) passBtn.hidden = true;
      if (logoutBtn) logoutBtn.hidden = true;
      DATA = null;
      selectedSlot = null;
      undoStack = [];
      redoStack = [];
      if (window.HIEHelp) window.HIEHelp.close();
      closeCommandPalette();
      closeModal(false);
      const passInput = document.getElementById('authPassword');
      if (passInput) {
        passInput.value = '';
        passInput.type = 'password';
      }
      setTimeout(() => document.getElementById('authUsername')?.focus(), 40);
    }
  }

  function renderAll() {
    const nd = Number(DATA.settings.days_per_week) || 5;
    const np = Number(DATA.settings.periods_per_day) || 6;
    const totalSlots = nd * np;

    const schoolSubtitle = document.getElementById('schoolSubtitle');
    if (schoolSubtitle) {
      const loc = [DATA.settings.city, DATA.settings.uf].filter(Boolean).join('/');
      const baseName = DATA.settings.school_name || 'Horário Escolar Inteligente';
      schoolSubtitle.textContent = loc ? `${baseName} · ${loc}` : baseName;
    }
    const modeBadge = document.getElementById('modeStatus');
    if (modeBadge) {
      modeBadge.innerHTML =
        window.HIEStore.mode === 'server'
          ? '<i></i> Servidor local (SQLite)'
          : '<i></i> Modo Navegador · GitHub Pages';
    }

    const totalReqLessons = DATA.requirements.reduce((acc, r) => acc + Number(r.lessons_per_week), 0);
    const counts = [
      ['Turmas', DATA.classes.length, '▣', 'stat-blue', 'turmas ativas'],
      ['Disciplinas', DATA.subjects.length, '◎', 'stat-indigo', 'componentes'],
      ['Professores', DATA.teachers.length, '◉', 'stat-teal', 'docentes'],
      ['Aulas planejadas', totalReqLessons, '⊞', 'stat-amber', 'aulas/semana'],
      ['Aulas geradas', DATA.timetable.length, '✦', 'stat-emerald', 'alocadas']
    ];
    document.getElementById('stats').innerHTML = counts
      .map(
        ([label, value, icon, cls, unit]) => `
        <div class="stat ${cls}">
          <div class="stat-top">
            <small>${label}</small>
            <span class="stat-ico" aria-hidden="true">${icon}</span>
          </div>
          <strong>${value}</strong>
          <span class="stat-sub">${unit}</span>
        </div>`
      )
      .join('');

    fillSelects();
    renderList('classes', totalSlots);
    renderList('subjects', totalSlots);
    renderList('teachers', totalSlots);
    renderList('rooms', totalSlots);
    renderSyllabi();
    renderRequirements();
    renderAvailability();
    renderSchedule();
    renderPedagogyStepper();
    renderQualityDashboard();
    renderHealthPanel();
    renderShiftSummary();
    renderToolsPanel();
    renderHeatmap();
    refreshGovernance();

    document.getElementById('schoolName').value = DATA.settings.school_name || '';
    const netEl = document.getElementById('networkType');
    if (netEl) netEl.value = DATA.settings.network_type || 'Rede Pública / LDB Nacional';
    const ufEl = document.getElementById('schoolUf');
    if (ufEl) ufEl.value = DATA.settings.uf || '';
    const cityEl = document.getElementById('schoolCity');
    if (cityEl) cityEl.value = DATA.settings.city || '';
    const weeksEl = document.getElementById('schoolWeeks');
    if (weeksEl) weeksEl.value = String(DATA.settings.school_weeks || 40);
    document.getElementById('days').value = String(nd);
    document.getElementById('periods').value = String(np);

    const rules = window.HIEStore.normalizeShiftRules(DATA.settings.shift_rules);
    const shiftPeriods = window.HIEStore.normalizeShiftPeriods(DATA.settings.shift_periods, np);
    for (const shift of window.HIEStore.SHIFTS) {
      const sel = document.getElementById(`shiftRule_${shift}`);
      if (sel) sel.value = rules[shift];
      const spEl = document.getElementById(`shiftPeriods_${shift}`);
      if (spEl) spEl.value = String(shiftPeriods[shift]);
    }
    const prio = window.HIEStore.normalizePriorityRules(DATA.settings.priority_rules);
    const setCheck = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.checked = val;
    };
    setCheck('seeMgStrict', DATA.settings.see_mg_strict !== false);
    setCheck('prioBnccFirst', prio.bncc_first_periods);
    setCheck('prioTechDouble', prio.tech_double_blocks);
    setCheck('prioAvoidBnccConsec', prio.avoid_bncc_consecutive);
    setCheck('prioMinGaps', prio.minimize_teacher_gaps);

    const bell = window.HIEStore.normalizeBellSchedule(DATA.settings.bell_schedule);
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = val;
    };
    setVal('bellStartManha', bell.start_Manhã);
    setVal('bellStartTarde', bell.start_Tarde);
    setVal('bellStartNoite', bell.start_Noite);
    setVal('bellStartIntegral', bell.start_Integral);
    setVal('bellLessonMin', bell.lesson_minutes);
    setVal('bellLessonMinNoite', bell.lesson_minutes_Noite);
    setVal('bellBreakAfter', bell.break_after);
    setVal('bellBreakMin', bell.break_minutes);
    setVal('bellNightBreakAfter', bell.night_break_after);
    setVal('bellNightBreakMin', bell.night_break_minutes);
    setVal('bellIntB1After', bell.integral_break1_after);
    setVal('bellIntB1Min', bell.integral_break1_minutes);
    setVal('bellIntLunchAfter', bell.integral_lunch_after);
    setVal('bellIntLunchMin', bell.integral_lunch_minutes);
    setVal('bellIntB2After', bell.integral_break2_after);
    setVal('bellIntB2Min', bell.integral_break2_minutes);

    syncClassLevelOptions();
    togglePrintPageBreak();

    const browserTools = document.getElementById('browserStorageTools');
    if (browserTools) {
      browserTools.style.display = window.HIEStore.mode === 'server' ? 'none' : 'flex';
    }
  }

  // ===== Guided Pedagogical Journey Stepper =====
  function renderPedagogyStepper() {
    const el = document.getElementById('pedagogyStepper');
    if (!el || !DATA || !window.HIEEngine) return;

    const diag = window.HIEEngine.diagnoseData(DATA);
    const hasClasses = DATA.classes.length > 0;
    const hasSubjects = DATA.subjects.length > 0;
    const hasTeachers = DATA.teachers.length > 0;
    const hasLoads = DATA.requirements.length > 0;
    const loadsReady = hasLoads && diag.missingTeacherCount === 0;
    const hasSchedule = DATA.timetable.length > 0;

    const steps = [
      {
        num: '1',
        title: 'Perfil & Turnos',
        desc: DATA.settings.see_mg_strict !== false ? 'Padrão SEE-MG ativo' : 'Modo flexível',
        done: true,
        tab: 'settings'
      },
      {
        num: '2',
        title: 'Turmas & Ementas',
        desc: hasClasses ? `${DATA.classes.length} turma(s) · ${DATA.subjects.length} disc.` : 'Cadastre turmas e matriz',
        done: hasClasses && hasSubjects,
        tab: hasClasses ? 'syllabi' : 'classes'
      },
      {
        num: '3',
        title: 'Corpo Docente',
        desc: hasTeachers ? `${DATA.teachers.length} professor(es)` : 'Cadastre docentes',
        done: hasTeachers,
        tab: 'teachers'
      },
      {
        num: '4',
        title: 'Cargas Horárias',
        desc: loadsReady
          ? `${DATA.requirements.length} carga(s) vinculadas`
          : diag.missingTeacherCount > 0
          ? `${diag.missingTeacherCount} sem professor`
          : 'Vincule aulas às turmas',
        done: loadsReady,
        tab: 'loads'
      },
      {
        num: '5',
        title: 'Grade Otimizada',
        desc: hasSchedule ? `${DATA.timetable.length} aulas geradas` : 'Pronto para gerar',
        done: hasSchedule,
        tab: 'schedule'
      }
    ];

    const doneCount = steps.filter((s) => s.done).length;
    const pct = Math.round((doneCount / steps.length) * 100);
    let currentFound = false;

    const stepsHtml = steps
      .map((s) => {
        let stateCls = 'is-pending';
        if (s.done) stateCls = 'is-done';
        else if (!currentFound) {
          stateCls = 'is-current';
          currentFound = true;
        }
        return `
          <button type="button" class="pstep ${stateCls}" onclick="HIE.tab('${s.tab}')">
            <span class="pstep-dot">${s.done ? '✓' : s.num}</span>
            <span class="pstep-text">
              <b>${esc(s.title)}</b>
              <small>${esc(s.desc)}</small>
            </span>
          </button>`;
      })
      .join('');

    el.innerHTML = `
      <div class="pstepper-head">
        <div>
          <span class="pstepper-eyebrow">TRILHA PEDAGÓGICA DE MONTAGEM</span>
          <strong>${pct === 100 ? 'Planejamento completo! Grade pronta para uso.' : `Progresso da escola: ${doneCount} de ${steps.length} etapas concluídas`}</strong>
        </div>
        <div class="pstepper-meter">
          <div class="pstepper-bar"><div class="pstepper-fill" style="width:${pct}%"></div></div>
          <span>${pct}%</span>
        </div>
      </div>
      <div class="pstepper-track">${stepsHtml}</div>`;
  }

  // ===== Pre-generation Diagnostic Health Panel =====
  function renderHealthPanel() {
    const el = document.getElementById('healthPanel');
    if (!el || !DATA || !window.HIEEngine) return;

    if (!DATA.classes.length && !DATA.requirements.length) {
      el.innerHTML = '';
      return;
    }

    const diag = window.HIEEngine.diagnoseData(DATA);
    const maxShow = 5;

    if (diag.ready && !diag.warnings.length) {
      el.innerHTML = `
        <div class="health-box health-ok">
          <div>
            <b>✓ Diagnóstico concluído — tudo pronto para gerar</b>
            <small>Todas as turmas, cargas horárias, regras de turno e disponibilidade docente estão consistentes.</small>
          </div>
          <button type="button" class="btn primary small-btn" onclick="HIE.generate()">✦ Gerar agora</button>
        </div>`;
      return;
    }

    const itemsHtml = [
      ...diag.errors.slice(0, maxShow).map(
        (e) => `<li class="diag-err"><span>${esc(e.message)}</span><button type="button" class="text-btn" onclick="HIE.goFix('${e.tab}', ${e.tab === 'loads' && e.message.startsWith('Defina um professor') ? 'true' : 'false'})">Corrigir →</button></li>`
      ),
      ...diag.warnings.slice(0, Math.max(0, maxShow - diag.errors.length)).map(
        (w) => `<li class="diag-warn"><span>${esc(w.message)}</span><button type="button" class="text-btn" onclick="HIE.goFix('${w.tab}', false)">Ver →</button></li>`
      )
    ].join('');

    const totalHidden = diag.errors.length + diag.warnings.length - maxShow;
    const statusCls = diag.ready ? 'health-warn' : 'health-err';
    const title = diag.ready
      ? `Atenção: ${diag.warnings.length} aviso${diag.warnings.length === 1 ? '' : 's'} (pronto para gerar)`
      : `Pendências antes de gerar: ${diag.errors.length} bloqueio${diag.errors.length === 1 ? '' : 's'}`;

    el.innerHTML = `
      <div class="health-box ${statusCls}">
        <div class="health-head">
          <b>${title}</b>
          ${diag.ready ? '<button type="button" class="btn primary small-btn" onclick="HIE.generate()">✦ Gerar horários</button>' : ''}
        </div>
        <ul class="diag-list">${itemsHtml}</ul>
        ${totalHidden > 0 ? `<small class="diag-more">+ ${totalHidden} outro${totalHidden === 1 ? '' : 's'} item(ns) na verificação.</small>` : ''}
      </div>`;
  }

  function renderList(kind, totalSlots) {
    const query = norm(document.getElementById(`search_${kind}`)?.value || '');
    const arr = DATA[kind].filter((x) => {
      if (!query) return true;
      const hay = norm(
        kind === 'classes'
          ? `${x.name} ${x.level} ${x.shift} ${x.year}`
          : kind === 'subjects'
          ? `${x.name} ${x.area} ${x.category} ${x.room_type}`
          : kind === 'teachers'
          ? `${x.name} ${x.email}`
          : `${x.name} ${x.room_type}`
      );
      return hay.includes(query);
    });

    const el = document.getElementById(kind + 'List');
    const teacherLoads = kind === 'teachers' ? getTeacherLoadMap() : null;
    const classLoads = kind === 'classes' ? getClassLoadMap() : null;

    el.innerHTML =
      arr
        .map((x) => {
          let detail = '';
          let badge = '';

          if (kind === 'classes') {
            const nd = Number(DATA.settings.days_per_week) || 5;
            const shNp = window.HIEEngine.getShiftPeriods(DATA.settings, x.shift || 'Manhã', x.level);
            const classSlots = nd * shNp;
            detail = `${x.level} · ${x.year || 'Ano não informado'} · ${x.shift} (${shNp} aulas/dia)`;
            const used = classLoads.get(x.id) || 0;
            const cls = used > classSlots ? 'badge danger' : used === classSlots ? 'badge ok' : 'badge';
            const shiftErr = window.HIEStore.validateClassShift(x.level, x.shift, DATA.settings.shift_rules);
            badge = `<span class="${cls}">${used}/${classSlots} aulas</span>`;
            if (shiftErr) {
              badge += ` <span class="badge danger" title="${esc(shiftErr)}">Fora da regra do turno</span>`;
            }
          } else if (kind === 'subjects') {
            detail = `${x.area || 'Área não definida'} · ${x.category} · ${x.room_type || 'Sem sala especial'}`;
          } else if (kind === 'teachers') {
            detail = `${x.email || 'Sem e-mail'} · Limite ${x.max_weekly} aulas/semana`;
            const used = teacherLoads.get(x.id) || 0;
            const cls = used > x.max_weekly ? 'badge danger' : used > 0 ? 'badge ok' : 'badge';
            badge = `<span class="${cls}">${used}/${x.max_weekly} aulas</span>`;
          } else {
            detail = `${x.room_type} · Capacidade ${x.capacity}`;
          }

          return `
            <div class="data-row">
              <div>
                <b>${esc(x.name)}</b> ${badge}
                <small>${esc(detail)}</small>
              </div>
              <div class="row-actions">
                <button type="button" class="edit-btn" onclick="HIE.openEditModal('${kind}', ${x.id})">Editar</button>
                <button type="button" class="delete" onclick="HIE.removeItem('${kind}', ${x.id})">Excluir</button>
              </div>
            </div>`;
        })
        .join('') ||
      `<div class="empty">${query ? 'Nenhum registro encontrado para a busca.' : 'Nenhum cadastro realizado.'}</div>`;
  }

  function renderRequirements() {
    const el = document.getElementById('requirementsList');
    const q = norm(document.getElementById('search_loads')?.value || '');
    const fClass = document.getElementById('filterLoadClass')?.value || '';
    const fTeacher = document.getElementById('filterLoadTeacher')?.value || '';
    const fMissing = document.getElementById('filterLoadMissing')?.checked || false;

    const filtered = DATA.requirements.filter((x) => {
      if (fClass && String(x.class_id) !== fClass) return false;
      if (fTeacher && String(x.teacher_id || '') !== fTeacher) return false;
      if (fMissing && x.teacher_id) return false;
      if (q) {
        const hay = norm(`${x.class_name} ${x.subject_name} ${x.teacher_name} ${x.room_name}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    el.innerHTML =
      filtered
        .map((x) => {
          const missingTeacher = !x.teacher_id;
          return `
          <div class="data-row ${missingTeacher ? 'row-warn' : ''}">
            <div>
              <b>${esc(x.class_name)} · ${esc(x.subject_name)}</b>
              <span class="badge">${x.lessons_per_week} aula${x.lessons_per_week > 1 ? 's' : ''}/sem</span>
              ${missingTeacher ? '<span class="badge danger">Sem professor</span>' : ''}
              <small>${esc(x.teacher_name || 'Selecione um professor ao lado')}${x.room_name ? ' · Sala: ' + esc(x.room_name) : ''}</small>
            </div>
            <div class="row-actions">
              <select class="inline-select" aria-label="Professor" onchange="HIE.assignRequirementTeacher(${x.id}, this.value)">
                <option value="">Definir professor...</option>
                ${DATA.teachers
                  .map((t) => `<option value="${t.id}" ${t.id === x.teacher_id ? 'selected' : ''}>${esc(t.name)}</option>`)
                  .join('')}
              </select>
              <button type="button" class="edit-btn" onclick="HIE.openEditModal('requirements', ${x.id})">Editar</button>
              <button type="button" class="delete" onclick="HIE.removeItem('requirements', ${x.id})">Excluir</button>
            </div>
          </div>`;
        })
        .join('') ||
      `<div class="empty">${
        q || fClass || fTeacher || fMissing
          ? 'Nenhuma carga horária corresponde aos filtros aplicados.'
          : 'Nenhuma carga horária cadastrada.'
      }</div>`;
  }

  function renderSyllabi() {
    const el = document.getElementById('syllabiList');
    if (!el) return;
    const list = DATA.syllabi || [];
    if (!list.length) {
      el.innerHTML = '<div class="empty">Nenhuma ementa cadastrada. Use “Preencher modelo SEE-MG” ou cole os componentes acima.</div>';
      return;
    }

    const classOpts = DATA.classes
      .map((c) => `<option value="${c.id}">${esc(c.name)} (${esc(c.shift)})</option>`)
      .join('');

    el.innerHTML = list
      .map((syl) => {
        const items = syl.items || [];
        const totalLessons = items.reduce((a, it) => a + (Number(it.weekly_lessons) || 0), 0);
        const bnccCount = items.filter((it) => it.category === 'BNCC' || it.category === 'Formação Geral Básica').length;
        const techCount = items.filter((it) => it.category === 'Técnico SEE-MG' || it.category === 'Curso Técnico').length;

        const pills = items
          .map((it) => {
            const cls =
              it.category === 'Técnico SEE-MG' || it.category === 'Curso Técnico'
                ? 'pill-tech'
                : it.category === 'BNCC' || it.category === 'Formação Geral Básica'
                ? 'pill-bncc'
                : 'pill-itin';
            return `<span class="syl-pill ${cls}">${esc(it.subject_name)} · ${it.weekly_lessons}a/sem</span>`;
          })
          .join('');

        return `
          <div class="syllabus-card">
            <div class="syllabus-card-head">
              <div>
                <b>${esc(syl.name)}</b>
                <span class="badge">${esc(syl.modality)}</span>
                <span class="badge ok">${totalLessons} aulas/sem (${bnccCount} BNCC · ${techCount} Técnico)</span>
                ${syl.description ? `<small>${esc(syl.description)}</small>` : ''}
              </div>
              <div class="row-actions">
                <select id="applySylClass_${syl.id}" class="inline-select">
                  <option value="">Aplicar à turma...</option>
                  ${classOpts}
                </select>
                <button type="button" class="btn primary small-btn" onclick="HIE.applySyllabus(${syl.id})">Aplicar à turma</button>
                <button type="button" class="edit-btn" onclick="HIE.openEditModal('syllabi', ${syl.id})">Editar</button>
                <button type="button" class="delete" onclick="HIE.removeItem('syllabi', ${syl.id})">Excluir</button>
              </div>
            </div>
            <div class="syl-pills">${pills}</div>
          </div>`;
      })
      .join('');
  }

  function fillSelects() {
    const pairs = [
      ['loadClass', 'classes', 'Selecione a turma'],
      ['loadSubject', 'subjects', 'Selecione a disciplina'],
      ['loadTeacher', 'teachers', 'Selecione o professor'],
      ['loadRoom', 'rooms', 'Sala não definida'],
      ['filterLoadClass', 'classes', 'Todas as turmas'],
      ['filterLoadTeacher', 'teachers', 'Todos os professores']
    ];
    for (const [id, key, placeholder] of pairs) {
      const sel = document.getElementById(id);
      if (!sel) continue;
      const prev = sel.value;
      sel.innerHTML =
        `<option value="">${placeholder}</option>` +
        DATA[key].map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('');
      if (prev && DATA[key].some((x) => String(x.id) === prev)) {
        sel.value = prev;
      }
    }
    updateScheduleFilterOptions();
  }

  function updateScheduleFilterOptions() {
    const f = document.getElementById('scheduleFilter');
    if (!f) return;
    const prev = f.value;
    if (scheduleView === 'mural') {
      const nd = Number(DATA.settings.days_per_week) || 5;
      const dayOpts = DAYNAMES.slice(0, nd).map((d, idx) => ({ id: String(idx), name: d }));
      f.innerHTML =
        '<option value="">Todos os dias</option>' +
        dayOpts.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('');
      if (prev && dayOpts.some((x) => x.id === prev)) f.value = prev;
      else f.value = '';
      return;
    }
    let list = DATA.classes;
    let allLabel = 'Todas as turmas';
    if (scheduleView === 'teacher') {
      list = DATA.teachers;
      allLabel = 'Todos os professores';
    } else if (scheduleView === 'room') {
      list = DATA.rooms;
      allLabel = 'Todas as salas';
    }
    f.innerHTML =
      `<option value="">${allLabel}</option>` +
      list.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('');
    if (prev && list.some((x) => String(x.id) === prev)) {
      f.value = prev;
    } else {
      f.value = '';
    }
  }

  function renderAvailability() {
    const el = document.getElementById('availability');
    const nd = Number(DATA.settings.days_per_week) || 5;
    const np = window.HIEEngine.getMaxPeriods(DATA.settings, DATA.classes);
    const avail = DATA.availability || {};

    if (!DATA.teachers.length) {
      el.innerHTML = '<div class="empty">Cadastre professores para configurar disponibilidade.</div>';
      return;
    }

    el.innerHTML = DATA.teachers
      .map((t) => {
        const isExpanded = expandedTeachers.has(t.id);
        let dayCells = '';
        for (let d = 0; d < nd; d++) {
          let blockedCount = 0;
          for (let p = 0; p < np; p++) {
            if (avail[`${t.id}_${d}_${p}`] === 0) blockedCount++;
          }
          const allBlocked = blockedCount === np;
          const partial = blockedCount > 0 && blockedCount < np;
          dayCells += `
            <div class="avail-cell ${allBlocked ? 'blocked' : partial ? 'partial' : ''}">
              <span>${DAYNAMES[d]}</span>
              <label>
                <input type="checkbox" ${allBlocked ? 'checked' : ''}
                  onchange="HIE.toggleDayAvailability(${t.id}, ${d}, this.checked)">
                ${partial ? `${blockedCount}/${np} bloq.` : 'indisponível'}
              </label>
            </div>`;
        }

        let periodGrid = '';
        if (isExpanded) {
          periodGrid = `<div class="period-grid"><table><thead><tr><th>Aula</th>${DAYNAMES.slice(0, nd)
            .map((d) => `<th>${d}</th>`)
            .join('')}</tr></thead><tbody>`;
          for (let p = 0; p < np; p++) {
            periodGrid += `<tr><td>${p + 1}ª</td>`;
            for (let d = 0; d < nd; d++) {
              const blocked = avail[`${t.id}_${d}_${p}`] === 0;
              periodGrid += `<td>
                <button type="button" class="slot-toggle ${blocked ? 'is-blocked' : ''}"
                  onclick="HIE.togglePeriodAvailability(${t.id}, ${d}, ${p}, ${blocked ? 'true' : 'false'})">
                  ${blocked ? 'Bloqueado' : 'Livre'}
                </button>
              </td>`;
            }
            periodGrid += '</tr>';
          }
          periodGrid += '</tbody></table></div>';
        }

        return `
          <div class="avail-card">
            <div class="avail-row" style="grid-template-columns: 180px repeat(${nd}, 1fr) auto;">
              <b>${esc(t.name)}</b>
              ${dayCells}
              <button type="button" class="btn light small-btn" onclick="HIE.toggleTeacherPeriods(${t.id})">
                ${isExpanded ? 'Ocultar aulas' : 'Por aula'}
              </button>
            </div>
            ${periodGrid}
          </div>`;
      })
      .join('');
  }

  // ===== Schedule Grid + Interactive Move/Swap + Lock + Analytics =====
  function renderSchedule() {
    const el = document.getElementById('scheduleGrid');
    const empty = document.getElementById('scheduleEmpty');
    const summaryEl = document.getElementById('scheduleSummary');
    const analyticsEl = document.getElementById('teacherAnalytics');
    const hintEl = document.getElementById('scheduleInteractiveHint');
    const cancelBtn = document.getElementById('cancelMoveBtn');
    const unlockAllBtn = document.getElementById('unlockAllBtn');

    if (!DATA.timetable.length) {
      el.innerHTML = '';
      if (summaryEl) summaryEl.innerHTML = '';
      if (analyticsEl) analyticsEl.innerHTML = '';
      if (hintEl) hintEl.style.display = 'none';
      if (unlockAllBtn) unlockAllBtn.style.display = 'none';
      renderScenariosBar();
      updateUndoRedoButtons();
      empty.style.display = 'block';
      return;
    }

    empty.style.display = 'none';
    renderScenariosBar();
    updateUndoRedoButtons();
    const nd = Number(DATA.settings.days_per_week) || 5;
    const maxNp = window.HIEEngine.getMaxPeriods(DATA.settings, DATA.classes);
    const days = DAYNAMES.slice(0, nd);
    const selected = document.getElementById('scheduleFilter').value;

    const lockedCount = DATA.timetable.filter((a) => a.locked).length;
    if (unlockAllBtn) {
      unlockAllBtn.style.display = lockedCount > 0 ? 'inline-flex' : 'none';
      unlockAllBtn.textContent = `🔓 Destravar (${lockedCount})`;
    }
    if (hintEl) {
      hintEl.style.display = scheduleView === 'class' ? 'flex' : 'none';
    }
    if (cancelBtn) {
      cancelBtn.style.display = selectedSlot ? 'inline-block' : 'none';
    }

    const classById = new Map(DATA.classes.map((c) => [c.id, c]));
    const subjectCatMap = new Map(DATA.subjects.map((s) => [s.id, s.category || 'BNCC']));
    const isBnccCat = (cat) => cat === 'BNCC' || cat === 'Formação Geral Básica';
    const isTechCat = (cat) => cat === 'Técnico SEE-MG' || cat === 'Curso Técnico';

    let consecutiveBncc = 0;
    let techDoubleBlocks = 0;
    let bnccTotal = 0;
    let bnccPrime = 0;

    for (const a of DATA.timetable) {
      const cat = a.subject_category || subjectCatMap.get(a.subject_id) || 'BNCC';
      if (isBnccCat(cat)) {
        const cls = classById.get(a.class_id);
        const shift = cls ? cls.shift || 'Manhã' : 'Manhã';
        const cNp = window.HIEEngine.getShiftPeriods(DATA.settings, shift, cls?.level);
        const cutoff = shift === 'Integral' ? window.HIEEngine.getIntegralLunchAfter(DATA.settings, cNp) : Math.ceil(cNp / 2);
        bnccTotal++;
        if (a.period < cutoff) bnccPrime++;
      }
    }

    for (const c of DATA.classes) {
      const cNp = window.HIEEngine.getShiftPeriods(DATA.settings, c.shift || 'Manhã', c.level);
      const lunchAfter = c.shift === 'Integral' ? window.HIEEngine.getIntegralLunchAfter(DATA.settings, cNp) : -1;
      for (let d = 0; d < nd; d++) {
        for (let p = 0; p < cNp - 1; p++) {
          if (p + 1 === lunchAfter) continue;
          const a = DATA.timetable.find((x) => x.class_id === c.id && x.day === d && x.period === p);
          const b = DATA.timetable.find((x) => x.class_id === c.id && x.day === d && x.period === p + 1);
          if (a && b && a.subject_id === b.subject_id) {
            const cat = a.subject_category || subjectCatMap.get(a.subject_id) || 'BNCC';
            if (isTechCat(cat)) techDoubleBlocks++;
            else consecutiveBncc++;
          }
        }
      }
    }

    const bnccPrimePct = bnccTotal ? Math.round((bnccPrime / bnccTotal) * 100) : 100;
    const analytics = window.HIEEngine.computeTeacherAnalytics(DATA);
    const quality = window.HIEEngine.computeQualityScore ? window.HIEEngine.computeQualityScore(DATA) : null;

    if (summaryEl) {
      const qGradeCls = quality
        ? quality.score >= 88
          ? 'q-badge-ok'
          : quality.score >= 70
            ? 'q-badge-warn'
            : 'q-badge-bad'
        : '';
      summaryEl.innerHTML = `
        <div class="schedule-meta">
          ${quality && quality.hasSchedule ? `<span class="q-pill ${qGradeCls}" title="${esc(quality.label)}">★ Índice <b>${quality.score}/100</b> (${esc(quality.grade)})</span>` : ''}
          <span><b>${DATA.timetable.length}</b> aulas alocadas</span>
          <span><b>${quality ? quality.hardConflicts : 0}</b> conflitos obrigatórios</span>
          <span><b>${bnccPrimePct}%</b> BNCC nos horários prioritários</span>
          <span><b>${techDoubleBlocks}</b> bloco${techDoubleBlocks === 1 ? '' : 's'} técnico${techDoubleBlocks === 1 ? '' : 's'}</span>
          <span><b>${analytics.totalGaps}</b> janela${analytics.totalGaps === 1 ? '' : 's'} docente${analytics.totalGaps === 1 ? '' : 's'}</span>
          <span><b>${consecutiveBncc}</b> consecutiva${consecutiveBncc === 1 ? '' : 's'} BNCC</span>
          ${lockedCount ? `<span><b>🔒 ${lockedCount}</b> travada${lockedCount === 1 ? '' : 's'}</span>` : ''}
          <span class="legend">
            <i class="dot dot-bncc"></i>BNCC
            <i class="dot dot-tech"></i>Técnico SEE-MG
            <i class="dot dot-itin"></i>Integradoras/Itinerário
          </span>
        </div>`;
    }

    const schoolName = DATA.settings.school_name || 'Horário Escolar Inteligente';

    if (scheduleView === 'mural') {
      const targetDays = selected !== '' ? [Number(selected)] : Array.from({ length: nd }, (_, i) => i);
      const muralClasses = DATA.classes;
      el.innerHTML = targetDays
        .map((d) => {
          let html = `<div class="schedule-block mural-block">
            <div class="print-school-header">${esc(schoolName)} · Quadro Mural Geral</div>
            <div class="class-title">Quadro Mural — ${esc(days[d])} <small>${muralClasses.length} turma(s) lado a lado</small></div>
            <div class="schedule-wrap">
              <table class="schedule-table mural-table">
                <thead>
                  <tr>
                    <th>Aula</th>
                    ${muralClasses.map((c) => `<th>${esc(c.name)}<small class="mural-shift">${esc(c.shift)}</small></th>`).join('')}
                  </tr>
                </thead>
                <tbody>`;
          for (let p = 0; p < maxNp; p++) {
            html += `<tr><td>${p + 1}ª</td>`;
            for (const c of muralClasses) {
              const x = DATA.timetable.find((a) => a.class_id === c.id && a.day === d && a.period === p);
              if (x) {
                const cat = x.subject_category || subjectCatMap.get(x.subject_id) || 'BNCC';
                const catCls = isTechCat(cat) ? 'lesson-tech' : isBnccCat(cat) ? 'lesson-bncc' : 'lesson-itin';
                html += `<td class="${catCls}"><div class="lesson"><span>${esc(x.subject_name)}</span><small>${esc(x.teacher_name || '')}${x.room_name ? ' · ' + esc(x.room_name) : ''}</small></div></td>`;
              } else {
                const cNp = window.HIEEngine.getShiftPeriods(DATA.settings, c.shift || 'Manhã', c.level);
                html += `<td class="empty-slot">${p >= cNp ? '<small class="mural-off">—</small>' : ''}</td>`;
              }
            }
            html += '</tr>';
          }
          html += '</tbody></table></div></div>';
          return html;
        })
        .join('');
      renderTeacherAnalytics(analytics);
      return;
    }

    let entities = [];
    if (scheduleView === 'class') {
      entities = DATA.classes.filter((c) => !selected || String(c.id) === selected);
    } else if (scheduleView === 'teacher') {
      entities = DATA.teachers.filter((t) => !selected || String(t.id) === selected);
    } else {
      entities = DATA.rooms.filter((r) => !selected || String(r.id) === selected);
    }

    if (!entities.length) {
      el.innerHTML = '<div class="empty">Nenhum item encontrado para esta visualização.</div>';
      return;
    }

    el.innerHTML = entities
      .map((entity) => {
        const entityShift = scheduleView === 'class' ? entity.shift || 'Manhã' : 'Manhã';
        const entityNp = scheduleView === 'class' ? window.HIEEngine.getShiftPeriods(DATA.settings, entityShift, entity.level) : maxNp;
        const bell = window.HIEEngine.getPeriodTimes(DATA.settings, entityShift, entityNp);
        const breaksList = bell.breaks || (bell.breakSlot ? [bell.breakSlot] : []);

        let html = `<div class="schedule-block">
          <div class="print-school-header">${esc(schoolName)} · Grade de Horários</div>
          <div class="class-title">${esc(entity.name)}${
            scheduleView === 'class' ? ` <small>${esc(entity.level)} · ${esc(entity.shift)} (${entityNp} aulas/dia · ${entityNp * nd} aulas/sem)</small>` : ''
          }</div>
          <div class="schedule-wrap">
            <table class="schedule-table">
              <thead><tr><th>Aula</th>${days.map((d) => `<th>${d}</th>`).join('')}</tr></thead>
              <tbody>`;

        for (let p = 0; p < entityNp; p++) {
          const brk = scheduleView === 'class' ? breaksList.find((b) => b.afterPeriod === p - 1) : null;
          if (brk) {
            const rowCls = brk.type === 'lunch' ? 'break-row lunch-row' : 'break-row';
            const icon = brk.type === 'lunch' ? '🍽 ' : '☕ ';
            html += `<tr class="${rowCls}"><td colspan="${nd + 1}">${icon}${esc(brk.title || 'Intervalo')} · ${esc(brk.label)} (${brk.minutes} min)</td></tr>`;
          }

          const timeLabel = scheduleView === 'class' && bell.periods[p]
            ? `<small class="period-time">${esc(bell.periods[p].label)}</small>`
            : '';
          html += `<tr><td>${p + 1}ª${timeLabel}</td>`;

          for (let d = 0; d < nd; d++) {
            let itemsInSlot = [];
            if (scheduleView === 'class') {
              const x = DATA.timetable.find((a) => a.class_id === entity.id && a.day === d && a.period === p);
              if (x) itemsInSlot = [x];
            } else if (scheduleView === 'teacher') {
              itemsInSlot = DATA.timetable.filter((a) => a.teacher_id === entity.id && a.day === d && a.period === p);
            } else {
              itemsInSlot = DATA.timetable.filter((a) => a.room_id === entity.id && a.day === d && a.period === p);
            }

            if (scheduleView === 'class') {
              const x = itemsInSlot[0] || null;
              const isSelected =
                selectedSlot &&
                selectedSlot.classId === entity.id &&
                selectedSlot.day === d &&
                selectedSlot.period === p;

              let targetCls = '';
              let targetTitle = '';
              let targetActionPill = '';
              if (selectedSlot && selectedSlot.classId === entity.id && !isSelected) {
                const check = window.HIEEngine.validateMoveOrSwap(
                  DATA,
                  entity.id,
                  selectedSlot.day,
                  selectedSlot.period,
                  d,
                  p
                );
                if (check.ok) {
                  targetCls = check.isSwap ? ' slot-valid-target slot-swap-target' : ' slot-valid-target slot-move-target';
                  targetTitle = check.isSwap ? 'Clique para trocar de lugar com esta aula' : 'Clique para mover para este horário';
                  targetActionPill = check.isSwap
                    ? '<span class="slot-action-tag tag-swap">⇄ Trocar</span>'
                    : '<span class="slot-action-tag tag-move">✓ Mover</span>';
                } else {
                  targetCls = ' slot-invalid-target';
                  targetTitle = check.reason;
                }
              }

              const dndAttrs = `data-cid="${entity.id}" data-day="${d}" data-period="${p}" onclick="HIE.onSlotClick(${entity.id}, ${d}, ${p})" ondragover="HIE.onSlotDragOver(event)" ondrop="HIE.onSlotDrop(event, ${entity.id}, ${d}, ${p})"`;

              if (x) {
                const cat = x.subject_category || subjectCatMap.get(x.subject_id) || 'BNCC';
                const catCls = isTechCat(cat) ? 'lesson-tech' : isBnccCat(cat) ? 'lesson-bncc' : 'lesson-itin';
                const lockedCls = x.locked ? ' is-locked' : '';
                const selCls = isSelected ? ' is-selected' : '';
                const draggableAttr = x.locked ? '' : `draggable="true" ondragstart="HIE.onSlotDragStart(event, ${entity.id}, ${d}, ${p})" ondragend="HIE.onSlotDragEnd()"`;
                const sub = `${x.teacher_name || ''}${x.room_name ? ' · ' + x.room_name : ''}`;

                html += `<td class="${catCls}${lockedCls}${selCls}${targetCls} interactive-cell" title="${esc(targetTitle)}" ${dndAttrs} ${draggableAttr}>
                  <div class="lesson">
                    <div class="lesson-top">
                      <span>${esc(x.subject_name)}</span>
                      <button type="button" class="lock-btn ${x.locked ? 'locked' : ''}" title="${x.locked ? 'Aula travada (clique para destravar)' : 'Travar aula neste horário'}" onclick="event.stopPropagation(); HIE.toggleLock(${entity.id}, ${d}, ${p})">${x.locked ? '🔒' : '🔓'}</button>
                    </div>
                    <small>${esc(sub)}</small>
                    ${targetActionPill}
                  </div>
                </td>`;
              } else {
                html += `<td class="empty-slot${targetCls} interactive-cell" title="${esc(targetTitle)}" ${dndAttrs}>${targetActionPill}</td>`;
              }
            } else {
              // Teacher or Room view (can have multiple shifts at same period index, e.g., Manhã + Tarde)
              if (itemsInSlot.length) {
                const primaryCat = itemsInSlot[0].subject_category || subjectCatMap.get(itemsInSlot[0].subject_id) || 'BNCC';
                const catCls = isTechCat(primaryCat) ? 'lesson-tech' : isBnccCat(primaryCat) ? 'lesson-bncc' : 'lesson-itin';
                const cards = itemsInSlot
                  .map((x) => {
                    const cObj = classById.get(x.class_id);
                    const shiftTag = cObj ? `[${cObj.shift}] ` : '';
                    const sub =
                      scheduleView === 'teacher'
                        ? x.room_name || 'Sala regular'
                        : x.teacher_name || '';
                    return `<div class="lesson multi-lesson">${esc(shiftTag + x.class_name)} · ${esc(x.subject_name)}<small>${esc(sub)}</small></div>`;
                  })
                  .join('');
                html += `<td class="${catCls}">${cards}</td>`;
              } else {
                html += '<td class="empty-slot"></td>';
              }
            }
          }
          html += '</tr>';
        }

        html += '</tbody></table></div></div>';
        return html;
      })
      .join('');

    renderTeacherAnalytics(analytics);
  }

  function renderScenariosBar() {
    const el = document.getElementById('scenariosBar');
    if (!el || !DATA) return;
    const list = DATA.scenarios || [];
    if (!list.length || window.HIEStore.mode === 'server') {
      el.innerHTML = '';
      el.style.display = 'none';
      return;
    }
    el.style.display = 'flex';
    el.innerHTML = `
      <span class="scenarios-label">Versões salvas:</span>
      <div class="scenarios-list">
        ${list
          .map((sc) => {
            const m = sc.metrics || {};
            const info = `${m.gaps ?? '?'} jan. · ${m.bnccPct ?? '?'}% BNCC`;
            return `
              <div class="scenario-chip">
                <button type="button" class="scenario-restore" onclick="HIE.restoreScenario(${sc.id})" title="Restaurar este cenário (salvo em ${esc(sc.createdAt)})">
                  <b>${esc(sc.name)}</b> <small>${esc(info)}</small>
                </button>
                <button type="button" class="scenario-del" onclick="HIE.deleteScenario(${sc.id})" aria-label="Remover versão">✕</button>
              </div>`;
          })
          .join('')}
      </div>`;
  }

  function renderTeacherAnalytics(analytics) {
    const el = document.getElementById('teacherAnalytics');
    if (!el) return;
    if (!analytics || !analytics.teachers.length) {
      el.innerHTML = '';
      return;
    }

    const cards = analytics.teachers
      .map((t) => {
        const pct = Math.min(100, Math.round((t.allocated / Math.max(1, t.max_weekly)) * 100));
        const over = t.allocated > t.max_weekly;
        const gapCls = t.gaps === 0 ? 'badge ok' : t.gaps <= 2 ? 'badge' : 'badge danger';
        return `
          <div class="analytics-card">
            <div class="analytics-head">
              <b>${esc(t.teacher_name)}</b>
              <span class="${gapCls}">${t.gaps} janela${t.gaps === 1 ? '' : 's'}</span>
            </div>
            <div class="progress-bar"><div class="progress-fill ${over ? 'over' : ''}" style="width:${pct}%"></div></div>
            <small>${t.allocated}/${t.max_weekly} aulas (${pct}%) · ${t.daysWorked} dia${t.daysWorked === 1 ? '' : 's'}/sem</small>
          </div>`;
      })
      .join('');

    el.innerHTML = `
      <div class="analytics-section">
        <div class="subhead">
          <h3>Resumo da carga docente e janelas</h3>
          <p>Distribuição semanal por professor e quantidade de horários ociosos (janelas) entre aulas do mesmo turno.</p>
        </div>
        <div class="analytics-grid">${cards}</div>
      </div>`;
  }

  function renderToolsPanel() {
    if (!DATA || !window.HIETools) return;
    const subTeacherSel = document.getElementById('subTeacherSelect');
    if (subTeacherSel) {
      const prev = subTeacherSel.value;
      subTeacherSel.innerHTML =
        '<option value="">Selecione o professor ausente...</option>' +
        DATA.teachers.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
      if (prev && DATA.teachers.some((t) => String(t.id) === prev)) {
        subTeacherSel.value = prev;
      }
    }
    const pisoLesson = document.getElementById('pisoLessonMin');
    if (pisoLesson && !pisoLesson.dataset.userEdited) {
      pisoLesson.value = String(DATA.settings?.bell_schedule?.lesson_minutes || 50);
    }
    HIE.syncShareEntities();
    HIE.renderSubstitutes();
    HIE.renderPisoCalc();
    HIE.renderLdbAudit();
  }

  function renderShiftSummary() {
    const el = document.getElementById('shiftSummary');
    if (!el || !DATA) return;
    const rules = window.HIEStore.normalizeShiftRules(DATA.settings.shift_rules);
    const labels = window.HIEStore.SHIFT_RULE_LABELS;
    el.innerHTML = `
      <div class="shift-summary-head">
        <b>Oferta configurada por turno (Perfil Administrativo)</b>
        <button class="text-btn" type="button" onclick="HIE.tab('settings')">Editar regras →</button>
      </div>
      <div class="shift-chips">
        ${window.HIEStore.SHIFTS.map((shift) => {
          const code = rules[shift];
          const label = window.HIEStore.getShiftRuleLabel ? window.HIEStore.getShiftRuleLabel(shift, code) : labels[code];
          return `<span class="shift-chip ${code === 'none' ? 'inactive' : ''}"><b>${esc(shift)}:</b> ${esc(label)}</span>`;
        }).join('')}
      </div>`;
  }

  function syncClassLevelOptions() {
    if (!DATA) return;
    const shiftEl = document.getElementById('classShift');
    const levelEl = document.getElementById('classLevel');
    const hintEl = document.getElementById('shiftRuleHint');
    const btnEl = document.getElementById('addClassBtn');
    if (!shiftEl || !levelEl) return;

    const shift = shiftEl.value;
    const rules = window.HIEStore.normalizeShiftRules(DATA.settings.shift_rules);
    const rule = rules[shift] || 'both';
    const label = window.HIEStore.getShiftRuleLabel
      ? window.HIEStore.getShiftRuleLabel(shift, rule)
      : window.HIEStore.SHIFT_RULE_LABELS[rule];

    const allOptions = [
      { value: 'Educação Infantil', label: 'Educação Infantil', group: 'fundamental' },
      { value: 'Ensino Fundamental — Anos Iniciais', label: 'Ensino Fundamental — Anos Iniciais (1º ao 5º)', group: 'fundamental' },
      { value: 'Ensino Fundamental', label: 'Ensino Fundamental — Anos Finais (6º ao 9º)', group: 'fundamental' },
      { value: 'Ensino Médio', label: 'Ensino Médio (Lei 14.945/2024)', group: 'medio' },
      { value: 'EJA — Ensino Fundamental', label: 'EJA — Ensino Fundamental', group: 'fundamental' },
      { value: 'EJA — Ensino Médio', label: 'EJA — Ensino Médio', group: 'medio' },
      { value: 'Curso Técnico', label: 'Curso Técnico', group: 'medio' },
      { value: 'Educação Profissional', label: 'Educação Profissional', group: 'medio' }
    ];

    const allowed = allOptions.filter((opt) => {
      if (rule === 'none') return false;
      if (rule === 'fundamental') return opt.group === 'fundamental';
      if (rule === 'medio') return opt.group === 'medio';
      return true;
    });

    const prev = levelEl.value;
    if (!allowed.length) {
      levelEl.innerHTML = '<option value="">Turno inativo</option>';
      levelEl.disabled = true;
      if (btnEl) btnEl.disabled = true;
    } else {
      levelEl.disabled = false;
      if (btnEl) btnEl.disabled = false;
      levelEl.innerHTML = allowed
        .map((opt) => `<option value="${opt.value}">${opt.label}</option>`)
        .join('');
      if (allowed.some((opt) => opt.value === prev)) {
        levelEl.value = prev;
      }
    }

    if (hintEl) {
      hintEl.className = 'shift-hint' + (rule === 'none' ? ' warn' : '');
      hintEl.innerHTML =
        rule === 'none'
          ? `O turno <b>${esc(shift)}</b> está definido como <b>Turno inativo</b>. Altere em <button type="button" class="text-btn" onclick="HIE.tab('settings')">Configurações</button> para cadastrar turmas neste turno.`
          : `Regra do turno <b>${esc(shift)}</b>: <b>${esc(label)}</b>. <button type="button" class="text-btn" onclick="HIE.tab('settings')">Alterar regra</button>`;
    }
  }

  function togglePrintPageBreak() {
    const chk = document.getElementById('printOnePerPage');
    document.body.classList.toggle('print-page-breaks', chk ? chk.checked : true);
  }

  // ===== Executive Quality Gauge, Heatmap, Governance & Command Palette =====
  function renderQualityDashboard() {
    const el = document.getElementById('qualityDashboard');
    if (!el || !DATA || !window.HIEEngine?.computeQualityScore) return;
    const q = window.HIEEngine.computeQualityScore(DATA);
    if (!q.hasSchedule) {
      el.innerHTML = '';
      el.style.display = 'none';
      return;
    }
    el.style.display = 'block';
    const radius = 42;
    const circ = 2 * Math.PI * radius;
    const offset = circ - (q.score / 100) * circ;
    const tone = q.score >= 88 ? 'tone-ok' : q.score >= 70 ? 'tone-warn' : 'tone-bad';

    el.innerHTML = `
      <div class="quality-card ${tone}">
        <div class="quality-gauge">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle class="q-track" cx="50" cy="50" r="${radius}"></circle>
            <circle class="q-fill" cx="50" cy="50" r="${radius}" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"></circle>
          </svg>
          <div class="quality-gauge-center">
            <strong>${q.score}</strong>
            <span>Nota ${esc(q.grade)}</span>
          </div>
        </div>
        <div class="quality-body">
          <div class="quality-head">
            <div>
              <div class="eyebrow">ÍNDICE EXECUTIVO DE QUALIDADE PEDAGÓGICA</div>
              <h3>${esc(q.label)}</h3>
            </div>
            <div class="actions">
              <button type="button" class="btn light small-btn" onclick="HIE.tab('schedule')">Ver grade</button>
              <button type="button" class="btn primary small-btn" onclick="HIE.openExecutiveReport()">📄 Relatório Executivo (PDF)</button>
            </div>
          </div>
          <div class="quality-bars">
            ${q.breakdown
              .map(
                (b) => `
              <div class="q-bar-item">
                <div class="q-bar-top">
                  <span>${esc(b.label)}</span>
                  <b>${b.value}% <small>(${esc(b.detail)})</small></b>
                </div>
                <div class="q-bar-track"><div class="q-bar-fill" style="width:${b.value}%"></div></div>
              </div>`
              )
              .join('')}
          </div>
        </div>
      </div>`;
  }

  function renderHeatmap() {
    const gridEl = document.getElementById('heatmapGrid');
    const inspEl = document.getElementById('heatmapInspector');
    const bandEl = document.getElementById('heatmapBandSelect');
    if (!gridEl || !DATA || !window.HIETools?.computeOccupancyHeatmap) return;

    if (!DATA.timetable.length) {
      gridEl.innerHTML = '<div class="empty">Gere a grade de horários para visualizar o mapa de calor operacional da escola.</div>';
      if (inspEl) inspEl.innerHTML = '';
      lastHeatmapData = null;
      return;
    }

    const band = bandEl ? bandEl.value : 'all';
    const hm = window.HIETools.computeOccupancyHeatmap(DATA, band);
    lastHeatmapData = hm;

    const heatLevel = (pct) => {
      if (pct >= 85) return 'heat-4';
      if (pct >= 60) return 'heat-3';
      if (pct >= 30) return 'heat-2';
      if (pct > 0) return 'heat-1';
      return 'heat-0';
    };

    let html = `<div class="heatmap-wrap"><table class="heatmap-table"><thead><tr><th>Aula</th>${hm.days
      .map((d) => `<th>${esc(d)}</th>`)
      .join('')}</tr></thead><tbody>`;

    for (let p = 0; p < hm.periodCount; p++) {
      html += `<tr><td class="hm-period">${p + 1}ª aula</td>`;
      for (let d = 0; d < hm.nd; d++) {
        const cell = hm.cells[p][d];
        const isSel = selectedHeatmapSlot && selectedHeatmapSlot.day === d && selectedHeatmapSlot.period === p;
        html += `<td>
          <button type="button" class="hm-cell ${heatLevel(cell.occupancyPct)}${isSel ? ' is-selected' : ''}"
            onclick="HIE.inspectHeatmapCell(${d}, ${p})"
            title="${cell.lessonCount} aula(s) ativa(s) · ${cell.freeTeachers.length} docente(s) livre(s)">
            <b>${cell.occupancyPct}%</b>
            <small>${cell.lessonCount} aula${cell.lessonCount === 1 ? '' : 's'} · ${cell.freeTeachers.length} livre${cell.freeTeachers.length === 1 ? '' : 's'}</small>
          </button>
        </td>`;
      }
      html += '</tr>';
    }
    html += '</tbody></table></div>';
    gridEl.innerHTML = html;

    if (selectedHeatmapSlot) {
      const { day, period } = selectedHeatmapSlot;
      if (hm.cells[period] && hm.cells[period][day]) {
        renderHeatmapInspector(hm.cells[period][day]);
        return;
      }
    }
    if (inspEl) {
      inspEl.innerHTML = '<div class="hm-hint">Clique em qualquer célula do mapa acima para inspecionar aulas ativas, professores disponíveis (livres) e salas vagas naquele horário.</div>';
    }
  }

  function renderHeatmapInspector(cell) {
    const inspEl = document.getElementById('heatmapInspector');
    if (!inspEl || !cell) return;
    const dayName = window.HIETools.DAYNAMES[cell.day] || DAYNAMES[cell.day] || `Dia ${cell.day + 1}`;
    inspEl.innerHTML = `
      <div class="hm-detail-card">
        <div class="hm-detail-head">
          <b>${esc(dayName)} · ${cell.period + 1}ª aula</b>
          <span>${cell.lessonCount} turma(s) em aula · ${cell.freeTeachers.length} docente(s) livre(s) · ${cell.freeRooms.length} sala(s) livre(s)</span>
        </div>
        <div class="hm-detail-cols">
          <div>
            <h4>Docentes livres (disponíveis p/ cobertura ou reunião)</h4>
            <div class="hm-chips">
              ${cell.freeTeachers.length
                ? cell.freeTeachers.map((t) => `<span class="hm-chip chip-green">${esc(t.name)}</span>`).join('')
                : '<span class="muted">Nenhum docente livre neste horário.</span>'}
            </div>
          </div>
          <div>
            <h4>Salas e laboratórios livres</h4>
            <div class="hm-chips">
              ${cell.freeRooms.length
                ? cell.freeRooms.map((r) => `<span class="hm-chip chip-blue">${esc(r.name)}</span>`).join('')
                : '<span class="muted">Todas as salas cadastradas estão ocupadas.</span>'}
            </div>
          </div>
          <div>
            <h4>Aulas em andamento (${cell.activeLessons.length})</h4>
            <div class="hm-chips">
              ${cell.activeLessons.length
                ? cell.activeLessons.map((a) => `<span class="hm-chip">${esc(a.class_name)}: ${esc(a.subject_name)} (${esc(a.teacher_name || '-')})</span>`).join('')
                : '<span class="muted">Nenhuma aula alocada neste slot.</span>'}
            </div>
          </div>
        </div>
      </div>`;
  }

  async function refreshGovernance() {
    const section = document.getElementById('governanceSection');
    const usersCard = document.getElementById('adminUsersCard');
    const auditCard = document.getElementById('auditLogCard');
    if (!section || !window.HIEAuth || !window.HIEAuth.isAuthenticated()) return;

    const canManageUsers = window.HIEAuth.can('manage_users');
    const canViewAudit = window.HIEAuth.can('view_audit');
    section.hidden = !canManageUsers && !canViewAudit;
    if (usersCard) usersCard.hidden = !canManageUsers;
    if (auditCard) auditCard.hidden = !canViewAudit;

    if (canManageUsers) {
      const listEl = document.getElementById('adminUsersList');
      try {
        const users = await window.HIEAuth.listUsers();
        const me = window.HIEAuth.getUser();
        if (listEl) {
          listEl.innerHTML = users
            .map((u) => {
              const isMe = me && me.username.toLowerCase() === u.username.toLowerCase();
              return `
                <div class="data-row">
                  <div>
                    <b>${esc(u.name)}</b>
                    <small>@${esc(u.username)}${u.email ? ` · ${esc(u.email)}` : ''} · <span class="badge">${esc(u.role)}</span>${isMe ? ' · <em>Você</em>' : ''}</small>
                  </div>
                  <div class="row-actions">
                    <button type="button" class="btn light small-btn" onclick="HIE.openResetUserPassModal('${esc(u.username)}')">Redefinir senha</button>
                    ${isMe ? '' : `<button type="button" class="btn danger-btn small-btn" onclick="HIE.deleteAuthUser('${esc(u.username)}')">Remover</button>`}
                  </div>
                </div>`;
            })
            .join('');
        }
      } catch (err) {
        if (listEl) listEl.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
      }
    }

    if (canViewAudit) {
      const auditEl = document.getElementById('auditLogsList');
      try {
        const logs = await window.HIEAuth.getAuditLogs(100);
        cachedAuditLogs = logs;
        if (auditEl) {
          if (!logs.length) {
            auditEl.innerHTML = '<div class="empty">Nenhum evento registrado na auditoria ainda.</div>';
          } else {
            auditEl.innerHTML = `
              <table class="audit-table">
                <thead>
                  <tr><th>Data/Hora</th><th>Usuário</th><th>Perfil</th><th>Ação</th><th>Detalhes</th></tr>
                </thead>
                <tbody>
                  ${logs
                    .map((l) => {
                      const dt = l.timestamp ? new Date(l.timestamp).toLocaleString('pt-BR') : '—';
                      return `<tr>
                        <td><small>${esc(dt)}</small></td>
                        <td><b>${esc(l.username)}</b></td>
                        <td><span class="badge">${esc(l.role)}</span></td>
                        <td><code>${esc(l.action)}</code></td>
                        <td>${esc(l.detail)}</td>
                      </tr>`;
                    })
                    .join('')}
                </tbody>
              </table>`;
          }
        }
      } catch (err) {
        if (auditEl) auditEl.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
      }
    }
  }

  function buildCommandItems(query = '') {
    const q = norm(query);
    const items = [
      { group: 'Ações Rápidas', icon: '✦', title: 'Gerar horários otimizados', sub: 'Executa motor CSP + Simulated Annealing', run: () => HIE.generate() },
      { group: 'Ações Rápidas', icon: '📄', title: 'Emitir Relatório Executivo (PDF)', sub: 'Resumo institucional, índice de qualidade e LDB', run: () => HIE.openExecutiveReport() },
      { group: 'Ações Rápidas', icon: '🔄', title: 'Abrir Substituto Rápido', sub: 'Encontrar docentes livres por falta', run: () => { tab('tools'); } },
      { group: 'Ações Rápidas', icon: '🔥', title: 'Ver Mapa de Calor da Escola', sub: 'Ocupação por dia/horário e professores livres', run: () => { tab('tools'); document.getElementById('heatmapGrid')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); } },
      { group: 'Ações Rápidas', icon: '☾', title: 'Alternar Modo Claro / Escuro', sub: 'Alterar tema visual', run: () => HIE.toggleTheme() },
      { group: 'Ações Rápidas', icon: '?', title: 'Abrir Assistente IA (F1)', sub: 'Diagnóstico inteligente e guia SEE-MG', run: () => window.HIEHelp?.open() },
      { group: 'Ações Rápidas', icon: '🔑', title: 'Alterar minha senha', sub: 'Trocar senha do usuário conectado', run: () => HIE.openChangePasswordModal() },
      { group: 'Ações Rápidas', icon: '⎋', title: 'Sair (Encerrar sessão)', sub: 'Voltar imediatamente para a tela de login', run: () => HIE.logout() },
      { group: 'Navegação', icon: '◈', title: 'Visão geral', sub: 'Painel executivo e índice de qualidade', run: () => tab('overview') },
      { group: 'Navegação', icon: '☰', title: 'Ementas dos cursos', sub: 'BNCC, Técnico SEE-MG, EMTI e EFTI', run: () => tab('syllabi') },
      { group: 'Navegação', icon: '▣', title: 'Turmas', sub: 'Cadastro e regras por turno', run: () => tab('classes') },
      { group: 'Navegação', icon: '◎', title: 'Disciplinas', sub: 'Componentes curriculares e áreas', run: () => tab('subjects') },
      { group: 'Navegação', icon: '◉', title: 'Professores', sub: 'Carga PEB e disponibilidade granular', run: () => tab('teachers') },
      { group: 'Navegação', icon: '◫', title: 'Salas e ambientes', sub: 'Salas comuns, laboratórios e quadras', run: () => tab('rooms') },
      { group: 'Navegação', icon: '⊞', title: 'Cargas horárias', sub: 'Vínculo turma × disciplina × professor', run: () => tab('loads') },
      { group: 'Navegação', icon: '▦', title: 'Grade de horários', sub: 'Por Turma, Professor, Sala e Mural', run: () => tab('schedule') },
      { group: 'Navegação', icon: '⚙', title: 'Configurações & Governança', sub: 'Perfis SEE-MG, RBAC e Trilha de Auditoria', run: () => tab('settings') }
    ];

    if (DATA) {
      for (const c of DATA.classes || []) {
        items.push({
          group: 'Turmas',
          icon: '▣',
          title: c.name,
          sub: `${c.level} · ${c.shift}`,
          run: () => {
            tab('schedule');
            HIE.setScheduleView('class');
            const f = document.getElementById('scheduleFilter');
            if (f) f.value = String(c.id);
            renderSchedule();
          }
        });
      }
      for (const t of DATA.teachers || []) {
        items.push({
          group: 'Professores',
          icon: '◉',
          title: t.name,
          sub: `Limite: ${t.max_weekly || 16} aulas/sem`,
          run: () => {
            tab('schedule');
            HIE.setScheduleView('teacher');
            const f = document.getElementById('scheduleFilter');
            if (f) f.value = String(t.id);
            renderSchedule();
          }
        });
      }
      for (const r of DATA.rooms || []) {
        items.push({
          group: 'Salas',
          icon: '◫',
          title: r.name,
          sub: `${r.room_type} · cap. ${r.capacity || 40}`,
          run: () => {
            tab('schedule');
            HIE.setScheduleView('room');
            const f = document.getElementById('scheduleFilter');
            if (f) f.value = String(r.id);
            renderSchedule();
          }
        });
      }
    }

    if (!q) return items.slice(0, 14);
    return items
      .filter((it) => norm(`${it.group} ${it.title} ${it.sub}`).includes(q))
      .slice(0, 16);
  }

  function renderCommandResults() {
    const resEl = document.getElementById('cmdResults');
    if (!resEl) return;
    if (!cmdList.length) {
      resEl.innerHTML = '<div class="cmd-empty">Nenhum comando ou registro encontrado.</div>';
      return;
    }
    if (cmdActiveIdx >= cmdList.length) cmdActiveIdx = 0;
    if (cmdActiveIdx < 0) cmdActiveIdx = cmdList.length - 1;

    resEl.innerHTML = cmdList
      .map(
        (it, idx) => `
        <button type="button" class="cmd-item ${idx === cmdActiveIdx ? 'active' : ''}" role="option" aria-selected="${idx === cmdActiveIdx}" onclick="HIE.runCommand(${idx})">
          <span class="cmd-item-ico">${it.icon}</span>
          <span class="cmd-item-main">
            <b>${esc(it.title)}</b>
            <small>${esc(it.sub)}</small>
          </span>
          <span class="cmd-item-group">${esc(it.group)}</span>
        </button>`
      )
      .join('');
  }

  function openCommandPalette() {
    if (window.HIEAuth && !window.HIEAuth.isAuthenticated()) return;
    const modal = document.getElementById('hieCmdPalette');
    const input = document.getElementById('cmdSearchInput');
    if (!modal) return;
    modal.hidden = false;
    if (input) {
      input.value = '';
      setTimeout(() => input.focus(), 30);
    }
    cmdActiveIdx = 0;
    cmdList = buildCommandItems('');
    renderCommandResults();
  }

  function closeCommandPalette() {
    const modal = document.getElementById('hieCmdPalette');
    if (modal) modal.hidden = true;
  }

  // ===== Edit Record Modal =====
  function openEditModal(kind, id) {
    const item = (DATA[kind] || []).find((x) => x.id === id);
    if (!item) return;

    let title = 'Editar registro';
    let fieldsHtml = '';

    if (kind === 'classes') {
      title = `Editar turma: ${item.name}`;
      fieldsHtml = `
        <label>Nome da turma<input name="name" value="${esc(item.name)}" required></label>
        <label>Turno
          <select name="shift">
            ${window.HIEStore.SHIFTS.map((s) => `<option value="${s}" ${item.shift === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </label>
        <label>Etapa
          <select name="level">
            ${[
              'Educação Infantil',
              'Ensino Fundamental — Anos Iniciais',
              'Ensino Fundamental',
              'Ensino Médio',
              'EJA — Ensino Fundamental',
              'EJA — Ensino Médio',
              'Curso Técnico',
              'Educação Profissional'
            ]
              .map((lv) => `<option value="${lv}" ${item.level === lv ? 'selected' : ''}>${lv}</option>`)
              .join('')}
          </select>
        </label>
        <label>Ano letivo<input name="year" value="${esc(item.year || '')}"></label>`;
    } else if (kind === 'subjects') {
      title = `Editar disciplina: ${item.name}`;
      fieldsHtml = `
        <label>Nome<input name="name" value="${esc(item.name)}" required></label>
        <label>Área do conhecimento<input name="area" value="${esc(item.area || '')}"></label>
        <label>Categoria curricular
          <select name="category">
            ${['BNCC', 'Formação Geral Básica', 'Técnico SEE-MG', 'Atividades Integradoras', 'Itinerário Formativo', 'Curso Técnico', 'Eletiva']
              .map((c) => `<option value="${c}" ${item.category === c ? 'selected' : ''}>${c}</option>`)
              .join('')}
          </select>
        </label>
        <label>Sala especial
          <select name="room_type">
            ${[...new Set(['', 'Laboratório de Informática', 'Laboratório de Ciências', 'Quadra', 'Oficina Técnica', item.room_type || ''])]
              .map((rt) => `<option value="${esc(rt)}" ${(item.room_type || '') === rt ? 'selected' : ''}>${esc(rt) || 'Sem sala especial'}</option>`)
              .join('')}
          </select>
        </label>`;
    } else if (kind === 'teachers') {
      title = `Editar professor: ${item.name}`;
      fieldsHtml = `
        <label>Nome<input name="name" value="${esc(item.name)}" required></label>
        <label>E-mail<input name="email" type="email" value="${esc(item.email || '')}"></label>
        <label>Limite semanal de aulas<input name="max_weekly" type="number" min="1" max="60" value="${item.max_weekly || 30}" required></label>`;
    } else if (kind === 'rooms') {
      title = `Editar sala: ${item.name}`;
      fieldsHtml = `
        <label>Nome<input name="name" value="${esc(item.name)}" required></label>
        <label>Tipo de ambiente
          <select name="room_type">
            ${[...new Set(['Sala comum', 'Laboratório de Informática', 'Laboratório de Ciências', 'Quadra', 'Oficina Técnica', item.room_type || 'Sala comum'])]
              .map((rt) => `<option value="${esc(rt)}" ${item.room_type === rt ? 'selected' : ''}>${esc(rt)}</option>`)
              .join('')}
          </select>
        </label>
        <label>Capacidade<input name="capacity" type="number" min="1" value="${item.capacity || 40}" required></label>`;
    } else if (kind === 'requirements') {
      title = `Editar carga: ${item.class_name} · ${item.subject_name}`;
      fieldsHtml = `
        <label>Professor
          <select name="teacher_id">
            <option value="">Sem professor</option>
            ${DATA.teachers.map((t) => `<option value="${t.id}" ${t.id === item.teacher_id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
          </select>
        </label>
        <label>Aulas por semana<input name="lessons_per_week" type="number" min="1" max="45" value="${item.lessons_per_week}" required></label>
        <label>Sala vinculada
          <select name="room_id">
            <option value="">Sala não definida</option>
            ${DATA.rooms.map((r) => `<option value="${r.id}" ${r.id === item.room_id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}
          </select>
        </label>`;
    } else if (kind === 'syllabi') {
      title = `Editar ementa: ${item.name}`;
      const rawLines = (item.items || [])
        .map((it) => [it.subject_name, it.weekly_lessons, it.category, it.room_type].filter(Boolean).join('; '))
        .join('\n');
      fieldsHtml = `
        <label>Nome do curso<input name="name" value="${esc(item.name)}" required></label>
        <label>Modalidade
          <select name="modality">
            ${['EMTI Profissional SEE-MG (Integral 45h)', 'EMTI Propedêutico SEE-MG (Integral 45h)', 'EFTI Anos Finais SEE-MG (Integral 45h)', 'Técnico Integrado SEE-MG', 'Técnico Concomitante SEE-MG', 'Ensino Médio BNCC', 'Ensino Fundamental BNCC']
              .map((m) => `<option value="${m}" ${item.modality === m ? 'selected' : ''}>${m}</option>`)
              .join('')}
          </select>
        </label>
        <label>Observação / Resolução<input name="description" value="${esc(item.description || '')}"></label>
        <label>Componentes (1 por linha)<textarea name="raw_text" rows="6" required>${esc(rawLines)}</textarea></label>`;
    }

    openModal({
      title,
      bodyHtml: `<form id="editRecordForm" class="modal-form" onsubmit="HIE.submitEditModal(event, '${kind}', ${id})">${fieldsHtml}</form>`,
      footHtml: `
        <button type="button" class="btn light" onclick="HIE.closeModal(false)">Cancelar</button>
        <button type="submit" form="editRecordForm" class="btn primary">Salvar alterações</button>
      `
    });
  }

  // ===== Public actions exposed on window.HIE =====
  const HIE = {
    tab,
    goHome() {
      selectedSlot = null;
      tab('overview');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    syncClassLevelOptions,
    closeModal,
    openEditModal,
    togglePrintPageBreak,

    toggleTheme() {
      const next = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
      localStorage.setItem(THEME_KEY, next);
      applyTheme(next);
    },

    goFix(targetTab, filterMissingTeacher) {
      tab(targetTab);
      if (targetTab === 'loads') {
        const chk = document.getElementById('filterLoadMissing');
        if (chk) chk.checked = Boolean(filterMissingTeacher);
        renderRequirements();
      }
    },

    onFilterChange() {
      if (!DATA) return;
      const totalSlots = (Number(DATA.settings.days_per_week) || 5) * (Number(DATA.settings.periods_per_day) || 6);
      renderList('classes', totalSlots);
      renderList('subjects', totalSlots);
      renderList('teachers', totalSlots);
      renderList('rooms', totalSlots);
      renderRequirements();
    },

    async submitEditModal(e, kind, id) {
      e.preventDefault();
      const payload = Object.fromEntries(new FormData(e.target).entries());
      try {
        await window.HIEStore.updateItem(kind, id, payload);
        closeModal(true);
        await refresh();
        toast('Registro atualizado com sucesso.');
      } catch (err) {
        toast(err.message, true);
      }
    },

    setScheduleView(view) {
      scheduleView = view;
      selectedSlot = null;
      document.querySelectorAll('.view-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.view === view);
      });
      updateScheduleFilterOptions();
      renderSchedule();
    },

    renderSchedule,

    cancelSelection() {
      selectedSlot = null;
      renderSchedule();
    },

    async onSlotClick(classId, day, period) {
      if (scheduleView !== 'class') return;
      const lesson = DATA.timetable.find((a) => a.class_id === classId && a.day === day && a.period === period);

      if (!selectedSlot) {
        if (!lesson) return;
        if (lesson.locked) {
          toast('Esta aula está travada. Clique no cadeado para destravá-la.', true);
          return;
        }
        selectedSlot = { classId, day, period };
        renderSchedule();
        return;
      }

      if (selectedSlot.classId === classId && selectedSlot.day === day && selectedSlot.period === period) {
        selectedSlot = null;
        renderSchedule();
        return;
      }

      if (selectedSlot.classId !== classId) {
        // Switch selection to the newly clicked class's lesson
        if (lesson && !lesson.locked) {
          selectedSlot = { classId, day, period };
        } else {
          selectedSlot = null;
        }
        renderSchedule();
        return;
      }

      try {
        pushUndoSnapshot();
        const res = await window.HIEStore.moveOrSwapLesson(
          classId,
          selectedSlot.day,
          selectedSlot.period,
          day,
          period
        );
        selectedSlot = null;
        await refresh();
        if (!res.noop) {
          toast(res.isSwap ? 'Aulas trocadas com sucesso.' : 'Aula movida com sucesso.');
        } else {
          undoStack.pop();
          updateUndoRedoButtons();
        }
      } catch (err) {
        undoStack.pop();
        updateUndoRedoButtons();
        toast(err.message, true);
      }
    },

    onSlotDragStart(e, classId, day, period) {
      dragSource = { classId, day, period };
      selectedSlot = { classId, day, period };
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', `${classId}_${day}_${period}`);
    },

    onSlotDragOver(e) {
      if (dragSource) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      }
    },

    onSlotDragEnd() {
      dragSource = null;
      selectedSlot = null;
      renderSchedule();
    },

    async onSlotDrop(e, classId, day, period) {
      e.preventDefault();
      const src = dragSource;
      dragSource = null;
      selectedSlot = null;
      if (!src || src.classId !== classId) {
        renderSchedule();
        return;
      }
      try {
        pushUndoSnapshot();
        const res = await window.HIEStore.moveOrSwapLesson(classId, src.day, src.period, day, period);
        await refresh();
        if (!res.noop) {
          toast(res.isSwap ? 'Aulas trocadas com sucesso.' : 'Aula movida com sucesso.');
        } else {
          undoStack.pop();
          updateUndoRedoButtons();
        }
      } catch (err) {
        undoStack.pop();
        updateUndoRedoButtons();
        renderSchedule();
        toast(err.message, true);
      }
    },

    async toggleLock(classId, day, period) {
      try {
        pushUndoSnapshot();
        const res = await window.HIEStore.toggleLockLesson(classId, day, period);
        if (selectedSlot && selectedSlot.classId === classId && selectedSlot.day === day && selectedSlot.period === period) {
          selectedSlot = null;
        }
        await refresh();
        toast(res.locked ? 'Aula travada — será preservada ao gerar novamente.' : 'Aula destravada.');
      } catch (err) {
        undoStack.pop();
        updateUndoRedoButtons();
        toast(err.message, true);
      }
    },

    async undoTimetable() {
      if (!undoStack.length) return;
      try {
        const prev = undoStack.pop();
        redoStack.push(DATA.timetable.map((x) => ({ ...x })));
        selectedSlot = null;
        await window.HIEStore.replaceTimetableSnapshot(prev);
        await refresh();
        toast('Alteração desfeita (Ctrl+Z).');
      } catch (err) {
        toast(err.message, true);
      }
    },

    async redoTimetable() {
      if (!redoStack.length) return;
      try {
        const next = redoStack.pop();
        undoStack.push(DATA.timetable.map((x) => ({ ...x })));
        selectedSlot = null;
        await window.HIEStore.replaceTimetableSnapshot(next);
        await refresh();
        toast('Alteração refeita (Ctrl+Y).');
      } catch (err) {
        toast(err.message, true);
      }
    },

    async saveCurrentScenario() {
      if (!DATA || !DATA.timetable.length) {
        toast('Gere a grade antes de salvar uma versão.', true);
        return;
      }
      const analytics = window.HIEEngine.computeTeacherAnalytics(DATA);
      const classById = new Map(DATA.classes.map((c) => [c.id, c]));
      const subjectCatMap = new Map(DATA.subjects.map((s) => [s.id, s.category || 'BNCC']));
      let bnccTotal = 0;
      let bnccPrime = 0;
      for (const a of DATA.timetable) {
        const cat = a.subject_category || subjectCatMap.get(a.subject_id) || 'BNCC';
        if (cat === 'BNCC' || cat === 'Formação Geral Básica') {
          const cls = classById.get(a.class_id);
          const shift = cls ? cls.shift || 'Manhã' : 'Manhã';
          const cNp = window.HIEEngine.getShiftPeriods(DATA.settings, shift, cls?.level);
          const cutoff = shift === 'Integral' ? window.HIEEngine.getIntegralLunchAfter(DATA.settings, cNp) : Math.ceil(cNp / 2);
          bnccTotal++;
          if (a.period < cutoff) bnccPrime++;
        }
      }
      const bnccPct = bnccTotal ? Math.round((bnccPrime / bnccTotal) * 100) : 100;
      const defaultName = `Versão ${(DATA.scenarios || []).length + 1}`;
      try {
        const res = await window.HIEStore.saveScenario(defaultName, {
          gaps: analytics.totalGaps,
          bnccPct,
          lessons: DATA.timetable.length
        });
        await refresh();
        toast(res.message);
      } catch (err) {
        toast(err.message, true);
      }
    },

    async restoreScenario(id) {
      try {
        pushUndoSnapshot();
        selectedSlot = null;
        const res = await window.HIEStore.restoreScenario(id);
        await refresh();
        toast(res.message);
      } catch (err) {
        undoStack.pop();
        toast(err.message, true);
      }
    },

    async deleteScenario(id) {
      try {
        await window.HIEStore.deleteScenario(id);
        await refresh();
        toast('Versão removida.');
      } catch (err) {
        toast(err.message, true);
      }
    },

    openCloneModal() {
      if (!DATA || DATA.classes.length < 2) {
        toast('Cadastre ao menos 2 turmas para clonar cargas horárias.', true);
        return;
      }
      const classOpts = DATA.classes
        .map((c) => `<option value="${c.id}">${esc(c.name)} (${esc(c.shift)})</option>`)
        .join('');
      const targetChecks = DATA.classes
        .map(
          (c) => `<label class="clone-check"><input type="checkbox" name="target_ids" value="${c.id}"> <span>${esc(c.name)} (${esc(c.shift)})</span></label>`
        )
        .join('');

      openModal({
        title: 'Clonar cargas horárias entre turmas',
        bodyHtml: `
          <form id="cloneLoadsForm" class="modal-form" onsubmit="HIE.submitCloneModal(event)">
            <label>Turma de origem (copiar matriz desta turma)
              <select name="source_id" required>${classOpts}</select>
            </label>
            <div>
              <span class="clone-label">Turmas de destino (selecione uma ou mais):</span>
              <div class="clone-grid">${targetChecks}</div>
            </div>
            <label class="clone-check">
              <input type="checkbox" name="keep_teachers" checked>
              <span>Manter os mesmos professores atribuídos (desmarque para definir depois)</span>
            </label>
          </form>`,
        footHtml: `
          <button type="button" class="btn light" onclick="HIE.closeModal(false)">Cancelar</button>
          <button type="submit" form="cloneLoadsForm" class="btn primary">Clonar cargas</button>
        `
      });
    },

    async submitCloneModal(e) {
      e.preventDefault();
      const form = e.target;
      const sourceId = form.querySelector('[name="source_id"]')?.value;
      const targetIds = Array.from(form.querySelectorAll('input[name="target_ids"]:checked')).map((el) => el.value);
      const keepTeachers = Boolean(form.querySelector('input[name="keep_teachers"]')?.checked);
      try {
        const res = await window.HIEStore.cloneClassRequirements(sourceId, targetIds, keepTeachers);
        closeModal(true);
        await refresh();
        toast(res.message);
      } catch (err) {
        toast(err.message, true);
      }
    },

    async unlockAllLessons() {
      const ok = await confirmModal('Destravar todas as aulas', 'Deseja destravar todas as aulas fixas da grade?', 'Destravar todas');
      if (!ok) return;
      try {
        await window.HIEStore.unlockAllLessons();
        await refresh();
        toast('Todas as aulas foram destravadas.');
      } catch (err) {
        toast(err.message, true);
      }
    },

    async add(e, kind) {
      e.preventDefault();
      const payload = Object.fromEntries(new FormData(e.target).entries());
      try {
        await window.HIEStore.createItem(kind, payload);
        e.target.reset();
        await refresh();
        toast('Cadastro realizado.');
      } catch (err) {
        toast(err.message, true);
      }
    },

    async removeItem(kind, id) {
      const ok = await confirmModal('Excluir registro', 'Confirma a exclusão deste registro? Esta ação não pode ser desfeita.', 'Excluir', true);
      if (!ok) return;
      try {
        selectedSlot = null;
        await window.HIEStore.deleteItem(kind, id);
        await refresh();
        toast('Registro excluído.');
      } catch (err) {
        toast(err.message, true);
      }
    },

    toggleTeacherPeriods(teacherId) {
      if (expandedTeachers.has(teacherId)) expandedTeachers.delete(teacherId);
      else expandedTeachers.add(teacherId);
      renderAvailability();
    },

    async toggleDayAvailability(teacherId, day, blocked) {
      try {
        const periods = window.HIEEngine.getMaxPeriods(DATA.settings, DATA.classes);
        await window.HIEStore.setDayAvailability(teacherId, day, periods, blocked);
        await refresh();
        toast('Disponibilidade atualizada.');
      } catch (err) {
        toast(err.message, true);
      }
    },

    async togglePeriodAvailability(teacherId, day, period, currentlyBlocked) {
      try {
        await window.HIEStore.setAvailability(teacherId, day, period, currentlyBlocked);
        await refresh();
      } catch (err) {
        toast(err.message, true);
      }
    },

    async generate() {
      try {
        selectedSlot = null;
        const res = await window.HIEStore.generateSchedule();
        await refresh();
        tab('schedule');
        window.HIEAuth?.logAction('SCHEDULE_GENERATED', res.message || `${DATA?.timetable?.length || 0} aulas geradas.`);
        toast(res.message);
      } catch (err) {
        toast(err.message, true);
      }
    },

    async assignRequirementTeacher(reqId, teacherId) {
      try {
        await window.HIEStore.updateRequirement(reqId, { teacher_id: teacherId || null });
        await refresh();
        toast('Professor atualizado na carga horária.');
      } catch (err) {
        toast(err.message, true);
      }
    },

    applyNationalPreset(preset = 'ldb_flex') {
      const setV = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.value = String(v);
      };
      const chk = document.getElementById('seeMgStrict');
      if (chk) chk.checked = false;

      setV('days', 5);
      setV('schoolWeeks', 40);
      setV('bellStartManha', '07:00');
      setV('bellStartTarde', '13:00');
      setV('bellStartNoite', '19:00');
      setV('bellStartIntegral', '07:00');

      let desc = 'Padrão Nacional LDB (Flexível)';
      if (preset === 'nem_2024') {
        setV('networkType', 'Rede Pública / LDB Nacional');
        setV('periods', 6);
        setV('shiftRule_Manhã', 'medio');
        setV('shiftRule_Tarde', 'medio');
        setV('shiftRule_Noite', 'medio');
        setV('shiftRule_Integral', 'both');
        setV('shiftPeriods_Manhã', 6);
        setV('shiftPeriods_Tarde', 6);
        setV('shiftPeriods_Noite', 5);
        setV('shiftPeriods_Integral', 9);
        setV('bellLessonMin', 50);
        setV('bellLessonMinNoite', 45);
        setV('bellBreakAfter', 3);
        setV('bellBreakMin', 20);
        desc = 'Novo Ensino Médio (Lei 14.945/2024 · 6 aulas · 50 min)';
      } else if (preset === 'infantil_ef1') {
        setV('networkType', 'Rede Municipal (LDB / BNCC)');
        setV('periods', 5);
        setV('shiftRule_Manhã', 'fundamental');
        setV('shiftRule_Tarde', 'fundamental');
        setV('shiftRule_Noite', 'none');
        setV('shiftRule_Integral', 'fundamental');
        setV('shiftPeriods_Manhã', 5);
        setV('shiftPeriods_Tarde', 5);
        setV('shiftPeriods_Integral', 7);
        setV('bellLessonMin', 50);
        setV('bellBreakAfter', 3);
        setV('bellBreakMin', 20);
        desc = 'Educação Infantil & Fundamental I (5 aulas · 50 min)';
      } else if (preset === 'eja_noturno') {
        setV('networkType', 'Rede Pública / LDB Nacional');
        setV('periods', 4);
        setV('shiftRule_Noite', 'both');
        setV('shiftPeriods_Noite', 4);
        setV('bellLessonMinNoite', 45);
        setV('bellNightBreakAfter', 2);
        setV('bellNightBreakMin', 15);
        desc = 'EJA Noturno Nacional (4 aulas · 45 min)';
      } else if (preset === 'integral_mec') {
        setV('networkType', 'Rede Pública / LDB Nacional');
        setV('periods', 7);
        setV('shiftRule_Integral', 'both');
        setV('shiftPeriods_Integral', 7);
        setV('bellLessonMin', 50);
        setV('bellIntB1After', 2);
        setV('bellIntB1Min', 15);
        setV('bellIntLunchAfter', 4);
        setV('bellIntLunchMin', 70);
        setV('bellIntB2After', 0);
        setV('bellIntB2Min', 0);
        desc = 'Tempo Integral MEC (7h/dia · 7 aulas + Almoço)';
      } else {
        setV('networkType', 'Rede Pública / LDB Nacional');
        setV('periods', 6);
        setV('shiftRule_Manhã', 'both');
        setV('shiftRule_Tarde', 'both');
        setV('shiftRule_Noite', 'both');
        setV('shiftRule_Integral', 'both');
        setV('shiftPeriods_Manhã', 6);
        setV('shiftPeriods_Tarde', 6);
        setV('shiftPeriods_Noite', 4);
        setV('shiftPeriods_Integral', 9);
        setV('bellLessonMin', 50);
        setV('bellLessonMinNoite', 45);
      }

      toast(`Perfil aplicado: ${desc}. Clique em "Salvar configurações".`);
    },

    applySeeMgPreset(preset = 'integral9') {
      const setV = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.value = String(v);
      };
      const chk = document.getElementById('seeMgStrict');
      if (chk) chk.checked = true;

      setV('days', 5);
      setV('periods', 6);
      setV('shiftRule_Noite', 'medio');
      setV('shiftPeriods_Manhã', 6);
      setV('shiftPeriods_Tarde', 6);
      setV('shiftPeriods_Noite', 4);
      setV('bellStartManha', '07:00');
      setV('bellStartTarde', '13:00');
      setV('bellStartNoite', '19:00');
      setV('bellStartIntegral', '07:00');
      setV('bellLessonMin', 50);
      setV('bellLessonMinNoite', 50);
      setV('bellBreakAfter', 3);
      setV('bellBreakMin', 15);
      setV('bellNightBreakAfter', 2);
      setV('bellNightBreakMin', 15);

      if (preset === 'integral_medio') {
        setV('shiftRule_Integral', 'medio');
      } else if (preset === 'integral_fundamental') {
        setV('shiftRule_Integral', 'fundamental');
      } else if (preset === 'integral9') {
        setV('shiftRule_Integral', 'both');
      }

      const intPeriods = preset === 'integral7' ? 7 : 9;
      setV('shiftPeriods_Integral', intPeriods);
      setV('bellIntB1After', 3);
      setV('bellIntB1Min', 15);
      setV('bellIntLunchAfter', intPeriods === 9 ? 5 : 4);
      setV('bellIntLunchMin', intPeriods === 9 ? 70 : 60);
      setV('bellIntB2After', intPeriods === 9 ? 7 : 0);
      setV('bellIntB2Min', intPeriods === 9 ? 15 : 0);

      const modeDesc =
        preset === 'integral_medio'
          ? 'Integral Apenas Médio (EMTI · 9 aulas/dia)'
          : preset === 'integral_fundamental'
          ? 'Integral Apenas Fundamental (EFTI · 9 aulas/dia)'
          : `Integral ${intPeriods} aulas/dia`;
      toast(`Padrão oficial SEE-MG aplicado: ${modeDesc}. Clique em "Salvar configurações".`);
    },

    fillSeeMgTemplate(kind = 'emti45') {
      if (kind === 'nem30') {
        document.getElementById('sylName').value = 'Novo Ensino Médio — Lei 14.945/2024 (30h/sem · 1.000h/ano)';
        document.getElementById('sylModality').value = 'Ensino Médio BNCC';
        document.getElementById('sylDesc').value = 'Lei 14.945/2024: 24 aulas/sem FGB (2.400h/3 anos) + 6 aulas/sem Itinerários Formativos (600h/3 anos)';
        document.getElementById('sylRawText').value = [
          'Língua Portuguesa; 4; BNCC',
          'Matemática; 4; BNCC',
          'Língua Inglesa; 2; BNCC',
          'Arte; 1; BNCC',
          'Educação Física; 1; BNCC; Quadra',
          'Biologia; 2; BNCC; Laboratório de Ciências',
          'Física; 2; BNCC; Laboratório de Ciências',
          'Química; 2; BNCC; Laboratório de Ciências',
          'História; 2; BNCC',
          'Geografia; 2; BNCC',
          'Filosofia; 1; BNCC',
          'Sociologia; 1; BNCC',
          'Projeto de Vida; 2; Itinerário Formativo',
          'Aprofundamento de Área (Itinerário); 2; Itinerário Formativo',
          'Eletiva / Pesquisa e Prática; 2; Eletiva'
        ].join('\n');
        toast('Matriz Novo Ensino Médio (Lei 14.945/2024 · 30 aulas/sem) preenchida!');
        return;
      }
      if (kind === 'ef25') {
        document.getElementById('sylName').value = 'Ensino Fundamental Anos Finais — BNCC Nacional (25h/sem)';
        document.getElementById('sylModality').value = 'Ensino Fundamental BNCC';
        document.getElementById('sylDesc').value = 'LDB Art. 24: 5 aulas/dia · 25 aulas/sem · 833h/ano (mín. 800h)';
        document.getElementById('sylRawText').value = [
          'Língua Portuguesa; 5; BNCC',
          'Matemática; 5; BNCC',
          'Ciências; 3; BNCC; Laboratório de Ciências',
          'História; 3; BNCC',
          'Geografia; 3; BNCC',
          'Língua Inglesa; 2; BNCC',
          'Arte; 1; BNCC',
          'Educação Física; 2; BNCC; Quadra',
          'Ensino Religioso; 1; BNCC'
        ].join('\n');
        toast('Matriz Fundamental Anos Finais (25 aulas/sem · BNCC) preenchida!');
        return;
      }
      if (kind === 'ef20') {
        document.getElementById('sylName').value = 'Ensino Fundamental Anos Iniciais (1º ao 5º) — BNCC (20h/sem)';
        document.getElementById('sylModality').value = 'Ensino Fundamental BNCC';
        document.getElementById('sylDesc').value = 'LDB Art. 24 e 34: 4h/dia · 20 aulas/sem · 800h/ano';
        document.getElementById('sylRawText').value = [
          'Língua Portuguesa e Alfabetização; 6; BNCC',
          'Matemática; 5; BNCC',
          'Ciências; 2; BNCC',
          'História; 2; BNCC',
          'Geografia; 2; BNCC',
          'Arte; 1; BNCC',
          'Educação Física; 2; BNCC; Quadra'
        ].join('\n');
        toast('Matriz Fundamental Anos Iniciais (20 aulas/sem · BNCC) preenchida!');
        return;
      }
      if (kind === 'eja20') {
        document.getElementById('sylName').value = 'EJA Ensino Médio Noturno — Diretrizes MEC (20h/sem)';
        document.getElementById('sylModality').value = 'Ensino Médio BNCC';
        document.getElementById('sylDesc').value = 'EJA Noturno: 4 aulas/dia (45 min) · 20 aulas/sem · 1.200h totais';
        document.getElementById('sylRawText').value = [
          'Língua Portuguesa; 4; BNCC',
          'Matemática; 4; BNCC',
          'Língua Inglesa; 1; BNCC',
          'Biologia; 2; BNCC',
          'Física; 2; BNCC',
          'Química; 2; BNCC',
          'História; 2; BNCC',
          'Geografia; 2; BNCC',
          'Filosofia / Sociologia; 1; BNCC'
        ].join('\n');
        toast('Matriz EJA Noturno (20 aulas/sem) preenchida!');
        return;
      }
      if (kind === 'infantil20') {
        document.getElementById('sylName').value = 'Educação Infantil — Campos de Experiência BNCC (20h/sem)';
        document.getElementById('sylModality').value = 'Ensino Fundamental BNCC';
        document.getElementById('sylDesc').value = 'LDB Art. 31: 5 Campos de Experiência BNCC · mín. 800h/ano (4h/dia)';
        document.getElementById('sylRawText').value = [
          'O Eu, o Outro e o Nós; 4; BNCC',
          'Corpo, Gestos e Movimentos; 4; BNCC; Quadra',
          'Traços, Sons, Cores e Formas; 4; BNCC',
          'Escuta, Fala, Pensamento e Imaginação; 4; BNCC',
          'Espaços, Tempos, Quantidades e Relações; 4; BNCC'
        ].join('\n');
        toast('Matriz Educação Infantil (Campos de Experiência BNCC) preenchida!');
        return;
      }
      if (kind === 'emti45') {
        document.getElementById('sylName').value = 'EMTI Profissional Desenvolvimento de Sistemas — 45h (SEE-MG)';
        document.getElementById('sylModality').value = 'EMTI Profissional SEE-MG (Integral 45h)';
        document.getElementById('sylDesc').value = 'Resolução SEE-MG Tempo Integral: 9 módulos-aula/dia (45 aulas/sem · 50 min)';
        document.getElementById('sylRawText').value = [
          'Língua Portuguesa; 5; BNCC',
          'Matemática; 5; BNCC',
          'Língua Inglesa; 2; BNCC',
          'Arte; 1; BNCC',
          'Educação Física; 2; BNCC; Quadra',
          'História; 2; BNCC',
          'Geografia; 2; BNCC',
          'Filosofia / Sociologia; 2; BNCC',
          'Biologia; 3; BNCC; Laboratório de Ciências',
          'Física; 3; BNCC; Laboratório de Ciências',
          'Química; 2; BNCC; Laboratório de Ciências',
          'Desenvolvimento de Sistemas; 4; Técnico SEE-MG; Laboratório de Informática',
          'Banco de Dados; 4; Técnico SEE-MG; Laboratório de Informática',
          'Estudos Orientados; 4; Atividades Integradoras',
          'Projeto de Vida; 2; Itinerário Formativo',
          'Eletivas; 2; Eletiva'
        ].join('\n');
        toast('Modelo EMTI Integral 45h (SEE-MG) preenchido. Revise conforme a resolução vigente e salve.');
        return;
      }
      if (kind === 'efti45') {
        document.getElementById('sylName').value = 'EFTI Anos Finais (6º ao 9º ano) — 45h (SEE-MG)';
        document.getElementById('sylModality').value = 'EFTI Anos Finais SEE-MG (Integral 45h)';
        document.getElementById('sylDesc').value = 'Resolução SEE-MG Tempo Integral Anos Finais: 9 módulos-aula/dia (45 aulas/sem · 1.500h/ano)';
        document.getElementById('sylRawText').value = [
          'Língua Portuguesa; 6; BNCC',
          'Matemática; 6; BNCC',
          'Ciências; 4; BNCC; Laboratório de Ciências',
          'História; 3; BNCC',
          'Geografia; 3; BNCC',
          'Língua Inglesa; 2; BNCC',
          'Arte; 2; BNCC',
          'Educação Física; 3; BNCC; Quadra',
          'Ensino Religioso; 1; BNCC',
          'Estudos Orientados; 5; Atividades Integradoras',
          'Práticas Experimentais; 4; Atividades Integradoras; Laboratório de Ciências',
          'Nivelamento e Acompanhamento; 4; Atividades Integradoras',
          'Eletivas / Protagonismo; 2; Eletiva'
        ].join('\n');
        toast('Modelo EFTI Integral 45h (SEE-MG) preenchido. Revise conforme a resolução vigente e salve.');
        return;
      }
      document.getElementById('sylName').value = 'Técnico Integrado em Desenvolvimento de Sistemas — 30h (SEE-MG)';
      document.getElementById('sylModality').value = 'Técnico Integrado SEE-MG';
      document.getElementById('sylDesc').value = 'Matriz de referência BNCC (FGB) + Formação Técnica SEE-MG (6 aulas/dia)';
      document.getElementById('sylRawText').value = [
        'Língua Portuguesa; 5; BNCC',
        'Matemática; 5; BNCC',
        'História; 3; BNCC',
        'Geografia; 3; BNCC',
        'Biologia; 4; BNCC; Laboratório de Ciências',
        'Física; 4; BNCC; Laboratório de Ciências',
        'Desenvolvimento de Sistemas; 4; Técnico SEE-MG; Laboratório de Informática',
        'Banco de Dados; 2; Técnico SEE-MG; Laboratório de Informática'
      ].join('\n');
      toast('Modelo Técnico 30h (SEE-MG) preenchido. Ajuste conforme a matriz da sua escola e clique em Salvar.');
    },

    async loadSyllabusFile(file) {
      if (!file) return;
      try {
        const text = await file.text();
        document.getElementById('sylRawText').value = text.trim();
        if (!document.getElementById('sylName').value.trim()) {
          document.getElementById('sylName').value = file.name.replace(/\.[^.]+$/, '');
        }
        toast('Arquivo de ementa carregado no editor. Revise e salve.');
      } catch (err) {
        toast('Não foi possível ler o arquivo: ' + err.message, true);
      }
      document.getElementById('importSyllabusFile').value = '';
    },

    async addSyllabus(e) {
      e.preventDefault();
      const payload = Object.fromEntries(new FormData(e.target).entries());
      try {
        await window.HIEStore.createItem('syllabi', payload);
        e.target.reset();
        await refresh();
        toast('Ementa do curso salva com sucesso.');
      } catch (err) {
        toast(err.message, true);
      }
    },

    async applySyllabus(syllabusId) {
      const sel = document.getElementById(`applySylClass_${syllabusId}`);
      const classId = sel ? sel.value : '';
      if (!classId) {
        toast('Selecione uma turma antes de aplicar a ementa.', true);
        return;
      }
      try {
        const res = await window.HIEStore.applySyllabusToClass(syllabusId, classId);
        await refresh();
        tab('loads');
        toast(res.message);
      } catch (err) {
        toast(err.message, true);
      }
    },

    async saveSettings(e) {
      e.preventDefault();
      try {
        const shift_rules = {};
        const shift_periods = {};
        for (const shift of window.HIEStore.SHIFTS) {
          const sel = document.getElementById(`shiftRule_${shift}`);
          shift_rules[shift] = sel ? sel.value : 'both';
          const spEl = document.getElementById(`shiftPeriods_${shift}`);
          if (spEl) shift_periods[shift] = Number(spEl.value) || 6;
        }
        const priority_rules = {
          bncc_first_periods: document.getElementById('prioBnccFirst')?.checked !== false,
          tech_double_blocks: document.getElementById('prioTechDouble')?.checked !== false,
          avoid_bncc_consecutive: document.getElementById('prioAvoidBnccConsec')?.checked !== false,
          minimize_teacher_gaps: document.getElementById('prioMinGaps')?.checked !== false
        };
        const bell_schedule = {
          start_Manhã: document.getElementById('bellStartManha')?.value || '07:00',
          start_Tarde: document.getElementById('bellStartTarde')?.value || '13:00',
          start_Noite: document.getElementById('bellStartNoite')?.value || '19:00',
          start_Integral: document.getElementById('bellStartIntegral')?.value || '07:00',
          lesson_minutes: Number(document.getElementById('bellLessonMin')?.value) || 50,
          lesson_minutes_Noite: Number(document.getElementById('bellLessonMinNoite')?.value) || 50,
          break_after: Number(document.getElementById('bellBreakAfter')?.value ?? 3),
          break_minutes: Number(document.getElementById('bellBreakMin')?.value ?? 15),
          night_break_after: Number(document.getElementById('bellNightBreakAfter')?.value ?? 2),
          night_break_minutes: Number(document.getElementById('bellNightBreakMin')?.value ?? 15),
          integral_break1_after: Number(document.getElementById('bellIntB1After')?.value ?? 3),
          integral_break1_minutes: Number(document.getElementById('bellIntB1Min')?.value ?? 15),
          integral_lunch_after: Number(document.getElementById('bellIntLunchAfter')?.value ?? 5),
          integral_lunch_minutes: Number(document.getElementById('bellIntLunchMin')?.value ?? 70),
          integral_break2_after: Number(document.getElementById('bellIntB2After')?.value ?? 7),
          integral_break2_minutes: Number(document.getElementById('bellIntB2Min')?.value ?? 15)
        };
        await window.HIEStore.saveSettings({
          school_name: document.getElementById('schoolName').value,
          network_type: document.getElementById('networkType')?.value || 'Rede Pública / LDB Nacional',
          uf: document.getElementById('schoolUf')?.value || '',
          city: document.getElementById('schoolCity')?.value || '',
          school_weeks: Number(document.getElementById('schoolWeeks')?.value) || 40,
          days_per_week: document.getElementById('days').value,
          periods_per_day: document.getElementById('periods').value,
          see_mg_strict: document.getElementById('seeMgStrict')?.checked !== false,
          shift_rules,
          shift_periods,
          priority_rules,
          bell_schedule
        });
        await refresh();
        HIE.goHome();
        toast('Configurações, horários e regras salvas.');
      } catch (err) {
        toast(err.message, true);
      }
    },

    downloadTemplate() {
      try {
        window.HIEExcel.downloadTemplate(window.HIEStore.mode);
      } catch (err) {
        toast(err.message, true);
      }
    },

    async importExcel(file) {
      if (!file) return;
      try {
        selectedSlot = null;
        const res = await window.HIEExcel.importExcel(file, window.HIEStore);
        await refresh();
        toast(res.message || 'Planilha importada com sucesso.');
      } catch (err) {
        toast(err.message, true);
      }
      document.getElementById('importFile').value = '';
    },

    exportExcel() {
      try {
        window.HIEExcel.exportExcel(DATA, window.HIEStore.mode);
      } catch (err) {
        toast(err.message, true);
      }
    },

    printSchedule() {
      if (!DATA.timetable.length) {
        toast('Gere os horários antes de imprimir.', true);
        return;
      }
      window.print();
    },

    // ===== Ferramentas Nacionais (Substituto Rápido, WhatsApp, .ics, LDB & Piso) =====
    renderSubstitutes() {
      const el = document.getElementById('substitutesResult');
      const teacherId = document.getElementById('subTeacherSelect')?.value;
      const day = Number(document.getElementById('subDaySelect')?.value || 0);
      if (!el || !DATA || !window.HIETools) return;

      if (!DATA.timetable.length) {
        el.innerHTML = '<div class="empty">Gere a grade de horários primeiro para consultar substitutos disponíveis.</div>';
        return;
      }
      if (!teacherId) {
        el.innerHTML = '<div class="empty">Selecione acima o professor ausente e o dia da semana.</div>';
        return;
      }

      const items = window.HIETools.findSubstitutes(DATA, teacherId, day);
      if (!items.length) {
        el.innerHTML = '<div class="empty">Este professor não possui aulas agendadas neste dia.</div>';
        return;
      }

      el.innerHTML = items
        .map((it) => {
          const candsHtml = it.candidates.length
            ? it.candidates
                .slice(0, 5)
                .map((c) => {
                  const tag = c.teachesSameSubject
                    ? '<span class="badge ok">Mesma disciplina</span>'
                    : c.teachesSameArea
                    ? '<span class="badge">Mesma área</span>'
                    : c.sameBandToday
                    ? '<span class="badge">Já está no turno</span>'
                    : '';
                  return `<div class="sub-cand"><b>${esc(c.teacher_name)}</b> ${tag} <small>(${c.load}/${c.max_weekly}a)</small></div>`;
                })
                .join('')
            : '<div class="sub-none">Nenhum docente livre neste horário.</div>';

          return `
            <div class="sub-slot-card">
              <div class="sub-slot-head">
                <b>${it.lesson.period + 1}ª aula (${esc(it.timeLabel)}) · ${esc(it.lesson.class_name)}</b>
                <span class="badge">${esc(it.shift)} · ${esc(it.lesson.subject_name)}</span>
              </div>
              <div class="sub-cands">${candsHtml}</div>
            </div>`;
        })
        .join('');
    },

    async copySubstitutePlan() {
      const teacherId = document.getElementById('subTeacherSelect')?.value;
      const day = Number(document.getElementById('subDaySelect')?.value || 0);
      if (!teacherId) {
        toast('Selecione o professor ausente primeiro.', true);
        return;
      }
      const text = window.HIETools.buildSubstituteWhatsAppText(DATA, teacherId, day);
      if (!text) {
        toast('Nenhuma aula encontrada para gerar a escala de substituição.', true);
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        toast('Escala de substituição copiada para colar no WhatsApp!');
      } catch {
        toast('Não foi possível copiar automaticamente. Selecione o texto manualmente.', true);
      }
    },

    syncShareEntities() {
      const kind = document.getElementById('shareKindSelect')?.value || 'class';
      const sel = document.getElementById('shareEntitySelect');
      if (!sel || !DATA) return;
      const list = kind === 'class' ? DATA.classes : DATA.teachers;
      const prev = sel.value;
      sel.innerHTML =
        `<option value="">Selecione ${kind === 'class' ? 'a turma' : 'o professor'}...</option>` +
        list.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('');
      if (prev && list.some((x) => String(x.id) === prev)) {
        sel.value = prev;
      } else if (list.length) {
        sel.value = String(list[0].id);
      }
      HIE.updateSharePreview();
    },

    updateSharePreview() {
      const kind = document.getElementById('shareKindSelect')?.value || 'class';
      const id = document.getElementById('shareEntitySelect')?.value;
      const preview = document.getElementById('sharePreview');
      if (!preview || !DATA || !window.HIETools) return;
      preview.value = id ? window.HIETools.buildWhatsAppText(DATA, kind, id) : '';
    },

    async copyWhatsAppShare() {
      const text = document.getElementById('sharePreview')?.value?.trim();
      if (!text) {
        toast('Gere a grade e selecione uma turma ou professor.', true);
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        toast('Grade formatada copiada! Cole diretamente no WhatsApp.');
      } catch {
        toast('Não foi possível acessar a área de transferência.', true);
      }
    },

    openWhatsAppShare() {
      const text = document.getElementById('sharePreview')?.value?.trim();
      if (!text) {
        toast('Gere a grade e selecione uma turma ou professor.', true);
        return;
      }
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
    },

    downloadICS() {
      const kind = document.getElementById('shareKindSelect')?.value || 'class';
      const id = document.getElementById('shareEntitySelect')?.value;
      try {
        window.HIETools.exportICS(DATA, kind, id);
        toast('Arquivo .ics baixado! Importe no Google Agenda, Outlook ou celular.');
      } catch (err) {
        toast(err.message, true);
      }
    },

    async quickShareSchedule(mode) {
      if (!DATA || !DATA.timetable.length) {
        toast('Gere os horários primeiro.', true);
        return;
      }
      const kind = scheduleView === 'teacher' ? 'teacher' : 'class';
      let id = document.getElementById('scheduleFilter')?.value;
      if (!id) {
        const list = kind === 'teacher' ? DATA.teachers : DATA.classes;
        if (!list.length) {
          toast('Nenhum registro encontrado.', true);
          return;
        }
        id = String(list[0].id);
      }
      if (mode === 'ics') {
        try {
          window.HIETools.exportICS(DATA, kind, id);
          toast('Calendário .ics exportado com sucesso!');
        } catch (err) {
          toast(err.message, true);
        }
        return;
      }
      const text = window.HIETools.buildWhatsAppText(DATA, kind, id);
      if (!text) {
        toast('Selecione uma turma ou professor no filtro da grade.', true);
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        toast('Grade copiada para WhatsApp! (Dica: use o filtro ao lado para escolher outra turma/professor.)');
      } catch {
        tab('tools');
        toast('Abra a aba Ferramentas BR para copiar ou enviar pelo WhatsApp.');
      }
    },

    setPisoPreset(hours) {
      const el = document.getElementById('pisoHours');
      if (el) el.value = String(hours);
      HIE.renderPisoCalc();
    },

    renderPisoCalc() {
      const el = document.getElementById('pisoCalcResult');
      if (!el || !window.HIETools) return;
      const hours = Number(document.getElementById('pisoHours')?.value) || 40;
      const modEl = document.getElementById('pisoLessonMin');
      if (modEl && document.activeElement === modEl) modEl.dataset.userEdited = '1';
      const modMin = Number(modEl?.value) || 50;
      const res = window.HIETools.computePisoLei11738(hours, modMin);
      el.innerHTML = `
        <div class="piso-kpis">
          <div class="piso-kpi">
            <small>Máx. Regência em Sala (2/3)</small>
            <strong>${res.maxLessons} aulas/sem</strong>
            <span>${res.maxRegencyHours}h relógio (${res.modMin} min/aula)</span>
          </div>
          <div class="piso-kpi piso-kpi-green">
            <small>Mín. Hora-Atividade (1/3)</small>
            <strong>${res.minExtraHours}h/sem</strong>
            <span>${res.extraMinutes} min para planejamento e correções</span>
          </div>
        </div>`;
    },

    renderLdbAudit() {
      const el = document.getElementById('ldbAuditTable');
      if (!el || !DATA || !window.HIETools) return;
      const rows = window.HIETools.computeLdbCompliance(DATA);
      if (!rows.length) {
        el.innerHTML = '<div class="empty">Cadastre turmas e cargas horárias para auditar automaticamente a conformidade LDB/MEC.</div>';
        return;
      }
      el.innerHTML = `
        <div class="schedule-wrap">
          <table class="ldb-table">
            <thead>
              <tr>
                <th>Turma</th>
                <th>Etapa / Turno</th>
                <th>Aulas/sem</th>
                <th>Horas anuais (${rows[0].weeks} sem.)</th>
                <th>FGB / Flexível</th>
                <th>Status LDB / MEC</th>
              </tr>
            </thead>
            <tbody>
              ${rows
                .map(
                  (r) => `
                <tr>
                  <td><b>${esc(r.class_name)}</b></td>
                  <td>${esc(r.level)} · ${esc(r.shift)} (${r.lessonMin} min)</td>
                  <td>${r.totalLessons} aulas</td>
                  <td><b>${r.annualHours}h</b> <small>(mín. ${r.minAnnualHours}h)</small></td>
                  <td>${r.fgbAnnualHours}h FGB · ${r.flexAnnualHours}h Flex.</td>
                  <td><span class="badge ${r.ok ? 'ok' : 'danger'}" title="${esc(r.ruleRef)}">${
                    r.ok ? '✓ Atende LDB' : `⚠ Faltam ${r.minAnnualHours - r.annualHours}h`
                  }</span></td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>`;
    },

    async loadDemo() {
      if (DATA && (DATA.classes.length || DATA.requirements.length)) {
        const ok = await confirmModal(
          'Carregar escola de exemplo (Regular)',
          'Isso substituirá os dados atuais no navegador por uma escola de exemplo (Manhã + Tarde). Continuar?',
          'Carregar exemplo'
        );
        if (!ok) return;
      }
      selectedSlot = null;
      const res = window.HIEStore.loadDemoData();
      await refresh();
      toast(res.message);
    },

    async loadDemoIntegral(mode = 'medio') {
      const isFund = mode === 'fundamental';
      if (DATA && (DATA.classes.length || DATA.requirements.length)) {
        const ok = await confirmModal(
          isFund ? 'Carregar exemplo Integral Fundamental (EFTI)' : 'Carregar exemplo Integral Médio (EMTI)',
          isFund
            ? 'Isso substituirá os dados atuais por 2 turmas EFTI (Apenas Fundamental Integral · 9 aulas/dia · 45 aulas/sem). Continuar?'
            : 'Isso substituirá os dados atuais por 2 turmas EMTI (Apenas Médio Integral · 9 aulas/dia · 45 aulas/sem). Continuar?',
          isFund ? 'Carregar EFTI Integral' : 'Carregar EMTI Integral'
        );
        if (!ok) return;
      }
      selectedSlot = null;
      const res = window.HIEStore.loadDemoIntegralData(mode);
      await refresh();
      toast(res.message);
    },

    exportJson() {
      window.HIEStore.exportJson();
      toast('Backup JSON exportado.');
    },

    async importJson(file) {
      if (!file) return;
      try {
        selectedSlot = null;
        const res = await window.HIEStore.importJson(file);
        await refresh();
        window.HIEAuth?.logAction('BACKUP_RESTORED', `Backup JSON restaurado (${file.name}).`);
        toast(res.message);
      } catch (err) {
        toast(err.message, true);
      }
      document.getElementById('importJsonFile').value = '';
    },

    async clearAll() {
      if (window.HIEAuth && !window.HIEAuth.can('clear_all')) {
        toast('Apenas Administrador ou Direção podem limpar todos os dados.', true);
        return;
      }
      const ok = await confirmModal(
        'Limpar todos os dados',
        'Tem certeza que deseja apagar todos os cadastros e horários salvos neste navegador? Faça um backup JSON antes se desejar preservar os dados.',
        'Apagar tudo',
        true
      );
      if (!ok) return;
      selectedSlot = null;
      window.HIEStore.clearAll();
      window.HIEAuth?.logAction('DATA_CLEARED', 'Todos os dados locais da escola foram limpos.');
      await refresh();
      toast('Todos os dados foram limpos.');
    },

    renderHeatmap,
    refreshGovernance,
    openCommandPalette,
    closeCommandPalette,

    inspectHeatmapCell(day, period) {
      selectedHeatmapSlot = { day, period };
      renderHeatmap();
    },

    openExecutiveReport() {
      if (!DATA || !window.HIETools?.buildExecutiveReportHTML) return;
      const quality = window.HIEEngine.computeQualityScore ? window.HIEEngine.computeQualityScore(DATA) : null;
      const user = window.HIEAuth ? window.HIEAuth.getUser() : null;
      const html = window.HIETools.buildExecutiveReportHTML(DATA, quality, user);
      const win = window.open('', '_blank');
      if (!win) {
        toast('Permita pop-ups para visualizar e imprimir o Relatório Executivo.', true);
        return;
      }
      win.document.open();
      win.document.write(html);
      win.document.close();
      window.HIEAuth?.logAction('REPORT_EXPORTED', `Relatório Executivo emitido (Índice ${quality?.score ?? '—'}/100).`);
    },

    onCommandInput() {
      const val = document.getElementById('cmdSearchInput')?.value || '';
      cmdActiveIdx = 0;
      cmdList = buildCommandItems(val);
      renderCommandResults();
    },

    onCommandKeyDown(e) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        cmdActiveIdx++;
        renderCommandResults();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        cmdActiveIdx--;
        renderCommandResults();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (cmdList[cmdActiveIdx]) this.runCommand(cmdActiveIdx);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeCommandPalette();
      }
    },

    runCommand(idx) {
      const item = cmdList[idx];
      closeCommandPalette();
      if (item && typeof item.run === 'function') item.run();
    },

    async createAuthUser(e) {
      e.preventDefault();
      if (!window.HIEAuth) return;
      const fd = new FormData(e.target);
      try {
        const res = await window.HIEAuth.createUser({
          username: fd.get('username'),
          email: fd.get('email'),
          name: fd.get('name'),
          role: fd.get('role'),
          password: fd.get('password')
        });
        e.target.reset();
        await refreshGovernance();
        toast(res.message || 'Usuário criado com sucesso.');
      } catch (err) {
        toast(err.message, true);
      }
    },

    openResetUserPassModal(username) {
      openModal({
        title: `Redefinir senha — @${username}`,
        bodyHtml: `
          <form id="resetUserPassForm" class="edit-modal-form" onsubmit="HIE.submitResetUserPass(event, '${esc(username)}')">
            <label>Nova senha (mínimo 6 caracteres)
              <input name="new_password" type="password" minlength="6" autocomplete="new-password" required>
            </label>
          </form>`,
        footHtml: `
          <button type="button" class="btn light" onclick="HIE.closeModal(false)">Cancelar</button>
          <button type="submit" form="resetUserPassForm" class="btn primary">Redefinir senha</button>`
      });
    },

    async submitResetUserPass(e, username) {
      e.preventDefault();
      const pass = new FormData(e.target).get('new_password');
      try {
        const res = await window.HIEAuth.resetUserPassword(username, pass);
        closeModal(true);
        await refreshGovernance();
        toast(res.message || 'Senha redefinida.');
      } catch (err) {
        toast(err.message, true);
      }
    },

    async deleteAuthUser(username) {
      const ok = await confirmModal(
        `Remover usuário @${username}`,
        `Deseja remover permanentemente a conta "@${username}"?`,
        'Remover usuário',
        true
      );
      if (!ok) return;
      try {
        const res = await window.HIEAuth.deleteUser(username);
        await refreshGovernance();
        toast(res.message || 'Usuário removido.');
      } catch (err) {
        toast(err.message, true);
      }
    },

    exportAuditCsv() {
      if (!cachedAuditLogs.length) {
        toast('Não há registros de auditoria para exportar.', true);
        return;
      }
      const lines = ['DataHora;Usuario;Perfil;Acao;Detalhes'];
      for (const l of cachedAuditLogs) {
        lines.push(
          [l.timestamp, l.username, l.role, l.action, l.detail]
            .map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`)
            .join(';')
        );
      }
      const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `HEI_auditoria_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast('Trilha de auditoria exportada em CSV.');
    },

    async submitLogin(e) {
      e.preventDefault();
      const userEl = document.getElementById('authUsername');
      const passEl = document.getElementById('authPassword');
      const errBox = document.getElementById('authError');
      const btn = document.getElementById('authSubmitBtn');
      if (!window.HIEAuth) return;

      if (errBox) {
        errBox.hidden = true;
        errBox.textContent = '';
      }
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Entrando...';
      }
      try {
        const user = await window.HIEAuth.login(userEl?.value || '', passEl?.value || '');
        toast(`Bem-vindo(a), ${user.name}!`);
      } catch (err) {
        if (errBox) {
          errBox.textContent = err.message || 'Usuário ou senha inválidos.';
          errBox.hidden = false;
        }
        if (passEl) {
          passEl.value = '';
          passEl.focus();
        }
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Entrar no sistema';
        }
      }
    },

    toggleLoginPassword() {
      const passEl = document.getElementById('authPassword');
      const btn = document.getElementById('authTogglePass');
      if (!passEl) return;
      const show = passEl.type === 'password';
      passEl.type = show ? 'text' : 'password';
      if (btn) btn.textContent = show ? '🙈' : '👁';
    },

    async logout() {
      if (!window.HIEAuth) return;
      await window.HIEAuth.logout();
      toast('Sessão encerrada.');
    },

    openChangePasswordModal() {
      if (!window.HIEAuth || !window.HIEAuth.isAuthenticated()) return;
      const user = window.HIEAuth.getUser();
      openModal({
        title: `Alterar senha — ${user.username}`,
        bodyHtml: `
          <form id="changePasswordForm" class="edit-modal-form" onsubmit="HIE.submitChangePassword(event)">
            <label>Senha atual
              <input name="current_password" type="password" autocomplete="current-password" required>
            </label>
            <label>Nova senha (mínimo 6 caracteres)
              <input name="new_password" type="password" minlength="6" autocomplete="new-password" required>
            </label>
            <label>Confirmar nova senha
              <input name="confirm_password" type="password" minlength="6" autocomplete="new-password" required>
            </label>
          </form>
        `,
        footHtml: `
          <button type="button" class="btn light" onclick="HIE.closeModal(false)">Cancelar</button>
          <button type="submit" form="changePasswordForm" class="btn primary">Salvar nova senha</button>
        `
      });
    },

    async submitChangePassword(e) {
      e.preventDefault();
      const fd = new FormData(e.target);
      const cur = String(fd.get('current_password') || '');
      const next = String(fd.get('new_password') || '');
      const confirm = String(fd.get('confirm_password') || '');
      if (next !== confirm) {
        toast('A confirmação da nova senha não confere.', true);
        return;
      }
      try {
        const res = await window.HIEAuth.changePassword(cur, next);
        closeModal(true);
        toast(res.message || 'Senha alterada com sucesso.');
      } catch (err) {
        toast(err.message, true);
      }
    }
  };

  window.HIE = HIE;

  document.querySelectorAll('.tab').forEach((b) => {
    b.addEventListener('click', () => tab(b.dataset.tab));
  });

  document.addEventListener('keydown', (e) => {
    if (window.HIEAuth && !window.HIEAuth.isAuthenticated()) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      const pal = document.getElementById('hieCmdPalette');
      if (pal && !pal.hidden) closeCommandPalette();
      else openCommandPalette();
      return;
    }
    const tag = (e.target && e.target.tagName) || '';
    const isInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (!isInput && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      if (undoStack.length) {
        e.preventDefault();
        HIE.undoTimetable();
        return;
      }
    }
    if (!isInput && (e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
      if (redoStack.length) {
        e.preventDefault();
        HIE.redoTimetable();
        return;
      }
    }
    if (e.key === 'Escape') {
      const pal = document.getElementById('hieCmdPalette');
      if (pal && !pal.hidden) {
        closeCommandPalette();
        return;
      }
      const help = document.getElementById('hieHelpDrawer');
      if (help && !help.hidden) return;
      const modal = document.getElementById('hieModal');
      if (modal && !modal.hidden) closeModal(false);
      else if (selectedSlot) HIE.cancelSelection();
    }
  });

  document.getElementById('hieCmdPalette')?.addEventListener('click', (e) => {
    if (e.target.id === 'hieCmdPalette') closeCommandPalette();
  });

  document.getElementById('hieModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'hieModal') closeModal(false);
  });

  initTheme();
  if (window.HIEAuth) {
    window.HIEAuth.onChange((user) => renderAuthState(user));
    // Sempre inicia deslogado ao carregar a página
    window.HIEAuth.logout({ silent: true });
    renderAuthState(null);
  } else {
    refresh().catch((e) => toast(e.message, true));
  }
})();
