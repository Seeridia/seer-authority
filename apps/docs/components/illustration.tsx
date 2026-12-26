import { prefix } from "@/lib/navigation";

export function Illustration() {
  return <picture className="art">
    <source media="(min-width: 631px) and (max-width: 890px)" srcSet={prefix + "/visuals/a.svg"}/>
    <img className="cover" alt="" src={prefix + "/visuals/a-wide.svg"}/>
  </picture>;
}
