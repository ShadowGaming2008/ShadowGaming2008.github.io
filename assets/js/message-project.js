// The message database stays separate from the app's existing Firebase app.
// This module is not used by live chat until the migration is complete.
import { getApps, initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import { messageProjectConfig } from "./message-project-config.js";

const appName = "chatloop-messages";
let messageDb;

export function getMessageProjectDb() {
    if (!messageDb) {
        const app = getApps().find(existing => existing.name === appName)
            || initializeApp(messageProjectConfig, appName);
        messageDb = getFirestore(app);
    }
    return messageDb;
}
