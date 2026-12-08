import e from"node:fs/promises";import{existsSync as t}from"node:fs";import n from"node:path"
;import{fileURLToPath as i}from"node:url";import{buildTool as o}from"./project.mjs"
;import{targetCatalog as r,targetDefinitions as s}from"./targets.mjs"
;import{executeTarget as l,PreparationBlocked as a,settings as c}from"./execution.mjs"
;import{updateLocalSettings as d}from"./local-settings.mjs";import{menu as p,lineInput as g}from"./menu.mjs"
;import{certificateCli as m}from"./signing/menu.mjs"
;const f=n.dirname(n.dirname(i(import.meta.url))),u=n.resolve(f,...o.split("/").map(()=>".."))
;if(n.join(await e.realpath(u),o)!==f)throw new Error("Web App must run from its installed BuildWeave module.")
;const h=n.join(f,"local"),w=process.argv.slice(2),b=w.indexOf("--result-file"),v=-1===b?void 0:w[b+1];if(-1!==b){
if("--build"!==w[0]||b<2||!v||v.startsWith("--"))throw new Error("Use --build <target> --result-file <invocation-path> [--prepare].")
;w.splice(b,2)}const y=w.findIndex(e=>"--build-method"===e||"--method"===e),I=-1===y?"snapshot":w[y+1];if(-1!==y){
if("--build"!==w[0]||y<2||!["immediate","snapshot"].includes(I))throw new Error("--build-method requires --build <target> and either immediate or snapshot.")
;w.splice(y,2)}const E=process.stdin.isTTY&&process.stdout.isTTY?null:g();let C;const j=new AbortController
;function S(){
C?C.abort(new Error("Cancelled. Earlier verified products are preserved.")):(j.abort(new Error("Cancelled.")),
E?.close(),process.exitCode=130)}const A=process.env.BUILDWEAVE_CANCEL_FILE,B=A&&setInterval(()=>{t(A)&&S()
},100).unref();process.on("SIGINT",S),"win32"===process.platform&&process.on("SIGBREAK",S),process.on("SIGTERM",S)
;const O=(e,t,n)=>{n&&"1"===process.env.BUILDWEAVE_ACTIVITY&&console.log("@buildweave-activity "+JSON.stringify({stage:n
})),console.log("[Build System] "+e+"\n  "+t)};async function k(e,t,n=!0){j.signal.throwIfAborted(),
C=new AbortController;try{const n=await l(u,h,e,C.signal,O,{...t,method:I,resultFile:v})
;return"environment-ready"===n.verificationStatus?console.log(t.automatic?"Environment ready: "+e.label:"Environment ready. Choose "+e.label+" to build."):v||console.log("Build succeeded — verified "+("web"===e.id?"Web":e.label)+" product: "+n.location+"\n  Verification: "+n.verificationStatus),
!0}catch(e){const t=e instanceof a,i=C.signal.aborted?"cancelled":t?"blocked":"failed"
;return console.error("Build "+i+": "+e.message),n||(process.exitCode=C.signal.aborted?130:t?2:1),!1}finally{C=void 0}}
try{
if(w.length)if("--help"===w[0])console.log("Web App Build System\n  --list\n  --build <target> [--build-method immediate|snapshot] [--prepare]\n  --prepare <target>"),
console.log("  --certificate list | status | remove\n  --certificate select <thumbprint> <RFC3161-url>"),
console.log("Without arguments: interactive menu (redirected line input supported).");else if("--targets-json"===w[0]&&1===w.length)console.log(JSON.stringify(await r(u,j.signal)));else if("--desktop-targets"===w[0]&&2===w.length){
const{allowDependencyInstall:e}=await c(h);console.log(JSON.stringify(await r(u,j.signal,{selected:w[1],allowInstall:e
})))}else if("--desktop-prepare"===w[0]&&2===w.length){
O("Checking build readiness","Inspecting the selected target dependencies.");const e=(await s(u)).find(e=>e.id===w[1])
;if(!e)throw new Error("Unknown build target: "+w[1]);process.env.npm_config_ignore_scripts="true",await k(e,{
automatic:!0,prepareOnly:!0},!1)}else if("--settings-json"===w[0]&&1===w.length)console.log(JSON.stringify({
allowDependencyInstall:(await c(h)).allowDependencyInstall
}));else if("--dependency-install"===w[0]&&2===w.length&&["on","off"].includes(w[1]))await d(u,h,j.signal,e=>{
e.allowDependencyInstall="on"===w[1]
});else if("--certificate"===w[0])O("Checking certificate settings","selection"===w[1]?"Reading this project’s saved selection.":"Using this project’s selection and CurrentUser Personal store."),
console.log(JSON.stringify(await m(u,h,w,j.signal),null,2));else{
if(!("--list"===w[0]&&1===w.length||"--prepare"===w[0]&&2===w.length||"--build"===w[0]&&(2===w.length||3===w.length&&"--prepare"===w[2])))throw new Error("Invalid arguments. Use --help.")
;if("--list"===w[0])O("Checking build readiness","Inspecting current project dependencies."),
console.log(JSON.stringify(await r(u,j.signal),null,2));else{const e=(await s(u)).find(e=>e.id===w[1])
;if(!e)throw new Error("Unknown build target: "+w[1]);await k(e,{prepare:w.includes("--prepare"),
prepareOnly:"--prepare"===w[0]},!1)}}else await p(u,h,E,k,j.signal)}catch(e){
console.error("Build System failed: "+e.message),process.exitCode=j.signal.aborted?130:1}finally{B&&clearInterval(B),
E?.close()}
