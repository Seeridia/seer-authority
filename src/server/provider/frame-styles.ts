export const styles = `
  :root { color-scheme:light; --fg:#121317; --blue:#1e53b0; --muted:#505b6d;
    --line:#dfe6e3; --border:#d1d8df; --accent:#dbe3f2 }
  * { box-sizing:border-box }
  [hidden] { display:none !important }
  body { display:grid; grid-template-columns:minmax(0,1fr); min-height:100dvh; margin:0; color:var(--fg);
    font:14px/22px "Noto Sans SC","PingFang SC","Microsoft YaHei",system-ui,sans-serif }
  main,section,article,form,.stack { display:grid; min-width:0; grid-template-columns:minmax(0,1fr); gap:16px }
  main { width:100%; max-width:438px; background:#fff; border-radius:18px; gap:24px; padding:24px; margin:auto; overflow-wrap:anywhere }
  .person { padding:22px; border:1px solid var(--line); border-radius:14px }
  header,footer,.brand,.row,.person,.permission,button { display:flex; align-items:center; gap:12px }
  header { font-size:16px; line-height:24px; font-weight:500 }
  header bdi,.person .stack { flex:1; min-width:0 }
  footer { justify-content:center; color:var(--muted); gap:6px; font-size:12px; line-height:18px }
  footer img { width:18px; height:18px }
  h1,p { margin:0 }
  h1 { font-size:26px; line-height:38px; letter-spacing:-.02em }
  p { color:var(--muted) }
  .lead, label { display:grid; gap:8px }
  label { font-weight:500 }
  input,button { color:inherit; font:inherit; min-width:0 }
  input { width:100%; height:46px; padding:0 14px; border:1px solid var(--border); border-radius:10px;
    font-size:16px; font-weight:400; background:white }
  input::placeholder { color:var(--muted); font-size:14px }
  .email { position:relative }
  .email img { position:absolute; left:14px; bottom:14px }
  .email input { padding-left:42px }
  button { border:0; border-radius:10px; background:var(--blue); color:white; min-height:44px;
    padding:9px 16px; gap:8px; font-size:15px; font-weight:500; cursor:pointer; justify-content:center }
  .outline,.person { background:white; color:var(--fg); border:1px solid var(--border) }
  .person { padding:16px; border-color:var(--line); border-radius:14px; text-align:left; gap:12px; min-height:76px }
  .person .stack,.permission .stack { gap:4px }
  .person strong,.permission strong { font-weight:500 }
  small { color:var(--muted); font-size:13px; line-height:20px; font-weight:400 }
  .link,.close { background:none; color:var(--blue); padding:0; min-height:22px; font-size:14px;
    border-radius:4px; justify-self:start }
  .center { justify-self:center }
  .close { padding:6px; margin:-6px }
  .row { gap:10px }
  .row > :last-child { flex:1 }
  button:hover { filter:brightness(.93) }
  .link:hover,.close:hover { background:#f1f5fa }
  :focus-visible { outline:2px solid var(--blue); outline-offset:2px }
  [aria-busy=true] button { opacity:.65; cursor:wait }
  [role=alert] { color:#a12523 }
  .tag,.tile,.avatar { background:var(--accent); color:var(--blue); font-weight:500;
    display:grid; place-items:center; flex-shrink:0; width:36px; height:36px; border-radius:10px }
  .tag { width:fit-content; max-width:100%; padding:4px 9px; height:auto; font-size:12px; line-height:18px; border-radius:6px }
  .tag.ok { background:#e7f6ed; color:#176342 }
  .avatar { width:42px; height:42px; font-size:16px }
  .permission { gap:14px; padding:10px 0; min-height:64px }
  .permission .stack { flex:1 }
  .permission + .permission { border-top:1px solid var(--line); padding-top:16px }
  .note { display:flex; gap:10px; align-items:center; background:#fff6dd; color:#924500; padding:12px 15px; border-radius:10px; font-size:13px }
  .step { display:flex; align-items:baseline; gap:14px }
  .step code { color:var(--blue) }
  .otp { position:relative; display:grid; grid-template-columns:repeat(6,minmax(0,1fr)); gap:8px }
  .otp span { background:#fff; border:1px solid var(--line); border-radius:8px; height:50px; display:grid;
    place-items:center; font:500 24px/32px ui-monospace,monospace }
  .otp input { position:absolute; inset:0; height:100%; opacity:0; cursor:text }
  .otp:focus-within { outline:2px solid var(--blue) }

.profile-switch { appearance:none; flex:none; position:relative; width:44px; height:26px; padding:0; border:0; border-radius:99px; background:var(--muted); cursor:pointer }
.profile-switch::before { content:""; position:absolute; left:4px; top:4px; width:18px; height:18px; border-radius:50%; background:#fff }
.profile-switch:checked { background:var(--blue) }
.profile-switch:checked::before { transform:translateX(18px) }
.profile-switch:focus-visible { outline:2px solid var(--blue); outline-offset:3px }
  @media(max-width:390px) {
    main { padding:14px; gap:14px }
    .person { padding:14px }
    .otp { gap:4px }
    h1 { font-size:22px; line-height:32px }
  }
  @media(max-width:300px) {
    main,.person { padding:8px }
    .row { flex-wrap:wrap }
    .row > button { flex-basis:100% }
  }
`;
