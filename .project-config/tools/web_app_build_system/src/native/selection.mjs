import e from"node:fs/promises";import n from"node:path";export async function runtimeSelection(i,t,o){const s={
id:t?"runner-runtime-tool":"runner-runtime",action:"selection",values:{runtime:"Tauri 2"}};try{
const r=JSON.parse(await e.readFile(n.join(i,".project-config/components.json"),"utf8"))
;if(1!==r.schema_version||"project_management"!==r.kind)throw new Error("Invalid Project manifest.")
;const p=(e,n,i)=>e?.components?.some(t=>"WebApp"===t.component_id&&t.children?.some(t=>e===r.desired?t.group_id===n&&t.options?.some(e=>e.option_id===i):t.group_id===n&&t.option_id===i)),m=p(r.desired,"Runtimes","Tauri2")&&p(r.applied,"Runtimes","Tauri2"),a=!t||p(r.desired,"Tools","WebAppBuildSystem")&&p(r.applied,"Tools","WebAppBuildSystem")
;return m&&a?{enabled:!0,hints:[]}:{enabled:!1,
hints:["Select Web App > Runtimes > Tauri 2"+(t?" and Tools > Web App Build System":"")+", then Review/Apply in Project Settings.",o],
requirements:[s]}}catch(e){return{enabled:!1,
hints:["Restore the portable .project-config/components.json manifest and Apply Tauri 2 selection"+(t?" with Web App Build System":"")+": "+e.message,o],
requirements:[{...s,diagnostic:e.message}]}}}
