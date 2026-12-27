import { prefix } from "@/lib/navigation";

const themed = new Set(["flower", "search", "external", "moon", "github", "menu", "down", "chevron", "warning", "right", "left", "page-copy", "help", "lock-keyhole"]);
export function Asset({ name }: { name: string }) {
  const src = prefix + "/design/" + name;
  return <>
    <img className={"asset " + name + (themed.has(name) ? " light" : "")} src={src + ".svg"} alt=""/>
    {themed.has(name) && <img className={"asset " + name + " dark"} src={src + "-dark.svg"} alt=""/>}
  </>;
}

export function Brand() {
  return <span className="brand"><Asset name="flower"/>SEER Authority</span>;
}
