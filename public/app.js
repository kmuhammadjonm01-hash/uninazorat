const state = {
  token: localStorage.getItem("uninazorat_token"),
  user: JSON.parse(localStorage.getItem("uninazorat_user") || "null"),
  page: "dashboard"
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const roleNames = { ADMIN:"Администратор", DEAN:"Декан", DEPUTY_DEAN:"Муовини декан", TEACHER:"Омӯзгор", STUDENT:"Донишҷӯ" };
const statusNames = { PRESENT:"Ҳозир", ABSENT:"Ғоиб", EXCUSED:"Бо сабаб" };

async function api(path, options = {}) {
  const headers = { Authorization:`Bearer ${state.token}`, ...(options.headers || {}) };
  if (!(options.body instanceof FormData)) headers["Content-Type"]="application/json";
  const response = await fetch(path, {
    ...options,
    headers
  });
  if (response.status === 401) {
    logout();
    throw new Error("Сессияи воридӣ ба охир расид");
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({ error:"Хато дар иҷрои амалиёт" }));
    throw new Error(data.error || "Хато дар иҷрои амалиёт");
  }
  return response;
}

function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.remove("hidden");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.add("hidden"), 3000);
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;" }[char]));
}

async function downloadFile(url, fileName) {
  const blob = await (await api(url)).blob();
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

function codeCell(item, userId) {
  if (state.user.role !== "ADMIN" || !userId) return item.registered ? "Сабт шуд" : "—";
  const code = item.registration_code;
  const status = item.registered
    ? `<span class="badge present">Сабт шуд</span>`
    : `${code ? `<span class="code-chip">${esc(code)}</span>` : "—"}${item.code_expired ? " <small>(муҳлат гузашт)</small>" : ""} ${code ? `<button class="secondary-btn copy-code" data-code="${esc(code)}" type="button">Нусха</button>` : ""}`;
  return `${status} <button class="secondary-btn regen-code" data-user="${userId}" data-registered="${item.registered ? 1 : 0}" type="button">${item.registered ? "Барқарорсозии дастрасӣ" : "Рамзи нав"}</button>`;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Нусха шуд");
  } catch {
    const input = document.createElement("textarea");
    input.value = text;
    document.body.appendChild(input);
    input.select();
    document.execCommand("copy");
    input.remove();
    toast("Нусха шуд");
  }
}

function showCodeModal(title, name, phone, code) {
  openModal(title,`
    <div class="panel-body code-box">
      <p><strong>${esc(name)}</strong><br>${esc(phone || "")}</p>
      <div class="code-chip" id="shownCode">${esc(code)}</div>
      <p><button class="primary-btn" id="copyShownCode" type="button">Нусха кардан</button></p>
      <p class="code-note">Ин рамз якбора аст. Корбар бо рақами телефон ва ин рамз дар саҳифаи «Сабти ном» рамзи шахсии худро месозад.</p>
    </div><div class="modal-actions"><button class="secondary-btn" id="closeDetails" type="button">Пӯшидан</button></div>`);
  $("#copyShownCode").addEventListener("click",()=>copyText(code));
  $("#closeDetails").addEventListener("click",closeModal);
}

function bindCodeButtons(reload) {
  $$(".copy-code").forEach(button=>button.addEventListener("click",()=>copyText(button.dataset.code)));
  $$(".regen-code").forEach(button=>button.addEventListener("click",async()=>{
    const warn = button.dataset.registered==="1"
      ? "Рамзи шахсии ҷории корбар бекор мешавад ва ӯ бояд аз нав сабти ном кунад. Давом медиҳед?"
      : "Рамзи пештараи бақайдгирӣ бекор мешавад. Рамзи нав сохта шавад?";
    if (!confirm(warn)) return;
    try {
      await api(`/api/users/${button.dataset.user}/regenerate-code`,{method:"POST",body:"{}"});
      toast("Рамзи нав сохта шуд");
      reload();
    } catch(error){toast(error.message);}
  }));
}

async function facultyOptions() {
  try { return await (await api("/api/faculties")).json(); } catch { return []; }
}
const facultyList = list => `<datalist id="facultyList">${list.map(f=>`<option value="${esc(f)}"></option>`).join("")}</datalist>`;

function showLogin() {
  $("#landing").classList.add("hidden");
  $("#loginScreen").classList.remove("hidden");
  window.scrollTo(0, 0);
  setTimeout(() => $("#loginPhone")?.focus({ preventScroll: true }), 50);
}
function showLanding() {
  $("#loginScreen").classList.add("hidden");
  $("#landing").classList.remove("hidden");
  window.scrollTo(0, 0);
}

function initLanding() {
  $$("[data-open-login]").forEach(b => b.addEventListener("click", showLogin));
  $("#backToLanding").addEventListener("click", showLanding);
  const video = $("#heroVideo");
  // Агар файли видео вуҷуд надошта бошад, ҷойи омодаи аниматсионӣ намоён мемонад.
  const hasSource = () => video.readyState >= 2;
  video.addEventListener("loadeddata", () => video.classList.add("ready"));
  video.querySelectorAll("source").forEach(src => src.addEventListener("error", () => {
    if (!video.currentSrc && [...video.querySelectorAll("source")].every(x => x === src || x.dataset.failed)) video.remove();
    src.dataset.failed = "1";
  }));
  if (hasSource()) video.classList.add("ready");
  video.play?.().catch(() => {});
  const io = "IntersectionObserver" in window ? new IntersectionObserver(entries => entries.forEach(e => {
    if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
  }), { threshold: .2 }) : null;
  $$(".reveal-scroll").forEach(el => io ? io.observe(el) : el.classList.add("in"));
  if (location.hash === "#login") showLogin();
}

function init() {
  initLanding();
  if (state.token && state.user) showApp();
  $("#loginForm").addEventListener("submit", login);
  $("#registerForm").addEventListener("submit", registerAccount);
  $("#tabLogin").addEventListener("click", () => switchAuthTab("login"));
  $("#tabRegister").addEventListener("click", () => switchAuthTab("register"));
  $("#logoutBtn").addEventListener("click", logout);
  $("#topLogoutBtn").addEventListener("click", logout);
  $("#menuBtn").addEventListener("click", () => $(".sidebar").classList.toggle("open"));
  $("#notificationBtn").addEventListener("click", () => navigate("notifications"));
}

function switchAuthTab(tab) {
  const login = tab === "login";
  $("#loginForm").classList.toggle("hidden", !login);
  $("#registerForm").classList.toggle("hidden", login);
  $("#tabLogin").classList.toggle("active", login);
  $("#tabRegister").classList.toggle("active", !login);
  $("#loginError").textContent = "";
  $("#loginInfo").textContent = "";
}

async function login(event) {
  event.preventDefault();
  $("#loginError").textContent = "";
  $("#loginInfo").textContent = "";
  try {
    const response = await fetch("/api/login", {
      method:"POST", headers:{ "Content-Type":"application/json" },
      body:JSON.stringify({ phone:$("#loginPhone").value, password:$("#loginPassword").value })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Хато дар воридшавӣ");
    state.token = data.token;
    state.user = data.user;
    localStorage.setItem("uninazorat_token", state.token);
    localStorage.setItem("uninazorat_user", JSON.stringify(state.user));
    $("#loginPassword").value = "";
    showApp();
  } catch (error) {
    $("#loginError").textContent = error.message;
  }
}

async function registerAccount(event) {
  event.preventDefault();
  $("#loginError").textContent = "";
  $("#loginInfo").textContent = "";
  if ($("#regPassword").value !== $("#regPassword2").value) {
    $("#loginError").textContent = "Рамзҳо мувофиқат намекунанд";
    return;
  }
  try {
    const phone = $("#regPhone").value;
    const response = await fetch("/api/register", {
      method:"POST", headers:{ "Content-Type":"application/json" },
      body:JSON.stringify({ phone, code:$("#regCode").value, password:$("#regPassword").value })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Хато дар сабти ном");
    $("#registerForm").reset();
    switchAuthTab("login");
    $("#loginPhone").value = phone;
    $("#loginPassword").value = "";
    $("#loginInfo").textContent = "Сабти ном анҷом шуд. Акнун бо рақами телефон ва рамзи шахсии худ ворид шавед.";
  } catch (error) {
    $("#loginError").textContent = error.message;
  }
}

async function logout() {
  if (state.token) {
    await fetch("/api/logout",{ method:"POST",headers:{ Authorization:`Bearer ${state.token}` } }).catch(() => {});
  }
  localStorage.removeItem("uninazorat_token");
  localStorage.removeItem("uninazorat_user");
  state.token = null;
  state.user = null;
  $("#appShell").classList.add("hidden");
  $("#loginScreen").classList.remove("hidden");
  $("#loginForm").reset();
  $("#registerForm").reset();
  switchAuthTab("login");
}

function showApp() {
  $("#loginScreen").classList.add("hidden");
  $("#landing").classList.add("hidden");
  $("#appShell").classList.remove("hidden");
  $("#profileName").textContent = state.user.fullName;
  $("#profileRole").textContent = roleNames[state.user.role];
  $("#profileAvatar").textContent = state.user.fullName.charAt(0);
  renderNav();
  navigate("dashboard");
  loadNotificationCount();
}

function renderNav() {
  const nav = {
    ADMIN:[
      ["dashboard","⌂","Dashboard"],["students","👥","Донишҷӯён"],["teachers","👨‍🏫","Омӯзгорон"],
      ["groups","▦","Гурӯҳҳо"],["subjects","▤","Фанҳо"],["schedule","▣","Ҷадвали дарсӣ"],
      ["attendance","✓","Давомот"],["reports","▧","Ҳисобот"],["messages","✉","Паёмҳо"],
      ["announcements","◈","Эълонҳо"],["leadership","★","Декан ва муовинҳо"],["users","⚙","Ҳисобҳо ва ҳуқуқ"],["activity","◉","Таърихи амалиётҳо"],
      ["backup","⬇","Нусхабардорӣ"]
    ],
    DEAN:[
      ["dashboard","⌂","Dashboard"],["students","👥","Рӯйхати донишҷӯён"],["teachers","👨‍🏫","Омӯзгорон"],
      ["groups","▦","Гурӯҳҳо"],["attendance","✓","Давомот"],["announcements","◈","Эълонҳо"],
      ["reports","▧","Ҳисобот"],["messages","✉","Паёмҳо"]
    ],
    DEPUTY_DEAN:[
      ["dashboard","⌂","Dashboard"],["students","👥","Рӯйхати донишҷӯён"],["teachers","👨‍🏫","Омӯзгорон"],
      ["groups","▦","Гурӯҳҳо"],["attendance","✓","Давомот"],["announcements","◈","Эълонҳо"],
      ["reports","▧","Ҳисобот"],["messages","✉","Паёмҳо"]
    ],
    TEACHER:[
      ["dashboard","⌂","Саҳифаи асосӣ"],["attendance","✓","Қайд кардани давомот"],["schedule","▣","Ҷадвали дарсӣ"],
      ["groups","▦","Гурӯҳҳои ман"],["messages","✉","Муоширати донишҷӯён"],["announcements","◈","Эълонҳо"],
      ["reports","▧","Ҳисоботҳо"],["profile","⚙","Профили ман"]
    ],
    STUDENT:[
      ["dashboard","⌂","Саҳифаи асосӣ"],["schedule","▣","Ҷадвали дарсӣ"],["attendance","✓","Давомоти ман"],
      ["announcements","◈","Эълонҳо ва мавод"],["messages","✉","Муошира бо омӯзгор"],["notifications","🔔","Огоҳиномаҳо"],["profile","⚙","Профили ман"]
    ]
  }[state.user.role] || [];
  $("#sideNav").innerHTML = nav.map(([id,icon,label]) =>
    `<button class="nav-item ${state.page===id?"active":""}" data-page="${id}" type="button"><span class="nav-icon">${icon}</span><span>${label}</span></button>`
  ).join("");
  $$("#sideNav .nav-item").forEach(button => button.addEventListener("click",() => navigate(button.dataset.page)));
}

async function navigate(page) {
  state.page = page;
  $$("#sideNav .nav-item").forEach(button => button.classList.toggle("active",button.dataset.page === page));
  $(".sidebar").classList.remove("open");
  const titles = {
    dashboard:"Dashboard",students:"Рӯйхати умумии донишҷӯён",teachers:"Омӯзгорон",groups:"Гурӯҳҳо",
    subjects:"Фанҳо",schedule:"Ҷадвали дарсӣ",attendance:"Давомот",reports:"Ҳисобот",
    messages:"Паёмҳо",announcements:"Эълонҳо ва маводи таълимӣ",users:"Ҳисобҳо ва ҳуқуқ",leadership:"Декан ва муовини декан",
    activity:"Таърихи амалиётҳо",backup:"Нусхабардорӣ",notifications:"Огоҳиномаҳо",profile:"Профили шахсӣ"
  };
  $("#pageTitle").textContent = titles[page] || "Dashboard";
  $("#pageEyebrow").textContent = roleNames[state.user.role];
  $("#content").innerHTML = `<div class="empty-state">Дар ҳоли боркунӣ...</div>`;
  try {
    if (page === "dashboard") await renderDashboard();
    else if (page === "students") await renderStudents();
    else if (page === "teachers") await renderTeachers();
    else if (page === "groups") await renderGroups();
    else if (page === "subjects") await renderSubjects();
    else if (page === "schedule") await renderSchedule();
    else if (page === "attendance") await renderAttendance();
    else if (page === "reports") await renderReports();
    else if (page === "messages") await renderMessages();
    else if (page === "announcements") await renderAnnouncements();
    else if (page === "users") await renderUsers();
    else if (page === "leadership") await renderUsers(["DEAN","DEPUTY_DEAN"]);
    else if (page === "activity") await renderActivity();
    else if (page === "backup") await renderBackup();
    else if (page === "notifications") await renderNotifications();
    else if (page === "profile") await renderProfile();
  } catch (error) {
    $("#content").innerHTML = `<div class="panel"><div class="empty-state">${esc(error.message)}</div></div>`;
  }
}

async function renderDashboard() {
  const data = await (await api("/api/dashboard")).json();
  if (state.user.role === "STUDENT") {
    const s = data.stats;
    $("#content").innerHTML = `
      <div class="stats-grid">
        ${statCard("✓","Ҳозир",s.present)}
        ${statCard("!","Ғоиб",s.absent)}
        ${statCard("?","Бо сабаб",s.excused)}
        ${statCard("%","Фоизи умумӣ",s.percentage+"%")}
      </div>
      <div class="panel"><div class="panel-header"><h2>Ҷадвали дарсии шумо</h2></div>
        <div class="panel-body">${scheduleGrid(data.schedule)}</div></div>
      <div class="panel"><div class="panel-header"><h2>Таърихи охирини давомот</h2></div>
        ${attendanceTable(data.attendance,true)}</div>`;
    return;
  }
  const s = data.stats;
  const teacherView = state.user.role === "TEACHER";
  const cards = teacherView
    ? `<div class="stats-grid">
        ${statCard("👥","Донишҷӯёни гурӯҳҳои ман",s.students)}
        ${statCard("▦","Гурӯҳҳои ман",s.groups)}
        ${statCard("✓","Ҳозирон",s.present)}
        ${statCard("!","Ғоибон (ҳамагӣ)",s.absentTotal)}
      </div>
      <div class="stats-grid">
        ${statCard("!","Ғоиб бе сабаб",s.absent)}
        ${statCard("?","Ғоиб бо сабаб",s.excused)}
      </div>`
    : `<div class="stats-grid">
        ${statCard("👥","Донишҷӯён",s.students)}
        ${statCard("👨‍🏫","Омӯзгорон",s.teachers)}
        ${statCard("▦","Гурӯҳҳо",s.groups)}
        ${statCard("▤","Фанҳо",s.subjects)}
      </div>
      <div class="stats-grid">
        ${statCard("✓","Ҳозирон",s.present)}
        ${statCard("!","Ғоиб бе сабаб",s.absent)}
        ${statCard("?","Ғоиб бо сабаб",s.excused)}
        ${statCard("Σ","Ҳамаи сабтҳо",s.attendance)}
      </div>`;
  const groupsPanel = data.groups?.length ? `<div class="panel"><div class="panel-header"><h2>${teacherView?"Гурӯҳҳои ман":"Гурӯҳҳо"}</h2></div>
    <div class="table-wrap"><table><thead><tr><th>Гурӯҳ</th><th>Донишҷӯён</th><th>Ҳозир</th><th>Ғоиб бе сабаб</th><th>Ғоиб бо сабаб</th></tr></thead>
    <tbody>${data.groups.map(g=>`<tr><td><strong>${esc(g.name)}</strong></td><td>${esc(g.student_count)}</td><td>${esc(g.present)}</td><td>${esc(g.absent)}</td><td>${esc(g.excused)}</td></tr>`).join("")}</tbody></table></div></div>`
    : (teacherView ? `<div class="panel"><div class="empty-state">Ба шумо ҳоло гурӯҳе вобаста карда нашудааст.</div></div>` : "");
  const studentsPanel = teacherView && data.students?.length ? `<div class="panel"><div class="panel-header"><h2>Рӯйхати донишҷӯёни гурӯҳҳои ман</h2></div>
    <div class="table-wrap"><table><thead><tr><th>Ному насаб</th><th>Гурӯҳ</th><th>Курс</th><th>Ҳозир</th><th>Ғоиб бе сабаб</th><th>Ғоиб бо сабаб</th></tr></thead>
    <tbody>${data.students.map(st=>`<tr><td><strong>${esc(st.full_name)}</strong></td><td>${esc(st.group_name||"—")}</td><td>${esc(st.course||"—")}</td><td>${esc(st.present)}</td><td>${esc(st.absent)}</td><td>${esc(st.excused)}</td></tr>`).join("")}</tbody></table></div></div>` : "";
  $("#content").innerHTML = `${cards}${groupsPanel}${studentsPanel}
    ${data.schedule?.length ? `<div class="panel"><div class="panel-header"><h2>Ҷадвали дарсии ман</h2></div><div class="panel-body">${scheduleGrid(data.schedule)}</div></div>` : ""}`;
}

function statCard(icon,title,value) {
  return `<article class="stat-card"><div><strong>${esc(value)}</strong><span>${esc(title)}</span></div><div class="stat-icon">${icon}</div></article>`;
}

function scheduleGrid(items) {
  const days = ["","Якшанбе","Душанбе","Сешанбе","Чоршанбе","Панҷшанбе","Ҷумъа","Шанбе"];
  if (!items?.length) return `<div class="empty-state">Ҷадвали дарсӣ мавҷуд нест.</div>`;
  return `<div class="schedule-grid">${items.map(item => `
    <article class="schedule-card"><strong>${esc(item.subject_name || item.subjectName)}</strong>
      <span>${days[item.day_of_week] || ""} • ${esc(item.start_time)}–${esc(item.end_time)}</span>
      <span>${esc(item.group_name || "")}${item.room ? " • Аудитория: "+esc(item.room) : ""}</span>
      ${item.teacher_name ? `<span>${esc(item.teacher_name)}</span>`:""}
    </article>`).join("")}</div>`;
}

function attendanceTable(rows, studentView=false) {
  if (!rows?.length) return `<div class="empty-state">Сабти давомот вуҷуд надорад.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Сана</th>${studentView?"":"<th>Донишҷӯ</th>"}<th>Фан</th><th>Ҳолат</th></tr></thead>
    <tbody>${rows.map(row => `<tr><td>${esc(row.attendance_date)}</td>${studentView?"":`<td>${esc(row.student_name||row.full_name)}</td>`}
    <td>${esc(row.subject_name)}</td><td><span class="badge ${row.status.toLowerCase()}">${statusNames[row.status]}</span></td></tr>`).join("")}</tbody></table></div>`;
}

async function renderStudents() {
  const [studentsRes,groupsRes] = await Promise.all([api("/api/students"),api("/api/groups")]);
  const students = await studentsRes.json();
  const groups = await groupsRes.json();
  $("#content").innerHTML = `
    <div class="panel"><div class="panel-header"><h2>Рӯйхати умумии донишҷӯён</h2>
      ${state.user.role==="ADMIN"?`<button class="primary-btn" id="addStudent" type="button">+ Илова кардани донишҷӯ</button>`:""}
    </div><div class="panel-body">
      <div class="toolbar">
        <input id="studentSearch" class="filter-input" placeholder="Ҷустуҷӯ аз рӯйи ном ё рақам">
        <select id="studentGroup" class="filter-input"><option value="">Ҳамаи гурӯҳҳо</option>${groups.map(g=>`<option value="${g.id}">${esc(g.name)}</option>`).join("")}</select>
        <select id="studentCourse" class="filter-input"><option value="">Ҳамаи курсҳо</option><option value="1">Курси 1</option><option value="2">Курси 2</option><option value="3">Курси 3</option><option value="4">Курси 4</option></select>
      </div>
    </div>${studentTable(students,groups)}</div>`;
  $("#studentSearch").addEventListener("input",filterStudents);
  $("#studentGroup").addEventListener("change",filterStudents);
  $("#studentCourse").addEventListener("change",filterStudents);
  $("#addStudent")?.addEventListener("click",()=>openStudentModal(groups));
  bindStudentDeletes();
  bindCodeButtons(()=>navigate("students"));
}

function bindStudentDeletes() {
  $$(".delete-student").forEach(button=>button.addEventListener("click",()=>{
    deleteRecord(`/api/students/${button.dataset.id}`,button.dataset.name,()=>navigate("students"));
  }));
  $$(".view-student").forEach(button=>button.addEventListener("click",()=>openStudentDetails(button.dataset.id)));
}

function studentTable(students,groups) {
  if (!students.length) return `<div class="empty-state">Донишҷӯ ёфт нашуд.</div>`;
  const admin = state.user.role==="ADMIN";
  return `<div class="table-wrap"><table><thead><tr><th>Ному насаб</th><th>Рақами донишҷӯӣ</th>${admin?"<th>Телефон</th>":""}<th>Гурӯҳ</th><th>Курс</th><th>Ихтисос</th>${admin?"<th>Рамзи бақайдгирӣ</th>":""}<th>Амалиёт</th></tr></thead>
    <tbody>${students.map(s=>`<tr data-row>
      <td><strong>${esc(s.full_name)}</strong></td><td>${esc(s.student_number)}</td>${admin?`<td>${esc(s.phone||"—")}</td>`:""}<td>${esc(s.group_name||"—")}</td>
      <td>${esc(s.course||"—")}</td><td>${esc(s.specialty||"—")}</td>${admin?`<td>${codeCell(s,s.user_id)}</td>`:""}
      <td>
        <button class="secondary-btn view-student" data-id="${s.id}" type="button">Дидан</button>
        ${admin?`<button class="danger-btn delete-student" data-id="${s.id}" data-name="${esc(s.full_name)}" type="button">Ҳазф</button>`:""}
      </td>
    </tr>`).join("")}</tbody></table></div>`;
}

async function filterStudents() {
  const params = new URLSearchParams({search:$("#studentSearch").value,groupId:$("#studentGroup").value,course:$("#studentCourse").value});
  const res = await api("/api/students?"+params);
  const students = await res.json();
  const tableWrap = $(".panel>.table-wrap") || $(".panel>.empty-state");
  if (tableWrap) tableWrap.remove();
  const panelBody = $(".panel");
  if (panelBody) panelBody.insertAdjacentHTML("beforeend",studentTable(students,[]));
  bindStudentDeletes();
  bindCodeButtons(()=>navigate("students"));
}

function openModal(title,body,onSubmit) {
  $("#modal").innerHTML = `<div class="modal-card"><div class="panel-header"><h2>${esc(title)}</h2><button class="icon-btn" id="closeModal" type="button">×</button></div>${body}</div>`;
  $("#modal").classList.remove("hidden");
  $("#closeModal").addEventListener("click",closeModal);
  if (onSubmit) $("#modalForm")?.addEventListener("submit",onSubmit);
  $("#modal").onclick = event => { if(event.target === $("#modal")) closeModal(); };
}

function closeModal() {
  $("#modal").classList.add("hidden");
  $("#modal").innerHTML = "";
}

async function deleteRecord(url,label,onDeleted) {
  if (!confirm(`"${label}"-ро барои ҳазф кардан мехоҳед?`)) return;
  try {
    await api(url,{ method:"DELETE",body:"{}" });
    toast("Маълумот ҳазф шуд");
    if (onDeleted) onDeleted();
  } catch (error) {
    toast(error.message);
  }
}

async function openStudentModal(groups,student=null) {
  const faculties = await facultyOptions();
  openModal(student?"Таҳрири маълумоти донишҷӯ":"Илова кардани донишҷӯ",`
    <form id="modalForm"><div class="panel-body"><div class="form-grid">
      <label>Ному насаб<input name="fullName" value="${esc(student?.full_name||"")}" required></label>
      <label>Рақами телефон<input name="phone" type="tel" placeholder="+992 ..." value="${esc(student?.phone||"")}" required></label>
      <label>Факултет<input name="faculty" list="facultyList" value="${esc(student?.faculty||"")}" required></label>
      <label>Ихтисос<input name="specialty" value="${esc(student?.specialty||"")}" required></label>
      <label>Курс<select name="course">${[1,2,3,4,5,6].map(n=>`<option value="${n}" ${Number(student?.course)==n?"selected":""}>${n}</option>`).join("")}</select></label>
      <label>Рақами гурӯҳ<select name="groupId" required><option value="">Интихоб кунед</option>${groups.map(g=>`<option value="${g.id}" ${Number(student?.group_id)==g.id?"selected":""}>${esc(g.name)}</option>`).join("")}</select></label>
      ${student?`<label class="full">Рақами донишҷӯӣ<input name="studentNumber" value="${esc(student.student_number||"")}"></label>`:""}
    </div>${facultyList(faculties)}
    ${student?"":`<p class="code-note">Пас аз илова кардан барои донишҷӯ рамзи бақайдгирии алоҳида сохта мешавад.</p>`}</div>
    <div class="modal-actions"><button class="secondary-btn" type="button" id="cancelModal">Бекор кардан</button><button class="primary-btn" type="submit">${student?"Захира кардан":"Илова кардан"}</button></div></form>`,
    async event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const body = Object.fromEntries(form.entries());
      body.course = Number(body.course);
      body.groupId = body.groupId ? Number(body.groupId) : null;
      try {
        const response = await api(student?`/api/students/${student.id}`:"/api/students",{method:student?"PUT":"POST",body:JSON.stringify(body)});
        const saved = await response.json();
        closeModal();navigate("students");
        if (!student) showCodeModal("Донишҷӯ илова шуд",body.fullName,body.phone,saved.registrationCode);
        else toast("Маълумот захира шуд");
      } catch(error){toast(error.message);}
    });
  $("#cancelModal").addEventListener("click",closeModal);
  $('#modalForm [name="groupId"]').addEventListener("change",event=>{
    const g=groups.find(x=>String(x.id)===event.target.value);
    if(g?.faculty) $('#modalForm [name="faculty"]').value=g.faculty;
  });
}

async function openStudentDetails(id) {
  const students = await (await api("/api/students")).json();
  const student = students.find(item=>String(item.id)===String(id));
  if (!student) return;
  const attendance = await (await api(`/api/attendance?groupId=${student.group_id||""}`)).json();
  const own = attendance.filter(row=>String(row.student_id||row.studentId)===String(id));
  openModal("Маълумоти шахсии донишҷӯ",`
    <div class="panel-body"><div class="form-grid">
      <label>Ному насаб<input value="${esc(student.full_name)}" disabled></label>
      <label>Рақами донишҷӯӣ<input value="${esc(student.student_number)}" disabled></label>
      <label>Телефон<input value="${esc(student.phone||"—")}" disabled></label>
      <label>Факултет<input value="${esc(student.faculty||"—")}" disabled></label>
      <label>Ихтисос<input value="${esc(student.specialty||"—")}" disabled></label>
      <label>Курс<input value="${esc(student.course||"—")}" disabled></label>
      <label>Гурӯҳ<input value="${esc(student.group_name||"—")}" disabled></label>
    </div></div>
    <div class="panel-body"><h3 style="margin-top:0">Таърихи давомот</h3>${attendanceTable(own,false)}</div>
    <div class="modal-actions">${state.user.role==="ADMIN"?`<button class="secondary-btn" id="editStudentModal" type="button">Таҳрир кардан</button>`:""}<button class="primary-btn" id="closeDetails" type="button">Пӯшидан</button></div>`);
  $("#closeDetails").addEventListener("click",closeModal);
  $("#editStudentModal")?.addEventListener("click",async()=>{const groups=await (await api("/api/groups")).json();openStudentModal(groups,student);});
}

async function renderTeachers() {
  const [teachersRes,subjectsRes,groupsRes] = await Promise.all([api("/api/teachers"),api("/api/subjects"),api("/api/groups")]);
  const [teachers,subjects,groups] = await Promise.all([teachersRes.json(),subjectsRes.json(),groupsRes.json()]);
  const admin = state.user.role==="ADMIN";
  const groupNames = ids => ids.map(id=>groups.find(g=>g.id===id)?.name).filter(Boolean).join(", ")||"—";
  $("#content").innerHTML = `<div class="panel"><div class="panel-header"><h2>Рӯйхати омӯзгорон</h2>
    ${admin?`<button class="primary-btn" id="addTeacher" type="button">+ Илова кардани омӯзгор</button>`:""}</div>
    <div class="table-wrap"><table><thead><tr><th>Ному насаб</th><th>Телефон</th><th>Кафедра</th><th>Гурӯҳҳо</th><th>Ҳолат</th>${admin?"<th>Рамзи бақайдгирӣ</th>":""}<th>Амалиёт</th></tr></thead>
    <tbody>${teachers.map(t=>`<tr><td>${esc(t.full_name)}</td><td>${esc(t.phone||"—")}</td><td>${esc(t.department||"—")}</td><td>${esc(groupNames(t.group_ids))}</td><td><span class="status-dot ${t.active?"":"inactive"}"></span>${t.active?"Фаъол":"Ғайрифаъол"}</td>
    ${admin?`<td>${codeCell(t,t.user_id)}</td>`:""}
    <td>${admin?`<button class="secondary-btn edit-teacher" data-id="${t.id}" type="button">Таҳрир/вобастагӣ</button> <button class="danger-btn delete-teacher" data-id="${t.id}" data-name="${esc(t.full_name)}" type="button">Ҳазф</button>`:"—"}</td></tr>`).join("")}</tbody></table></div></div>`;
  $("#addTeacher")?.addEventListener("click",()=>openTeacherModal(subjects,groups));
  $$(".edit-teacher").forEach(button=>button.addEventListener("click",()=>{
    const teacher=teachers.find(t=>String(t.id)==button.dataset.id);
    openTeacherModal(subjects,groups,teacher);
  }));
  $$(".delete-teacher").forEach(button=>button.addEventListener("click",()=>{
    deleteRecord(`/api/teachers/${button.dataset.id}`,button.dataset.name,()=>navigate("teachers"));
  }));
  bindCodeButtons(()=>navigate("teachers"));
}

const checkList = (name,items,selected=[]) => items.map(i=>`<label><input type="checkbox" name="${name}" value="${i.id}" ${selected.includes(i.id)?"checked":""}> ${esc(i.name)}</label>`).join("");

async function openTeacherModal(subjects,groups,teacher=null) {
  const faculties = await facultyOptions();
  openModal(teacher?"Таҳрири омӯзгор":"Илова кардани омӯзгор",`
    <form id="modalForm"><div class="panel-body"><div class="form-grid">
      <label>Ному насаб<input name="fullName" value="${esc(teacher?.full_name||"")}" required></label>
      <label>Рақами телефон<input name="phone" type="tel" placeholder="+992 ..." value="${esc(teacher?.phone||"")}" required></label>
      <label>Кафедра<input name="department" value="${esc(teacher?.department||"")}" ></label>
      <label>Факултет<input name="faculty" list="facultyList" value="${esc(teacher?.faculty||"")}"></label>
    </div>${facultyList(faculties)}
      <h3>Фанҳои вобаста</h3><div class="toolbar">${checkList("subjectIds",subjects,teacher?.subject_ids||[])}</div>
      <h3>Гурӯҳҳои вобаста</h3><div class="toolbar">${checkList("groupIds",groups,teacher?.group_ids||[])}</div>
      ${teacher?"":`<p class="code-note">Пас аз илова кардан барои омӯзгор рамзи бақайдгирии алоҳида сохта мешавад.</p>`}
    </div><div class="modal-actions"><button class="secondary-btn" id="cancelModal" type="button">Бекор кардан</button><button class="primary-btn" type="submit">${teacher?"Захира кардан":"Илова кардан"}</button></div></form>`,
    async event=>{
      event.preventDefault();
      const form=event.currentTarget;
      const values=Object.fromEntries(new FormData(form));
      const subjectIds=[...form.querySelectorAll('[name="subjectIds"]:checked')].map(el=>Number(el.value));
      const groupIds=[...form.querySelectorAll('[name="groupIds"]:checked')].map(el=>Number(el.value));
      const body={fullName:values.fullName,phone:values.phone,department:values.department,faculty:values.faculty};
      try {
        if (teacher) {
          await api(`/api/teachers/${teacher.id}`,{method:"PUT",body:JSON.stringify(body)});
          await api(`/api/teachers/${teacher.id}/links`,{method:"POST",body:JSON.stringify({subjectIds,groupIds})});
          closeModal();toast("Маълумот захира шуд");navigate("teachers");
        } else {
          const saved=await (await api("/api/teachers",{method:"POST",body:JSON.stringify({...body,subjectIds,groupIds})})).json();
          closeModal();navigate("teachers");
          showCodeModal("Омӯзгор илова шуд",body.fullName,body.phone,saved.registrationCode);
        }
      }catch(error){toast(error.message);}
    });
  $("#cancelModal").addEventListener("click",closeModal);
}

async function renderGroups() {
  const groups=await (await api("/api/groups")).json();
  $("#content").innerHTML=`<div class="panel"><div class="panel-header"><h2>Гурӯҳҳо</h2>
    ${state.user.role==="ADMIN"?`<button class="primary-btn" id="addGroup" type="button">+ Сохтан</button>`:""}</div>
    <div class="table-wrap"><table><thead><tr><th>Номи гурӯҳ</th><th>Факултет</th><th>Курс</th><th>Ихтисос</th><th>Шумораи донишҷӯён</th><th>Амалиёт</th></tr></thead>
    <tbody>${groups.map(g=>`<tr><td><strong>${esc(g.name)}</strong></td><td>${esc(g.faculty||"—")}</td><td>${esc(g.course||"—")}</td><td>${esc(g.specialty||"—")}</td><td>${esc(g.student_count||0)}</td>
    <td><button class="secondary-btn group-students" data-id="${g.id}" type="button">Донишҷӯён</button>
    ${state.user.role==="ADMIN"?`<button class="secondary-btn edit-group" data-id="${g.id}" type="button">Таҳрир</button> <button class="danger-btn delete-group" data-id="${g.id}" data-name="${esc(g.name)}" type="button">Ҳазф</button>`:""}</td></tr>`).join("")}</tbody></table></div></div>`;
  $("#addGroup")?.addEventListener("click",()=>openGroupModal(groups));
  $$(".group-students").forEach(button=>button.addEventListener("click",()=>openGroupStudents(button.dataset.id)));
  $$(".edit-group").forEach(button=>button.addEventListener("click",()=>openGroupModal(groups,groups.find(g=>String(g.id)==button.dataset.id))));
  $$(".delete-group").forEach(button=>button.addEventListener("click",()=>deleteRecord(`/api/groups/${button.dataset.id}`,button.dataset.name,()=>navigate("groups"))));
}

async function openGroupModal(groups=[],group=null) {
  const teachers=await (await api("/api/teachers")).json();
  const linked=teachers.filter(t=>String(t.group_ids||"").split(",").includes(String(group?.id))).map(t=>t.id);
  openModal(group?"Таҳрири гурӯҳ":"Сохтан ё илова кардани гурӯҳ",`
    <form id="modalForm"><div class="panel-body"><div class="form-grid">
      <label>Номи гурӯҳ<input name="name" value="${esc(group?.name||"")}" required></label>
      <label>Курс<select name="course">${[1,2,3,4,5,6].map(n=>`<option value="${n}" ${Number(group?.course)==n?"selected":""}>${n}</option>`).join("")}</select></label>
      <label class="full">Факултет<input name="faculty" value="${esc(group?.faculty||"")}"></label>
      <label class="full">Ихтисос<input name="specialty" value="${esc(group?.specialty||"")}"></label>
      <div class="full"><strong>Омӯзгорони ин гурӯҳ</strong><div class="toolbar">${teachers.length?checkList("teacherIds",teachers.map(t=>({id:t.id,name:t.full_name})),linked):"<span>Омӯзгор ҳанӯз нест</span>"}</div></div>
    </div></div><div class="modal-actions"><button class="secondary-btn" id="cancelModal" type="button">Бекор кардан</button><button class="primary-btn" type="submit">${group?"Захира кардан":"Сохтан"}</button></div></form>`,
    async event=>{event.preventDefault();const fd=new FormData(event.currentTarget);const teacherIds=fd.getAll("teacherIds").map(Number);fd.delete("teacherIds");const body=Object.fromEntries(fd);body.course=Number(body.course);try{const saved=await (await api(group?`/api/groups/${group.id}`:"/api/groups",{method:group?"PUT":"POST",body:JSON.stringify(body)})).json();await api(`/api/groups/${group?.id||saved.id}/teachers`,{method:"PUT",body:JSON.stringify({teacherIds})});closeModal();toast("Гурӯҳ захира шуд");navigate("groups");}catch(error){toast(error.message);}});
  $("#cancelModal").addEventListener("click",closeModal);
}

async function openGroupStudents(groupId) {
  const students=await (await api(`/api/groups/${groupId}/students`)).json();
  openModal("Донишҷӯёни гурӯҳ",`<div class="table-wrap"><table><thead><tr><th>Ному насаб</th><th>Рақами донишҷӯӣ</th><th>Курс</th></tr></thead>
    <tbody>${students.map(s=>`<tr><td>${esc(s.full_name)}</td><td>${esc(s.student_number)}</td><td>${esc(s.course||"—")}</td></tr>`).join("")}</tbody></table></div>
    <div class="modal-actions"><button class="primary-btn" id="closeDetails" type="button">Пӯшидан</button></div>`);
  $("#closeDetails").addEventListener("click",closeModal);
}

async function renderSubjects() {
  const subjects=await (await api("/api/subjects")).json();
  $("#content").innerHTML=`<div class="panel"><div class="panel-header"><h2>Рӯйхати фанҳо</h2>
    ${state.user.role==="ADMIN"?`<button class="primary-btn" id="addSubject" type="button">+ Илова кардан</button>`:""}</div>
    <div class="table-wrap"><table><thead><tr><th>Номи фан</th><th>Рамз</th>${state.user.role==="ADMIN"?"<th>Амалиёт</th>":""}</tr></thead>
    <tbody>${subjects.map(s=>`<tr><td>${esc(s.name)}</td><td>${esc(s.code||"—")}</td>
    ${state.user.role==="ADMIN"?`<td><button class="secondary-btn edit-subject" data-id="${s.id}" type="button">Таҳрир</button> <button class="danger-btn delete-subject" data-id="${s.id}" data-name="${esc(s.name)}" type="button">Ҳазф</button></td>`:""}</tr>`).join("")}</tbody></table></div></div>`;
  $("#addSubject")?.addEventListener("click",()=>{
    openSubjectModal();
  });
  $$(".edit-subject").forEach(button=>button.addEventListener("click",()=>{
    openSubjectModal(subjects.find(s=>String(s.id)==button.dataset.id));
  }));
  $$(".delete-subject").forEach(button=>button.addEventListener("click",()=>{
    deleteRecord(`/api/subjects/${button.dataset.id}`,button.dataset.name,()=>navigate("subjects"));
  }));
}

function openSubjectModal(subject=null) {
  openModal(subject?"Таҳрири фан":"Илова кардани фан",`
    <form id="modalForm"><div class="panel-body"><div class="form-grid">
      <label>Номи фан<input name="name" value="${esc(subject?.name||"")}" required></label>
      <label>Рамз<input name="code" value="${esc(subject?.code||"")}"></label>
    </div></div><div class="modal-actions"><button class="secondary-btn" id="cancelModal" type="button">Бекор кардан</button><button class="primary-btn" type="submit">Захира кардан</button></div></form>`,
    async event=>{event.preventEvent?.();event.preventDefault();const body=Object.fromEntries(new FormData(event.currentTarget));try{await api(subject?`/api/subjects/${subject.id}`:"/api/subjects",{method:subject?"PUT":"POST",body:JSON.stringify(body)});closeModal();toast("Фан захира шуд");navigate("subjects");}catch(error){toast(error.message);}});
  $("#cancelModal").addEventListener("click",closeModal);
}

async function renderSchedule() {
  const schedules=await (await api("/api/schedules")).json();
  $("#content").innerHTML=`<div class="panel"><div class="panel-header"><h2>Ҷадвали дарсӣ</h2>
    ${state.user.role==="ADMIN"?`<button class="primary-btn" id="addSchedule" type="button">+ Илова кардани дарс</button>`:""}</div>
    <div class="table-wrap"><table><thead><tr><th>Фан</th><th>Гурӯҳ</th><th>Омӯзгор</th><th>Вақт</th><th>Аудитория</th>${state.user.role==="ADMIN"?'<th>Амалиёт</th>':''}</tr></thead>
    <tbody>${schedules.map(s=>`<tr><td>${esc(s.subject_name)}</td><td>${esc(s.group_name)}</td><td>${esc(s.teacher_name||"—")}</td><td>${["","Якшанбе","Душанбе","Сешанбе","Чоршанбе","Панҷшанбе","Ҷумъа","Шанбе"][s.day_of_week]} • ${esc(s.start_time)}–${esc(s.end_time)}</td><td>${esc(s.room||"—")}</td>${state.user.role==="ADMIN"?`<td><button class="secondary-btn edit-schedule" data-id="${s.id}" type="button">Таҳрир</button> <button class="danger-btn delete-schedule" data-id="${s.id}" data-name="${esc(s.subject_name)}" type="button">Ҳазф</button></td>`:""}</tr>`).join("")}</tbody></table></div></div>`;
  if ($("#addSchedule")) $("#addSchedule").addEventListener("click",()=>openScheduleModal());
  $$(".edit-schedule").forEach(button=>button.addEventListener("click",()=>openScheduleModal(schedules.find(s=>String(s.id)==button.dataset.id))));
  $$(".delete-schedule").forEach(button=>button.addEventListener("click",()=>deleteRecord(`/api/schedules/${button.dataset.id}`,button.dataset.name,()=>navigate("schedule"))));
}

async function openScheduleModal(schedule=null) {
  const [groupsRes,subjectsRes,teachersRes]=await Promise.all([api("/api/groups"),api("/api/subjects"),api("/api/teachers")]);
  const [groups,subjects,teachers]=await Promise.all([groupsRes.json(),subjectsRes.json(),teachersRes.json()]);
  openModal(schedule?"Таҳрири ҷадвали дарсӣ":"Илова кардани ҷадвали дарсӣ",`
    <form id="modalForm"><div class="panel-body"><div class="form-grid">
      <label>Гурӯҳ<select name="groupId">${groups.map(g=>`<option value="${g.id}" ${Number(schedule?.group_id)==g.id?"selected":""}>${esc(g.name)}</option>`).join("")}</select></label>
      <label>Фан<select name="subjectId">${subjects.map(s=>`<option value="${s.id}" ${Number(schedule?.subject_id)==s.id?"selected":""}>${esc(s.name)}</option>`).join("")}</select></label>
      <label>Омӯзгор<select name="teacherId"><option value="">Интихоб кунед</option>${teachers.map(t=>`<option value="${t.id}" ${Number(schedule?.teacher_id)==t.id?"selected":""}>${esc(t.full_name)}</option>`).join("")}</select></label>
      <label>Рӯзи ҳафта<select name="dayOfWeek">${["Якшанбе","Душанбе","Сешанбе","Чоршанбе","Панҷшанбе","Ҷумъа","Шанбе"].map((d,i)=>`<option value="${i+1}" ${Number(schedule?.day_of_week)==i+1?"selected":""}>${d}</option>`).join("")}</select></label>
      <label>Вақти оғоз<input name="startTime" type="time" value="${esc(schedule?.start_time||"09:00")}" required></label>
      <label>Вақти анҷом<input name="endTime" type="time" value="${esc(schedule?.end_time||"10:30")}" required></label>
      <label class="full">Аудитория<input name="room" value="${esc(schedule?.room||"")}"></label>
    </div></div><div class="modal-actions"><button class="secondary-btn" id="cancelModal" type="button">Бекор кардан</button><button class="primary-btn" type="submit">Захира кардан</button></div></form>`,
    async event=>{event.preventDefault();const body=Object.fromEntries(new FormData(event.currentTarget));body.groupId=Number(body.groupId);body.subjectId=Number(body.subjectId);body.teacherId=body.teacherId?Number(body.teacherId):null;body.dayOfWeek=Number(body.dayOfWeek);try{await api(schedule?`/api/schedules/${schedule.id}`:"/api/schedules",{method:schedule?"PUT":"POST",body:JSON.stringify(body)});closeModal();toast("Ҷадвал захира шуд");navigate("schedule");}catch(error){toast(error.message);}});
  $("#cancelModal").addEventListener("click",closeModal);
}

async function renderAttendance() {
  if (state.user.role==="STUDENT") {
    const rows=await (await api("/api/attendance")).json();
    $("#content").innerHTML=`<div class="panel"><div class="panel-header"><h2>Давомоти шахсӣ</h2></div>${attendanceTable(rows,true)}</div>`;
    return;
  }
  const [groupsRes,subjectsRes] = await Promise.all([api("/api/groups"),api("/api/subjects")]);
  const [groups,subjects]=await Promise.all([groupsRes.json(),subjectsRes.json()]);
  $("#content").innerHTML=`<div class="panel"><div class="panel-header"><h2>Назорати давомот</h2></div><div class="panel-body">
    <div class="toolbar">
      ${state.user.role==="TEACHER"?`<button class="primary-btn" id="recordAttendance" type="button">Қайд кардани давомот</button>`:""}
      <select id="attendanceGroup" class="filter-input"><option value="">Ҳамаи гурӯҳҳо</option>${groups.map(g=>`<option value="${g.id}">${esc(g.name)}</option>`).join("")}</select>
      <select id="attendanceSubject" class="filter-input"><option value="">Ҳамаи фанҳо</option>${subjects.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join("")}</select>
      <input id="attendanceDate" type="date" class="filter-input" value="${new Date().toISOString().slice(0,10)}">
    </div></div><div id="attendanceRows"></div></div>`;
  const load=async()=>{
    const params=new URLSearchParams({groupId:$("#attendanceGroup").value,subjectId:$("#attendanceSubject").value,date:$("#attendanceDate").value});
    const rows=await (await api("/api/attendance?"+params)).json();
    $("#attendanceRows").innerHTML=attendanceManageTable(rows);
    $$(".edit-attendance").forEach(button=>button.addEventListener("click",()=>openAttendanceEdit(button.dataset.id)));
  };
  ["attendanceGroup","attendanceSubject","attendanceDate"].forEach(id=>$("#"+id).addEventListener("change",load));
  $("#recordAttendance")?.addEventListener("click",()=>openAttendanceModal(groups,subjects));
  load();
}

function attendanceManageTable(rows) {
  if (!rows.length) return `<div class="empty-state">Сабти давомот барои филтрҳои интихобшуда ёфт нашуд.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Сана</th><th>Донишҷӯ</th><th>Гурӯҳ</th><th>Фан</th><th>Ҳолат</th></tr></thead>
    <tbody>${rows.map(r=>`<tr><td>${esc(r.attendance_date)}</td><td>${esc(r.student_name)}</td><td>${esc(r.group_name)}</td><td>${esc(r.subject_name)}</td>
    <td>${state.user.role==="TEACHER"?`<span class="badge ${r.status.toLowerCase()}">${statusNames[r.status]}</span>`:`<button class="secondary-btn edit-attendance" data-id="${r.id}" type="button">${statusNames[r.status]}</button>`}</td></tr>`).join("")}</tbody></table></div>`;
}

async function openAttendanceEdit(id) {
  const rows=await (await api("/api/attendance")).json();
  const row=rows.find(r=>String(r.id)==String(id));
  if(!row)return;
  openModal("Ислоҳи давомот",`
    <form id="modalForm"><div class="panel-body"><div class="form-grid">
      <label>Донишҷӯ<input value="${esc(row.student_name)}" disabled></label>
      <label>Фан<input value="${esc(row.subject_name)}" disabled></label>
      <label class="full">Ҳолат<select name="status">
        <option value="PRESENT" ${row.status==="PRESENT"?"selected":""}>Ҳозир</option>
        <option value="ABSENT" ${row.status==="ABSENT"?"selected":""}>Ғоиб</option>
        <option value="EXCUSED" ${row.status==="EXCUSED"?"selected":""}>Бо сабаб</option>
      </select></label>
      <label class="full">Тавзеҳ<textarea name="note">${esc(row.note||"")}</textarea></label>
    </div></div><div class="modal-actions"><button class="secondary-btn" id="cancelModal" type="button">Бекор кардан</button><button class="primary-btn" type="submit">Сабти ислоҳ</button></div></form>`,
    async event=>{event.preventDefault();const body=Object.fromEntries(new FormData(event.currentTarget));try{await api(`/api/attendance/${id}`,{method:"PUT",body:JSON.stringify(body)});closeModal();toast("Ислоҳ сабт шуд");navigate("attendance");}catch(error){toast(error.message);}});
  $("#cancelModal").addEventListener("click",closeModal);
}

async function openAttendanceModal(groups,subjects) {
  if(!groups.length||!subjects.length){toast("Аввал гурӯҳ ва фан илова кунед");return;}
  openModal("Қайд кардани давомот",`
    <form id="attendanceForm"><div class="panel-body">
      <div class="form-grid">
        <label>Гурӯҳ<select id="recordGroup">${groups.map(g=>`<option value="${g.id}">${esc(g.name)}</option>`).join("")}</select></label>
        <label>Фан<select id="recordSubject">${subjects.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join("")}</select></label>
        <label class="full">Сана<input id="recordDate" type="date" value="${new Date().toISOString().slice(0,10)}"></label>
      </div>
      <div id="recordStudents" style="margin-top:16px"></div>
    </div><div class="modal-actions"><button class="secondary-btn" id="cancelModal" type="button">Бекор кардан</button><button class="primary-btn" type="submit">Сабти давомот</button></div></form>`);
  $("#cancelModal").addEventListener("click",closeModal);
  const loadStudents=async()=>{
    const students=await (await api(`/api/groups/${$("#recordGroup").value}/students`)).json();
    $("#recordStudents").innerHTML=`<div class="table-wrap"><table><thead><tr><th>Донишҷӯ</th><th>Ҳолат</th></tr></thead><tbody>${students.map(s=>`
      <tr><td>${esc(s.full_name)}</td><td class="attendance-actions">
        ${["PRESENT","ABSENT","EXCUSED"].map(status=>`<button type="button" class="attendance-btn ${status.toLowerCase()} ${status==="PRESENT"?"active":""}" data-student="${s.id}" data-status="${status}">${statusNames[status]}</button>`).join("")}
      </td></tr>`).join("")}</tbody></table></div>`;
    $$(".attendance-btn").forEach(button=>button.addEventListener("click",()=>{
      $$(".attendance-btn").filter(b=>b.dataset.student===button.dataset.student).forEach(b=>b.classList.remove("active"));
      button.classList.add("active");
    }));
  };
  $("#recordGroup").addEventListener("change",loadStudents);
  loadStudents();
  $("#attendanceForm").addEventListener("submit",async event=>{
    event.preventDefault();
    const records=[];
    $$(".attendance-btn.active").forEach(button=>records.push({studentId:Number(button.dataset.student),status:button.dataset.status}));
    try{
      await api("/api/attendance",{method:"POST",body:JSON.stringify({groupId:Number($("#recordGroup").value),subjectId:Number($("#recordSubject").value),attendanceDate:$("#recordDate").value,records})});
      closeModal();toast("Давомот сабт шуд");navigate("attendance");
    }catch(error){toast(error.message);}
  });
}

async function renderReports() {
  const [groupsRes,subjectsRes]=await Promise.all([api("/api/groups"),api("/api/subjects")]);
  const [groups,subjects]=await Promise.all([groupsRes.json(),subjectsRes.json()]);
  $("#content").innerHTML=`<div class="panel"><div class="panel-header"><h2>Ҳисобот ва чоп</h2></div><div class="panel-body">
    <div class="toolbar">
      <input id="reportDate" type="date" class="filter-input" value="${new Date().toISOString().slice(0,10)}">
      <select id="reportGroup" class="filter-input"><option value="">Ҳамаи гурӯҳҳо</option>${groups.map(g=>`<option value="${g.id}">${esc(g.name)}</option>`).join("")}</select>
      <select id="reportSubject" class="filter-input"><option value="">Ҳамаи фанҳо</option>${subjects.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join("")}</select>
      <button class="primary-btn" id="reportPdf" type="button">PDF</button>
      <button class="secondary-btn" id="reportExcel" type="button">Excel</button>
    </div></div></div>`;
  const download=async format=>{
    const params=new URLSearchParams({date:$("#reportDate").value,groupId:$("#reportGroup").value,subjectId:$("#reportSubject").value});
    try { await downloadFile(`/api/reports/${format}?${params}`,`davomat.${format}`); } catch(error){ toast(error.message); }
  };
  $("#reportPdf").addEventListener("click",()=>download("pdf"));
  $("#reportExcel").addEventListener("click",()=>download("xlsx"));
}

async function renderMessages() {
  const [peersRes,directoryRes]=await Promise.all([api("/api/messages"),api("/api/users-directory")]);
  let peers=await peersRes.json();
  const directory=await directoryRes.json();
  if(!peers.length) peers=directory;
  $("#content").innerHTML=`<div class="panel"><div class="message-layout">
    <aside class="peer-list">${peers.map(p=>`<button class="peer" data-peer="${p.id}" type="button"><strong>${esc(p.full_name||p.fullName)}</strong><br><small>${roleNames[p.role]||""}</small></button>`).join("")||`<div class="empty-state">Ҳамсоҳи муоширати мавҷуд нест.</div>`}</aside>
    <section class="chat"><div id="chatMessages" class="chat-messages"><div class="empty-state">Ҳамсӯҳбатеро интихоб кунед.</div></div>
      <form id="chatForm" class="chat-form"><input id="chatInput" placeholder="Паём нависед..." required><button class="primary-btn" type="submit">Фиристодан</button></form>
    </section></div></div>`;
  let activePeer=null;
  $$(".peer").forEach(button=>button.addEventListener("click",async()=>{
    $$(".peer").forEach(p=>p.classList.remove("active"));button.classList.add("active");activePeer=button.dataset.peer;
    const rows=await (await api(`/api/messages?peerId=${activePeer}`)).json();
    $("#chatMessages").innerHTML=rows.length?rows.map(m=>`<div class="chat-bubble ${String(m.sender_id)==String(state.user.id)?"mine":""}">${esc(m.body)}<br><small>${esc(m.created_at)}</small></div>`).join(""):`<div class="empty-state">Паём вуҷуд надорад.</div>`;
  }));
  $("#chatForm").addEventListener("submit",async event=>{
    event.preventDefault();
    if(!activePeer){toast("Аввал ҳамсӯҳбатеро интихоб кунед");return;}
    try{await api("/api/messages",{method:"POST",body:JSON.stringify({recipientId:Number(activePeer),body:$("#chatInput").value})});$("#chatInput").value="";toast("Паём фиристода шуд");
      $(`.peer[data-peer="${activePeer}"]`)?.click();
    }catch(error){toast(error.message);}
  });
}

async function renderAnnouncements() {
  const announcements=await (await api("/api/announcements")).json();
  const attachments=await (await api("/api/attachments")).json();
  $("#content").innerHTML=`<div class="panel"><div class="panel-header"><h2>Эълонҳо ва маводи таълимӣ</h2>
    ${["ADMIN","DEAN","DEPUTY_DEAN","TEACHER"].includes(state.user.role)?`<button class="primary-btn" id="addAnnouncement" type="button">+ Эълон/мавод</button>`:""}</div>
    <div class="panel-body">${announcements.length?announcements.map(a=>`<article class="schedule-card" style="margin-bottom:10px"><strong>${esc(a.title)}</strong><span>${esc(a.author_name)} • ${esc(a.created_at)}</span><p>${esc(a.body)}</p>${state.user.role==="ADMIN"||a.author_id===state.user.id?`<button class="danger-btn delete-announcement" data-id="${a.id}" data-name="${esc(a.title)}" type="button">Ҳазф</button>`:""}</article>`).join(""):`<div class="empty-state">Эълон вуҷуд надорад.</div>`}
    ${attachments.length?`<h3>Файлҳои боршуда</h3><div class="table-wrap"><table><thead><tr><th>Ном</th><th>Навъ</th><th>Амалиёт</th></tr></thead><tbody>${attachments.map(a=>`<tr><td>${esc(a.original_name)}</td><td>${esc(a.mime_type||"Файл")}</td><td><button class="secondary-btn open-file" data-stored="${esc(a.stored_name)}" data-name="${esc(a.original_name)}" type="button">Боргирӣ</button> ${state.user.role==="ADMIN"||a.owner_id===state.user.id?`<button class="danger-btn delete-attachment" data-id="${a.id}" data-name="${esc(a.original_name)}" type="button">Ҳазф</button>`:""}</td></tr>`).join("")}</tbody></table></div>`:""}
    </div></div>`;
  $("#addAnnouncement")?.addEventListener("click",openAnnouncementModal);
  $$(".open-file").forEach(button=>button.addEventListener("click",()=>downloadFile(`/api/files/${encodeURIComponent(button.dataset.stored)}`,button.dataset.name).catch(error=>toast(error.message))));
  $$(".delete-announcement").forEach(button=>button.addEventListener("click",()=>{
    deleteRecord(`/api/announcements/${button.dataset.id}`,button.dataset.name,()=>navigate("announcements"));
  }));
  $$(".delete-attachment").forEach(button=>button.addEventListener("click",()=>{
    deleteRecord(`/api/attachments/${button.dataset.id}`,button.dataset.name,()=>navigate("announcements"));
  }));
}

function openAnnouncementModal() {
  openModal("Эълон ё маводи таълимӣ",`
    <form id="modalForm"><div class="panel-body"><div class="form-grid">
      <label class="full">Сарлавҳа<input name="title" required></label>
      <label class="full">Матн<textarea name="body" rows="5" required></textarea></label>
      <label class="full">Файл (PDF, Word, PowerPoint ё сурат)<input id="announcementFile" type="file" accept=".pdf,.doc,.docx,.ppt,.pptx,.jpg,.jpeg,.png"></label>
    </div></div><div class="modal-actions"><button class="secondary-btn" id="cancelModal" type="button">Бекор кардан</button><button class="primary-btn" type="submit">Фиристодан</button></div></form>`,
    async event=>{
      event.preventDefault();const body=Object.fromEntries(new FormData(event.currentTarget));
      try{
        const response=await api("/api/announcements",{method:"POST",body:JSON.stringify(body)});
        const announcement=await response.json();
        const file=$("#announcementFile").files[0];
        if(file){
          const form=new FormData();form.append("file",file);form.append("announcementId",announcement.id);
          await api("/api/attachments",{method:"POST",headers:{},body:form});
        }
        closeModal();toast("Эълон фиристода шуд");navigate("announcements");
      }catch(error){toast(error.message);}
    });
  $("#cancelModal").addEventListener("click",closeModal);
}

async function renderUsers(onlyRoles=null) {
  const page=onlyRoles?"leadership":"users";
  const users=(await (await api("/api/users")).json()).filter(u=>!onlyRoles||onlyRoles.includes(u.role));
  $("#content").innerHTML=`<div class="panel"><div class="panel-header"><h2>${onlyRoles?"Декан ва муовини декан":"Ҳисобҳо ва ҳуқуқи дастрасӣ"}</h2>
    <button class="primary-btn" id="addUser" type="button">${onlyRoles?"+ Илова кардани декан / муовин":"+ Илова кардани корманд"}</button></div>
    <div class="table-wrap"><table><thead><tr><th>Ном</th><th>Телефон</th><th>Нақш</th><th>Факултет</th><th>Ҳолат</th><th>Рамзи бақайдгирӣ</th><th>Амалиёт</th></tr></thead>
    <tbody>${users.map(u=>`<tr><td>${esc(u.full_name)}</td><td>${esc(u.phone||"—")}</td><td>${roleNames[u.role]}</td><td>${esc(u.faculty||"—")}</td>
    <td><span class="status-dot ${u.active?"":"inactive"}"></span>${u.active?"Фаъол":"Ғайрифаъол"}</td>
    <td>${u.id!==state.user.id&&u.phone?codeCell(u,u.id):(u.registered?"Сабт шуд":"—")}</td>
    <td>${["DEAN","DEPUTY_DEAN"].includes(u.role)?`<button class="secondary-btn edit-user" data-id="${u.id}" type="button">Таҳрир</button> `:""}<button class="secondary-btn toggle-user" data-id="${u.id}" data-active="${u.active}" type="button" ${u.id===state.user.id?"disabled":""}>${u.active?"Ғайрифаъол кардан":"Фаъол кардан"}</button> ${u.id!==state.user.id?`<button class="danger-btn delete-user" data-id="${u.id}" data-name="${esc(u.full_name)}" type="button">Ҳазф</button>`:""}</td></tr>`).join("")}</tbody></table></div></div>`;
  $("#addUser").addEventListener("click",()=>openEmployeeModal(onlyRoles));
  bindCodeButtons(()=>navigate(page));
  $$(".edit-user").forEach(button=>button.addEventListener("click",()=>openUserEditModal(users.find(u=>String(u.id)===button.dataset.id),page)));
  $$(".toggle-user").forEach(button=>button.addEventListener("click",async()=>{
    try{
      await api(`/api/users/${button.dataset.id}`,{method:"PUT",body:JSON.stringify({active:button.dataset.active==="1"?0:1})});
      toast("Ҳолати ҳисоб тағйир ёфт");navigate(page);
    }catch(error){toast(error.message);}
  }));
  $$(".delete-user").forEach(button=>button.addEventListener("click",()=>{
    deleteRecord(`/api/users/${button.dataset.id}`,button.dataset.name,()=>navigate(page));
  }));
}

async function openUserEditModal(user,page) {
  const faculties=await facultyOptions();
  openModal("Таҳрири "+(roleNames[user.role]||"корбар"),`
    <form id="modalForm"><div class="panel-body"><div class="form-grid">
      <label>Ному насаб<input name="fullName" value="${esc(user.full_name||"")}" required></label>
      <label>Рақами телефон<input name="phone" type="tel" value="${esc(user.phone||"")}" required></label>
      <label class="full">Факултет<input name="faculty" list="facultyList" value="${esc(user.faculty||"")}"></label>
    </div>${facultyList(faculties)}</div>
    <div class="modal-actions"><button class="secondary-btn" type="button" id="cancelModal">Бекор кардан</button><button class="primary-btn" type="submit">Захира кардан</button></div></form>`,
    async event=>{
      event.preventDefault();
      const body=Object.fromEntries(new FormData(event.currentTarget));
      try{await api(`/api/users/${user.id}`,{method:"PUT",body:JSON.stringify(body)});closeModal();toast("Захира шуд");navigate(page);}
      catch(error){toast(error.message);}
    });
  $("#cancelModal").addEventListener("click",closeModal);
}

async function openEmployeeModal(onlyRoles=null) {
  const [groups,subjects,faculties]=await Promise.all([api("/api/groups").then(r=>r.json()),api("/api/subjects").then(r=>r.json()),facultyOptions()]);
  const roles=[["DEAN","Декан"],["DEPUTY_DEAN","Муовини декан"],["TEACHER","Омӯзгор"],["ADMIN","Администратор"]].filter(([k])=>!onlyRoles||onlyRoles.includes(k));
  openModal("Илова кардани корманд",`
    <form id="modalForm"><div class="panel-body"><div class="form-grid">
      <label>Ному насаб<input name="fullName" required></label>
      <label>Рақами телефон<input name="phone" type="tel" placeholder="+992 ..." required></label>
      <label>Вазифа<select name="role" id="employeeRole">${roles.map(([k,v])=>`<option value="${k}">${v}</option>`).join("")}</select></label>
      <label>Факултет<input name="faculty" id="employeeFaculty" list="facultyList"></label>
    </div>${facultyList(faculties)}
      <div id="teacherLinks" class="hidden">
        <h3>Гурӯҳҳои вобаста</h3><div class="toolbar">${checkList("groupIds",groups)}</div>
        <h3>Фанҳои вобаста</h3><div class="toolbar">${checkList("subjectIds",subjects)}</div>
      </div>
      <p class="code-note">Пас аз илова кардан барои корманд рамзи бақайдгирии алоҳида сохта мешавад.</p>
    </div><div class="modal-actions"><button class="secondary-btn" id="cancelModal" type="button">Бекор кардан</button><button class="primary-btn" type="submit">Илова кардан</button></div></form>`,
    async event=>{
      event.preventDefault();
      const form=event.currentTarget;
      const values=Object.fromEntries(new FormData(form));
      const body={fullName:values.fullName,phone:values.phone,role:values.role,faculty:values.faculty};
      if (values.role==="TEACHER") {
        body.groupIds=[...form.querySelectorAll('[name="groupIds"]:checked')].map(el=>Number(el.value));
        body.subjectIds=[...form.querySelectorAll('[name="subjectIds"]:checked')].map(el=>Number(el.value));
      }
      try{
        const saved=await (await api("/api/employees",{method:"POST",body:JSON.stringify(body)})).json();
        closeModal();navigate(onlyRoles?"leadership":"users");
        showCodeModal("Корманд илова шуд",body.fullName,body.phone,saved.registrationCode);
      }catch(error){toast(error.message);}
    });
  const sync=()=>{
    const role=$("#employeeRole").value;
    $("#teacherLinks").classList.toggle("hidden",role!=="TEACHER");
    $("#employeeFaculty").required=role==="DEAN"||role==="DEPUTY_DEAN";
  };
  $("#employeeRole").addEventListener("change",sync);sync();
  $("#cancelModal").addEventListener("click",closeModal);
}

async function renderActivity() {
  const [logsRes,usersRes]=await Promise.all([api("/api/activity-logs"),api("/api/users")]);
  const [logs,users]=await Promise.all([logsRes.json(),usersRes.json()]);
  $("#content").innerHTML=`<div class="panel"><div class="panel-header"><h2>Таърихи амалиётҳо</h2></div><div class="panel-body">
    <div class="toolbar">
      <input id="logSearch" class="filter-input" placeholder="Ҷустуҷӯи амалиёт">
      <select id="logUser" class="filter-input"><option value="">Ҳамаи корбарон</option>${users.map(u=>`<option value="${u.id}">${esc(u.full_name)}</option>`).join("")}</select>
      <input id="logDate" type="date" class="filter-input">
    </div></div><div id="activityTable">${activityTable(logs)}</div></div>`;
  const load=async()=>{
    const params=new URLSearchParams({search:$("#logSearch").value,userId:$("#logUser").value,date:$("#logDate").value});
    const rows=await (await api("/api/activity-logs?"+params)).json();$("#activityTable").innerHTML=activityTable(rows);
  };
  $("#logSearch").addEventListener("input",load);$("#logUser").addEventListener("change",load);$("#logDate").addEventListener("change",load);
}

function activityTable(logs) {
  if(!logs.length)return `<div class="empty-state">Амалиёт ёфт нашуд.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Сана ва вақт</th><th>Корбар</th><th>Намуди амалиёт</th><th>Объект</th><th>Маълумоти нав</th></tr></thead>
    <tbody>${logs.map(l=>`<tr><td>${esc(l.created_at)}</td><td>${esc(l.actor_name||"Система")}</td><td>${esc(l.action)}</td><td>${esc(l.entity_type||"—")} ${l.entity_id||""}</td><td>${esc(l.new_value||"—")}</td></tr>`).join("")}</tbody></table></div>`;
}

async function renderBackup() {
  $("#content").innerHTML=`<div class="panel"><div class="panel-header"><h2>Нусхабардории маълумот</h2></div>
    <div class="panel-body"><p>Нусхаи пурраи пойгоҳи маълумотро дар шакли JSON боргирӣ кунед.</p>
    <button class="primary-btn" id="downloadBackup" type="button">⬇ Нусхаи резервӣ</button></div></div>`;
  $("#downloadBackup").addEventListener("click",()=>downloadFile("/api/backup","uninazorat-backup.json").catch(error=>toast(error.message)));
}

async function renderNotifications() {
  const notifications=await (await api("/api/notifications")).json();
  $("#content").innerHTML=`<div class="panel"><div class="panel-header"><h2>Огоҳиномаҳо</h2></div>
    <div class="panel-body">${notifications.length?notifications.map(n=>`
      <article class="schedule-card" style="margin-bottom:10px"><strong>${esc(n.title)}</strong><span>${esc(n.body||"")}</span><span>${esc(n.created_at)}</span></article>`).join(""):`<div class="empty-state">Огоҳинома вуҷуд надорад.</div>`}</div></div>`;
  for(const n of notifications.filter(n=>!n.read_at)){await api(`/api/notifications/${n.id}/read`,{method:"PUT",body:"{}"});}
  loadNotificationCount();
}

async function loadNotificationCount() {
  if(!state.token)return;
  try{
    const notifications=await (await api("/api/notifications")).json();
    const count=notifications.filter(n=>!n.read_at).length;
    const badge=$("#notificationCount");
    badge.textContent=count;
    badge.style.display=count?"grid":"none";
  }catch{}
}

async function renderProfile() {
  $("#content").innerHTML=`<div class="panel"><div class="panel-header"><h2>Профили шахсӣ</h2></div>
    <div class="panel-body"><div class="form-grid">
      <label>Ному насаб<input value="${esc(state.user.fullName)}" disabled></label>
      <label>Нақши корбар<input value="${roleNames[state.user.role]}" disabled></label>
      <label class="full">Рақами телефон<input value="${esc(state.user.phone||state.user.username||"")}" disabled></label>
    </div></div></div>
    <div class="panel"><div class="panel-header"><h2>Тағйири рамзи шахсӣ</h2></div>
    <form id="passwordForm"><div class="panel-body"><div class="form-grid">
      <label>Рамзи ҷорӣ<input name="currentPassword" type="password" autocomplete="current-password" required></label>
      <label>Рамзи нав (на камтар аз 8 аломат)<input name="newPassword" type="password" autocomplete="new-password" minlength="8" required></label>
    </div></div><div class="modal-actions"><button class="primary-btn" type="submit">Тағйир додан</button></div></form></div>`;
  $("#passwordForm").addEventListener("submit",async event=>{
    event.preventDefault();
    const body=Object.fromEntries(new FormData(event.currentTarget));
    try{await api("/api/me/password",{method:"POST",body:JSON.stringify(body)});event.currentTarget.reset();toast("Рамзи шахсӣ тағйир ёфт");}
    catch(error){toast(error.message);}
  });
}

init();
