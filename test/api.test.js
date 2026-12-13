const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const PORT = 18000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "uninazorat-"));
const ADMIN_PHONE = "+992900000001";
const ADMIN_PASSWORD = "admin-password-1";
let server;

async function call(method, url, { token, body } = {}) {
  const response = await fetch(BASE + url, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, data };
}
const login = async (phone, password) => call("POST", "/api/login", { body: { phone, password } });
async function onboard(admin, path, payload, password) {
  const created = await call("POST", path, { token: admin, body: payload });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const reg = await call("POST", "/api/register", { body: { phone: payload.phone, code: created.data.registrationCode, password } });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  const session = await login(payload.phone, password);
  assert.equal(session.status, 200);
  return { ...created.data, token: session.data.token };
}

before(async () => {
  server = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, PORT, DATA_DIR: dataDir, JWT_SECRET: "test-secret", ADMIN_PHONE, ADMIN_PASSWORD, NODE_ENV: "test" },
    stdio: "ignore"
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(BASE + "/health")).ok) return; } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error("server did not start");
});
after(() => { server?.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("login page has no preset credentials, no demo accounts", () => {
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  assert.doesNotMatch(html, /value="(admin|123456)"/);
  assert.doesNotMatch(html, /demo-accounts/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8"), /123456/);
});

test("full flow: codes, scoping, one-time use, lockout, persistence", async () => {
  // legacy admin/123456 cannot log in; real admin can
  assert.equal((await login("admin", "123456")).status, 400);
  const adminLogin = await login(ADMIN_PHONE, ADMIN_PASSWORD);
  assert.equal(adminLogin.status, 200);
  const admin = adminLogin.data.token;

  // groups
  const g1 = (await call("POST", "/api/groups", { token: admin, body: { name: "A-1", course: 1, specialty: "IT", faculty: "FIT" } })).data.id;
  const g2 = (await call("POST", "/api/groups", { token: admin, body: { name: "B-1", course: 1, specialty: "Math", faculty: "FM" } })).data.id;
  const subject = (await call("POST", "/api/subjects", { token: admin, body: { name: "Web", code: "W1" } })).data.id;

  // staff: teacher linked to g1 only, dean of FIT, deputy of FIT
  const teacher = await onboard(admin, "/api/employees", { fullName: "Teacher One", phone: "+992900000002", role: "TEACHER", groupIds: [g1], subjectIds: [subject] }, "teacher-pass-1");
  const dean = await onboard(admin, "/api/employees", { fullName: "Dean", phone: "+992900000003", role: "DEAN", faculty: "FIT" }, "dean-pass-123");
  const deputy = await onboard(admin, "/api/employees", { fullName: "Deputy", phone: "+992900000004", role: "DEPUTY_DEAN", faculty: "FIT" }, "deputy-pass-1");

  // students: 2 in g1, 1 in g2
  const mk = (n, phone, group, faculty) => ({ fullName: n, phone, faculty, specialty: "S", course: 1, groupId: group });
  const s1 = await onboard(admin, "/api/students", mk("Student 1", "+992900000011", g1, "FIT"), "student-pass-1");
  const s2 = await call("POST", "/api/students", { token: admin, body: mk("Student 2", "+992900000012", g1, "FIT") });
  const s3 = await call("POST", "/api/students", { token: admin, body: mk("Student 3", "+992900000013", g2, "FM") });
  assert.equal(s2.status, 201); assert.equal(s3.status, 201);

  // codes are unique per user and not stored in plain text
  const codes = [teacher, dean, deputy, s1, s2.data, s3.data].map(x => x.registrationCode);
  assert.equal(new Set(codes).size, codes.length);
  const db = new DatabaseSync(path.join(dataDir, "uninazorat.db"));
  const dump = JSON.stringify(db.prepare("SELECT * FROM users").all());
  for (const code of [s2.data.registrationCode, s3.data.registrationCode]) {
    assert.ok(!dump.includes(code) && !dump.includes(code.replace("-", "")));
  }
  const hashes = db.prepare("SELECT password_hash FROM users").all();
  assert.ok(hashes.every(h => h.password_hash.startsWith("$2")));

  // admin sees unused codes in the list; used ones are cleared
  const list = (await call("GET", "/api/users", { token: admin })).data;
  assert.equal(list.find(u => u.phone === "+992900000012").registration_code, s2.data.registrationCode);
  assert.equal(list.find(u => u.phone === "+992900000002").registration_code, null);
  assert.ok(!JSON.stringify(list).includes("password_hash"));

  // duplicate phone rejected
  assert.equal((await call("POST", "/api/students", { token: admin, body: mk("Dup", "+992900000011", g1, "FIT") })).status, 409);
  assert.equal((await call("POST", "/api/employees", { token: admin, body: { fullName: "Dup", phone: "992900000002", role: "TEACHER" } })).status, 409);

  // code is single-use; unknown/foreign code rejected; user can't use someone else's code
  const reuse = await call("POST", "/api/register", { body: { phone: "+992900000011", code: s1.registrationCode, password: "another-pass-1" } });
  assert.equal(reuse.status, 400);
  const foreign = await call("POST", "/api/register", { body: { phone: "+992900000012", code: s3.data.registrationCode, password: "student-pass-2" } });
  assert.equal(foreign.status, 400);
  const ok = await call("POST", "/api/register", { body: { phone: "+992900000012", code: s2.data.registrationCode, password: "student-pass-2" } });
  assert.equal(ok.status, 201);
  // not logged in before register; weak password rejected
  assert.equal((await login("+992900000013", "whatever-123")).status, 403);
  assert.equal((await call("POST", "/api/register", { body: { phone: "+992900000013", code: s3.data.registrationCode, password: "short" } })).status, 400);

  // attendance by teacher in own group; other group forbidden
  const today = new Date().toISOString().slice(0, 10);
  const studentsG1 = (await call("GET", `/api/groups/${g1}/students`, { token: teacher.token })).data;
  assert.equal(studentsG1.length, 2);
  assert.equal((await call("GET", `/api/groups/${g2}/students`, { token: teacher.token })).status, 403);
  const rec = await call("POST", "/api/attendance", { token: teacher.token, body: { groupId: g1, subjectId: subject, attendanceDate: today,
    records: [{ studentId: studentsG1[0].id, status: "PRESENT" }, { studentId: studentsG1[1].id, status: "ABSENT" }] } });
  assert.equal(rec.status, 201);
  assert.equal((await call("POST", "/api/attendance", { token: teacher.token, body: { groupId: g2, subjectId: subject, attendanceDate: today, records: [] } })).status, 403);
  // student from other group can't be injected into own group's attendance
  const g2Student = (await call("GET", "/api/students", { token: admin })).data.find(s => s.group_id === g2);
  assert.equal((await call("POST", "/api/attendance", { token: teacher.token, body: { groupId: g1, subjectId: subject, attendanceDate: today, records: [{ studentId: g2Student.id, status: "ABSENT" }] } })).status, 400);
  // excused vs unexcused
  const ex = await call("POST", "/api/attendance", { token: admin, body: { groupId: g1, subjectId: subject, attendanceDate: "2020-01-01", records: [{ studentId: studentsG1[0].id, status: "EXCUSED" }] } });
  assert.equal(ex.status, 201);

  // teacher dashboard & API scope
  const dash = (await call("GET", "/api/dashboard", { token: teacher.token })).data;
  assert.equal(dash.stats.students, 2);
  assert.equal(dash.stats.groups, 1);
  assert.equal(dash.stats.present, 1);
  assert.equal(dash.stats.absent, 1);
  assert.equal(dash.stats.excused, 1);
  assert.equal(dash.students.length, 2);
  assert.deepEqual(dash.groups.map(g => g.name), ["A-1"]);
  const tStudents = (await call("GET", "/api/students", { token: teacher.token })).data;
  assert.deepEqual(tStudents.map(s => s.group_id), [g1, g1]);
  assert.ok(tStudents.every(s => s.registration_code === null));
  const tGroups = (await call("GET", "/api/groups", { token: teacher.token })).data;
  assert.deepEqual(tGroups.map(g => g.id), [g1]);
  const tAtt = (await call("GET", `/api/attendance?groupId=${g2}`, { token: teacher.token })).data;
  assert.equal(tAtt.length, 0);
  assert.equal((await call("GET", "/api/users", { token: teacher.token })).status, 403);
  assert.equal((await call("POST", "/api/students", { token: teacher.token, body: mk("X", "+992900000099", g1, "FIT") })).status, 403);
  const tDir = (await call("GET", "/api/users-directory", { token: teacher.token })).data;
  assert.ok(tDir.every(u => u.role === "STUDENT") && !tDir.some(u => u.full_name === "Student 3"));

  // dean / deputy: whole faculty only
  for (const viewer of [dean, deputy]) {
    const groups = (await call("GET", "/api/groups", { token: viewer.token })).data;
    assert.deepEqual(groups.map(g => g.id), [g1]);
    const students = (await call("GET", "/api/students", { token: viewer.token })).data;
    assert.equal(students.length, 2);
    assert.equal((await call("GET", `/api/groups/${g2}/students`, { token: viewer.token })).status, 403);
    const stats = (await call("GET", "/api/dashboard", { token: viewer.token })).data.stats;
    assert.equal(stats.students, 2);
  }
  const adminDash = (await call("GET", "/api/dashboard", { token: admin })).data.stats;
  assert.equal(adminDash.students, 3);

  // role is taken from the server DB, not the token
  const sTok = s1.token;
  assert.equal((await call("GET", "/api/users", { token: sTok })).status, 403);
  assert.equal((await call("GET", "/api/students", { token: sTok })).status, 403);
  const own = (await call("GET", "/api/dashboard", { token: sTok })).data;
  assert.ok(own.stats.present >= 1);

  // regenerate = new code, old access revoked, old code invalid
  const regen = await call("POST", `/api/users/${s1.userId}/regenerate-code`, { token: admin });
  assert.equal(regen.status, 200);
  assert.notEqual(regen.data.registrationCode, s1.registrationCode);
  assert.equal((await call("GET", "/api/dashboard", { token: sTok })).status, 401);
  assert.equal((await login("+992900000011", "student-pass-1")).status, 403);
  assert.equal((await call("POST", "/api/register", { body: { phone: "+992900000011", code: s1.registrationCode, password: "student-pass-9" } })).status, 400);
  assert.equal((await call("POST", "/api/register", { body: { phone: "+992900000011", code: regen.data.registrationCode, password: "student-pass-9" } })).status, 201);
  assert.equal((await login("+992900000011", "student-pass-9")).status, 200);

  // login lockout after repeated failures
  for (let i = 0; i < 5; i++) assert.equal((await login("+992900000004", "bad-password")).status, 401);
  assert.equal((await login("+992900000004", "deputy-pass-1")).status, 429);

  // files require authentication; backup has no secrets
  assert.equal((await call("GET", "/uploads/anything")).status, 200); // SPA fallback, not a file
  assert.equal((await call("GET", "/api/files/x")).status, 401);
  const backup = JSON.stringify((await call("GET", "/api/backup", { token: admin })).data);
  assert.ok(!backup.includes("password_hash") && !backup.includes("reg_code"));

  // data survives a restart (all in the database)
  server.kill();
  await new Promise(r => setTimeout(r, 500));
  server = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, PORT, DATA_DIR: dataDir, JWT_SECRET: "test-secret", ADMIN_PHONE, ADMIN_PASSWORD, NODE_ENV: "test" }, stdio: "ignore"
  });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + "/health")).ok) break; } catch {} await new Promise(r => setTimeout(r, 200)); }
  const again = await login(ADMIN_PHONE, ADMIN_PASSWORD);
  assert.equal(again.status, 200);
  assert.equal((await call("GET", "/api/students", { token: again.data.token })).data.length, 3);
  assert.equal((await call("GET", "/api/dashboard", { token: again.data.token })).data.stats.attendance, 3);
});

test("visibility: faculty spelling variants and group-teacher links", async () => {
  const admin = (await login(ADMIN_PHONE, ADMIN_PASSWORD)).data.token;
  const group = await call("POST", "/api/groups", { token: admin, body: { name: "VIS-1", course: 1, faculty: "Факултети Иқтисод" } });
  assert.equal(group.status, 201);
  const dean = await onboard(admin, "/api/employees", { fullName: "Декан В", phone: "+992900000771", role: "DEAN", faculty: "иқтисод" }, "dean-password-1");
  const teacher = await onboard(admin, "/api/employees", { fullName: "Омузгор В", phone: "+992900000772", role: "TEACHER" }, "teach-password-1");
  const student = await call("POST", "/api/students", { token: admin, body: { fullName: "Донишҷӯ В", phone: "+992900000773", faculty: "Иқтисод", specialty: "X", course: 1, groupId: group.data.id } });
  assert.equal(student.status, 201, JSON.stringify(student.data));
  const seen = async t => (await call("GET", "/api/students", { token: t })).data.map(s => s.full_name);
  assert.ok((await seen(dean.token)).includes("Донишҷӯ В"));
  assert.ok(!(await seen(teacher.token)).includes("Донишҷӯ В"));
  const tid = (await call("GET", "/api/teachers", { token: admin })).data.find(t => t.full_name === "Омузгор В").id;
  assert.equal((await call("PUT", `/api/groups/${group.data.id}/teachers`, { token: admin, body: { teacherIds: [tid] } })).status, 200);
  assert.ok((await seen(teacher.token)).includes("Донишҷӯ В"));
  await call("PUT", `/api/groups/${group.data.id}/teachers`, { token: admin, body: { teacherIds: [] } });
  assert.ok(!(await seen(teacher.token)).includes("Донишҷӯ В"));
});
