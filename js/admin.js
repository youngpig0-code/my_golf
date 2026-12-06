import {
  collection,
  addDoc,
  getDocs,
  doc,
  setDoc,
  deleteDoc,
  query,
  orderBy
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { db } from "./firebase-init.js";
import { loadCourses } from "./field.js";
import {
  getDailyQuotaStatus,
  runManualKoreanIngestion,
  loadImportedCourses,
  promoteImportedCourseToMaster
} from "./ingestion.js";

const CLUB_OPTIONS = ["1W", "3W/5W", "UT", "4I~5I", "6I~7I", "8I~9I", "PW/AW/SW", "PT"];
const RATING_OPTIONS = ["상", "중", "하"];
const LIE_OPTIONS = [
  { value: "fairway", label: "Fairway", extra: 0 },
  { value: "rough", label: "Rough", extra: 0 },
  { value: "bunker", label: "Bunker", extra: 0 },
  { value: "ob", label: "OB", extra: 2 },
  { value: "hazard", label: "Hazard", extra: 1 }
];

function getLieExtra(lieVal) {
  const found = LIE_OPTIONS.find((item) => item.value === lieVal);
  return found ? found.extra : 0;
}

function normalizeLieValue(shot) {
  if (shot?.lie && LIE_OPTIONS.some((item) => item.value === shot.lie)) {
    return shot.lie;
  }
  if (shot?.penalty === "ob" || shot?.penalty === "hazard") {
    return shot.penalty;
  }
  return "fairway";
}

function getLieLabel(lieVal) {
  const found = LIE_OPTIONS.find((item) => item.value === lieVal);
  return found ? found.label : "Fairway";
}

function computeShotsTimeline(shots) {
  let strokeCursor = 1;
  return shots.map((shot) => {
    const lie = normalizeLieValue(shot);
    const startStroke = strokeCursor;
    const extra = getLieExtra(lie);
    strokeCursor += 1 + extra;
    return {
      ...shot,
      lie,
      penalty: lie === "ob" || lie === "hazard" ? lie : "none",
      startStroke,
      penaltyStrokes: extra
    };
  });
}

const roundsListContainer = document.getElementById("roundsListContainer");
const roundDetailCard = document.getElementById("roundDetailCard");
const parInputsContainer = document.getElementById("parInputsContainer");

const quotaBadgeEl = document.getElementById("quotaBadge");
const ingestKeywordEl = document.getElementById("ingestKeywordInput");
const ingestBtnEl = document.getElementById("ingestKoreanCoursesBtn");
const ingestStatusEl = document.getElementById("ingestStatusText");

const importedListEl = document.getElementById("importedCoursesList");
const importedCountEl = document.getElementById("importedTotalCount");
const importedDetailCardEl = document.getElementById("importedDetailCard");
const importedDetailTitleEl = document.getElementById("importedDetailTitle");
const importedDetailMetaEl = document.getElementById("importedDetailMeta");
const importedDetailParsEl = document.getElementById("importedDetailPars");
const importedRawJsonEl = document.getElementById("importedRawJson");

let selectedRoundForView = null;
let editingRoundDraft = null;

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

async function refreshQuotaBadge() {
  try {
    const qStatus = await getDailyQuotaStatus();
    quotaBadgeEl.textContent = `오늘 API 사용: ${qStatus.usedCount} / ${qStatus.dailyLimit} (잔여 ${qStatus.remaining}회)`;
  } catch (err) {
    quotaBadgeEl.textContent = "오늘 API 사용: 확인 불가";
  }
}

ingestBtnEl.onclick = async () => {
  ingestBtnEl.disabled = true;
  ingestStatusEl.textContent = "수집 준비 중...";
  ingestStatusEl.className = "text-xs text-slate-600";

  try {
    const result = await runManualKoreanIngestion({
      customKeyword: ingestKeywordEl.value,
      onProgress: (msg) => {
        ingestStatusEl.textContent = msg;
      }
    });

    await refreshQuotaBadge();
    await loadCourses();

    if (result.stoppedByQuota) {
      ingestStatusEl.textContent =
        `오늘 일일 한도(${result.quota.dailyLimit}회)에 도달했습니다. (이번 실행 상세 조회 ${result.detailFetchedCount}건) 내일 이어서 수집하세요.`;
      ingestStatusEl.className = "text-xs text-amber-700 font-semibold";
      return;
    }

    if (result.noMoreKeywords) {
      ingestStatusEl.textContent = "등록된 검색 큐를 모두 완료했습니다. 새 검색어를 입력해 실행하세요.";
      ingestStatusEl.className = "text-xs text-emerald-700 font-semibold";
      return;
    }

    ingestStatusEl.textContent =
      `[${result.keywordUsed}] 검색 ${result.fetchedCount}건 · 한국 신규 ${result.newKoreanSavedCount}건 · ` +
      `상세(/v1/courses/{id}) 조회 ${result.detailFetchedCount}건 ` +
      `(중복 ${result.skippedDuplicateCount}건, 해외/비일치 ${result.skippedNonKoreanCount}건 제외)`;
    ingestStatusEl.className = "text-xs text-emerald-700 font-semibold";

    if (!document.getElementById("adminImportedSection").classList.contains("hidden")) {
      await loadImportedDataView();
    }
  } catch (err) {
    console.error(err);
    ingestStatusEl.textContent = `수집 오류: ${err.message}`;
    ingestStatusEl.className = "text-xs text-rose-600 font-semibold";
  } finally {
    ingestBtnEl.disabled = false;
  }
};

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
    source: { provider: "manual" },
    createdAt: new Date().toISOString()
  });
  await loadCourses();
  document.getElementById("newCourseName").value = "";
  msgEl.textContent = `"${name}" 골프장이 등록되었습니다.`;
  setTimeout(() => (msgEl.textContent = ""), 2000);
};

export async function loadImportedDataView() {
  importedListEl.innerHTML = `<p class="text-sm text-slate-400">가져온 데이터를 불러오는 중...</p>`;
  const rows = await loadImportedCourses();
  importedCountEl.textContent = `총 ${rows.length}건`;

  if (rows.length === 0) {
    importedListEl.innerHTML = `<p class="text-sm text-slate-400">아직 가져온 한국 골프장 데이터가 없습니다. '골프장 수집/등록' 탭에서 수집 버튼을 눌러보세요.</p>`;
    importedDetailCardEl.classList.add("hidden");
    return;
  }

  importedListEl.innerHTML = "";
  rows.forEach((row) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className =
      "w-full text-left p-3 rounded-xl border border-slate-200 hover:border-emerald-500 hover:bg-emerald-50/40 flex justify-between items-center transition gap-2";

    const locText = [row.city, row.country].filter(Boolean).join(" · ") || "위치 미기재";
    const fetchedDate = row.fetchedAt ? row.fetchedAt.slice(0, 10) : "-";
    const detailBadge = row.detailFetched
      ? `<span class="text-[11px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">상세완료</span>`
      : `<span class="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-800">상세대기</span>`;

    btn.innerHTML = `
      <div class="min-w-0">
        <div class="flex items-center gap-1.5">
          <span class="font-bold text-sm text-slate-800 truncate">${row.name || "이름 없음"}</span>
          ${detailBadge}
        </div>
        <div class="text-xs text-slate-500 truncate">${locText} · 검색어: ${row.keywordUsed || "-"} · 수집일: ${fetchedDate}</div>
      </div>
      <span class="text-xs font-bold text-emerald-700 shrink-0">상세/JSON 보기 →</span>
    `;
    btn.onclick = () => renderImportedDetail(row);
    importedListEl.appendChild(btn);
  });
}

function renderImportedDetail(row) {
  importedDetailCardEl.classList.remove("hidden");
  importedDetailTitleEl.textContent = row.name || "이름 없음";
  importedDetailMetaEl.textContent =
    `External ID: ${row.externalId || "-"} · 상세조회: ${row.detailFetched ? "완료" : "대기중"} · 위치: ${[row.city, row.country].filter(Boolean).join(", ") || "-"}`;

  const pars = Array.isArray(row.pars) ? row.pars : [];
  importedDetailParsEl.innerHTML = pars.length
    ? pars
        .map(
          (p, idx) =>
            `<span class="px-2 py-1 rounded bg-slate-100 border border-slate-200 text-xs font-semibold">${idx + 1}H: Par ${p}</span>`
        )
        .join("")
    : `<span class="text-xs text-slate-400">Par 정보 없음</span>`;

  importedRawJsonEl.textContent = JSON.stringify(row.detailData ?? row.rawData ?? row, null, 2);
  importedDetailCardEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

document.getElementById("refreshImportedBtn").onclick = loadImportedDataView;

document.getElementById("promoteImportedBtn").onclick = async () => {
  const currentId = importedDetailMetaEl.textContent.match(/External ID:\s*([^\s·]+)/)?.[1];
  if (!currentId) return;
  const rows = await loadImportedCourses();
  const target = rows.find((r) => String(r.externalId) === String(currentId));
  if (!target) return;

  await promoteImportedCourseToMaster(target);
  await loadCourses();
  alert(`"${target.name}"을(를) 필드 선택용 골프장 목록(courses)에 복제 등록했습니다.`);
};

function calcRoundTotals(round) {
  const holesObj = round.holes || {};
  const totalScore = Object.values(holesObj).reduce((s, h) => s + Number(h.score || 0), 0);
  const totalPar = Object.values(holesObj).reduce((s, h) => s + Number(h.par || 0), 0);
  const diff = totalScore - totalPar;
  const diffText = diff === 0 ? "E" : diff > 0 ? `+${diff}` : `${diff}`;
  return { totalScore, totalPar, diffText };
}

async function deleteRoundById(roundId, roundLabel) {
  if (!roundId) return;
  const ok = confirm(`"${roundLabel || "해당 라운드"}" 기록을 삭제하시겠습니까?`);
  if (!ok) return;

  await deleteDoc(doc(db, "rounds", roundId));
  if (selectedRoundForView?.id === roundId) {
    selectedRoundForView = null;
    editingRoundDraft = null;
    roundDetailCard.classList.add("hidden");
  }
  await loadRoundsHistory();
}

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
    const { totalScore, diffText } = calcRoundTotals(r);

    const card = document.createElement("div");
    card.className =
      "w-full p-3 rounded-xl border border-slate-200 hover:border-emerald-500 bg-white flex justify-between items-center transition gap-2";

    const selectBtn = document.createElement("button");
    selectBtn.type = "button";
    selectBtn.className = "flex-1 text-left min-w-0";
    selectBtn.innerHTML = `
      <div class="font-bold text-sm text-slate-800 truncate">${r.courseName || "골프장 미지정"}</div>
      <div class="text-xs text-slate-500 truncate">
        ${r.date || "-"}${r.tee ? ` · ${String(r.tee).toUpperCase()} TEE` : ""} · ${Object.keys(holesObj).length}홀 기록
      </div>
    `;
    selectBtn.onclick = () => {
      editingRoundDraft = null;
      renderRoundDetail(r, false);
    };

    const rightBox = document.createElement("div");
    rightBox.className = "flex items-center gap-2 shrink-0";
    rightBox.innerHTML = `
      <div class="text-right">
        <div class="font-extrabold text-base text-emerald-800">${totalScore}타</div>
        <div class="text-xs font-semibold text-slate-500">(${diffText})</div>
      </div>
    `;

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold hover:bg-rose-100";
    delBtn.textContent = "삭제";
    delBtn.onclick = (e) => {
      e.stopPropagation();
      deleteRoundById(r.id, `${r.date || ""} ${r.courseName || ""}`.trim());
    };

    rightBox.appendChild(delBtn);
    card.appendChild(selectBtn);
    card.appendChild(rightBox);
    roundsListContainer.appendChild(card);
  });
}

function renderRoundDetail(round, isEditMode = false) {
  selectedRoundForView = round;
  roundDetailCard.classList.remove("hidden");

  const { totalScore, diffText } = calcRoundTotals(round);
  document.getElementById("detailTitle").textContent = round.courseName || "골프장 미지정";
  document.getElementById("detailSub").textContent =
    `라운드 날짜: ${round.date || "-"}${round.tee ? ` · Tee: ${String(round.tee).toUpperCase()}` : ""}`;
  document.getElementById("detailTotalBadge").textContent = `총 ${totalScore}타 (${diffText})`;

  const editBtn = document.getElementById("editRoundBtn");
  const deleteDetailBtn = document.getElementById("deleteRoundDetailBtn");
  const container = document.getElementById("detailHolesContainer");
  container.innerHTML = "";

  deleteDetailBtn.onclick = () => {
    deleteRoundById(round.id, `${round.date || ""} ${round.courseName || ""}`.trim());
  };

  if (!isEditMode) {
    editBtn.textContent = "라운드 수정";
    editBtn.onclick = () => {
      editingRoundDraft = JSON.parse(JSON.stringify(round));
      editingRoundDraft.holes = editingRoundDraft.holes || {};
      renderRoundDetail(editingRoundDraft, true);
    };

    const holesObj = round.holes || {};
    for (let h = 1; h <= 18; h++) {
      const data = holesObj[h] || holesObj[String(h)];
      if (!data) continue;

      const rawShots =
        Array.isArray(data.shots) && data.shots.length > 0
          ? data.shots
          : [{ club: data.club || "-", rating: data.rating || "-", lie: "fairway" }];
      const timeline = computeShotsTimeline(rawShots);

      const shotSummary = timeline
        .map((s) => {
          const strokeNum = s.strokeNumber ?? s.startStroke;
          return `${strokeNum}타:${s.club}/${getLieLabel(s.lie)}(${s.rating})`;
        })
        .join(" · ");

      const teeMetaStr = [
        data.tee ? String(data.tee).toUpperCase() : "",
        data.length && data.length !== "-" ? data.length : "",
        data.handicap && data.handicap !== "HCP -" ? data.handicap : ""
      ]
        .filter(Boolean)
        .join(" · ");

      const row = document.createElement("div");
      row.className = "p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs";
      row.innerHTML = `
        <div class="flex justify-between font-bold text-slate-800 mb-1">
          <span>${h}번 홀 (Par ${data.par || 4})</span>
          <span class="text-emerald-800">${data.score}타 · ${data.on}온 ${data.putt}펏</span>
        </div>
        ${teeMetaStr ? `<div class="text-[11px] text-emerald-700 font-medium mb-1">${teeMetaStr}</div>` : ""}
        <div class="text-slate-600 leading-relaxed">${shotSummary}</div>
      `;
      container.appendChild(row);
    }
    return;
  }

  editBtn.textContent = "수정 취소";
  editBtn.onclick = () => {
    editingRoundDraft = null;
    renderRoundDetail(selectedRoundForView, false);
  };

  const metaEditor = document.createElement("div");
  metaEditor.className = "grid grid-cols-1 sm:grid-cols-2 gap-2 p-3 rounded-xl bg-amber-50/70 border border-amber-200 mb-3";
  metaEditor.innerHTML = `
    <div>
      <label class="block text-[11px] font-bold text-slate-600 mb-1">날짜</label>
      <input type="date" id="editRoundDateInput" value="${round.date || ""}" class="w-full p-2 border rounded-lg bg-white text-xs" />
    </div>
    <div>
      <label class="block text-[11px] font-bold text-slate-600 mb-1">골프장명</label>
      <input type="text" id="editRoundCourseInput" value="${round.courseName || ""}" class="w-full p-2 border rounded-lg bg-white text-xs" />
    </div>
  `;
  container.appendChild(metaEditor);

  for (let h = 1; h <= 18; h++) {
    const holeKey = round.holes[h] ? h : String(h);
    const data = round.holes[holeKey];
    if (!data) continue;

    const holeBox = document.createElement("div");
    holeBox.className = "p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-2";

    const currentOn = Number(data.on ?? 2);
    const currentPutt = Number(data.putt ?? 2);
    const currentPar = Number(data.par ?? 4);

    holeBox.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 font-bold text-slate-800">
        <span>${h}번 홀 (Par ${currentPar})</span>
        <div class="flex items-center gap-2">
          <label class="text-[11px] text-slate-600">온:
            <select data-edit-on="${holeKey}" class="ml-1 p-1 border rounded bg-white">
              ${[1, 2, 3, 4, 5, 6].map((v) => `<option value="${v}" ${currentOn === v ? "selected" : ""}>${v}온</option>`).join("")}
            </select>
          </label>
          <label class="text-[11px] text-slate-600">펏:
            <select data-edit-putt="${holeKey}" class="ml-1 p-1 border rounded bg-white">
              ${[0, 1, 2, 3, 4].map((v) => `<option value="${v}" ${currentPutt === v ? "selected" : ""}>${v}펏</option>`).join("")}
            </select>
          </label>
        </div>
      </div>
    `;

    const shotsList = Array.isArray(data.shots) && data.shots.length > 0
      ? data.shots
      : [{ club: data.club || "1W", rating: data.rating || "중", lie: "fairway" }];
    const timeline = computeShotsTimeline(shotsList);

    timeline.forEach((shot, sIdx) => {
      const sRow = document.createElement("div");
      sRow.className = "flex items-center gap-1.5";
      sRow.innerHTML = `
        <span class="text-[11px] font-bold text-slate-400 w-7">${shot.startStroke}타</span>
        <select data-edit-club="${holeKey}:${sIdx}" class="flex-1 p-1.5 border rounded bg-white text-xs">
          ${CLUB_OPTIONS.map((c) => `<option value="${c}" ${shot.club === c ? "selected" : ""}>${c}</option>`).join("")}
        </select>
        <select data-edit-lie="${holeKey}:${sIdx}" class="w-24 p-1.5 border rounded bg-white text-xs font-bold">
          ${LIE_OPTIONS.map((opt) => `<option value="${opt.value}" ${shot.lie === opt.value ? "selected" : ""}>${opt.label}</option>`).join("")}
        </select>
        <select data-edit-rating="${holeKey}:${sIdx}" class="w-16 p-1.5 border rounded bg-white text-xs font-bold">
          ${RATING_OPTIONS.map((r) => `<option value="${r}" ${shot.rating === r ? "selected" : ""}>${r}</option>`).join("")}
        </select>
      `;
      holeBox.appendChild(sRow);
    });

    container.appendChild(holeBox);
  }

  const saveBar = document.createElement("div");
  saveBar.className = "pt-2";
  saveBar.innerHTML = `
    <button type="button" id="saveEditedRoundBtn" class="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs">
      수정 내용 저장
    </button>
  `;
  container.appendChild(saveBar);

  document.getElementById("saveEditedRoundBtn").onclick = async () => {
    const nextDate = document.getElementById("editRoundDateInput").value || round.date;
    const nextCourseName = document.getElementById("editRoundCourseInput").value.trim() || round.courseName;
    const updatedHoles = JSON.parse(JSON.stringify(round.holes || {}));

    for (let h = 1; h <= 18; h++) {
      const holeKey = updatedHoles[h] ? h : String(h);
      const hData = updatedHoles[holeKey];
      if (!hData) continue;

      const onEl = container.querySelector(`[data-edit-on="${holeKey}"]`);
      const puttEl = container.querySelector(`[data-edit-putt="${holeKey}"]`);
      const nextOn = onEl ? Number(onEl.value) : Number(hData.on ?? 2);
      const nextPutt = puttEl ? Number(puttEl.value) : Number(hData.putt ?? 2);

      const existingShots = Array.isArray(hData.shots) && hData.shots.length > 0
        ? hData.shots
        : [{ club: hData.club || "1W", rating: hData.rating || "중", lie: "fairway" }];

      const rawNextShots = existingShots.map((s, idx) => {
        const cEl = container.querySelector(`[data-edit-club="${holeKey}:${idx}"]`);
        const lEl = container.querySelector(`[data-edit-lie="${holeKey}:${idx}"]`);
        const rEl = container.querySelector(`[data-edit-rating="${holeKey}:${idx}"]`);
        const lie = lEl ? lEl.value : normalizeLieValue(s);
        return {
          club: cEl ? cEl.value : s.club,
          lie,
          penalty: lie === "ob" || lie === "hazard" ? lie : "none",
          rating: rEl ? rEl.value : s.rating
        };
      });

      const timeline = computeShotsTimeline(rawNextShots);
      const nextShots = timeline.map((s) => ({
        strokeNumber: s.startStroke,
        club: s.club,
        rating: s.rating,
        lie: s.lie,
        penalty: s.penalty,
        penaltyStrokes: s.penaltyStrokes
      }));

      updatedHoles[holeKey] = {
        ...hData,
        on: nextOn,
        putt: nextPutt,
        score: nextOn + nextPutt,
        shots: nextShots,
        penaltyStrokes: nextShots.reduce((sum, s) => sum + s.penaltyStrokes, 0),
        club: nextShots[0]?.club || "",
        rating: nextShots[0]?.rating || ""
      };
    }

    const totalScore = Object.values(updatedHoles).reduce((s, h) => s + Number(h.score || 0), 0);
    const totalPar = Object.values(updatedHoles).reduce((s, h) => s + Number(h.par || 0), 0);

    const payload = {
      date: nextDate,
      courseName: nextCourseName,
      holes: updatedHoles,
      totalScore,
      totalPar,
      updatedAt: new Date().toISOString()
    };

    await setDoc(doc(db, "rounds", round.id), payload, { merge: true });
    editingRoundDraft = null;
    await loadRoundsHistory();
    renderRoundDetail({ ...round, ...payload }, false);
  };

  roundDetailCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

document.getElementById("refreshRoundsBtn").onclick = loadRoundsHistory;

export function initAdminView() {
  initParInputs();
  refreshQuotaBadge();
}