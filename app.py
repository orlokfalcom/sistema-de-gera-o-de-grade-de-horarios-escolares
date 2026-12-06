from collections import Counter
from datetime import datetime, timezone
import io
import json
import math
import os
import random
import re
import secrets
import sqlite3
import unicodedata

from flask import Flask, Response, jsonify, request, send_file
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter
from werkzeug.security import check_password_hash, generate_password_hash

APP_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(APP_DIR, "hie.db")
app = Flask(__name__, static_folder="static")

DAYS = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"]
DEFAULT_PERIODS = 6
DEFAULT_SHIFT_RULES = {
    "Manhã": "both",
    "Tarde": "both",
    "Noite": "medio",
    "Integral": "both",
}
VALID_SHIFT_RULES = {"both", "fundamental", "medio", "none"}
DEFAULT_PRIORITY_RULES = {
    "bncc_first_periods": True,
    "tech_double_blocks": True,
    "avoid_bncc_consecutive": True,
    "minimize_teacher_gaps": True,
}
DEFAULT_BELL_SCHEDULE = {
    "start_Manhã": "07:00",
    "start_Tarde": "13:00",
    "start_Noite": "19:00",
    "start_Integral": "07:00",
    "lesson_minutes": 50,
    "lesson_minutes_Noite": 50,
    "break_after": 3,
    "break_minutes": 15,
    "night_break_after": 2,
    "night_break_minutes": 15,
    "integral_break1_after": 3,
    "integral_break1_minutes": 15,
    "integral_lunch_after": 5,
    "integral_lunch_minutes": 70,
    "integral_break2_after": 7,
    "integral_break2_minutes": 15,
}
DEFAULT_SHIFT_PERIODS = {
    "Manhã": 6,
    "Tarde": 6,
    "Noite": 4,
    "Integral": 9,
}

# Contas iniciais com hash PBKDF2-SHA256 (senhas iniciais documentadas em senha.md)
INITIAL_USERS = [
    (
        "admin",
        "admin@escola.edu.br",
        "Administrador",
        "Administrador",
        "pbkdf2:sha256:600000$115F5Tjr4tC3rZy0$0eb8712596214931404b3a80518abf16d5e6a4703077040aa76bc6f9018ea8f0",
    ),
    (
        "direcao",
        "direcao@escola.edu.br",
        "Direção Escolar",
        "Direção",
        "pbkdf2:sha256:600000$892eRp3wR5m6OCpG$33dd41c672573932d58563882d55cadbb5fca589ced660ae370811f8a41896e5",
    ),
    (
        "coordenacao",
        "coordenacao@escola.edu.br",
        "Coordenação Pedagógica",
        "Coordenação",
        "pbkdf2:sha256:600000$5eooxzMA9uJ14Y2k$09a899d5edfa97358013d36e26dc1bb5f3e34d5c2ab1b6c192730bf1272c2296",
    ),
    (
        "secretaria",
        "secretaria@escola.edu.br",
        "Secretaria Escolar",
        "Secretaria",
        "pbkdf2:sha256:600000$UwjUpxi5IUDMPQPG$664ac4dd05b44b27dbefa29f9721596325d3a7043eb2ac8c57a59e678936d2dd",
    ),
]

# Tokens em memória (sem cookies persistentes — cada recarregamento exige novo login)
ACTIVE_TOKENS = {}


def parse_shift_periods(raw, fallback=6):
    fb = max(1, min(12, int(fallback or 6)))
    sp = {"Manhã": fb, "Tarde": fb, "Noite": 4, "Integral": 9}
    if isinstance(raw, str) and raw.strip():
        try:
            raw = json.loads(raw)
        except Exception:
            raw = {}
    if isinstance(raw, dict):
        for k in sp:
            if k in raw and raw[k] is not None:
                sp[k] = max(1, min(12, int(raw[k] or sp[k])))
    return sp


def get_shift_periods(settings_row, shift, level=None):
    sp = parse_shift_periods(settings_row.get("shift_periods"), settings_row.get("periods_per_day", 6))
    count = sp.get(shift, max(1, min(12, int(settings_row.get("periods_per_day", 6)))))
    strict = bool(settings_row.get("see_mg_strict", 1))
    if strict and level == "Ensino Fundamental" and shift in ("Manhã", "Tarde"):
        return min(count, 5)
    return count


def validate_see_mg_settings(nd, shift_rules, shift_periods, bell):
    errors = []
    if nd != 5:
        errors.append("SEE-MG: o calendário regular opera em 5 dias letivos semanais (Seg–Sex, 40 semanas = 200 dias letivos).")
    if shift_rules.get("Manhã") != "none" and shift_periods.get("Manhã") not in (5, 6):
        errors.append("SEE-MG: o turno Manhã deve ter 5 (Fundamental) ou 6 (Ensino Médio) módulos-aula por dia.")
    if shift_rules.get("Tarde") != "none" and shift_periods.get("Tarde") not in (5, 6):
        errors.append("SEE-MG: o turno Tarde deve ter 5 (Fundamental) ou 6 (Ensino Médio) módulos-aula por dia.")
    if shift_rules.get("Noite") != "none":
        if shift_rules.get("Noite") != "medio":
            errors.append("SEE-MG: o turno Noite deve ofertar apenas Ensino Médio / Profissional (ou ficar inativo).")
        if shift_periods.get("Noite") not in (4, 5):
            errors.append("SEE-MG: o turno Noite deve ter 4 ou 5 módulos-aula por dia (20 a 25 aulas/semana).")
    if shift_rules.get("Integral") != "none" and shift_periods.get("Integral") not in (7, 9):
        errors.append("SEE-MG: o Tempo Integral (EMTI/EFTI) deve ter 9 módulos-aula/dia (45h/sem) ou 7 módulos-aula/dia (35h/sem).")
    if bell.get("lesson_minutes") != 50:
        errors.append("SEE-MG: a duração do módulo-aula diurno/integral deve ser exatamente 50 minutos.")
    if bell.get("lesson_minutes_Noite") not in (45, 50):
        errors.append("SEE-MG: a duração do módulo-aula noturno deve ser 50 minutos (padrão) ou 45 minutos.")
    if not (15 <= bell.get("break_minutes", 15) <= 20):
        errors.append("SEE-MG: o intervalo do turno regular (Manhã/Tarde) deve ter entre 15 e 20 minutos.")
    if not (10 <= bell.get("night_break_minutes", 15) <= 15):
        errors.append("SEE-MG: o intervalo do turno noturno deve ter entre 10 e 15 minutos.")
    if shift_rules.get("Integral") != "none":
        if not (60 <= bell.get("integral_lunch_minutes", 70) <= 80):
            errors.append("SEE-MG: no Tempo Integral, o Almoço / Intervalo Pedagógico é obrigatório e deve ter entre 60 e 80 minutos.")
        if not (15 <= bell.get("integral_break1_minutes", 15) <= 20):
            errors.append("SEE-MG: o 1º intervalo do Tempo Integral deve ter entre 15 e 20 minutos.")
        if shift_periods.get("Integral") == 9 and not (15 <= bell.get("integral_break2_minutes", 15) <= 20):
            errors.append("SEE-MG: no Tempo Integral de 9 aulas/dia, o 2º intervalo (tarde) deve ter entre 15 e 20 minutos.")
    return errors


def get_integral_lunch_after(settings_row, integral_periods=None):
    np_int = integral_periods or get_shift_periods(settings_row, "Integral")
    bell = parse_bell_schedule(settings_row.get("bell_schedule"))
    raw = bell.get("integral_lunch_after", 5 if np_int >= 8 else math.ceil(np_int / 2))
    return max(1, min(np_int - 1, int(raw)))


def map_to_physical_slot(settings_row, shift, period):
    if shift == "Manhã":
        return (0, period)
    if shift == "Tarde":
        return (1, period)
    if shift == "Noite":
        return (2, period)
    if shift == "Integral":
        lunch_after = get_integral_lunch_after(settings_row)
        if period < lunch_after:
            return (0, period)
        return (1, period - lunch_after)
    return (0, period)


def physical_slots_collide(settings_row, shift_a, period_a, shift_b, period_b):
    return map_to_physical_slot(settings_row, shift_a, period_a) == map_to_physical_slot(settings_row, shift_b, period_b)


def parse_bell_schedule(raw):
    bell = dict(DEFAULT_BELL_SCHEDULE)
    if isinstance(raw, str) and raw.strip():
        try:
            raw = json.loads(raw)
        except Exception:
            raw = {}
    if isinstance(raw, dict):
        for k in ("start_Manhã", "start_Tarde", "start_Noite", "start_Integral"):
            v = raw.get(k)
            if isinstance(v, str) and re.match(r"^\d{1,2}:\d{2}$", v.strip()):
                bell[k] = v.strip()
        int_bounds = {
            "lesson_minutes": (20, 120),
            "lesson_minutes_Noite": (30, 60),
            "break_after": (0, 11),
            "break_minutes": (0, 90),
            "night_break_after": (0, 11),
            "night_break_minutes": (0, 30),
            "integral_break1_after": (0, 11),
            "integral_break1_minutes": (0, 60),
            "integral_lunch_after": (1, 11),
            "integral_lunch_minutes": (0, 120),
            "integral_break2_after": (0, 11),
            "integral_break2_minutes": (0, 60),
        }
        for k, (lo, hi) in int_bounds.items():
            if k in raw and raw[k] is not None:
                bell[k] = max(lo, min(hi, int(raw[k])))
    return bell


def parse_priority_rules(raw):
    rules = dict(DEFAULT_PRIORITY_RULES)
    if isinstance(raw, str) and raw.strip():
        try:
            raw = json.loads(raw)
        except Exception:
            raw = {}
    if isinstance(raw, dict):
        for k in DEFAULT_PRIORITY_RULES:
            if k in raw:
                rules[k] = bool(raw[k])
    return rules


def normalize_category(cat):
    raw = str(cat or "").strip().lower()
    if any(w in raw for w in ("técnic", "tecnic", "seemg", "see-mg", "profission")):
        return "Técnico SEE-MG"
    if any(w in raw for w in ("fgb", "formação geral", "formacao geral")):
        return "Formação Geral Básica"
    if any(w in raw for w in ("integrad", "estudo orientado", "tutoria", "nivelamento", "práticas experimentais", "praticas experimentais")):
        return "Atividades Integradoras"
    if any(w in raw for w in ("itiner", "projeto de vida")):
        return "Itinerário Formativo"
    if "eletiv" in raw:
        return "Eletiva"
    return "BNCC"


def parse_syllabus_text(raw_text):
    items = []
    for raw_line in str(raw_text or "").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if re.match(r"^(disciplina|componente|subject|mat[eé]ria)[;,\t|]", line, re.I):
            continue
        parts = [p.strip() for p in re.split(r"[;\t|]", line) if p.strip()]
        if len(parts) < 2:
            parts = [p.strip() for p in re.split(r"\s+-\s+", line) if p.strip()]
        if not parts:
            continue
        subject_name = parts[0]
        weekly_lessons = 2
        annual_hours = 0
        category = "BNCC"
        room_type = ""
        area = ""
        notes = ""
        for token in parts[1:]:
            hm = re.match(r"^(\d+)\s*h(?:oras?)?$", token, re.I)
            lm = re.match(r"^(\d+)(?:\s*(?:aulas?|/sem|sem))?$", token, re.I)
            if hm:
                annual_hours = int(hm.group(1))
                weekly_lessons = max(1, min(20, round(annual_hours / 40)))
            elif lm:
                weekly_lessons = max(1, min(20, int(lm.group(1))))
            elif re.search(r"bncc|fgb|t[eé]cnic|see-?mg|integrad|itiner|eletiv|forma[cç][aã]o|projeto de vida", token, re.I):
                category = normalize_category(token)
            elif re.search(r"lab|quadra|oficina|sala|audit", token, re.I):
                room_type = token
            elif not area:
                area = token
            else:
                notes = f"{notes} · {token}" if notes else token
        is_tech = category == "Técnico SEE-MG"
        items.append(
            {
                "subject_name": subject_name,
                "area": area or ("Formação Técnica SEE-MG" if is_tech else "Base Nacional Comum"),
                "category": category,
                "weekly_lessons": weekly_lessons,
                "annual_hours": annual_hours or weekly_lessons * 40,
                "room_type": room_type,
                "allow_double": is_tech or bool(re.search(r"lab|oficina", room_type, re.I)),
                "notes": notes,
            }
        )
    return items


def parse_shift_rules(raw):
    rules = dict(DEFAULT_SHIFT_RULES)
    if isinstance(raw, str) and raw.strip():
        try:
            raw = json.loads(raw)
        except Exception:
            raw = {}
    if isinstance(raw, dict):
        for k in DEFAULT_SHIFT_RULES:
            if raw.get(k) in VALID_SHIFT_RULES:
                rules[k] = raw[k]
    return rules


def validate_class_shift(level, shift, shift_rules):
    rules = parse_shift_rules(shift_rules)
    rule = rules.get(shift, "both")
    is_fundamental = level in (
        "Ensino Fundamental",
        "Ensino Fundamental — Anos Iniciais",
        "Educação Infantil",
        "EJA — Ensino Fundamental",
    )
    is_medio_or_tech = level in (
        "Ensino Médio",
        "EJA — Ensino Médio",
        "Curso Técnico",
        "Educação Profissional",
    )
    if rule == "none":
        return f'O turno "{shift}" está configurado como inativo no perfil administrativo.'
    if rule == "fundamental" and not is_fundamental:
        return f'O turno "{shift}" permite apenas Educação Infantil / Ensino Fundamental (regra do perfil administrativo).'
    if rule == "medio" and not is_medio_or_tech:
        return f'O turno "{shift}" permite apenas Ensino Médio / EJA Médio / Técnico (regra do perfil administrativo).'
    return None


SCHEMA = """
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS settings (
 id INTEGER PRIMARY KEY CHECK(id=1), school_name TEXT DEFAULT 'Minha Escola',
 network_type TEXT DEFAULT 'Rede Pública / LDB Nacional', uf TEXT DEFAULT '', city TEXT DEFAULT '',
 school_weeks INTEGER DEFAULT 40,
 days_per_week INTEGER DEFAULT 5, periods_per_day INTEGER DEFAULT 6,
 see_mg_strict INTEGER DEFAULT 1,
 shift_rules TEXT DEFAULT '{"Manhã":"both","Tarde":"both","Noite":"medio","Integral":"both"}',
 shift_periods TEXT DEFAULT '{"Manhã":6,"Tarde":6,"Noite":4,"Integral":9}',
 priority_rules TEXT DEFAULT '{"bncc_first_periods":true,"tech_double_blocks":true,"avoid_bncc_consecutive":true,"minimize_teacher_gaps":true}',
 bell_schedule TEXT DEFAULT '{"start_Manhã":"07:00","start_Tarde":"13:00","start_Noite":"19:00","start_Integral":"07:00","lesson_minutes":50,"lesson_minutes_Noite":50,"break_after":3,"break_minutes":15,"night_break_after":2,"night_break_minutes":15,"integral_break1_after":3,"integral_break1_minutes":15,"integral_lunch_after":5,"integral_lunch_minutes":70,"integral_break2_after":7,"integral_break2_minutes":15}'
);
INSERT OR IGNORE INTO settings(id) VALUES(1);
CREATE TABLE IF NOT EXISTS syllabi (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
 modality TEXT DEFAULT 'Técnico Integrado SEE-MG', description TEXT DEFAULT '',
 items_json TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS classes (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
 level TEXT NOT NULL DEFAULT 'Ensino Médio', year TEXT DEFAULT '', shift TEXT DEFAULT 'Manhã'
);
CREATE TABLE IF NOT EXISTS subjects (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
 area TEXT DEFAULT '', category TEXT DEFAULT 'BNCC', room_type TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS teachers (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
 email TEXT DEFAULT '', max_weekly INTEGER DEFAULT 30
);
CREATE TABLE IF NOT EXISTS teacher_subjects (
 teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
 subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
 PRIMARY KEY(teacher_id, subject_id)
);
CREATE TABLE IF NOT EXISTS availability (
 id INTEGER PRIMARY KEY AUTOINCREMENT, teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
 day INTEGER NOT NULL, period INTEGER NOT NULL, available INTEGER NOT NULL DEFAULT 1,
 UNIQUE(teacher_id, day, period)
);
CREATE TABLE IF NOT EXISTS rooms (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
 room_type TEXT DEFAULT 'Sala comum', capacity INTEGER DEFAULT 40
);
CREATE TABLE IF NOT EXISTS requirements (
 id INTEGER PRIMARY KEY AUTOINCREMENT, class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
 subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
 teacher_id INTEGER REFERENCES teachers(id) ON DELETE SET NULL,
 lessons_per_week INTEGER NOT NULL, room_id INTEGER REFERENCES rooms(id) ON DELETE SET NULL,
 UNIQUE(class_id, subject_id)
);
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 username TEXT NOT NULL UNIQUE,
 email TEXT DEFAULT '',
 name TEXT NOT NULL,
 role TEXT NOT NULL DEFAULT 'Usuário',
 password_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_logs (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 timestamp TEXT NOT NULL,
 username TEXT NOT NULL,
 role TEXT NOT NULL,
 action TEXT NOT NULL,
 detail TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS timetable (
 id INTEGER PRIMARY KEY AUTOINCREMENT, class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
 subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
 teacher_id INTEGER REFERENCES teachers(id) ON DELETE SET NULL,
 room_id INTEGER REFERENCES rooms(id) ON DELETE SET NULL, day INTEGER NOT NULL, period INTEGER NOT NULL,
 locked INTEGER NOT NULL DEFAULT 0,
 UNIQUE(class_id, day, period)
);
"""


def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db():
    c = db()
    c.executescript(SCHEMA)
    cols = [r["name"] for r in c.execute("PRAGMA table_info(settings)").fetchall()]
    if "shift_rules" not in cols:
        c.execute(
            "ALTER TABLE settings ADD COLUMN shift_rules TEXT DEFAULT ?",
            (json.dumps(DEFAULT_SHIFT_RULES, ensure_ascii=False),),
        )
    if "priority_rules" not in cols:
        c.execute(
            "ALTER TABLE settings ADD COLUMN priority_rules TEXT DEFAULT ?",
            (json.dumps(DEFAULT_PRIORITY_RULES, ensure_ascii=False),),
        )
    if "bell_schedule" not in cols:
        c.execute(
            "ALTER TABLE settings ADD COLUMN bell_schedule TEXT DEFAULT ?",
            (json.dumps(DEFAULT_BELL_SCHEDULE, ensure_ascii=False),),
        )
    if "shift_periods" not in cols:
        c.execute(
            "ALTER TABLE settings ADD COLUMN shift_periods TEXT DEFAULT ?",
            (json.dumps(DEFAULT_SHIFT_PERIODS, ensure_ascii=False),),
        )
    if "see_mg_strict" not in cols:
        c.execute("ALTER TABLE settings ADD COLUMN see_mg_strict INTEGER DEFAULT 1")
    if "network_type" not in cols:
        c.execute("ALTER TABLE settings ADD COLUMN network_type TEXT DEFAULT 'Rede Pública / LDB Nacional'")
    if "uf" not in cols:
        c.execute("ALTER TABLE settings ADD COLUMN uf TEXT DEFAULT ''")
    if "city" not in cols:
        c.execute("ALTER TABLE settings ADD COLUMN city TEXT DEFAULT ''")
    if "school_weeks" not in cols:
        c.execute("ALTER TABLE settings ADD COLUMN school_weeks INTEGER DEFAULT 40")
    tt_cols = [r["name"] for r in c.execute("PRAGMA table_info(timetable)").fetchall()]
    if "locked" not in tt_cols:
        c.execute("ALTER TABLE timetable ADD COLUMN locked INTEGER NOT NULL DEFAULT 0")
    user_cols = [r["name"] for r in c.execute("PRAGMA table_info(users)").fetchall()]
    if "email" not in user_cols:
        c.execute("ALTER TABLE users ADD COLUMN email TEXT DEFAULT ''")
    if c.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0:
        c.executemany(
            "INSERT OR IGNORE INTO users(username, email, name, role, password_hash) VALUES(?,?,?,?,?)",
            INITIAL_USERS,
        )
    else:
        for uname, uemail, _, _, _ in INITIAL_USERS:
            c.execute(
                "UPDATE users SET email=? WHERE LOWER(username)=? AND (email IS NULL OR TRIM(email)='')",
                (uemail, uname),
            )
    c.commit()
    c.close()


def rows(sql, args=()):
    c = db()
    try:
        r = c.execute(sql, args).fetchall()
        return [dict(x) for x in r]
    finally:
        c.close()


def execute(sql, args=()):
    c = db()
    try:
        cur = c.execute(sql, args)
        c.commit()
        return cur.lastrowid
    finally:
        c.close()


VALID_ROLES = {"Administrador", "Direção", "Coordenação", "Secretaria"}


def current_session_user():
    token = request.headers.get("X-Auth-Token", "").strip()
    return ACTIVE_TOKENS.get(token) if token else None


def log_audit(action, detail="", actor=None):
    user = actor or current_session_user() or {"username": "sistema", "role": "Sistema"}
    try:
        execute(
            "INSERT INTO audit_logs(timestamp, username, role, action, detail) VALUES(?,?,?,?,?)",
            (
                datetime.now(timezone.utc).isoformat(),
                str(user.get("username") or "sistema"),
                str(user.get("role") or "Sistema"),
                str(action or "EVENTO")[:64],
                str(detail or "")[:400],
            ),
        )
    except Exception:
        pass


@app.before_request
def require_api_auth():
    if not request.path.startswith("/api/"):
        return None
    if request.path in ("/api/auth/login", "/api/auth/logout"):
        return None
    token = request.headers.get("X-Auth-Token", "").strip()
    if not token or token not in ACTIVE_TOKENS:
        return jsonify(error="Autenticação obrigatória. Faça login para continuar."), 401
    return None


def normalize_ident(val):
    s = str(val or "").strip().strip("`'\"").strip()
    s = unicodedata.normalize("NFD", s)
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    return s.lower()


@app.post("/api/auth/login")
def auth_login():
    d = request.json or {}
    raw_ident = str(d.get("username") or "").strip().strip("`'\"").strip()
    ident_email = raw_ident.lower()
    ident_norm = normalize_ident(raw_ident)
    raw_pass = str(d.get("password") or "")
    pass_candidates = []
    for cand in (raw_pass, raw_pass.strip(), raw_pass.strip().strip("`").strip()):
        if cand and cand not in pass_candidates:
            pass_candidates.append(cand)
    if not ident_norm or not pass_candidates:
        return jsonify(error="Informe usuário ou e-mail institucional e senha."), 400
    all_users = rows("SELECT * FROM users")
    u = next(
        (
            row
            for row in all_users
            if (row.get("email") and str(row["email"]).strip().lower() == ident_email)
            or normalize_ident(row["username"]) == ident_norm
            or normalize_ident(row["name"]) == ident_norm
            or normalize_ident(row["role"]) == ident_norm
        ),
        None,
    )
    if not u:
        return jsonify(error="Usuário ou e-mail institucional não encontrado no banco de dados."), 401
    if not any(check_password_hash(u["password_hash"], p) for p in pass_candidates):
        return jsonify(error="Senha incorreta para este usuário."), 401
    token = secrets.token_urlsafe(32)
    user_info = {
        "username": u["username"],
        "email": u.get("email") or "",
        "name": u["name"],
        "role": u["role"],
    }
    ACTIVE_TOKENS[token] = user_info
    log_audit("LOGIN", f"Acesso autenticado no servidor ({ident_email}).", user_info)
    return jsonify(ok=True, token=token, user=user_info)


@app.post("/api/auth/logout")
def auth_logout():
    token = request.headers.get("X-Auth-Token", "").strip()
    if not token:
        d = request.get_json(silent=True) or {}
        token = str(d.get("token") or "").strip()
    if token:
        prev = ACTIVE_TOKENS.pop(token, None)
        if prev:
            log_audit("LOGOUT", "Sessão encerrada.", prev)
    return jsonify(ok=True)


@app.post("/api/auth/change-password")
def auth_change_password():
    session_user = current_session_user()
    if not session_user:
        return jsonify(error="Sessão inválida. Faça login novamente."), 401
    d = request.json or {}
    current_password = str(d.get("current_password") or "")
    new_password = str(d.get("new_password") or "")
    if len(new_password) < 6:
        return jsonify(error="A nova senha deve ter pelo menos 6 caracteres."), 400
    found = rows("SELECT * FROM users WHERE username=?", (session_user["username"],))
    if not found or not check_password_hash(found[0]["password_hash"], current_password):
        return jsonify(error="Senha atual incorreta."), 400
    new_hash = generate_password_hash(new_password, method="pbkdf2:sha256:600000")
    execute("UPDATE users SET password_hash=? WHERE id=?", (new_hash, found[0]["id"]))
    log_audit("PASSWORD_CHANGE", "Usuário alterou a própria senha.", session_user)
    return jsonify(ok=True, message="Senha alterada com sucesso.")


@app.get("/api/auth/users")
def list_users_api():
    session_user = current_session_user()
    if not session_user or session_user.get("role") != "Administrador":
        return jsonify(error="Apenas o Administrador pode gerenciar usuários."), 403
    users = rows("SELECT username, email, name, role FROM users ORDER BY username")
    return jsonify(ok=True, users=users)


@app.post("/api/auth/users")
def create_user_api():
    session_user = current_session_user()
    if not session_user or session_user.get("role") != "Administrador":
        return jsonify(error="Apenas o Administrador pode criar usuários."), 403
    d = request.json or {}
    username = str(d.get("username") or "").strip().lower()
    email = str(d.get("email") or "").strip().lower()
    name = str(d.get("name") or "").strip()
    role = str(d.get("role") or "Secretaria").strip()
    password = str(d.get("password") or "")
    if not re.match(r"^[a-z0-9._-]{3,32}$", username):
        return jsonify(error="Usuário inválido (3 a 32 caracteres: a-z, 0-9, ., -, _)."), 400
    if email and not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
        return jsonify(error="Informe um e-mail institucional válido."), 400
    if email:
        dup_email = rows("SELECT id FROM users WHERE LOWER(email)=?", (email,))
        if dup_email:
            return jsonify(error=f'O e-mail institucional "{email}" já está cadastrado.'), 400
    if not name:
        return jsonify(error="Informe o nome completo ou setor do usuário."), 400
    if role not in VALID_ROLES:
        role = "Secretaria"
    if len(password) < 6:
        return jsonify(error="A senha inicial deve ter pelo menos 6 caracteres."), 400
    try:
        pw_hash = generate_password_hash(password, method="pbkdf2:sha256:600000")
        execute(
            "INSERT INTO users(username, email, name, role, password_hash) VALUES(?,?,?,?,?)",
            (username, email, name, role, pw_hash),
        )
        log_audit("USER_CREATED", f"Usuário {username} ({email or 'sem e-mail'} · {role}) criado.", session_user)
        return jsonify(ok=True, message=f'Usuário "{username}" criado com sucesso.')
    except sqlite3.IntegrityError:
        return jsonify(error=f'Já existe um usuário "{username}".'), 400


@app.post("/api/auth/users/<username>/password")
def reset_user_password_api(username):
    session_user = current_session_user()
    if not session_user or session_user.get("role") != "Administrador":
        return jsonify(error="Apenas o Administrador pode redefinir senhas."), 403
    target = str(username or "").strip().lower()
    d = request.json or {}
    new_password = str(d.get("new_password") or "")
    if len(new_password) < 6:
        return jsonify(error="A nova senha deve ter pelo menos 6 caracteres."), 400
    found = rows("SELECT id FROM users WHERE LOWER(username)=?", (target,))
    if not found:
        return jsonify(error="Usuário não encontrado."), 404
    pw_hash = generate_password_hash(new_password, method="pbkdf2:sha256:600000")
    execute("UPDATE users SET password_hash=? WHERE id=?", (pw_hash, found[0]["id"]))
    log_audit("USER_PASSWORD_RESET", f"Senha de {target} redefinida pelo administrador.", session_user)
    return jsonify(ok=True, message=f'Senha de "{target}" redefinida.')


@app.delete("/api/auth/users/<username>")
def delete_user_api(username):
    session_user = current_session_user()
    if not session_user or session_user.get("role") != "Administrador":
        return jsonify(error="Apenas o Administrador pode excluir usuários."), 403
    target = str(username or "").strip().lower()
    if session_user["username"].lower() == target:
        return jsonify(error="Você não pode excluir o usuário conectado no momento."), 400
    found = rows("SELECT id, role FROM users WHERE LOWER(username)=?", (target,))
    if not found:
        return jsonify(error="Usuário não encontrado."), 404
    if found[0]["role"] == "Administrador":
        admins = rows("SELECT COUNT(*) AS cnt FROM users WHERE role='Administrador'")[0]["cnt"]
        if admins <= 1:
            return jsonify(error="Não é possível excluir o último Administrador do sistema."), 400
    execute("DELETE FROM users WHERE id=?", (found[0]["id"],))
    log_audit("USER_DELETED", f"Usuário {target} removido.", session_user)
    return jsonify(ok=True, message=f'Usuário "{target}" removido.')


@app.get("/api/audit")
def get_audit_logs_api():
    session_user = current_session_user()
    if not session_user or session_user.get("role") not in ("Administrador", "Direção"):
        return jsonify(error="Apenas Administrador e Direção podem consultar o log de auditoria."), 403
    limit = max(1, min(300, int(request.args.get("limit", 120) or 120)))
    logs = rows("SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?", (limit,))
    return jsonify(ok=True, logs=logs)


@app.post("/api/audit")
def add_audit_log_api():
    session_user = current_session_user()
    if not session_user:
        return jsonify(error="Sessão inválida."), 401
    d = request.json or {}
    log_audit(d.get("action") or "EVENTO", d.get("detail") or "", session_user)
    return jsonify(ok=True)


@app.route("/")
def index():
    index_path = os.path.join(APP_DIR, "index.html")
    with open(index_path, "r", encoding="utf-8") as f:
        html = f.read()
    html = html.replace(
        '<meta name="hie-mode" content="browser">',
        '<meta name="hie-mode" content="server">',
    )
    return Response(html, mimetype="text/html")


@app.get("/api/data")
def data():
    s = rows("SELECT * FROM settings WHERE id=1")[0]
    s["see_mg_strict"] = bool(s.get("see_mg_strict", 1))
    s["shift_rules"] = parse_shift_rules(s.get("shift_rules"))
    s["shift_periods"] = parse_shift_periods(s.get("shift_periods"), s.get("periods_per_day", 6))
    s["priority_rules"] = parse_priority_rules(s.get("priority_rules"))
    s["bell_schedule"] = parse_bell_schedule(s.get("bell_schedule"))
    avail_rows = rows("SELECT teacher_id, day, period, available FROM availability WHERE available=0")
    availability = {f"{x['teacher_id']}_{x['day']}_{x['period']}": 0 for x in avail_rows}
    syllabi_rows = rows("SELECT * FROM syllabi ORDER BY name")
    for sy in syllabi_rows:
        try:
            sy["items"] = json.loads(sy.pop("items_json", "[]"))
        except Exception:
            sy["items"] = []
    return jsonify(
        {
            "settings": s,
            "classes": rows("SELECT * FROM classes ORDER BY name"),
            "subjects": rows("SELECT * FROM subjects ORDER BY name"),
            "teachers": rows("SELECT * FROM teachers ORDER BY name"),
            "rooms": rows("SELECT * FROM rooms ORDER BY name"),
            "syllabi": syllabi_rows,
            "availability": availability,
            "requirements": rows(
                """SELECT r.*, c.name class_name, s.name subject_name, t.name teacher_name, rm.name room_name
                FROM requirements r
                JOIN classes c ON c.id=r.class_id
                JOIN subjects s ON s.id=r.subject_id
                LEFT JOIN teachers t ON t.id=r.teacher_id
                LEFT JOIN rooms rm ON rm.id=r.room_id
                ORDER BY c.name, s.name"""
            ),
            "timetable": rows(
                """SELECT tt.*, c.name class_name, s.name subject_name, s.category subject_category,
                t.name teacher_name, rm.name room_name
                FROM timetable tt
                JOIN classes c ON c.id=tt.class_id
                JOIN subjects s ON s.id=tt.subject_id
                LEFT JOIN teachers t ON t.id=tt.teacher_id
                LEFT JOIN rooms rm ON rm.id=tt.room_id
                ORDER BY c.name, tt.day, tt.period"""
            ),
        }
    )


@app.post("/api/settings")
def save_settings():
    d = request.json or {}
    nd = max(1, min(6, int(d.get("days_per_week", 5))))
    np = max(1, min(12, int(d.get("periods_per_day", 6))))
    see_mg_strict = d.get("see_mg_strict", True) is not False
    shift_rules = parse_shift_rules(d.get("shift_rules"))
    shift_periods = parse_shift_periods(d.get("shift_periods"), np)
    priority_rules = parse_priority_rules(d.get("priority_rules"))
    bell_schedule = parse_bell_schedule(d.get("bell_schedule"))
    if see_mg_strict:
        errs = validate_see_mg_settings(nd, shift_rules, shift_periods, bell_schedule)
        if errs:
            return jsonify(error=errs[0], errors=errs), 400
    execute(
        "UPDATE settings SET school_name=?, network_type=?, uf=?, city=?, school_weeks=?, days_per_week=?, periods_per_day=?, see_mg_strict=?, shift_rules=?, shift_periods=?, priority_rules=?, bell_schedule=? WHERE id=1",
        (
            str(d.get("school_name", "Minha Escola")).strip() or "Minha Escola",
            str(d.get("network_type", "Rede Pública / LDB Nacional")).strip(),
            str(d.get("uf", "")).strip().upper()[:2],
            str(d.get("city", "")).strip(),
            max(20, min(48, int(d.get("school_weeks", 40) or 40))),
            nd,
            np,
            1 if see_mg_strict else 0,
            json.dumps(shift_rules, ensure_ascii=False),
            json.dumps(shift_periods, ensure_ascii=False),
            json.dumps(priority_rules, ensure_ascii=False),
            json.dumps(bell_schedule, ensure_ascii=False),
        ),
    )
    return jsonify(ok=True)


@app.post("/api/<kind>")
def create_item(kind):
    d = request.json or {}
    try:
        if kind == "classes":
            name = str(d.get("name") or "").strip()
            if not name:
                return jsonify(error="Informe o nome da turma."), 400
            level = d.get("level", "Ensino Médio")
            shift = d.get("shift", "Manhã")
            s = rows("SELECT shift_rules FROM settings WHERE id=1")[0]
            err = validate_class_shift(level, shift, s.get("shift_rules"))
            if err:
                return jsonify(error=err), 400
            execute(
                "INSERT INTO classes(name,level,year,shift) VALUES(?,?,?,?)",
                (name, level, d.get("year", ""), shift),
            )
        elif kind == "subjects":
            name = str(d.get("name") or "").strip()
            if not name:
                return jsonify(error="Informe o nome da disciplina."), 400
            execute(
                "INSERT INTO subjects(name,area,category,room_type) VALUES(?,?,?,?)",
                (name, d.get("area", ""), d.get("category", "BNCC"), d.get("room_type", "")),
            )
        elif kind == "teachers":
            name = str(d.get("name") or "").strip()
            if not name:
                return jsonify(error="Informe o nome do professor."), 400
            execute(
                "INSERT INTO teachers(name,email,max_weekly) VALUES(?,?,?)",
                (name, d.get("email", ""), max(1, int(d.get("max_weekly", 30) or 30))),
            )
        elif kind == "rooms":
            name = str(d.get("name") or "").strip()
            if not name:
                return jsonify(error="Informe o nome da sala."), 400
            execute(
                "INSERT INTO rooms(name,room_type,capacity) VALUES(?,?,?)",
                (name, d.get("room_type", "Sala comum"), max(1, int(d.get("capacity", 40) or 40))),
            )
        elif kind == "requirements":
            execute(
                """INSERT INTO requirements(class_id,subject_id,teacher_id,lessons_per_week,room_id)
                VALUES(?,?,?,?,?)""",
                (
                    int(d["class_id"]),
                    int(d["subject_id"]),
                    int(d["teacher_id"]) if d.get("teacher_id") else None,
                    max(1, int(d["lessons_per_week"])),
                    int(d["room_id"]) if d.get("room_id") else None,
                ),
            )
        elif kind == "syllabi":
            items = d.get("items") or parse_syllabus_text(d.get("raw_text", ""))
            if not items:
                return jsonify(error="Informe ao menos um componente curricular na ementa."), 400
            execute(
                "INSERT INTO syllabi(name,modality,description,items_json) VALUES(?,?,?,?)",
                (
                    d["name"].strip(),
                    d.get("modality", "Técnico Integrado SEE-MG"),
                    d.get("description", ""),
                    json.dumps(items, ensure_ascii=False),
                ),
            )
        else:
            return jsonify(error="Tipo inválido"), 400
        return jsonify(ok=True)
    except sqlite3.IntegrityError as e:
        return jsonify(error="Registro duplicado ou referência inválida: " + str(e)), 400
    except Exception as e:
        return jsonify(error=str(e)), 400


@app.put("/api/<kind>/<int:item_id>")
def update_item(kind, item_id):
    d = request.json or {}
    try:
        if kind == "classes":
            level = d.get("level", "Ensino Médio")
            shift = d.get("shift", "Manhã")
            s = rows("SELECT shift_rules FROM settings WHERE id=1")[0]
            err = validate_class_shift(level, shift, s.get("shift_rules"))
            if err:
                return jsonify(error=err), 400
            execute(
                "UPDATE classes SET name=?, level=?, year=?, shift=? WHERE id=?",
                (d["name"].strip(), level, d.get("year", ""), shift, item_id),
            )
        elif kind == "subjects":
            execute(
                "UPDATE subjects SET name=?, area=?, category=?, room_type=? WHERE id=?",
                (d["name"].strip(), d.get("area", ""), d.get("category", "BNCC"), d.get("room_type", ""), item_id),
            )
        elif kind == "teachers":
            execute(
                "UPDATE teachers SET name=?, email=?, max_weekly=? WHERE id=?",
                (d["name"].strip(), d.get("email", ""), max(1, int(d.get("max_weekly", 30))), item_id),
            )
        elif kind == "rooms":
            execute(
                "UPDATE rooms SET name=?, room_type=?, capacity=? WHERE id=?",
                (d["name"].strip(), d.get("room_type", "Sala comum"), max(1, int(d.get("capacity", 40))), item_id),
            )
        elif kind == "requirements":
            execute(
                "UPDATE requirements SET teacher_id=?, lessons_per_week=?, room_id=? WHERE id=?",
                (
                    int(d["teacher_id"]) if d.get("teacher_id") else None,
                    max(1, int(d.get("lessons_per_week", 1))),
                    int(d["room_id"]) if d.get("room_id") else None,
                    item_id,
                ),
            )
        elif kind == "syllabi":
            items = d.get("items") or parse_syllabus_text(d.get("raw_text", ""))
            if not items:
                return jsonify(error="Informe ao menos um componente curricular na ementa."), 400
            execute(
                "UPDATE syllabi SET name=?, modality=?, description=?, items_json=? WHERE id=?",
                (
                    d["name"].strip(),
                    d.get("modality", "Técnico Integrado SEE-MG"),
                    d.get("description", ""),
                    json.dumps(items, ensure_ascii=False),
                    item_id,
                ),
            )
        else:
            return jsonify(error="Tipo inválido"), 400
        return jsonify(ok=True)
    except sqlite3.IntegrityError as e:
        return jsonify(error="Registro duplicado ou referência inválida: " + str(e)), 400
    except Exception as e:
        return jsonify(error=str(e)), 400


@app.post("/api/timetable/move")
def move_or_swap_timetable():
    d = request.json or {}
    cid = int(d["class_id"])
    fd, fp = int(d["from_day"]), int(d["from_period"])
    td, tp = int(d["to_day"]), int(d["to_period"])
    if fd == td and fp == tp:
        return jsonify(ok=True, noop=True)

    c = db()
    tt_rows = [
        dict(r)
        for r in c.execute(
            """SELECT tt.*, c.name class_name, c.shift class_shift, t.name teacher_name, rm.name room_name
            FROM timetable tt
            JOIN classes c ON c.id=tt.class_id
            LEFT JOIN teachers t ON t.id=tt.teacher_id
            LEFT JOIN rooms rm ON rm.id=tt.room_id"""
        ).fetchall()
    ]
    avail = {
        (r["teacher_id"], r["day"], r["period"]): r["available"]
        for r in c.execute("SELECT teacher_id, day, period, available FROM availability WHERE available=0").fetchall()
    }
    src = next((r for r in tt_rows if r["class_id"] == cid and r["day"] == fd and r["period"] == fp), None)
    if not src:
        c.close()
        return jsonify(error="Aula de origem não encontrada."), 400
    if src["locked"]:
        c.close()
        return jsonify(error="Esta aula está travada. Destrave-a antes de mover."), 400
    dst = next((r for r in tt_rows if r["class_id"] == cid and r["day"] == td and r["period"] == tp), None)
    if dst and dst["locked"]:
        c.close()
        return jsonify(error="A aula do horário de destino está travada."), 400

    settings_row = dict(c.execute("SELECT * FROM settings WHERE id=1").fetchone())
    nd = max(1, min(6, int(settings_row.get("days_per_week", 5))))
    cls_info = c.execute("SELECT shift, level FROM classes WHERE id=?", (cid,)).fetchone()
    shift = (cls_info["shift"] if cls_info else src["class_shift"]) or "Manhã"
    class_np = get_shift_periods(settings_row, shift, cls_info["level"] if cls_info else None)
    if td < 0 or td >= nd or tp < 0 or tp >= class_np:
        c.close()
        return jsonify(error="Horário de destino fora da grade configurada para este turno."), 400

    def check(lesson, day, period, ignore):
        if not lesson:
            return None
        tid, rid = lesson["teacher_id"], lesson["room_id"]
        if tid and avail.get((tid, day, period), 1) == 0:
            return f"{lesson['teacher_name'] or 'Professor'} está indisponível neste dia/horário."
        for o in tt_rows:
            if o["id"] == lesson["id"] or (ignore and o["id"] == ignore["id"]):
                continue
            if o["day"] != day:
                continue
            if not physical_slots_collide(settings_row, shift, period, o["class_shift"] or "Manhã", o["period"]):
                continue
            if tid and o["teacher_id"] == tid:
                return f"Conflito de professor: {lesson['teacher_name']} já leciona em {o['class_name']}."
            if rid and o["room_id"] == rid:
                return f"Conflito de sala: {lesson['room_name']} já está ocupada por {o['class_name']}."
        return None

    err = check(src, td, tp, dst) or (check(dst, fd, fp, src) if dst else None)
    if err:
        c.close()
        return jsonify(error=err), 400

    if dst:
        c.execute("UPDATE timetable SET day=?, period=? WHERE id=?", (-1, -1, src["id"]))
        c.execute("UPDATE timetable SET day=?, period=? WHERE id=?", (fd, fp, dst["id"]))
        c.execute("UPDATE timetable SET day=?, period=? WHERE id=?", (td, tp, src["id"]))
    else:
        c.execute("UPDATE timetable SET day=?, period=? WHERE id=?", (td, tp, src["id"]))
    c.commit()
    c.close()
    return jsonify(ok=True, isSwap=bool(dst))


@app.post("/api/timetable/lock")
def toggle_lock_timetable():
    d = request.json or {}
    cid, day, period = int(d["class_id"]), int(d["day"]), int(d["period"])
    c = db()
    row = c.execute(
        "SELECT id, locked FROM timetable WHERE class_id=? AND day=? AND period=?",
        (cid, day, period),
    ).fetchone()
    if not row:
        c.close()
        return jsonify(error="Aula não encontrada."), 404
    new_val = 0 if row["locked"] else 1
    c.execute("UPDATE timetable SET locked=? WHERE id=?", (new_val, row["id"]))
    c.commit()
    c.close()
    return jsonify(ok=True, locked=bool(new_val))


@app.post("/api/timetable/unlock-all")
def unlock_all_timetable():
    execute("UPDATE timetable SET locked=0")
    return jsonify(ok=True)


@app.patch("/api/requirements/<int:item_id>")
def patch_requirement(item_id):
    d = request.json or {}
    if "teacher_id" in d:
        tid = int(d["teacher_id"]) if d["teacher_id"] else None
        execute("UPDATE requirements SET teacher_id=? WHERE id=?", (tid, item_id))
    return jsonify(ok=True)


@app.post("/api/syllabi/apply")
def apply_syllabus():
    d = request.json or {}
    sid = int(d.get("syllabus_id") or 0)
    cid = int(d.get("class_id") or 0)
    syls = rows("SELECT * FROM syllabi WHERE id=?", (sid,))
    cls_rows = rows("SELECT * FROM classes WHERE id=?", (cid,))
    if not syls or not cls_rows:
        return jsonify(error="Ementa ou turma não encontrada."), 404
    syl = syls[0]
    items = json.loads(syl.get("items_json") or "[]")
    c = db()
    linked = 0
    for it in items:
        sub_name = str(it.get("subject_name") or "").strip()
        if not sub_name:
            continue
        c.execute(
            "INSERT OR IGNORE INTO subjects(name,area,category,room_type) VALUES(?,?,?,?)",
            (sub_name, it.get("area", ""), it.get("category", "BNCC"), it.get("room_type", "")),
        )
        subj_id = c.execute("SELECT id FROM subjects WHERE name=?", (sub_name,)).fetchone()[0]
        room_id = None
        if it.get("room_type"):
            rm = c.execute("SELECT id FROM rooms WHERE LOWER(room_type)=LOWER(?)", (it["room_type"],)).fetchone()
            if rm:
                room_id = rm[0]
        lessons = max(1, int(it.get("weekly_lessons") or 2))
        c.execute(
            """INSERT INTO requirements(class_id,subject_id,teacher_id,lessons_per_week,room_id)
            VALUES(?,?,?,?,?)
            ON CONFLICT(class_id,subject_id) DO UPDATE SET
              lessons_per_week=excluded.lessons_per_week,
              room_id=COALESCE(requirements.room_id, excluded.room_id)""",
            (cid, subj_id, None, lessons, room_id),
        )
        linked += 1
    c.commit()
    c.close()
    return jsonify(ok=True, message=f'Ementa "{syl["name"]}" aplicada ({linked} cargas vinculadas). Associe os professores em Cargas horárias.')


@app.delete("/api/<kind>/<int:item_id>")
def delete_item(kind, item_id):
    tables = {
        "classes": "classes",
        "subjects": "subjects",
        "teachers": "teachers",
        "rooms": "rooms",
        "requirements": "requirements",
        "syllabi": "syllabi",
    }
    if kind not in tables:
        return jsonify(error="Tipo inválido"), 400
    c = db()
    try:
        # Limpa referências na grade (compatível com bancos já existentes sem ON DELETE CASCADE/SET NULL)
        if kind == "subjects":
            c.execute("DELETE FROM timetable WHERE subject_id=?", (item_id,))
        elif kind == "teachers":
            c.execute("UPDATE timetable SET teacher_id=NULL WHERE teacher_id=?", (item_id,))
        elif kind == "rooms":
            c.execute("UPDATE timetable SET room_id=NULL WHERE room_id=?", (item_id,))
        c.execute(f"DELETE FROM {tables[kind]} WHERE id=?", (item_id,))
        c.commit()
        return jsonify(ok=True)
    except Exception as e:
        return jsonify(error="Erro ao excluir registro: " + str(e)), 400
    finally:
        c.close()


@app.post("/api/availability")
def set_availability():
    d = request.json or {}
    execute(
        """INSERT INTO availability(teacher_id,day,period,available) VALUES(?,?,?,?)
        ON CONFLICT(teacher_id,day,period) DO UPDATE SET available=excluded.available""",
        (int(d["teacher_id"]), int(d["day"]), int(d["period"]), int(d["available"])),
    )
    return jsonify(ok=True)


@app.post("/api/availability/batch")
def set_availability_batch():
    d = request.json or {}
    tid = int(d["teacher_id"])
    day = int(d["day"])
    val = int(d["available"])
    periods = d.get("periods", [])
    c = db()
    for p in periods:
        c.execute(
            """INSERT INTO availability(teacher_id,day,period,available) VALUES(?,?,?,?)
            ON CONFLICT(teacher_id,day,period) DO UPDATE SET available=excluded.available""",
            (tid, day, int(p), val),
        )
    c.commit()
    c.close()
    return jsonify(ok=True)


def build_schedule():
    settings = rows("SELECT * FROM settings WHERE id=1")[0]
    nd = max(1, min(6, int(settings["days_per_week"])))
    classes = rows("SELECT * FROM classes")
    reqs = rows(
        """SELECT r.*, c.name class_name, c.shift class_shift, c.level class_level, s.name subject_name, s.category subject_category,
        s.room_type, t.name teacher_name, t.max_weekly, rm.room_type assigned_room_type
        FROM requirements r
        JOIN classes c ON c.id=r.class_id
        JOIN subjects s ON s.id=r.subject_id
        LEFT JOIN teachers t ON t.id=r.teacher_id
        LEFT JOIN rooms rm ON rm.id=r.room_id"""
    )
    teachers = rows("SELECT * FROM teachers")
    if not classes:
        return [], ["Cadastre ao menos uma turma."]
    if not reqs:
        return [], ["Cadastre as cargas horárias das disciplinas."]

    shift_rules = parse_shift_rules(settings.get("shift_rules"))
    shift_errors = []
    for c in classes:
        err = validate_class_shift(c["level"], c["shift"], shift_rules)
        if err:
            shift_errors.append(f"Turma {c['name']}: {err}")
    if shift_errors:
        return [], shift_errors

    availability = {
        (x["teacher_id"], x["day"], x["period"]): x["available"]
        for x in rows("SELECT * FROM availability")
    }

    teacher_load = Counter()
    teacher_shift_load = Counter()
    for r in reqs:
        if not r["teacher_id"]:
            return [], [f"Defina um professor para {r['subject_name']} — {r['class_name']}."]
        sh = r.get("class_shift") or "Manhã"
        teacher_load[r["teacher_id"]] += r["lessons_per_week"]
        teacher_shift_load[(r["teacher_id"], sh)] += r["lessons_per_week"]

    for tid, load in teacher_load.items():
        t = next(x for x in teachers if x["id"] == tid)
        if load > t["max_weekly"]:
            return [], [f"Carga atribuída a {t['name']} ({load}) excede o limite semanal ({t['max_weekly']})."]
        for sh in ("Manhã", "Tarde", "Noite", "Integral"):
            s_load = teacher_shift_load[(tid, sh)]
            if not s_load:
                continue
            sh_np = get_shift_periods(settings, sh)
            avail_slots = sum(
                1 for d in range(nd) for p in range(sh_np) if availability.get((tid, d, p), 1) != 0
            )
            if s_load > avail_slots:
                return [], [
                    f"{t['name']} possui {s_load} aulas no turno {sh}, mas apenas {avail_slots} períodos disponíveis."
                ]

    for c in classes:
        sh = c.get("shift") or "Manhã"
        sh_np = get_shift_periods(settings, sh, c.get("level"))
        class_slots = nd * sh_np
        total = sum(x["lessons_per_week"] for x in reqs if x["class_id"] == c["id"])
        if total > class_slots:
            return [], [
                f"{c['name']} ({sh}): carga semanal de {total} aulas supera os {class_slots} horários disponíveis ({sh_np} aulas/dia)."
            ]

    priority_rules = parse_priority_rules(settings.get("priority_rules"))
    max_np = max([get_shift_periods(settings, c.get("shift") or "Manhã", c.get("level")) for c in classes] + [int(settings["periods_per_day"])])

    existing_locked = rows("SELECT * FROM timetable WHERE locked=1")
    class_info_map = {c["id"]: (c.get("shift") or "Manhã", c.get("level")) for c in classes}
    locked_by_key = {}
    for lt in existing_locked:
        c_sh, c_lv = class_info_map.get(lt["class_id"], ("Manhã", None))
        c_np = get_shift_periods(settings, c_sh, c_lv)
        if 0 <= lt["day"] < nd and 0 <= lt["period"] < c_np:
            locked_by_key.setdefault((lt["class_id"], lt["subject_id"]), []).append((lt["day"], lt["period"]))

    locked_lessons = []
    lessons = []
    for r in reqs:
        sh = r.get("class_shift") or "Manhã"
        c_np = get_shift_periods(settings, sh, r.get("class_level"))
        lunch_after = get_integral_lunch_after(settings, c_np) if sh == "Integral" else -1
        prime_cutoff = lunch_after if sh == "Integral" else math.ceil(c_np / 2)
        if r["lessons_per_week"] > nd * c_np:
            return [], [f"{r['class_name']}: {r['subject_name']} excede o total de períodos semanais do turno {sh}."]
        cat = r.get("subject_category") or "BNCC"
        is_bncc = cat in ("BNCC", "Formação Geral Básica")
        is_tech = cat in ("Técnico SEE-MG", "Curso Técnico")
        priority_tier = 0 if is_tech else (1 if is_bncc else (2 if cat == "Atividades Integradoras" else 3))

        pinned = locked_by_key.get((r["class_id"], r["subject_id"]), [])[: r["lessons_per_week"]]
        for idx, (ld, lp) in enumerate(pinned):
            if availability.get((r["teacher_id"], ld, lp), 1) == 0:
                return [], [f"Aula travada inválida: {r['teacher_name']} indisponível em {r['class_name']} ({r['subject_name']})."]
            locked_lessons.append(
                {
                    "class_id": r["class_id"],
                    "class_name": r["class_name"],
                    "shift": sh,
                    "class_np": c_np,
                    "lunch_after": lunch_after,
                    "prime_cutoff": prime_cutoff,
                    "subject_id": r["subject_id"],
                    "subject_name": r["subject_name"],
                    "teacher_id": r["teacher_id"],
                    "teacher_name": r["teacher_name"],
                    "room_id": r["room_id"],
                    "is_bncc": is_bncc,
                    "is_tech": is_tech,
                    "priority_tier": priority_tier,
                    "day": ld,
                    "period": lp,
                    "locked": 1,
                    "unit": idx,
                }
            )
        for n in range(r["lessons_per_week"] - len(pinned)):
            lessons.append(
                {
                    "class_id": r["class_id"],
                    "class_name": r["class_name"],
                    "shift": sh,
                    "class_np": c_np,
                    "lunch_after": lunch_after,
                    "prime_cutoff": prime_cutoff,
                    "subject_id": r["subject_id"],
                    "subject_name": r["subject_name"],
                    "teacher_id": r["teacher_id"],
                    "teacher_name": r["teacher_name"],
                    "room_id": r["room_id"],
                    "is_bncc": is_bncc,
                    "is_tech": is_tech,
                    "priority_tier": priority_tier,
                    "locked": 0,
                    "unit": len(pinned) + n,
                }
            )

    best = None
    best_score = 10**9

    for attempt in range(6):
        rng = random.Random(17 + attempt * 1013)
        assigned = []
        used_class = set()
        used_teacher = set()
        used_room = set()
        class_day_count = Counter()
        class_subj_day_count = Counter()
        class_subj_slots = set()
        nodes = 0

        for L in locked_lessons:
            cid, sid, tid, rid, d, p = L["class_id"], L["subject_id"], L["teacher_id"], L["room_id"], L["day"], L["period"]
            band, bp = map_to_physical_slot(settings, L["shift"], p)
            if (cid, d, p) in used_class:
                return [], [f"Conflito entre aulas travadas na turma {L['class_name']}."]
            if (tid, band, d, bp) in used_teacher:
                return [], [f"Conflito de professor em aulas travadas: {L['teacher_name']}."]
            if rid and (rid, band, d, bp) in used_room:
                return [], [f"Conflito de sala em aulas travadas na turma {L['class_name']}."]
            assigned.append(dict(L))
            used_class.add((cid, d, p))
            used_teacher.add((tid, band, d, bp))
            if rid:
                used_room.add((rid, band, d, bp))
            class_day_count[(cid, d)] += 1
            class_subj_day_count[(cid, sid, d)] += 1
            class_subj_slots.add((cid, sid, d, p))

        def teacher_gap_delta(tid, band, d, bp):
            ps = [k for k in range(max_np) if (tid, band, d, k) in used_teacher]
            if not ps:
                return 0
            old_gaps = (max(ps) - min(ps) + 1) - len(ps)
            new_min = min(ps[0], bp)
            new_max = max(ps[-1], bp)
            new_gaps = (new_max - new_min + 1) - (len(ps) + 1)
            diff = new_gaps - old_gaps
            if diff < 0:
                return -22
            if diff == 0:
                return -8
            return diff * 26

        def candidates(L):
            cid, sid, tid, rid = L["class_id"], L["subject_id"], L["teacher_id"], L["room_id"]
            c_np = L["class_np"]
            lunch_after = L["lunch_after"]
            sh = L["shift"]
            out = []
            for d in range(nd):
                for p in range(c_np):
                    if (cid, d, p) in used_class:
                        continue
                    if availability.get((tid, d, p), 1) == 0:
                        continue
                    band, bp = map_to_physical_slot(settings, sh, p)
                    if (tid, band, d, bp) in used_teacher:
                        continue
                    if rid and (rid, band, d, bp) in used_room:
                        continue
                    adj_prev = p > 0 and p != lunch_after and (cid, sid, d, p - 1) in class_subj_slots
                    adj_next = p + 1 < c_np and p + 1 != lunch_after and (cid, sid, d, p + 1) in class_subj_slots
                    adj = adj_prev or adj_next
                    same_day_subj = class_subj_day_count[(cid, sid, d)]
                    penalty = class_day_count[(cid, d)] * 2
                    if L["is_tech"] and priority_rules["tech_double_blocks"]:
                        if same_day_subj == 1 and adj:
                            penalty -= 45
                        elif same_day_subj >= 2:
                            penalty += 160
                        elif same_day_subj == 1:
                            penalty += 25
                    else:
                        penalty += same_day_subj * 25
                        if adj and (not L["is_bncc"] or priority_rules["avoid_bncc_consecutive"]):
                            penalty += 140 if L["is_bncc"] else 100
                    if L["is_bncc"] and priority_rules["bncc_first_periods"] and p >= L["prime_cutoff"]:
                        penalty += (p - L["prime_cutoff"] + 1) * 14
                    if sh == "Integral" and not L["is_bncc"] and not L["is_tech"] and lunch_after > 0 and p < lunch_after:
                        penalty += 12
                    if priority_rules.get("minimize_teacher_gaps", True):
                        penalty += teacher_gap_delta(tid, band, d, bp)
                    out.append((penalty + rng.random(), d, p, band, bp))
            out.sort()
            return [(d, p, band, bp) for _, d, p, band, bp in out]

        def dfs(todo):
            nonlocal nodes
            nodes += 1
            if nodes > 100000:
                return False
            if not todo:
                return True
            best_i = -1
            best_cand = None
            best_len = 10**9
            best_tier = 10**9
            for i, L in enumerate(todo):
                cand = candidates(L)
                if not cand:
                    return False
                tier = L["priority_tier"]
                if len(cand) < best_len or (len(cand) == best_len and tier < best_tier):
                    best_len = len(cand)
                    best_tier = tier
                    best_i = i
                    best_cand = cand
                    if best_len == 1 and best_tier == 0:
                        break
            L = todo[best_i]
            rest = todo[:best_i] + todo[best_i + 1 :]
            cid, sid, tid, rid = L["class_id"], L["subject_id"], L["teacher_id"], L["room_id"]
            for d, p, band, bp in best_cand:
                assigned.append({**L, "day": d, "period": p})
                used_class.add((cid, d, p))
                used_teacher.add((tid, band, d, bp))
                if rid:
                    used_room.add((rid, band, d, bp))
                class_day_count[(cid, d)] += 1
                class_subj_day_count[(cid, sid, d)] += 1
                class_subj_slots.add((cid, sid, d, p))

                if dfs(rest):
                    return True

                assigned.pop()
                used_class.remove((cid, d, p))
                used_teacher.remove((tid, band, d, bp))
                if rid:
                    used_room.remove((rid, band, d, bp))
                class_day_count[(cid, d)] -= 1
                class_subj_day_count[(cid, sid, d)] -= 1
                class_subj_slots.remove((cid, sid, d, p))
                if nodes > 100000:
                    break
            return False

        if dfs(lessons):
            consec = sum(
                1
                for a in assigned
                if not (a["is_tech"] and priority_rules["tech_double_blocks"])
                and a["period"] + 1 != a["lunch_after"]
                and (a["class_id"], a["subject_id"], a["day"], a["period"] + 1) in class_subj_slots
            )
            same_day = sum((cnt - 1) * 15 for cnt in class_subj_day_count.values() if cnt > 1)
            score = consec * 100 + same_day
            if score < best_score:
                best_score = score
                best = [x.copy() for x in assigned]
                if best_score == 0:
                    break

    if best is None:
        return [], [
            "Não foi possível encontrar uma grade completa com as restrições atuais. "
            "Revise aulas travadas, disponibilidade, professores, salas e cargas horárias."
        ]

    c = db()
    c.execute("DELETE FROM timetable")
    for a in best:
        c.execute(
            """INSERT INTO timetable(class_id,subject_id,teacher_id,room_id,day,period,locked)
            VALUES(?,?,?,?,?,?,?)""",
            (a["class_id"], a["subject_id"], a["teacher_id"], a["room_id"], a["day"], a["period"], int(a.get("locked", 0))),
        )
    c.commit()
    c.close()
    return best, []


@app.post("/api/generate")
def generate():
    schedule, errors = build_schedule()
    if errors:
        return jsonify(ok=False, errors=errors), 400
    return jsonify(
        ok=True,
        count=len(schedule),
        message=f"Horários gerados sem conflitos obrigatórios ({len(schedule)} aulas).",
    )


@app.get("/api/export")
def export_excel():
    data_rows = rows(
        """SELECT tt.*, c.name class_name, s.name subject_name, t.name teacher_name, rm.name room_name
        FROM timetable tt
        JOIN classes c ON c.id=tt.class_id
        JOIN subjects s ON s.id=tt.subject_id
        LEFT JOIN teachers t ON t.id=tt.teacher_id
        LEFT JOIN rooms rm ON rm.id=tt.room_id
        ORDER BY c.name, tt.day, tt.period"""
    )
    wb = Workbook()
    ws = wb.active
    ws.title = "Horários"
    ws.append(["Turma", "Dia", "Aula", "Disciplina", "Professor", "Sala"])
    for x in data_rows:
        day_label = DAYS[x["day"]] if x["day"] < len(DAYS) else f"Dia {x['day'] + 1}"
        ws.append(
            [
                x["class_name"],
                day_label,
                x["period"] + 1,
                x["subject_name"],
                x["teacher_name"] or "",
                x["room_name"] or "",
            ]
        )
    for cell in ws[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="17365D")
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions
    for col in ws.columns:
        letter = get_column_letter(col[0].column)
        ws.column_dimensions[letter].width = min(
            32, max(12, max(len(str(c.value or "")) for c in col) + 2)
        )
    bio = io.BytesIO()
    wb.save(bio)
    bio.seek(0)
    return send_file(
        bio,
        as_attachment=True,
        download_name="HIE_horarios.xlsx",
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@app.get("/api/template")
def template_excel():
    wb = Workbook()
    sheets = {
        "Turmas": ["name", "level", "year", "shift"],
        "Disciplinas": ["name", "area", "category", "room_type"],
        "Professores": ["name", "email", "max_weekly"],
        "Salas": ["name", "room_type", "capacity"],
        "Cargas": ["class_name", "subject_name", "teacher_name", "lessons_per_week", "room_name"],
    }
    for i, (name, headers) in enumerate(sheets.items()):
        ws = wb.active if i == 0 else wb.create_sheet()
        ws.title = name
        ws.append(headers)
        for cell in ws[1]:
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor="17365D")
        ws.freeze_panes = "A2"
    bio = io.BytesIO()
    wb.save(bio)
    bio.seek(0)
    return send_file(
        bio,
        as_attachment=True,
        download_name="HIE_modelo_importacao.xlsx",
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@app.post("/api/import")
def import_excel():
    if "file" not in request.files:
        return jsonify(error="Selecione um arquivo .xlsx"), 400
    c = None
    try:
        wb = load_workbook(request.files["file"], data_only=True)
        c = db()

        def records(sheet):
            if sheet not in wb.sheetnames:
                return []
            ws = wb[sheet]
            it = ws.iter_rows(values_only=True)
            header_row = next(it, None)
            if not header_row:
                return []
            headers = [str(x).strip() if x else "" for x in header_row]
            return [dict(zip(headers, row)) for row in it if any(v is not None for v in row)]

        ids = {}
        for x in records("Turmas"):
            if not x.get("name"):
                continue
            name = str(x["name"]).strip()
            c.execute(
                "INSERT OR IGNORE INTO classes(name,level,year,shift) VALUES(?,?,?,?)",
                (name, x.get("level") or "Ensino Médio", str(x.get("year") or ""), x.get("shift") or "Manhã"),
            )
            r = c.execute("SELECT id FROM classes WHERE name=?", (name,)).fetchone()
            ids[("class", name)] = r[0]

        for x in records("Disciplinas"):
            if not x.get("name"):
                continue
            name = str(x["name"]).strip()
            c.execute(
                "INSERT OR IGNORE INTO subjects(name,area,category,room_type) VALUES(?,?,?,?)",
                (name, x.get("area") or "", x.get("category") or "BNCC", x.get("room_type") or ""),
            )
            r = c.execute("SELECT id FROM subjects WHERE name=?", (name,)).fetchone()
            ids[("subject", name)] = r[0]

        for x in records("Professores"):
            if not x.get("name"):
                continue
            name = str(x["name"]).strip()
            c.execute(
                "INSERT OR IGNORE INTO teachers(name,email,max_weekly) VALUES(?,?,?)",
                (name, x.get("email") or "", int(x.get("max_weekly") or 30)),
            )
            r = c.execute("SELECT id FROM teachers WHERE name=?", (name,)).fetchone()
            ids[("teacher", name)] = r[0]

        for x in records("Salas"):
            if not x.get("name"):
                continue
            name = str(x["name"]).strip()
            c.execute(
                "INSERT OR IGNORE INTO rooms(name,room_type,capacity) VALUES(?,?,?)",
                (name, x.get("room_type") or "Sala comum", int(x.get("capacity") or 40)),
            )
            r = c.execute("SELECT id FROM rooms WHERE name=?", (name,)).fetchone()
            ids[("room", name)] = r[0]

        for x in records("Cargas"):
            if not x.get("class_name") or not x.get("subject_name"):
                continue
            cname = str(x["class_name"]).strip()
            sname = str(x["subject_name"]).strip()
            ci = ids.get(("class", cname))
            if ci is None:
                row = c.execute("SELECT id FROM classes WHERE name=?", (cname,)).fetchone()
                if not row:
                    continue
                ci = row[0]
            si = ids.get(("subject", sname))
            if si is None:
                row = c.execute("SELECT id FROM subjects WHERE name=?", (sname,)).fetchone()
                if not row:
                    continue
                si = row[0]
            tr = (
                c.execute("SELECT id FROM teachers WHERE name=?", (str(x["teacher_name"]).strip(),)).fetchone()
                if x.get("teacher_name")
                else None
            )
            rm = (
                c.execute("SELECT id FROM rooms WHERE name=?", (str(x["room_name"]).strip(),)).fetchone()
                if x.get("room_name")
                else None
            )
            c.execute(
                """INSERT INTO requirements(class_id,subject_id,teacher_id,lessons_per_week,room_id)
                VALUES(?,?,?,?,?)
                ON CONFLICT(class_id,subject_id) DO UPDATE SET
                  teacher_id=excluded.teacher_id,
                  lessons_per_week=excluded.lessons_per_week,
                  room_id=excluded.room_id""",
                (ci, si, tr[0] if tr else None, max(1, int(x.get("lessons_per_week") or 1)), rm[0] if rm else None),
            )
        c.commit()
        return jsonify(ok=True, message="Planilha importada. Confira os cadastros antes de gerar.")
    except Exception as e:
        return jsonify(error="Falha na importação: " + str(e)), 400
    finally:
        if c:
            c.close()


init_db()

if __name__ == "__main__":
    debug_mode = os.environ.get("FLASK_DEBUG") == "1"
    app.run(host="127.0.0.1", port=5000, debug=debug_mode)
