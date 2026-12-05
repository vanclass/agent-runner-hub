import e from"node:fs/promises";import r from"node:path";import i from"node:os"
;import{createHash as t,randomUUID as a}from"node:crypto";import{inflateRawSync as n}from"node:zlib"
;import{command as o}from"./process.mjs";const s={
url:"https://github.com/tauri-apps/binary-releases/releases/download/nsis-3.11/nsis-3.11.zip",
sha256:"c7d27f780ddb6cffb4730138cd1591e841f4b7edb155856901cdf5f214394fa1"},c={
url:"https://github.com/tauri-apps/nsis-tauri-utils/releases/download/nsis_tauri_utils-v0.5.3/nsis_tauri_utils.dll",
sha256:"5ba143b5db4a87d32d6e7802e033330aae56cbceabe0d1e3ba41948385ad4709"
},d="Plugins/x86-unicode/additional/nsis_tauri_utils.dll",l=["makensis.exe","Bin/makensis.exe","Stubs/lzma-x86-unicode","Stubs/lzma_solid-x86-unicode",d,"Include/MUI2.nsh","Include/FileFunc.nsh","Include/x64.nsh","Include/nsDialogs.nsh","Include/WinMessages.nsh","Include/Win/COM.nsh","Include/Win/Propkey.nsh","Include/Win/RestartManager.nsh"],w=e=>t("sha256").update(e).digest("hex")
;function u(e){let r=-1;for(let i=e.length-22;i>=Math.max(0,e.length-65557);i--)if(101010256===e.readUInt32LE(i)){r=i
;break}if(r<0||e.readUInt16LE(r+4)||e.readUInt16LE(r+6))throw new Error("Unsupported NSIS ZIP directory.")
;const i=e.readUInt16LE(r+10);let t=e.readUInt32LE(r+16);const a=new Map,o=new Set;for(let r=0;r<i;r++){
if(t+46>e.length||33639248!==e.readUInt32LE(t))throw new Error("Invalid NSIS ZIP record.")
;const r=e.readUInt16LE(t+8),i=e.readUInt16LE(t+10),s=e.readUInt32LE(t+20),c=e.readUInt32LE(t+24),d=e.readUInt16LE(t+28),l=e.readUInt16LE(t+30),w=e.readUInt16LE(t+32),u=e.readUInt32LE(t+38),h=e.readUInt32LE(t+42),f=e.subarray(t+46,t+46+d).toString("utf8")
;if(t+=46+d+l+w,
!f.startsWith("nsis-3.11/")||f.includes("\\")||f.includes(":")||f.split("/").includes("..")||40960==(u>>>16&61440)||1&r)throw new Error("Unsupported NSIS archive destination: "+f)
;const p=f.slice(10);if(!p||p.endsWith("/"))continue
;if(o.has(p.toLowerCase()))throw new Error("Duplicate NSIS ZIP destination.");if(o.add(p.toLowerCase()),
h+30>e.length||67324752!==e.readUInt32LE(h))throw new Error("Invalid NSIS ZIP local record.")
;const I=h+30+e.readUInt16LE(h+26)+e.readUInt16LE(h+28);if(I+s>e.length)throw new Error("Truncated NSIS ZIP data.")
;const S=e.subarray(I,I+s),m=0===i?S:8===i?n(S):null
;if(!m||m.length!==c)throw new Error("Unsupported NSIS ZIP compression/content.");a.set(p,m)}return a}function h(e,r){
if(w(e)!==s.sha256||w(r)!==c.sha256)throw new Error("NSIS package integrity mismatch.");const i=u(e);if(i.set(d,r),
l.some(e=>!i.get(e)?.length))throw new Error("NSIS package is incomplete.");return i}async function f(i,t,a){
if(await e.realpath(i)!==r.resolve(i))throw new Error("NSIS tools must use a plain owned directory.");const n=new Set
;if(await async function i(o,s=""){a.throwIfAborted();for(const a of await e.readdir(o)){
const c=s+a,d=r.join(o,a),l=await e.lstat(d)
;if(l.isSymbolicLink())throw new Error("NSIS tool tree has filesystem indirection.")
;if(l.isDirectory())await i(d,c+"/");else{
if(!(l.isFile()&&t.has(c)&&(await e.readFile(d)).equals(t.get(c))))throw new Error("NSIS tool file differs from its pinned package: "+c)
;n.add(c)}}}(i),n.size!==t.size)throw new Error("NSIS tool tree has missing pinned files.")}
async function p(t,a,n,d=r.join(t,"NSIS")){
const l=h(await e.readFile(r.join(t,"nsis-3.11.zip")),await e.readFile(r.join(t,"nsis_tauri_utils.dll")));await f(d,l,n)
;const u=await e.mkdtemp(r.join(await e.realpath(i.tmpdir()),"runner-nsis-"));try{const i=r.join(u,"NSIS")
;await e.cp(d,i,{recursive:!0,errorOnExist:!0,force:!1}),await f(i,l,n)
;const t=await o(r.join(i,"makensis.exe"),["/VERSION"],u,n)
;if(0!==t.code||!/^v?3\.11\s*$/.test(t.stdout))throw new Error("Pinned NSIS compiler /VERSION did not report 3.11. Check application-control/permissions.")
}finally{await e.rm(u,{recursive:!0,force:!0})}return{cache:t,folder:d,integrity:w(s.sha256+c.sha256),version:"3.11"}}
export async function inspectNsis(e,i){const t=r.join(e,".project-config/managed/web-app-tauri/cache/nsis");try{return{
ready:!0,...await p(t,e,i)}}catch(e){return i.throwIfAborted(),{ready:!1,cache:t,
hint:"Prepare pinned NSIS 3.11 packaging tools in the project-owned cache (HTTPS and local write permission required): "+e.message
}}}async function I(e,r){const i=await fetch(e.url,{signal:AbortSignal.any([r,AbortSignal.timeout(6e4)])})
;if(!i.ok)throw new Error("NSIS download failed: HTTP "+i.status+". Check HTTPS/proxy access and retry Prepare.")
;const t=Buffer.from(await i.arrayBuffer())
;if(w(t)!==e.sha256)throw new Error("NSIS download integrity check failed; no package was published.");return t}
export async function prepareNsis(i,t,n,o){const d=await inspectNsis(i,t);if(d.ready)return d
;if(!o)throw new Error("NSIS acquisition requires allowDependencyInstall; prepare compatible pinned tools yourself or enable permitted installation.")
;n("Preparing NSIS","Downloading and verifying pinned portable packaging tools; no installer/elevation or license-consent switch is invoked. Ctrl+C cancels.")
;const l=r.dirname(d.cache);if(await e.mkdir(l,{recursive:!0
}),await e.realpath(l)!==l)throw new Error("NSIS cache must be a plain checkout directory.")
;const w=r.join(l,"nsis-preparing-"+a()),u=r.join(l,"nsis-previous-"+a());await e.mkdir(w);let f=!1,S=!1;try{
const a=await I(s,t),o=await I(c,t),l=h(a,o);await e.writeFile(r.join(w,"nsis-3.11.zip"),a,{flag:"wx"}),
await e.writeFile(r.join(w,"nsis_tauri_utils.dll"),o,{flag:"wx"});for(const[i,t]of l){const a=r.join(w,"NSIS",i)
;await e.mkdir(r.dirname(a),{recursive:!0}),await e.writeFile(a,t,{flag:"wx"})}await p(w,i,t),t.throwIfAborted();try{
await e.rename(d.cache,u),f=!0}catch(e){if("ENOENT"!==e.code)throw e}await e.rename(w,d.cache),S=!0
;const m=await inspectNsis(i,t);if(!m.ready)throw new Error(m.hint);if(f){try{await e.rm(u,{recursive:!0})}catch{
n("NSIS tools ready","Previous owned cache cleanup remains at "+u+"; the verified current tools are available.")}f=!1}
return m}catch(r){throw S&&await e.rm(d.cache,{recursive:!0,force:!0}),f&&await e.rename(u,d.cache),r}finally{
await e.rm(w,{recursive:!0,force:!0})}}export async function copyNsis(i,t,a,n){
if(!i.nsis?.ready)throw new Error("Prepare verified NSIS tools before packaging.");const o=r.join(t,".tauri/NSIS")
;await e.mkdir(r.dirname(o),{recursive:!0}),await e.cp(i.nsis.folder,o,{recursive:!0,errorOnExist:!0,force:!1}),
await p(i.nsis.cache,a,n,o)}
