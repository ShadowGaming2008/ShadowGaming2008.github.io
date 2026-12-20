// Shared Firebase setup for the Game Hub app shell and its activities.
// Same project as before, so existing accounts, servers, DMs and stats carry over.
import { createMessageStore } from './message-store.js';
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import {
    getFirestore, doc, setDoc, getDoc, updateDoc, onSnapshot, collection, addDoc,
    query, orderBy, serverTimestamp, getDocs, deleteDoc, where, limit, limitToLast,
    endBefore, writeBatch, Timestamp, runTransaction, deleteField, arrayUnion, arrayRemove, getCountFromServer
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import {
    getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signOut,
    createUserWithEmailAndPassword, signInWithEmailAndPassword, sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import {
    getDatabase, ref, set, update, push, onDisconnect, onValue, remove, get,
    serverTimestamp as rtdbNow, query as rtdbQuery, orderByChild, limitToLast as rtdbLimitToLast
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-database.js";

export const firebaseConfig = {
    apiKey: "AIzaSyDTIz9LcVxLwJ4l5keMeSSAoCh2oTSWg9E",
    authDomain: "dutch-card-game-60d1c.firebaseapp.com",
    projectId: "dutch-card-game-60d1c",
    storageBucket: "dutch-card-game-60d1c.firebasestorage.app",
    messagingSenderId: "91699670709",
    appId: "1:91699670709:web:230f57e39f8f55128398fc",
    databaseURL: "https://dutch-card-game-60d1c-default-rtdb.europe-west1.firebasedatabase.app"
};

export const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
// Keep messages on the original database until the migration is ready.
export const messageStore = createMessageStore({ database: db, collection });
export const auth = getAuth(app);
export const rtdb = getDatabase(app);
export const googleProvider = new GoogleAuthProvider();

export {
    doc, setDoc, getDoc, updateDoc, onSnapshot, collection, addDoc, query, orderBy,
    serverTimestamp, getDocs, deleteDoc, where, limit, limitToLast, endBefore, writeBatch,
    Timestamp, runTransaction, deleteField, arrayUnion, arrayRemove, getCountFromServer,
    onAuthStateChanged, signInWithPopup, signOut, createUserWithEmailAndPassword,
    signInWithEmailAndPassword, sendPasswordResetEmail,
    ref, set, update, push, onDisconnect, onValue, remove, get, rtdbNow, rtdbQuery,
    orderByChild, rtdbLimitToLast
};
