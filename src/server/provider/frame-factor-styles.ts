export const factorStyles = `
  #factor-form { gap:14px }
  .factor-method { display:flex; gap:10px; justify-content:space-between; align-items:center; flex-wrap:wrap }
  .factor-method strong { font-weight:600 }
  .factor-key { display:flex; gap:12px; align-items:center; min-height:96px;
    padding:14px 16px; border-radius:14px; background:#f0f2f6 }
  .factor-key img { width:22px; height:22px; flex-shrink:0 }
  #factor-form button:disabled { cursor:wait; opacity:.6 }
  #factor-form .otp { padding:16px; gap:6px }
  #factor-form .otp span { min-width:0 }
  #factor details { color:var(--muted); text-align:center }
  #factor summary { color:var(--blue); cursor:pointer; font-weight:500; list-style:none }
  #factor summary::-webkit-details-marker { display:none }
  #factor details p { margin-top:6px; font-size:13px; line-height:20px }
  @media(max-width:390px) {
    #factor-form .otp { padding:10px; gap:4px }
    #factor-form .otp span { height:42px; font-size:20px }
    .factor-key { padding:12px; gap:8px }
  }
`;
