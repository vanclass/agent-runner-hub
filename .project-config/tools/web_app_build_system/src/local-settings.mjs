import t from"node:fs/promises";import o from"node:path";import{randomUUID as r}from"node:crypto"
;import{withBuildOwnership as n}from"./ownership.mjs";export async function localSettings(r){try{
const n=JSON.parse(await t.readFile(o.join(r,"settings.json"),"utf8"))
;if(!n||"object"!=typeof n||Array.isArray(n))throw new Error("local/settings.json must contain a settings object.")
;return n}catch(t){if("ENOENT"===t.code)return{};throw t}}export async function updateLocalSettings(e,i,a,s){
return n(e,o.join(e,".project-config/managed/web-app-launch/cache"),a,()=>{},async()=>{const n=await localSettings(i)
;await s(n),a.throwIfAborted(),await t.mkdir(i,{recursive:!0});const e=o.join(i,"settings-"+r()+".next");try{
await t.writeFile(e,JSON.stringify(n,null,2)+"\n",{flag:"wx"}),a.throwIfAborted(),
await t.rename(e,o.join(i,"settings.json"))}finally{await t.rm(e,{force:!0})}},!0)}
