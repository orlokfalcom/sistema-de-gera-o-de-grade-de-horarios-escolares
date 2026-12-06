/**
 * HIE — Importação e Exportação Excel (Client-Side via SheetJS + fallback servidor)
 */
(function (global) {
  'use strict';

  const DAYNAMES = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

  function hasXLSX() {
    return typeof global.XLSX !== 'undefined';
  }

  function autoFitColumns(ws, rows) {
    const colWidths = [];
    for (const row of rows) {
      row.forEach((val, idx) => {
        const len = String(val ?? '').length;
        colWidths[idx] = Math.max(colWidths[idx] || 10, Math.min(36, len + 3));
      });
    }
    ws['!cols'] = colWidths.map((wch) => ({ wch }));
  }

  async function downloadServerFile(url, fallbackName) {
    const headers = global.HIEAuth ? global.HIEAuth.getAuthHeaders() : {};
    const res = await fetch(url, { headers });
    if (res.status === 401 && global.HIEAuth) {
      global.HIEAuth.handleUnauthorized();
      throw new Error('Sessão expirada. Faça login novamente.');
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Falha ao baixar arquivo do servidor.');
    }
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = fallbackName;
    a.click();
    URL.revokeObjectURL(objUrl);
  }

  function downloadTemplate(mode) {
    if (mode === 'server') {
      downloadServerFile('/api/template', 'HIE_modelo_importacao.xlsx').catch((e) => {
        if (global.alert) global.alert(e.message);
      });
      return;
    }
    if (!hasXLSX()) {
      // Fallback para o arquivo estático incluído no repositório
      const a = document.createElement('a');
      a.href = './HIE_modelo_importacao.xlsx';
      a.download = 'HIE_modelo_importacao.xlsx';
      a.click();
      return;
    }

    const wb = global.XLSX.utils.book_new();
    const sheets = {
      Turmas: [
        ['name', 'level', 'year', 'shift'],
        ['1º EM A', 'Ensino Médio', '2026', 'Manhã']
      ],
      Disciplinas: [
        ['name', 'area', 'category', 'room_type'],
        ['Matemática', 'Matemática', 'BNCC', '']
      ],
      Professores: [
        ['name', 'email', 'max_weekly'],
        ['Prof. Ana Paula', 'ana@escola.edu.br', 30]
      ],
      Salas: [
        ['name', 'room_type', 'capacity'],
        ['Lab. Informática 1', 'Laboratório de Informática', 35]
      ],
      Cargas: [
        ['class_name', 'subject_name', 'teacher_name', 'lessons_per_week', 'room_name'],
        ['1º EM A', 'Matemática', 'Prof. Ana Paula', 5, '']
      ]
    };

    for (const [name, rows] of Object.entries(sheets)) {
      const ws = global.XLSX.utils.aoa_to_sheet(rows);
      autoFitColumns(ws, rows);
      global.XLSX.utils.book_append_sheet(wb, ws, name);
    }

    global.XLSX.writeFile(wb, 'HIE_modelo_importacao.xlsx');
  }

  async function importExcel(file, store) {
    if (!file) return null;

    if (store.mode === 'server') {
      const fd = new FormData();
      fd.append('file', file);
      const headers = global.HIEAuth ? global.HIEAuth.getAuthHeaders() : {};
      const r = await fetch('/api/import', { method: 'POST', headers, body: fd });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401 && global.HIEAuth) global.HIEAuth.handleUnauthorized();
      if (!r.ok) throw new Error(d.error || 'Falha ao importar planilha.');
      return d;
    }

    if (!hasXLSX()) {
      throw new Error('Biblioteca SheetJS indisponível (verifique sua conexão para importar .xlsx).');
    }

    const buffer = await file.arrayBuffer();
    const wb = global.XLSX.read(buffer, { type: 'array' });

    const readSheet = (sheetName) => {
      if (!wb.SheetNames.includes(sheetName)) return [];
      const ws = wb.Sheets[sheetName];
      const rows = global.XLSX.utils.sheet_to_json(ws, { defval: '' });
      return rows.map((row) => {
        const clean = {};
        for (const [k, v] of Object.entries(row)) {
          clean[String(k).trim()] = typeof v === 'string' ? v.trim() : v;
        }
        return clean;
      });
    };

    const records = {
      Turmas: readSheet('Turmas'),
      Disciplinas: readSheet('Disciplinas'),
      Professores: readSheet('Professores'),
      Salas: readSheet('Salas'),
      Cargas: readSheet('Cargas')
    };

    return store.bulkUpsertFromRecords(records);
  }

  function exportExcel(data, mode) {
    if (mode === 'server') {
      downloadServerFile('/api/export', 'HIE_horarios.xlsx').catch((e) => {
        if (global.alert) global.alert(e.message);
      });
      return;
    }
    if (!data.timetable || !data.timetable.length) {
      throw new Error('Gere os horários antes de exportar.');
    }
    if (!hasXLSX()) {
      // Fallback para CSV caso esteja sem internet
      const lines = [['Turma', 'Dia', 'Aula', 'Disciplina', 'Professor', 'Sala'].join(';')];
      for (const x of data.timetable) {
        lines.push([
          x.class_name,
          DAYNAMES[x.day] || `Dia ${x.day + 1}`,
          x.period + 1,
          x.subject_name,
          x.teacher_name || '',
          x.room_name || ''
        ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';'));
      }
      const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'HIE_horarios.csv';
      a.click();
      URL.revokeObjectURL(url);
      return;
    }

    const wb = global.XLSX.utils.book_new();
    const nd = Number(data.settings.days_per_week) || 5;
    const np = Number(data.settings.periods_per_day) || 6;
    const days = DAYNAMES.slice(0, nd);

    // Aba 1: Grade Geral (formato tabela)
    const generalRows = [['Turma', 'Dia', 'Aula', 'Disciplina', 'Professor', 'Sala']];
    for (const x of data.timetable) {
      generalRows.push([
        x.class_name,
        DAYNAMES[x.day] || `Dia ${x.day + 1}`,
        `${x.period + 1}ª`,
        x.subject_name,
        x.teacher_name || '',
        x.room_name || ''
      ]);
    }
    const wsGeneral = global.XLSX.utils.aoa_to_sheet(generalRows);
    autoFitColumns(wsGeneral, generalRows);
    global.XLSX.utils.book_append_sheet(wb, wsGeneral, 'Grade Geral');

    // Aba 2: Grade Visual por Turma
    const classMatrix = [];
    for (const c of data.classes) {
      const classNp = global.HIEEngine
        ? global.HIEEngine.getShiftPeriods(data.settings, c.shift || 'Manhã', c.level)
        : np;
      const bell = global.HIEEngine
        ? global.HIEEngine.getPeriodTimes(data.settings, c.shift || 'Manhã', classNp)
        : { periods: [], breaks: [] };
      const breaksList = bell.breaks || (bell.breakSlot ? [bell.breakSlot] : []);
      classMatrix.push([`TURMA: ${c.name} (${c.level} - ${c.shift} · ${classNp} aulas/dia)`]);
      classMatrix.push(['Aula / Horário', ...days]);
      for (let p = 0; p < classNp; p++) {
        const brk = breaksList.find((b) => b.afterPeriod === p - 1);
        if (brk) {
          classMatrix.push([`${brk.title || 'Intervalo'} (${brk.label})`, ...days.map(() => '—')]);
        }
        const pLabel = bell.periods[p] ? `${p + 1}ª (${bell.periods[p].label})` : `${p + 1}ª`;
        const row = [pLabel];
        for (let d = 0; d < nd; d++) {
          const cell = data.timetable.find((a) => a.class_id === c.id && a.day === d && a.period === p);
          row.push(cell ? `${cell.subject_name} (${cell.teacher_name || '-'}${cell.room_name ? ' · ' + cell.room_name : ''})` : '');
        }
        classMatrix.push(row);
      }
      classMatrix.push([]);
    }
    const wsByClass = global.XLSX.utils.aoa_to_sheet(classMatrix);
    autoFitColumns(wsByClass, classMatrix);
    global.XLSX.utils.book_append_sheet(wb, wsByClass, 'Por Turma');

    // Aba 3: Grade Visual por Professor
    const maxNp = global.HIEEngine ? global.HIEEngine.getMaxPeriods(data.settings, data.classes) : np;
    const teacherMatrix = [];
    for (const t of data.teachers) {
      teacherMatrix.push([`PROFESSOR: ${t.name}`]);
      teacherMatrix.push(['Aula', ...days]);
      for (let p = 0; p < maxNp; p++) {
        const row = [`${p + 1}ª`];
        for (let d = 0; d < nd; d++) {
          const cells = data.timetable.filter((a) => a.teacher_id === t.id && a.day === d && a.period === p);
          row.push(
            cells
              .map((cell) => `${cell.class_name} · ${cell.subject_name}${cell.room_name ? ' (' + cell.room_name + ')' : ''}`)
              .join(' | ')
          );
        }
        teacherMatrix.push(row);
      }
      teacherMatrix.push([]);
    }
    const wsByTeacher = global.XLSX.utils.aoa_to_sheet(teacherMatrix);
    autoFitColumns(wsByTeacher, teacherMatrix);
    global.XLSX.utils.book_append_sheet(wb, wsByTeacher, 'Por Professor');

    const safeSchool = (data.settings.school_name || 'HEI').replace(/[^a-zA-Z0-9_-]+/g, '_');
    global.XLSX.writeFile(wb, `HEI_horarios_${safeSchool}.xlsx`);
  }

  global.HIEExcel = { downloadTemplate, importExcel, exportExcel };
})(window);
