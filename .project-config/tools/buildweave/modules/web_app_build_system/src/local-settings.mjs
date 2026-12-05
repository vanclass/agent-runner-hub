import t from"node:fs/promises";import r from"node:path";import{randomUUID as o}from"node:crypto"
;import{acquireLease as i,releaseLease as e}from"./lease.mjs";export async function localSettings(o){try{
const i=JSON.parse(await t.readFile(r.join(o,"settings.json"),"utf8"))
;if(!i||"object"!=typeof i||Array.isArray(i))throw new Error("local/settings.json must contain a settings object.")
;return i}catch(t){if("ENOENT"===t.code)return{};throw t}}export async function updateLocalSettings(a,n,s,l){
if(await t.mkdir(n,{recursive:!0
}),await t.realpath(n)!==r.resolve(n))throw new Error("Build settings require a plain tool-owned directory.")
;const c=await i(a,n,s,()=>{},"settings.lock"),w=r.join(n,"settings-"+o()+".next");try{const o=await localSettings(n)
;await l(o),s.throwIfAborted(),await t.writeFile(w,JSON.stringify(o,null,2)+"\n",{flag:"wx"}),s.throwIfAborted(),
await t.rename(w,r.join(n,"settings.json"))}finally{try{await t.rm(w,{force:!0})}finally{await e(c)}}}
