// The isolated frame cannot load the application's stylesheets or fonts.
export const styles = `
  :root {
    color-scheme:light;
    --card:#fff; --foreground:#1b1c1f; --muted:#f5f6f8; --muted-foreground:#626771;
    --primary:var(--foreground); --primary-foreground:#fff; --primary-hover:#313339;
    --border:#e7e9ed; --brand:#1e53b0; --ring:#397dde; --accent:#e4efff;
    --destructive:#b43225; --success:#30674f; --success-soft:#e9f4ed;
    --warning:#88530e; --warning-soft:#fff6dd; --app-icon:var(--muted);
    --radius-card:28px; --radius-field:16px; --radius-compact:20px; --gap-grid:20px; --pad-card:28px
  }
  @media (prefers-color-scheme:dark) {
    :root {
      color-scheme:dark;
      --card:#202125; --foreground:#f6f7f9; --muted:#292b30; --muted-foreground:#b2b6c1;
      --primary-foreground:#141518; --primary-hover:#dadde4;
      --border:#393c43; --brand:#99c7ff; --ring:#99c7ff; --accent:#333942;
      --destructive:#ffa69b; --success:#9bceb5; --success-soft:#143126;
      --warning:#f6cc74; --warning-soft:#3d3019
    }
    img { filter:brightness(0) invert(.95) }
    footer img,.link img { filter:brightness(1.9) saturate(.7) }
  }
  * { box-sizing:border-box }
  [hidden] { display:none !important }
  body { display:grid; grid-template-columns:minmax(0,1fr); min-height:100dvh; margin:0; color:var(--foreground);
    font:14px/22px "Noto Sans SC","PingFang SC","Microsoft YaHei",system-ui,sans-serif }
  main,section,article,form,.stack,.lead,label,.secret { display:grid; min-width:0; grid-template-columns:minmax(0,1fr); gap:var(--gap-grid) }
  main { width:100%; max-width:438px; background:var(--card); border-radius:var(--radius-card); gap:24px;
    padding:var(--pad-card); margin:auto; overflow-wrap:anywhere }
  header,footer,.row,.links,.person,.permission,button { display:flex; align-items:center; gap:12px }
  header { font-size:16px; line-height:22px; font-weight:550 }
  header .stack,.person .stack,.permission .stack { flex:1; gap:2px }
  header small { line-height:18px }
  footer { justify-content:center; color:var(--muted-foreground); gap:6px; font-size:12px; line-height:18px }
  footer img { width:16px; height:16px }
  img { flex:none }
  @media (prefers-color-scheme:light) {
    .tile img,.factor-key img,.outline img { filter:brightness(0) opacity(.88) }
  }
  h1,p { margin:0 }
  h1 { font-size:22px; line-height:32px; letter-spacing:-.02em }
  p,small { color:var(--muted-foreground) }
  small { font-size:13px; line-height:20px; font-weight:400 }
  .lead,label,.secret { gap:8px }
  #expired { justify-items:center; text-align:center }
  #expired .tile { width:52px; height:52px; border-radius:var(--radius-compact) }
  #back { display:none }
  label { font-weight:500 }
  input,button { color:inherit; font:inherit; min-width:0; margin:0 }
  input { width:100%; height:46px; padding:0 14px; border:1px solid var(--border); border-radius:var(--radius-field);
    font-size:16px; font-weight:400; background:var(--muted); scroll-margin-block:16px 86px }
  input::placeholder { color:var(--muted-foreground); font-size:14px; opacity:1 }
  .email,.secret { position:relative }
  .email img { position:absolute; left:14px; bottom:14px; pointer-events:none }
  .email input { padding-left:42px }
  .secret input { padding-right:46px }
  button { border:0; border-radius:999px; background:var(--primary); color:var(--primary-foreground); min-height:44px;
    padding:9px 16px; gap:8px; font-size:15px; font-weight:500; cursor:pointer; justify-content:center; overflow-wrap:anywhere }
  button:enabled:hover { background:var(--primary-hover) }
  .outline { background:var(--card); color:var(--foreground); border:1px solid var(--border) }
  [data-get-key]::before { content:""; width:18px; height:18px; background:currentColor;
    mask:url("/api/v1/frame/assets/key") center / contain no-repeat }
  .outline:enabled:hover,.link:enabled:hover,.close:enabled:hover { background:var(--muted) }
  .person { background:var(--muted); color:var(--foreground); padding:16px; border-radius:var(--radius-compact);
    text-align:left; gap:12px; min-height:76px }
  .person:enabled:hover,.reveal:enabled:hover { background:var(--accent) }
  .person strong,.permission strong { font-weight:550 }
  .links { flex-wrap:wrap; justify-content:space-between; gap:8px 12px }
  .link,.close,.reveal { background:none; color:var(--brand); padding:0; min-height:32px; font-size:14px;
    border-radius:8px; justify-self:start }
  .link { margin-block:-4px; text-align:start }
  .center { justify-self:center }
  .close,.reveal { width:40px; height:40px; flex:none; border-radius:50%; color:var(--foreground) }
  .close { margin-inline-end:-10px }
  .reveal { position:absolute; right:3px; bottom:3px }
  .secret input[type=password] + .reveal .slash { display:none }
  .row > :first-child { min-width:110px }
  .row > :last-child { flex:1 }
  button:disabled,[aria-busy=true] button { opacity:.65; cursor:wait }
  :focus-visible,input:focus { outline:2px solid var(--ring); outline-offset:2px }
  section:focus { outline:none }
  input[aria-invalid] { border-color:var(--destructive); outline-color:var(--destructive) }
  [role=alert] { color:var(--destructive); font-size:13px; line-height:20px }
  form [role=alert] { margin-top:-10px }
  .tag,.tile,.avatar { background:var(--app-icon); font-weight:500; display:grid; place-items:center; flex:none;
    width:40px; height:40px; border-radius:var(--radius-field) }
  .tag { width:fit-content; max-width:100%; padding:4px 10px; height:auto; font-size:12px; line-height:18px;
    border-radius:999px; color:var(--brand); background:var(--accent) }
  .tag.ok { background:var(--success-soft); color:var(--success) }
  .avatar { background:var(--card); font-size:16px }
  .switch-label { color:var(--brand); font-size:14px }
  .permission { padding:10px 0; min-height:64px }
  .permission + .permission { border-top:1px solid var(--border) }
  .note { display:flex; gap:10px; align-items:center; background:var(--warning-soft); color:var(--warning);
    padding:12px 15px; border-radius:var(--radius-field); font-size:13px }
  .step { display:flex; align-items:baseline; gap:14px }
  .step code { color:var(--brand) }
  .otp { position:relative; display:grid; grid-template-columns:repeat(6,minmax(0,1fr)); gap:8px }
  .otp span { background:var(--muted); border-radius:14px; height:52px; display:grid; place-items:center;
    font:500 24px/32px ui-monospace,monospace }
  .otp input { position:absolute; inset:0; height:100%; padding:0; opacity:0; cursor:text }
  .otp:focus-within span { box-shadow:inset 0 0 0 1px var(--ring) }
  .otp:has([aria-invalid]) span { box-shadow:inset 0 0 0 1px var(--destructive) }
  .profile-switch { appearance:none; flex:none; position:relative; width:44px; height:26px; padding:0;
    border:0; border-radius:99px; background:var(--muted-foreground); cursor:pointer }
  .profile-switch::before { content:""; position:absolute; left:4px; top:4px; width:18px; height:18px;
    border-radius:50%; background:var(--card) }
  .profile-switch:checked { background:var(--primary) }
  .profile-switch:checked::before { transform:translateX(18px) }
  @media (max-width:390px), (max-height:440px) {
    :root { --pad-card:16px; --gap-grid:16px; --radius-card:var(--radius-compact) }
    main { gap:18px }
    .person { padding:12px; gap:8px }
    .otp { gap:6px }
    .otp span { border-radius:12px }
    .row > button { padding-inline:10px }
  }
  @media (max-width:300px) {
    :root { --pad-card:10px }
    .row { flex-wrap:wrap; gap:8px }
    .row > button { flex-basis:100%; min-width:0 }
    header,.permission { gap:8px }
    .otp { gap:4px }
    .otp span { height:44px; font-size:20px }
  }
`;
