import { useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { LoginCard, useSeer } from "./login";

function Login({ host }: { host: HTMLElement }) {
  const auth = useSeer(host.getAttribute("target") ?? "home");
  const variant = host.getAttribute("variant");
  const { phase, profile, confirmed } = auth;
  useEffect(() => {
    if (phase === "loading") return;
    host.dispatchEvent(
      new CustomEvent("seer-change", {
        bubbles: true,
        detail: { phase, profile, confirmed: !!profile && (variant !== "continue" || confirmed) },
      }),
    );
  }, [phase, profile, confirmed, host, variant]);
  return (
    <LoginCard
      auth={auth}
      variant={variant === "button" || variant === "continue" ? variant : "card"}
    />
  );
}

class SeerLogin extends HTMLElement {
  private root?: Root;
  connectedCallback() {
    if (this.root) return;
    const shadow = this.shadowRoot ?? this.attachShadow({ mode: "open" });
    const style = document.createElement("link");
    style.rel = "stylesheet";
    style.href = "/embed/login.css";
    const content = document.createElement("div");
    shadow.replaceChildren(style, content);
    this.root = createRoot(content);
    this.root.render(<Login host={this} />);
  }
  disconnectedCallback() {
    this.root?.unmount();
    this.root = undefined;
  }
}

if (!customElements.get("seer-login")) customElements.define("seer-login", SeerLogin);
