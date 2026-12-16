import e from"node:fs/promises";import{existsSync as t}from"node:fs";import r from"node:path"
;import{fileURLToPath as n}from"node:url";import{buildTool as o}from"./project.mjs"
;import{launcher as s}from"./command.mjs";import{targetCatalog as i,targetDefinitions as l}from"./targets.mjs"
;import{executeTarget as a,PreparationBlocked as c,settings as d}from"./execution.mjs"
;import{updateLocalSettings as p}from"./local-settings.mjs";import{menu as g,lineInput as f}from"./menu.mjs"
;import{certificateCli as m}from"./signing/menu.mjs"
;const u=r.dirname(r.dirname(n(import.meta.url))),h=r.resolve(u,...o.split("/").map(()=>".."))
;if(r.join(await e.realpath(h),o)!==u)throw new Error("Web App must run from its installed BuildWeave module.")
;process.env.BUILDWEAVE_WEB_COMMAND??=JSON.stringify(s())
;const w=r.join(u,"local"),b=process.env.BUILDWEAVE_BUILD_CONTEXT&&JSON.parse(process.env.BUILDWEAVE_BUILD_CONTEXT)
;delete process.env.BUILDWEAVE_BUILD_CONTEXT
;const v=process.argv.slice(2),E=v.indexOf("--result-file"),I=-1===E?void 0:v[E+1];if(-1!==E){
if("--build"!==v[0]||E<2||!I||I.startsWith("--"))throw new Error("Use --build <target> --result-file <invocation-path> [--prepare].")
;v.splice(E,2)}const y=v.findIndex(e=>"--build-method"===e||"--method"===e),C=-1===y?"snapshot":v[y+1];if(-1!==y){
if("--build"!==v[0]||y<2||!["immediate","snapshot"].includes(C))throw new Error("--build-method requires --build <target> and either immediate or snapshot.")
;v.splice(y,2)}const B=process.stdin.isTTY&&process.stdout.isTTY?null:f();let S;const _=new AbortController
;function j(){
S?S.abort(new Error("Cancelled. Earlier verified products are preserved.")):(_.abort(new Error("Cancelled.")),
B?.close(),process.exitCode=130)}const A=process.env.BUILDWEAVE_CANCEL_FILE,D=A&&setInterval(()=>{t(A)&&j()
},100).unref();A&&t(A)&&j(),process.on("SIGINT",j),"win32"===process.platform&&process.on("SIGBREAK",j),
process.on("SIGTERM",j);const O=(e,t,r)=>{
r&&"1"===process.env.BUILDWEAVE_ACTIVITY&&console.log("@buildweave-activity "+JSON.stringify({stage:r})),
console.log("[Build System] "+e+"\n  "+t)};async function U(e,t,r=!0){_.signal.throwIfAborted(),S=new AbortController
;try{const r=await a(h,w,e,S.signal,O,{...t,method:C,resultFile:I,context:b})
;return"environment-ready"===r.verificationStatus?console.log(t.automatic?"Environment ready: "+e.label:"Environment ready. Choose "+e.label+" to build."):I||console.log("Build succeeded — verified "+("web"===e.id?"Web":e.label)+" product: "+r.location+"\n  Verification: "+r.verificationStatus),
!0}catch(e){const t=e instanceof c,n=S.signal.aborted?"cancelled":t?"blocked":"failed"
;if(console.error("Build "+n+": "+e.message),e.unresolved||e.releaseError){
console.error(e.releaseError?.message||"Writer settlement is unverified. Keep the checkout and staged files intact."),
e.retained&&console.error("Retained staging: "+e.retained);for(const t of e.unresolved??[]){const e=t.evidence
;console.error(t.file+" | PID "+(e?.pid??"unknown")+" | "+(e?.signal_error||e?.observation_error||t.reason))}
return _.abort(e),B?.close(),process.exitCode=1,!1}return r||(process.exitCode=S.signal.aborted?130:t?2:1),!1}finally{
S=void 0}}try{
if(v.length)if("--help"===v[0])console.log("Web App Build System\n  --list\n  --build <target> [--build-method immediate|snapshot] [--prepare]\n  --prepare <target>"),
console.log("  --certificate list | status | remove\n  --certificate select <thumbprint> <RFC3161-url>"),
console.log("Without arguments: interactive menu (redirected line input supported).");else if("--targets-json"===v[0]&&1===v.length)console.log(JSON.stringify(await i(h,_.signal)));else if("--desktop-targets"===v[0]&&2===v.length){
const{allowDependencyInstall:e}=await d(w);console.log(JSON.stringify(await i(h,_.signal,{selected:v[1],allowInstall:e
})))}else if("--desktop-prepare"===v[0]&&2===v.length){
O("Checking build readiness","Inspecting the selected target dependencies.");const e=(await l(h)).find(e=>e.id===v[1])
;if(!e)throw new Error("Unknown build target: "+v[1]);process.env.npm_config_ignore_scripts="true",await U(e,{
automatic:!0,prepareOnly:!0},!1)}else if("--settings-json"===v[0]&&1===v.length)console.log(JSON.stringify({
allowDependencyInstall:(await d(w)).allowDependencyInstall
}));else if("--dependency-install"===v[0]&&2===v.length&&["on","off"].includes(v[1]))await p(h,w,_.signal,e=>{
e.allowDependencyInstall="on"===v[1]
});else if("--certificate"===v[0])O("Checking certificate settings","selection"===v[1]?"Reading this project’s saved selection.":"Using this project’s selection and CurrentUser Personal store."),
console.log(JSON.stringify(await m(h,w,v,_.signal),null,2));else{
if(!("--list"===v[0]&&1===v.length||"--prepare"===v[0]&&2===v.length||"--build"===v[0]&&(2===v.length||3===v.length&&"--prepare"===v[2])))throw new Error("Invalid arguments. Use --help.")
;if("--list"===v[0])O("Checking build readiness","Inspecting current project dependencies."),
console.log(JSON.stringify(await i(h,_.signal),null,2));else{const e=(await l(h)).find(e=>e.id===v[1])
;if(!e)throw new Error("Unknown build target: "+v[1]);await U(e,{prepare:v.includes("--prepare"),
prepareOnly:"--prepare"===v[0]},!1)}}else await g(h,w,B,U,_.signal)}catch(e){
console.error("Build System failed: "+e.message),process.exitCode=_.signal.aborted?130:1}finally{D&&clearInterval(D),
B?.close()}
