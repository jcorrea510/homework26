// Fixed configuration: the built-in courses and their colours, themes, default
// settings, and the Firebase project. Its only import is shared/schedule.js, which
// imports nothing, so anything can use it at load time.
import { NOTIFY_DEFAULTS } from '../../shared/schedule.js';

/* ------------------------------------------------------------------ *
 * Config
 * ------------------------------------------------------------------ */

export const CLASSES = ["English", "Physics", "Math", "Spanish", "Comp Sci", "Gov", "POE"];

export const SUBJECT_COLORS = {
  "English":  "#f0a742",
  "Physics":  "#3ecf8e",
  "Math":     "#f2708a",
  "Spanish":  "#a78bfa",
  "Comp Sci": "#5b8def",
  "Gov":      "#e0736a",
  "POE":      "#7ed0c4",
  "Custom":   "#c084fc"
};
// Courses added or renamed by the user get a stable colour picked from here.
export const PALETTE = ["#f0a742", "#3ecf8e", "#f2708a", "#a78bfa", "#5b8def", "#e0736a",
                 "#7ed0c4", "#c084fc", "#6ee7b7", "#fbbf24", "#60a5fa", "#fb7185"];

export const DEFAULT_MINUTES = 30;   // fallback only; the live default lives in settings

export const THEMES = [
  { id: 'midnight', name: 'Midnight', light: false },
  { id: 'ocean',    name: 'Ocean',    light: false },
  { id: 'forest',   name: 'Forest',   light: false },
  { id: 'plum',     name: 'Plum',     light: false },
  { id: 'daylight', name: 'Daylight', light: true  },
  { id: 'paper',    name: 'Paper',    light: true  }
];

export const DEFAULT_SETTINGS = {
  theme: 'midnight',
  defaultMinutes: 30,
  smartDurations: true,
  chime: true,
  autoAdd: true,
  showDurations: false,
  musicUrl: '',
  courseColors: {},
  pinned: false,
  focusSchedule: 'next',   // 'none' | 'next' | 'all'
  focusMusic: true,
  focusWorked: true,
  focusClock: false,
  lockTimer: false,        // start a Clock timer through Shortcuts (iPhone Live Activity)
  // Which schedule notifications to send, on every device (frozen; read it through
  // currentNotify() in schedule-engine.js, which fills in anything missing)
  notify: NOTIFY_DEFAULTS
};

export const firebaseConfig = {
  apiKey: "AIzaSyDP8bQoUZe2bsuaoDECPkgPGLjCSup9j9c",
  authDomain: "thelog26hw.firebaseapp.com",
  projectId: "thelog26hw",
  storageBucket: "thelog26hw.firebasestorage.app",
  messagingSenderId: "884261460141",
  appId: "1:884261460141:web:dd3cceeca0c330f257ce24"
};
// Data lives under artifacts/{appId}/users/{uid}/...; api/_fire.js uses the same id.
export const appId = 'default-app-id';
