import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  query,
  orderBy,
  limit
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { db, GOLF_COURSE_API_KEY, DAILY_API_LIMIT } from "./firebase-init.js";

const API_BASE_URL = "https://api.golfcourseapi.com/v1";

const DEFAULT_KR_QUERIES = [
  "Korea",
  "South Korea",
  "Seoul",
  "Gyeonggi",
  "Yongin",
  "Goyang",
  "Suwon",
  "Incheon",
  "Gangwon",
  "Jeju",
  "Busan",
  "Daegu",
  "Daejeon",
  "Gwangju",
  "Chungnam",
  "Chungbuk",
  "Gyeongbuk",
  "Gyeongnam",
  "Jeonbuk",
  "Jeonnam"
];

function getTodayKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export async function getDailyQuotaStatus() {
  const today = getTodayKey();
  const quotaRef = doc(db, "ingestion_state", "daily_quota");
  const snap = await getDoc(quotaRef);

  if (!snap.exists()) {
    return { date: today, usedCount: 0, remaining: DAILY_API_LIMIT, dailyLimit: DAILY_API_LIMIT };
  }

  const data = snap.data();
  if (data.date !== today) {
    return { date: today, usedCount: 0, remaining: DAILY_API_LIMIT, dailyLimit: DAILY_API_LIMIT };
  }

  const usedCount = Number(data.usedCount || 0);
  const dailyLimit = Number(data.dailyLimit || DAILY_API_LIMIT);
  return {
    date: today,
    usedCount,
    remaining: Math.max(0, dailyLimit - usedCount),
    dailyLimit
  };
}

async function incrementQuotaUsage(addCount = 1) {
  const status = await getDailyQuotaStatus();
  const nextUsed = status.usedCount + addCount;
  await setDoc(
    doc(db, "ingestion_state", "daily_quota"),
    {
      date: status.date,
      usedCount: nextUsed,
      dailyLimit: status.dailyLimit,
      updatedAt: new Date().toISOString()
    },
    { merge: true }
  );
  return { ...status, usedCount: nextUsed, remaining: Math.max(0, status.dailyLimit - nextUsed) };
}

async function ensureSearchQueueInitialized(customKeyword = "") {
  const queueCol = collection(db, "ingestion_queries");
  const snap = await getDocs(queueCol);

  if (snap.empty) {
    for (let i = 0; i < DEFAULT_KR_QUERIES.length; i++) {
      const kw = DEFAULT_KR_QUERIES[i];
      await setDoc(doc(db, "ingestion_queries", encodeURIComponent(kw.toLowerCase())), {
        keyword: kw,
        order: i,
        status: "pending",
        updatedAt: new Date().toISOString()
      });
    }
  }

  if (customKeyword && customKeyword.trim()) {
    const kw = customKeyword.trim();
    const docId = encodeURIComponent(kw.toLowerCase());
    const existing = await getDoc(doc(db, "ingestion_queries", docId));
    if (!existing.exists()) {
      await setDoc(doc(db, "ingestion_queries", docId), {
        keyword: kw,
        order: -1,
        status: "pending",
        updatedAt: new Date().toISOString()
      });
    } else if (existing.data().status === "done") {
      await setDoc(
        doc(db, "ingestion_queries", docId),
        { status: "pending", updatedAt: new Date().toISOString() },
        { merge: true }
      );
    }
  }
}

async function pickNextPendingKeyword(customKeyword = "") {
  await ensureSearchQueueInitialized(customKeyword);
  const snap = await getDocs(collection(db, "ingestion_queries"));
  const items = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((item) => item.status !== "done")
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999));

  return items[0] || null;
}

export function isKoreanCourseItem(item) {
  if (!item || typeof item !== "object") return false;
  const country = String(item.location?.country || item.country || "").toLowerCase();
  if (
    country.includes("south korea") ||
    country.includes("republic of korea") ||
    country === "korea" ||
    country === "kr"
  ) {
    return true;
  }
  const combined = JSON.stringify(item).toLowerCase();
  return (
    combined.includes("south korea") ||
    combined.includes("republic of korea") ||
    /[가-힣]/.test(JSON.stringify(item))
  );
}

export function extractParsFromCourse(courseObj) {
  if (!courseObj || typeof courseObj !== "object") {
    return Array(18).fill(4);
  }

  if (Array.isArray(courseObj.holes) && courseObj.holes.length > 0) {
    const mapped = Array(18).fill(4);
    courseObj.holes.slice(0, 18).forEach((h, idx) => {
      const p = Number(h.par ?? h.Par);
      if ([3, 4, 5].includes(p)) {
        const holeIdx = Number.isInteger(Number(h.hole_number))
          ? Math.min(17, Math.max(0, Number(h.hole_number) - 1))
          : idx;
        mapped[holeIdx] = p;
      }
    });
    return mapped;
  }

  const teesSource = courseObj.tees;
  const candidateTees = Array.isArray(teesSource)
    ? teesSource
    : teesSource && typeof teesSource === "object"
    ? Object.values(teesSource).flat()
    : [];

  for (const tee of candidateTees) {
    if (tee && Array.isArray(tee.holes) && tee.holes.length > 0) {
      const mapped = Array(18).fill(4);
      tee.holes.slice(0, 18).forEach((h, idx) => {
        const p = Number(h.par ?? h.Par);
        if ([3, 4, 5].includes(p)) {
          mapped[idx] = p;
        }
      });
      return mapped;
    }
  }

  return Array(18).fill(4);
}

// 수동 수집 1배치 실행: 남은 일일 한도 내에서 신규 한국 코스 수집 및 저장
export async function runManualKoreanIngestion({ customKeyword = "", onProgress } = {}) {
  if (!GOLF_COURSE_API_KEY || GOLF_COURSE_API_KEY === "YOUR_GOLF_COURSE_API_KEY") {
    throw new Error("js/firebase-init.js에 GOLF_COURSE_API_KEY를 먼저 입력하세요.");
  }

  let quota = await getDailyQuotaStatus();
  if (quota.remaining <= 0) {
    return {
      stoppedByQuota: true,
      quota,
      keywordUsed: null,
      fetchedCount: 0,
      newKoreanSavedCount: 0,
      skippedDuplicateCount: 0,
      skippedNonKoreanCount: 0
    };
  }

  const nextQuery = await pickNextPendingKeyword(customKeyword);
  if (!nextQuery) {
    return {
      stoppedByQuota: false,
      noMoreKeywords: true,
      quota,
      keywordUsed: null,
      fetchedCount: 0,
      newKoreanSavedCount: 0,
      skippedDuplicateCount: 0,
      skippedNonKoreanCount: 0
    };
  }

  if (onProgress) {
    onProgress(`검색어 "${nextQuery.keyword}" 조회 중... (오늘 잔여 호출: ${quota.remaining}회)`);
  }

  const url = `${API_BASE_URL}/search?search_query=${encodeURIComponent(nextQuery.keyword)}`;
  const res = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${GOLF_COURSE_API_KEY}`,
      Accept: "application/json"
    }
  });

  // API 호출 1회 소모 기록
  quota = await incrementQuotaUsage(1);

  if (!res.ok) {
    throw new Error(`GolfCourseAPI 응답 오류: HTTP ${res.status}`);
  }

  const payload = await res.json();
  const rawList = Array.isArray(payload)
    ? payload
    : Array.isArray(payload.courses)
    ? payload.courses
    : Array.isArray(payload.data)
    ? payload.data
    : [];

  let newKoreanSavedCount = 0;
  let skippedDuplicateCount = 0;
  let skippedNonKoreanCount = 0;

  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    const extId = String(item.id ?? item.course_id ?? `${nextQuery.keyword}_${i}`);
    const seenDocId = `golfcourseapi_${extId}`;

    // 이미 수집한 코스 제외
    const seenSnap = await getDoc(doc(db, "ingestion_seen_courses", seenDocId));
    if (seenSnap.exists()) {
      skippedDuplicateCount++;
      continue;
    }

    // 한국 골프장 필터링
    if (!isKoreanCourseItem(item)) {
      skippedNonKoreanCount++;
      await setDoc(doc(db, "ingestion_seen_courses", seenDocId), {
        externalId: extId,
        isKorean: false,
        keywordUsed: nextQuery.keyword,
        seenAt: new Date().toISOString()
      });
      continue;
    }

    const name = item.course_name || item.club_name || item.name || `Korea Course ${extId}`;
    const country = item.location?.country || item.country || "South Korea";
    const city = item.location?.city || item.city || "";
    const pars = extractParsFromCourse(item);

    // 1) 원본 전체(rawData) 및 요약 정보 저장용 컬렉션
    await setDoc(doc(db, "imported_courses", seenDocId), {
      externalId: extId,
      name,
      country,
      city,
      pars,
      rawData: item,
      keywordUsed: nextQuery.keyword,
      fetchedAt: new Date().toISOString()
    });

    // 2) 필드 스코어 입력용 마스터 컬렉션에도 동일 externalId 기준으로 적재
    await setDoc(
      doc(db, "courses", seenDocId),
      {
        name,
        pars,
        country,
        city,
        externalSource: {
          provider: "golfcourseapi",
          externalId: extId
        },
        updatedAt: new Date().toISOString()
      },
      { merge: true }
    );

    // 3) 중복 수집 방지용 ID 기록
    await setDoc(doc(db, "ingestion_seen_courses", seenDocId), {
      externalId: extId,
      isKorean: true,
      name,
      keywordUsed: nextQuery.keyword,
      seenAt: new Date().toISOString()
    });

    newKoreanSavedCount++;
  }

  // 해당 검색어 큐 완료 처리
  await setDoc(
    doc(db, "ingestion_queries", nextQuery.id),
    {
      status: "done",
      lastFetchedCount: rawList.length,
      lastSavedKoreanCount: newKoreanSavedCount,
      completedAt: new Date().toISOString()
    },
    { merge: true }
  );

  return {
    stoppedByQuota: false,
    noMoreKeywords: false,
    quota,
    keywordUsed: nextQuery.keyword,
    fetchedCount: rawList.length,
    newKoreanSavedCount,
    skippedDuplicateCount,
    skippedNonKoreanCount
  };
}

export async function loadImportedCourses(maxCount = 200) {
  const q = query(collection(db, "imported_courses"), orderBy("fetchedAt", "desc"), limit(maxCount));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function promoteImportedCourseToMaster(importedDoc) {
  const pars = Array.isArray(importedDoc.pars) && importedDoc.pars.length === 18
    ? importedDoc.pars
    : Array(18).fill(4);

  return addDoc(collection(db, "courses"), {
    name: importedDoc.name,
    pars,
    country: importedDoc.country || "South Korea",
    city: importedDoc.city || "",
    externalSource: {
      provider: "golfcourseapi",
      externalId: importedDoc.externalId,
      promotedFrom: importedDoc.id
    },
    createdAt: new Date().toISOString()
  });
}
