import e from"node:fs/promises";import o from"node:path";export async function runtimeEnabled(n,i,t=!1){try{
const p=JSON.parse(await e.readFile(o.join(n,".project-config/components.json"),"utf8"))
;if(1!==p.schema_version||"project_management"!==p.kind)return!1
;const r=(e,o,n)=>e?.components?.some(i=>"WebApp"===i.component_id&&i.children?.some(i=>e===p.desired?i.group_id===o&&i.options?.some(e=>e.option_id===n):i.group_id===o&&i.option_id===n))
;return r(p.desired,"Runtimes",i)&&r(p.applied,"Runtimes",i)&&(!t||r(p.desired,"Tools","WebAppBuildSystem")&&r(p.applied,"Tools","WebAppBuildSystem"))
}catch{return!1}}
