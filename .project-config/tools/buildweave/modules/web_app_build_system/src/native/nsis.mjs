import{settled as e}from"../command.mjs";import r from"node:fs/promises";import i from"node:path";import t from"node:os"
;import{createHash as a,randomUUID as n}from"node:crypto";import{inflateRawSync as o}from"node:zlib"
;import{command as s}from"./process.mjs";const c={
url:"https://github.com/tauri-apps/binary-releases/releases/download/nsis-3.11/nsis-3.11.zip",
sha256:"c7d27f780ddb6cffb4730138cd1591e841f4b7edb155856901cdf5f214394fa1"},d={
url:"https://github.com/tauri-apps/nsis-tauri-utils/releases/download/nsis_tauri_utils-v0.5.3/nsis_tauri_utils.dll",
sha256:"5ba143b5db4a87d32d6e7802e033330aae56cbceabe0d1e3ba41948385ad4709"
},l="Plugins/x86-unicode/additional/nsis_tauri_utils.dll",w=["makensis.exe","Bin/makensis.exe","Stubs/lzma-x86-unicode","Stubs/lzma_solid-x86-unicode",l,"Include/MUI2.nsh","Include/FileFunc.nsh","Include/x64.nsh","Include/nsDialogs.nsh","Include/WinMessages.nsh","Include/Win/COM.nsh","Include/Win/Propkey.nsh","Include/Win/RestartManager.nsh"],u=e=>a("sha256").update(e).digest("hex")
;function h(e){let r=-1;for(let i=e.length-22;i>=Math.max(0,e.length-65557);i--)if(101010256===e.readUInt32LE(i)){r=i
;break}if(r<0||e.readUInt16LE(r+4)||e.readUInt16LE(r+6))throw new Error("Unsupported NSIS ZIP directory.")
;const i=e.readUInt16LE(r+10);let t=e.readUInt32LE(r+16);const a=new Map,n=new Set;for(let r=0;r<i;r++){
if(t+46>e.length||33639248!==e.readUInt32LE(t))throw new Error("Invalid NSIS ZIP record.")
;const r=e.readUInt16LE(t+8),i=e.readUInt16LE(t+10),s=e.readUInt32LE(t+20),c=e.readUInt32LE(t+24),d=e.readUInt16LE(t+28),l=e.readUInt16LE(t+30),w=e.readUInt16LE(t+32),u=e.readUInt32LE(t+38),h=e.readUInt32LE(t+42),f=e.subarray(t+46,t+46+d).toString("utf8")
;if(t+=46+d+l+w,
!f.startsWith("nsis-3.11/")||f.includes("\\")||f.includes(":")||f.split("/").includes("..")||40960==(u>>>16&61440)||1&r)throw new Error("Unsupported NSIS archive destination: "+f)
;const p=f.slice(10);if(!p||p.endsWith("/"))continue
;if(n.has(p.toLowerCase()))throw new Error("Duplicate NSIS ZIP destination.");if(n.add(p.toLowerCase()),
h+30>e.length||67324752!==e.readUInt32LE(h))throw new Error("Invalid NSIS ZIP local record.")
;const I=h+30+e.readUInt16LE(h+26)+e.readUInt16LE(h+28);if(I+s>e.length)throw new Error("Truncated NSIS ZIP data.")
;const m=e.subarray(I,I+s),S=0===i?m:8===i?o(m):null
;if(!S||S.length!==c)throw new Error("Unsupported NSIS ZIP compression/content.");a.set(p,S)}return a}function f(e,r){
if(u(e)!==c.sha256||u(r)!==d.sha256)throw new Error("NSIS package integrity mismatch.");const i=h(e);if(i.set(l,r),
w.some(e=>!i.get(e)?.length))throw new Error("NSIS package is incomplete.");return i}async function p(e,t,a){
if(await r.realpath(e)!==i.resolve(e))throw new Error("NSIS tools must use a plain owned directory.");const n=new Set
;if(await async function e(o,s=""){a.throwIfAborted();for(const a of await r.readdir(o)){
const c=s+a,d=i.join(o,a),l=await r.lstat(d)
;if(l.isSymbolicLink())throw new Error("NSIS tool tree has filesystem indirection.")
;if(l.isDirectory())await e(d,c+"/");else{
if(!(l.isFile()&&t.has(c)&&(await r.readFile(d)).equals(t.get(c))))throw new Error("NSIS tool file differs from its pinned package: "+c)
;n.add(c)}}}(e),n.size!==t.size)throw new Error("NSIS tool tree has missing pinned files.")}
async function I(a,n,o,l=i.join(a,"NSIS")){
const w=f(await r.readFile(i.join(a,"nsis-3.11.zip")),await r.readFile(i.join(a,"nsis_tauri_utils.dll")));await p(l,w,o)
;const h=await r.mkdtemp(i.join(await r.realpath(process.env.BUILDWEAVE_WEB_TEMP||t.tmpdir()),"runner-nsis-"));try{
const e=i.join(h,"NSIS");await r.cp(l,e,{recursive:!0,errorOnExist:!0,force:!1}),await p(e,w,o)
;const t=await s(i.join(e,"makensis.exe"),["/VERSION"],h,o)
;if(0!==t.code||!/^v?3\.11\s*$/.test(t.stdout))throw new Error("Pinned NSIS compiler /VERSION did not report 3.11. Check application-control/permissions.")
}finally{e(o)&&await r.rm(h,{recursive:!0,force:!0})}return{cache:a,folder:l,integrity:u(c.sha256+d.sha256),
version:"3.11"}}export async function inspectNsis(e,r){
const t=i.join(e,".project-config/managed/web-app-tauri/cache/nsis");try{return{ready:!0,...await I(t,e,r)}}catch(e){
return r.throwIfAborted(),{ready:!1,cache:t,
hint:"Prepare pinned NSIS 3.11 packaging tools in the project-owned cache (HTTPS and local write permission required): "+e.message
}}}async function m(e,r){const i=await fetch(e.url,{signal:AbortSignal.any([r,AbortSignal.timeout(6e4)])})
;if(!i.ok)throw new Error("NSIS download failed: HTTP "+i.status+". Check HTTPS/proxy access and retry Prepare.")
;const t=Buffer.from(await i.arrayBuffer())
;if(u(t)!==e.sha256)throw new Error("NSIS download integrity check failed; no package was published.");return t}
export async function prepareNsis(t,a,o,s){const l=await inspectNsis(t,a);if(l.ready)return l
;if(!s)throw new Error("NSIS acquisition requires allowDependencyInstall; prepare compatible pinned tools yourself or enable permitted installation.")
;o("Preparing NSIS","Downloading and verifying pinned portable packaging tools; no installer/elevation or license-consent switch is invoked. Ctrl+C cancels.")
;const w=i.dirname(l.cache);if(await r.mkdir(w,{recursive:!0
}),await r.realpath(w)!==w)throw new Error("NSIS cache must be a plain checkout directory.")
;const u=i.join(w,"nsis-preparing-"+n()),h=i.join(w,"nsis-previous-"+n());await r.mkdir(u);let p=!1,S=!1;try{
const e=await m(c,a),n=await m(d,a),s=f(e,n);await r.writeFile(i.join(u,"nsis-3.11.zip"),e,{flag:"wx"}),
await r.writeFile(i.join(u,"nsis_tauri_utils.dll"),n,{flag:"wx"});for(const[e,t]of s){const a=i.join(u,"NSIS",e)
;await r.mkdir(i.dirname(a),{recursive:!0}),await r.writeFile(a,t,{flag:"wx"})}await I(u,t,a),a.throwIfAborted();try{
await r.rename(l.cache,h),p=!0}catch(e){if("ENOENT"!==e.code)throw e}await r.rename(u,l.cache),S=!0
;const w=await inspectNsis(t,a);if(!w.ready)throw new Error(w.hint);if(p){try{await r.rm(h,{recursive:!0})}catch{
o("NSIS tools ready","Previous owned cache cleanup remains at "+h+"; the verified current tools are available.")}p=!1}
return w}catch(i){throw S&&e(a)&&await r.rm(l.cache,{recursive:!0,force:!0}),p&&e(a)&&await r.rename(h,l.cache),i
}finally{e(a)&&await r.rm(u,{recursive:!0,force:!0})}}export async function copyNsis(e,t,a,n){
if(!e.nsis?.ready)throw new Error("Prepare verified NSIS tools before packaging.");const o=i.join(t,".tauri/NSIS")
;await r.mkdir(i.dirname(o),{recursive:!0}),await r.cp(e.nsis.folder,o,{recursive:!0,errorOnExist:!0,force:!1}),
await I(e.nsis.cache,a,n,o)}
