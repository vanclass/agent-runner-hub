import i from"node:fs/promises";import n from"node:os";import e from"node:path"
;import{desktopAdapter as t}from"../tauri.mjs";import{copyNsis as r}from"./nsis.mjs"
;import{verifyProducts as s}from"./products.mjs"
;import{resolveSigning as a,signingOverride as o,signProducts as d}from"../signing/build.mjs"
;export const tauriAdapter=t({id:"windows-tauri",label:"Windows / Tauri 2",platform:"windows",expectedPlatform:"win32",
workspace:async()=>i.mkdtemp(e.join(await i.realpath(process.env.BUILDWEAVE_WEB_TEMP||n.tmpdir()),"runner-tauri-")),
preflight:async({root:i,config:n,signal:e,stage:t})=>(n?.windowsSigning&&t("Resolving Windows signing","Checking the selected CurrentUser certificate and signing tools; Ctrl+C cancels."),
a(i,n?.windowsSigning,e)),
packaging:async({root:n,backend:t,frontend:a,cargoOutput:c,environment:g,preflight:l,env:p,signal:u,stage:f})=>(await r(g,c,n,u),
{frontendDist:e.relative(t,a).split(e.sep).join("/"),bundle:{active:!0,targets:["nsis"],useLocalToolsDir:!0,windows:o(l)
},args:["--bundles","nsis","--ci"],waitForTree:!0,onSettlement(){
f("Waiting for native processes to exit","Packaging returned. Checking for unfinished writes before verification. Ctrl+C cancels.","package")
},env:l?{...p,TAURI_WINDOWS_SIGNTOOL_PATH:l.signtool}:p,async verify(n,t,r,a){
const o=e.join(n,"bundle/nsis"),c=(await i.readdir(o)).filter(i=>i.endsWith("-setup.exe"))
;if(1!==c.length)throw new Error("Expected one newly generated NSIS installer in the selected target output.")
;const g=r.binary+".exe";await i.mkdir(t),await i.copyFile(e.join(n,g),e.join(t,g),i.constants.COPYFILE_EXCL),
await i.copyFile(e.join(o,c[0]),e.join(t,c[0]),i.constants.COPYFILE_EXCL);let p={status:"unsigned",
publicCaTrust:"not-applicable"}
;return l&&(f("Signing and verifying Windows products","Verifying EXE, NSIS installer and embedded application signatures and RFC 3161 timestamps; Ctrl+C cancels.","verify"),
p=await d(t,l,g,c[0],u,a)),
f("Verifying native products","Checking product architecture, identity and integrity. Windows signing: "+p.status+". Installation and GUI execution are unverified.","verify"),
s(t,{...r,signatureStatus:p.status,signing:p})}})});
