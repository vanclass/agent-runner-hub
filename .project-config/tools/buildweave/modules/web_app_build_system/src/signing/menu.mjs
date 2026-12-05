import e from"node:readline/promises"
;import{certificates as t,localSettings as i,signingSelection as c,selectCertificate as n,requireCertificate as s}from"./certificates.mjs"
;async function r(t,i){const c="RFC 3161 endpoint (HTTP/S; B / Esc / empty: Back): ";if(t)return console.log(c),t.next()
;const n=e.createInterface({input:process.stdin,output:process.stdout});try{return await n.question(c,{signal:i})
}finally{n.close()}}export async function certificateMenu(e,o,a,l,u){let d="refresh";for(;;){l.throwIfAborted(),
console.log("[Build System] Checking Windows certificates in CurrentUser\\My...");let f,m,h=[];try{h=await t(e,l)
}catch(e){l.throwIfAborted(),f=e.message}const p=(await i(o)).windowsSigning;let g="Unsigned — no certificate selected"
;try{m=c(p)}catch(e){g="Invalid selection: "+e.message}if(m)try{g="Selected: "+s(h,m).subject}catch(e){
g="Invalid selection: "+e.message}const b=[{id:"refresh",label:"Refresh status and certificate list"},{id:"remove",
label:"Remove selection — future Windows/Tauri builds will be unsigned"},...h.map(e=>({id:e.thumbprint,label:e.subject,
certificate:e}))].map((e,t)=>({...e,hostReadiness:"ready",implementationStatus:"implemented",
selectionShortcut:String(t+1)})),w={footer:"Up/Down: Select | Enter/Number: Choose | B/Q/Esc: Back",
lines:(e,t)=>["Windows code-signing certificates","","Project status: "+g,...m?["Thumbprint: "+m.thumbprint,"Timestamp endpoint: "+m.timestampUrl]:[],"Store: CurrentUser\\My | Key access is proven during signing","",...f?["Certificate discovery unavailable: "+f]:[],...e.flatMap(e=>["  "+(e.id===t?"> ":"  ")+e.selectionShortcut+". "+e.label,...e.certificate?["      Thumbprint: "+e.id,"      Expires: "+e.certificate.notAfter+" | "+(e.certificate.usable?"Usable (key access untested)":"Unavailable: expired/not yet valid/private key missing")]:[]]),...h.length?[]:["  No code-signing certificates found."],"Number / Enter: Choose certificate or action","Up / Down: Select","B / Q / Esc: Back"]
},y=await u(b,d,a,l,w);if(d=y.selected,["q","b","back","exit","0","escape","cancel","",""].includes(y.choice))return
;const C=b.find(e=>""===y.choice?e.id===d:e.selectionShortcut===y.choice||e.id.toLowerCase()===y.choice);if(C){d=C.id
;try{if("refresh"===C.id)continue
;if("remove"===C.id)console.log("[Build System] Removing certificate selection; waiting for this checkout’s build to finish if needed. Ctrl+C cancels."),
await n(e,o,l,null),console.log("Certificate selection removed. Future Windows/Tauri products: unsigned.");else{s(h,{
thumbprint:C.id});const t=(await r(a,l))?.trim()
;if(!t||["b","back","q","exit","escape",""].includes(t.toLowerCase()))continue
;console.log("[Build System] Saving certificate selection; waiting for this checkout’s build to finish if needed. Ctrl+C cancels."),
await n(e,o,l,{thumbprint:C.id,timestampUrl:t}),console.log("Certificate selected: "+C.label+"\n  Thumbprint: "+C.id)}
}catch(e){l.throwIfAborted(),console.error("Certificate action failed: "+e.message)}}}}
export async function certificateCli(e,i,c,s){
const{certificateStatus:r,savedCertificate:o}=await(import("./certificates.mjs")),a=c[1]
;if("selection"===a&&2===c.length)return{selected:await o(i)};if("list"===a&&2===c.length)return t(e,s)
;if("status"===a&&2===c.length)return r(e,i,s);if("remove"===a&&2===c.length)return await n(e,i,s,null),{
status:"unsigned",selected:null};if("select"===a&&4===c.length)return await n(e,i,s,{thumbprint:c[2],timestampUrl:c[3]
}),r(e,i,s);throw new Error("Use --certificate list | status | remove | select <thumbprint> <RFC3161-url>.")}
