import {
  collection,
  getDocs,
  doc,
  setDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { db } from "./firebase-init.js";

const CLUB_OPTIONS = ["1W", "3W/5W", "UT", "4I~5I", "6I~7I", "8I~9I", "PW/AW/SW", "PT"];
const RATING_OPTIONS = ["상", "중", "하"];
const LIE_OPTIONS = [
  { value: "fairway", label: "Fairway", extra: 0 },
  { value: "rough", label: "Rough", extra: 0 },
  { value: "bunker", label: "Bunker", extra: 0 },
  { value: "ob", label: "OB", extra: 2 },
  { value: "hazard", label: "Hazard", extra: 1 }
];
const DEFAULT_TEE_NAMES = ["White", "Red", "Blue"];

let courses = [];
let currentCourse = null;
let availableTees = [];
let currentTeeName = "White";
let currentHole = 1;
let roundDocId = null;
let holesData = {};
let currentShots = [{ club: "1W", rating: "중", lie: "fairway" }];

const roundDateEl = document.getElementById("roundDate");
const courseSelectEl = document.getElementById("courseSelect");
const teeSelectEl = document.getElementById("teeSelect");
const holeNavEl = document.getElementById("holeNav");
const shotsContainerEl = document.getElementById("shotsContainer");
const holeLengthDisplayEl = document.getElementById("holeLengthDisplay");
const holeHandicapDisplayEl = document.getElementById("holeHandicapDisplay");

roundDateEl.value = new Date().toISOString().split("T")[0];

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

// 각 샷의 시작 타수와 벌타 포함 총 소모 타수 계산
function computeShotsTimeline(shots) {
  let strokeCursor = 1;
  return shots.map((shot) => {
    const lie = normalizeLieValue(shot);
    const startStroke = strokeCursor;
    const extra = getLieExtra(lie);
    const consumed = 1 + extra;
    strokeCursor += consumed;
    return {
      ...shot,
      lie,
      penalty: lie === "ob" || lie === "hazard" ? lie : "none",
      startStroke,
      consumed,
      nextStroke: strokeCursor
    };
  });
}

function extractTeesList(course) {
  if (!course || typeof course !== "object") return [];
  const detail = course.detailData || course.rawData?.detail || course.rawData || course;
  const teesSource = detail?.tees ?? course?.tees;
  if (!teesSource || typeof teesSource !== "object") return [];

  const result = [];
  ["male", "female"].forEach((gender) => {
    const arr = teesSource[gender];
    if (Array.isArray(arr)) {
      arr.forEach((t) => {
        if (t && typeof t === "object" && t.tee_name) {
          result.push({
            name: String(t.tee_name),
            gender,
            obj: t
          });
        }
      });
    }
  });

  if (result.length === 0 && Array.isArray(teesSource)) {
    teesSource.forEach((t) => {
      if (t && typeof t === "object" && t.tee_name) {
        result.push({
          name: String(t.tee_name),
          gender: "",
          obj: t
        });
      }
    });
  }

  return result;
}

function getActiveTeeObj() {
  return availableTees.find((t) => t.name === currentTeeName)?.obj || null;
}

function getActivePars() {
  const teeObj = getActiveTeeObj();
  if (teeObj && Array.isArray(teeObj.holes) && teeObj.holes.length > 0) {
    const mapped = Array(18).fill(4);
    teeObj.holes.slice(0, 18).forEach((h, idx) => {
      const p = Number(h.par);
      if ([3, 4, 5].includes(p)) mapped[idx] = p;
    });
    return mapped;
  }
  return Array.isArray(currentCourse?.pars) && currentCourse.pars.length === 18
    ? currentCourse.pars
    : Array(18).fill(4);
}

function getHoleTeeMeta(holeNum) {
  const teeObj = getActiveTeeObj();
  const holeList = Array.isArray(teeObj?.holes) ? teeObj.holes : [];
  const matchedHole = holeList[holeNum - 1] || null;

  let lengthText = "-";
  if (matchedHole && matchedHole.meters != null && matchedHole.meters !== "") {
    lengthText = `${matchedHole.meters}m`;
  } else if (teeObj && teeObj.total_meters != null && teeObj.total_meters !== "") {
    lengthText = `${teeObj.total_meters}m (총장)`;
  }

  const rawHcp = matchedHole?.handicap;
  const handicapText = rawHcp != null && rawHcp !== "" ? `HCP ${rawHcp}` : "HCP -";

  return { lengthText, handicapText };
}

function rebuildTeeDropdown(course) {
  availableTees = extractTeesList(course);
  if (!teeSelectEl) return;

  if (availableTees.length > 0) {
    teeSelectEl.innerHTML = availableTees
      .map((t) => `<option value="${t.name}">${t.name}</option>`)
      .join("");
    const preferred =
      availableTees.find((t) => t.name.toLowerCase() === "white") || availableTees[0];
    currentTeeName = preferred.name;
    teeSelectEl.value = currentTeeName;
  } else {
    teeSelectEl.innerHTML = DEFAULT_TEE_NAMES
      .map((name) => `<option value="${name}">${name}</option>`)
      .join("");
    currentTeeName = "White";
    teeSelectEl.value = currentTeeName;
  }
}

function updateHoleTeeInfoDisplay() {
  const { lengthText, handicapText } = getHoleTeeMeta(currentHole);
  if (holeLengthDisplayEl) holeLengthDisplayEl.textContent = lengthText;
  if (holeHandicapDisplayEl) holeHandicapDisplayEl.textContent = handicapText;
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
  const timeline = computeShotsTimeline(currentShots);
  const totalShotStrokes = timeline.reduce((sum, item) => sum + item.consumed, 0);
  document.getElementById("shotCountText").textContent = totalShotStrokes;
  shotsContainerEl.innerHTML = "";

  timeline.forEach((shot, idx) => {
    const isPenalty = shot.lie === "ob" || shot.lie === "hazard";
    const row = document.createElement("div");
    row.className = `flex items-center gap-1 p-1.5 rounded-xl border ${
      shot.lie === "ob"
        ? "bg-rose-50/80 border-rose-200"
        : shot.lie === "hazard"
        ? "bg-amber-50/80 border-amber-200"
        : "bg-slate-50 border-slate-200"
    }`;

    const strokeBadge = document.createElement("span");
    strokeBadge.className = `text-xs font-extrabold w-7 text-center shrink-0 ${
      isPenalty ? "text-rose-700" : "text-slate-500"
    }`;
    strokeBadge.textContent = `${shot.startStroke}타`;

    const clubSelect = document.createElement("select");
    clubSelect.className = "flex-1 min-w-0 p-1.5 border border-slate-300 rounded-lg bg-white text-xs font-medium";
    clubSelect.innerHTML = CLUB_OPTIONS.map(
      (c) => `<option value="${c}" ${shot.club === c ? "selected" : ""}>${c}</option>`
    ).join("");
    clubSelect.onchange = (e) => {
      currentShots[idx].club = e.target.value;
    };

    const lieSelect = document.createElement("select");
    lieSelect.className = `w-20 p-1.5 border rounded-lg text-xs font-bold shrink-0 ${
      shot.lie === "ob"
        ? "bg-rose-100 border-rose-300 text-rose-800"
        : shot.lie === "hazard"
        ? "bg-amber-100 border-amber-300 text-amber-900"
        : "bg-white border-slate-300 text-slate-700"
    }`;
    lieSelect.innerHTML = LIE_OPTIONS.map(
      (opt) => `<option value="${opt.value}" ${shot.lie === opt.value ? "selected" : ""}>${opt.label}</option>`
    ).join("");
    lieSelect.onchange = (e) => {
      currentShots[idx].lie = e.target.value;
      currentShots[idx].penalty = e.target.value === "ob" || e.target.value === "hazard" ? e.target.value : "none";
      renderShots();
    };

    const ratingSelect = document.createElement("select");
    ratingSelect.className = "w-12 p-1.5 border border-slate-300 rounded-lg bg-white text-xs font-bold shrink-0";
    ratingSelect.innerHTML = RATING_OPTIONS.map(
      (r) => `<option value="${r}" ${shot.rating === r ? "selected" : ""}>${r}</option>`
    ).join("");
    ratingSelect.onchange = (e) => {
      currentShots[idx].rating = e.target.value;
    };

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "px-1.5 py-1 text-xs font-bold text-rose-600 bg-rose-50 rounded-lg disabled:opacity-30 shrink-0";
    delBtn.textContent = "삭제";
    delBtn.disabled = currentShots.length <= 1;
    delBtn.onclick = () => {
      currentShots.splice(idx, 1);
      renderShots();
    };

    row.appendChild(strokeBadge);
    row.appendChild(clubSelect);
    row.appendChild(lieSelect);
    row.appendChild(ratingSelect);
    row.appendChild(delBtn);
    shotsContainerEl.appendChild(row);
  });
}

document.getElementById("addShotBtn").onclick = () => {
  const lastShot = currentShots[currentShots.length - 1];
  const lastLie = normalizeLieValue(lastShot);
  const nextClub = lastLie === "ob" ? (lastShot?.club || "1W") : (lastShot?.club || "6I~7I");
  currentShots.push({ club: nextClub, rating: "중", lie: "fairway", penalty: "none" });
  renderShots();
};

function renderHoleNav() {
  const pars = getActivePars();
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
  const pars = getActivePars();
  const par = pars[holeNum - 1] ?? 4;
  document.getElementById("currentHoleTitle").textContent = `${holeNum} HOLE`;
  document.getElementById("currentHoleParBadge").textContent = `Par ${par}`;

  const saved = holesData[holeNum];
  if (saved) {
    currentShots =
      Array.isArray(saved.shots) && saved.shots.length > 0
        ? saved.shots.map((s) => {
            const lie = normalizeLieValue(s);
            return {
              club: s.club || "1W",
              rating: s.rating || "중",
              lie,
              penalty: lie === "ob" || lie === "hazard" ? lie : "none"
            };
          })
        : [{ club: saved.club || "1W", rating: saved.rating || "중", lie: "fairway", penalty: "none" }];
    document.getElementById("onSelect").value = saved.on;
    document.getElementById("puttSelect").value = saved.putt;
  } else {
    currentShots = [{ club: par === 3 ? "6I~7I" : "1W", rating: "중", lie: "fairway", penalty: "none" }];
    document.getElementById("onSelect").value = Math.max(1, par - 2);
    document.getElementById("puttSelect").value = 2;
  }

  renderShots();
  updateHoleTeeInfoDisplay();
  updateHoleScorePreview();
  renderHoleNav();
}

function updateHoleScorePreview() {
  const pars = getActivePars();
  const par = pars[currentHole - 1] ?? 4;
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
  const pars = getActivePars();
  const par = pars[currentHole - 1] ?? 4;
  const on = Number(document.getElementById("onSelect").value);
  const putt = Number(document.getElementById("puttSelect").value);
  const score = on + putt;

  const timeline = computeShotsTimeline(currentShots);
  const shots = timeline.map((s) => ({
    strokeNumber: s.startStroke,
    club: s.club,
    rating: s.rating,
    lie: s.lie,
    penalty: s.penalty,
    penaltyStrokes: getLieExtra(s.lie)
  }));
  const penaltyStrokesTotal = shots.reduce((sum, s) => sum + s.penaltyStrokes, 0);
  const { lengthText, handicapText } = getHoleTeeMeta(currentHole);

  holesData[currentHole] = {
    par,
    tee: currentTeeName,
    length: lengthText,
    handicap: handicapText,
    shots,
    penaltyStrokes: penaltyStrokesTotal,
    club: shots[0]?.club || "",
    rating: shots[0]?.rating || "",
    on,
    putt,
    score
  };
  updateTotalSummary();

  if (!roundDocId) {
    roundDocId = `${roundDateEl.value}_${currentCourse.id}_${currentTeeName}_${Date.now()}`;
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
      tee: currentTeeName,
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
  teeSelectEl.onchange = (e) => {
    currentTeeName = e.target.value || "White";
    selectHole(currentHole);
  };
}

courseSelectEl.onchange = (e) => {
  currentCourse = courses.find((c) => c.id === e.target.value) || null;
  holesData = {};
  roundDocId = null;
  rebuildTeeDropdown(currentCourse);
  selectHole(1);
  updateTotalSummary();
};

export function initFieldView() {
  loadCourses();
  rebuildTeeDropdown(null);
  renderHoleNav();
  renderShots();
  updateHoleTeeInfoDisplay();
  updateHoleScorePreview();
}