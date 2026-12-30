const $ = id => document.getElementById(id);
let roles = [];
let detected = new Set();
const labels = ["None","Beginner","Basic","Intermediate","Advanced","Expert"];
async function api(url, options) {
  const res = await fetch(url, options);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}
function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function renderSkills() {
  const role = roles.find(r => r.id === Number($("role").value));
  $("skills").replaceChildren();
  $("results").hidden = true;
  if (!role) return;
  role.skills.forEach(s => {
    const row = node("div", undefined, "skill");
    const label = node("label", s.name + " (target " + s.level + "/5)");
    label.htmlFor = "skill-" + s.id;
    const select = node("select");
    select.id = "skill-" + s.id;
    select.dataset.skill = s.id;
    labels.forEach((name, i) => {
      const opt = node("option", i + " - " + name);
      opt.value = i; select.append(opt);
    });
    select.value = detected.has(s.name) ? "1" : "0";
    row.append(label, select); $("skills").append(row);
  });
}
function showResult(data) {
  $("results").hidden = false;
  $("summary").replaceChildren();
  $("roadmap").replaceChildren();
  $("summary").append(node("h3", data.role), node("div", data.score + "%", "score"));
  const track = node("div", undefined, "track"), fill = node("div", undefined, "fill");
  fill.style.width = data.score + "%"; track.append(fill); $("summary").append(track);
  const gaps = data.details.filter(d => d.gap > 0);
  $("summary").append(node("p", gaps.length + " of " + data.details.length + " skills need improvement."));
  $("roadmap").append(node("h3", "Priority learning roadmap"));
  if (!gaps.length) $("roadmap").append(node("p", "All target levels achieved."));
  gaps.forEach((d, i) => {
    const row = node("div", undefined, "item");
    row.append(node("strong", (i+1) + ". " + d.name),
      node("p", "Current " + d.current + "/5 · Target " + d.level + "/5 · Gap " + d.gap),
      node("p", "Estimated study time: " + d.estimated_hours + " hours", "muted"));
    const link = node("a", "Learning resource");
    link.href = d.resource; link.target = "_blank"; link.rel = "noopener noreferrer";
    row.append(link); $("roadmap").append(row);
  });
}
async function history() {
  try {
    const data = await api("/api/history");
    $("history").replaceChildren();
    if (!data.length) $("history").append(node("p", "No analyses yet."));
    data.forEach(a => {
      const row = node("div", undefined, "item");
      row.append(node("strong", a.role + " — " + a.score + "%"),
        node("p", new Date(a.created).toLocaleString(), "muted"));
      const b = node("button", "View result", "secondary");
      b.onclick = () => { showResult(a); $("results").scrollIntoView(); };
      row.append(b); $("history").append(row);
    });
  } catch(e) { $("history").textContent = e.message; }
}
$("analyze").onclick = async () => {
  $("analyze").disabled = true; $("status").textContent = "";
  try {
    const levels = {};
    document.querySelectorAll("[data-skill]").forEach(s => levels[s.dataset.skill] = Number(s.value));
    const data = await api("/api/analyze", {method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({role_id:Number($("role").value), levels})});
    showResult(data); await history(); $("results").scrollIntoView();
  } catch(e) { $("status").textContent = e.message; }
  finally { $("analyze").disabled = false; }
};
$("role").onchange = renderSkills;
$("refresh").onclick = history;
(async () => {
  try {
    roles = await api("/api/roles");
    roles.forEach(r => { const opt = node("option", r.name); opt.value = r.id; $("role").append(opt); });
    renderSkills(); await history();
  } catch(e) { $("status").textContent = e.message; $("analyze").disabled = true; }
})();

$("upload").onclick = async () => {
  const file = $("resume").files[0];
  const status = $("upload-status");
  if (!file) { status.textContent = "Choose a resume first."; return; }
  if (file.size > 5 * 1024 * 1024) { status.textContent = "File exceeds 5 MB."; return; }
  $("upload").disabled = true;
  status.textContent = "Extracting skills...";
  try {
    const form = new FormData(); form.append("resume", file);
    const data = await api("/api/resume", {method:"POST", body:form});
    detected = new Set(data.detected);
    $("detected").textContent = "Detected skills: " + (data.detected.join(", ") || "None");
    status.textContent = data.message + " Detected skills start at level 1; adjust them below.";
    renderSkills();
  } catch(e) { status.textContent = e.message; }
  finally { $("upload").disabled = false; }
};
