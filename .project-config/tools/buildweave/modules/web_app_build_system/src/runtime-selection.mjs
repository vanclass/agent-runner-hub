import e from"node:fs/promises";import n from"node:path";export async function runtimeSelection(o,t,i,r){const s={
id:"runner-runtime",action:"selection",values:{runtime:i}};try{
const p=JSON.parse(await e.readFile(n.join(o,".project-config/components.json"),"utf8"))
;if(1!==p.schema_version||"project_management"!==p.kind)throw new Error("Invalid Project manifest.")
;const a=(e,n)=>e?.components?.some(e=>"WebApp"===e.component_id&&e.children?.some(e=>"Runtimes"===e.group_id&&(n?e.option_id===t:e.options?.some(e=>e.option_id===t))))
;return a(p.desired,!1)&&a(p.applied,!0)?{enabled:!0,hints:[]}:{enabled:!1,
hints:["Select Web App > Runtimes > "+i+", then Review/Apply in Project Settings.",r].filter(Boolean),requirements:[s]}
}catch(e){return{enabled:!1,
hints:["Restore the portable .project-config/components.json manifest and Apply "+i+": "+e.message,r].filter(Boolean),
requirements:[{...s,diagnostic:e.message}]}}}
