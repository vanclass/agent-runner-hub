import e from"node:readline";import t from"node:fs";import o from"node:path"
;import{setTimeout as n}from"node:timers/promises";import{targetCatalog as r}from"./targets.mjs"
;import{certificateMenu as s}from"./signing/menu.mjs"
;const i=[["Build Ready","ready"],["Environment Preparation Required","preparation-required"],["Runtime Selection Required","selection-required"],["Native Verification Unavailable","verification-unavailable"],["Not Implemented","unavailable"]]
;function c(e){return i.flatMap(([,t])=>e.filter(e=>e.hostReadiness===t&&"implemented"===e.implementationStatus))}
function a(e,t,o){if(o)return o.lines(e,t);const n=["Web App Build System",""];if(1===e.length){const t=e[0]
;n.push("  "+t.label),n.push("      Readiness: "+i.find(([,e])=>e===t.hostReadiness)?.[0])
;for(const e of t.hints||[])n.push("      "+e);return n.push(t.selectionShortcut?"Enter: Build "+t.label:""),
n.push(t.preparable?"P: Prepare Environment":""),n[n.length-1]+="   C: Windows certificates",
n.push("B / Q / Esc: Back / Exit    Ctrl+C: Cancel"),n}for(const[o,r]of i){n.push(o)
;const s=e.filter(e=>e.hostReadiness===r);s.length||n.push("  None");for(const e of s){
const r="implemented"===e.implementationStatus
;n.push("  "+(t===e.id?"> ":"  ")+(r?e.selectionShortcut+". ":"")+e.label),
n.push("      Readiness: "+o+" | Verification: "+e.verificationStatus),r||n.push("      Requires: "+e.runtimeDependency)
;for(const t of e.hints||[])n.push("      "+t)}n.push("")}
return n.push("Number / Enter: Build selected target (prepare if required)"),
n.push("Up / Down: Select target   P: Prepare Environment"),n[n.length-1]+="   C: Windows certificates",
n.push("B / Q / Esc: Back / Exit    Ctrl+C: Cancel"),n}function l(e,t){let o="",n=0;for(const r of e){
const e=r.codePointAt(0);if(e<32||127===e)continue
;const s=/\p{Mark}/u.test(r)||8205===e||65039===e?"win32"===process.platform?1:0:e>=4352&&(e<=4447||9001===e||9002===e||e>=11904&&e<=42191||e>=44032&&e<=55203||e>=63744&&e<=64255||e>=65040&&e<=65135||e>=65281&&e<=65376||e>=65504&&e<=65510||e>=127744&&e<=129791||e>=131072)?2:1
;if(n+s>t)break;o+=r,n+=s}return o}function u(e,t,o,n){
const r=Math.max(1,o.columns-1),s=Math.max(1,o.rows-1),i=a(e,t,n),c=Math.max(0,i.findIndex(e=>e.startsWith("  > ")))
;if(s<4)return[l(i[c].trimStart(),r)];const u=i.slice(2,-3),p=s-3,d=Math.max(0,Math.min(c-2-Math.floor(p/2),u.length-p))
;let f="";f=r>=80?" | C Certificates":" C"
;const m=n?.footer||(1===e.length?"Enter Build | P Prepare"+f+" | B/Q/Esc Back | Ctrl+C Cancel":r>=80?"Up/Down Select | Enter/# Build | P Prepare"+f+" | B/Q/Esc Back | Ctrl+C Cancel":r>=30?"Up/Down Enter/# P"+f+" B/Esc Ctrl+C":"Up/Down # P B ^C")
;return[i[0],...u.slice(d,d+p),(d?"More above | ":"")+(d+p<u.length?"More below":""),m].map(e=>l(e,r))}
export function lineInput(){const t=e.createInterface({input:process.stdin,terminal:!1}),o=[];let n,r=!1
;return t.on("line",e=>{if(n){const t=n;n=void 0,t(e)}else o.push(e)}),t.on("close",()=>{r=!0,n&&n(null)}),{
next:()=>o.length?Promise.resolve(o.shift()):r?Promise.resolve(null):new Promise(e=>{n=e}),close:()=>t.close()}}
function p(e){if(!e)return{columns:process.stdout.columns||100,rows:process.stdout.rows||24}
;const n=t.realpathSync(o.resolve(import.meta.dirname,"../temp")),r=o.relative(n,t.realpathSync(e))
;if(!/^console-\d+-\d+[\\/]viewport\.json$/.test(r))throw new Error("Windows console viewport escaped its invocation directory. Restart build.cmd.")
;const s=JSON.parse(t.readFileSync(e,"utf8"))
;if(1!==s.schema||s.owner!==process.ppid||!Number.isInteger(s.columns)||s.columns<1||!Number.isInteger(s.rows)||s.rows<1||"boolean"!=typeof s.cursorVisible||"boolean"!=typeof s.wrap)throw new Error("Invalid Windows console viewport observation. Restart build.cmd.")
;if(!Number.isSafeInteger(s.position)||s.position<0||"boolean"!=typeof s.positioned||!Number.isInteger(s.bufferColumns)||s.bufferColumns<s.columns||!Number.isInteger(s.bufferRows)||s.bufferRows<s.rows)throw new Error("Invalid Windows console positioning observation. Restart build.cmd.")
;return{columns:s.columns,rows:s.rows,cursorVisible:s.cursorVisible,wrap:s.wrap,position:s.position,
positioned:s.positioned,bufferColumns:s.bufferColumns,bufferRows:s.bufferRows}}
const d=e=>[e.columns,e.rows,e.bufferColumns,e.bufferRows].join(":");function f(e,t,o=0){try{return p(e)}catch(r){
if(!e||!["ENOENT","EBUSY"].includes(r.code)||5===o)throw r;return n(10,void 0,{signal:t}).then(()=>f(e,t,o+1))}}let m=0
;async function h(e,r,s,i){const c=++m,a=o.join(o.dirname(e),"position.request")
;t.writeFileSync(a+".next",[1,process.pid,c,r.columns,r.rows,s,Number(i),r.bufferColumns,r.bufferRows].join(" "),"utf8"),
t.renameSync(a+".next",a);for(let t=0;t<100;t++){const t=await f(e);if(t.position===c)return t;await n(10)}
throw new Error("Windows console positioning did not complete. Restart build.cmd.")}
export async function choose(o,n,r,s,i){s.throwIfAborted();const l=c(o),p=e=>{if(!l.length)return
;const t=l.findIndex(e=>e.id===n);n=l[(t+e+l.length)%l.length].id}
;if(!process.stdin.isTTY||!process.stdout.isTTY)for(;;){s.throwIfAborted(),console.log(a(o,n,i).join("\n"))
;const e=(await r.next())?.trim().toLowerCase()??"q";if("up"!==e&&"down"!==e)return{choice:e,selected:n}
;p("up"===e?-1:1)}
const m=Boolean(process.stdin.isRaw),w=!0!==process.stdin.readableFlowing,b="win32"===process.platform?process.env.WEB_APP_BUILD_VIEWPORT:void 0
;let g=await f(b,s);const v=e=>process.stdout.write(e);e.emitKeypressEvents(process.stdin);let y=[],C="";function E(e){
const t=Math.max(1,g.rows-1),o=Math.min(t,Math.max(y.length,e.length));if(!o)return;const n=d(g),r=n===C?y.slice(-o):[]
;if(b){let t="[s";for(let o=0;o<e.length;o++)r[o]!==e[o]&&(t+="\r"+(o?"["+o+"B":"")+"[2K"+e[o],
t+="\r"+(o?"["+o+"A":""));return v(t+"[u"),y=e,void(C=n)}if(1===g.rows){const t=e[0]||""
;return y[0]===t&&n===C||v("\r[2K"+t),y=[t],void(C=n)}let s=""
;y.length?o>y.length&&(s+="\r\n".repeat(o-y.length)):s+="\r\n".repeat(o)+"[1A",
e=[...e,...Array(Math.max(0,o-e.length)).fill("")];for(let t=0;t<o;t++){if(r[t]===e[t])continue;const n=o-t-1
;s+="\r"+(n?"["+n+"A":"")+"[2K"+e[t]+"\r\n",s+=n>1?"["+(n-1)+"B":0===n?"[1A":""}n!==C&&(s+="\r\n[2K[1A"),s&&v(s),
C=n,y=e}function B(){E(u(o,n,g,i))}return new Promise((e,r)=>{let c=!1,a=!1,R="";const S=new AbortController;let P
;async function x(o,i){if(!c){
c=!0,S.abort(),s.removeEventListener("abort",I),process.stdin.removeListener("keypress",W),
process.stdout.removeListener("resize",k),b&&t.unwatchFile(b,N),process.stdin.removeListener("error",A),
process.stdin.removeListener("end",I),process.stdout.removeListener("error",A);try{process.stdin.setRawMode(m),
w&&process.stdin.pause()}catch(e){i||=e}try{a&&(b?(await(P?.catch(e=>{"AbortError"!==e.name&&(i||=e)})),
g=await h(b,g,0,!0)):(E([]),y.length>1&&v("["+(y.length-1)+"A")))}catch(e){i||=e}try{
a&&v(b?"\r[?7"+(g.wrap?"h":"l")+"[?25"+(g.cursorVisible?"h":"l"):"\r[?7h[?7r[?25h[?25r")}catch(e){i||=e}i?r(i):e({
choice:o,selected:n})}}const I=()=>x("q"),A=e=>x("q",e);let M=!1;const q=(e=!0)=>{if(b){if(c)return
;return P?void(M||=e):(P=(async()=>{do{M=!1,g=await f(b,S.signal);const t=C!==d(g);if(!e&&!t)return;const r=u(o,n,g,i)
;if(g=await h(b,g,r.length,t),c)return;g.positioned?(E(r),e=!0):M=!0}while(M)})(),void P.catch(A).finally(()=>{P=void 0
}))}if(!c&&!P)try{const e=f(b,S.signal);e instanceof Promise?(P=e,e.then(e=>{P=void 0,c||(g=e,B())}).catch(A)):(g=e,B())
}catch(e){A(e)}},N=()=>q(!1),k=()=>{b||q()};function W(e,t){
if(t.ctrl&&"c"===t.name||["escape","q","b"].includes(t.name))x("q");else if("0"!==t.name||R)if("p"===t.name)x("p");else if("c"===t.name)x("c");else if("return"===t.name)x(R||"");else if(/^[0-9]$/.test(e||"")){
R+=e;const t=l.filter(e=>e.selectionShortcut.startsWith(R))
;1===t.length&&t[0].selectionShortcut===R?x(R):t.length||(R="")}else"up"!==t.name&&"down"!==t.name||(R="",
p("up"===t.name?-1:1),q());else x("q")}try{process.stdin.on("error",A),process.stdout.on("error",A),
process.stdin.on("end",I),process.stdin.on("keypress",W),process.stdout.on("resize",k),b&&t.watchFile(b,{interval:100,
persistent:!1},N),s.addEventListener("abort",I,{once:!0}),process.stdin.setRawMode(!0),process.stdin.resume(),a=!0,
v("[?7s[?7l[?25s[?25l"),q(),s.aborted&&I()}catch(e){A(e)}})}export async function menu(e,t,o,n,i){let a;for(;;){
i.throwIfAborted(),console.log("[Build System] Checking build readiness...");const l=await r(e,i),u=c(l)
;u.some(e=>e.id===a)||(a=u[0]?.id);const p=await choose(l,a,o,i),{choice:d}=p;if(a=p.selected,
["q","b","back","exit","0","escape","cancel","",""].includes(d))return;if("c"===d){try{await s(e,t,o,i,choose)
}catch(e){i.throwIfAborted(),console.error("Certificate action failed: "+e.message)}continue}
const f=u.find(e=>["","p"].includes(d)?e.id===a:e.selectionShortcut===d||e.id===d);f?(a=f.id,await n(f,{prepare:!0,
prepareOnly:"p"===d
})):console.log("Choose a target number, Up/Down, P, or Back. Not Implemented targets cannot execute.")}}
