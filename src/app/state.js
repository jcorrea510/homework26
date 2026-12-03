// Shared mutable app state. Values that more than one module changes live on S;
// read and write them as S.name (an imported binding can't be reassigned).
// State that only one module uses stays private to that module, and a few values that
// one module owns and others only read are exported from their owner as plain `let`s
// (ES imports are live, so readers always see the current value): audioCtx (sound.js),
// ambMode (ambient.js), currentDrawerTab (drawer.js), focusOn (focus.js), mountedKey (music.js).
//
// Imports only from modules that import nothing themselves, so S is ready before any
// other module runs.
import { CLASSES, DEFAULT_SETTINGS } from './config.js';
import { defaultWeekStart } from './dates.js';
import { isNarrow } from './dom.js';

export const S = {
  /* --- Account and database ------------------------------------------ */
  db: null,                 // Firestore, set by initFirebase() in db.js
  auth: null,               // Firebase Auth, set by initFirebase() in db.js
  userId: null,             // signed-in user's uid (or the last-known one from the snapshot)

  /* --- Settings ------------------------------------------------------- */
  settings: { ...DEFAULT_SETTINGS },
  settingsCache: {},        // the settings document as last read from Firestore
  // The list actually shown in the planner. Loaded per account; falls back to
  // CLASSES until settings arrive.
  classList: [...CLASSES],
  themeIsLight: false,

  /* --- Live data from Firestore -------------------------------------- */
  tasksCache: {},
  scheduleMeta: { startAt: null, shiftMs: 0, breakStartedAt: null, completions: {} },
  historyCache: {},         // 'YYYY-MM-DD' -> { entries: { taskId: entry } }
  historyIndex: {},         // taskId -> actualMs, for the planned/actual badges
  todos: [],
  todoLastSaved: null,      // JSON of the to-dos as last saved, to skip echoes of our own writes
  // Whether each live listener has delivered its first snapshot since sign-in.
  tasksLoaded: false,
  settingsLoaded: false,
  scheduleLoaded: false,

  /* --- Week planner -------------------------------------------------- */
  weekStart: defaultWeekStart(),
  mobileDayIndex: null,     // day tab picked on the phone layout (null = automatic)
  mobileMode: isNarrow(),   // phone layout (decided at start, re-decided on resize)

  /* --- Render caches (set to null to force a full rebuild) ----------- */
  tonightSignature: null,
  scheduleSignature: null,

  /* --- Notifications and Live Activity ------------------------------- */
  pushReady: false,         // this device is subscribed and the server accepted it
  pushPlanSig: null,        // last plan sent to the server (null = send again)
  liveConnected: false,     // PushWard Live Activity connected for this account

  /* --- Mini player --------------------------------------------------- */
  miniDismissed: false,
  mediaEverPlayed: false,
};
