/**
 * HIE — Ferramentas Nacionais para Escolas Brasileiras
 * 1. Substituto Rápido (cobertura de faltas docentes em tempo real)
 * 2. Auditoria LDB / Novo Ensino Médio (Lei 14.945/2024) & Lei do Piso (Lei 11.738/2008 — 1/3 hora-atividade)
 * 3. Compartilhamento formatado para WhatsApp (grupos de turmas e professores)
 * 4. Exportação de Calendário .ics (Google Calendar, Outlook, Apple Calendar)
 */
(function (global) {
  'use strict';

  const DAYNAMES = ['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
  const DAYSHORT = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  const ICS_BYDAY = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[c]));
  }

  function getLessonMinutes(settings, shift) {
    const bell = settings?.bell_schedule || {};
    if (shift === 'Noite') {
      return Math.max(30, Math.min(60, Number(bell.lesson_minutes_Noite) || Number(bell.lesson_minutes) || 50));
    }
    return Math.max(20, Math.min(120, Number(bell.lesson_minutes) || 50));
  }

  /**
   * 1. SUBSTITUTO RÁPIDO (Cobertura de Faltas)
   */
  function findSubstitutes(data, absentTeacherId, day) {
    const tid = Number(absentTeacherId);
    const d = Number(day);
    if (!tid || !data || !data.timetable || !data.timetable.length) return [];

    const settings = data.settings || {};
    const classById = new Map((data.classes || []).map((c) => [Number(c.id), c]));
    const subjectById = new Map((data.subjects || []).map((s) => [Number(s.id), s]));
    const availMap = data.availability || {};

    // Disciplinas e áreas que cada professor leciona
    const teacherSubjects = new Map();
    const teacherAreas = new Map();
    const teacherLoad = new Map();
    for (const r of data.requirements || []) {
      if (!r.teacher_id) continue;
      const rTid = Number(r.teacher_id);
      teacherLoad.set(rTid, (teacherLoad.get(rTid) || 0) + Number(r.lessons_per_week || 0));
      if (!teacherSubjects.has(rTid)) teacherSubjects.set(rTid, new Set());
      teacherSubjects.get(rTid).add(Number(r.subject_id));
      const subj = subjectById.get(Number(r.subject_id));
      if (subj && subj.area) {
        if (!teacherAreas.has(rTid)) teacherAreas.set(rTid, new Set());
        teacherAreas.get(rTid).add(subj.area.toLowerCase());
      }
    }

    // Aulas do professor ausente naquele dia
    const absentLessons = data.timetable
      .filter((tt) => Number(tt.teacher_id) === tid && Number(tt.day) === d)
      .sort((a, b) => Number(a.period) - Number(b.period));

    return absentLessons.map((lesson) => {
      const cls = classById.get(Number(lesson.class_id));
      const shift = cls ? cls.shift || 'Manhã' : 'Manhã';
      const classNp = global.HIEEngine.getShiftPeriods(settings, shift, cls?.level);
      const bell = global.HIEEngine.getPeriodTimes(settings, shift, classNp);
      const timeLabel = bell.periods[lesson.period] ? bell.periods[lesson.period].label : `${lesson.period + 1}ª aula`;
      const targetPhys = global.HIEEngine.mapToPhysicalSlot(settings, shift, Number(lesson.period));
      const subj = subjectById.get(Number(lesson.subject_id));
      const targetArea = subj && subj.area ? subj.area.toLowerCase() : '';

      const candidates = [];
      for (const t of data.teachers || []) {
        const candId = Number(t.id);
        if (candId === tid) continue;
        if (availMap[`${candId}_${d}_${lesson.period}`] === 0) continue;

        let busy = false;
        let sameBandToday = false;
        for (const other of data.timetable) {
          if (Number(other.teacher_id) !== candId || Number(other.day) !== d) continue;
          const oCls = classById.get(Number(other.class_id));
          const oShift = oCls ? oCls.shift || 'Manhã' : 'Manhã';
          const oPhys = global.HIEEngine.mapToPhysicalSlot(settings, oShift, Number(other.period));
          if (oPhys.band === targetPhys.band) {
            sameBandToday = true;
            if (oPhys.bandPeriod === targetPhys.bandPeriod) {
              busy = true;
              break;
            }
          }
        }
        if (busy) continue;

        const teachesSameSubject = teacherSubjects.get(candId)?.has(Number(lesson.subject_id)) || false;
        const teachesSameArea = Boolean(targetArea && teacherAreas.get(candId)?.has(targetArea));
        const load = teacherLoad.get(candId) || 0;
        const score = (teachesSameSubject ? 100 : 0) + (teachesSameArea ? 40 : 0) + (sameBandToday ? 25 : 0) - load * 0.5;

        candidates.push({
          teacher_id: candId,
          teacher_name: t.name,
          teachesSameSubject,
          teachesSameArea,
          sameBandToday,
          load,
          max_weekly: Number(t.max_weekly) || 20,
          score
        });
      }

      candidates.sort((a, b) => b.score - a.score);

      return {
        lesson,
        shift,
        timeLabel,
        candidates
      };
    });
  }

  function buildSubstituteWhatsAppText(data, absentTeacherId, day) {
    const teacher = (data.teachers || []).find((t) => Number(t.id) === Number(absentTeacherId));
    const results = findSubstitutes(data, absentTeacherId, day);
    if (!teacher || !results.length) return '';

    const school = data.settings?.school_name || 'Escola';
    const lines = [
      `🔄 *ESCALA DE SUBSTITUIÇÃO — ${school}*`,
      `📅 *${DAYNAMES[day] || `Dia ${Number(day) + 1}`}*`,
      `👤 Professor(a) ausente: *${teacher.name}*`,
      ''
    ];

    for (const item of results) {
      const top = item.candidates.slice(0, 3).map((c) => {
        const tag = c.teachesSameSubject ? ' (mesma disc.)' : c.sameBandToday ? ' (no turno)' : '';
        return `${c.teacher_name}${tag}`;
      });
      lines.push(
        `• *${item.lesson.period + 1}ª aula (${item.timeLabel})* — ${item.lesson.class_name} (${item.shift}) · ${item.lesson.subject_name}`
      );
      lines.push(`  ↪ Livres: ${top.length ? top.join(' | ') : 'Nenhum docente livre neste horário'}`);
    }
    return lines.join('\n');
  }

  /**
   * 2. AUDITORIA LDB / LEI 14.945/2024 & LEI DO PISO 11.738/2008
   */
  function computeLdbCompliance(data) {
    const settings = data.settings || {};
    const weeks = Math.max(20, Math.min(48, Number(settings.school_weeks) || 40));
    const subjectById = new Map((data.subjects || []).map((s) => [Number(s.id), s]));

    return (data.classes || []).map((cls) => {
      const shift = cls.shift || 'Manhã';
      const lessonMin = getLessonMinutes(settings, shift);
      const reqs = (data.requirements || []).filter((r) => Number(r.class_id) === Number(cls.id));

      let totalLessons = 0;
      let fgbLessons = 0;
      let flexLessons = 0;

      for (const r of reqs) {
        const qty = Number(r.lessons_per_week) || 0;
        totalLessons += qty;
        const subj = subjectById.get(Number(r.subject_id));
        const cat = subj?.category || 'BNCC';
        if (cat === 'BNCC' || cat === 'Formação Geral Básica') fgbLessons += qty;
        else flexLessons += qty;
      }

      const annualHours = Math.round((totalLessons * weeks * lessonMin) / 60);
      const fgbAnnualHours = Math.round((fgbLessons * weeks * lessonMin) / 60);
      const flexAnnualHours = Math.round((flexLessons * weeks * lessonMin) / 60);

      let minAnnualHours = 800;
      let ruleRef = 'LDB Art. 24 (mín. 800h/ano · 200 dias)';
      const lv = cls.level || '';
      if (lv === 'Educação Infantil') {
        minAnnualHours = 800;
        ruleRef = 'LDB Art. 31 (mín. 800h/ano · 4h/dia parcial ou 7h integral)';
      } else if (lv === 'Ensino Médio' || lv === 'Curso Técnico' || lv === 'Educação Profissional') {
        minAnnualHours = 1000;
        ruleRef = 'Lei 14.945/2024 (1.000h/ano · 3.000h totais: 2.400h FGB + 600h Itinerários)';
      } else if (lv.startsWith('EJA')) {
        minAnnualHours = 600;
        ruleRef = 'Diretrizes EJA CNE/MEC (regime modular/semestral flexível)';
      }

      const ok = annualHours >= minAnnualHours;
      return {
        class_id: cls.id,
        class_name: cls.name,
        level: lv,
        shift,
        lessonMin,
        weeks,
        totalLessons,
        annualHours,
        fgbAnnualHours,
        flexAnnualHours,
        minAnnualHours,
        ruleRef,
        ok
      };
    });
  }

  function computePisoLei11738(weeklyContractHours, lessonMinutes = 50) {
    const totalH = Math.max(1, Number(weeklyContractHours) || 20);
    const modMin = Math.max(20, Math.min(120, Number(lessonMinutes) || 50));
    const maxRegencyHours = (totalH * 2) / 3;
    const minExtraHours = totalH / 3;
    const maxLessons = Math.floor((maxRegencyHours * 60) / modMin);
    const extraMinutes = Math.round(minExtraHours * 60);
    return {
      totalH,
      modMin,
      maxRegencyHours: Number(maxRegencyHours.toFixed(2)),
      minExtraHours: Number(minExtraHours.toFixed(2)),
      maxLessons,
      extraMinutes
    };
  }

  /**
   * 3. COMPARTILHAR NO WHATSAPP (Texto formatado)
   */
  function buildWhatsAppText(data, kind, entityId) {
    const id = Number(entityId);
    if (!id || !data || !data.timetable || !data.timetable.length) return '';

    const settings = data.settings || {};
    const nd = Math.max(1, Math.min(6, Number(settings.days_per_week) || 5));
    const school = settings.school_name || 'Escola';
    const ufCity = [settings.city, settings.uf].filter(Boolean).join('/');
    const headerLoc = ufCity ? ` (${ufCity})` : '';
    const classById = new Map((data.classes || []).map((c) => [Number(c.id), c]));

    if (kind === 'class') {
      const cls = classById.get(id);
      if (!cls) return '';
      const shift = cls.shift || 'Manhã';
      const classNp = global.HIEEngine.getShiftPeriods(settings, shift, cls.level);
      const bell = global.HIEEngine.getPeriodTimes(settings, shift, classNp);
      const lines = [
        `📚 *HORÁRIO ESCOLAR — ${school}${headerLoc}*`,
        `🎓 Turma: *${cls.name}* (${cls.level} · Turno ${shift})`,
        ''
      ];

      for (let d = 0; d < nd; d++) {
        const dayLessons = data.timetable
          .filter((a) => Number(a.class_id) === id && Number(a.day) === d)
          .sort((a, b) => Number(a.period) - Number(b.period));
        if (!dayLessons.length) continue;
        lines.push(`*📅 ${DAYNAMES[d]}*`);
        for (const a of dayLessons) {
          const t = bell.periods[a.period] ? bell.periods[a.period].label : `${a.period + 1}ª`;
          const extra = [a.teacher_name, a.room_name].filter(Boolean).join(' · ');
          lines.push(`  ${a.period + 1}ª (${t}) — *${a.subject_name}*${extra ? ` (${extra})` : ''}`);
        }
        lines.push('');
      }
      return lines.join('\n').trim();
    }

    // Teacher view
    const teacher = (data.teachers || []).find((t) => Number(t.id) === id);
    if (!teacher) return '';
    const lines = [
      `👨‍🏫 *GRADE DOCENTE — ${school}${headerLoc}*`,
      `Professor(a): *${teacher.name}*`,
      ''
    ];
    for (let d = 0; d < nd; d++) {
      const dayLessons = data.timetable
        .filter((a) => Number(a.teacher_id) === id && Number(a.day) === d)
        .sort((a, b) => {
          const cA = classById.get(Number(a.class_id));
          const cB = classById.get(Number(b.class_id));
          const pA = global.HIEEngine.mapToPhysicalSlot(settings, cA?.shift || 'Manhã', Number(a.period));
          const pB = global.HIEEngine.mapToPhysicalSlot(settings, cB?.shift || 'Manhã', Number(b.period));
          return pA.band - pB.band || pA.bandPeriod - pB.bandPeriod;
        });
      if (!dayLessons.length) continue;
      lines.push(`*📅 ${DAYNAMES[d]}*`);
      for (const a of dayLessons) {
        const cls = classById.get(Number(a.class_id));
        const shift = cls ? cls.shift || 'Manhã' : 'Manhã';
        const cNp = global.HIEEngine.getShiftPeriods(settings, shift, cls?.level);
        const bell = global.HIEEngine.getPeriodTimes(settings, shift, cNp);
        const t = bell.periods[a.period] ? bell.periods[a.period].label : `${a.period + 1}ª`;
        lines.push(
          `  ${t} [${shift}] — *${a.class_name}* · ${a.subject_name}${a.room_name ? ` (${a.room_name})` : ''}`
        );
      }
      lines.push('');
    }
    return lines.join('\n').trim();
  }

  /**
   * 4. EXPORTAÇÃO DE CALENDÁRIO .ICS (Google Calendar / Outlook / Apple)
   */
  function nextDateForWeekday(dayIndex) {
    // dayIndex: 0 = Monday .. 5 = Saturday
    const now = new Date();
    const jsTarget = dayIndex + 1; // 1=Mon .. 6=Sat
    const diff = (jsTarget - now.getDay() + 7) % 7;
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}${mm}${dd}`;
  }

  function icsEscape(str) {
    return String(str || '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\n/g, '\\n');
  }

  function exportICS(data, kind, entityId) {
    const id = Number(entityId);
    if (!id || !data || !data.timetable || !data.timetable.length) {
      throw new Error('Gere a grade e selecione uma turma ou professor para exportar o calendário .ics.');
    }

    const settings = data.settings || {};
    const school = settings.school_name || 'H.E.I';
    const classById = new Map((data.classes || []).map((c) => [Number(c.id), c]));
    let title = school;
    let items = [];

    if (kind === 'class') {
      const cls = classById.get(id);
      if (!cls) throw new Error('Turma não encontrada.');
      title = `Horário ${cls.name} — ${school}`;
      items = data.timetable.filter((a) => Number(a.class_id) === id);
    } else {
      const teacher = (data.teachers || []).find((t) => Number(t.id) === id);
      if (!teacher) throw new Error('Professor não encontrado.');
      title = `Aulas ${teacher.name} — ${school}`;
      items = data.timetable.filter((a) => Number(a.teacher_id) === id);
    }

    if (!items.length) {
      throw new Error('Nenhuma aula encontrada na grade para este filtro.');
    }

    const stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    const weeks = Math.max(10, Math.min(44, Math.round((Number(settings.school_weeks) || 40) / 2)));

    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//H.E.I//Horario Escolar Inteligente//PT-BR',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      `X-WR-CALNAME:${icsEscape(title)}`,
      'X-WR-TIMEZONE:America/Sao_Paulo'
    ];

    items.forEach((a, idx) => {
      const cls = classById.get(Number(a.class_id));
      const shift = cls ? cls.shift || 'Manhã' : 'Manhã';
      const cNp = global.HIEEngine.getShiftPeriods(settings, shift, cls?.level);
      const bell = global.HIEEngine.getPeriodTimes(settings, shift, cNp);
      const slot = bell.periods[a.period];
      if (!slot) return;

      const dateStr = nextDateForWeekday(Number(a.day));
      const startCompact = slot.start.replace(':', '') + '00';
      const endCompact = slot.end.replace(':', '') + '00';
      const byDay = ICS_BYDAY[a.day] || 'MO';
      const summary =
        kind === 'class'
          ? `${a.subject_name}${a.teacher_name ? ` (${a.teacher_name})` : ''}`
          : `${a.class_name} — ${a.subject_name}`;
      const desc = `Escola: ${school} | Turma: ${a.class_name} (${shift}) | Professor: ${a.teacher_name || '-'}${
        a.room_name ? ` | Sala: ${a.room_name}` : ''
      }`;

      lines.push(
        'BEGIN:VEVENT',
        `UID:hie-${kind}-${id}-${a.day}-${a.period}-${idx}@hie.escolar`,
        `DTSTAMP:${stamp}`,
        `DTSTART:${dateStr}T${startCompact}`,
        `DTEND:${dateStr}T${endCompact}`,
        `RRULE:FREQ=WEEKLY;BYDAY=${byDay};COUNT=${weeks}`,
        `SUMMARY:${icsEscape(summary)}`,
        `LOCATION:${icsEscape(a.room_name || school)}`,
        `DESCRIPTION:${icsEscape(desc)}`,
        'END:VEVENT'
      );
    });

    lines.push('END:VCALENDAR');

    const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const safeName = title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 50);
    link.download = `${safeName}.ics`;
    link.click();
    URL.revokeObjectURL(url);
  }

  /**
   * 5. MAPA DE CALOR OPERACIONAL (Ocupação de Turmas, Docentes e Salas por Dia × Aula)
   */
  function computeOccupancyHeatmap(data, bandFilter = 'all') {
    const settings = data?.settings || { days_per_week: 5, periods_per_day: 6 };
    const nd = Math.max(1, Math.min(6, Number(settings.days_per_week) || 5));
    const classes = data?.classes || [];
    const teachers = data?.teachers || [];
    const rooms = data?.rooms || [];
    const timetable = data?.timetable || [];
    const availMap = data?.availability || {};
    const classById = new Map(classes.map((c) => [Number(c.id), c]));

    const bandNum = bandFilter === 'all' ? null : Number(bandFilter);
    const maxNp = global.HIEEngine ? global.HIEEngine.getMaxPeriods(settings, classes) : 6;
    const periodCount = bandNum === null ? maxNp : Math.min(maxNp, 6);

    const cells = [];
    let maxLessons = 0;

    for (let p = 0; p < periodCount; p++) {
      const row = [];
      for (let d = 0; d < nd; d++) {
        const activeLessons = timetable.filter((a) => {
          if (Number(a.day) !== d) return false;
          const cls = classById.get(Number(a.class_id));
          const shift = cls ? cls.shift || 'Manhã' : 'Manhã';
          if (bandNum === null) return Number(a.period) === p;
          const phys = global.HIEEngine.mapToPhysicalSlot(settings, shift, Number(a.period));
          return phys.band === bandNum && phys.bandPeriod === p;
        });

        const busyTeacherIds = new Set(activeLessons.map((a) => Number(a.teacher_id)).filter(Boolean));
        const busyRoomIds = new Set(activeLessons.map((a) => Number(a.room_id)).filter(Boolean));

        const freeTeachers = teachers.filter((t) => {
          const tid = Number(t.id);
          if (busyTeacherIds.has(tid)) return false;
          if (availMap[`${tid}_${d}_${p}`] === 0) return false;
          return true;
        });
        const freeRooms = rooms.filter((r) => !busyRoomIds.has(Number(r.id)));

        const eligibleClasses = classes.filter((c) => {
          const sh = c.shift || 'Manhã';
          const cNp = global.HIEEngine.getShiftPeriods(settings, sh, c.level);
          if (bandNum === null) return p < cNp;
          for (let cp = 0; cp < cNp; cp++) {
            const phys = global.HIEEngine.mapToPhysicalSlot(settings, sh, cp);
            if (phys.band === bandNum && phys.bandPeriod === p) return true;
          }
          return false;
        }).length;

        const occupancyPct = eligibleClasses
          ? Math.min(100, Math.round((activeLessons.length / eligibleClasses) * 100))
          : 0;

        if (activeLessons.length > maxLessons) maxLessons = activeLessons.length;

        row.push({
          day: d,
          period: p,
          activeLessons,
          lessonCount: activeLessons.length,
          eligibleClasses,
          occupancyPct,
          busyTeacherCount: busyTeacherIds.size,
          freeTeachers,
          busyRoomCount: busyRoomIds.size,
          freeRooms
        });
      }
      cells.push(row);
    }

    return {
      nd,
      periodCount,
      days: DAYSHORT.slice(0, nd),
      cells,
      maxLessons
    };
  }

  /**
   * 6. RELATÓRIO EXECUTIVO INSTITUCIONAL (Pronto para Impressão / PDF)
   */
  function buildExecutiveReportHTML(data, quality, user) {
    const settings = data?.settings || {};
    const school = settings.school_name || 'Minha Escola';
    const loc = [settings.city, settings.uf].filter(Boolean).join('/');
    const network = settings.network_type || 'Rede Pública / LDB Nacional';
    const now = new Date();
    const dateStr = now.toLocaleDateString('pt-BR', { dateStyle: 'long' });
    const timeStr = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const ldbRows = computeLdbCompliance(data || {});
    const analytics = global.HIEEngine ? global.HIEEngine.computeTeacherAnalytics(data || {}) : { totalGaps: 0, teachers: [] };
    const totalLessons = (data?.timetable || []).length;
    const resp = user ? `${user.name} (${user.role})` : 'Gestão Escolar';

    return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <title>Relatório Executivo — ${esc(school)}</title>
  <style>
    @page { size: A4; margin: 16mm; }
    * { box-sizing: border-box; }
    body { font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; color: #17243a; margin: 0; padding: 24px; background: #fff; line-height: 1.45; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #17365d; padding-bottom: 14px; margin-bottom: 20px; }
    .header h1 { margin: 4px 0 4px; font-size: 20px; color: #10213e; }
    .eyebrow { font-size: 10px; font-weight: 700; letter-spacing: 1.5px; color: #2457d6; text-transform: uppercase; }
    .meta { text-align: right; font-size: 11.5px; color: #52627a; }
    .score-banner { display: flex; align-items: center; gap: 20px; background: #f4f8ff; border: 1px solid #d5e3ff; border-radius: 12px; padding: 16px 20px; margin-bottom: 20px; }
    .score-circle { width: 78px; height: 78px; border-radius: 50%; background: #2457d6; color: #fff; display: flex; flex-direction: column; align-items: center; justify-content: center; flex-shrink: 0; }
    .score-circle strong { font-size: 24px; line-height: 1; }
    .score-circle span { font-size: 11px; opacity: 0.9; margin-top: 2px; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 20px; }
    .kpi { border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; }
    .kpi small { display: block; font-size: 10.5px; color: #64748b; }
    .kpi strong { font-size: 18px; color: #10213e; }
    h2 { font-size: 14px; color: #10213e; margin: 20px 0 8px; padding-bottom: 4px; border-bottom: 1px solid #e2e8f0; }
    table { width: 100%; border-collapse: collapse; font-size: 11.5px; margin-bottom: 16px; }
    th, td { border: 1px solid #dbe2ec; padding: 6px 8px; text-align: left; }
    th { background: #17365d; color: #fff; font-weight: 600; }
    tr:nth-child(even) td { background: #f8fafd; }
    .ok { color: #158059; font-weight: 700; }
    .warn { color: #c34c4c; font-weight: 700; }
    .pillars { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-top: 8px; }
    .pillar { background: #fff; border: 1px solid #dbe4f3; border-radius: 8px; padding: 8px; font-size: 11px; }
    .pillar b { display: block; font-size: 14px; color: #2457d6; }
    .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 42px; page-break-inside: avoid; }
    .sig { border-top: 1px solid #334155; padding-top: 6px; text-align: center; font-size: 11.5px; color: #475569; }
    .print-bar { margin-bottom: 18px; display: flex; justify-content: flex-end; gap: 10px; }
    .print-bar button { padding: 8px 14px; border-radius: 8px; border: 0; background: #2457d6; color: #fff; font-weight: 700; cursor: pointer; }
    @media print { .print-bar { display: none; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="print-bar">
    <button onclick="window.print()">🖨 Imprimir / Salvar PDF</button>
  </div>
  <header class="header">
    <div>
      <div class="eyebrow">H.E.I • Relatório Executivo de Planejamento Pedagógico</div>
      <h1>${esc(school)}</h1>
      <div style="font-size:12px;color:#475569">${esc(network)}${loc ? ` · ${esc(loc)}` : ''} · Calendário ${Number(settings.school_weeks) || 40} semanas (${Number(settings.days_per_week) || 5} dias/sem)</div>
    </div>
    <div class="meta">
      <div><b>Emitido em:</b> ${esc(dateStr)} às ${esc(timeStr)}</div>
      <div><b>Responsável:</b> ${esc(resp)}</div>
    </div>
  </header>

  <section class="score-banner">
    <div class="score-circle">
      <strong>${quality?.hasSchedule ? quality.score : '—'}</strong>
      <span>Nota ${esc(quality?.grade || '—')}</span>
    </div>
    <div style="flex:1">
      <div style="font-size:15px;font-weight:800;color:#10213e">Índice de Qualidade Pedagógica: ${esc(quality?.label || 'Aguardando geração')}</div>
      <div class="pillars">
        ${(quality?.breakdown || [])
          .map((b) => `<div class="pillar"><b>${b.value}%</b>${esc(b.label)}<div style="color:#64748b;font-size:10px">${esc(b.detail)}</div></div>`)
          .join('')}
      </div>
    </div>
  </section>

  <section class="kpis">
    <div class="kpi"><small>Turmas Ativas</small><strong>${(data?.classes || []).length}</strong></div>
    <div class="kpi"><small>Corpo Docente</small><strong>${(data?.teachers || []).length}</strong></div>
    <div class="kpi"><small>Aulas Alocadas</small><strong>${totalLessons}</strong></div>
    <div class="kpi"><small>Janelas Docentes Totais</small><strong>${analytics.totalGaps}</strong></div>
  </section>

  <h2>1. Auditoria Legal de Carga Horária Anual (LDB / Lei 14.945/2024)</h2>
  <table>
    <thead>
      <tr><th>Turma</th><th>Etapa / Turno</th><th>Aulas/sem</th><th>Horas Anuais</th><th>Mínimo Legal</th><th>Status</th></tr>
    </thead>
    <tbody>
      ${ldbRows.length
        ? ldbRows
            .map(
              (r) => `<tr>
                <td><b>${esc(r.class_name)}</b></td>
                <td>${esc(r.level)} · ${esc(r.shift)}</td>
                <td>${r.totalLessons}</td>
                <td><b>${r.annualHours}h</b> (${r.fgbAnnualHours}h FGB + ${r.flexAnnualHours}h Flex.)</td>
                <td>${r.minAnnualHours}h</td>
                <td class="${r.ok ? 'ok' : 'warn'}">${r.ok ? '✓ Conforme LDB' : `⚠ Déficit ${r.minAnnualHours - r.annualHours}h`}</td>
              </tr>`
            )
            .join('')
        : '<tr><td colspan="6">Nenhuma turma cadastrada.</td></tr>'}
    </tbody>
  </table>

  <h2>2. Distribuição Docente, Regência e Janelas</h2>
  <table>
    <thead>
      <tr><th>Professor(a)</th><th>Aulas Alocadas</th><th>Limite Semanal</th><th>Dias de Atuação</th><th>Janelas</th><th>Ocupação</th></tr>
    </thead>
    <tbody>
      ${analytics.teachers.length
        ? analytics.teachers
            .map((t) => {
              const pct = Math.round((t.allocated / Math.max(1, t.max_weekly)) * 100);
              return `<tr>
                <td><b>${esc(t.teacher_name)}</b></td>
                <td>${t.allocated}</td>
                <td>${t.max_weekly}</td>
                <td>${t.daysWorked} dia(s)</td>
                <td class="${t.gaps === 0 ? 'ok' : 'warn'}">${t.gaps}</td>
                <td>${pct}%</td>
              </tr>`;
            })
            .join('')
        : '<tr><td colspan="6">Nenhum docente cadastrado.</td></tr>'}
    </tbody>
  </table>

  <div class="signatures">
    <div class="sig">Direção Escolar<br><small>${esc(school)}</small></div>
    <div class="sig">Coordenação Pedagógica<br><small>Visto de Aprovação da Grade</small></div>
  </div>
</body>
</html>`;
  }

  global.HIETools = {
    DAYNAMES,
    DAYSHORT,
    findSubstitutes,
    buildSubstituteWhatsAppText,
    computeLdbCompliance,
    computePisoLei11738,
    buildWhatsAppText,
    exportICS,
    computeOccupancyHeatmap,
    buildExecutiveReportHTML
  };
})(window);
