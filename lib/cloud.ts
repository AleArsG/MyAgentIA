import { getApps, initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, type User } from "firebase/auth";
import { getDatabase, onValue, ref, set } from "firebase/database";
import type { CalendarEvent, CalendarState, StudySession } from "./types";

// Estos valores NEXT_PUBLIC_* son de identificación (no secretos): la protección real son las reglas de la base de datos.
const cfg = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  databaseURL: process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};
export const cloudEnabled = Boolean(cfg.apiKey && cfg.databaseURL && cfg.projectId);

function svc() {
  const app = getApps()[0] ?? initializeApp(cfg);
  return { auth: getAuth(app), db: getDatabase(app) };
}

/* ---------- Sesión ---------- */
export const watchAuth = (cb: (u: User | null) => void) => onAuthStateChanged(svc().auth, cb);
export const signIn = () => signInWithPopup(svc().auth, new GoogleAuthProvider());
export const logout = () => signOut(svc().auth);
export const getIdToken = async (): Promise<string | null> =>
  cloudEnabled ? (await svc().auth.currentUser?.getIdToken()) ?? null : null;

/* ---------- Normalización (Realtime Database elimina arrays vacíos y valores undefined) ---------- */
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const stable = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(stable)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable((v as Record<string, unknown>)[k])]))
  : v;
const fixEvent = (e: CalendarEvent): CalendarEvent => { const x = clone(e); if (x.type === "assessment") x.contents ??= []; return x; };
const fixSession = (s: StudySession): StudySession => { const x = clone(s); x.contentIds ??= []; return x; };
const byId = <T extends { id: string }>(a: T, b: T) => a.id.localeCompare(b.id);

/** Forma canónica para comparar el estado local con el remoto y evitar bucles de escritura. */
export const canon = (s: CalendarState) =>
  JSON.stringify(stable({ events: s.events.map(fixEvent).sort(byId), studySessions: s.studySessions.map(fixSession).sort(byId) }));

/* ---------- Datos: users/{uid}/events/{id} y users/{uid}/studySessions/{id} ---------- */
export function watchState(uid: string, cb: (s: CalendarState) => void, onError: () => void) {
  return onValue(ref(svc().db, `users/${uid}`), (snap) => {
    const v = snap.val() ?? {};
    cb({
      events: Object.values<CalendarEvent>(v.events ?? {}).map(fixEvent),
      studySessions: Object.values<StudySession>(v.studySessions ?? {}).map(fixSession),
    });
  }, onError);
}

export const saveState = (uid: string, s: CalendarState) =>
  set(ref(svc().db, `users/${uid}`), {
    events: Object.fromEntries(s.events.map((e) => [e.id, clone(e)])),
    studySessions: Object.fromEntries(s.studySessions.map((x) => [x.id, clone(x)])),
  });
