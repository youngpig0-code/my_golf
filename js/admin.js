import {
  collection,
  addDoc,
  getDocs,
  query,
  orderBy
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { db } from "./firebase-init.js";
import { loadCourses } from "./field.js";

const roundsListContainer = document.getElementById("roundsListContainer");
const roundDetailCard = document.getElementById("roundDetailCard");
const parInputsContainer = document.getElementById("parInputsContainer");

function initParInputs() {
  parInputsContainer.innerHTML = "";
  for (let i = 1; i <= 18; i++) {
    parInputsContainer.innerHTML += `
      <div class="flex items-center justify-between bg-slate-50 p-2 rounded border text-xs">
        <span class="font-bold">${i}H</span>
        <select class="par-input border rounded p-1 bg-white" data-hole="${i}">
          <option value="3">Par 3</option>
          <option value="4" selected>Par 4</option>
          <option value="5">Par 5</option>
        </select>
      </div>
    `;
  }
}

document.getElementById("saveCourseBtn").onclick = async () => {
  const name = document.getElementById("newCourseName").value.trim();
  const msgEl = document.getElementById("courseSaveMsg");
  if (!name) {
    alert("골프장 이름을 입력하세요.");
    return;
  }
  const pars = Array.from(document.querySelectorAll(".par-input")).map((el) => Number(el.value));
  await addDoc(collection(db, "courses"), {
    name,
    pars,
    createdAt: new Date().toISOString()
  });
  await loadCourses();
  document.getElementById("newCourseName").value = "";
  msgEl.textContent = `"${name}" 골프장이 등록되었습니다.`;
  setTimeout(() => (msgEl.textContent = ""), 2000);
};

export async function loadRoundsHistory() {
  roundsListContainer.innerHTML = `<p class="text-sm text-slate-400">기록을 불러오는 중...</p>`;
  const q = query(collection(db, "rounds"), orderBy("date", "desc"));
  const snap = await getDocs(q);
  const rounds = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  if (rounds.length === 0) {
    roundsListContainer.innerHTML = `<p class="text-sm text-slate-400">저장된 라운드 기록이 없습니다.</p>`;
    roundDetailCard.classList.add("hidden");
    return;
  }

  roundsListContainer.innerHTML = "";
  rounds.forEach((r) => {
    const holesObj = r.holes || {};
    const computedScore =
      r.totalScore ?? Object.values(holesObj).reduce((s, h) => s + (h.score || 0), 0);
    const computedPar =
      r.totalPar ?? Object.values(holesObj).reduce((s, h) => s + (h.par || 0), 0);
    const diff = computedScore - computedPar;
    const diffText = diff === 0 ? "E" : diff > 0 ? `+${diff}` : `${diff}`;

    const item = document.createElement("button");
    item.type = "button";
    item.className =
      "w-full text-left p-3 rounded-xl border border-slate-200 hover:border-emerald-500 hover:bg-emerald-50/40 flex justify-between items-center transition";
    item.innerHTML = `
      <div>
        <div class="font-bold text-sm text-slate-800">${r.courseName || "골프장 미지정"}</div>
        <div class="text-xs text-slate-500">${r.date || "-"} · ${Object.keys(holesObj).length}홀 기록</div>
      </div>
      <div class="text-right">
        <div class="font-extrabold text-base text-emerald-800">${computedScore}타</div>
        <div class="text-xs font-semibold text-slate-500">(${diffText})</div>
      </div>
    `;
    item.onclick = () => renderRoundDetail(r, computedScore, diffText);
    roundsListContainer.appendChild(item);
  });
}

function renderRoundDetail(round, totalScore, diffText) {
  roundDetailCard.classList.remove("hidden");
  document.getElementById("detailTitle").textContent = round.courseName || "골프장 미지정";
  document.getElementById("detailSub").textContent = `라운드 날짜: ${round.date || "-"}`;
  document.getElementById("detailTotalBadge").textContent = `총 ${totalScore}타 (${diffText})`;

  const container = document.getElementById("detailHolesContainer");
  container.innerHTML = "";
  const holesObj = round.holes || {};

  for (let h = 1; h <= 18; h++) {
    const data = holesObj[h] || holesObj[String(h)];
    if (!data) continue;

    const shotSummary =
      Array.isArray(data.shots) && data.shots.length > 0
        ? data.shots.map((s, i) => `${i + 1}타:${s.club}(${s.rating})`).join(" · ")
        : `${data.club || "-"} (${data.rating || "-"})`;

    const row = document.createElement("div");
    row.className = "p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs";
    row.innerHTML = `
      <div class="flex justify-between font-bold text-slate-800 mb-1">
        <span>${h}번 홀 (Par ${data.par || 4})</span>
        <span class="text-emerald-800">${data.score}타 · ${data.on}온 ${data.putt}펏</span>
      </div>
      <div class="text-slate-600 leading-relaxed">${shotSummary}</div>
    `;
    container.appendChild(row);
  }
  roundDetailCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

document.getElementById("refreshRoundsBtn").onclick = loadRoundsHistory;

export function initAdminView() {
  initParInputs();
}
