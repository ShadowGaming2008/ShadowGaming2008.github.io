// Tiny, page-local Firestore stand-in for the offline preview pages.
const docs = new Map();
const listeners = new Set();
let autoId = 0;
const copy = v => v instanceof Timestamp ? new Timestamp(v.seconds, v.nanoseconds) : Array.isArray(v) ? v.map(copy) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copy(x)])) : v;
const pathOf = parts => parts.flat().filter(x => x != null && x !== '').join('/');
export class Timestamp {
 valueOf() { return this.toMillis(); }
  constructor(seconds = Math.floor(Date.now()/1000), nanoseconds = 0) { this.seconds = seconds; this.nanoseconds = nanoseconds; }
  toMillis() { return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6); }
  toDate() { return new Date(this.toMillis()); }
  static now() { return fromMillis(Date.now()); }
  static fromMillis(ms) { return fromMillis(ms); }
  static fromDate(d) { return fromMillis(d.getTime()); }
}
const fromMillis = ms => new Timestamp(Math.floor(ms/1000), (ms%1000)*1e6);
const resolve = v => v === SERVER_TIME ? Timestamp.now() : Array.isArray(v) ? v.map(resolve) : v && typeof v === 'object' && !(v instanceof Timestamp) && !v.__op ? Object.fromEntries(Object.entries(v).map(([k,x])=>[k,resolve(x)])) : v;
const SERVER_TIME = {__op:'serverTimestamp'};
const DELETED = {__op:'deleteField'};
const fieldVal = (d, field) => field.split('.').reduce((v,k)=>v?.[k], d);
function applyMerge(old, values, merge = false) {
  const out = merge ? copy(old || {}) : {};
  for (const [key, raw] of Object.entries(values || {})) {
    const parts = key.split('.'); let at = out;
    for (const p of parts.slice(0,-1)) at = at[p] ||= {};
    const k = parts.at(-1), val = resolve(raw);
    if (val === DELETED) { delete at[k]; continue; }
    if (val?.__op === 'arrayUnion' || val?.__op === 'arrayRemove') {
      const arr = Array.isArray(at[k]) ? at[k] : [];
      at[k] = val.__op === 'arrayUnion' ? [...arr, ...val.items.filter(x=>!arr.some(y=>JSON.stringify(y)===JSON.stringify(x)))].map(copy) : arr.filter(x=>!val.items.some(y=>JSON.stringify(y)===JSON.stringify(x)));
    } else if (merge && val && typeof val === 'object' && !Array.isArray(val) && !(val instanceof Timestamp)) at[k] = applyMerge(at[k] || {}, val, true);
    else at[k] = copy(val);
  }
  return out;
}
export const initializeApp = config => ({config});
export const getFirestore = app => ({app});
export const doc = (...args) => { const path = pathOf(args.slice(1)); return {type:'doc', path, id:path.split('/').at(-1), firestore:args[0]}; };
export const collection = (...args) => ({type:'collection', path:pathOf(args.slice(1)), firestore:args[0]});
export const query = (ref, ...constraints) => ({...ref, constraints:[...(ref.constraints||[]), ...constraints]});
export const where = (field, op, value) => ({kind:'where',field,op,value});
export const orderBy = (field, direction='asc') => ({kind:'orderBy',field,direction});
export const limit = n => ({kind:'limit',n});
export const limitToLast = n => ({kind:'limitToLast',n});
export const endBefore = value => ({kind:'endBefore',value});
export const serverTimestamp = () => SERVER_TIME;
export const deleteField = () => DELETED;
export const arrayUnion = (...items) => ({__op:'arrayUnion',items});
export const arrayRemove = (...items) => ({__op:'arrayRemove',items});
class DocSnap {
 constructor(ref, data) { this.ref=ref; this.id=ref.id; this._data=data; this.exists=()=>data !== undefined; }
 data() { return this._data === undefined ? undefined : copy(this._data); }
 get(field) { return copy(fieldVal(this._data,field)); }
}
class QuerySnap {
 constructor(docs, previous=[]) { this.docs=docs; this.size=docs.length; this.empty=!docs.length; this.metadata={hasPendingWrites:false,fromCache:true}; this.forEach=fn=>docs.forEach(fn); this.docChanges=()=>docs.map((d,i)=>({type:previous.includes(d.id)?'modified':'added',doc:d,oldIndex:-1,newIndex:i})).concat(previous.filter(id=>!docs.some(d=>d.id===id)).map(id=>({type:'removed',doc:new DocSnap({id},undefined),oldIndex:0,newIndex:-1}))); }
}
function matching(q) {
 const base=q.path.replace(/\/$/,'')+'/', depth=base.split('/').filter(Boolean).length+1;
 let rows=[...docs].filter(([p])=>p.startsWith(base)&&p.split('/').filter(Boolean).length===depth).map(([p,d])=>[p,d]);
 const cs=q.constraints||[];
 for(const c of cs) if(c.kind==='where') rows=rows.filter(([,d])=>{const a=fieldVal(d,c.field), b=c.value; switch(c.op){case '==':return a===b;case '!=':return a!==b;case '>':return a>b;case '>=':return a>=b;case '<':return a<b;case '<=':return a<=b;case 'array-contains':return Array.isArray(a)&&a.includes(b);case 'in':return b?.includes(a);default:return true;}});
 const ord=cs.filter(c=>c.kind==='orderBy');
 if(ord.length) rows.sort((a,b)=>{for(const c of ord){const x=fieldVal(a[1],c.field), y=fieldVal(b[1],c.field);const n=x instanceof Timestamp?x.toMillis():x, m=y instanceof Timestamp?y.toMillis():y;const z=n==null? (m==null?0:-1):m==null?1:n<m?-1:n>m?1:0;if(z)return c.direction==='desc'?-z:z;}return a[0].localeCompare(b[0]);});
 for(const c of cs) if(c.kind==='limitToLast') rows=rows.slice(-Math.max(0,c.n)); else if(c.kind==='limit') rows=rows.slice(0,Math.max(0,c.n));
 return rows.map(([p,d])=>new DocSnap({type:'doc',path:p,id:p.split('/').at(-1)},d));
}
function fire(l) { queueMicrotask(()=>{ if(!listeners.has(l))return; const q=l.ref.type==='doc'?[new DocSnap(l.ref,docs.get(l.ref.path))]:matching(l.ref); const snap=l.ref.type==='doc'?q[0]:new QuerySnap(q,l.previous||[]); if(l.ref.type!=='doc') l.previous=q.map(d=>d.id); try{l.next(snap);}catch(e){console.warn('preview snapshot callback',e);} }); }
function changed() { listeners.forEach(fire); }
export function onSnapshot(ref, next, error) { const l={ref,next,error,previous:[]};listeners.add(l);fire(l);return()=>listeners.delete(l); }
export async function getDoc(ref) { return new DocSnap(ref,docs.get(ref.path)); }
export async function getCountFromServer(ref) { const n=matching(ref).length;return {data:()=>({count:n})}; }
export async function getDocs(ref) { const d=matching(ref);return new QuerySnap(d); }
export async function setDoc(ref, data, options={}) { docs.set(ref.path,applyMerge(docs.get(ref.path),data,!!options.merge));changed(); }
export async function updateDoc(ref, data) { if(!docs.has(ref.path))throw new Error('document does not exist'); docs.set(ref.path,applyMerge(docs.get(ref.path),data,true));changed(); }
export async function deleteDoc(ref) { docs.delete(ref.path);changed(); }
export async function addDoc(ref, data) { const r={type:'doc',path:`${ref.path}/preview${++autoId}`,id:`preview${autoId}`};await setDoc(r,data);return r; }
export async function runTransaction(db, fn) { const tx={get:getDoc,set:(r,d,o)=>{tx.ops.push(()=>setDoc(r,d,o));},update:(r,d)=>tx.ops.push(()=>updateDoc(r,d)),delete:r=>tx.ops.push(()=>deleteDoc(r)),ops:[]};const result=await fn(tx);for(const op of tx.ops)await op();return result; }
export function writeBatch(db) { const ops=[];return {set:(r,d,o)=>{ops.push(()=>setDoc(r,d,o));return this;},update:(r,d)=>{ops.push(()=>updateDoc(r,d));return this;},delete:r=>{ops.push(()=>deleteDoc(r));return this;},commit:async()=>{for(const op of ops)await op();}}; }
export function __seed(path,data) { docs.set(path,applyMerge(undefined,data)); changed(); }
export function __clear() { docs.clear(); }
