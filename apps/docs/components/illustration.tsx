import { Fingerprint, KeyRound, ShieldCheck } from "lucide-react";

export function Illustration() {
  return (
    <svg className="illustration" aria-hidden="true" viewBox="0 0 540 356" fill="none">
      <defs>
        <linearGradient id="face" x1="0" y1="0" x2=".75" y2=".85">
          <stop stopColor="#97dfff"/><stop offset=".42" stopColor="#4489ff"/><stop offset="1" stopColor="#1749ed"/>
        </linearGradient>
        <linearGradient id="edge">
          <stop stopColor="#2c69ff"/><stop offset=".46" stopColor="#194bdb"/>
          <stop offset=".51" stopColor="#3676ff"/><stop offset=".6" stopColor="#1543b9"/><stop offset="1" stopColor="#2662fe"/>
        </linearGradient>
        <linearGradient id="glass" x1=".8" y1="0" x2=".2" y2="1">
          <stop stopColor="#4589fb" stopOpacity=".5"/><stop offset=".45" stopColor="#79b9ff" stopOpacity=".35"/>
          <stop offset="1" stopColor="#ceefff" stopOpacity=".15"/>
        </linearGradient>
        <linearGradient id="shine">
          <stop stopColor="white" stopOpacity=".64"/><stop offset=".58" stopColor="white" stopOpacity="0"/>
        </linearGradient>
        <filter id="shadow" x="-60%" y="-70%" width="220%" height="240%">
          <feGaussianBlur stdDeviation="13"/>
        </filter>
        <path id="tile" d="M-132 -8 -15 -72 Q0 -80 15 -72 L132 -8 Q147 0 132 8 L15 72 Q0 80 -15 72 L-132 8 Q-147 0 -132 -8Z"/>
        <path id="rim" d="M-139.5 0V10 Q-139.5 14 -132 18L-15 82Q0 90 15 82L132 18Q139.5 14 139.5 10V0" />
        <path id="blade" d="M-3-10-17-49-1-65 16-55 4-11Z"/>
        <pattern id="points" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1" fill="currentColor" opacity=".31"/>
        </pattern>
        <radialGradient id="fade"><stop offset=".4" stopColor="white"/><stop offset="1"/></radialGradient>
        <mask id="field"><ellipse cx="270" cy="178" rx="270" ry="178" fill="url(#fade)"/></mask>
      </defs>
      <path fill="url(#points)" mask="url(#field)" d="M0 0h540v356H0z"/>
      <g stroke="currentColor" opacity=".45">
        <path d="m48 225 314-174m-238 243L468 106M72 106l339 187M168 47l313 172" strokeDasharray="4 5"/>
        <path d="M85 101v47l104 57m168 13 87-48v-46M114 251l36-20 107 59 107-59 69 38"/>
        <path d="M39 178h12m-6-6v12M387 58h12m-6-6v12M451 238h12m-6-6v12M172 288h12m-6-6v12"/>
      </g>
      <g transform="translate(265,118)" strokeLinejoin="round">
        <use href="#tile" y="128" filter="url(#shadow)" fill="#2672ff" opacity=".28"/>
        {[105, 55].map((y) => (
          <g key={y} transform={`translate(0,${y})`} stroke="currentColor">
            <use href="#rim" fill="url(#glass)"/>
            <use href="#tile" fill="url(#glass)"/>
            <use href="#tile" transform="scale(.87)" strokeDasharray="4 5" opacity=".65"/>
            <path d="M-139 2 -15 70Q0 78 15 70L139 2" stroke="white" opacity=".7"/>
          </g>
        ))}
        <path d="M-131 10v102M131 10v102M0 86v104" stroke="currentColor" strokeDasharray="3 4"/>
        <use href="#tile" y="38" filter="url(#shadow)" fill="#0f48fb" opacity=".52"/>
        <use href="#rim" fill="url(#edge)" stroke="#1340be"/>
        <use href="#tile" fill="url(#face)" stroke="#4b93ff"/>
        <use href="#tile" transform="scale(.98)" stroke="#addcff" strokeWidth="1.5"/>
        <use href="#tile" transform="scale(.85)" stroke="#cfe7ff" opacity=".5"/>
        <use href="#tile" fill="url(#shine)"/>
        <g transform="scale(1.16 .66)" fill="white">
          {Array.from({ length: 8 }, (_, i) => <use key={i} href="#blade" transform={`rotate(${45 * i})`}/>)}
        </g>
      </g>
      {([[85, 101, Fingerprint], [444, 124, KeyRound], [102, 258, ShieldCheck]] as const).map(([x, y, Icon]) => (
        <g key={String(x)} transform={`translate(${x} ${y})`}>
          <rect x="-22" y="-20" width="44" height="44" rx="12" fill="currentColor" opacity=".13"/>
          <rect x="-22" y="-22" width="44" height="44" rx="12" fill="var(--paper)" stroke="currentColor" strokeOpacity=".6"/>
          <Icon x="-12" y="-12" size={24} strokeWidth={1.7} color="var(--blue)" />
        </g>
      ))}
      <g fill="currentColor">
        <circle cx="185" cy="149" r="3"/><circle cx="444" cy="170" r="3"/><circle cx="433" cy="269" r="3"/>
      </g>
    </svg>
  );
}
