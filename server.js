const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const ExcelJS = require("exceljs");
const PDFDocument = require("pdfkit");
const { DatabaseSync } = require("node:sqlite");

const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 3000;
const HOST = "0.0.0.0";
const IS_PRODUCTION = process.env.NODE_ENV === "production" || Boolean(process.env.RAILWAY_ENVIRONMENT_ID);
const JWT_SECRET = process.env.JWT_SECRET || (IS_PRODUCTION
  ? null
  : "uninazorat-dev-only-secret-not-for-production");
if (!JWT_SECRET) {
  throw new Error("JWT_SECRET муҳити лозимиро дар Railway муқаррар кунед");
}

// Маълумот дар Volume нигоҳ дошта мешавад (DATA_DIR ё Railway Volume), то пас аз Deploy гум нашавад.
const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || __dirname;
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, "uninazorat.db");
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(DATA_DIR, "uploads");
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA foreign_keys = ON;");
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('ADMIN','DEAN','DEPUTY_DEAN','TEACHER','STUDENT')),
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    course INTEGER,
    specialty TEXT,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE,
    student_number TEXT UNIQUE NOT NULL,
    full_name TEXT NOT NULL,
    faculty TEXT,
    specialty TEXT,
    course INTEGER,
    group_id INTEGER,
    active INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY(group_id) REFERENCES groups(id) ON DELETE SET NULL
  );
  CREATE TABLE IF NOT EXISTS teachers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE,
    full_name TEXT NOT NULL,
    department TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE TABLE IF NOT EXISTS subjects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    code TEXT,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS teacher_subjects (
    teacher_id INTEGER NOT NULL,
    subject_id INTEGER NOT NULL,
    PRIMARY KEY(teacher_id, subject_id),
    FOREIGN KEY(teacher_id) REFERENCES teachers(id) ON DELETE CASCADE,
    FOREIGN KEY(subject_id) REFERENCES subjects(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS teacher_groups (
    teacher_id INTEGER NOT NULL,
    group_id INTEGER NOT NULL,
    PRIMARY KEY(teacher_id, group_id),
    FOREIGN KEY(teacher_id) REFERENCES teachers(id) ON DELETE CASCADE,
    FOREIGN KEY(group_id) REFERENCES groups(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS schedules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL,
    subject_id INTEGER NOT NULL,
    teacher_id INTEGER,
    day_of_week INTEGER NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    room TEXT,
    FOREIGN KEY(group_id) REFERENCES groups(id) ON DELETE CASCADE,
    FOREIGN KEY(subject_id) REFERENCES subjects(id) ON DELETE CASCADE,
    FOREIGN KEY(teacher_id) REFERENCES teachers(id) ON DELETE SET NULL
  );
  CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    subject_id INTEGER NOT NULL,
    group_id INTEGER NOT NULL,
    teacher_id INTEGER,
    attendance_date TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('PRESENT','ABSENT','EXCUSED')),
    note TEXT,
    locked_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT,
    FOREIGN KEY(student_id) REFERENCES students(id) ON DELETE CASCADE,
    FOREIGN KEY(subject_id) REFERENCES subjects(id) ON DELETE CASCADE,
    FOREIGN KEY(group_id) REFERENCES groups(id) ON DELETE CASCADE,
    FOREIGN KEY(teacher_id) REFERENCES teachers(id) ON DELETE SET NULL,
    UNIQUE(student_id, subject_id, attendance_date)
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id INTEGER NOT NULL,
    recipient_id INTEGER NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    read_at TEXT,
    FOREIGN KEY(sender_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(recipient_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS announcements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    author_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    target_type TEXT NOT NULL DEFAULT 'ALL',
    target_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(author_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL,
    announcement_id INTEGER,
    original_name TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    mime_type TEXT,
    size INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(announcement_id) REFERENCES announcements(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    body TEXT,
    read_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS activity_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id INTEGER,
    action TEXT NOT NULL,
    entity_type TEXT,
    entity_id INTEGER,
    old_value TEXT,
    new_value TEXT,
    ip_address TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE SET NULL
  );
`);

// ───────────── Мигратсияҳо (бе вайрон кардани маълумоти мавҷуда) ─────────────
function addColumn(table, column, definition) {
  const exists = db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column);
  if (!exists) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
addColumn("users", "phone", "TEXT");
addColumn("users", "registered", "INTEGER NOT NULL DEFAULT 0");
addColumn("users", "faculty", "TEXT");
addColumn("users", "reg_code_hash", "TEXT");
addColumn("users", "reg_code_enc", "TEXT");
addColumn("users", "reg_code_expires", "TEXT");
addColumn("users", "failed_attempts", "INTEGER NOT NULL DEFAULT 0");
addColumn("users", "locked_until", "TEXT");
addColumn("groups", "faculty", "TEXT");
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone ON users(phone) WHERE phone IS NOT NULL");
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_reg_code ON users(reg_code_hash) WHERE reg_code_hash IS NOT NULL");

// ───────────── Рамзҳо ва рақами телефон ─────────────
const ROLES = ["ADMIN", "DEAN", "DEPUTY_DEAN", "TEACHER", "STUDENT"];
const STAFF_ROLES = ["ADMIN", "DEAN", "DEPUTY_DEAN", "TEACHER"];
const FACULTY_ROLES = ["DEAN", "DEPUTY_DEAN"];
const MIN_PASSWORD = 8;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // бе 0/O/1/I

function normalizePhone(input) {
  let digits = String(input ?? "").replace(/\D/g, "");
  if (digits.length === 9) digits = "992" + digits; // рақами маҳаллии Тоҷикистон
  if (digits.length < 11 || digits.length > 15) return null;
  return "+" + digits;
}

function newRawCode() {
  let text = "";
  for (let i = 0; i < 10; i++) text += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return text.slice(0, 5) + "-" + text.slice(5);
}
const normalizeCode = code => String(code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const codeHash = code => crypto.createHmac("sha256", JWT_SECRET).update("regcode:" + normalizeCode(code)).digest("hex");
const CODE_KEY = crypto.createHash("sha256").update("regcode-enc:" + JWT_SECRET).digest();

// Рамзи бақайдгирӣ дар база кушода нигоҳ дошта намешавад: HMAC барои санҷиш + нусхаи рамзгузоришуда (AES-256-GCM),
// ки танҳо администратор то истифода шудани рамз метавонад бубинад.
function encryptCode(code) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", CODE_KEY, iv);
  const data = Buffer.concat([cipher.update(code, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map(b => b.toString("base64")).join(".");
}
function decryptCode(value) {
  try {
    const [iv, tag, data] = String(value).split(".").map(part => Buffer.from(part, "base64"));
    const decipher = crypto.createDecipheriv("aes-256-gcm", CODE_KEY, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
const unusablePasswordHash = () => bcrypt.hashSync(crypto.randomBytes(32).toString("hex"), 10);
const DUMMY_HASH = unusablePasswordHash();

// Рамзи нави якбораи бақайдгирӣ месозад (ҳамзамон рамзи шахсии пештараро бекор мекунад).
function issueCode(userId) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = newRawCode();
    const hash = codeHash(code);
    if (db.prepare("SELECT 1 FROM users WHERE reg_code_hash=?").get(hash)) continue;
    db.prepare(`UPDATE users SET reg_code_hash=?, reg_code_enc=?, reg_code_expires=datetime('now','+14 days'),
      registered=0, password_hash=?, failed_attempts=0, locked_until=NULL WHERE id=?`)
      .run(hash, encryptCode(code), unusablePasswordHash(), userId);
    return code;
  }
  throw new Error("Рамзи нави беназир сохта нашуд");
}

// Барои администратор: рамзи ҳанӯз истифоданашуда.
function visibleCode(row) {
  if (!row || row.registered || !row.reg_code_enc) return null;
  return decryptCode(row.reg_code_enc);
}
function withCode(row, isAdmin) {
  const copy = { ...row };
  delete copy.reg_code_hash;
  delete copy.reg_code_enc;
  delete copy.password_hash;
  delete copy.failed_attempts;
  copy.registration_code = isAdmin ? visibleCode(row) : null;
  if (!isAdmin) delete copy.reg_code_expires;
  return copy;
}

function createAccount({ fullName, phone, role, faculty }) {
  const result = db.prepare(`INSERT INTO users (username,phone,password_hash,full_name,role,faculty,registered)
    VALUES (?,?,?,?,?,?,0)`).run(phone, phone, unusablePasswordHash(), fullName, role, faculty || null);
  const userId = Number(result.lastInsertRowid);
  return { userId, code: issueCode(userId) };
}

function inTransaction(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    throw error;
  }
}

// ───────────── Оғози кор: ҳисоби администратор (бе рамзи пешакӣ) ─────────────
function purgeLegacyDemoData() {
  const names = ["admin", "dean", "deputy", "teacher", "student"];
  const demoUsers = db.prepare(`SELECT id FROM users WHERE phone IS NULL AND username IN (${names.map(() => "?").join(",")})`).all(...names);
  const marker = db.prepare("SELECT 1 FROM activity_logs WHERE action='Сохтани система'").get();
  if (demoUsers.length !== names.length || !marker) return;
  inTransaction(() => {
    const ids = demoUsers.map(u => u.id);
    const marks = ids.map(() => "?").join(",");
    db.prepare("DELETE FROM students WHERE student_number LIKE 'TU-2026-00_'").run();
    db.prepare(`DELETE FROM teachers WHERE user_id IN (${marks})`).run(...ids);
    db.prepare("DELETE FROM groups WHERE name IN ('ИТ-101','ИТ-102','М-201')").run();
    db.prepare("DELETE FROM subjects WHERE code IN ('IT-210','IT-230','DB-220','NET-205')").run();
    db.prepare("DELETE FROM announcements WHERE title='Хуш омадед ба UniNazorat'").run();
    db.prepare(`DELETE FROM users WHERE id IN (${marks})`).run(...ids);
    db.prepare("DELETE FROM activity_logs WHERE action='Сохтани система'").run();
  });
  console.log("Маълумоти санҷишии пешакӣ (демо) тоза карда шуд.");
}

function bootstrapAdmin() {
  if (db.prepare("SELECT 1 FROM users WHERE role='ADMIN' AND phone IS NOT NULL AND active=1").get()) return;
  const phone = normalizePhone(process.env.ADMIN_PHONE);
  if (!phone) {
    console.warn("ЭҲТИЁТ: администратор нест. ADMIN_PHONE-ро (рақами телефон) дар Variables муқаррар кунед.");
    return;
  }
  if (db.prepare("SELECT 1 FROM users WHERE phone=?").get(phone)) {
    console.warn("ЭҲТИЁТ: ADMIN_PHONE ба ҳисоби дигар тааллуқ дорад; администратори нав сохта нашуд.");
    return;
  }
  const fullName = (process.env.ADMIN_FULL_NAME || "Администратор").trim();
  const { userId, code } = createAccount({ fullName, phone, role: "ADMIN", faculty: null });
  const password = process.env.ADMIN_PASSWORD;
  if (password && password.length >= MIN_PASSWORD) {
    db.prepare(`UPDATE users SET password_hash=?, registered=1, reg_code_hash=NULL, reg_code_enc=NULL, reg_code_expires=NULL WHERE id=?`)
      .run(bcrypt.hashSync(password, 12), userId);
    console.log(`Администратор бо рақами ${phone} сохта шуд.`);
  } else {
    console.log(`Администратор бо рақами ${phone} сохта шуд. Рамзи бақайдгирии якбора: ${code}`);
    console.log("Бо ин рамз дар саҳифаи «Сабти ном» рамзи шахсии худро созед.");
  }
  db.prepare("INSERT INTO activity_logs (actor_id,action,entity_type,entity_id) VALUES (?,?,?,?)")
    .run(userId, "Сохтани администратори аввал", "USER", userId);
}

purgeLegacyDemoData();
bootstrapAdmin();

// ───────────── Миёнравҳо ва амният ─────────────
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
  if (req.path.startsWith("/api/")) res.setHeader("Cache-Control", "no-store");
  next();
});
app.use(express.json({ limit: "2mb" }));

const hits = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const entry = hits.get(key);
  if (!entry || entry.reset < now) { hits.set(key, { count: 1, reset: now + windowMs }); return true; }
  entry.count++;
  return entry.count <= max;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset < now) hits.delete(k); }, 60_000).unref();

function logActivity(req, action, entityType, entityId, oldValue, newValue) {
  db.prepare(`INSERT INTO activity_logs
    (actor_id,action,entity_type,entity_id,old_value,new_value,ip_address)
    VALUES (?,?,?,?,?,?,?)`).run(
      req.user?.id || null, action, entityType || null, entityId || null,
      oldValue ? JSON.stringify(oldValue) : null,
      newValue ? JSON.stringify(newValue) : null,
      req.ip || null
  );
}

// Нақш ва ҳолат ҳамеша аз базаи сервер гирифта мешавад, на аз токен.
function authRequired(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Воридшавӣ лозим аст" });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db.prepare("SELECT id,phone,username,full_name,role,faculty,active,registered FROM users WHERE id=?").get(payload.id);
    if (!user || !user.active || !user.registered) return res.status(401).json({ error: "Ҳисоб ғайрифаъол аст ё сессия ба охир расидааст" });
    req.user = { id: user.id, phone: user.phone, username: user.username, fullName: user.full_name, role: user.role, faculty: user.faculty || null };
    next();
  } catch {
    res.status(401).json({ error: "Сессияи воридӣ нодуруст аст" });
  }
}

function allow(...roles) {
  return (req, res, next) => roles.includes(req.user.role)
    ? next()
    : res.status(403).json({ error: "Шумо ба ин амалиёт дастрасӣ надоред" });
}

function publicUser(user) {
  return { id: user.id, phone: user.phone, username: user.phone || user.username, fullName: user.full_name ?? user.fullName, role: user.role, faculty: user.faculty || null };
}

function validPassword(password) {
  return typeof password === "string" && password.length >= MIN_PASSWORD && Buffer.byteLength(password) <= 72;
}

// ───────────── Доираи дастрасӣ (скоуп) аз рӯйи нақши сервер ─────────────
const teacherOf = user => db.prepare("SELECT id FROM teachers WHERE user_id=? AND active=1").get(user.id);
const studentOf = user => db.prepare("SELECT id,group_id FROM students WHERE user_id=? AND active=1").get(user.id);
const nonEmpty = value => typeof value === "string" && value.trim() !== "";
const facultyScoped = user => FACULTY_ROLES.includes(user.role) && nonEmpty(user.faculty);

// Номи факултет матни озод аст: «Факултети IT», «факултет it» ва «IT» як факултет ҳисоб мешаванд.
const normFaculty = t => String(t || "").toLowerCase().replace(/факулт(ети|ет|аи)?/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function facultyValues(user) {
  const key = normFaculty(user.faculty);
  const values = new Set([user.faculty.trim()]);
  for (const row of db.prepare("SELECT DISTINCT faculty FROM groups WHERE faculty IS NOT NULL UNION SELECT DISTINCT faculty FROM students WHERE faculty IS NOT NULL").all()) {
    if (nonEmpty(row.faculty) && normFaculty(row.faculty) === key) values.add(row.faculty);
  }
  return [...values];
}
const marks = list => list.map(() => "?").join(",");

// Фрагменти SQL, ки идентификатори гурӯҳро (expr) ба гурӯҳҳои иҷозатдодашудаи корбар маҳдуд мекунад.
function groupFilter(user, expr) {
  if (user.role === "ADMIN") return { sql: "1=1", params: [] };
  if (FACULTY_ROLES.includes(user.role)) {
    if (!facultyScoped(user)) return { sql: "1=1", params: [] };
    const f = facultyValues(user);
    return {
      sql: `${expr} IN (SELECT id FROM groups WHERE faculty IN (${marks(f)}) UNION SELECT group_id FROM students WHERE faculty IN (${marks(f)}) AND group_id IS NOT NULL)`,
      params: [...f, ...f]
    };
  }
  if (user.role === "TEACHER") {
    const teacher = teacherOf(user);
    return { sql: `${expr} IN (SELECT group_id FROM teacher_groups WHERE teacher_id=?)`, params: [teacher?.id ?? -1] };
  }
  const student = studentOf(user);
  return { sql: `${expr} = ?`, params: [student?.group_id ?? -1] };
}

// Ҳамон барои сатрҳои ҷадвали students (alias).
function studentFilter(user, alias) {
  if (user.role === "STUDENT") return { sql: `${alias}.user_id = ?`, params: [user.id] };
  const byGroup = groupFilter(user, `${alias}.group_id`);
  if (facultyScoped(user)) {
    const f = facultyValues(user);
    return { sql: `(${byGroup.sql} OR ${alias}.faculty IN (${marks(f)}))`, params: [...byGroup.params, ...f] };
  }
  return byGroup;
}

function canAccessGroup(user, groupId) {
  const id = Number(groupId);
  if (!Number.isInteger(id)) return false;
  const filter = groupFilter(user, "g.id");
  return Boolean(db.prepare(`SELECT 1 FROM groups g WHERE g.id=? AND ${filter.sql}`).get(id, ...filter.params));
}

function canAccessStudent(user, studentId) {
  const filter = studentFilter(user, "s");
  return Boolean(db.prepare(`SELECT 1 FROM students s WHERE s.id=? AND ${filter.sql}`).get(studentId, ...filter.params));
}

// ───────────── Воридшавӣ, сабти ном ─────────────
const LOCK_MINUTES = 15;
const MAX_FAILED = 5;
function registerFailure(userId) {
  db.prepare(`UPDATE users SET
    locked_until = CASE WHEN failed_attempts + 1 >= ? THEN datetime('now','+${LOCK_MINUTES} minutes') ELSE locked_until END,
    failed_attempts = CASE WHEN failed_attempts + 1 >= ? THEN 0 ELSE failed_attempts + 1 END
    WHERE id=?`).run(MAX_FAILED, MAX_FAILED, userId);
}
const findByPhone = phone => db.prepare(
  "SELECT *, (locked_until IS NOT NULL AND locked_until > datetime('now')) AS is_locked FROM users WHERE phone=?").get(phone);

app.post("/api/login", (req, res) => {
  if (!rateLimit("login:" + req.ip, 60, 15 * 60_000)) return res.status(429).json({ error: "Кӯшишҳо аз ҳад зиёданд. Баъдтар кӯшиш кунед." });
  const phone = normalizePhone(req.body?.phone);
  const password = req.body?.password;
  if (!phone || typeof password !== "string" || !password) return res.status(400).json({ error: "Рақами телефон ва рамзро ворид кунед" });
  const user = findByPhone(phone);
  if (!user) {
    bcrypt.compareSync(password, DUMMY_HASH);
    return res.status(401).json({ error: "Рақами телефон ё рамз нодуруст аст" });
  }
  if (user.is_locked) return res.status(429).json({ error: `Ҳисоб барои ${LOCK_MINUTES} дақиқа муваққатан басташудааст (кӯшишҳои нодуруст)` });
  if (!user.registered) {
    return res.status(403).json({ error: "Ҳисоб ҳанӯз фаъол нашудааст. Бо рамзи бақайдгирӣ сабти ном кунед." });
  }
  if (!bcrypt.compareSync(password, user.password_hash) || !user.active) {
    registerFailure(user.id);
    return res.status(401).json({ error: "Рақами телефон ё рамз нодуруст аст" });
  }
  db.prepare("UPDATE users SET failed_attempts=0, locked_until=NULL WHERE id=?").run(user.id);
  const token = jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: "12h" });
  logActivity({ user: { id: user.id }, ip: req.ip }, "Ворид шудан ба система", "USER", user.id, null, { role: user.role });
  res.json({ token, user: publicUser(user) });
});

// Сабти ном: рақами телефон + рамзи якбораи бақайдгирӣ + рамзи шахсии худи корбар.
app.post("/api/register", (req, res) => {
  if (!rateLimit("register:" + req.ip, 30, 60 * 60_000)) return res.status(429).json({ error: "Кӯшишҳо аз ҳад зиёданд. Баъдтар кӯшиш кунед." });
  const phone = normalizePhone(req.body?.phone);
  const code = req.body?.code;
  const password = req.body?.password;
  if (!phone || !nonEmpty(code) || !password) return res.status(400).json({ error: "Рақами телефон, рамзи бақайдгирӣ ва рамзи шахсиро ворид кунед" });
  if (!validPassword(password)) return res.status(400).json({ error: `Рамзи шахсӣ на камтар аз ${MIN_PASSWORD} аломат бошад` });
  const generic = { error: "Рақами телефон ё рамзи бақайдгирӣ нодуруст аст ё муҳлати он гузаштааст" };
  const user = findByPhone(phone);
  if (!user || user.registered || !user.active || !user.reg_code_hash) return res.status(400).json(generic);
  if (user.is_locked) return res.status(429).json({ error: `Ҳисоб барои ${LOCK_MINUTES} дақиқа муваққатан басташудааст` });
  const expected = Buffer.from(user.reg_code_hash, "hex");
  const given = Buffer.from(codeHash(code), "hex");
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
    registerFailure(user.id);
    return res.status(400).json(generic);
  }
  const fresh = db.prepare("SELECT 1 FROM users WHERE id=? AND reg_code_expires > datetime('now')").get(user.id);
  if (!fresh) return res.status(400).json(generic);
  // Рамз танҳо як маротиба: шартӣ дар UPDATE то ду дархости ҳамзамон ҳарду муваффақ нашаванд.
  const result = db.prepare(`UPDATE users SET password_hash=?, registered=1, reg_code_hash=NULL, reg_code_enc=NULL,
    reg_code_expires=NULL, failed_attempts=0, locked_until=NULL WHERE id=? AND registered=0 AND reg_code_hash=?`)
    .run(bcrypt.hashSync(password, 12), user.id, user.reg_code_hash);
  if (result.changes !== 1) return res.status(400).json(generic);
  logActivity({ user: { id: user.id }, ip: req.ip }, "Сабти ном бо рамзи бақайдгирӣ", "USER", user.id, null, { role: user.role });
  res.status(201).json({ ok: true });
});

app.post("/api/logout", authRequired, (req, res) => {
  logActivity(req, "Хуруҷ аз система", "USER", req.user.id);
  res.json({ ok: true });
});

app.get("/api/me", authRequired, (req, res) => res.json(publicUser(req.user)));

app.post("/api/me/password", authRequired, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!validPassword(newPassword)) return res.status(400).json({ error: `Рамзи нав на камтар аз ${MIN_PASSWORD} аломат бошад` });
  const user = db.prepare("SELECT password_hash FROM users WHERE id=?").get(req.user.id);
  if (typeof currentPassword !== "string" || !bcrypt.compareSync(currentPassword, user.password_hash)) {
    return res.status(400).json({ error: "Рамзи ҷорӣ нодуруст аст" });
  }
  db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(bcrypt.hashSync(newPassword, 12), req.user.id);
  logActivity(req, "Тағйири рамзи шахсӣ", "USER", req.user.id);
  res.json({ ok: true });
});

app.get("/api/faculties", authRequired, (req, res) => {
  const rows = db.prepare(`SELECT faculty FROM (
      SELECT faculty FROM students UNION SELECT faculty FROM groups UNION SELECT faculty FROM users)
    WHERE faculty IS NOT NULL AND TRIM(faculty) <> '' ORDER BY faculty`).all();
  const all = rows.map(r => r.faculty);
  res.json(req.user.role === "ADMIN" ? all : (facultyScoped(req.user) ? [req.user.faculty] : all));
});

// ───────────── Dashboard ─────────────
function countAttendance(user) {
  const filter = groupFilter(user, "a.group_id");
  const rows = db.prepare(`SELECT a.status, COUNT(*) AS c FROM attendance a WHERE ${filter.sql} GROUP BY a.status`).all(...filter.params);
  const by = Object.fromEntries(rows.map(r => [r.status, r.c]));
  return { present: by.PRESENT || 0, absent: by.ABSENT || 0, excused: by.EXCUSED || 0, total: rows.reduce((s, r) => s + r.c, 0) };
}

app.get("/api/dashboard", authRequired, (req, res) => {
  if (req.user.role === "STUDENT") {
    const student = db.prepare("SELECT * FROM students WHERE user_id=?").get(req.user.id);
    if (!student) return res.json({ stats: {}, schedule: [], attendance: [] });
    const attendance = db.prepare(`
      SELECT a.status, COUNT(*) AS count
      FROM attendance a WHERE a.student_id=? GROUP BY a.status
    `).all(student.id);
    const counts = Object.fromEntries(attendance.map(row => [row.status, row.count]));
    const total = attendance.reduce((sum, row) => sum + row.count, 0);
    const present = (counts.PRESENT || 0) + (counts.EXCUSED || 0);
    const schedule = db.prepare(`
      SELECT s.*, g.name AS group_name, sub.name AS subject_name, t.full_name AS teacher_name
      FROM schedules s JOIN groups g ON g.id=s.group_id
      JOIN subjects sub ON sub.id=s.subject_id LEFT JOIN teachers t ON t.id=s.teacher_id
      WHERE s.group_id=? ORDER BY s.day_of_week,s.start_time
    `).all(student.group_id);
    const history = db.prepare(`
      SELECT a.*, sub.name AS subject_name
      FROM attendance a JOIN subjects sub ON sub.id=a.subject_id
      WHERE a.student_id=? ORDER BY a.attendance_date DESC LIMIT 30
    `).all(student.id);
    return res.json({
      stats: { present: counts.PRESENT || 0, absent: counts.ABSENT || 0, excused: counts.EXCUSED || 0,
        percentage: total ? Math.round(present / total * 100) : 0 },
      schedule,
      attendance: history
    });
  }

  const sf = studentFilter(req.user, "s");
  const gf = groupFilter(req.user, "g.id");
  const att = countAttendance(req.user);
  const stats = {
    students: db.prepare(`SELECT COUNT(*) AS c FROM students s WHERE s.active=1 AND ${sf.sql}`).get(...sf.params).c,
    groups: db.prepare(`SELECT COUNT(*) AS c FROM groups g WHERE g.active=1 AND ${gf.sql}`).get(...gf.params).c,
    attendance: att.total,
    present: att.present,
    absent: att.absent,
    excused: att.excused,
    absentTotal: att.absent + att.excused
  };
  if (req.user.role !== "TEACHER") {
    stats.teachers = db.prepare("SELECT COUNT(*) AS c FROM teachers WHERE active=1").get().c;
    stats.subjects = db.prepare("SELECT COUNT(*) AS c FROM subjects WHERE active=1").get().c;
  }

  const groups = db.prepare(`
    SELECT g.id, g.name, g.course, g.specialty,
      (SELECT COUNT(*) FROM students s WHERE s.group_id=g.id AND s.active=1) AS student_count,
      (SELECT COUNT(*) FROM attendance a WHERE a.group_id=g.id AND a.status='PRESENT') AS present,
      (SELECT COUNT(*) FROM attendance a WHERE a.group_id=g.id AND a.status='ABSENT') AS absent,
      (SELECT COUNT(*) FROM attendance a WHERE a.group_id=g.id AND a.status='EXCUSED') AS excused
    FROM groups g WHERE g.active=1 AND ${gf.sql} ORDER BY g.name
  `).all(...gf.params);

  let schedule = [];
  let students = [];
  if (req.user.role === "TEACHER") {
    const teacher = teacherOf(req.user);
    if (teacher) schedule = db.prepare(`
      SELECT s.*, g.name AS group_name, sub.name AS subject_name
      FROM schedules s JOIN groups g ON g.id=s.group_id
      JOIN subjects sub ON sub.id=s.subject_id
      WHERE s.teacher_id=? ORDER BY s.day_of_week,s.start_time
    `).all(teacher.id);
    students = db.prepare(`
      SELECT s.id, s.full_name, s.student_number, s.course, s.group_id, g.name AS group_name,
        (SELECT COUNT(*) FROM attendance a WHERE a.student_id=s.id AND a.status='PRESENT') AS present,
        (SELECT COUNT(*) FROM attendance a WHERE a.student_id=s.id AND a.status='ABSENT') AS absent,
        (SELECT COUNT(*) FROM attendance a WHERE a.student_id=s.id AND a.status='EXCUSED') AS excused
      FROM students s LEFT JOIN groups g ON g.id=s.group_id
      WHERE s.active=1 AND ${sf.sql} ORDER BY g.name, s.full_name
    `).all(...sf.params);
  }
  res.json({ stats, schedule, groups, students });
});

// ───────────── Донишҷӯён ─────────────
const STUDENT_SELECT = `
  SELECT s.*, g.name AS group_name, u.phone, u.registered, u.active AS account_active,
    u.reg_code_enc, u.reg_code_expires, (u.reg_code_expires IS NOT NULL AND u.reg_code_expires <= datetime('now')) AS code_expired
  FROM students s LEFT JOIN groups g ON g.id=s.group_id LEFT JOIN users u ON u.id=s.user_id`;

function studentView(row, isAdmin) {
  const copy = withCode({ ...row }, isAdmin);
  delete copy.account_active;
  return copy;
}

app.get("/api/students", authRequired, allow("ADMIN", "DEAN", "DEPUTY_DEAN", "TEACHER"), (req, res) => {
  const { search = "", groupId = "", course = "" } = req.query;
  const filter = studentFilter(req.user, "s");
  const clauses = ["s.active=1", filter.sql];
  const params = [...filter.params];
  if (search) { clauses.push("(s.full_name LIKE ? OR s.student_number LIKE ?)"); params.push(`%${search}%`, `%${search}%`); }
  if (groupId) { clauses.push("s.group_id=?"); params.push(groupId); }
  if (course) { clauses.push("s.course=?"); params.push(course); }
  const rows = db.prepare(`${STUDENT_SELECT} WHERE ${clauses.join(" AND ")} ORDER BY s.full_name`).all(...params);
  const isAdmin = req.user.role === "ADMIN";
  res.json(rows.map(r => studentView(r, isAdmin)));
});

function nextStudentNumber() {
  const year = new Date().getFullYear();
  for (let n = db.prepare("SELECT COALESCE(MAX(id),0)+1 AS n FROM students").get().n; ; n++) {
    const candidate = `TU-${year}-${String(n).padStart(4, "0")}`;
    if (!db.prepare("SELECT 1 FROM students WHERE student_number=?").get(candidate)) return candidate;
  }
}

app.post("/api/students", authRequired, allow("ADMIN"), (req, res) => {
  const { fullName, faculty, specialty, course, groupId, studentNumber } = req.body || {};
  const phone = normalizePhone(req.body?.phone);
  if (!nonEmpty(fullName) || !phone || !nonEmpty(faculty) || !nonEmpty(specialty) || !course || !groupId) {
    return res.status(400).json({ error: "Ному насаб, рақами телефон, факултет, ихтисос, гурӯҳ ва курс лозиманд" });
  }
  const group = db.prepare("SELECT id,faculty FROM groups WHERE id=? AND active=1").get(groupId);
  if (!group) return res.status(400).json({ error: "Гурӯҳ ёфт нашуд" });
  if (db.prepare("SELECT 1 FROM users WHERE phone=?").get(phone)) return res.status(409).json({ error: "Ин рақами телефон аллакай сабт шудааст" });
  try {
    const created = inTransaction(() => {
      const fac = nonEmpty(group.faculty) ? group.faculty.trim() : faculty.trim();
      const { userId, code } = createAccount({ fullName: fullName.trim(), phone, role: "STUDENT", faculty: fac });
      const result = db.prepare(`INSERT INTO students (user_id,student_number,full_name,faculty,specialty,course,group_id)
        VALUES (?,?,?,?,?,?,?)`).run(userId, nonEmpty(studentNumber) ? studentNumber.trim() : nextStudentNumber(),
          fullName.trim(), fac, specialty.trim(), Number(course), group.id);
      if (!nonEmpty(group.faculty)) db.prepare("UPDATE groups SET faculty=? WHERE id=?").run(faculty.trim(), group.id);
      return { id: Number(result.lastInsertRowid), userId, code };
    });
    logActivity(req, "Илова кардани донишҷӯ", "STUDENT", created.id, null, { fullName, phone, faculty, specialty, course, groupId });
    res.status(201).json({ id: created.id, userId: created.userId, registrationCode: created.code });
  } catch (error) {
    res.status(409).json({ error: "Рақами донишҷӯӣ ё маълумоти воридшуда такрорӣ аст" });
  }
});

function changePhone(userId, phone) {
  const clash = db.prepare("SELECT id FROM users WHERE phone=? AND id<>?").get(phone, userId);
  if (clash) return false;
  db.prepare("UPDATE users SET phone=?, username=? WHERE id=?").run(phone, phone, userId);
  return true;
}

app.put("/api/students/:id", authRequired, allow("ADMIN"), (req, res) => {
  const before = db.prepare("SELECT * FROM students WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Донишҷӯ ёфт нашуд" });
  if (req.body.phone !== undefined && before.user_id) {
    const phone = normalizePhone(req.body.phone);
    if (!phone) return res.status(400).json({ error: "Рақами телефон нодуруст аст" });
    if (!changePhone(before.user_id, phone)) return res.status(409).json({ error: "Ин рақами телефон аллакай сабт шудааст" });
  }
  const newGroupId = req.body.groupId ?? before.group_id;
  const grp = db.prepare("SELECT id,faculty FROM groups WHERE id=?").get(newGroupId);
  if (!grp) return res.status(400).json({ error: "Гурӯҳ ёфт нашуд" });
  let faculty = req.body.faculty ?? before.faculty;
  if (nonEmpty(grp.faculty)) faculty = grp.faculty.trim();
  else if (nonEmpty(faculty)) db.prepare("UPDATE groups SET faculty=? WHERE id=?").run(faculty.trim(), grp.id);
  req.body.faculty = faculty;
  try {
    db.prepare(`UPDATE students SET student_number=?,full_name=?,faculty=?,specialty=?,course=?,group_id=?,active=?
      WHERE id=?`).run(req.body.studentNumber ?? before.student_number, req.body.fullName ?? before.full_name,
        req.body.faculty ?? before.faculty, req.body.specialty ?? before.specialty,
        req.body.course ?? before.course, req.body.groupId ?? before.group_id,
        req.body.active ?? before.active, req.params.id);
  } catch {
    return res.status(409).json({ error: "Рақами донишҷӯӣ такрорӣ аст" });
  }
  if (before.user_id) db.prepare("UPDATE users SET full_name=?, faculty=? WHERE id=?")
    .run(req.body.fullName ?? before.full_name, req.body.faculty ?? before.faculty, before.user_id);
  const after = db.prepare("SELECT * FROM students WHERE id=?").get(req.params.id);
  logActivity(req, "Таҳрир кардани донишҷӯ", "STUDENT", req.params.id, before, after);
  res.json(after);
});

// ───────────── Кормандон (Декан, Муовини декан, Омӯзгор, Администратор) ─────────────
function saveTeacherLinks(teacherId, subjectIds = [], groupIds = []) {
  db.prepare("DELETE FROM teacher_subjects WHERE teacher_id=?").run(teacherId);
  db.prepare("DELETE FROM teacher_groups WHERE teacher_id=?").run(teacherId);
  for (const subjectId of subjectIds) {
    if (db.prepare("SELECT 1 FROM subjects WHERE id=?").get(subjectId)) db.prepare("INSERT OR IGNORE INTO teacher_subjects VALUES (?,?)").run(teacherId, subjectId);
  }
  for (const groupId of groupIds) {
    if (db.prepare("SELECT 1 FROM groups WHERE id=?").get(groupId)) db.prepare("INSERT OR IGNORE INTO teacher_groups VALUES (?,?)").run(teacherId, groupId);
  }
}

function createEmployee(req, res, forcedRole) {
  const body = req.body || {};
  const role = forcedRole || body.role;
  const phone = normalizePhone(body.phone);
  if (!STAFF_ROLES.includes(role)) return res.status(400).json({ error: "Вазифа бояд Декан, Муовини декан, Омӯзгор ё Администратор бошад" });
  if (!nonEmpty(body.fullName) || !phone) return res.status(400).json({ error: "Ному насаб ва рақами телефон лозиманд" });
  if (FACULTY_ROLES.includes(role) && !nonEmpty(body.faculty)) return res.status(400).json({ error: "Факултетро барои Декан ва Муовини декан ворид кунед" });
  if (db.prepare("SELECT 1 FROM users WHERE phone=?").get(phone)) return res.status(409).json({ error: "Ин рақами телефон аллакай сабт шудааст" });
  const groupIds = (Array.isArray(body.groupIds) ? body.groupIds : []).map(Number).filter(Number.isInteger);
  const subjectIds = (Array.isArray(body.subjectIds) ? body.subjectIds : []).map(Number).filter(Number.isInteger);
  const created = inTransaction(() => {
    const { userId, code } = createAccount({ fullName: body.fullName.trim(), phone, role, faculty: nonEmpty(body.faculty) ? body.faculty.trim() : null });
    let teacherId = null;
    if (role === "TEACHER") {
      teacherId = Number(db.prepare("INSERT INTO teachers (user_id,full_name,department) VALUES (?,?,?)")
        .run(userId, body.fullName.trim(), body.department || "").lastInsertRowid);
      saveTeacherLinks(teacherId, subjectIds, groupIds);
    }
    return { userId, teacherId, code };
  });
  logActivity(req, "Илова кардани корманд", role, created.userId, null, { fullName: body.fullName, phone, role, faculty: body.faculty || null });
  res.status(201).json({ id: created.teacherId ?? created.userId, userId: created.userId, teacherId: created.teacherId, registrationCode: created.code });
}

const TEACHER_SELECT = `
  SELECT t.*, u.phone, u.faculty, u.registered, u.reg_code_enc, u.reg_code_expires,
    (u.reg_code_expires IS NOT NULL AND u.reg_code_expires <= datetime('now')) AS code_expired,
    (SELECT group_concat(group_id) FROM teacher_groups WHERE teacher_id=t.id) AS group_ids,
    (SELECT group_concat(subject_id) FROM teacher_subjects WHERE teacher_id=t.id) AS subject_ids
  FROM teachers t LEFT JOIN users u ON u.id=t.user_id`;
const idList = text => (text ? String(text).split(",").map(Number) : []);

app.get("/api/teachers", authRequired, allow("ADMIN", "DEAN", "DEPUTY_DEAN"), (req, res) => {
  const isAdmin = req.user.role === "ADMIN";
  res.json(db.prepare(`${TEACHER_SELECT} WHERE t.active=1 ORDER BY t.full_name`).all().map(row => {
    const view = withCode(row, isAdmin);
    view.group_ids = idList(row.group_ids);
    view.subject_ids = idList(row.subject_ids);
    return view;
  }));
});

app.post("/api/teachers", authRequired, allow("ADMIN"), (req, res) => createEmployee(req, res, "TEACHER"));
app.post("/api/employees", authRequired, allow("ADMIN"), (req, res) => createEmployee(req, res));

app.put("/api/teachers/:id", authRequired, allow("ADMIN"), (req, res) => {
  const before = db.prepare("SELECT * FROM teachers WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Омӯзгор ёфт нашуд" });
  if (req.body.phone !== undefined && before.user_id) {
    const phone = normalizePhone(req.body.phone);
    if (!phone) return res.status(400).json({ error: "Рақами телефон нодуруст аст" });
    if (!changePhone(before.user_id, phone)) return res.status(409).json({ error: "Ин рақами телефон аллакай сабт шудааст" });
  }
  db.prepare("UPDATE teachers SET full_name=?,department=?,active=? WHERE id=?")
    .run(req.body.fullName ?? before.full_name, req.body.department ?? before.department, req.body.active ?? before.active, req.params.id);
  if (before.user_id) db.prepare("UPDATE users SET full_name=?, faculty=COALESCE(?,faculty) WHERE id=?")
    .run(req.body.fullName ?? before.full_name, nonEmpty(req.body.faculty) ? req.body.faculty.trim() : null, before.user_id);
  const after = db.prepare("SELECT * FROM teachers WHERE id=?").get(req.params.id);
  logActivity(req, "Таҳрир кардани омӯзгор", "TEACHER", req.params.id, before, after);
  res.json(after);
});

app.post("/api/teachers/:id/links", authRequired, allow("ADMIN"), (req, res) => {
  if (!db.prepare("SELECT 1 FROM teachers WHERE id=?").get(req.params.id)) return res.status(404).json({ error: "Омӯзгор ёфт нашуд" });
  const { subjectIds = [], groupIds = [] } = req.body;
  inTransaction(() => saveTeacherLinks(req.params.id, subjectIds.map(Number), groupIds.map(Number)));
  logActivity(req, "Вобаста кардани фанҳо ва гурӯҳҳо", "TEACHER", req.params.id, null, { subjectIds, groupIds });
  res.json({ ok: true });
});

// ───────────── Гурӯҳҳо ─────────────
app.get("/api/groups", authRequired, (req, res) => {
  const filter = groupFilter(req.user, "g.id");
  res.json(db.prepare(`
    SELECT g.*, COUNT(s.id) AS student_count
    FROM groups g LEFT JOIN students s ON s.group_id=g.id AND s.active=1
    WHERE g.active=1 AND ${filter.sql} GROUP BY g.id ORDER BY g.name
  `).all(...filter.params));
});

app.post("/api/groups", authRequired, allow("ADMIN"), (req, res) => {
  if (!req.body.name) return res.status(400).json({ error: "Номи гурӯҳ лозим аст" });
  try {
    const result = db.prepare("INSERT INTO groups (name,course,specialty,faculty) VALUES (?,?,?,?)")
      .run(req.body.name, req.body.course || null, req.body.specialty || "", nonEmpty(req.body.faculty) ? req.body.faculty.trim() : null);
    logActivity(req, "Сохтан ё тағйири гурӯҳ", "GROUP", result.lastInsertRowid, null, req.body);
    res.status(201).json({ id: result.lastInsertRowid });
  } catch {
    res.status(409).json({ error: "Гурӯҳ бо ин ном аллакай мавҷуд аст" });
  }
});

app.put("/api/groups/:id", authRequired, allow("ADMIN"), (req, res) => {
  const before = db.prepare("SELECT * FROM groups WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Гурӯҳ ёфт нашуд" });
  try {
    db.prepare("UPDATE groups SET name=?,course=?,specialty=?,faculty=?,active=? WHERE id=?")
      .run(req.body.name ?? before.name, req.body.course ?? before.course, req.body.specialty ?? before.specialty,
        req.body.faculty ?? before.faculty, req.body.active ?? before.active, req.params.id);
  } catch {
    return res.status(409).json({ error: "Гурӯҳ бо ин ном аллакай мавҷуд аст" });
  }
  const after = db.prepare("SELECT * FROM groups WHERE id=?").get(req.params.id);
  if (nonEmpty(after.faculty)) {
    db.prepare("UPDATE students SET faculty=? WHERE group_id=?").run(after.faculty, after.id);
    db.prepare("UPDATE users SET faculty=? WHERE id IN (SELECT user_id FROM students WHERE group_id=? AND user_id IS NOT NULL)").run(after.faculty, after.id);
  }
  logActivity(req, "Таҳрир кардани гурӯҳ", "GROUP", req.params.id, before, after);
  res.json(after);
});

app.put("/api/groups/:id/teachers", authRequired, allow("ADMIN"), (req, res) => {
  if (!db.prepare("SELECT 1 FROM groups WHERE id=?").get(req.params.id)) return res.status(404).json({ error: "Гурӯҳ ёфт нашуд" });
  const ids = (Array.isArray(req.body?.teacherIds) ? req.body.teacherIds : []).map(Number).filter(Number.isInteger);
  inTransaction(() => {
    db.prepare("DELETE FROM teacher_groups WHERE group_id=?").run(req.params.id);
    for (const id of ids) {
      if (db.prepare("SELECT 1 FROM teachers WHERE id=?").get(id)) db.prepare("INSERT OR IGNORE INTO teacher_groups VALUES (?,?)").run(id, req.params.id);
    }
  });
  logActivity(req, "Вобастаи омӯзгорон ба гурӯҳ", "GROUP", req.params.id, null, { teacherIds: ids });
  res.json({ ok: true });
});

app.get("/api/groups/:id/students", authRequired, (req, res) => {
  if (!canAccessGroup(req.user, req.params.id)) return res.status(403).json({ error: "Ин гурӯҳ ба шумо вобаста нест" });
  const rows = db.prepare(`SELECT s.*, u.phone FROM students s LEFT JOIN users u ON u.id=s.user_id
    WHERE s.group_id=? AND s.active=1 ORDER BY s.full_name`).all(req.params.id);
  // Донишҷӯ рақами телефони ҳамгурӯҳонро намебинад.
  res.json(req.user.role === "STUDENT" ? rows.map(({ phone, ...rest }) => rest) : rows);
});
app.get("/api/subjects", authRequired, (req, res) => res.json(db.prepare("SELECT * FROM subjects WHERE active=1 ORDER BY name").all()));

app.post("/api/subjects", authRequired, allow("ADMIN"), (req, res) => {
  if (!req.body.name) return res.status(400).json({ error: "Номи фан лозим аст" });
  const result = db.prepare("INSERT INTO subjects (name,code) VALUES (?,?)").run(req.body.name, req.body.code || "");
  logActivity(req, "Илова кардани фан", "SUBJECT", result.lastInsertRowid, null, req.body);
  res.status(201).json({ id: result.lastInsertRowid });
});


app.get("/api/schedules", authRequired, (req, res) => {
  let sql = `
    SELECT s.*,g.name AS group_name,sub.name AS subject_name,t.full_name AS teacher_name
    FROM schedules s JOIN groups g ON g.id=s.group_id
    JOIN subjects sub ON sub.id=s.subject_id LEFT JOIN teachers t ON t.id=s.teacher_id
  `;
  const params = [];
  if (req.user.role === "TEACHER") {
    const teacher = teacherOf(req.user);
    sql += " WHERE s.teacher_id=?";
    params.push(teacher?.id || -1);
  } else if (req.user.role !== "ADMIN") {
    const filter = groupFilter(req.user, "s.group_id");
    sql += ` WHERE ${filter.sql}`;
    params.push(...filter.params);
  }
  sql += " ORDER BY s.day_of_week,s.start_time";
  res.json(db.prepare(sql).all(...params));
});

// ───────────── Давомот ─────────────
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES = ["PRESENT", "ABSENT", "EXCUSED"];

app.get("/api/attendance", authRequired, (req, res) => {
  const { date, groupId, subjectId } = req.query;
  const clauses = [];
  const params = [];
  if (date) { clauses.push("a.attendance_date=?"); params.push(date); }
  if (groupId) { clauses.push("a.group_id=?"); params.push(groupId); }
  if (subjectId) { clauses.push("a.subject_id=?"); params.push(subjectId); }
  if (req.user.role === "STUDENT") {
    const student = studentOf(req.user);
    clauses.push("a.student_id=?");
    params.push(student?.id || -1);
  } else {
    const filter = groupFilter(req.user, "a.group_id");
    clauses.push(filter.sql);
    params.push(...filter.params);
  }
  const sql = `
    SELECT a.*,s.full_name AS student_name,s.student_number,g.name AS group_name,sub.name AS subject_name
    FROM attendance a JOIN students s ON s.id=a.student_id
    JOIN groups g ON g.id=a.group_id JOIN subjects sub ON sub.id=a.subject_id
    WHERE ${clauses.join(" AND ")}
    ORDER BY a.attendance_date DESC,s.full_name`;
  res.json(db.prepare(sql).all(...params));
});

app.post("/api/attendance", authRequired, allow("ADMIN", "TEACHER"), (req, res) => {
  const { groupId, subjectId, attendanceDate, records = [] } = req.body || {};
  if (!groupId || !subjectId || !DATE_RE.test(String(attendanceDate)) || !Array.isArray(records)) return res.status(400).json({ error: "Маълумоти давомот пурра нест" });
  // Дастрасӣ ба гурӯҳ дар сервер санҷида мешавад (омӯзгор танҳо гурӯҳҳои худро).
  if (!canAccessGroup(req.user, groupId)) return res.status(403).json({ error: "Ин гурӯҳ ба шумо вобаста нест" });
  if (!db.prepare("SELECT 1 FROM subjects WHERE id=? AND active=1").get(subjectId)) return res.status(400).json({ error: "Фан ёфт нашуд" });
  const teacher = req.user.role === "TEACHER" ? teacherOf(req.user) : null;
  if (req.user.role === "TEACHER" && !teacher) return res.status(403).json({ error: "Профили омӯзгор ёфт нашуд" });

  const memberIds = new Set(db.prepare("SELECT id FROM students WHERE group_id=? AND active=1").all(groupId).map(r => r.id));
  const valid = records.filter(r => STATUSES.includes(r.status));
  if (valid.some(r => !memberIds.has(Number(r.studentId)))) {
    return res.status(400).json({ error: "Донишҷӯ ба ин гурӯҳ тааллуқ надорад" });
  }
  let saved = 0;
  try {
    inTransaction(() => {
      for (const record of valid) {
        if (req.user.role === "TEACHER") {
          const existing = db.prepare(`SELECT created_at FROM attendance
            WHERE student_id=? AND subject_id=? AND attendance_date=?`).get(record.studentId, subjectId, attendanceDate);
          if (existing) {
            const created = new Date((existing.created_at || "").replace(" ", "T") + "Z");
            if (Date.now() - created.getTime() >= 60 * 60 * 1000) {
              const error = new Error("locked");
              error.locked = true;
              throw error;
            }
          }
        }
        db.prepare(`INSERT INTO attendance
          (student_id,subject_id,group_id,teacher_id,attendance_date,status,note)
          VALUES (?,?,?,?,?,?,?)
          ON CONFLICT(student_id,subject_id,attendance_date)
          DO UPDATE SET status=excluded.status,note=excluded.note,updated_at=datetime('now')`)
          .run(record.studentId, subjectId, groupId, teacher?.id || null, attendanceDate, record.status, record.note || "");
        saved++;
      }
    });
  } catch (error) {
    if (error.locked) return res.status(423).json({ error: "Сабти давомот пас аз як соат қулф шудааст" });
    throw error;
  }
  logActivity(req, "Сабти давомот", "ATTENDANCE", null, null, { groupId, subjectId, attendanceDate, count: saved });
  res.status(201).json({ saved });
});

app.put("/api/attendance/:id", authRequired, allow("ADMIN", "DEAN", "DEPUTY_DEAN"), (req, res) => {
  const before = db.prepare("SELECT * FROM attendance WHERE id=?").get(req.params.id);
  if (!before || !canAccessGroup(req.user, before.group_id)) return res.status(404).json({ error: "Сабти давомот ёфт нашуд" });
  if (req.body.status && !STATUSES.includes(req.body.status)) return res.status(400).json({ error: "Ҳолати давомот нодуруст аст" });
  db.prepare("UPDATE attendance SET status=?,note=?,updated_at=datetime('now') WHERE id=?")
    .run(req.body.status || before.status, req.body.note ?? before.note, req.params.id);
  const after = db.prepare("SELECT * FROM attendance WHERE id=?").get(req.params.id);
  logActivity(req, "Ислоҳ кардани давомот", "ATTENDANCE", req.params.id, before, after);
  res.json(after);
});

// ───────────── Паёмҳо (танҳо бо шахсони иҷозатдода) ─────────────
function directoryFor(user) {
  const base = "SELECT DISTINCT u.id,u.full_name,u.role FROM users u";
  const active = "u.active=1 AND u.registered=1 AND u.id<>?";
  if (user.role === "ADMIN") return db.prepare(`${base} WHERE ${active} ORDER BY u.full_name`).all(user.id);
  if (user.role === "TEACHER") {
    const teacher = teacherOf(user);
    return db.prepare(`${base} JOIN students s ON s.user_id=u.id
      WHERE ${active} AND s.active=1 AND s.group_id IN (SELECT group_id FROM teacher_groups WHERE teacher_id=?) ORDER BY u.full_name`)
      .all(user.id, teacher?.id ?? -1);
  }
  if (user.role === "STUDENT") {
    const student = studentOf(user);
    return db.prepare(`${base} JOIN teachers t ON t.user_id=u.id JOIN teacher_groups tg ON tg.teacher_id=t.id
      WHERE ${active} AND t.active=1 AND tg.group_id=? ORDER BY u.full_name`).all(user.id, student?.group_id ?? -1);
  }
  const sf = studentFilter(user, "s");
  const teachers = db.prepare(`${base} WHERE ${active} AND u.role='TEACHER'`).all(user.id);
  const students = db.prepare(`${base} JOIN students s ON s.user_id=u.id WHERE ${active} AND s.active=1 AND ${sf.sql}`).all(user.id, ...sf.params);
  return [...teachers, ...students].sort((a, b) => a.full_name.localeCompare(b.full_name));
}

app.get("/api/messages", authRequired, (req, res) => {
  const peerId = req.query.peerId;
  if (!peerId) {
    const talked = db.prepare(`
      SELECT u.id,u.full_name,u.role
      FROM users u JOIN (
        SELECT CASE WHEN sender_id=? THEN recipient_id ELSE sender_id END AS peer_id
        FROM messages WHERE sender_id=? OR recipient_id=?
      ) m ON m.peer_id=u.id
      GROUP BY u.id
    `).all(req.user.id, req.user.id, req.user.id);
    const merged = new Map([...directoryFor(req.user), ...talked].map(p => [p.id, p]));
    return res.json([...merged.values()].sort((a, b) => a.full_name.localeCompare(b.full_name)));
  }
  const rows = db.prepare(`
    SELECT m.*,s.full_name AS sender_name,r.full_name AS recipient_name
    FROM messages m JOIN users s ON s.id=m.sender_id JOIN users r ON r.id=m.recipient_id
    WHERE (m.sender_id=? AND m.recipient_id=?) OR (m.sender_id=? AND m.recipient_id=?)
    ORDER BY m.created_at ASC
  `).all(req.user.id, peerId, peerId, req.user.id);
  db.prepare("UPDATE messages SET read_at=datetime('now') WHERE recipient_id=? AND sender_id=? AND read_at IS NULL")
    .run(req.user.id, peerId);
  res.json(rows);
});

app.post("/api/messages", authRequired, (req, res) => {
  if (!req.body.recipientId || !req.body.body?.trim()) return res.status(400).json({ error: "Гирифта ва матни паём лозиманд" });
  const recipient = db.prepare("SELECT id,active FROM users WHERE id=?").get(req.body.recipientId);
  if (!recipient || !recipient.active) return res.status(404).json({ error: "Истифодабаранда ёфт нашуд" });
  const inDirectory = directoryFor(req.user).some(p => p.id === recipient.id);
  const isReply = db.prepare("SELECT 1 FROM messages WHERE sender_id=? AND recipient_id=?").get(recipient.id, req.user.id);
  if (!inDirectory && !isReply) return res.status(403).json({ error: "Шумо ба ин корбар паём фиристода наметавонед" });
  const result = db.prepare("INSERT INTO messages (sender_id,recipient_id,body) VALUES (?,?,?)")
    .run(req.user.id, recipient.id, req.body.body.trim());
  db.prepare("INSERT INTO notifications (user_id,title,body) VALUES (?,?,?)")
    .run(recipient.id, "Паёми нав", req.body.body.trim().slice(0, 200));
  logActivity(req, "Фиристодани паём", "MESSAGE", result.lastInsertRowid, null, { recipientId: recipient.id });
  res.status(201).json({ id: result.lastInsertRowid });
});

app.get("/api/users-directory", authRequired, (req, res) => res.json(directoryFor(req.user)));

// Файлҳо танҳо барои корбарони воридшуда (на ҳамчун файли оммавӣ).
app.get("/api/files/:storedName", authRequired, (req, res) => {
  const file = db.prepare("SELECT * FROM attachments WHERE stored_name=?").get(req.params.storedName);
  if (!file) return res.status(404).json({ error: "Файл ёфт нашуд" });
  res.setHeader("Content-Type", file.mime_type || "application/octet-stream");
  res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(file.original_name)}`);
  res.sendFile(path.join(UPLOAD_DIR, file.stored_name));
});

// ───────────── Ҳисобҳо ва ҳуқуқ (танҳо Администратор) ─────────────
app.get("/api/users", authRequired, allow("ADMIN"), (req, res) => {
  const rows = db.prepare(`SELECT id,username,phone,full_name,role,faculty,active,registered,created_at,reg_code_enc,reg_code_expires,
    (reg_code_expires IS NOT NULL AND reg_code_expires <= datetime('now')) AS code_expired
    FROM users ORDER BY full_name`).all();
  res.json(rows.map(r => withCode(r, true)));
});

app.post("/api/users", authRequired, allow("ADMIN"), (req, res) => {
  if (req.body?.role === "STUDENT") return res.status(400).json({ error: "Донишҷӯро аз саҳифаи «Донишҷӯён» илова кунед" });
  createEmployee(req, res);
});

app.put("/api/users/:id", authRequired, allow("ADMIN"), (req, res) => {
  const before = db.prepare("SELECT id,username,phone,full_name,role,faculty,active FROM users WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Ҳисоб ёфт нашуд" });
  const self = Number(req.params.id) === Number(req.user.id);
  if (self && ((req.body.active !== undefined && !Number(req.body.active)) || (req.body.role && req.body.role !== before.role))) {
    return res.status(400).json({ error: "Ҳисоби ҷории худро ғайрифаъол кардан ё нақши онро тағйир додан мумкин нест" });
  }
  if (req.body.role && req.body.role !== before.role) {
    if (!ROLES.includes(req.body.role) || req.body.role === "STUDENT" || before.role === "STUDENT") {
      return res.status(400).json({ error: "Тағйири нақш ба ин навъ имконнопазир аст" });
    }
  }
  if (req.body.phone !== undefined) {
    const phone = normalizePhone(req.body.phone);
    if (!phone) return res.status(400).json({ error: "Рақами телефон нодуруст аст" });
    if (!changePhone(before.id, phone)) return res.status(409).json({ error: "Ин рақами телефон аллакай сабт шудааст" });
  }
  const role = req.body.role ?? before.role;
  db.prepare("UPDATE users SET full_name=?,role=?,faculty=?,active=? WHERE id=?")
    .run(req.body.fullName ?? before.full_name, role, req.body.faculty ?? before.faculty, req.body.active ?? before.active, req.params.id);
  if (role === "TEACHER" && !db.prepare("SELECT 1 FROM teachers WHERE user_id=?").get(before.id)) {
    db.prepare("INSERT INTO teachers (user_id,full_name,department) VALUES (?,?,'')").run(before.id, req.body.fullName ?? before.full_name);
  }
  const after = db.prepare("SELECT id,username,phone,full_name,role,faculty,active FROM users WHERE id=?").get(req.params.id);
  logActivity(req, "Таҳрир ё ғайрифаъол кардани ҳисоб", "USER", req.params.id, before, after);
  res.json(after);
});

// Рамзи нави бақайдгирӣ: рамзи пештара бекор мешавад, корбар бояд аз нав рамзи шахсиро созад.
app.post("/api/users/:id/regenerate-code", authRequired, allow("ADMIN"), (req, res) => {
  const user = db.prepare("SELECT id,role,active FROM users WHERE id=?").get(req.params.id);
  if (!user) return res.status(404).json({ error: "Ҳисоб ёфт нашуд" });
  if (Number(user.id) === Number(req.user.id)) return res.status(400).json({ error: "Рамзи ҳисоби ҷории худро аз нав сохтан мумкин нест" });
  const code = issueCode(user.id);
  logActivity(req, "Сохтани рамзи нави бақайдгирӣ", "USER", user.id, null, { role: user.role });
  res.json({ registrationCode: code });
});
app.post("/api/schedules", authRequired, allow("ADMIN"), (req, res) => {
  const { groupId, subjectId, teacherId, dayOfWeek, startTime, endTime, room } = req.body;
  if (!groupId || !subjectId || dayOfWeek === undefined || !startTime || !endTime) return res.status(400).json({ error: "Маълумоти ҷадвал пурра нест" });
  const result = db.prepare(`INSERT INTO schedules
    (group_id,subject_id,teacher_id,day_of_week,start_time,end_time,room)
    VALUES (?,?,?,?,?,?,?)`).run(groupId, subjectId, teacherId || null, dayOfWeek, startTime, endTime, room || "");
  logActivity(req, "Тағйир ё илова кардани ҷадвали дарсӣ", "SCHEDULE", result.lastInsertRowid, null, req.body);
  res.status(201).json({ id: result.lastInsertRowid });
});

app.put("/api/schedules/:id", authRequired, allow("ADMIN"), (req, res) => {
  const before = db.prepare("SELECT * FROM schedules WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Ҷадвал ёфт нашуд" });
  db.prepare(`UPDATE schedules SET group_id=?,subject_id=?,teacher_id=?,day_of_week=?,start_time=?,end_time=?,room=? WHERE id=?`)
    .run(req.body.groupId ?? before.group_id, req.body.subjectId ?? before.subject_id, req.body.teacherId ?? before.teacher_id,
      req.body.dayOfWeek ?? before.day_of_week, req.body.startTime ?? before.start_time,
      req.body.endTime ?? before.end_time, req.body.room ?? before.room, req.params.id);
  const after = db.prepare("SELECT * FROM schedules WHERE id=?").get(req.params.id);
  logActivity(req, "Тағйир ё илова кардани ҷадвали дарсӣ", "SCHEDULE", req.params.id, before, after);
  res.json(after);
});

app.get("/api/announcements", authRequired, (req, res) => {
  const rows = db.prepare(`
    SELECT a.*,u.full_name AS author_name
    FROM announcements a JOIN users u ON u.id=a.author_id
    ORDER BY a.created_at DESC
  `).all();
  res.json(rows);
});

app.post("/api/announcements", authRequired, allow("ADMIN", "DEAN", "DEPUTY_DEAN", "TEACHER"), (req, res) => {
  if (!req.body.title || !req.body.body) return res.status(400).json({ error: "Сарлавҳа ва матн лозиманд" });
  const result = db.prepare("INSERT INTO announcements (author_id,title,body,target_type,target_id) VALUES (?,?,?,?,?)")
    .run(req.user.id, req.body.title, req.body.body, req.body.targetType || "ALL", req.body.targetId || null);
  logActivity(req, "Фиристодани эълон", "ANNOUNCEMENT", result.lastInsertRowid, null, req.body);
  res.status(201).json({ id: result.lastInsertRowid });
});

const upload = multer({
  dest: UPLOAD_DIR,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter(req, file, cb) {
    const allowed = [
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.ms-powerpoint",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "image/jpeg",
      "image/png"
    ];
    cb(null, allowed.includes(file.mimetype));
  }
});

app.post("/api/attachments", authRequired, allow("ADMIN", "TEACHER", "DEAN", "DEPUTY_DEAN"), upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Формати файл ё андозаи он номатлуб аст" });
  const result = db.prepare(`INSERT INTO attachments
    (owner_id,announcement_id,original_name,stored_name,mime_type,size)
    VALUES (?,?,?,?,?,?)`).run(req.user.id, req.body.announcementId || null, req.file.originalname,
      req.file.filename, req.file.mimetype, req.file.size);
  logActivity(req, "Бор кардани файл", "ATTACHMENT", result.lastInsertRowid, null, { name: req.file.originalname });
  res.status(201).json({ id: result.lastInsertRowid, name: req.file.originalname, url: "/api/files/" + req.file.filename });
});

app.get("/api/attachments", authRequired, (req, res) => {
  res.json(db.prepare("SELECT id,owner_id,original_name,mime_type,size,stored_name,created_at FROM attachments ORDER BY created_at DESC").all());
});

app.get("/api/notifications", authRequired, (req, res) => {
  res.json(db.prepare("SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 50").all(req.user.id));
});

app.put("/api/notifications/:id/read", authRequired, (req, res) => {
  db.prepare("UPDATE notifications SET read_at=datetime('now') WHERE id=? AND user_id=?").run(req.params.id, req.user.id);
  res.json({ ok: true });
});


app.delete("/api/students/:id", authRequired, allow("ADMIN"), (req, res) => {
  const before = db.prepare("SELECT * FROM students WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Донишҷӯ ёфт нашуд" });
  inTransaction(() => {
    db.prepare("UPDATE students SET active=0 WHERE id=?").run(req.params.id);
    if (before.user_id) db.prepare("UPDATE users SET active=0 WHERE id=?").run(before.user_id);
  });
  logActivity(req, "Ғайрифаъол ё ҳазф кардани донишҷӯ", "STUDENT", req.params.id, before, { active: 0 });
  res.json({ ok: true });
});

app.delete("/api/teachers/:id", authRequired, allow("ADMIN"), (req, res) => {
  const before = db.prepare("SELECT * FROM teachers WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Омӯзгор ёфт нашуд" });
  inTransaction(() => {
    db.prepare("UPDATE teachers SET active=0 WHERE id=?").run(req.params.id);
    if (before.user_id) db.prepare("UPDATE users SET active=0 WHERE id=?").run(before.user_id);
  });
  logActivity(req, "Ғайрифаъол ё ҳазф кардани омӯзгор", "TEACHER", req.params.id, before, { active: 0 });
  res.json({ ok: true });
});
app.delete("/api/groups/:id", authRequired, allow("ADMIN"), (req, res) => {
  const before = db.prepare("SELECT * FROM groups WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Гурӯҳ ёфт нашуд" });
  db.prepare("UPDATE groups SET active=0 WHERE id=?").run(req.params.id);
  logActivity(req, "Ғайрифаъол ё ҳазф кардани гурӯҳ", "GROUP", req.params.id, before, { active: 0 });
  res.json({ ok: true });
});

app.delete("/api/subjects/:id", authRequired, allow("ADMIN"), (req, res) => {
  const before = db.prepare("SELECT * FROM subjects WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Фан ёфт нашуд" });
  db.prepare("UPDATE subjects SET active=0 WHERE id=?").run(req.params.id);
  logActivity(req, "Ғайрифаъол ё ҳазф кардани фан", "SUBJECT", req.params.id, before, { active: 0 });
  res.json({ ok: true });
});

app.put("/api/subjects/:id", authRequired, allow("ADMIN"), (req, res) => {
  const before = db.prepare("SELECT * FROM subjects WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Фан ёфт нашуд" });
  db.prepare("UPDATE subjects SET name=?,code=?,active=? WHERE id=?")
    .run(req.body.name ?? before.name, req.body.code ?? before.code, req.body.active ?? before.active, req.params.id);
  const after = db.prepare("SELECT * FROM subjects WHERE id=?").get(req.params.id);
  logActivity(req, "Таҳрир кардани фан", "SUBJECT", req.params.id, before, after);
  res.json(after);
});

app.delete("/api/schedules/:id", authRequired, allow("ADMIN"), (req, res) => {
  const before = db.prepare("SELECT * FROM schedules WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Ҷадвал ёфт нашуд" });
  db.prepare("DELETE FROM schedules WHERE id=?").run(req.params.id);
  logActivity(req, "Ҳазф ё кӯчонидани ҷадвали дарсӣ", "SCHEDULE", req.params.id, before, null);
  res.json({ ok: true });
});

app.delete("/api/announcements/:id", authRequired, allow("ADMIN", "DEAN", "DEPUTY_DEAN", "TEACHER"), (req, res) => {
  const before = db.prepare("SELECT * FROM announcements WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Эълон ёфт нашуд" });
  if (req.user.role !== "ADMIN" && before.author_id !== req.user.id) return res.status(403).json({ error: "Фақат муаллифи эълон метавонад онро ҳазф кунад" });
  db.prepare("DELETE FROM announcements WHERE id=?").run(req.params.id);
  logActivity(req, "Ҳазф кардани эълон", "ANNOUNCEMENT", req.params.id, before, null);
  res.json({ ok: true });
});

app.delete("/api/attachments/:id", authRequired, allow("ADMIN", "TEACHER", "DEAN", "DEPUTY_DEAN"), (req, res) => {
  const before = db.prepare("SELECT * FROM attachments WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Файл ёфт нашуд" });
  if (req.user.role !== "ADMIN" && before.owner_id !== req.user.id) return res.status(403).json({ error: "Фақат соҳиби файл онро ҳазф карда метавонад" });
  const filePath = path.join(UPLOAD_DIR, before.stored_name);
  db.prepare("DELETE FROM attachments WHERE id=?").run(req.params.id);
  fs.unlink(filePath, () => {});
  logActivity(req, "Ҳазф кардани файл", "ATTACHMENT", req.params.id, before, null);
  res.json({ ok: true });
});

app.delete("/api/users/:id", authRequired, allow("ADMIN"), (req, res) => {
  if (Number(req.params.id) === Number(req.user.id)) return res.status(400).json({ error: "Ҳисоби ҷории худро ҳазф кардан мумкин нест" });
  const before = db.prepare("SELECT id,username,full_name,role,active FROM users WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Ҳисоб ёфт нашуд" });
  db.prepare("UPDATE users SET active=0 WHERE id=?").run(req.params.id);
  logActivity(req, "Ҳазф ё ғайрифаъол кардани ҳисоб", "USER", req.params.id, before, { active: 0 });
  res.json({ ok: true });
});

app.get("/api/activity-logs", authRequired, (req, res) => {
  if (req.user.role !== "ADMIN") return res.status(403).json({ error: "Таърихи амалиёт танҳо барои Администратори асосӣ дастрас аст" });
  const { search = "", userId = "", date = "", action = "" } = req.query;
  const clauses = [];
  const params = [];
  if (search) { clauses.push("(l.action LIKE ? OR l.entity_type LIKE ? OR l.old_value LIKE ? OR l.new_value LIKE ?)"); params.push(`%${search}%`,`%${search}%`,`%${search}%`,`%${search}%`); }
  if (userId) { clauses.push("l.actor_id=?"); params.push(userId); }
  if (date) { clauses.push("substr(l.created_at,1,10)=?"); params.push(date); }
  if (action) { clauses.push("l.action=?"); params.push(action); }
  const sql = `
    SELECT l.*,u.full_name AS actor_name,u.role AS actor_role
    FROM activity_logs l LEFT JOIN users u ON u.id=l.actor_id
    ${clauses.length ? "WHERE " + clauses.join(" AND ") : ""}
    ORDER BY l.created_at DESC LIMIT 1000`;
  res.json(db.prepare(sql).all(...params));
});

app.get("/api/backup", authRequired, allow("ADMIN"), (req, res) => {
  const tables = ["users","students","teachers","groups","subjects","schedules","attendance","messages","announcements","attachments","notifications","activity_logs"];
  const backup = {};
  // Рамзҳои ҳашшуда ва рамзҳои бақайдгирӣ ба нусхаи резервӣ дохил намешаванд.
  const columns = { users: "id,username,phone,full_name,role,faculty,active,registered,created_at" };
  for (const table of tables) backup[table] = db.prepare(`SELECT ${columns[table] || "*"} FROM ${table}`).all();
  logActivity(req, "Нусхабардории маълумот", "SYSTEM", null, null, { tables: tables.length });
  res.setHeader("Content-Disposition", 'attachment; filename="uninazorat-backup.json"');
  res.setHeader("Content-Type", "application/json");
  res.json(backup);
});

app.get("/api/reports/:format", authRequired, allow("ADMIN", "DEAN", "DEPUTY_DEAN", "TEACHER"), async (req, res) => {
  const { format } = req.params;
  const { date = "", groupId = "", subjectId = "" } = req.query;
  const clauses = [];
  const params = [];
  if (date) { clauses.push("a.attendance_date=?"); params.push(date); }
  if (groupId) { clauses.push("a.group_id=?"); params.push(groupId); }
  if (subjectId) { clauses.push("a.subject_id=?"); params.push(subjectId); }
  const scope = groupFilter(req.user, "a.group_id");
  clauses.push(scope.sql);
  params.push(...scope.params);
  const sql = `
    SELECT a.attendance_date,a.status,s.full_name,s.student_number,g.name AS group_name,sub.name AS subject_name
    FROM attendance a JOIN students s ON s.id=a.student_id
    JOIN groups g ON g.id=a.group_id JOIN subjects sub ON sub.id=a.subject_id
    ${clauses.length ? "WHERE " + clauses.join(" AND ") : ""}
    ORDER BY a.attendance_date DESC,g.name,s.full_name`;
  const rows = db.prepare(sql).all(...params);
  logActivity(req, "Сохтани ҳисоботи давомот", "REPORT", null, null, { format });

  if (format === "xlsx") {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Давомот");
    sheet.columns = [
      { header: "Сана", key: "attendance_date", width: 14 },
      { header: "Донишҷӯ", key: "full_name", width: 28 },
      { header: "Рақами донишҷӯӣ", key: "student_number", width: 18 },
      { header: "Гурӯҳ", key: "group_name", width: 12 },
      { header: "Фан", key: "subject_name", width: 24 },
      { header: "Ҳолат", key: "status_tj", width: 14 }
    ];
    for (const row of rows) sheet.addRow({
      ...row,
      status_tj: row.status === "PRESENT" ? "Ҳозир" : row.status === "ABSENT" ? "Ғоиб" : "Бо сабаб"
    });
    sheet.getRow(1).font = { bold: true };
    sheet.autoFilter = "A1:F1";
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="davomat.xlsx"');
    await workbook.xlsx.write(res);
    return res.end();
  }

  if (format === "pdf") {
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", 'attachment; filename="davomat.pdf"');
    const doc = new PDFDocument({ size: "A4", margin: 35 });
    doc.pipe(res);
    const fontCandidates = [
      "C:\\Windows\\Fonts\\arial.ttf",
      "C:\\Windows\\Fonts\\segoeui.ttf",
      "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
    ];
    const font = fontCandidates.find(candidate => fs.existsSync(candidate));
    if (font) doc.registerFont("Tajik", font).font("Tajik");
    doc.fontSize(16).text("Ҳисоботи давомоти донишҷӯён", { align: "center" });
    doc.moveDown();
    doc.fontSize(9);
    for (const row of rows) {
      const status = row.status === "PRESENT" ? "Ҳозир" : row.status === "ABSENT" ? "Ғоиб" : "Бо сабаб";
      doc.text(`${row.attendance_date} | ${row.full_name} | ${row.group_name} | ${row.subject_name} | ${status}`);
    }
    doc.end();
    return;
  }
  res.status(400).json({ error: "Формат бояд pdf ё xlsx бошад" });
});

app.use(express.static(path.join(__dirname, "public")));
app.get("/health", (req, res) => {
  res.status(200).json({ ok: true, service: "UniNazorat" });
});
app.all("/api/{*path}", (req, res) => res.status(404).json({ error: "Маршрут ёфт нашуд" }));
app.get("/{*path}", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.use((error, req, res, next) => {
  console.error(error);
  if (res.headersSent) return next(error);
  res.status(500).json({ error: "Хатогии дохилии сервер" });
});

app.listen(PORT, HOST, () => {
  console.log(`UniNazorat on http://${HOST}:${PORT}`);
  console.log(`Database: ${DB_PATH}`);
  console.log(`Uploads: ${UPLOAD_DIR}`);
});
