const express = require("express");
const path = require("path");
const fs = require("fs");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const ExcelJS = require("exceljs");
const PDFDocument = require("pdfkit");
const { DatabaseSync } = require("node:sqlite");

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = "0.0.0.0";
const JWT_SECRET = process.env.JWT_SECRET || (process.env.NODE_ENV === "production"
  ? null
  : "uninazorat-demo-secret-change-in-production");
if (!JWT_SECRET) {
  throw new Error("JWT_SECRET муҳити лозимиро дар Railway муқаррар кунед");
}

const DATA_DIR = process.env.DATA_DIR || __dirname;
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

function seed() {
  const userCount = db.prepare("SELECT COUNT(*) AS count FROM users").get().count;
  if (userCount > 0) return;

  const adminPassword = process.env.ADMIN_PASSWORD || "123456";
  const demoPassword = process.env.DEMO_PASSWORD || "123456";
  const password = bcrypt.hashSync(demoPassword, 10);
  const adminPasswordHash = bcrypt.hashSync(adminPassword, 10);
  const insertUser = db.prepare("INSERT INTO users (username,password_hash,full_name,role) VALUES (?,?,?,?)");
  const admin = insertUser.run("admin", adminPasswordHash, "Соҳиби асосии система", "ADMIN").lastInsertRowid;
  const dean = insertUser.run("dean", password, "Декани факултет", "DEAN").lastInsertRowid;
  const deputy = insertUser.run("deputy", password, "Муовини декан", "DEPUTY_DEAN").lastInsertRowid;
  const teacher = insertUser.run("teacher", password, "Аминов Фаррух Раҳимович", "TEACHER").lastInsertRowid;
  const student = insertUser.run("student", password, "Раҳимова Малика Ҷамшедовна", "STUDENT").lastInsertRowid;

  const groupId = db.prepare("INSERT INTO groups (name,course,specialty) VALUES (?,?,?)").run("ИТ-101", 1, "Технологияҳои иттилоотӣ").lastInsertRowid;
  db.prepare("INSERT INTO groups (name,course,specialty) VALUES (?,?,?)").run("ИТ-102", 1, "Технологияҳои иттилоотӣ");
  db.prepare("INSERT INTO groups (name,course,specialty) VALUES (?,?,?)").run("М-201", 2, "Математика");

  const subjectIds = [];
  for (const [name, code] of [
    ["Алгоритмҳо ва сохторҳои додаҳо", "IT-210"],
    ["Веб-барномасозӣ", "IT-230"],
    ["Базаҳои додаҳо", "DB-220"],
    ["Шабакаҳои компютерӣ", "NET-205"]
  ]) subjectIds.push(db.prepare("INSERT INTO subjects (name,code) VALUES (?,?)").run(name, code).lastInsertRowid);

  const teacherId = db.prepare("INSERT INTO teachers (user_id,full_name,department) VALUES (?,?,?)").run(teacher, "Аминов Фаррух Раҳимович", "Фанҳои информатика").lastInsertRowid;
  db.prepare("INSERT INTO teacher_groups (teacher_id,group_id) VALUES (?,?)").run(teacherId, groupId);
  db.prepare("INSERT INTO teacher_groups (teacher_id,group_id) VALUES (?,?)").run(teacherId, db.prepare("SELECT id FROM groups WHERE name='ИТ-102'").get().id);
  db.prepare("INSERT INTO teacher_subjects (teacher_id,subject_id) VALUES (?,?)").run(teacherId, subjectIds[0]);
  db.prepare("INSERT INTO teacher_subjects (teacher_id,subject_id) VALUES (?,?)").run(teacherId, subjectIds[1]);

  const insertStudent = db.prepare(`INSERT INTO students
    (user_id,student_number,full_name,faculty,specialty,course,group_id)
    VALUES (?,?,?,?,?,?,?)`);
  const studentId = insertStudent.run(student, "TU-2026-001", "Раҳимова Малика Ҷамшедовна", "Факултаи технологияҳои иттилоотӣ", "Технологияҳои иттилоотӣ", 1, groupId).lastInsertRowid;
  for (const [number, name, course, groupName] of [
    ["TU-2026-002", "Каримов Ҷамшед Аҳмадович", 1, "ИТ-101"],
    ["TU-2026-003", "Сафарова Нигина Олимовна", 1, "ИТ-101"],
    ["TU-2026-004", "Назаров Беҳрӯз Илҳомович", 1, "ИТ-102"],
    ["TU-2026-005", "Абдуллоева Заҳро Раҳимовна", 2, "М-201"]
  ]) {
    const gid = db.prepare("SELECT id FROM groups WHERE name=?").get(groupName).id;
    insertStudent.run(null, number, name, "Факултаи технологияҳои иттилоотӣ", "Технологияҳои иттилоотӣ", course, gid);
  }

  for (let i = 0; i < 7; i++) {
    const date = new Date();
    date.setDate(date.getDate() - i);
    const dateText = date.toISOString().slice(0, 10);
    for (let studentIndex = 0; studentIndex < 5; studentIndex++) {
      const sid = db.prepare("SELECT id FROM students LIMIT 1 OFFSET ?").get(studentIndex).id;
      const status = studentIndex === 0 && i === 0 ? "PRESENT" : (i % 4 === 3 && studentIndex === 3 ? "ABSENT" : (i % 5 === 2 && studentIndex === 2 ? "EXCUSED" : "PRESENT"));
      db.prepare(`INSERT OR IGNORE INTO attendance
        (student_id,subject_id,group_id,teacher_id,attendance_date,status)
        VALUES (?,?,?,?,?,?)`).run(sid, subjectIds[i % subjectIds.length], studentIndex === 4 ? db.prepare("SELECT id FROM groups WHERE name='М-201'").get().id : groupId, teacherId, dateText, status);
    }
  }

  db.prepare(`INSERT INTO schedules (group_id,subject_id,teacher_id,day_of_week,start_time,end_time,room)
    VALUES (?,?,?,?,?,?,?)`).run(groupId, subjectIds[0], teacherId, 1, "09:00", "10:30", "302");
  db.prepare(`INSERT INTO schedules (group_id,subject_id,teacher_id,day_of_week,start_time,end_time,room)
    VALUES (?,?,?,?,?,?,?)`).run(groupId, subjectIds[1], teacherId, 2, "10:45", "12:15", "214");
  db.prepare(`INSERT INTO schedules (group_id,subject_id,teacher_id,day_of_week,start_time,end_time,room)
    VALUES (?,?,?,?,?,?,?)`).run(groupId, subjectIds[2], teacherId, 3, "13:00", "14:30", "Лаб. 4");

  db.prepare("INSERT INTO announcements (author_id,title,body,target_type) VALUES (?,?,?,?)")
    .run(dean, "Хуш омадед ба UniNazorat", "Системаи назорати давомат фаъол аст.", "ALL");
  db.prepare("INSERT INTO activity_logs (actor_id,action,entity_type,entity_id,new_value) VALUES (?,?,?,?,?)")
    .run(admin, "Сохтани система", "SYSTEM", null, "UniNazorat оғоз карда шуд");

  return { admin, dean, deputy, teacher, student };
}

seed();

app.use(express.json({ limit: "2mb" }));
app.use("/uploads", express.static(UPLOAD_DIR));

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

function authRequired(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : (req.query.token || null);
  if (!token) return res.status(401).json({ error: "Воридшавӣ лозим аст" });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    const active = db.prepare("SELECT active FROM users WHERE id=?").get(req.user.id);
    if (!active || !active.active) return res.status(403).json({ error: "Ҳисоб ғайрифаъол аст" });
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

app.post("/api/login", (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: "Номи корбар ва парол лозиманд" });
  const user = db.prepare("SELECT * FROM users WHERE username=?").get(username);
  if (!user || !user.active || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: "Номи корбар ё парол нодуруст аст" });
  }
  const token = jwt.sign({ id: user.id, role: user.role, username: user.username, fullName: user.full_name }, JWT_SECRET, { expiresIn: "12h" });
  logActivity({ ...req, user: { id: user.id } }, "Ворид шудан ба система", "USER", user.id, null, { role: user.role });
  res.json({ token, user: { id: user.id, username: user.username, fullName: user.full_name, role: user.role } });
});

app.post("/api/logout", authRequired, (req, res) => {
  logActivity(req, "Хуруҷ аз система", "USER", req.user.id);
  res.json({ ok: true });
});

app.get("/api/me", authRequired, (req, res) => res.json(req.user));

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

  const stats = {
    students: db.prepare("SELECT COUNT(*) AS c FROM students WHERE active=1").get().c,
    teachers: db.prepare("SELECT COUNT(*) AS c FROM teachers WHERE active=1").get().c,
    groups: db.prepare("SELECT COUNT(*) AS c FROM groups WHERE active=1").get().c,
    subjects: db.prepare("SELECT COUNT(*) AS c FROM subjects WHERE active=1").get().c
  };
  const attendanceRows = db.prepare("SELECT status,COUNT(*) AS c FROM attendance GROUP BY status").all();
  const attendance = Object.fromEntries(attendanceRows.map(row => [row.status, row.c]));
  const total = attendanceRows.reduce((sum, row) => sum + row.c, 0);

  let schedule = [];
  if (req.user.role === "TEACHER") {
    const teacher = db.prepare("SELECT id FROM teachers WHERE user_id=?").get(req.user.id);
    if (teacher) schedule = db.prepare(`
      SELECT s.*, g.name AS group_name, sub.name AS subject_name
      FROM schedules s JOIN groups g ON g.id=s.group_id
      JOIN subjects sub ON sub.id=s.subject_id
      WHERE s.teacher_id=? ORDER BY s.day_of_week,s.start_time
    `).all(teacher.id);
  }
  res.json({
    stats: { ...stats, attendance: total,
      present: attendance.PRESENT || 0, absent: attendance.ABSENT || 0, excused: attendance.EXCUSED || 0 },
    schedule
  });
});

app.get("/api/students", authRequired, allow("ADMIN", "DEAN", "DEPUTY_DEAN"), (req, res) => {
  const { search = "", groupId = "", course = "" } = req.query;
  const clauses = ["s.active=1"];
  const params = [];
  if (search) { clauses.push("(s.full_name LIKE ? OR s.student_number LIKE ?)"); params.push(`%${search}%`, `%${search}%`); }
  if (groupId) { clauses.push("s.group_id=?"); params.push(groupId); }
  if (course) { clauses.push("s.course=?"); params.push(course); }
  const rows = db.prepare(`
    SELECT s.*, g.name AS group_name
    FROM students s LEFT JOIN groups g ON g.id=s.group_id
    WHERE ${clauses.join(" AND ")} ORDER BY s.full_name
  `).all(...params);
  res.json(rows);
});

app.post("/api/students", authRequired, allow("ADMIN"), (req, res) => {
  const { studentNumber, fullName, faculty, specialty, course, groupId, username, password } = req.body;
  if (!studentNumber || !fullName) return res.status(400).json({ error: "Ном ва рақами донишҷӯӣ лозиманд" });
  let userId = null;
  if (username) {
    const existing = db.prepare("SELECT id FROM users WHERE username=?").get(username);
    if (existing) return res.status(409).json({ error: "Ин номи корбар аллакай мавҷуд аст" });
    userId = db.prepare("INSERT INTO users (username,password_hash,full_name,role) VALUES (?,?,?,?)")
      .run(username, bcrypt.hashSync(password || "123456", 10), fullName, "STUDENT").lastInsertRowid;
  }
  try {
    const result = db.prepare(`INSERT INTO students
      (user_id,student_number,full_name,faculty,specialty,course,group_id)
      VALUES (?,?,?,?,?,?,?)`).run(userId, studentNumber, fullName, faculty || "", specialty || "", course || null, groupId || null);
    logActivity(req, "Илова кардани донишҷӯ", "STUDENT", result.lastInsertRowid, null, req.body);
    res.status(201).json({ id: result.lastInsertRowid });
  } catch (error) {
    if (userId) db.prepare("DELETE FROM users WHERE id=?").run(userId);
    res.status(409).json({ error: "Рақами донишҷӯӣ ё маълумоти воридшуда такрорӣ аст" });
  }
});

app.put("/api/students/:id", authRequired, allow("ADMIN"), (req, res) => {
  const before = db.prepare("SELECT * FROM students WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Донишҷӯ ёфт нашуд" });
  db.prepare(`UPDATE students SET student_number=?,full_name=?,faculty=?,specialty=?,course=?,group_id=?,active=?
    WHERE id=?`).run(req.body.studentNumber ?? before.student_number, req.body.fullName ?? before.full_name,
      req.body.faculty ?? before.faculty, req.body.specialty ?? before.specialty,
      req.body.course ?? before.course, req.body.groupId ?? before.group_id,
      req.body.active ?? before.active, req.params.id);
  const after = db.prepare("SELECT * FROM students WHERE id=?").get(req.params.id);
  logActivity(req, "Таҳрир кардани донишҷӯ", "STUDENT", req.params.id, before, after);
  res.json(after);
});

app.get("/api/teachers", authRequired, allow("ADMIN", "DEAN", "DEPUTY_DEAN"), (req, res) => {
  res.json(db.prepare("SELECT * FROM teachers WHERE active=1 ORDER BY full_name").all());
});

app.post("/api/teachers", authRequired, allow("ADMIN"), (req, res) => {
  const { fullName, department, username, password } = req.body;
  if (!fullName) return res.status(400).json({ error: "Номи омӯзгор лозим аст" });
  let userId = null;
  if (username) {
    if (db.prepare("SELECT id FROM users WHERE username=?").get(username)) return res.status(409).json({ error: "Ин номи корбар аллакай мавҷуд аст" });
    userId = db.prepare("INSERT INTO users (username,password_hash,full_name,role) VALUES (?,?,?,?)")
      .run(username, bcrypt.hashSync(password || "123456", 10), fullName, "TEACHER").lastInsertRowid;
  }
  const result = db.prepare("INSERT INTO teachers (user_id,full_name,department) VALUES (?,?,?)")
    .run(userId, fullName, department || "");
  logActivity(req, "Илова кардани омӯзгор", "TEACHER", result.lastInsertRowid, null, req.body);
  res.status(201).json({ id: result.lastInsertRowid });
});

app.put("/api/teachers/:id", authRequired, allow("ADMIN"), (req, res) => {
  const before = db.prepare("SELECT * FROM teachers WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Омӯзгор ёфт нашуд" });
  db.prepare("UPDATE teachers SET full_name=?,department=?,active=? WHERE id=?")
    .run(req.body.fullName ?? before.full_name, req.body.department ?? before.department, req.body.active ?? before.active, req.params.id);
  const after = db.prepare("SELECT * FROM teachers WHERE id=?").get(req.params.id);
  logActivity(req, "Таҳрир кардани омӯзгор", "TEACHER", req.params.id, before, after);
  res.json(after);
});

app.post("/api/teachers/:id/links", authRequired, allow("ADMIN"), (req, res) => {
  const { subjectIds = [], groupIds = [] } = req.body;
  db.prepare("DELETE FROM teacher_subjects WHERE teacher_id=?").run(req.params.id);
  db.prepare("DELETE FROM teacher_groups WHERE teacher_id=?").run(req.params.id);
  for (const subjectId of subjectIds) db.prepare("INSERT OR IGNORE INTO teacher_subjects VALUES (?,?)").run(req.params.id, subjectId);
  for (const groupId of groupIds) db.prepare("INSERT OR IGNORE INTO teacher_groups VALUES (?,?)").run(req.params.id, groupId);
  logActivity(req, "Вобаста кардани фанҳо ва гурӯҳҳо", "TEACHER", req.params.id, null, { subjectIds, groupIds });
  res.json({ ok: true });
});

app.get("/api/groups", authRequired, (req, res) => {
  const allowed = ["ADMIN", "DEAN", "DEPUTY_DEAN"];
  let rows;
  if (allowed.includes(req.user.role)) {
    rows = db.prepare(`
      SELECT g.*,COUNT(s.id) AS student_count
      FROM groups g LEFT JOIN students s ON s.group_id=g.id AND s.active=1
      WHERE g.active=1 GROUP BY g.id ORDER BY g.name
    `).all();
  } else if (req.user.role === "TEACHER") {
    const teacher = db.prepare("SELECT id FROM teachers WHERE user_id=?").get(req.user.id);
    rows = teacher ? db.prepare(`
      SELECT g.*,COUNT(s.id) AS student_count
      FROM teacher_groups tg JOIN groups g ON g.id=tg.group_id
      LEFT JOIN students s ON s.group_id=g.id AND s.active=1
      WHERE tg.teacher_id=? AND g.active=1 GROUP BY g.id ORDER BY g.name
    `).all(teacher.id) : [];
  } else {
    const student = db.prepare("SELECT group_id FROM students WHERE user_id=?").get(req.user.id);
    rows = student ? db.prepare(`
      SELECT g.*,COUNT(s.id) AS student_count
      FROM groups g LEFT JOIN students s ON s.group_id=g.id AND s.active=1
      WHERE g.id=? GROUP BY g.id
    `).all(student.group_id) : [];
  }
  res.json(rows);
});

app.post("/api/groups", authRequired, allow("ADMIN"), (req, res) => {
  if (!req.body.name) return res.status(400).json({ error: "Номи гурӯҳ лозим аст" });
  try {
    const result = db.prepare("INSERT INTO groups (name,course,specialty) VALUES (?,?,?)")
      .run(req.body.name, req.body.course || null, req.body.specialty || "");
    logActivity(req, "Сохтан ё тағйири гурӯҳ", "GROUP", result.lastInsertRowid, null, req.body);
    res.status(201).json({ id: result.lastInsertRowid });
  } catch {
    res.status(409).json({ error: "Гурӯҳ бо ин ном аллакай мавҷуд аст" });
  }
});

app.put("/api/groups/:id", authRequired, allow("ADMIN"), (req, res) => {
  const before = db.prepare("SELECT * FROM groups WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Гурӯҳ ёфт нашуд" });
  db.prepare("UPDATE groups SET name=?,course=?,specialty=?,active=? WHERE id=?")
    .run(req.body.name ?? before.name, req.body.course ?? before.course, req.body.specialty ?? before.specialty,
      req.body.active ?? before.active, req.params.id);
  const after = db.prepare("SELECT * FROM groups WHERE id=?").get(req.params.id);
  logActivity(req, "Таҳрир кардани гурӯҳ", "GROUP", req.params.id, before, after);
  res.json(after);
});

app.get("/api/groups/:id/students", authRequired, (req, res) => {
  const studentScope = req.user.role === "STUDENT";
  if (studentScope) {
    const student = db.prepare("SELECT group_id FROM students WHERE user_id=?").get(req.user.id);
    if (!student || String(student.group_id) !== String(req.params.id)) return res.status(403).json({ error: "Дастрасӣ манъ аст" });
  }
  if (req.user.role === "TEACHER") {
    const teacher = db.prepare("SELECT id FROM teachers WHERE user_id=?").get(req.user.id);
    const allowed = teacher && db.prepare("SELECT 1 FROM teacher_groups WHERE teacher_id=? AND group_id=?").get(teacher.id, req.params.id);
    if (!allowed) return res.status(403).json({ error: "Ин гурӯҳ ба шумо вобаста нест" });
  }
  res.json(db.prepare("SELECT * FROM students WHERE group_id=? AND active=1 ORDER BY full_name").all(req.params.id));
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
    const teacher = db.prepare("SELECT id FROM teachers WHERE user_id=?").get(req.user.id);
    sql += " WHERE s.teacher_id=?";
    params.push(teacher?.id || -1);
  } else if (req.user.role === "STUDENT") {
    const student = db.prepare("SELECT group_id FROM students WHERE user_id=?").get(req.user.id);
    sql += " WHERE s.group_id=?";
    params.push(student?.group_id || -1);
  }
  sql += " ORDER BY s.day_of_week,s.start_time";
  res.json(db.prepare(sql).all(...params));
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

app.get("/api/attendance", authRequired, (req, res) => {
  const { date, groupId, subjectId } = req.query;
  const clauses = [];
  const params = [];
  if (date) { clauses.push("a.attendance_date=?"); params.push(date); }
  if (groupId) { clauses.push("a.group_id=?"); params.push(groupId); }
  if (subjectId) { clauses.push("a.subject_id=?"); params.push(subjectId); }
  if (req.user.role === "TEACHER") {
    const teacher = db.prepare("SELECT id FROM teachers WHERE user_id=?").get(req.user.id);
    clauses.push("a.group_id IN (SELECT group_id FROM teacher_groups WHERE teacher_id=?)");
    params.push(teacher?.id || -1);
  } else if (req.user.role === "STUDENT") {
    const student = db.prepare("SELECT id FROM students WHERE user_id=?").get(req.user.id);
    clauses.push("a.student_id=?");
    params.push(student?.id || -1);
  }
  const sql = `
    SELECT a.*,s.full_name AS student_name,s.student_number,g.name AS group_name,sub.name AS subject_name
    FROM attendance a JOIN students s ON s.id=a.student_id
    JOIN groups g ON g.id=a.group_id JOIN subjects sub ON sub.id=a.subject_id
    ${clauses.length ? "WHERE " + clauses.join(" AND ") : ""}
    ORDER BY a.attendance_date DESC,s.full_name`;
  res.json(db.prepare(sql).all(...params));
});

app.post("/api/attendance", authRequired, allow("ADMIN", "TEACHER"), (req, res) => {
  const { groupId, subjectId, attendanceDate, records = [] } = req.body;
  if (!groupId || !subjectId || !attendanceDate || !Array.isArray(records)) return res.status(400).json({ error: "Маълумоти давомат пурра нест" });
  if (req.user.role === "TEACHER") {
    const teacher = db.prepare("SELECT id FROM teachers WHERE user_id=?").get(req.user.id);
    if (!teacher) return res.status(403).json({ error: "Профили омӯзгор ёфт нашуд" });
    const allowed = db.prepare("SELECT 1 FROM teacher_groups WHERE teacher_id=? AND group_id=?").get(teacher.id, groupId);
    if (!allowed) return res.status(403).json({ error: "Ин гурӯҳ ба шумо вобаста нест" });
  }
  const teacher = db.prepare("SELECT id FROM teachers WHERE user_id=?").get(req.user.id);
  let saved = 0;
  for (const record of records) {
    if (!["PRESENT", "ABSENT", "EXCUSED"].includes(record.status)) continue;
    if (req.user.role === "TEACHER") {
      const existing = db.prepare(`SELECT created_at FROM attendance
        WHERE student_id=? AND subject_id=? AND attendance_date=?`)
        .get(record.studentId, subjectId, attendanceDate);
      if (existing) {
        const created = new Date((existing.created_at || "").replace(" ", "T") + "Z");
        if (Date.now() - created.getTime() >= 60 * 60 * 1000) {
          return res.status(423).json({ error: "Сабти давомот пас аз як соат қулф шудааст" });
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
  logActivity(req, "Сабти давомот", "ATTENDANCE", null, null, { groupId, subjectId, attendanceDate, count: saved });
  res.status(201).json({ saved });
});

app.put("/api/attendance/:id", authRequired, allow("ADMIN", "DEAN", "DEPUTY_DEAN"), (req, res) => {
  const before = db.prepare("SELECT * FROM attendance WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Сабти давомот ёфт нашуд" });
  const created = new Date((before.created_at || "").replace(" ", "T") + "Z");
  const locked = Date.now() - created.getTime() >= 60 * 60 * 1000;
  if (locked && req.user.role !== "DEAN" && req.user.role !== "DEPUTY_DEAN" && req.user.role !== "ADMIN") {
    return res.status(423).json({ error: "Сабти давомот пас аз як соат қулф шудааст" });
  }
  db.prepare("UPDATE attendance SET status=?,note=?,updated_at=datetime('now') WHERE id=?")
    .run(req.body.status || before.status, req.body.note ?? before.note, req.params.id);
  const after = db.prepare("SELECT * FROM attendance WHERE id=?").get(req.params.id);
  logActivity(req, "Ислоҳ кардани давомот", "ATTENDANCE", req.params.id, before, after);
  res.json(after);
});

app.get("/api/messages", authRequired, (req, res) => {
  const peerId = req.query.peerId;
  if (!peerId) {
    const peers = db.prepare(`
      SELECT u.id,u.full_name,u.role
      FROM users u JOIN (
        SELECT CASE WHEN sender_id=? THEN recipient_id ELSE sender_id END AS peer_id
        FROM messages WHERE sender_id=? OR recipient_id=?
      ) m ON m.peer_id=u.id
      GROUP BY u.id ORDER BY u.full_name
    `).all(req.user.id, req.user.id, req.user.id);
    return res.json(peers);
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
  const result = db.prepare("INSERT INTO messages (sender_id,recipient_id,body) VALUES (?,?,?)")
    .run(req.user.id, recipient.id, req.body.body.trim());
  db.prepare("INSERT INTO notifications (user_id,title,body) VALUES (?,?,?)")
    .run(recipient.id, "Паёми нав", req.body.body.trim().slice(0, 200));
  logActivity(req, "Фиристодани паём", "MESSAGE", result.lastInsertRowid, null, { recipientId: recipient.id });
  res.status(201).json({ id: result.lastInsertRowid });
});

app.get("/api/users-directory", authRequired, (req, res) => {
  let roles = ["TEACHER", "STUDENT"];
  if (req.user.role === "STUDENT") roles = ["TEACHER"];
  if (req.user.role === "TEACHER") roles = ["STUDENT"];
  const placeholders = roles.map(() => "?").join(",");
  res.json(db.prepare(`SELECT id,full_name,role FROM users WHERE active=1 AND role IN (${placeholders}) ORDER BY full_name`).all(...roles));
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
  res.status(201).json({ id: result.lastInsertRowid, name: req.file.originalname, url: "/uploads/" + req.file.filename });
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

app.get("/api/users", authRequired, allow("ADMIN"), (req, res) => {
  res.json(db.prepare("SELECT id,username,full_name,role,active,created_at FROM users ORDER BY full_name").all());
});

app.post("/api/users", authRequired, allow("ADMIN"), (req, res) => {
  const { username, password, fullName, role } = req.body;
  if (!username || !password || !fullName || !["ADMIN","DEAN","DEPUTY_DEAN","TEACHER","STUDENT"].includes(role)) {
    return res.status(400).json({ error: "Маълумоти ҳисоби корбар нодуруст аст" });
  }
  try {
    const result = db.prepare("INSERT INTO users (username,password_hash,full_name,role) VALUES (?,?,?,?)")
      .run(username, bcrypt.hashSync(password, 10), fullName, role);
    logActivity(req, "Сохтан ё илова кардани ҳисоб", "USER", result.lastInsertRowid, null, { username, role, fullName });
    res.status(201).json({ id: result.lastInsertRowid });
  } catch {
    res.status(409).json({ error: "Ин номи корбар аллакай мавҷуд аст" });
  }
});

app.put("/api/users/:id", authRequired, allow("ADMIN"), (req, res) => {
  const before = db.prepare("SELECT id,username,full_name,role,active FROM users WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Ҳисоб ёфт нашуд" });
  db.prepare("UPDATE users SET full_name=?,role=?,active=? WHERE id=?")
    .run(req.body.fullName ?? before.full_name, req.body.role ?? before.role, req.body.active ?? before.active, req.params.id);
  if (req.body.password) db.prepare("UPDATE users SET password_hash=? WHERE id=?")
    .run(bcrypt.hashSync(req.body.password, 10), req.params.id);
  const after = db.prepare("SELECT id,username,full_name,role,active FROM users WHERE id=?").get(req.params.id);
  logActivity(req, "Таҳрир ё ғайрифаъол кардани ҳисоб", "USER", req.params.id, before, after);
  res.json(after);
});

app.delete("/api/students/:id", authRequired, allow("ADMIN"), (req, res) => {
  const before = db.prepare("SELECT * FROM students WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Донишҷӯ ёфт нашуд" });
  db.prepare("UPDATE students SET active=0 WHERE id=?").run(req.params.id);
  logActivity(req, "Ғайрифаъол ё ҳазф кардани донишҷӯ", "STUDENT", req.params.id, before, { active: 0 });
  res.json({ ok: true });
});

app.delete("/api/teachers/:id", authRequired, allow("ADMIN"), (req, res) => {
  const before = db.prepare("SELECT * FROM teachers WHERE id=?").get(req.params.id);
  if (!before) return res.status(404).json({ error: "Омӯзгор ёфт нашуд" });
  db.prepare("UPDATE teachers SET active=0 WHERE id=?").run(req.params.id);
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
  for (const table of tables) backup[table] = db.prepare(`SELECT * FROM ${table}`).all();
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
  if (req.user.role === "TEACHER") {
    const teacher = db.prepare("SELECT id FROM teachers WHERE user_id=?").get(req.user.id);
    clauses.push("a.group_id IN (SELECT group_id FROM teacher_groups WHERE teacher_id=?)");
    params.push(teacher?.id || -1);
  }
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
    const sheet = workbook.addWorksheet("Давомат");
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
    doc.fontSize(16).text("Ҳисоботи давомати донишҷӯён", { align: "center" });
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
app.get("/{*path}", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, HOST, () => {
  console.log(`UniNazorat on http://${HOST}:${PORT}`);
  console.log(`Database: ${DB_PATH}`);
  console.log(`Uploads: ${UPLOAD_DIR}`);
});

db.exec(`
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
  CREATE TABLE IF NOT EXISTS groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    course INTEGER,
    specialty TEXT,
    active INTEGER NOT NULL DEFAULT 1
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
