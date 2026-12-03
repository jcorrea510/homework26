// The parts of Firebase the app uses, bundled into one file served by the app itself
// (npm run assets). Same version the app used to load from gstatic.com.
export { initializeApp } from 'firebase/app';
export { getAuth, onAuthStateChanged, signOut, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
export {
  getFirestore, doc, setDoc, onSnapshot, collection, deleteDoc, writeBatch,
  // Offline: keep the data and queued writes on the device (db.js picks the cache).
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache, waitForPendingWrites,
} from 'firebase/firestore';
