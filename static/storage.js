/**
 * HIE — Camada de Persistência (LocalStorage para GitHub Pages + suporte opcional ao servidor Flask)
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'hie_escolar_state_v2';

  const SHIFTS = ['Manhã', 'Tarde', 'Noite', 'Integral'];
  const SHIFT_RULE_LABELS = {
    both: 'Fundamental e Médio',
    fundamental: 'Apenas Fundamental',
    medio: 'Apenas Médio',
    none: 'Turno inativo'
  };

  function getShiftRuleLabel(shift, code) {
    if (shift === 'Integral') {
      if (code === 'medio') return 'Apenas Médio (EMTI)';
      if (code === 'fundamental') return 'Apenas Fundamental (EFTI)';
      if (code === 'both') return 'Fundamental e Médio (EFTI e EMTI)';
    }
    return SHIFT_RULE_LABELS[code] || SHIFT_RULE_LABELS.both;
  }

  function defaultShiftRules() {
    return {
      Manhã: 'both',
      Tarde: 'both',
      Noite: 'medio',
      Integral: 'both'
    };
  }

  function normalizeShiftRules(rules) {
    const base = defaultShiftRules();
    if (!rules || typeof rules !== 'object') return base;
    for (const shift of SHIFTS) {
      if (rules[shift] && SHIFT_RULE_LABELS[rules[shift]]) {
        base[shift] = rules[shift];
      }
    }
    return base;
  }

  function validateClassShift(level, shift, shiftRules) {
    const rules = normalizeShiftRules(shiftRules);
    const rule = rules[shift] || 'both';
    const isFundamental =
      level === 'Ensino Fundamental' ||
      level === 'Ensino Fundamental — Anos Iniciais' ||
      level === 'Educação Infantil' ||
      level === 'EJA — Ensino Fundamental';
    const isMedioOrTech =
      level === 'Ensino Médio' ||
      level === 'EJA — Ensino Médio' ||
      level === 'Curso Técnico' ||
      level === 'Educação Profissional';

    if (rule === 'none') {
      return `O turno "${shift}" está configurado como inativo no perfil administrativo.`;
    }
    if (rule === 'fundamental' && !isFundamental) {
      return `O turno "${shift}" permite apenas Educação Infantil / Ensino Fundamental (regra do perfil administrativo).`;
    }
    if (rule === 'medio' && !isMedioOrTech) {
      return `O turno "${shift}" permite apenas Ensino Médio / EJA Médio / Técnico (regra do perfil administrativo).`;
    }
    return null;
  }

  function defaultPriorityRules() {
    return {
      bncc_first_periods: true,
      tech_double_blocks: true,
      avoid_bncc_consecutive: true,
      minimize_teacher_gaps: true
    };
  }

  function normalizePriorityRules(rules) {
    const base = defaultPriorityRules();
    if (!rules || typeof rules !== 'object') return base;
    return {
      bncc_first_periods: rules.bncc_first_periods !== false,
      tech_double_blocks: rules.tech_double_blocks !== false,
      avoid_bncc_consecutive: rules.avoid_bncc_consecutive !== false,
      minimize_teacher_gaps: rules.minimize_teacher_gaps !== false
    };
  }

  function defaultShiftPeriods(fallback = 6) {
    const fb = Math.max(5, Math.min(6, Number(fallback) || 6));
    return {
      Manhã: fb,
      Tarde: fb,
      Noite: 4,
      Integral: 9
    };
  }

  function normalizeShiftPeriods(sp, fallback = 6) {
    const base = defaultShiftPeriods(fallback);
    if (!sp || typeof sp !== 'object') return base;
    for (const shift of SHIFTS) {
      if (sp[shift] != null) {
        base[shift] = Math.max(1, Math.min(12, Number(sp[shift]) || base[shift]));
      }
    }
    return base;
  }

  function defaultBellSchedule() {
    return {
      start_Manhã: '07:00',
      start_Tarde: '13:00',
      start_Noite: '19:00',
      start_Integral: '07:00',
      lesson_minutes: 50,
      lesson_minutes_Noite: 50,
      break_after: 3,
      break_minutes: 15,
      night_break_after: 2,
      night_break_minutes: 15,
      integral_break1_after: 3,
      integral_break1_minutes: 15,
      integral_lunch_after: 5,
      integral_lunch_minutes: 70,
      integral_break2_after: 7,
      integral_break2_minutes: 15
    };
  }

  function normalizeBellSchedule(bell) {
    const base = defaultBellSchedule();
    if (!bell || typeof bell !== 'object') return base;
    const validTime = (val, fallback) =>
      typeof val === 'string' && /^\d{1,2}:\d{2}$/.test(val.trim()) ? val.trim() : fallback;
    return {
      start_Manhã: validTime(bell.start_Manhã, base.start_Manhã),
      start_Tarde: validTime(bell.start_Tarde, base.start_Tarde),
      start_Noite: validTime(bell.start_Noite, base.start_Noite),
      start_Integral: validTime(bell.start_Integral, base.start_Integral),
      lesson_minutes: Math.max(20, Math.min(120, Number(bell.lesson_minutes) || base.lesson_minutes)),
      lesson_minutes_Noite: Math.max(30, Math.min(60, Number(bell.lesson_minutes_Noite ?? base.lesson_minutes_Noite))),
      break_after: Math.max(0, Math.min(11, Number(bell.break_after ?? base.break_after))),
      break_minutes: Math.max(0, Math.min(90, Number(bell.break_minutes ?? base.break_minutes))),
      night_break_after: Math.max(0, Math.min(11, Number(bell.night_break_after ?? base.night_break_after))),
      night_break_minutes: Math.max(0, Math.min(30, Number(bell.night_break_minutes ?? base.night_break_minutes))),
      integral_break1_after: Math.max(0, Math.min(11, Number(bell.integral_break1_after ?? base.integral_break1_after))),
      integral_break1_minutes: Math.max(0, Math.min(60, Number(bell.integral_break1_minutes ?? base.integral_break1_minutes))),
      integral_lunch_after: Math.max(1, Math.min(11, Number(bell.integral_lunch_after ?? base.integral_lunch_after))),
      integral_lunch_minutes: Math.max(0, Math.min(120, Number(bell.integral_lunch_minutes ?? base.integral_lunch_minutes))),
      integral_break2_after: Math.max(0, Math.min(11, Number(bell.integral_break2_after ?? base.integral_break2_after))),
      integral_break2_minutes: Math.max(0, Math.min(60, Number(bell.integral_break2_minutes ?? base.integral_break2_minutes)))
    };
  }

  /**
   * Valida estritamente as configurações de horário conforme as resoluções da SEE-MG:
   * - Semana letiva padrão: 5 dias (Seg–Sex · 200 dias / 40 semanas letivas)
   * - Módulo-aula Diurno/Integral: 50 minutos; Noturno: 45 ou 50 minutos
   * - Módulos/dia: Manhã/Tarde = 5 (EF) ou 6 (EM); Noite = 4 ou 5 (EM/EJA); Integral = 7 (35h) ou 9 (45h)
   * - Turno Noite não oferta Ensino Fundamental regular (somente Médio/EJA/Técnico ou inativo)
   * - Intervalos: Regular 15–20 min; Noturno 10–15 min; Integral exige Almoço Pedagógico (60–80 min) + intervalos (15–20 min)
   */
  function validateSeeMgSettings(cfg) {
    const errors = [];
    const nd = Number(cfg.days_per_week) || 5;
    if (nd !== 5) {
      errors.push('SEE-MG: o calendário regular opera em 5 dias letivos semanais (Seg–Sex, 40 semanas = 200 dias letivos).');
    }

    const sp = normalizeShiftPeriods(cfg.shift_periods, cfg.periods_per_day);
    const rules = normalizeShiftRules(cfg.shift_rules);
    const bell = normalizeBellSchedule(cfg.bell_schedule);

    if (rules.Manhã !== 'none' && ![5, 6].includes(sp.Manhã)) {
      errors.push('SEE-MG: o turno Manhã deve ter 5 (Fundamental) ou 6 (Ensino Médio) módulos-aula por dia.');
    }
    if (rules.Tarde !== 'none' && ![5, 6].includes(sp.Tarde)) {
      errors.push('SEE-MG: o turno Tarde deve ter 5 (Fundamental) ou 6 (Ensino Médio) módulos-aula por dia.');
    }
    if (rules.Noite !== 'none') {
      if (rules.Noite !== 'medio') {
        errors.push('SEE-MG: o turno Noite deve ofertar apenas Ensino Médio / Profissional (ou ficar inativo).');
      }
      if (![4, 5].includes(sp.Noite)) {
        errors.push('SEE-MG: o turno Noite deve ter 4 ou 5 módulos-aula por dia (20 a 25 aulas/semana).');
      }
    }
    if (rules.Integral !== 'none' && ![7, 9].includes(sp.Integral)) {
      errors.push('SEE-MG: o Tempo Integral (EMTI/EFTI) deve ter 9 módulos-aula/dia (45h/sem) ou 7 módulos-aula/dia (35h/sem).');
    }

    if (bell.lesson_minutes !== 50) {
      errors.push('SEE-MG: a duração do módulo-aula diurno/integral deve ser exatamente 50 minutos.');
    }
    if (![45, 50].includes(bell.lesson_minutes_Noite)) {
      errors.push('SEE-MG: a duração do módulo-aula noturno deve ser 50 minutos (padrão) ou 45 minutos.');
    }
    if (bell.break_minutes < 15 || bell.break_minutes > 20) {
      errors.push('SEE-MG: o intervalo do turno regular (Manhã/Tarde) deve ter entre 15 e 20 minutos.');
    }
    if (bell.night_break_minutes < 10 || bell.night_break_minutes > 15) {
      errors.push('SEE-MG: o intervalo do turno noturno deve ter entre 10 e 15 minutos.');
    }
    if (rules.Integral !== 'none') {
      if (bell.integral_lunch_minutes < 60 || bell.integral_lunch_minutes > 80) {
        errors.push('SEE-MG: no Tempo Integral, o Almoço / Intervalo Pedagógico é obrigatório e deve ter entre 60 e 80 minutos.');
      }
      if (bell.integral_break1_minutes < 15 || bell.integral_break1_minutes > 20) {
        errors.push('SEE-MG: o 1º intervalo do Tempo Integral deve ter entre 15 e 20 minutos.');
      }
      if (sp.Integral === 9 && (bell.integral_break2_minutes < 15 || bell.integral_break2_minutes > 20)) {
        errors.push('SEE-MG: no Tempo Integral de 9 aulas/dia, o 2º intervalo (tarde) deve ter entre 15 e 20 minutos.');
      }
    }

    return errors;
  }

  function normalizeCategory(cat) {
    const raw = String(cat || '').trim().toLowerCase();
    if (raw.includes('técnic') || raw.includes('tecnic') || raw.includes('seemg') || raw.includes('see-mg') || raw.includes('profission')) {
      return 'Técnico SEE-MG';
    }
    if (raw.includes('fgb') || raw.includes('formação geral') || raw.includes('formacao geral')) {
      return 'Formação Geral Básica';
    }
    if (raw.includes('integrad') || raw.includes('estudo orientado') || raw.includes('tutoria') || raw.includes('nivelamento') || raw.includes('práticas experimentais') || raw.includes('praticas experimentais')) {
      return 'Atividades Integradoras';
    }
    if (raw.includes('itiner') || raw.includes('projeto de vida')) {
      return 'Itinerário Formativo';
    }
    if (raw.includes('eletiv')) {
      return 'Eletiva';
    }
    return 'BNCC';
  }

  function parseSyllabusText(rawText) {
    const lines = String(rawText || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));

    const items = [];
    for (const line of lines) {
      // Skip header line if user pasted CSV/table headers
      if (/^(disciplina|componente|subject|mat[eé]ria)[;,\t|]/i.test(line)) continue;

      let parts = line.split(/[;\t|]/).map((p) => p.trim()).filter(Boolean);
      if (parts.length < 2) {
        parts = line.split(/\s+-\s+/).map((p) => p.trim()).filter(Boolean);
      }
      if (!parts.length) continue;

      const subject_name = parts[0];
      let weekly_lessons = 2;
      let annual_hours = 0;
      let category = 'BNCC';
      let room_type = '';
      let area = '';
      let notes = '';

      for (let i = 1; i < parts.length; i++) {
        const token = parts[i];
        const hourMatch = token.match(/^(\d+)\s*h(?:oras?)?$/i);
        const lessonMatch = token.match(/^(\d+)(?:\s*(?:aulas?|\/sem|sem))?$/i);

        if (hourMatch) {
          annual_hours = Number(hourMatch[1]);
          weekly_lessons = Math.max(1, Math.min(20, Math.round(annual_hours / 40)));
        } else if (lessonMatch) {
          weekly_lessons = Math.max(1, Math.min(20, Number(lessonMatch[1])));
        } else if (/bncc|fgb|t[eé]cnic|see-?mg|integrad|itiner|eletiv|forma[cç][aã]o|projeto de vida/i.test(token)) {
          category = normalizeCategory(token);
        } else if (/lab|quadra|oficina|sala|audit/i.test(token)) {
          room_type = token;
        } else if (!area) {
          area = token;
        } else {
          notes = notes ? `${notes} · ${token}` : token;
        }
      }

      const isTech = category === 'Técnico SEE-MG';
      items.push({
        subject_name,
        area: area || (isTech ? 'Formação Técnica SEE-MG' : 'Base Nacional Comum'),
        category,
        weekly_lessons,
        annual_hours: annual_hours || weekly_lessons * 40,
        room_type,
        allow_double: isTech || /lab|oficina/i.test(room_type),
        notes
      });
    }
    return items;
  }

  function createEmptyState() {
    return {
      nextId: 1,
      settings: {
        id: 1,
        school_name: 'Minha Escola',
        network_type: 'Rede Pública / LDB Nacional',
        uf: '',
        city: '',
        school_weeks: 40,
        days_per_week: 5,
        periods_per_day: 6,
        see_mg_strict: true,
        shift_rules: defaultShiftRules(),
        shift_periods: defaultShiftPeriods(6),
        priority_rules: defaultPriorityRules(),
        bell_schedule: defaultBellSchedule()
      },
      classes: [],
      subjects: [],
      teachers: [],
      rooms: [],
      requirements: [],
      syllabi: [],
      availability: {}, // key: `${teacherId}_${day}_${period}` -> 0 (indisponível) ou 1 (disponível)
      timetable: [],
      scenarios: [],
      lastMetrics: null
    };
  }

  function isServerMode() {
    const meta = document.querySelector('meta[name="hie-mode"]');
    return meta && meta.content === 'server';
  }

  async function apiFetch(url, opts = {}) {
    const authHeaders = global.HIEAuth ? global.HIEAuth.getAuthHeaders() : {};
    const { headers: extraHeaders, ...restOpts } = opts;
    const res = await fetch(url, {
      ...restOpts,
      headers: { 'Content-Type': 'application/json', ...authHeaders, ...(extraHeaders || {}) }
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && global.HIEAuth) {
      global.HIEAuth.handleUnauthorized();
    }
    if (!res.ok) {
      throw new Error(data.error || (data.errors && data.errors.join(' ')) || 'Erro na operação');
    }
    return data;
  }

  function loadLocal() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createEmptyState();
      const parsed = JSON.parse(raw);
      return {
        ...createEmptyState(),
        ...parsed,
        settings: {
          ...createEmptyState().settings,
          ...(parsed.settings || {}),
          shift_rules: normalizeShiftRules(parsed.settings?.shift_rules),
          shift_periods: normalizeShiftPeriods(parsed.settings?.shift_periods, parsed.settings?.periods_per_day),
          priority_rules: normalizePriorityRules(parsed.settings?.priority_rules),
          bell_schedule: normalizeBellSchedule(parsed.settings?.bell_schedule)
        },
        syllabi: Array.isArray(parsed.syllabi) ? parsed.syllabi : [],
        scenarios: Array.isArray(parsed.scenarios) ? parsed.scenarios : [],
        availability: parsed.availability || {}
      };
    } catch {
      return createEmptyState();
    }
  }

  function saveLocal(state) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function hydrateData(state) {
    const classMap = new Map(state.classes.map((c) => [c.id, c]));
    const subjectMap = new Map(state.subjects.map((s) => [s.id, s]));
    const teacherMap = new Map(state.teachers.map((t) => [t.id, t]));
    const roomMap = new Map(state.rooms.map((r) => [r.id, r]));

    const sortByName = (arr) => [...arr].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

    const requirements = state.requirements
      .map((r) => ({
        ...r,
        class_name: classMap.get(r.class_id)?.name || '',
        subject_name: subjectMap.get(r.subject_id)?.name || '',
        teacher_name: r.teacher_id ? teacherMap.get(r.teacher_id)?.name || '' : '',
        room_name: r.room_id ? roomMap.get(r.room_id)?.name || '' : ''
      }))
      .sort((a, b) =>
        a.class_name.localeCompare(b.class_name, 'pt-BR') ||
        a.subject_name.localeCompare(b.subject_name, 'pt-BR')
      );

    const timetable = state.timetable
      .map((tt) => ({
        ...tt,
        class_name: classMap.get(tt.class_id)?.name || tt.class_name || '',
        subject_name: subjectMap.get(tt.subject_id)?.name || tt.subject_name || '',
        subject_category: subjectMap.get(tt.subject_id)?.category || tt.subject_category || 'BNCC',
        teacher_name: tt.teacher_id ? teacherMap.get(tt.teacher_id)?.name || tt.teacher_name || '' : '',
        room_name: tt.room_id ? roomMap.get(tt.room_id)?.name || tt.room_name || '' : ''
      }))
      .sort((a, b) =>
        a.class_name.localeCompare(b.class_name, 'pt-BR') ||
        a.day - b.day ||
        a.period - b.period
      );

    return {
      settings: {
        ...state.settings,
        shift_rules: normalizeShiftRules(state.settings.shift_rules),
        shift_periods: normalizeShiftPeriods(state.settings.shift_periods, state.settings.periods_per_day),
        priority_rules: normalizePriorityRules(state.settings.priority_rules),
        bell_schedule: normalizeBellSchedule(state.settings.bell_schedule)
      },
      classes: sortByName(state.classes),
      subjects: sortByName(state.subjects),
      teachers: sortByName(state.teachers),
      rooms: sortByName(state.rooms),
      syllabi: sortByName(state.syllabi || []),
      requirements,
      availability: { ...state.availability },
      timetable,
      scenarios: Array.isArray(state.scenarios) ? state.scenarios : [],
      lastMetrics: state.lastMetrics || null
    };
  }

  const Store = {
    mode: isServerMode() ? 'server' : 'browser',
    SHIFTS,
    SHIFT_RULE_LABELS,
    getShiftRuleLabel,
    normalizeShiftRules,
    normalizeShiftPeriods,
    normalizePriorityRules,
    normalizeBellSchedule,
    normalizeCategory,
    parseSyllabusText,
    validateClassShift,
    validateSeeMgSettings,

    async getData() {
      if (this.mode === 'server') {
        const d = await apiFetch('/api/data');
        return {
          ...d,
          settings: {
            ...(d.settings || {}),
            shift_rules: normalizeShiftRules(d.settings?.shift_rules),
            shift_periods: normalizeShiftPeriods(d.settings?.shift_periods, d.settings?.periods_per_day),
            priority_rules: normalizePriorityRules(d.settings?.priority_rules),
            bell_schedule: normalizeBellSchedule(d.settings?.bell_schedule)
          },
          syllabi: Array.isArray(d.syllabi) ? d.syllabi : [],
          availability: d.availability || {},
          lastMetrics: d.lastMetrics || null
        };
      }
      return hydrateData(loadLocal());
    },

    async saveSettings(payload) {
      const periodsPerDay = Math.max(1, Math.min(12, Number(payload.periods_per_day) || 6));
      const clean = {
        school_name: String(payload.school_name || 'Minha Escola').trim() || 'Minha Escola',
        network_type: String(payload.network_type || 'Rede Pública / LDB Nacional').trim(),
        uf: String(payload.uf || '').trim().toUpperCase().slice(0, 2),
        city: String(payload.city || '').trim(),
        school_weeks: Math.max(20, Math.min(48, Number(payload.school_weeks) || 40)),
        days_per_week: Math.max(1, Math.min(6, Number(payload.days_per_week) || 5)),
        periods_per_day: periodsPerDay,
        see_mg_strict: payload.see_mg_strict !== false,
        shift_rules: normalizeShiftRules(payload.shift_rules),
        shift_periods: normalizeShiftPeriods(payload.shift_periods, periodsPerDay),
        priority_rules: normalizePriorityRules(payload.priority_rules),
        bell_schedule: normalizeBellSchedule(payload.bell_schedule)
      };
      if (clean.see_mg_strict) {
        const errs = validateSeeMgSettings(clean);
        if (errs.length) throw new Error(errs[0]);
      }
      if (this.mode === 'server') {
        return apiFetch('/api/settings', { method: 'POST', body: JSON.stringify(clean) });
      }
      const state = loadLocal();
      state.settings = { id: 1, ...clean };
      saveLocal(state);
      return { ok: true };
    },

    async createItem(kind, payload) {
      if (this.mode === 'server') {
        return apiFetch('/api/' + kind, { method: 'POST', body: JSON.stringify(payload) });
      }
      const state = loadLocal();
      const id = state.nextId++;

      if (kind === 'classes') {
        const name = String(payload.name || '').trim();
        const level = payload.level || 'Ensino Médio';
        const shift = payload.shift || 'Manhã';
        if (!name) throw new Error('Informe o nome da turma.');
        if (state.classes.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
          throw new Error(`Já existe uma turma chamada "${name}".`);
        }
        const shiftErr = validateClassShift(level, shift, state.settings.shift_rules);
        if (shiftErr) throw new Error(shiftErr);
        state.classes.push({
          id,
          name,
          level,
          year: String(payload.year || '').trim(),
          shift
        });
      } else if (kind === 'subjects') {
        const name = String(payload.name || '').trim();
        if (!name) throw new Error('Informe o nome da disciplina.');
        if (state.subjects.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
          throw new Error(`Já existe uma disciplina chamada "${name}".`);
        }
        const category = payload.category || 'BNCC';
        state.subjects.push({
          id,
          name,
          area: String(payload.area || '').trim(),
          category,
          room_type: payload.room_type || '',
          allow_double: Boolean(payload.allow_double) || category === 'Técnico SEE-MG' || category === 'Curso Técnico'
        });
      } else if (kind === 'syllabi') {
        const name = String(payload.name || '').trim();
        if (!name) throw new Error('Informe o nome do curso/ementa.');
        const items = Array.isArray(payload.items) && payload.items.length
          ? payload.items
          : parseSyllabusText(payload.raw_text || '');
        if (!items.length) {
          throw new Error('Informe ao menos um componente curricular na ementa.');
        }
        state.syllabi.push({
          id,
          name,
          modality: payload.modality || 'Técnico Integrado SEE-MG',
          description: String(payload.description || '').trim(),
          items
        });
      } else if (kind === 'teachers') {
        const name = String(payload.name || '').trim();
        if (!name) throw new Error('Informe o nome do professor.');
        if (state.teachers.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
          throw new Error(`Já existe um professor chamado "${name}".`);
        }
        state.teachers.push({
          id,
          name,
          email: String(payload.email || '').trim(),
          max_weekly: Math.max(1, Number(payload.max_weekly) || 30)
        });
      } else if (kind === 'rooms') {
        const name = String(payload.name || '').trim();
        if (!name) throw new Error('Informe o nome da sala.');
        if (state.rooms.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
          throw new Error(`Já existe uma sala chamada "${name}".`);
        }
        state.rooms.push({
          id,
          name,
          room_type: payload.room_type || 'Sala comum',
          capacity: Math.max(1, Number(payload.capacity) || 40)
        });
      } else if (kind === 'requirements') {
        const class_id = Number(payload.class_id);
        const subject_id = Number(payload.subject_id);
        const teacher_id = payload.teacher_id ? Number(payload.teacher_id) : null;
        const room_id = payload.room_id ? Number(payload.room_id) : null;
        const lessons_per_week = Number(payload.lessons_per_week);
        if (!class_id || !subject_id || !lessons_per_week || lessons_per_week < 1) {
          throw new Error('Preencha turma, disciplina e quantidade válida de aulas.');
        }
        if (state.requirements.some((x) => x.class_id === class_id && x.subject_id === subject_id)) {
          throw new Error('Essa disciplina já possui carga cadastrada para esta turma.');
        }
        state.requirements.push({ id, class_id, subject_id, teacher_id, lessons_per_week, room_id });
      } else {
        throw new Error('Tipo de cadastro inválido.');
      }

      saveLocal(state);
      return { ok: true, id };
    },

    async deleteItem(kind, itemId) {
      const id = Number(itemId);
      if (this.mode === 'server') {
        return apiFetch(`/api/${kind}/${id}`, { method: 'DELETE' });
      }
      const state = loadLocal();
      if (!Array.isArray(state[kind])) throw new Error('Tipo inválido.');
      state[kind] = state[kind].filter((x) => x.id !== id);

      if (kind === 'classes') {
        state.requirements = state.requirements.filter((r) => r.class_id !== id);
        state.timetable = state.timetable.filter((tt) => tt.class_id !== id);
      } else if (kind === 'subjects') {
        state.requirements = state.requirements.filter((r) => r.subject_id !== id);
        state.timetable = state.timetable.filter((tt) => tt.subject_id !== id);
      } else if (kind === 'teachers') {
        state.requirements = state.requirements.map((r) => (r.teacher_id === id ? { ...r, teacher_id: null } : r));
        state.timetable = state.timetable.map((tt) => (tt.teacher_id === id ? { ...tt, teacher_id: null } : tt));
        for (const k of Object.keys(state.availability)) {
          if (k.startsWith(`${id}_`)) delete state.availability[k];
        }
      } else if (kind === 'rooms') {
        state.requirements = state.requirements.map((r) => (r.room_id === id ? { ...r, room_id: null } : r));
        state.timetable = state.timetable.map((tt) => (tt.room_id === id ? { ...tt, room_id: null } : tt));
      }

      saveLocal(state);
      return { ok: true };
    },

    async updateItem(kind, itemId, payload) {
      const id = Number(itemId);
      if (this.mode === 'server') {
        return apiFetch(`/api/${kind}/${id}`, {
          method: 'PUT',
          body: JSON.stringify(payload)
        });
      }
      const state = loadLocal();
      if (!Array.isArray(state[kind])) throw new Error('Tipo inválido.');
      const item = state[kind].find((x) => x.id === id);
      if (!item) throw new Error('Registro não encontrado.');

      if (kind === 'classes') {
        const name = String(payload.name || '').trim();
        const level = payload.level || item.level || 'Ensino Médio';
        const shift = payload.shift || item.shift || 'Manhã';
        if (!name) throw new Error('Informe o nome da turma.');
        if (state.classes.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) {
          throw new Error(`Já existe uma turma chamada "${name}".`);
        }
        const shiftErr = validateClassShift(level, shift, state.settings.shift_rules);
        if (shiftErr) throw new Error(shiftErr);
        item.name = name;
        item.level = level;
        item.year = String(payload.year ?? item.year ?? '').trim();
        item.shift = shift;
      } else if (kind === 'subjects') {
        const name = String(payload.name || '').trim();
        if (!name) throw new Error('Informe o nome da disciplina.');
        if (state.subjects.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) {
          throw new Error(`Já existe uma disciplina chamada "${name}".`);
        }
        const category = payload.category || 'BNCC';
        item.name = name;
        item.area = String(payload.area ?? '').trim();
        item.category = category;
        item.room_type = payload.room_type || '';
        item.allow_double = Boolean(payload.allow_double) || category === 'Técnico SEE-MG' || category === 'Curso Técnico';
      } else if (kind === 'teachers') {
        const name = String(payload.name || '').trim();
        if (!name) throw new Error('Informe o nome do professor.');
        if (state.teachers.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) {
          throw new Error(`Já existe um professor chamado "${name}".`);
        }
        item.name = name;
        item.email = String(payload.email ?? '').trim();
        item.max_weekly = Math.max(1, Number(payload.max_weekly) || 30);
      } else if (kind === 'rooms') {
        const name = String(payload.name || '').trim();
        if (!name) throw new Error('Informe o nome da sala.');
        if (state.rooms.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) {
          throw new Error(`Já existe uma sala chamada "${name}".`);
        }
        item.name = name;
        item.room_type = payload.room_type || 'Sala comum';
        item.capacity = Math.max(1, Number(payload.capacity) || 40);
      } else if (kind === 'requirements') {
        const lessons = Math.max(1, Number(payload.lessons_per_week) || item.lessons_per_week);
        item.teacher_id = payload.teacher_id ? Number(payload.teacher_id) : null;
        item.room_id = payload.room_id ? Number(payload.room_id) : null;
        item.lessons_per_week = lessons;
      } else if (kind === 'syllabi') {
        const name = String(payload.name || '').trim();
        if (!name) throw new Error('Informe o nome da ementa.');
        const items = Array.isArray(payload.items) && payload.items.length
          ? payload.items
          : parseSyllabusText(payload.raw_text || '');
        if (!items.length) throw new Error('Informe ao menos um componente curricular na ementa.');
        item.name = name;
        item.modality = payload.modality || item.modality;
        item.description = String(payload.description ?? '').trim();
        item.items = items;
      }

      saveLocal(state);
      return { ok: true };
    },

    async moveOrSwapLesson(classId, fromDay, fromPeriod, toDay, toPeriod) {
      const cid = Number(classId);
      const fd = Number(fromDay);
      const fp = Number(fromPeriod);
      const td = Number(toDay);
      const tp = Number(toPeriod);

      if (this.mode === 'server') {
        return apiFetch('/api/timetable/move', {
          method: 'POST',
          body: JSON.stringify({ class_id: cid, from_day: fd, from_period: fp, to_day: td, to_period: tp })
        });
      }

      const data = await this.getData();
      const check = global.HIEEngine.validateMoveOrSwap(data, cid, fd, fp, td, tp);
      if (!check.ok) throw new Error(check.reason);
      if (check.noop) return { ok: true, noop: true };

      const state = loadLocal();
      const src = state.timetable.find((x) => Number(x.class_id) === cid && x.day === fd && x.period === fp);
      const dst = state.timetable.find((x) => Number(x.class_id) === cid && x.day === td && x.period === tp);
      if (!src) throw new Error('Aula de origem não encontrada.');

      src.day = td;
      src.period = tp;
      if (dst) {
        dst.day = fd;
        dst.period = fp;
      }
      saveLocal(state);
      return { ok: true, isSwap: Boolean(dst) };
    },

    async toggleLockLesson(classId, day, period) {
      const cid = Number(classId);
      const d = Number(day);
      const p = Number(period);
      if (this.mode === 'server') {
        return apiFetch('/api/timetable/lock', {
          method: 'POST',
          body: JSON.stringify({ class_id: cid, day: d, period: p })
        });
      }
      const state = loadLocal();
      const item = state.timetable.find((x) => Number(x.class_id) === cid && x.day === d && x.period === p);
      if (!item) throw new Error('Aula não encontrada.');
      item.locked = !item.locked;
      saveLocal(state);
      return { ok: true, locked: item.locked };
    },

    async unlockAllLessons() {
      if (this.mode === 'server') {
        return apiFetch('/api/timetable/unlock-all', { method: 'POST', body: '{}' });
      }
      const state = loadLocal();
      for (const tt of state.timetable) {
        tt.locked = false;
      }
      saveLocal(state);
      return { ok: true };
    },

    async updateRequirement(reqId, patch) {
      const id = Number(reqId);
      if (this.mode === 'server') {
        return apiFetch(`/api/requirements/${id}`, {
          method: 'PATCH',
          body: JSON.stringify(patch)
        });
      }
      const state = loadLocal();
      const req = state.requirements.find((r) => r.id === id);
      if (!req) throw new Error('Carga horária não encontrada.');
      if ('teacher_id' in patch) req.teacher_id = patch.teacher_id ? Number(patch.teacher_id) : null;
      if ('room_id' in patch) req.room_id = patch.room_id ? Number(patch.room_id) : null;
      if ('lessons_per_week' in patch) req.lessons_per_week = Math.max(1, Number(patch.lessons_per_week) || 1);
      saveLocal(state);
      return { ok: true };
    },

    async setAvailability(teacherId, day, period, available) {
      const tid = Number(teacherId);
      const d = Number(day);
      const p = Number(period);
      const val = available ? 1 : 0;

      if (this.mode === 'server') {
        return apiFetch('/api/availability', {
          method: 'POST',
          body: JSON.stringify({ teacher_id: tid, day: d, period: p, available: val })
        });
      }
      const state = loadLocal();
      const key = `${tid}_${d}_${p}`;
      if (val === 1) {
        delete state.availability[key];
      } else {
        state.availability[key] = 0;
      }
      saveLocal(state);
      return { ok: true };
    },

    async setDayAvailability(teacherId, day, periodsCount, blocked) {
      const tid = Number(teacherId);
      const d = Number(day);
      const val = blocked ? 0 : 1;

      if (this.mode === 'server') {
        return apiFetch('/api/availability/batch', {
          method: 'POST',
          body: JSON.stringify({
            teacher_id: tid,
            day: d,
            periods: Array.from({ length: periodsCount }, (_, i) => i),
            available: val
          })
        });
      }
      const state = loadLocal();
      for (let p = 0; p < periodsCount; p++) {
        const key = `${tid}_${d}_${p}`;
        if (val === 1) delete state.availability[key];
        else state.availability[key] = 0;
      }
      saveLocal(state);
      return { ok: true };
    },

    async generateSchedule() {
      if (this.mode === 'server') {
        return apiFetch('/api/generate', { method: 'POST', body: '{}' });
      }
      const data = await this.getData();
      const res = global.HIEEngine.buildSchedule(data);
      if (!res.ok) {
        throw new Error(res.errors.join(' '));
      }
      const state = loadLocal();
      state.timetable = res.schedule;
      state.lastMetrics = res.metrics;
      saveLocal(state);
      const refinedNote = res.metrics.refinedSwaps
        ? ` · ${res.metrics.refinedSwaps} otimizações extras`
        : '';
      return {
        ok: true,
        count: res.schedule.length,
        metrics: res.metrics,
        message: `Horários gerados sem conflitos (${res.schedule.length} aulas em ${res.metrics.durationMs} ms${refinedNote}).`
      };
    },

    async applySyllabusToClass(syllabusId, classId) {
      const sid = Number(syllabusId);
      const cid = Number(classId);
      if (!sid || !cid) throw new Error('Selecione a ementa e a turma de destino.');

      if (this.mode === 'server') {
        return apiFetch('/api/syllabi/apply', {
          method: 'POST',
          body: JSON.stringify({ syllabus_id: sid, class_id: cid })
        });
      }

      const state = loadLocal();
      const syl = (state.syllabi || []).find((x) => x.id === sid);
      const cls = state.classes.find((x) => x.id === cid);
      if (!syl || !cls) throw new Error('Ementa ou turma não encontrada.');

      let createdSubjects = 0;
      let linkedLoads = 0;

      for (const item of syl.items || []) {
        const subName = String(item.subject_name || '').trim();
        if (!subName) continue;

        let subj = state.subjects.find((s) => s.name.toLowerCase() === subName.toLowerCase());
        if (!subj) {
          subj = {
            id: state.nextId++,
            name: subName,
            area: item.area || '',
            category: item.category || 'BNCC',
            room_type: item.room_type || '',
            allow_double: Boolean(item.allow_double)
          };
          state.subjects.push(subj);
          createdSubjects++;
        }

        // Tentar sugerir sala compatível pelo room_type
        const matchedRoom = item.room_type
          ? state.rooms.find((r) => r.room_type.toLowerCase() === item.room_type.toLowerCase())
          : null;

        const existingReq = state.requirements.find((r) => r.class_id === cid && r.subject_id === subj.id);
        const lessons = Math.max(1, Number(item.weekly_lessons) || 2);
        if (existingReq) {
          existingReq.lessons_per_week = lessons;
          if (matchedRoom && !existingReq.room_id) existingReq.room_id = matchedRoom.id;
        } else {
          state.requirements.push({
            id: state.nextId++,
            class_id: cid,
            subject_id: subj.id,
            teacher_id: null,
            lessons_per_week: lessons,
            room_id: matchedRoom ? matchedRoom.id : null
          });
        }
        linkedLoads++;
      }

      saveLocal(state);
      return {
        ok: true,
        message: `Ementa "${syl.name}" aplicada à turma ${cls.name}: ${linkedLoads} cargas vinculadas (${createdSubjects} novas disciplinas). Agora associe os professores em Cargas horárias.`
      };
    },

    async bulkUpsertFromRecords(records) {
      if (this.mode === 'server') {
        throw new Error('Use importExcel com FormData no modo servidor.');
      }
      const state = loadLocal();
      const ensure = (list, keyField, obj) => {
        const keyVal = String(obj[keyField] || '').trim();
        if (!keyVal) return null;
        let found = list.find((x) => x[keyField].toLowerCase() === keyVal.toLowerCase());
        if (!found) {
          found = { id: state.nextId++, ...obj, [keyField]: keyVal };
          list.push(found);
        }
        return found.id;
      };

      const classIds = new Map();
      for (const x of records.Turmas || []) {
        const id = ensure(state.classes, 'name', {
          name: x.name,
          level: x.level || 'Ensino Médio',
          year: String(x.year || ''),
          shift: x.shift || 'Manhã'
        });
        if (id) classIds.set(String(x.name).trim().toLowerCase(), id);
      }

      const subjectIds = new Map();
      for (const x of records.Disciplinas || []) {
        const id = ensure(state.subjects, 'name', {
          name: x.name,
          area: x.area || '',
          category: x.category || 'BNCC',
          room_type: x.room_type || ''
        });
        if (id) subjectIds.set(String(x.name).trim().toLowerCase(), id);
      }

      const teacherIds = new Map();
      for (const x of records.Professores || []) {
        const id = ensure(state.teachers, 'name', {
          name: x.name,
          email: x.email || '',
          max_weekly: Math.max(1, Number(x.max_weekly) || 30)
        });
        if (id) teacherIds.set(String(x.name).trim().toLowerCase(), id);
      }

      const roomIds = new Map();
      for (const x of records.Salas || []) {
        const id = ensure(state.rooms, 'name', {
          name: x.name,
          room_type: x.room_type || 'Sala comum',
          capacity: Math.max(1, Number(x.capacity) || 40)
        });
        if (id) roomIds.set(String(x.name).trim().toLowerCase(), id);
      }

      const findId = (list, map, name) => {
        if (!name) return null;
        const key = String(name).trim().toLowerCase();
        if (map.has(key)) return map.get(key);
        const found = list.find((item) => item.name.toLowerCase() === key);
        return found ? found.id : null;
      };

      let importedLoads = 0;
      for (const x of records.Cargas || []) {
        const ci = findId(state.classes, classIds, x.class_name);
        const si = findId(state.subjects, subjectIds, x.subject_name);
        if (!ci || !si) continue;
        const ti = findId(state.teachers, teacherIds, x.teacher_name);
        const ri = findId(state.rooms, roomIds, x.room_name);
        const lessons = Math.max(1, Number(x.lessons_per_week) || 1);

        const existing = state.requirements.find((r) => r.class_id === ci && r.subject_id === si);
        if (existing) {
          existing.teacher_id = ti;
          existing.lessons_per_week = lessons;
          existing.room_id = ri;
        } else {
          state.requirements.push({
            id: state.nextId++,
            class_id: ci,
            subject_id: si,
            teacher_id: ti,
            lessons_per_week: lessons,
            room_id: ri
          });
        }
        importedLoads++;
      }

      saveLocal(state);
      return {
        ok: true,
        message: `Planilha importada com sucesso (${importedLoads} cargas processadas). Confira os cadastros antes de gerar.`
      };
    },

    exportJson() {
      const state = loadLocal();
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `HIE_backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    },

    async importJson(file) {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.classes)) {
        throw new Error('Arquivo JSON inválido para o H.E.I.');
      }
      const merged = { ...createEmptyState(), ...parsed };
      let maxId = Number(merged.nextId) || 1;
      for (const key of ['classes', 'subjects', 'teachers', 'rooms', 'requirements', 'syllabi']) {
        if (Array.isArray(merged[key])) {
          for (const item of merged[key]) {
            if (item && Number(item.id) >= maxId) maxId = Number(item.id) + 1;
          }
        }
      }
      merged.nextId = maxId;
      saveLocal(merged);
      return { ok: true, message: 'Backup JSON restaurado com sucesso.' };
    },

    async cloneClassRequirements(sourceClassId, targetClassIds, keepTeachers = true) {
      const srcId = Number(sourceClassId);
      const targets = (targetClassIds || []).map(Number).filter((id) => id && id !== srcId);
      if (!srcId || !targets.length) {
        throw new Error('Selecione uma turma de origem e ao menos uma turma de destino.');
      }
      if (this.mode === 'server') {
        const data = await this.getData();
        const srcReqs = data.requirements.filter((r) => Number(r.class_id) === srcId);
        if (!srcReqs.length) throw new Error('A turma de origem não possui cargas cadastradas.');
        let created = 0;
        for (const tid of targets) {
          for (const r of srcReqs) {
            const exists = data.requirements.find(
              (x) => Number(x.class_id) === tid && Number(x.subject_id) === Number(r.subject_id)
            );
            const payload = {
              class_id: tid,
              subject_id: r.subject_id,
              teacher_id: keepTeachers ? r.teacher_id || null : null,
              lessons_per_week: r.lessons_per_week,
              room_id: r.room_id || null
            };
            if (exists) {
              await this.updateItem('requirements', exists.id, payload);
            } else {
              await this.createItem('requirements', payload);
            }
            created++;
          }
        }
        return { ok: true, message: `${created} carga(s) clonada(s) para ${targets.length} turma(s).` };
      }

      const state = loadLocal();
      const srcReqs = state.requirements.filter((r) => Number(r.class_id) === srcId);
      if (!srcReqs.length) throw new Error('A turma de origem não possui cargas cadastradas.');

      let count = 0;
      for (const tid of targets) {
        for (const r of srcReqs) {
          const existing = state.requirements.find(
            (x) => Number(x.class_id) === tid && Number(x.subject_id) === Number(r.subject_id)
          );
          if (existing) {
            existing.lessons_per_week = r.lessons_per_week;
            existing.room_id = r.room_id || null;
            if (keepTeachers) existing.teacher_id = r.teacher_id || null;
          } else {
            state.requirements.push({
              id: state.nextId++,
              class_id: tid,
              subject_id: r.subject_id,
              teacher_id: keepTeachers ? r.teacher_id || null : null,
              lessons_per_week: r.lessons_per_week,
              room_id: r.room_id || null
            });
          }
          count++;
        }
      }
      saveLocal(state);
      return { ok: true, message: `${count} carga(s) clonada(s) para ${targets.length} turma(s).` };
    },

    async replaceTimetableSnapshot(snapshot) {
      if (this.mode === 'server') {
        throw new Error('Desfazer/Refazer e Cenários estão disponíveis no modo Navegador.');
      }
      const state = loadLocal();
      state.timetable = Array.isArray(snapshot) ? snapshot.map((x) => ({ ...x })) : [];
      saveLocal(state);
      return { ok: true };
    },

    async saveScenario(name, summaryMetrics) {
      const state = loadLocal();
      if (!state.timetable || !state.timetable.length) {
        throw new Error('Gere uma grade antes de salvar um cenário.');
      }
      if (!Array.isArray(state.scenarios)) state.scenarios = [];
      const id = Date.now();
      const label = String(name || '').trim() || `Cenário ${state.scenarios.length + 1}`;
      state.scenarios.unshift({
        id,
        name: label,
        createdAt: new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }),
        metrics: summaryMetrics || {},
        timetable: state.timetable.map((x) => ({ ...x }))
      });
      if (state.scenarios.length > 8) state.scenarios = state.scenarios.slice(0, 8);
      saveLocal(state);
      return { ok: true, id, message: `Cenário "${label}" salvo para comparação.` };
    },

    async restoreScenario(scenarioId) {
      const state = loadLocal();
      const sc = (state.scenarios || []).find((x) => Number(x.id) === Number(scenarioId));
      if (!sc) throw new Error('Cenário não encontrado.');
      state.timetable = sc.timetable.map((x) => ({ ...x }));
      saveLocal(state);
      return { ok: true, message: `Cenário "${sc.name}" restaurado na grade.` };
    },

    async deleteScenario(scenarioId) {
      const state = loadLocal();
      state.scenarios = (state.scenarios || []).filter((x) => Number(x.id) !== Number(scenarioId));
      saveLocal(state);
      return { ok: true };
    },

    loadDemoData() {
      const s = createEmptyState();
      s.settings = {
        id: 1,
        school_name: 'Escola Estadual Horizonte',
        days_per_week: 5,
        periods_per_day: 6,
        shift_rules: {
          Manhã: 'medio',
          Tarde: 'fundamental',
          Noite: 'medio',
          Integral: 'both'
        },
        shift_periods: defaultShiftPeriods(6),
        priority_rules: defaultPriorityRules(),
        bell_schedule: defaultBellSchedule()
      };

      const add = (arr, obj) => {
        const item = { id: s.nextId++, ...obj };
        arr.push(item);
        return item.id;
      };

      const c1 = add(s.classes, { name: '1º EM A', level: 'Ensino Médio', year: '2026', shift: 'Manhã' });
      const c2 = add(s.classes, { name: '2º EM A', level: 'Ensino Médio', year: '2026', shift: 'Manhã' });
      const c3 = add(s.classes, { name: '3º EM A', level: 'Ensino Médio', year: '2026', shift: 'Manhã' });
      const c4 = add(s.classes, { name: '9º EF A', level: 'Ensino Fundamental', year: '2026', shift: 'Tarde' });

      const subMat = add(s.subjects, { name: 'Matemática', area: 'Matemática', category: 'BNCC', room_type: '' });
      const subPor = add(s.subjects, { name: 'Língua Portuguesa', area: 'Linguagens', category: 'BNCC', room_type: '' });
      const subHis = add(s.subjects, { name: 'História', area: 'Ciências Humanas', category: 'BNCC', room_type: '' });
      const subGeo = add(s.subjects, { name: 'Geografia', area: 'Ciências Humanas', category: 'BNCC', room_type: '' });
      const subBio = add(s.subjects, { name: 'Biologia', area: 'Ciências da Natureza', category: 'BNCC', room_type: 'Laboratório de Ciências' });
      const subFis = add(s.subjects, { name: 'Física', area: 'Ciências da Natureza', category: 'BNCC', room_type: 'Laboratório de Ciências' });
      const subInf = add(s.subjects, {
        name: 'Desenvolvimento de Sistemas',
        area: 'Formação Técnica SEE-MG',
        category: 'Técnico SEE-MG',
        room_type: 'Laboratório de Informática',
        allow_double: true
      });
      const subEdF = add(s.subjects, { name: 'Educação Física', area: 'Linguagens', category: 'BNCC', room_type: 'Quadra' });

      add(s.syllabi, {
        name: 'EMTI Técnico em Desenvolvimento de Sistemas — SEE-MG',
        modality: 'Técnico Integrado SEE-MG',
        description: 'Matriz de referência combinando Formação Geral Básica (BNCC) com prioridade nos primeiros horários e blocos práticos do Curso Técnico SEE-MG.',
        items: [
          { subject_name: 'Língua Portuguesa', area: 'Linguagens', category: 'BNCC', weekly_lessons: 5, annual_hours: 200, room_type: '', allow_double: false, notes: 'Prioridade BNCC' },
          { subject_name: 'Matemática', area: 'Matemática', category: 'BNCC', weekly_lessons: 5, annual_hours: 200, room_type: '', allow_double: false, notes: 'Prioridade BNCC' },
          { subject_name: 'História', area: 'Ciências Humanas', category: 'BNCC', weekly_lessons: 3, annual_hours: 120, room_type: '', allow_double: false, notes: '' },
          { subject_name: 'Geografia', area: 'Ciências Humanas', category: 'BNCC', weekly_lessons: 3, annual_hours: 120, room_type: '', allow_double: false, notes: '' },
          { subject_name: 'Biologia', area: 'Ciências da Natureza', category: 'BNCC', weekly_lessons: 4, annual_hours: 160, room_type: 'Laboratório de Ciências', allow_double: false, notes: '' },
          { subject_name: 'Física', area: 'Ciências da Natureza', category: 'BNCC', weekly_lessons: 4, annual_hours: 160, room_type: 'Laboratório de Ciências', allow_double: false, notes: '' },
          { subject_name: 'Desenvolvimento de Sistemas', area: 'Formação Técnica SEE-MG', category: 'Técnico SEE-MG', weekly_lessons: 4, annual_hours: 160, room_type: 'Laboratório de Informática', allow_double: true, notes: 'Blocos práticos geminados (2 aulas)' },
          { subject_name: 'Educação Física', area: 'Linguagens', category: 'BNCC', weekly_lessons: 2, annual_hours: 80, room_type: 'Quadra', allow_double: false, notes: '' }
        ]
      });

      const tAna = add(s.teachers, { name: 'Prof. Ana Paula', email: 'ana@escola.edu.br', max_weekly: 24 });
      const tCar = add(s.teachers, { name: 'Prof. Carlos Eduardo', email: 'carlos@escola.edu.br', max_weekly: 24 });
      const tMar = add(s.teachers, { name: 'Prof. Mariana Silva', email: 'mariana@escola.edu.br', max_weekly: 32 });
      const tRob = add(s.teachers, { name: 'Prof. Roberto Lima', email: 'roberto@escola.edu.br', max_weekly: 24 });
      const tFer = add(s.teachers, { name: 'Prof. Fernanda Costa', email: 'fernanda@escola.edu.br', max_weekly: 24 });
      const tLuc = add(s.teachers, { name: 'Prof. Lucas Mendes', email: 'lucas@escola.edu.br', max_weekly: 24 });

      const rLabInf = add(s.rooms, { name: 'Lab. Informática 1', room_type: 'Laboratório de Informática', capacity: 35 });
      const rLabCie = add(s.rooms, { name: 'Lab. Ciências', room_type: 'Laboratório de Ciências', capacity: 35 });
      const rQuadra = add(s.rooms, { name: 'Quadra Poliesportiva', room_type: 'Quadra', capacity: 45 });

      // Indisponibilidade de exemplo: Prof. Ana Paula não trabalha às segundas (dia 0)
      for (let p = 0; p < 6; p++) {
        s.availability[`${tAna}_0_${p}`] = 0;
      }

      const loads = [
        // 1º EM A (30 aulas)
        [c1, subMat, tAna, 5, null],
        [c1, subPor, tCar, 5, null],
        [c1, subHis, tMar, 4, null],
        [c1, subGeo, tMar, 3, null],
        [c1, subBio, tRob, 4, rLabCie],
        [c1, subFis, tFer, 3, null],
        [c1, subInf, tLuc, 4, rLabInf],
        [c1, subEdF, tFer, 2, rQuadra],
        // 2º EM A (30 aulas)
        [c2, subMat, tAna, 5, null],
        [c2, subPor, tCar, 5, null],
        [c2, subHis, tMar, 3, null],
        [c2, subGeo, tMar, 4, null],
        [c2, subBio, tRob, 4, rLabCie],
        [c2, subFis, tFer, 3, null],
        [c2, subInf, tLuc, 4, rLabInf],
        [c2, subEdF, tFer, 2, rQuadra],
        // 3º EM A (30 aulas)
        [c3, subMat, tAna, 5, null],
        [c3, subPor, tCar, 5, null],
        [c3, subHis, tMar, 3, null],
        [c3, subGeo, tMar, 3, null],
        [c3, subBio, tRob, 4, null],
        [c3, subFis, tFer, 4, rLabCie],
        [c3, subInf, tLuc, 4, rLabInf],
        [c3, subEdF, tLuc, 2, rQuadra],
        // 9º EF A — Turno Tarde (25 aulas = 5 módulos-aula/dia · Padrão SEE-MG Fundamental)
        [c4, subMat, tAna, 5, null],
        [c4, subPor, tCar, 5, null],
        [c4, subHis, tMar, 4, null],
        [c4, subGeo, tMar, 4, null],
        [c4, subBio, tRob, 5, rLabCie],
        [c4, subEdF, tLuc, 2, rQuadra]
      ];

      for (const [class_id, subject_id, teacher_id, lessons_per_week, room_id] of loads) {
        add(s.requirements, { class_id, subject_id, teacher_id, lessons_per_week, room_id });
      }

      saveLocal(s);
      return { ok: true, message: 'Dados de exemplo carregados! Clique em "Gerar horários" para testar.' };
    },

    loadDemoIntegralData(mode = 'medio') {
      const isFund = mode === 'fundamental';
      const s = createEmptyState();
      s.settings = {
        id: 1,
        school_name: isFund
          ? 'E.E. Tempo Integral Fundamental (EFTI · SEE-MG)'
          : 'E.E. Tempo Integral Médio (EMTI · SEE-MG)',
        days_per_week: 5,
        periods_per_day: 6,
        see_mg_strict: true,
        shift_rules: {
          Manhã: isFund ? 'fundamental' : 'medio',
          Tarde: isFund ? 'fundamental' : 'medio',
          Noite: 'medio',
          Integral: isFund ? 'fundamental' : 'medio'
        },
        shift_periods: {
          Manhã: isFund ? 5 : 6,
          Tarde: isFund ? 5 : 6,
          Noite: 4,
          Integral: 9
        },
        priority_rules: defaultPriorityRules(),
        bell_schedule: defaultBellSchedule()
      };

      const add = (arr, obj) => {
        const item = { id: s.nextId++, ...obj };
        arr.push(item);
        return item.id;
      };

      if (isFund) {
        const c1 = add(s.classes, { name: '6º EFTI A', level: 'Ensino Fundamental', year: '2026', shift: 'Integral' });
        const c2 = add(s.classes, { name: '9º EFTI A', level: 'Ensino Fundamental', year: '2026', shift: 'Integral' });

        // 45 aulas/semana (9 módulos-aula/dia · EFTI Anos Finais SEE-MG)
        const subPor = add(s.subjects, { name: 'Língua Portuguesa', area: 'Linguagens', category: 'BNCC', room_type: '' });
        const subMat = add(s.subjects, { name: 'Matemática', area: 'Matemática', category: 'BNCC', room_type: '' });
        const subCie = add(s.subjects, { name: 'Ciências', area: 'Ciências da Natureza', category: 'BNCC', room_type: 'Laboratório de Ciências' });
        const subHis = add(s.subjects, { name: 'História', area: 'Ciências Humanas', category: 'BNCC', room_type: '' });
        const subGeo = add(s.subjects, { name: 'Geografia', area: 'Ciências Humanas', category: 'BNCC', room_type: '' });
        const subIng = add(s.subjects, { name: 'Língua Inglesa', area: 'Linguagens', category: 'BNCC', room_type: '' });
        const subArt = add(s.subjects, { name: 'Arte', area: 'Linguagens', category: 'BNCC', room_type: '' });
        const subEdF = add(s.subjects, { name: 'Educação Física', area: 'Linguagens', category: 'BNCC', room_type: 'Quadra' });
        const subRel = add(s.subjects, { name: 'Ensino Religioso', area: 'Ciências Humanas', category: 'BNCC', room_type: '' });
        const subEst = add(s.subjects, { name: 'Estudos Orientados', area: 'Atividades Integradoras', category: 'Atividades Integradoras', room_type: '' });
        const subPrat = add(s.subjects, { name: 'Práticas Experimentais', area: 'Atividades Integradoras', category: 'Atividades Integradoras', room_type: 'Laboratório de Ciências' });
        const subNiv = add(s.subjects, { name: 'Nivelamento e Acompanhamento', area: 'Atividades Integradoras', category: 'Atividades Integradoras', room_type: '' });
        const subEle = add(s.subjects, { name: 'Eletivas / Protagonismo', area: 'Itinerário Formativo', category: 'Eletiva', room_type: '' });

        const tAna = add(s.teachers, { name: 'Prof. Ana Paula (Mat)', email: 'ana@escola.mg.gov.br', max_weekly: 24 });
        const tCar = add(s.teachers, { name: 'Prof. Carlos (Port/Ing)', email: 'carlos@escola.mg.gov.br', max_weekly: 24 });
        const tMar = add(s.teachers, { name: 'Prof. Mariana (Hum/Rel)', email: 'mariana@escola.mg.gov.br', max_weekly: 24 });
        const tRob = add(s.teachers, { name: 'Prof. Roberto (Ciências/Lab)', email: 'roberto@escola.mg.gov.br', max_weekly: 24 });
        const tFer = add(s.teachers, { name: 'Prof. Fernanda (EdF/Arte)', email: 'fernanda@escola.mg.gov.br', max_weekly: 24 });
        const tJul = add(s.teachers, { name: 'Prof. Juliana (Integradoras)', email: 'juliana@escola.mg.gov.br', max_weekly: 24 });

        const rLabCie = add(s.rooms, { name: 'Lab. Ciências', room_type: 'Laboratório de Ciências', capacity: 35 });
        const rQuadra = add(s.rooms, { name: 'Quadra Poliesportiva', room_type: 'Quadra', capacity: 45 });

        const loadsFund = [
          [subPor, tCar, 6, null],
          [subMat, tAna, 6, null],
          [subCie, tRob, 4, rLabCie],
          [subHis, tMar, 3, null],
          [subGeo, tMar, 3, null],
          [subIng, tCar, 2, null],
          [subArt, tFer, 2, null],
          [subEdF, tFer, 3, rQuadra],
          [subRel, tMar, 1, null],
          [subEst, tJul, 5, null],
          [subPrat, tRob, 4, rLabCie],
          [subNiv, tJul, 4, null],
          [subEle, tJul, 2, null]
        ];

        for (const cid of [c1, c2]) {
          for (const [subject_id, teacher_id, lessons_per_week, room_id] of loadsFund) {
            add(s.requirements, { class_id: cid, subject_id, teacher_id, lessons_per_week, room_id });
          }
        }

        saveLocal(s);
        return { ok: true, message: 'Exemplo Integral Apenas Fundamental (EFTI · 9 aulas/dia · 45 aulas/sem) carregado! Clique em "Gerar horários".' };
      }

      const c1 = add(s.classes, { name: '1º EMTI A', level: 'Ensino Médio', year: '2026', shift: 'Integral' });
      const c2 = add(s.classes, { name: '2º EMTI A', level: 'Ensino Médio', year: '2026', shift: 'Integral' });

      // 45 aulas/semana (9 módulos-aula/dia · 50 min · Resolução SEE-MG EMTI Profissional)
      const subPor = add(s.subjects, { name: 'Língua Portuguesa', area: 'Linguagens', category: 'BNCC', room_type: '' });
      const subMat = add(s.subjects, { name: 'Matemática', area: 'Matemática', category: 'BNCC', room_type: '' });
      const subIng = add(s.subjects, { name: 'Língua Inglesa', area: 'Linguagens', category: 'BNCC', room_type: '' });
      const subArt = add(s.subjects, { name: 'Arte', area: 'Linguagens', category: 'BNCC', room_type: '' });
      const subEdF = add(s.subjects, { name: 'Educação Física', area: 'Linguagens', category: 'BNCC', room_type: 'Quadra' });
      const subHis = add(s.subjects, { name: 'História', area: 'Ciências Humanas', category: 'BNCC', room_type: '' });
      const subGeo = add(s.subjects, { name: 'Geografia', area: 'Ciências Humanas', category: 'BNCC', room_type: '' });
      const subFil = add(s.subjects, { name: 'Filosofia / Sociologia', area: 'Ciências Humanas', category: 'BNCC', room_type: '' });
      const subBio = add(s.subjects, { name: 'Biologia', area: 'Ciências da Natureza', category: 'BNCC', room_type: 'Laboratório de Ciências' });
      const subFis = add(s.subjects, { name: 'Física', area: 'Ciências da Natureza', category: 'BNCC', room_type: 'Laboratório de Ciências' });
      const subQui = add(s.subjects, { name: 'Química', area: 'Ciências da Natureza', category: 'BNCC', room_type: 'Laboratório de Ciências' });
      const subDev = add(s.subjects, { name: 'Desenvolvimento de Sistemas', area: 'Formação Técnica SEE-MG', category: 'Técnico SEE-MG', room_type: 'Laboratório de Informática', allow_double: true });
      const subBd = add(s.subjects, { name: 'Banco de Dados', area: 'Formação Técnica SEE-MG', category: 'Técnico SEE-MG', room_type: 'Laboratório de Informática', allow_double: true });
      const subEst = add(s.subjects, { name: 'Estudos Orientados', area: 'Atividades Integradoras', category: 'Atividades Integradoras', room_type: '' });
      const subPv = add(s.subjects, { name: 'Projeto de Vida', area: 'Itinerário Formativo', category: 'Itinerário Formativo', room_type: '' });
      const subEle = add(s.subjects, { name: 'Eletivas', area: 'Itinerário Formativo', category: 'Eletiva', room_type: '' });

      const tAna = add(s.teachers, { name: 'Prof. Ana Paula (Mat)', email: 'ana@escola.mg.gov.br', max_weekly: 24 });
      const tCar = add(s.teachers, { name: 'Prof. Carlos (Port/Ing)', email: 'carlos@escola.mg.gov.br', max_weekly: 24 });
      const tMar = add(s.teachers, { name: 'Prof. Mariana (Hum)', email: 'mariana@escola.mg.gov.br', max_weekly: 24 });
      const tRob = add(s.teachers, { name: 'Prof. Roberto (Bio/Qui)', email: 'roberto@escola.mg.gov.br', max_weekly: 24 });
      const tFer = add(s.teachers, { name: 'Prof. Fernanda (Fis/EdF)', email: 'fernanda@escola.mg.gov.br', max_weekly: 24 });
      const tLuc = add(s.teachers, { name: 'Prof. Lucas (Técnico TI)', email: 'lucas@escola.mg.gov.br', max_weekly: 24 });
      const tJul = add(s.teachers, { name: 'Prof. Juliana (Integradoras)', email: 'juliana@escola.mg.gov.br', max_weekly: 24 });

      const rLabInf = add(s.rooms, { name: 'Lab. Informática 1', room_type: 'Laboratório de Informática', capacity: 35 });
      const rLabCie = add(s.rooms, { name: 'Lab. Ciências', room_type: 'Laboratório de Ciências', capacity: 35 });
      const rQuadra = add(s.rooms, { name: 'Quadra Poliesportiva', room_type: 'Quadra', capacity: 45 });

      const templateLoads = [
        // FGB / BNCC (29 aulas)
        [subPor, tCar, 5, null],
        [subMat, tAna, 5, null],
        [subIng, tCar, 2, null],
        [subArt, tJul, 1, null],
        [subEdF, tFer, 2, rQuadra],
        [subHis, tMar, 2, null],
        [subGeo, tMar, 2, null],
        [subFil, tMar, 2, null],
        [subBio, tRob, 3, rLabCie],
        [subFis, tFer, 3, null],
        [subQui, tRob, 2, rLabCie],
        // Formação Técnica SEE-MG (8 aulas em blocos geminados)
        [subDev, tLuc, 4, rLabInf],
        [subBd, tLuc, 4, rLabInf],
        // Atividades Integradoras & Itinerário (8 aulas) => Total: 45 aulas/sem
        [subEst, tJul, 4, null],
        [subPv, tJul, 2, null],
        [subEle, tJul, 2, null]
      ];

      for (const cid of [c1, c2]) {
        for (const [subject_id, teacher_id, lessons_per_week, room_id] of templateLoads) {
          add(s.requirements, { class_id: cid, subject_id, teacher_id, lessons_per_week, room_id });
        }
      }

      saveLocal(s);
      return { ok: true, message: 'Exemplo EMTI Tempo Integral SEE-MG (9 aulas/dia · 45 aulas/sem) carregado! Clique em "Gerar horários".' };
    },

    clearAll() {
      saveLocal(createEmptyState());
      return { ok: true };
    }
  };

  global.HIEStore = Store;
})(window);
