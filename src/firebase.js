// The parts of Firebase the app uses, bundled into one file served by the app itself
// (npm run assets). Same version the app used to load from gstatic.com.
export { initializeApp } from 'firebase/app';
export { getAuth, onAuthStateChanged, signOut, createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
// Offline: initializeFirestore and the caches keep the data and queued writes on the device
// (db.js picks the cache).
export {
  getFirestore, doc, setDoc, onSnapshot, collection, deleteDoc, writeBatch,
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache, waitForPendingWrites,
} from 'firebase/firestore';
