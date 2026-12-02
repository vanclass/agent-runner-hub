import e from"node:fs/promises";import o from"node:path";import{fileURLToPath as r}from"node:url"
;export const VITE="ViteVanillaTS";export const ASTRO="AstroTS"
;const t=new Set(["Frameworks","Runtimes","Styling","UIIcons","Tools"]);export function generatedMetadataDirectories(e){
return e===ASTRO?[".astro"]:[]}function n(e,o=!1){if(!e)return VITE
;const r=(e.children||[]).filter(e=>"Foundation"===e.group_id),n=o?r.map(e=>e.option_id):r.flatMap(e=>e.options.map(e=>e.option_id))
;if(!r.length)return VITE
;if(1!==n.length||![VITE,ASTRO].includes(n[0]))throw new Error("Foundation requires exactly one supported selection. Review Project Settings.")
;const i=(e,o)=>"Frameworks"===e&&"React"===o||"Styling"===e&&"TailwindCSS"===o||"Tools"===e&&["WebAppBuildSystem","ReleasePipeline"].includes(o)
;if(n[0]===ASTRO&&(e.children||[]).some(e=>t.has(e.group_id)&&(o?!i(e.group_id,e.option_id):e.options?.some(o=>!i(e.group_id,o.option_id)))))throw new Error("Astro supports React, Tailwind CSS, Web App Build System and Release Pipeline. Preserve the project and resolve unsupported selections.")
;return n[0]}export async function foundation(r,{requireApplied:t=!1}={}){let i;try{
i=JSON.parse(await e.readFile(o.join(r,".project-config/components.json"),"utf8"))}catch(e){
if("ENOENT"===e.code)return VITE;throw e}
if(1!==i.schema_version||"project_management"!==i.kind||!Array.isArray(i.desired?.components)||!Array.isArray(i.applied?.components))throw new Error("Invalid Project Composition metadata. Restore this checkout’s project manifest.")
;const s=i.desired.components.find(e=>"WebApp"===e.component_id),p=i.applied.components.find(e=>"WebApp"===e.component_id),a=n(s)
;if(t&&a===ASTRO&&!p)throw new Error("Astro Foundation is not applied yet. Finish New Project or the reviewed Settings Apply before launching.")
;if(p&&a!==n(p,!0))throw new Error("Foundation conversion is unsupported. Restore the initialized Foundation or create a separate project.")
;return a}if(process.argv[1]&&o.resolve(process.argv[1])===r(import.meta.url))try{
const i=await foundation(process.cwd(),{requireApplied:!0});console.log(JSON.stringify(generatedMetadataDirectories(i)))
}catch(s){console.error(s.message),process.exitCode=1}
