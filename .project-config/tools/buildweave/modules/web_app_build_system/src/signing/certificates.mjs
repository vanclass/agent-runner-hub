import e from"node:path";import{fileURLToPath as t}from"node:url";import{command as r}from"../native/process.mjs"
;import{localSettings as i,updateLocalSettings as n}from"../local-settings.mjs";export{i as localSettings}
;export function thumbprint(e){const t=String(e||"").replace(/\s/g,"").toUpperCase()
;if(!/^[A-F0-9]{40}$/.test(t))throw new Error("Use the certificate’s 40-hex thumbprint from CurrentUser\\My.");return t}
export function signingSelection(e){if(null==e)return null;const t=new URL(e.timestampUrl)
;if(!["http:","https:"].includes(t.protocol)||t.username||t.password||t.search||t.hash)throw new Error("Use an HTTP(S) RFC 3161 timestamp endpoint without credentials, query or fragment.")
;return{thumbprint:thumbprint(e.thumbprint),timestampUrl:t.href}}export async function windowsEvidence(i,n,o,s={}){
if("win32"!==process.platform||"x64"!==process.arch)throw new Error("Certificate management and signing require Windows x64.")
;const c=t(new URL("./windows.ps1",import.meta.url)),a=e.join(process.env.SystemRoot||"C:/Windows","System32/WindowsPowerShell/v1.0/powershell.exe"),u=await r(a,["-NoProfile","-NonInteractive","-Command","& $env:BUILD_SIGN_SCRIPT -Action $env:BUILD_SIGN_ACTION -File $env:BUILD_SIGN_FILE"],n,o,{
env:{BUILD_SIGN_SCRIPT:c,BUILD_SIGN_ACTION:i,BUILD_SIGN_FILE:s.file||""}})
;if(0!==u.code||u.truncated)throw new Error("Windows signing "+i+" failed: "+u.output);try{return JSON.parse(u.stdout)
}catch{throw new Error("Windows signing returned incomplete evidence. Retry with a working Windows PowerShell/SDK.")}}
export async function certificates(e,t){return windowsEvidence("List",e,t)}export function requireCertificate(e,t){
const r=e.find(e=>e.thumbprint===t.thumbprint)
;if(!r)throw new Error("Selected certificate is missing from CurrentUser\\My. Select a replacement or remove selection to build unsigned.")
;if(!r.usable)throw new Error("Selected certificate is expired, not yet valid, or has no private key. Select a usable code-signing certificate.")
;return r}export async function savedCertificate(e){return signingSelection((await i(e)).windowsSigning)}
export async function certificateStatus(e,t,r){const i=await savedCertificate(t);if(!i)return{status:"unsigned",
selected:null};try{return{status:"selected",selected:i,certificate:requireCertificate(await certificates(e,r),i),
keyStatus:"Signing proves private-key access; not tested by listing."}}catch(e){return r.throwIfAborted(),{
status:"invalid",selected:i,reason:e.message}}}export async function selectCertificate(e,t,r,i){
return n(e,t,r,async t=>{if(null===i)delete t.windowsSigning;else{
const n=signingSelection(i),o=requireCertificate(await certificates(e,r),n);t.windowsSigning={...n,subject:o.subject,
notAfter:o.notAfter}}})}
