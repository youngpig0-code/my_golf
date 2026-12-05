import {
  collection,
  getDocs,
  doc,
  setDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { db } from "./firebase-init.js";

const CLUB_OPTIONS = ["1W", "3W/5W", "UT", "4I~5I", "6I~7I", "8I~9I", "PW/AW/SW", "PT"];
const RATING_OPTIONS = ["상", "중", "하"];
const TEE_OPTIONS = ["red", "white", "black"];

let courses = [];
let currentCourse = null;
let currentTee = "white";
let currentHole = 1;
let roundDocId = null;
let holesData = {};
let currentShots = [{ club: "1W", rating: "중" }];

const roundDateEl = document.getElementById("roundDate");
const courseSelectEl = document.getElementById("courseSelect");
const teeSelectEl = document.getElementById("teeSelect");
const holeNavEl = document.getElementById("holeNav");
const shotsContainerEl = document.getElementById("shotsContainer");
const holeLengthDisplayEl = document.getElementById("holeLengthDisplay");
const holeHandicapDisplayEl = document.getElementById("holeHandicapDisplay");

roundDateEl.value = new Date().toISOString().split("T")[0];

// 코스 문서(courses / imported_courses 병합 구조)에서 tees 목록 추출
function collectTeeObjects(course) {
  if (!course || typeof course !== "object") return [];
  const detail = course.detailData || course.rawData?.detail || course.rawData || course;
  const teesSource = detail?.tees ?? course?.tees;
  if (!teesSource) return [];

  if (Array.isArray(teesSource)) {
    return teesSource.filter((t) => t && typeof t === "object");
  }
  if (typeof teesSource === "object") {
    return Object.values(teesSource)
      .flat()
      .filter((t) => t && typeof t === "object");
  }
  return [];
}

// 선택된 tee('red' | 'white' | 'black')에 매칭되는 티 객체 찾기
function findMatchingTeeObj(course, teeName) {
  const target = String(teeName || "").toLowerCase();
  const list = collectTeeObjects(course);
  if (list.length === 0) return null;

  const exact = list.find((t) => {
    const label = String(t.tee_name || t.name || t.color || t.tee || "").toLowerCase();
    return label === target || label.includes(target);
  });
  return exact || null;
}

// 특정 홀(1~18)의 길이(yardage/meters)와 핸디캡(handicap) 조회
function getHoleTeeMeta(course, teeName, holeNum) {
  const teeObj = findMatchingTeeObj(course, teeName);
  const detail = course?.detailData || course?.rawData?.detail || course?.rawData || course;
  const holeList =
    (Array.isArray(teeObj?.holes) && teeObj.holes) ||
    (Array.isArray(detail?.holes) && detail.holes) ||
    [];

  const matchedHole =
    holeList.find((h) => Number(h.hole_number ?? h.hole ?? h.number) === Number(holeNum)) ||
    holeList[holeNum - 1] ||
    null;

  let lengthText = "-";
  if (matchedHole) {
    const yards = matchedHole.yardage ?? matchedHole.yards ?? matchedHole.length_yards;
    const meters = matchedHole.meters ?? matchedHole.meter ?? matchedHole.length_meters;
    if (yards != null && yards !== "") {
      lengthText = `${yards} yd`;
    } else if (meters != null && meters !== "") {
      lengthText = `${meters} m`;
    }
  } else if (teeObj) {
    const totalYards = teeObj.total_yards ?? teeObj.yardage;
    const totalMeters = teeObj.total_meters ?? teeObj.meters;
    if (totalYards != null && totalYards !== "") {
      lengthText = `${totalYards} yd (총장)`;
    } else if (totalMeters != null && totalMeters !== "") {
      lengthText = `${totalMeters} m (총장)`;
    }
  }

  const rawHcp =
    matchedHole?.handicap ??
    matchedHole?.hcp ??
    matchedHole?.handicap_index ??
    null;
  const handicapText = rawHcp != null && rawHcp !== "" ? `HCP ${rawHcp}` : "HCP -";

  return { lengthText, handicapText };
}

function updateHoleTeeInfoDisplay() {
  const { lengthText, handicapText } = getHoleTeeMeta(currentCourse, currentTee, currentHole);
  if (holeLengthDisplayEl) {
    holeLengthDisplayEl.textContent = lengthText;
  }
  if (holeHandicapDisplayEl) {
    holeHandicapDisplayEl.textContent = handicapText;
  }
}

export async function loadCourses() {
  const [masterSnap, importedSnap] = await Promise.all([
    getDocs(collection(db, "courses")),
    getDocs(collection(db, "imported_courses"))
  ]);

  const importedMap = new Map();
  importedSnap.docs.forEach((d) => {
    importedMap.set(d.id, d.data());
  });

  courses = masterSnap.docs.map((d) => {
    const masterData = d.data();
    const impData = importedMap.get(d.id) || {};
    return {
      id: d.id,
      ...masterData,
      detailData: masterData.detailData || impData.detailData || null,
      rawData: masterData.rawData || impData.rawData || null,
      tees: masterData.tees || impData.detailData?.tees || impData.rawData?.tees || null
    };
  });

  const prevVal = courseSelectEl.value;
  courseSelectEl.innerHTML =
    `<option value="">골프장 선택...</option>` +
    courses.map((c) => `<option value="${c.id}">${c.name}</option>`).join("");
  if (prevVal) courseSelectEl.value = prevVal;
}

function renderShots() {
  document.getElementById("shotCountText").textContent = currentShots.length;
  shotsContainerEl.innerHTML = "";

  currentShots.forEach((shot, idx) => {
    const row = document.createElement("div");
    row.className = "flex items-center gap-1.5 bg-slate-50 p-2 rounded-xl border border-slate-200";

    const clubSelect = document.createElement("select");
    clubSelect.className = "flex-1 p-2 border border-slate-300 rounded-lg bg-white text-sm font-medium";
    clubSelect.innerHTML = CLUB_OPTIONS.map(
      (c) => `<option value="${c}" ${shot.club === c ? "selected" : ""}>${c}</option>`
    ).join("");
    clubSelect.onchange = (e) => {
      currentShots[idx].club = e.target.value;
    };

    const ratingSelect = document.createElement("select");
    ratingSelect.className = "w-24 p-2 border border-slate-300 rounded-lg bg-white text-sm font-bold";
    ratingSelect.innerHTML = RATING_OPTIONS.map(
      (r) => `<option value="${r}" ${shot.rating === r ? "selected" : ""}>${r}</option>`
    ).join("");
    ratingSelect.onchange = (e) => {
      currentShots[idx].rating = e.target.value;
    };

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "px-2 py-1.5 text-xs font-bold text-rose-600 bg-rose-50 rounded-lg disabled:opacity-30";
    delBtn.textContent = "삭제";
    delBtn.disabled = currentShots.length <= 1;
    delBtn.onclick = () => {
      currentShots.splice(idx, 1);
      renderShots();
    };

    row.appendChild(
      Object.assign(document.createElement("span"), {
        className: "text-xs font-bold text-slate-400 w-6 text-center",
        textContent: `${idx + 1}타`
      })
    );
    row.appendChild(clubSelect);
    row.appendChild(ratingSelect);
    row.appendChild(delBtn);
    shotsContainerEl.appendChild(row);
  });
}

document.getElementById("addShotBtn").onclick = () => {
  const lastClub = currentShots[currentShots.length - 1]?.club || "6I~7I";
  currentShots.push({ club: lastClub, rating: "중" });
  renderShots();
};

function renderHoleNav() {
  const pars = currentCourse ? currentCourse.pars : Array(18).fill(4);
  holeNavEl.innerHTML = "";
  for (let i = 1; i <= 18; i++) {
    const saved = holesData[i];
    const isCurrent = i === currentHole;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `shrink-0 w-12 py-1.5 rounded-lg border text-center transition ${
      isCurrent
        ? "bg-emerald-700 text-white border-emerald-700 font-bold"
        : saved
        ? "bg-emerald-50 text-emerald-900 border-emerald-300"
        : "bg-slate-50 text-slate-600 border-slate-200"
    }`;
    btn.innerHTML = `
      <div class="text-xs">${i}H</div>
      <div class="text-[10px] opacity-80">P${pars[i - 1]}</div>
      <div class="text-xs font-bold mt-0.5">${saved ? saved.score : "-"}</div>
    `;
    btn.onclick = () => selectHole(i);
    holeNavEl.appendChild(btn);
  }
}

function selectHole(holeNum) {
  currentHole = holeNum;
  const par = currentCourse ? currentCourse.pars[holeNum - 1] : 4;
  document.getElementById("currentHoleTitle").textContent = `${holeNum} HOLE`;
  document.getElementById("currentHoleParBadge").textContent = `Par ${par}`;

  const saved = holesData[holeNum];
  if (saved) {
    currentShots =
      Array.isArray(saved.shots) && saved.shots.length > 0
        ? saved.shots.map((s) => ({ ...s }))
        : [{ club: saved.club || "1W", rating: saved.rating || "중" }];
    document.getElementById("onSelect").value = saved.on;
    document.getElementById("puttSelect").value = saved.putt;
  } else {
    currentShots = [{ club: par === 3 ? "6I~7I" : "1W", rating: "중" }];
    document.getElementById("onSelect").value = Math.max(1, par - 2);
    document.getElementById("puttSelect").value = 2;
  }

  renderShots();
  updateHoleTeeInfoDisplay();
  updateHoleScorePreview();
  renderHoleNav();
}

function updateHoleScorePreview() {
  const par = currentCourse ? currentCourse.pars[currentHole - 1] : 4;
  const on = Number(document.getElementById("onSelect").value);
  const putt = Number(document.getElementById("puttSelect").value);
  const score = on + putt;
  const diff = score - par;
  const diffText = diff === 0 ? "Par" : diff > 0 ? `+${diff}` : `${diff}`;
  document.getElementById("holeScoreDisplay").textContent = `${score}타 (${diffText})`;
}

function updateTotalSummary() {
  let totalScore = 0;
  let totalPar = 0;
  Object.values(holesData).forEach((h) => {
    totalScore += h.score;
    totalPar += h.par;
  });
  const diff = totalScore - totalPar;
  const diffStr = diff === 0 ? "E" : diff > 0 ? `+${diff}` : `${diff}`;
  document.getElementById("totalSummary").textContent = `총 ${totalScore}타 (${diffStr})`;
}

document.getElementById("saveHoleBtn").onclick = async () => {
  if (!currentCourse) {
    alert("먼저 상단에서 골프장을 선택해주세요.");
    return;
  }
  const par = currentCourse.pars[currentHole - 1];
  const on = Number(document.getElementById("onSelect").value);
  const putt = Number(document.getElementById("puttSelect").value);
  const score = on + putt;
  const shots = currentShots.map((s) => ({ club: s.club, rating: s.rating }));
  const { lengthText, handicapText } = getHoleTeeMeta(currentCourse, currentTee, currentHole);

  holesData[currentHole] = {
    par,
    tee: currentTee,
    length: lengthText,
    handicap: handicapText,
    shots,
    club: shots[0]?.club || "",
    rating: shots[0]?.rating || "",
    on,
    putt,
    score
  };
  updateTotalSummary();

  if (!roundDocId) {
    roundDocId = `${roundDateEl.value}_${currentCourse.id}_${currentTee}_${Date.now()}`;
  }

  const totalScore = Object.values(holesData).reduce((acc, h) => acc + (h.score || 0), 0);
  const totalPar = Object.values(holesData).reduce((acc, h) => acc + (h.par || 0), 0);

  const statusEl = document.getElementById("saveStatus");
  statusEl.textContent = "저장 중...";

  await setDoc(
    doc(db, "rounds", roundDocId),
    {
      date: roundDateEl.value,
      courseId: currentCourse.id,
      courseName: currentCourse.name,
      tee: currentTee,
      totalScore,
      totalPar,
      holes: holesData,
      updatedAt: new Date().toISOString()
    },
    { merge: true }
  );

  statusEl.textContent = `${currentHole}번 홀 저장 완료!`;
  setTimeout(() => (statusEl.textContent = ""), 1500);

  if (currentHole < 18) selectHole(currentHole + 1);
  else renderHoleNav();
};

document.getElementById("onSelect").onchange = updateHoleScorePreview;
document.getElementById("puttSelect").onchange = updateHoleScorePreview;

if (teeSelectEl) {
  teeSelectEl.value = TEE_OPTIONS.includes(currentTee) ? currentTee : "white";
  teeSelectEl.onchange = (e) => {
    currentTee = e.target.value || "white";
    updateHoleTeeInfoDisplay();
  };
}

courseSelectEl.onchange = (e) => {
  currentCourse = courses.find((c) => c.id === e.target.value) || null;
  holesData = {};
  roundDocId = null;
  selectHole(1);
  updateTotalSummary();
};

export function initFieldView() {
  loadCourses();
  renderHoleNav();
  renderShots();
  updateHoleTeeInfoDisplay();
  updateHoleScorePreview();
}
