/**
 * HIE — Motor de Otimização de Horários (Client-Side)
 * Compatível com Ensino Regular e Tempo Integral SEE-MG (EMTI / EFTI — Resoluções SEE nº 5.314/2026 e 5.327/2026):
 *  - Períodos diários configuráveis por turno (ex.: Regular 6 aulas/dia, Integral 9 ou 7 aulas/dia = 45 ou 35 aulas/sem)
 *  - Mapeamento físico de turnos: Integral (antes do almoço -> Manhã; após o almoço -> Tarde)
 *  - Pausas completas no Integral: 1º Intervalo, Almoço Pedagógico e 2º Intervalo
 *  - Blocos geminados do Técnico SEE-MG nunca atravessam o horário de almoço
 *  - Priorização BNCC/FGB na manhã, minimização de janelas docentes e preservação de aulas travadas
 */
(function (global) {
  'use strict';

  const NUM_BANDS = 3; // 0 = Manhã, 1 = Tarde, 2 = Noite

  function getShiftPeriods(settings, shift, level) {
    const fallback = Math.max(1, Math.min(12, Number(settings?.periods_per_day) || 6));
    const sp = settings?.shift_periods;
    let count = fallback;
    if (sp && typeof sp === 'object' && sp[shift] != null) {
      count = Math.max(1, Math.min(12, Number(sp[shift]) || fallback));
    } else if (shift === 'Integral') {
      count = 9;
    } else if (shift === 'Noite') {
      count = 4;
    }
    // Regra SEE-MG: Ensino Fundamental Regular (Manhã/Tarde) opera com 5 módulos-aula/dia (25/sem)
    const strict = settings?.see_mg_strict !== false;
    if (strict && level === 'Ensino Fundamental' && (shift === 'Manhã' || shift === 'Tarde')) {
      return Math.min(count, 5);
    }
    return count;
  }

  function getMaxPeriods(settings, classes) {
    let maxP = Math.max(1, Math.min(12, Number(settings?.periods_per_day) || 6));
    const sp = settings?.shift_periods;
    if (sp && typeof sp === 'object') {
      for (const v of Object.values(sp)) {
        const n = Number(v);
        if (n > maxP && n <= 12) maxP = n;
      }
    }
    if (Array.isArray(classes)) {
      for (const c of classes) {
        const p = getShiftPeriods(settings, c.shift || 'Manhã', c.level);
        if (p > maxP) maxP = p;
      }
    }
    return maxP;
  }

  function getIntegralLunchAfter(settings, integralPeriods) {
    const np = integralPeriods || getShiftPeriods(settings, 'Integral');
    const bell = settings?.bell_schedule || {};
    const raw = bell.integral_lunch_after != null ? Number(bell.integral_lunch_after) : np >= 8 ? 5 : Math.ceil(np / 2);
    return Math.max(1, Math.min(np - 1, raw));
  }

  /**
   * Mapeia (turno, aula p) para a faixa física (banda 0=Manhã, 1=Tarde, 2=Noite) e índice de aula na banda.
   * No Integral SEE-MG: aulas antes do almoço ocupam a faixa Manhã; aulas após o almoço ocupam a faixa Tarde.
   */
  function mapToPhysicalSlot(settings, shift, period) {
    if (shift === 'Manhã') return { band: 0, bandPeriod: period };
    if (shift === 'Tarde') return { band: 1, bandPeriod: period };
    if (shift === 'Noite') return { band: 2, bandPeriod: period };
    if (shift === 'Integral') {
      const npInt = getShiftPeriods(settings, 'Integral');
      const lunchAfter = getIntegralLunchAfter(settings, npInt);
      if (period < lunchAfter) {
        return { band: 0, bandPeriod: period };
      }
      return { band: 1, bandPeriod: period - lunchAfter };
    }
    return { band: 0, bandPeriod: period };
  }

  function physicalSlotsCollide(settings, shiftA, periodA, shiftB, periodB) {
    const a = mapToPhysicalSlot(settings, shiftA, periodA);
    const b = mapToPhysicalSlot(settings, shiftB, periodB);
    return a.band === b.band && a.bandPeriod === b.bandPeriod;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * Calcula os horários reais (ex.: 07:00–07:50) e as pausas (Intervalo(s) + Almoço no Integral SEE-MG).
   */
  function getPeriodTimes(settings, shift, periodsCount) {
    const np = Math.max(1, Math.min(12, Number(periodsCount || getShiftPeriods(settings, shift)) || 6));
    const bell = settings?.bell_schedule || {};
    const starts = {
      'Manhã': bell.start_Manhã || '07:00',
      'Tarde': bell.start_Tarde || '13:00',
      'Noite': bell.start_Noite || '19:00',
      'Integral': bell.start_Integral || '07:00'
    };
    const startStr = starts[shift] || starts['Manhã'];
    const match = String(startStr).match(/^(\d{1,2}):(\d{2})$/);
    let mins = match ? Number(match[1]) * 60 + Number(match[2]) : 7 * 60;
    const lessonMin =
      shift === 'Noite'
        ? Math.max(30, Math.min(60, Number(bell.lesson_minutes_Noite) || Number(bell.lesson_minutes) || 50))
        : Math.max(20, Math.min(120, Number(bell.lesson_minutes) || 50));

    const fmt = (m) => {
      const hh = String(Math.floor(m / 60) % 24).padStart(2, '0');
      const mm = String(m % 60).padStart(2, '0');
      return `${hh}:${mm}`;
    };

    // Map of period index (before which a pause occurs) -> pause definition
    const pauseBefore = new Map();
    if (shift === 'Integral') {
      const b1After = Math.max(0, Math.min(np - 1, Number(bell.integral_break1_after ?? 3)));
      const b1Min = Math.max(0, Math.min(60, Number(bell.integral_break1_minutes ?? 15)));
      const lunchAfter = getIntegralLunchAfter(settings, np);
      const lunchMin = Math.max(0, Math.min(120, Number(bell.integral_lunch_minutes ?? 70)));
      const b2After = Math.max(0, Math.min(np - 1, Number(bell.integral_break2_after ?? (np >= 8 ? 7 : 0))));
      const b2Min = Math.max(0, Math.min(60, Number(bell.integral_break2_minutes ?? 15)));

      if (b1After > 0 && b1Min > 0 && b1After !== lunchAfter) {
        pauseBefore.set(b1After, { type: 'break', title: '1º Intervalo (Manhã)', minutes: b1Min });
      }
      if (lunchAfter > 0 && lunchMin > 0) {
        pauseBefore.set(lunchAfter, { type: 'lunch', title: 'Almoço / Intervalo Pedagógico (SEE-MG)', minutes: lunchMin });
      }
      if (b2After > lunchAfter && b2After < np && b2Min > 0) {
        pauseBefore.set(b2After, { type: 'break', title: '2º Intervalo (Tarde)', minutes: b2Min });
      }
    } else if (shift === 'Noite') {
      const nBreakAfter = Math.max(0, Math.min(np - 1, Number(bell.night_break_after ?? 2)));
      const nBreakMin = Math.max(0, Math.min(30, Number(bell.night_break_minutes ?? 15)));
      if (nBreakAfter > 0 && nBreakMin > 0) {
        pauseBefore.set(nBreakAfter, { type: 'break', title: 'Intervalo Noturno', minutes: nBreakMin });
      }
    } else {
      const breakAfter = Math.max(0, Math.min(np - 1, Number(bell.break_after ?? 3)));
      const breakMin = Math.max(0, Math.min(90, Number(bell.break_minutes ?? 20)));
      if (breakAfter > 0 && breakMin > 0) {
        pauseBefore.set(breakAfter, { type: 'break', title: 'Intervalo / Recreio', minutes: breakMin });
      }
    }

    const periods = [];
    const breaks = [];
    for (let p = 0; p < np; p++) {
      if (pauseBefore.has(p)) {
        const info = pauseBefore.get(p);
        const bStart = mins;
        const bEnd = mins + info.minutes;
        breaks.push({
          afterPeriod: p - 1,
          type: info.type,
          title: info.title,
          label: `${fmt(bStart)}–${fmt(bEnd)}`,
          minutes: info.minutes
        });
        mins = bEnd;
      }
      const pStart = mins;
      const pEnd = mins + lessonMin;
      periods.push({
        period: p,
        start: fmt(pStart),
        end: fmt(pEnd),
        label: `${fmt(pStart)}–${fmt(pEnd)}`
      });
      mins = pEnd;
    }

    return { periods, breaks, breakSlot: breaks[0] || null };
  }

  /**
   * Calcula métricas de janelas (horários vagos entre primeira e última aula do dia por faixa física)
   * e distribuição docente para uma grade existente.
   */
  function computeTeacherAnalytics(data) {
    const settings = data.settings || { days_per_week: 5, periods_per_day: 6 };
    const classById = new Map((data.classes || []).map((c) => [Number(c.id), c]));
    const timetable = data.timetable || [];

    const byTeacher = new Map();
    for (const t of data.teachers || []) {
      byTeacher.set(Number(t.id), {
        teacher_id: Number(t.id),
        teacher_name: t.name,
        max_weekly: Number(t.max_weekly) || 30,
        allocated: 0,
        gaps: 0,
        daysWorked: new Set(),
        slotsByBandDay: new Map()
      });
    }

    for (const tt of timetable) {
      const tid = Number(tt.teacher_id);
      if (!tid || !byTeacher.has(tid)) continue;
      const entry = byTeacher.get(tid);
      const cls = classById.get(Number(tt.class_id));
      const shift = cls ? cls.shift || 'Manhã' : 'Manhã';
      const phys = mapToPhysicalSlot(settings, shift, Number(tt.period));
      entry.allocated++;
      entry.daysWorked.add(tt.day);
      const key = `${phys.band}_${tt.day}`;
      if (!entry.slotsByBandDay.has(key)) entry.slotsByBandDay.set(key, []);
      entry.slotsByBandDay.get(key).push(phys.bandPeriod);
    }

    let totalGaps = 0;
    const rows = [];
    for (const entry of byTeacher.values()) {
      let gaps = 0;
      for (const periods of entry.slotsByBandDay.values()) {
        if (periods.length < 2) continue;
        const unique = [...new Set(periods)].sort((a, b) => a - b);
        const span = unique[unique.length - 1] - unique[0] + 1;
        gaps += Math.max(0, span - unique.length);
      }
      entry.gaps = gaps;
      totalGaps += gaps;
      rows.push({
        teacher_id: entry.teacher_id,
        teacher_name: entry.teacher_name,
        max_weekly: entry.max_weekly,
        allocated: entry.allocated,
        gaps,
        daysWorked: entry.daysWorked.size
      });
    }

    return { totalGaps, teachers: rows };
  }

  /**
   * Diagnóstico completo pré-geração (respeita períodos por turno, incluindo Integral 45/35 aulas SEE-MG).
   */
  function diagnoseData(data) {
    const settings = data.settings || { days_per_week: 5, periods_per_day: 6 };
    const nd = Math.max(1, Math.min(6, Number(settings.days_per_week) || 5));

    const classes = data.classes || [];
    const subjects = data.subjects || [];
    const teachers = data.teachers || [];
    const rooms = data.rooms || [];
    const reqs = data.requirements || [];
    const availMap = data.availability || {};

    const classById = new Map(classes.map((c) => [Number(c.id), c]));
    const subjectById = new Map(subjects.map((s) => [Number(s.id), s]));
    const teacherById = new Map(teachers.map((t) => [Number(t.id), t]));
    const roomById = new Map(rooms.map((r) => [Number(r.id), r]));

    const issues = [];

    if (!classes.length) {
      issues.push({ severity: 'error', tab: 'classes', message: 'Cadastre ao menos uma turma.' });
    }
    if (!reqs.length) {
      issues.push({ severity: 'error', tab: 'loads', message: 'Cadastre as cargas horárias das disciplinas.' });
    }

    const shiftRules = settings.shift_rules || {};
    if (global.HIEStore && typeof global.HIEStore.validateClassShift === 'function') {
      for (const c of classes) {
        const shiftErr = global.HIEStore.validateClassShift(c.level, c.shift, shiftRules);
        if (shiftErr) {
          issues.push({ severity: 'error', tab: 'classes', message: `Turma ${c.name}: ${shiftErr}` });
        }
      }
    }

    const teacherLoad = new Map();
    const teacherShiftLoad = new Map(); // `${tid}_${shift}` -> load
    const classLoad = new Map();
    const roomShiftLoad = new Map(); // `${rid}_${shift}` -> load
    let missingTeacherCount = 0;

    for (const r of reqs) {
      const cid = Number(r.class_id);
      const sid = Number(r.subject_id);
      const tid = r.teacher_id ? Number(r.teacher_id) : null;
      const rid = r.room_id ? Number(r.room_id) : null;
      const lessonsPerWeek = Number(r.lessons_per_week) || 0;

      const cls = classById.get(cid);
      const subj = subjectById.get(sid);
      if (!cls || !subj) continue;

      const classNp = getShiftPeriods(settings, cls.shift || 'Manhã', cls.level);
      const classTotalSlots = nd * classNp;

      if (!tid || !teacherById.has(tid)) {
        missingTeacherCount++;
        issues.push({
          severity: 'error',
          tab: 'loads',
          message: `Defina um professor para ${subj.name} — ${cls.name}.`
        });
        continue;
      }
      if (lessonsPerWeek < 1) {
        issues.push({
          severity: 'error',
          tab: 'loads',
          message: `Carga inválida para ${subj.name} — ${cls.name}.`
        });
        continue;
      }
      if (lessonsPerWeek > classTotalSlots) {
        issues.push({
          severity: 'error',
          tab: 'loads',
          message: `${cls.name}: ${subj.name} excede o total de ${classTotalSlots} períodos semanais do turno ${cls.shift}.`
        });
      }

      const sh = cls.shift || 'Manhã';
      teacherLoad.set(tid, (teacherLoad.get(tid) || 0) + lessonsPerWeek);
      teacherShiftLoad.set(`${tid}_${sh}`, (teacherShiftLoad.get(`${tid}_${sh}`) || 0) + lessonsPerWeek);
      classLoad.set(cid, (classLoad.get(cid) || 0) + lessonsPerWeek);
      if (rid) {
        roomShiftLoad.set(`${rid}_${sh}`, (roomShiftLoad.get(`${rid}_${sh}`) || 0) + lessonsPerWeek);
      }
    }

    for (const [tid, load] of teacherLoad.entries()) {
      const t = teacherById.get(tid);
      const maxWeekly = Number(t.max_weekly) || 16;
      if (load > maxWeekly) {
        issues.push({
          severity: 'error',
          tab: 'teachers',
          message: `Carga atribuída a ${t.name} (${load} aulas) excede o limite semanal (${maxWeekly}).`
        });
      }
      if (settings.see_mg_strict !== false && load > 32) {
        issues.push({
          severity: 'warn',
          tab: 'teachers',
          message: `${t.name}: ${load} aulas/sem excede o teto de referência SEE-MG de 32 aulas de regência (2 cargos PEB · Lei 20.592/2012).`
        });
      }

      // Verificar disponibilidade por turno em que o professor atua
      for (const sh of ['Manhã', 'Tarde', 'Noite', 'Integral']) {
        const sLoad = teacherShiftLoad.get(`${tid}_${sh}`) || 0;
        if (!sLoad) continue;
        const shNp = getShiftPeriods(settings, sh);
        let availSlots = 0;
        for (let d = 0; d < nd; d++) {
          for (let p = 0; p < shNp; p++) {
            if (availMap[`${tid}_${d}_${p}`] !== 0) availSlots++;
          }
        }
        if (sLoad > availSlots) {
          issues.push({
            severity: 'error',
            tab: 'teachers',
            message: `${t.name} possui ${sLoad} aulas no turno ${sh}, mas apenas ${availSlots} períodos disponíveis.`
          });
        }
      }
    }

    for (const [cid, load] of classLoad.entries()) {
      const c = classById.get(cid);
      const shNp = getShiftPeriods(settings, c.shift || 'Manhã', c.level);
      const totalSlots = nd * shNp;
      if (load > totalSlots) {
        issues.push({
          severity: 'error',
          tab: 'loads',
          message: `${c.name} (${c.shift}): carga semanal de ${load} aulas supera os ${totalSlots} horários disponíveis (${shNp} aulas/dia).`
        });
      } else if (load < totalSlots) {
        issues.push({
          severity: 'warn',
          tab: 'loads',
          message: `${c.name} (${c.shift}): ${load}/${totalSlots} aulas planejadas (${totalSlots - load} horário${totalSlots - load === 1 ? '' : 's'} vago${totalSlots - load === 1 ? '' : 's'}).`
        });
      }
    }

    for (const [rKey, load] of roomShiftLoad.entries()) {
      const [ridStr, sh] = rKey.split('_');
      const shNp = getShiftPeriods(settings, sh);
      const totalSlots = nd * shNp;
      if (load > totalSlots) {
        const rm = roomById.get(Number(ridStr));
        issues.push({
          severity: 'error',
          tab: 'rooms',
          message: `Sala ${rm ? rm.name : ridStr} (${sh}): ${load} aulas atribuídas superam os ${totalSlots} horários semanais.`
        });
      }
    }

    const errors = issues.filter((x) => x.severity === 'error');
    const warnings = issues.filter((x) => x.severity === 'warn');
    return {
      ready: errors.length === 0,
      errors,
      warnings,
      issues,
      missingTeacherCount
    };
  }

  /**
   * Valida se mover/trocar uma aula na grade gera algum conflito obrigatório (multi-turno + Integral).
   */
  function validateMoveOrSwap(data, classId, fromDay, fromPeriod, toDay, toPeriod) {
    const cid = Number(classId);
    const fd = Number(fromDay);
    const fp = Number(fromPeriod);
    const td = Number(toDay);
    const tp = Number(toPeriod);

    if (fd === td && fp === tp) return { ok: true, noop: true };

    const settings = data.settings || { days_per_week: 5, periods_per_day: 6 };
    const nd = Math.max(1, Math.min(6, Number(settings.days_per_week) || 5));
    const timetable = data.timetable || [];
    const classes = data.classes || [];
    const availMap = data.availability || {};
    const classById = new Map(classes.map((c) => [Number(c.id), c]));

    const cls = classById.get(cid);
    const shift = cls ? cls.shift || 'Manhã' : 'Manhã';
    const classNp = getShiftPeriods(settings, shift, cls?.level);
    if (td < 0 || td >= nd || tp < 0 || tp >= classNp) {
      return { ok: false, reason: 'Horário de destino fora da grade configurada para este turno.' };
    }

    const src = timetable.find((x) => Number(x.class_id) === cid && x.day === fd && x.period === fp);
    if (!src) return { ok: false, reason: 'Nenhuma aula encontrada na célula de origem.' };
    if (src.locked) return { ok: false, reason: 'Esta aula está travada. Destrave-a antes de mover.' };

    const dst = timetable.find((x) => Number(x.class_id) === cid && x.day === td && x.period === tp) || null;
    if (dst && dst.locked) {
      return { ok: false, reason: 'A aula do horário de destino está travada. Destrave-a antes de trocar.' };
    }

    const checkPlacement = (lesson, targetDay, targetPeriod, ignoreLesson) => {
      if (!lesson) return null;
      const tid = lesson.teacher_id ? Number(lesson.teacher_id) : null;
      const rid = lesson.room_id ? Number(lesson.room_id) : null;

      if (tid && availMap[`${tid}_${targetDay}_${targetPeriod}`] === 0) {
        return `${lesson.teacher_name || 'Professor'} está indisponível neste dia/horário.`;
      }

      for (const other of timetable) {
        if (other === lesson || other === ignoreLesson) continue;
        if (other.day !== targetDay) continue;
        const otherCls = classById.get(Number(other.class_id));
        const otherShift = otherCls ? otherCls.shift || 'Manhã' : 'Manhã';
        if (!physicalSlotsCollide(settings, shift, targetPeriod, otherShift, Number(other.period))) continue;

        if (tid && Number(other.teacher_id) === tid) {
          return `Conflito de professor: ${lesson.teacher_name || 'Professor'} já leciona em ${other.class_name} (${otherShift}) neste horário.`;
        }
        if (rid && Number(other.room_id) === rid) {
          return `Conflito de sala: ${lesson.room_name || 'Sala'} já está ocupada por ${other.class_name} (${otherShift}) neste horário.`;
        }
      }
      return null;
    };

    const errSrc = checkPlacement(src, td, tp, dst);
    if (errSrc) return { ok: false, reason: errSrc };

    if (dst) {
      const errDst = checkPlacement(dst, fd, fp, src);
      if (errDst) return { ok: false, reason: `Na troca: ${errDst}` };
    }

    return { ok: true, isSwap: Boolean(dst) };
  }

  function buildSchedule(data) {
    const startTime = performance.now();
    const settings = data.settings || { days_per_week: 5, periods_per_day: 6 };
    const nd = Math.max(1, Math.min(6, Number(settings.days_per_week) || 5));

    const diag = diagnoseData(data);
    if (!diag.ready) {
      return { ok: false, schedule: [], errors: diag.errors.map((e) => e.message) };
    }

    const classes = data.classes || [];
    const subjects = data.subjects || [];
    const teachers = data.teachers || [];
    const rooms = data.rooms || [];
    const reqs = data.requirements || [];
    const availMap = data.availability || {};
    const existingTimetable = data.timetable || [];

    const maxNp = getMaxPeriods(settings, classes);
    const maxSlots = nd * maxNp;

    const classById = new Map(classes.map((c) => [Number(c.id), c]));
    const subjectById = new Map(subjects.map((s) => [Number(s.id), s]));
    const teacherById = new Map(teachers.map((t) => [Number(t.id), t]));
    const roomById = new Map(rooms.map((r) => [Number(r.id), r]));

    const classIdxMap = new Map(classes.map((c, i) => [Number(c.id), i]));
    const subjectIdxMap = new Map(subjects.map((s, i) => [Number(s.id), i]));
    const teacherIdxMap = new Map(teachers.map((t, i) => [Number(t.id), i]));
    const roomIdxMap = new Map(rooms.map((r, i) => [Number(r.id), i]));

    const numClasses = classes.length;
    const numSubjects = subjects.length;
    const numTeachers = teachers.length;
    const numRooms = rooms.length;

    const teacherAvail = new Uint8Array(numTeachers * maxSlots);
    for (let ti = 0; ti < numTeachers; ti++) {
      const tid = Number(teachers[ti].id);
      for (let d = 0; d < nd; d++) {
        for (let p = 0; p < maxNp; p++) {
          const isAvail = availMap[`${tid}_${d}_${p}`] === 0 ? 0 : 1;
          teacherAvail[ti * maxSlots + (d * maxNp + p)] = isAvail;
        }
      }
    }

    const priorityRules = {
      bncc_first_periods: settings.priority_rules?.bncc_first_periods !== false,
      tech_double_blocks: settings.priority_rules?.tech_double_blocks !== false,
      avoid_bncc_consecutive: settings.priority_rules?.avoid_bncc_consecutive !== false,
      minimize_teacher_gaps: settings.priority_rules?.minimize_teacher_gaps !== false
    };

    const lockedByReqKey = new Map();
    for (const tt of existingTimetable) {
      if (!tt.locked) continue;
      const cls = classById.get(Number(tt.class_id));
      if (!cls) continue;
      const classNp = getShiftPeriods(settings, cls.shift || 'Manhã', cls.level);
      if (tt.day < 0 || tt.day >= nd || tt.period < 0 || tt.period >= classNp) continue;
      const key = `${Number(tt.class_id)}_${Number(tt.subject_id)}`;
      if (!lockedByReqKey.has(key)) lockedByReqKey.set(key, []);
      lockedByReqKey.get(key).push({ day: Number(tt.day), period: Number(tt.period) });
    }

    const lockedLessons = [];
    const baseLessons = [];
    const lockErrors = [];

    for (const r of reqs) {
      const cid = Number(r.class_id);
      const sid = Number(r.subject_id);
      const tid = Number(r.teacher_id);
      const rid = r.room_id ? Number(r.room_id) : null;
      const cls = classById.get(cid);
      const subj = subjectById.get(sid);
      const tch = teacherById.get(tid);
      const rm = rid ? roomById.get(rid) : null;
      if (!cls || !subj || !tch) continue;

      const shift = cls.shift || 'Manhã';
      const classNp = getShiftPeriods(settings, shift, cls.level);
      const lunchAfter = shift === 'Integral' ? getIntegralLunchAfter(settings, classNp) : -1;
      const primeCutoff = shift === 'Integral' ? lunchAfter : Math.ceil(classNp / 2);

      const cIdx = classIdxMap.get(cid);
      const sIdx = subjectIdxMap.get(sid);
      const tIdx = teacherIdxMap.get(tid);
      const rIdx = rid !== null && roomIdxMap.has(rid) ? roomIdxMap.get(rid) : -1;

      const cat = subj.category || 'BNCC';
      const isBncc = cat === 'BNCC' || cat === 'Formação Geral Básica';
      const isTech = cat === 'Técnico SEE-MG' || cat === 'Curso Técnico';
      const isIntegradora = cat === 'Atividades Integradoras';
      const allowDouble = Boolean(subj.allow_double) || (priorityRules.tech_double_blocks && isTech);
      const priorityTier = isTech ? 0 : isBncc ? 1 : isIntegradora ? 2 : 3;

      const reqKey = `${cid}_${sid}`;
      const pinned = (lockedByReqKey.get(reqKey) || []).slice(0, Number(r.lessons_per_week));
      let unitCounter = 0;

      const makeLesson = (locked, pin) => ({
        class_id: cid,
        class_name: cls.name,
        shift,
        classNp,
        lunchAfter,
        primeCutoff,
        subject_id: sid,
        subject_name: subj.name,
        subject_category: cat,
        teacher_id: tid,
        teacher_name: tch.name,
        room_id: rid,
        room_name: rm ? rm.name : null,
        isBncc,
        isTech,
        isIntegradora,
        allowDouble,
        priorityTier,
        cIdx,
        sIdx,
        tIdx,
        rIdx,
        locked,
        fixedDay: pin ? pin.day : -1,
        fixedPeriod: pin ? pin.period : -1,
        fixedSlot: pin ? pin.day * maxNp + pin.period : -1,
        unit: unitCounter++
      });

      for (const pin of pinned) {
        const slot = pin.day * maxNp + pin.period;
        if (!teacherAvail[tIdx * maxSlots + slot]) {
          lockErrors.push(`Aula travada inválida: ${tch.name} está indisponível em ${cls.name} (${subj.name}).`);
        }
        lockedLessons.push(makeLesson(true, pin));
      }

      const remainingCount = Number(r.lessons_per_week) - pinned.length;
      for (let u = 0; u < remainingCount; u++) {
        baseLessons.push(makeLesson(false, null));
      }
    }

    if (lockErrors.length) {
      return { ok: false, schedule: [], errors: lockErrors };
    }

    const MAX_ATTEMPTS = 8;
    const NODE_LIMIT = 100000;
    let bestSchedule = null;
    let bestMetrics = null;
    let bestScore = Infinity;
    let attemptsRun = 0;

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      attemptsRun++;
      const rng = mulberry32(17 + attempt * 1013);
      const result = solveOnce({
        settings,
        lessons: baseLessons,
        lockedLessons,
        nd,
        maxNp,
        maxSlots,
        numClasses,
        numSubjects,
        numTeachers,
        numRooms,
        teacherAvail,
        priorityRules,
        nodeLimit: NODE_LIMIT,
        rng
      });

      if (result && result.lockConflict) {
        return { ok: false, schedule: [], errors: [result.lockConflict] };
      }

      if (result && result.score < bestScore) {
        bestScore = result.score;
        bestSchedule = result.schedule;
        bestMetrics = {
          totalLessons: result.schedule.length,
          consecutivePairs: result.consecutivePairs,
          bnccPrimePct: result.bnccPrimePct,
          techDoubleBlocks: result.techDoubleBlocks,
          teacherGaps: result.teacherGaps,
          refinedSwaps: result.refinedSwaps || 0,
          lockedCount: lockedLessons.length,
          score: result.score
        };
        if (bestScore <= 0) break;
      }
    }

    const durationMs = Math.round(performance.now() - startTime);

    if (!bestSchedule) {
      return {
        ok: false,
        schedule: [],
        errors: [
          'Não foi possível encontrar uma grade completa com as restrições atuais. Revise aulas travadas, disponibilidade docente, professores, salas e cargas horárias.'
        ]
      };
    }

    bestSchedule.sort((a, b) => {
      if (a.class_name !== b.class_name) return a.class_name.localeCompare(b.class_name, 'pt-BR');
      if (a.day !== b.day) return a.day - b.day;
      return a.period - b.period;
    });

    return {
      ok: true,
      schedule: bestSchedule,
      errors: [],
      metrics: {
        ...bestMetrics,
        attempts: attemptsRun,
        durationMs
      }
    };
  }

  function solveOnce(ctx) {
    const {
      settings,
      lessons,
      lockedLessons,
      nd,
      maxNp,
      maxSlots,
      numClasses,
      numSubjects,
      numTeachers,
      numRooms,
      teacherAvail,
      priorityRules,
      nodeLimit,
      rng
    } = ctx;

    const n = lessons.length;
    const bandStride = NUM_BANDS * maxSlots;

    const usedClass = new Uint8Array(numClasses * maxSlots);
    const usedTeacherBand = new Uint8Array(numTeachers * bandStride);
    const usedRoomBand = new Uint8Array(Math.max(1, numRooms) * bandStride);

    const classDayCount = new Uint8Array(numClasses * nd);
    const classSubjDayCount = new Uint8Array(numClasses * numSubjects * nd);
    const classSubjSlot = new Uint8Array(numClasses * numSubjects * maxSlots);

    const physIndex = (shift, d, p) => {
      const phys = mapToPhysicalSlot(settings, shift, p);
      return phys.band * maxSlots + d * maxNp + phys.bandPeriod;
    };

    // Pre-place locked lessons
    for (const L of lockedLessons) {
      const slot = L.fixedSlot;
      const d = L.fixedDay;
      const p = L.fixedPeriod;
      const cBase = L.cIdx * maxSlots;
      const pIdx = physIndex(L.shift, d, p);

      if (usedClass[cBase + slot]) {
        return { lockConflict: `Conflito entre aulas travadas na turma ${L.class_name}.` };
      }
      if (usedTeacherBand[L.tIdx * bandStride + pIdx]) {
        return { lockConflict: `Conflito de professor em aulas travadas: ${L.teacher_name} (${L.shift}).` };
      }
      if (L.rIdx >= 0 && usedRoomBand[L.rIdx * bandStride + pIdx]) {
        return { lockConflict: `Conflito de sala em aulas travadas: ${L.room_name} (${L.shift}).` };
      }

      usedClass[cBase + slot] = 1;
      usedTeacherBand[L.tIdx * bandStride + pIdx] = 1;
      if (L.rIdx >= 0) usedRoomBand[L.rIdx * bandStride + pIdx] = 1;
      classDayCount[L.cIdx * nd + d]++;
      classSubjDayCount[(L.cIdx * numSubjects + L.sIdx) * nd + d]++;
      classSubjSlot[(L.cIdx * numSubjects + L.sIdx) * maxSlots + slot] = 1;
    }

    const assignedSlot = new Int16Array(n).fill(-1);
    const remaining = new Uint8Array(n).fill(1);
    let nodes = 0;

    function teacherGapDelta(tIdx, band, d, bandP) {
      const base = tIdx * bandStride + band * maxSlots + d * maxNp;
      let minP = maxNp;
      let maxP = -1;
      let count = 0;
      for (let k = 0; k < maxNp; k++) {
        if (usedTeacherBand[base + k]) {
          if (k < minP) minP = k;
          if (k > maxP) maxP = k;
          count++;
        }
      }
      if (count === 0) return 0;
      const oldGaps = maxP - minP + 1 - count;
      const newMin = bandP < minP ? bandP : minP;
      const newMax = bandP > maxP ? bandP : maxP;
      const newGaps = newMax - newMin + 1 - (count + 1);
      const diff = newGaps - oldGaps;
      if (diff < 0) return -22;
      if (diff === 0) return -8;
      return diff * 26;
    }

    function getCandidates(lessonIdx) {
      const L = lessons[lessonIdx];
      const cBase = L.cIdx * maxSlots;
      const tAvailBase = L.tIdx * maxSlots;
      const csSlotBase = (L.cIdx * numSubjects + L.sIdx) * maxSlots;
      const csDayBase = (L.cIdx * numSubjects + L.sIdx) * nd;
      const cDayBase = L.cIdx * nd;
      const classNp = L.classNp;
      const lunchAfter = L.lunchAfter;

      const out = [];
      for (let d = 0; d < nd; d++) {
        const dayOffset = d * maxNp;
        const sameDaySubj = classSubjDayCount[csDayBase + d];
        const dayLoad = classDayCount[cDayBase + d];

        for (let p = 0; p < classNp; p++) {
          const slot = dayOffset + p;
          if (usedClass[cBase + slot]) continue;
          if (!teacherAvail[tAvailBase + slot]) continue;

          const phys = mapToPhysicalSlot(settings, L.shift, p);
          const pIdx = phys.band * maxSlots + d * maxNp + phys.bandPeriod;
          if (usedTeacherBand[L.tIdx * bandStride + pIdx]) continue;
          if (L.rIdx >= 0 && usedRoomBand[L.rIdx * bandStride + pIdx]) continue;

          // Adjacência dentro do mesmo bloco (não cruza o almoço no Integral!)
          const adjPrev = p > 0 && p !== lunchAfter && classSubjSlot[csSlotBase + slot - 1];
          const adjNext = p + 1 < classNp && p + 1 !== lunchAfter && classSubjSlot[csSlotBase + slot + 1];
          const isAdjacent = adjPrev || adjNext;

          let penalty = dayLoad * 2;

          if (L.isTech && L.allowDouble && priorityRules.tech_double_blocks) {
            if (sameDaySubj === 1 && isAdjacent) {
              penalty -= 45;
            } else if (sameDaySubj >= 2) {
              penalty += 160;
            } else if (sameDaySubj === 1) {
              penalty += 25;
            }
          } else {
            penalty += sameDaySubj * 25;
            if (isAdjacent && (!L.isBncc || priorityRules.avoid_bncc_consecutive)) {
              penalty += L.isBncc ? 140 : 100;
            }
          }

          if (L.isBncc && priorityRules.bncc_first_periods && p >= L.primeCutoff) {
            penalty += (p - L.primeCutoff + 1) * 14;
          }

          // No Integral, Atividades Integradoras/Eletivas preferem o período da tarde (após o almoço)
          if (L.shift === 'Integral' && !L.isBncc && !L.isTech && lunchAfter > 0 && p < lunchAfter) {
            penalty += 12;
          }

          if (priorityRules.minimize_teacher_gaps) {
            penalty += teacherGapDelta(L.tIdx, phys.band, d, phys.bandPeriod);
          }

          out.push({ slot, d, p, pIdx, key: penalty + rng() });
        }
      }
      out.sort((a, b) => a.key - b.key);
      return out;
    }

    function dfs(placedCount) {
      nodes++;
      if (nodes > nodeLimit) return false;
      if (placedCount === n) return true;

      let bestIdx = -1;
      let bestCand = null;
      let bestLen = Infinity;
      let bestTier = Infinity;

      for (let i = 0; i < n; i++) {
        if (!remaining[i]) continue;
        const cand = getCandidates(i);
        const len = cand.length;
        if (len === 0) return false;
        const tier = lessons[i].priorityTier;
        if (len < bestLen || (len === bestLen && tier < bestTier)) {
          bestLen = len;
          bestTier = tier;
          bestIdx = i;
          bestCand = cand;
          if (len === 1 && tier === 0) break;
        }
      }

      const L = lessons[bestIdx];
      const cBase = L.cIdx * maxSlots;
      const csSlotBase = (L.cIdx * numSubjects + L.sIdx) * maxSlots;
      const csDayBase = (L.cIdx * numSubjects + L.sIdx) * nd;
      const cDayBase = L.cIdx * nd;

      remaining[bestIdx] = 0;

      for (let k = 0; k < bestCand.length; k++) {
        const { slot, d, pIdx } = bestCand[k];
        assignedSlot[bestIdx] = slot;
        usedClass[cBase + slot] = 1;
        usedTeacherBand[L.tIdx * bandStride + pIdx] = 1;
        if (L.rIdx >= 0) usedRoomBand[L.rIdx * bandStride + pIdx] = 1;
        classDayCount[cDayBase + d]++;
        classSubjDayCount[csDayBase + d]++;
        classSubjSlot[csSlotBase + slot] = 1;

        if (dfs(placedCount + 1)) return true;

        usedClass[cBase + slot] = 0;
        usedTeacherBand[L.tIdx * bandStride + pIdx] = 0;
        if (L.rIdx >= 0) usedRoomBand[L.rIdx * bandStride + pIdx] = 0;
        classDayCount[cDayBase + d]--;
        classSubjDayCount[csDayBase + d]--;
        classSubjSlot[csSlotBase + slot] = 0;
        assignedSlot[bestIdx] = -1;

        if (nodes > nodeLimit) break;
      }

      remaining[bestIdx] = 1;
      return false;
    }

    if (!dfs(0)) return null;

    // ===== Fase 2: Refinamento Avançado (Simulated Annealing Real + Rastreamento do Melhor Estado) =====
    let refinedSwaps = 0;
    if (n >= 2) {
      const slotOwner = new Int32Array(numClasses * maxSlots).fill(-1);
      for (const L of lockedLessons) {
        slotOwner[L.cIdx * maxSlots + L.fixedSlot] = -2; // travada
      }
      for (let i = 0; i < n; i++) {
        slotOwner[lessons[i].cIdx * maxSlots + assignedSlot[i]] = i;
      }

      const evalFastScore = () => {
        let sc = 0;
        for (let i = 0; i < n; i++) {
          const L = lessons[i];
          const slot = assignedSlot[i];
          const p = slot % maxNp;
          if (L.isBncc && priorityRules.bncc_first_periods && p >= L.primeCutoff) {
            sc += (p - L.primeCutoff + 1) * 14;
          }
          if (L.shift === 'Integral' && !L.isBncc && !L.isTech && L.lunchAfter > 0 && p < L.lunchAfter) {
            sc += 12;
          }
          if (p + 1 < L.classNp && p + 1 !== L.lunchAfter) {
            const csSlotBase = (L.cIdx * numSubjects + L.sIdx) * maxSlots;
            if (classSubjSlot[csSlotBase + slot + 1]) {
              if (L.isTech && L.allowDouble && priorityRules.tech_double_blocks) {
                sc -= 32;
                if (p + 2 < L.classNp && p + 2 !== L.lunchAfter && classSubjSlot[csSlotBase + slot + 2]) {
                  sc += 180;
                }
              } else if (!L.isBncc || priorityRules.avoid_bncc_consecutive) {
                sc += L.isBncc ? 140 : 100;
              }
            }
          }
        }
        // Penalidade de dispersão no mesmo dia para disciplinas não-geminadas
        for (let ci = 0; ci < numClasses; ci++) {
          for (let si = 0; si < numSubjects; si++) {
            const base = (ci * numSubjects + si) * nd;
            for (let d = 0; d < nd; d++) {
              const cnt = classSubjDayCount[base + d];
              if (cnt > 2) sc += (cnt - 2) * 55;
              else if (cnt === 2) sc += 10;
            }
          }
        }
        if (priorityRules.minimize_teacher_gaps) {
          for (let ti = 0; ti < numTeachers; ti++) {
            for (let b = 0; b < NUM_BANDS; b++) {
              for (let d = 0; d < nd; d++) {
                const base = ti * bandStride + b * maxSlots + d * maxNp;
                let minP = maxNp;
                let maxP = -1;
                let count = 0;
                for (let p = 0; p < maxNp; p++) {
                  if (usedTeacherBand[base + p]) {
                    if (p < minP) minP = p;
                    if (p > maxP) maxP = p;
                    count++;
                  }
                }
                if (count >= 2) sc += (maxP - minP + 1 - count) * 28;
              }
            }
          }
        }
        return sc;
      };

      const toggleLessonState = (idx, slot, add) => {
        const L = lessons[idx];
        const d = Math.floor(slot / maxNp);
        const p = slot % maxNp;
        const pIdx = physIndex(L.shift, d, p);
        const val = add ? 1 : 0;
        const delta = add ? 1 : -1;
        usedClass[L.cIdx * maxSlots + slot] = val;
        usedTeacherBand[L.tIdx * bandStride + pIdx] = val;
        if (L.rIdx >= 0) usedRoomBand[L.rIdx * bandStride + pIdx] = val;
        classSubjSlot[(L.cIdx * numSubjects + L.sIdx) * maxSlots + slot] = val;
        classSubjDayCount[(L.cIdx * numSubjects + L.sIdx) * nd + d] += delta;
        slotOwner[L.cIdx * maxSlots + slot] = add ? idx : -1;
      };

      const canPlaceAt = (idx, slot) => {
        const L = lessons[idx];
        const d = Math.floor(slot / maxNp);
        const p = slot % maxNp;
        if (!teacherAvail[L.tIdx * maxSlots + slot]) return false;
        const pIdx = physIndex(L.shift, d, p);
        if (usedTeacherBand[L.tIdx * bandStride + pIdx]) return false;
        if (L.rIdx >= 0 && usedRoomBand[L.rIdx * bandStride + pIdx]) return false;
        return true;
      };

      let curScore = evalFastScore();
      let bestSaScore = curScore;
      const bestAssigned = Int16Array.from(assignedSlot);
      const ITERATIONS = Math.min(2600, Math.max(600, n * 18));
      const T0 = 42;
      const TEND = 0.5;
      const cool = Math.pow(TEND / T0, 1 / Math.max(1, ITERATIONS));
      let temp = T0;

      for (let it = 0; it < ITERATIONS; it++) {
        temp *= cool;
        const idxA = Math.floor(rng() * n);
        const LA = lessons[idxA];
        const slotA = assignedSlot[idxA];
        const dB = Math.floor(rng() * nd);
        const pB = Math.floor(rng() * LA.classNp);
        const slotB = dB * maxNp + pB;
        if (slotA === slotB) continue;

        const ownerB = slotOwner[LA.cIdx * maxSlots + slotB];
        if (ownerB === -2) continue; // destino travado

        if (ownerB === -1) {
          // Movimento para célula vazia
          toggleLessonState(idxA, slotA, false);
          if (!canPlaceAt(idxA, slotB)) {
            toggleLessonState(idxA, slotA, true);
            continue;
          }
          toggleLessonState(idxA, slotB, true);
          assignedSlot[idxA] = slotB;
          const nextScore = evalFastScore();
          const delta = nextScore - curScore;
          if (delta < 0 || (temp > 0.6 && rng() < Math.exp(-delta / temp))) {
            curScore = nextScore;
            if (curScore < bestSaScore) {
              bestSaScore = curScore;
              bestAssigned.set(assignedSlot);
              refinedSwaps++;
            }
          } else {
            toggleLessonState(idxA, slotB, false);
            toggleLessonState(idxA, slotA, true);
            assignedSlot[idxA] = slotA;
          }
        } else {
          // Troca entre duas aulas destravadas da mesma turma
          const idxB = ownerB;
          toggleLessonState(idxA, slotA, false);
          toggleLessonState(idxB, slotB, false);
          if (!canPlaceAt(idxA, slotB)) {
            toggleLessonState(idxA, slotA, true);
            toggleLessonState(idxB, slotB, true);
            continue;
          }
          toggleLessonState(idxA, slotB, true);
          if (!canPlaceAt(idxB, slotA)) {
            toggleLessonState(idxA, slotB, false);
            toggleLessonState(idxA, slotA, true);
            toggleLessonState(idxB, slotB, true);
            continue;
          }
          toggleLessonState(idxB, slotA, true);
          assignedSlot[idxA] = slotB;
          assignedSlot[idxB] = slotA;
          const nextScore = evalFastScore();
          const delta = nextScore - curScore;
          if (delta < 0 || (temp > 0.6 && rng() < Math.exp(-delta / temp))) {
            curScore = nextScore;
            if (curScore < bestSaScore) {
              bestSaScore = curScore;
              bestAssigned.set(assignedSlot);
              refinedSwaps++;
            }
          } else {
            toggleLessonState(idxA, slotB, false);
            toggleLessonState(idxB, slotA, false);
            toggleLessonState(idxA, slotA, true);
            toggleLessonState(idxB, slotB, true);
            assignedSlot[idxA] = slotA;
            assignedSlot[idxB] = slotB;
          }
        }
      }

      // Restaura o melhor estado global encontrado durante o Simulated Annealing
      if (curScore > bestSaScore) {
        for (let i = 0; i < n; i++) toggleLessonState(i, assignedSlot[i], false);
        assignedSlot.set(bestAssigned);
        for (let i = 0; i < n; i++) toggleLessonState(i, assignedSlot[i], true);
      }
    }

    let consecutivePairs = 0;
    let bnccTotal = 0;
    let bnccPrime = 0;
    let techDoubleBlocks = 0;
    let score = 0;

    const mapToRecord = (L, slot, locked) => {
      const day = Math.floor(slot / maxNp);
      const period = slot % maxNp;
      if (L.isBncc) {
        bnccTotal++;
        if (period < L.primeCutoff) bnccPrime++;
        else if (priorityRules.bncc_first_periods) score += (period - L.primeCutoff + 1) * 14;
      }
      return {
        class_id: L.class_id,
        class_name: L.class_name,
        subject_id: L.subject_id,
        subject_name: L.subject_name,
        subject_category: L.subject_category,
        teacher_id: L.teacher_id,
        teacher_name: L.teacher_name,
        room_id: L.room_id,
        room_name: L.room_name,
        day,
        period,
        locked: Boolean(locked)
      };
    };

    const schedule = [
      ...lockedLessons.map((L) => mapToRecord(L, L.fixedSlot, true)),
      ...lessons.map((L, i) => mapToRecord(L, assignedSlot[i], false))
    ];

    const allPlaced = [
      ...lockedLessons.map((L) => ({ L, slot: L.fixedSlot })),
      ...lessons.map((L, i) => ({ L, slot: assignedSlot[i] }))
    ];

    for (let i = 0; i < allPlaced.length; i++) {
      const { L, slot } = allPlaced[i];
      const period = slot % maxNp;
      if (period + 1 < L.classNp && period + 1 !== L.lunchAfter) {
        const csSlotBase = (L.cIdx * numSubjects + L.sIdx) * maxSlots;
        if (classSubjSlot[csSlotBase + slot + 1]) {
          if (L.isTech && L.allowDouble && priorityRules.tech_double_blocks) {
            techDoubleBlocks++;
          } else {
            consecutivePairs++;
            score += L.isBncc ? 140 : 100;
          }
        }
      }
    }

    let teacherGaps = 0;
    for (let ti = 0; ti < numTeachers; ti++) {
      for (let b = 0; b < NUM_BANDS; b++) {
        for (let d = 0; d < nd; d++) {
          const base = ti * bandStride + b * maxSlots + d * maxNp;
          let minP = maxNp;
          let maxP = -1;
          let count = 0;
          for (let p = 0; p < maxNp; p++) {
            if (usedTeacherBand[base + p]) {
              if (p < minP) minP = p;
              if (p > maxP) maxP = p;
              count++;
            }
          }
          if (count >= 2) {
            teacherGaps += maxP - minP + 1 - count;
          }
        }
      }
    }
    if (priorityRules.minimize_teacher_gaps) {
      score += teacherGaps * 24;
    }

    const bnccPrimePct = bnccTotal ? Math.round((bnccPrime / bnccTotal) * 100) : 100;

    return {
      schedule,
      score,
      consecutivePairs,
      bnccPrimePct,
      techDoubleBlocks,
      teacherGaps,
      refinedSwaps
    };
  }

  /**
   * Mapeia todos os destinos possíveis (mover, trocar ou bloqueado com motivo)
   * ao selecionar uma aula para edição interativa na grade.
   */
  function suggestValidDestinations(data, classId, fromDay, fromPeriod) {
    const cid = Number(classId);
    const fd = Number(fromDay);
    const fp = Number(fromPeriod);
    const settings = data.settings || { days_per_week: 5, periods_per_day: 6 };
    const nd = Math.max(1, Math.min(6, Number(settings.days_per_week) || 5));
    const cls = (data.classes || []).find((c) => Number(c.id) === cid);
    const shift = cls ? cls.shift || 'Manhã' : 'Manhã';
    const classNp = getShiftPeriods(settings, shift, cls?.level);
    const timetable = data.timetable || [];

    const map = {};
    for (let d = 0; d < nd; d++) {
      for (let p = 0; p < classNp; p++) {
        const key = `${d}_${p}`;
        if (d === fd && p === fp) {
          map[key] = { status: 'origin', reason: 'Aula selecionada' };
          continue;
        }
        const check = validateMoveOrSwap(data, cid, fd, fp, d, p);
        if (check.ok) {
          const occupied = timetable.some((x) => Number(x.class_id) === cid && x.day === d && x.period === p);
          map[key] = {
            status: occupied ? 'swap' : 'move',
            reason: occupied ? 'Troca válida sem conflitos' : 'Movimento livre sem conflitos'
          };
        } else {
          map[key] = {
            status: 'blocked',
            reason: check.reason || 'Conflito de horário'
          };
        }
      }
    }
    return map;
  }

  /**
   * Calcula o Índice Executivo de Qualidade Pedagógica (0–100) com nota (A+ a D)
   * e detalhamento dos 5 pilares de excelência da grade.
   */
  function computeQualityScore(data) {
    const timetable = data?.timetable || [];
    if (!timetable.length) {
      return {
        hasSchedule: false,
        score: 0,
        grade: '—',
        label: 'Sem grade gerada',
        breakdown: []
      };
    }

    const settings = data.settings || { days_per_week: 5, periods_per_day: 6 };
    const classById = new Map((data.classes || []).map((c) => [Number(c.id), c]));
    const availMap = data.availability || {};

    // 1. Verificação de conflitos rígidos (professor, sala, indisponibilidade)
    let hardConflicts = 0;
    const seenTeacher = new Set();
    const seenRoom = new Set();
    for (const a of timetable) {
      const cls = classById.get(Number(a.class_id));
      const shift = cls ? cls.shift || 'Manhã' : 'Manhã';
      const phys = mapToPhysicalSlot(settings, shift, Number(a.period));
      if (a.teacher_id) {
        if (availMap[`${a.teacher_id}_${a.day}_${a.period}`] === 0) hardConflicts++;
        const tk = `${a.teacher_id}_${phys.band}_${a.day}_${phys.bandPeriod}`;
        if (seenTeacher.has(tk)) hardConflicts++;
        seenTeacher.add(tk);
      }
      if (a.room_id) {
        const rk = `${a.room_id}_${phys.band}_${a.day}_${phys.bandPeriod}`;
        if (seenRoom.has(rk)) hardConflicts++;
        seenRoom.add(rk);
      }
    }
    const conflictScore = Math.max(0, 100 - hardConflicts * 25);

    // 2. Aderência BNCC / FGB nos primeiros horários
    let bnccTotal = 0;
    let bnccPrime = 0;
    let unwantedConsec = 0;
    const slotKeySet = new Set(timetable.map((a) => `${a.class_id}_${a.subject_id}_${a.day}_${a.period}`));

    for (const a of timetable) {
      const cls = classById.get(Number(a.class_id));
      const shift = cls ? cls.shift || 'Manhã' : 'Manhã';
      const cNp = getShiftPeriods(settings, shift, cls?.level);
      const lunchAfter = shift === 'Integral' ? getIntegralLunchAfter(settings, cNp) : -1;
      const primeCutoff = shift === 'Integral' ? lunchAfter : Math.ceil(cNp / 2);
      const cat = a.subject_category || 'BNCC';
      const isBncc = cat === 'BNCC' || cat === 'Formação Geral Básica';
      const isTech = cat === 'Técnico SEE-MG' || cat === 'Curso Técnico';
      if (isBncc) {
        bnccTotal++;
        if (Number(a.period) < primeCutoff) bnccPrime++;
      }
      if (!isTech && Number(a.period) + 1 < cNp && Number(a.period) + 1 !== lunchAfter) {
        if (slotKeySet.has(`${a.class_id}_${a.subject_id}_${a.day}_${Number(a.period) + 1}`)) {
          unwantedConsec++;
        }
      }
    }
    const bnccScore = bnccTotal ? Math.round((bnccPrime / bnccTotal) * 100) : 100;

    // 3. Eficiência de janelas docentes
    const analytics = computeTeacherAnalytics(data);
    const activeTeachers = analytics.teachers.filter((t) => t.allocated > 0).length || 1;
    const avgGapPerTeacher = analytics.totalGaps / activeTeachers;
    const gapScore = Math.max(0, Math.min(100, Math.round(100 - avgGapPerTeacher * 24)));

    // 4. Dispersão pedagógica (sem repetições consecutivas indevidas)
    const dispersionScore = Math.max(0, Math.min(100, Math.round(100 - (unwantedConsec / Math.max(1, timetable.length)) * 220)));

    // 5. Conformidade LDB / MEC (carga horária anual)
    let ldbScore = 100;
    if (global.HIETools && typeof global.HIETools.computeLdbCompliance === 'function') {
      const ldbRows = global.HIETools.computeLdbCompliance(data);
      if (ldbRows.length) {
        ldbScore = Math.round((ldbRows.filter((r) => r.ok).length / ldbRows.length) * 100);
      }
    }

    const total = Math.round(
      conflictScore * 0.30 +
      gapScore * 0.22 +
      bnccScore * 0.20 +
      dispersionScore * 0.16 +
      ldbScore * 0.12
    );

    let grade = 'C';
    let label = 'Atenção pedagógica recomendada';
    if (hardConflicts === 0 && total >= 95) {
      grade = 'A+';
      label = 'Excelência Padrão Internacional';
    } else if (hardConflicts === 0 && total >= 88) {
      grade = 'A';
      label = 'Grade Altamente Otimizada';
    } else if (hardConflicts === 0 && total >= 78) {
      grade = 'B+';
      label = 'Boa Distribuição Pedagógica';
    } else if (total >= 65) {
      grade = 'B';
      label = 'Equilíbrio Satisfatório';
    } else if (total < 50) {
      grade = 'D';
      label = 'Revisão Urgente Necessária';
    }

    return {
      hasSchedule: true,
      score: total,
      grade,
      label,
      hardConflicts,
      totalGaps: analytics.totalGaps,
      unwantedConsec,
      bnccPrimePct: bnccScore,
      breakdown: [
        { key: 'conflicts', label: 'Zero Conflitos Obrigatórios', value: conflictScore, detail: hardConflicts === 0 ? '0 choques' : `${hardConflicts} conflito(s)` },
        { key: 'gaps', label: 'Bem-estar Docente (Janelas)', value: gapScore, detail: `${analytics.totalGaps} janela(s)` },
        { key: 'bncc', label: 'Prioridade BNCC / 1ºs Horários', value: bnccScore, detail: `${bnccScore}% no topo` },
        { key: 'dispersion', label: 'Dispersão Semanal Equilibrada', value: dispersionScore, detail: `${unwantedConsec} consecutiva(s)` },
        { key: 'ldb', label: 'Conformidade LDB / MEC', value: ldbScore, detail: `${ldbScore}% das turmas` }
      ]
    };
  }

  global.HIEEngine = {
    buildSchedule,
    diagnoseData,
    validateMoveOrSwap,
    suggestValidDestinations,
    computeQualityScore,
    computeTeacherAnalytics,
    getPeriodTimes,
    getShiftPeriods,
    getMaxPeriods,
    getIntegralLunchAfter,
    mapToPhysicalSlot,
    physicalSlotsCollide
  };
})(window);
