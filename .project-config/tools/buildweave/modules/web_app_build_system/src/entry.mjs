import e from"node:fs/promises";import{existsSync as t}from"node:fs";import n from"node:path"
;import{fileURLToPath as i}from"node:url";import{buildTool as r}from"./project.mjs"
;import{targetCatalog as o,targetDefinitions as s}from"./targets.mjs"
;import{executeTarget as l,PreparationBlocked as a,settings as c}from"./execution.mjs"
;import{updateLocalSettings as d}from"./local-settings.mjs";import{menu as p,lineInput as g}from"./menu.mjs"
;import{certificateCli as f}from"./signing/menu.mjs"
;const u=n.dirname(n.dirname(i(import.meta.url))),m=n.resolve(u,...r.split("/").map(()=>".."))
;if(n.join(await e.realpath(m),r)!==u)throw new Error("Web App must run from its installed BuildWeave module.")
;const w=n.join(u,"local"),h=process.argv.slice(2),b=h.indexOf("--result-file"),v=-1===b?void 0:h[b+1];if(-1!==b){
if("--build"!==h[0]||b<2||!v||v.startsWith("--"))throw new Error("Use --build <target> --result-file <invocation-path> [--prepare].")
;h.splice(b,2)}const y=process.stdin.isTTY&&process.stdout.isTTY?null:g();let I;const E=new AbortController
;function C(){
I?I.abort(new Error("Cancelled. Earlier verified products are preserved.")):(E.abort(new Error("Cancelled.")),
y?.close(),process.exitCode=130)}const j=process.env.BUILDWEAVE_CANCEL_FILE,S=j&&setInterval(()=>{t(j)&&C()
},100).unref();process.on("SIGINT",C),"win32"===process.platform&&process.on("SIGBREAK",C),process.on("SIGTERM",C)
;const A=(e,t,n)=>{n&&"1"===process.env.BUILDWEAVE_ACTIVITY&&console.log("@buildweave-activity "+JSON.stringify({stage:n
})),console.log("[Build System] "+e+"\n  "+t)};async function k(e,t,n=!0){E.signal.throwIfAborted(),
I=new AbortController;try{const n=await l(m,w,e,I.signal,A,{...t,resultFile:v})
;return"environment-ready"===n.verificationStatus?console.log(t.automatic?"Environment ready: "+e.label:"Environment ready. Choose "+e.label+" to build."):v||console.log("Build succeeded — verified "+("web"===e.id?"Web":e.label)+" product: "+n.location+"\n  Verification: "+n.verificationStatus),
!0}catch(e){const t=e instanceof a,i=I.signal.aborted?"cancelled":t?"blocked":"failed"
;return console.error("Build "+i+": "+e.message),n||(process.exitCode=I.signal.aborted?130:t?2:1),!1}finally{I=void 0}}
try{
if(h.length)if("--help"===h[0])console.log("Web App Build System\n  --list\n  --build <target> [--prepare]\n  --prepare <target>"),
console.log("  --certificate list | status | remove\n  --certificate select <thumbprint> <RFC3161-url>"),
console.log("Without arguments: interactive menu (redirected line input supported).");else if("--targets-json"===h[0]&&1===h.length)console.log(JSON.stringify(await o(m,E.signal)));else if("--desktop-targets"===h[0]&&2===h.length){
const{allowDependencyInstall:e}=await c(w);console.log(JSON.stringify(await o(m,E.signal,{selected:h[1],allowInstall:e
})))}else if("--desktop-prepare"===h[0]&&2===h.length){
A("Checking build readiness","Inspecting the selected target dependencies.");const e=(await s(m)).find(e=>e.id===h[1])
;if(!e)throw new Error("Unknown build target: "+h[1]);process.env.npm_config_ignore_scripts="true",await k(e,{
automatic:!0,prepareOnly:!0},!1)}else if("--settings-json"===h[0]&&1===h.length)console.log(JSON.stringify({
allowDependencyInstall:(await c(w)).allowDependencyInstall
}));else if("--dependency-install"===h[0]&&2===h.length&&["on","off"].includes(h[1]))await d(m,w,E.signal,e=>{
e.allowDependencyInstall="on"===h[1]
});else if("--certificate"===h[0])A("Checking certificate settings","selection"===h[1]?"Reading this project’s saved selection.":"Using this project’s selection and CurrentUser Personal store."),
console.log(JSON.stringify(await f(m,w,h,E.signal),null,2));else{
if(!("--list"===h[0]&&1===h.length||"--prepare"===h[0]&&2===h.length||"--build"===h[0]&&(2===h.length||3===h.length&&"--prepare"===h[2])))throw new Error("Invalid arguments. Use --help.")
;if("--list"===h[0])A("Checking build readiness","Inspecting current project dependencies."),
console.log(JSON.stringify(await o(m,E.signal),null,2));else{
v&&A("Checking build readiness","Inspecting the selected target dependencies.")
;const e=(await s(m)).find(e=>e.id===h[1]);if(!e)throw new Error("Unknown build target: "+h[1]);await k(e,{
prepare:h.includes("--prepare"),prepareOnly:"--prepare"===h[0]},!1)}}else await p(m,w,y,k,E.signal)}catch(e){
console.error("Build System failed: "+e.message),process.exitCode=E.signal.aborted?130:1}finally{S&&clearInterval(S),
y?.close()}
