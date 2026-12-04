import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore,
  enableIndexedDbPersistence
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDoS8qZozxQCb2Lvdhdry3fLb9gPAi6Dpw",
  authDomain: "mygolf-f42b0.firebaseapp.com",
  projectId: "mygolf-f42b0",
  storageBucket: "mygolf-f42b0.firebasestorage.app",
  messagingSenderId: "522303214038",
  appId: "1:522303214038:web:63a2954a08914c6c035477"
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);

// 필드 음영지역 대비 오프라인 캐싱
enableIndexedDbPersistence(db).catch((err) => console.warn("Persistence:", err.code));
