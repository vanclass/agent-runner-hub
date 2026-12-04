import e from"node:fs/promises";import{existsSync as t}from"node:fs";import{fileURLToPath as n}from"node:url"
;import{targetCatalog as i,targetDefinitions as r}from"./targets.mjs"
;import{executeTarget as s,PreparationBlocked as o,settings as l}from"./execution.mjs"
;import{updateLocalSettings as a}from"./local-settings.mjs";import{menu as c,lineInput as d}from"./menu.mjs"
;import{certificateCli as p}from"./signing/menu.mjs"
;const g=await e.realpath(n(new URL("../../../../",import.meta.url))),f=n(new URL("../local/",import.meta.url)),u=process.argv.slice(2),m=u.indexOf("--result-file"),w=-1===m?void 0:u[m+1]
;if(-1!==m){
if("--build"!==u[0]||m<2||!w||w.startsWith("--"))throw new Error("Use --build <target> --result-file <invocation-path> [--prepare].")
;u.splice(m,2)}const h=process.stdin.isTTY&&process.stdout.isTTY?null:d();let b;const y=new AbortController
;function v(){
b?b.abort(new Error("Cancelled. Earlier verified products are preserved.")):(y.abort(new Error("Cancelled.")),
h?.close(),process.exitCode=130)}const I=process.env.BUILDWEAVE_CANCEL_FILE,C=I&&setInterval(()=>{t(I)&&v()
},100).unref();process.on("SIGINT",v),"win32"===process.platform&&process.on("SIGBREAK",v),process.on("SIGTERM",v)
;const E=(e,t,n)=>{n&&"1"===process.env.BUILDWEAVE_ACTIVITY&&console.log("@buildweave-activity "+JSON.stringify({stage:n
})),console.log("[Build System] "+e+"\n  "+t)};async function S(e,t,n=!0){y.signal.throwIfAborted(),
b=new AbortController;try{const n=await s(g,f,e,b.signal,E,{...t,resultFile:w})
;return"environment-ready"===n.verificationStatus?console.log(t.automatic?"Environment ready: "+e.label:"Environment ready. Choose "+e.label+" to build."):w||console.log("Build succeeded — verified "+("web"===e.id?"Web":e.label)+" product: "+n.location+"\n  Verification: "+n.verificationStatus),
!0}catch(e){const t=e instanceof o,i=b.signal.aborted?"cancelled":t?"blocked":"failed"
;return console.error("Build "+i+": "+e.message),n||(process.exitCode=b.signal.aborted?130:t?2:1),!1}finally{b=void 0}}
try{
if(u.length)if("--help"===u[0])console.log("Web App Build System\n  --list\n  --build <target> [--prepare]\n  --prepare <target>"),
console.log("  --certificate list | status | remove\n  --certificate select <thumbprint> <RFC3161-url>"),
console.log("Without arguments: interactive menu (redirected line input supported).");else if("--targets-json"===u[0]&&1===u.length)console.log(JSON.stringify(await i(g,y.signal)));else if("--desktop-targets"===u[0]&&2===u.length){
const{allowDependencyInstall:e}=await l(f);console.log(JSON.stringify(await i(g,y.signal,{selected:u[1],allowInstall:e
})))}else if("--desktop-prepare"===u[0]&&2===u.length){
E("Checking build readiness","Inspecting the selected target dependencies.");const e=(await r(g)).find(e=>e.id===u[1])
;if(!e)throw new Error("Unknown build target: "+u[1]);process.env.npm_config_ignore_scripts="true",await S(e,{
automatic:!0,prepareOnly:!0},!1)}else if("--settings-json"===u[0]&&1===u.length)console.log(JSON.stringify({
allowDependencyInstall:(await l(f)).allowDependencyInstall
}));else if("--dependency-install"===u[0]&&2===u.length&&["on","off"].includes(u[1]))await a(g,f,y.signal,e=>{
e.allowDependencyInstall="on"===u[1]
});else if("--certificate"===u[0])E("Checking certificate settings","selection"===u[1]?"Reading this project’s saved selection.":"Using this project’s selection and CurrentUser Personal store."),
console.log(JSON.stringify(await p(g,f,u,y.signal),null,2));else{
if(!("--list"===u[0]&&1===u.length||"--prepare"===u[0]&&2===u.length||"--build"===u[0]&&(2===u.length||3===u.length&&"--prepare"===u[2])))throw new Error("Invalid arguments. Use --help.")
;if("--list"===u[0])E("Checking build readiness","Inspecting current project dependencies."),
console.log(JSON.stringify(await i(g,y.signal),null,2));else{
w&&E("Checking build readiness","Inspecting the selected target dependencies.")
;const e=(await r(g)).find(e=>e.id===u[1]);if(!e)throw new Error("Unknown build target: "+u[1]);await S(e,{
prepare:u.includes("--prepare"),prepareOnly:"--prepare"===u[0]},!1)}}else await c(g,f,h,S,y.signal)}catch(e){
console.error("Build System failed: "+e.message),process.exitCode=y.signal.aborted?130:1}finally{C&&clearInterval(C),
h?.close()}
