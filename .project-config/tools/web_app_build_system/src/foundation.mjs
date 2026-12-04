import o from"node:fs/promises";import e from"node:path";export const VITE="ViteVanillaTS";function t(o,e=!1){
if(!o)return VITE
;const t=(o.children||[]).filter(o=>"Foundation"===o.group_id),n=e?t.map(o=>o.option_id):t.flatMap(o=>o.options.map(o=>o.option_id))
;if(!t.length)return VITE;const r=[VITE]
;if(1!==n.length||!r.includes(n[0]))throw new Error("Foundation requires exactly one supported selection. Review Project Settings.")
;return n[0]}export async function foundation(n,{requireApplied:r=!1}={}){let i;try{
i=JSON.parse(await o.readFile(e.join(n,".project-config/components.json"),"utf8"))}catch(o){
if("ENOENT"===o.code)return VITE
;if(o instanceof SyntaxError)throw new Error("Invalid Project Composition metadata. Restore this checkout’s project manifest.")
;throw o}
if(1!==i.schema_version||"project_management"!==i.kind||!Array.isArray(i.desired?.components)||!Array.isArray(i.applied?.components))throw new Error("Invalid Project Composition metadata. Restore this checkout’s project manifest.")
;const a=i.desired.components.find(o=>"WebApp"===o.component_id),p=i.applied.components.find(o=>"WebApp"===o.component_id),s=t(a)
;if(p&&s!==t(p,!0))throw new Error("Foundation conversion is unsupported. Restore the initialized Foundation or create a separate project.")
;return s}
