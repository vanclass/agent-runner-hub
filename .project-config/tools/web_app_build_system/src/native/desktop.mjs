import i from"node:fs/promises";import e from"node:path";export async function desktopFeatures(t){let o;try{
o=JSON.parse(await i.readFile(e.join(t,".project-config/components.json"),"utf8"))}catch(i){
if("ENOENT"===i.code)return[];throw i}
const a=(i,e)=>i?.components?.filter(i=>"WebApp"===i.component_id).flatMap(i=>i.children||[]).filter(i=>"Tools"===i.group_id).flatMap(i=>e?[i.option_id]:i.options.map(i=>i.option_id))||[],n=a(o.desired,!1),p=a(o.applied,!0)
;return[["DesktopTerminal","desktop-terminal"],["TauriNativeIO","native-io"]].filter(([i])=>n.includes(i)&&p.includes(i)).map(([,i])=>i)
}export async function stageDesktop(t,o,a){const n=await desktopFeatures(t);if(n.length&&(a.build||={},
a.build.features=[...new Set([...a.build.features||[],...n])],n.includes("native-io"))){
const n=e.join(t,".project-config/managed/web-app-desktop/io/capability.json"),p=JSON.parse(await i.readFile(n,"utf8"))
;await i.writeFile(e.join(o,"capabilities/desktop-native-io.json"),JSON.stringify(p),{flag:"wx"}),
a.app?.security?.capabilities&&a.app.security.capabilities.push(p.identifier)}}
