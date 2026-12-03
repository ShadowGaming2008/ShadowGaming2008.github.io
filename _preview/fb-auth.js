const user={uid:'me',displayName:'Alex',email:'preview@example.test',photoURL:null,providerData:[]};
export const getAuth=app=>({app,currentUser:user});
export class GoogleAuthProvider { }
export const onAuthStateChanged=(auth,cb)=>{let live=true;queueMicrotask(()=>live&&cb(user));return()=>{live=false;};};
export const signInWithPopup=async()=>({user});
export const signOut=async()=>{};
export const createUserWithEmailAndPassword=async(auth,email)=>({user:{...user,email}});
export const signInWithEmailAndPassword=async(auth,email)=>({user:{...user,email}});
export const sendPasswordResetEmail=async()=>{};
export const updateProfile=async()=>{};
