export const factorStyles = `
  #factor-form { gap:16px }
  .factor-method { display:flex; gap:10px; justify-content:space-between; align-items:center; flex-wrap:wrap }
  .factor-method strong { font-weight:550 }
  .factor-method .link { color:var(--foreground) }
  .factor-key { display:flex; gap:12px; align-items:center; min-height:96px;
    padding:14px 16px; border-radius:var(--radius-field); background:var(--muted) }
  .factor-key img { width:22px; height:22px }
  #factor details { color:var(--muted-foreground) }
  #factor summary { color:var(--brand); cursor:pointer; font-weight:500; list-style:none; padding-block:4px }
  #factor summary::-webkit-details-marker { display:none }
  #factor details p { margin-top:6px; font-size:13px; line-height:20px }
  @media (max-width:390px) {
    .factor-key { padding:12px; gap:8px }
  }
`;
