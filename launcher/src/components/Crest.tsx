interface CrestProps {
  className?: string;
}

/** Sello de reino: propio del launcher, no reproduce logotipos de Blizzard. */
export function Crest({ className }: CrestProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 128 128"
      role="img"
      aria-label="Sello de la Forja del Reino"
    >
      <defs>
        <linearGradient id="crestGold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f4dc9c" />
          <stop offset="0.44" stopColor="#c89b50" />
          <stop offset="1" stopColor="#775121" />
        </linearGradient>
        <linearGradient id="crestSteel" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#293243" />
          <stop offset="0.5" stopColor="#131a28" />
          <stop offset="1" stopColor="#080c14" />
        </linearGradient>
        <radialGradient id="crestEmber" cx="50%" cy="44%" r="60%">
          <stop offset="0" stopColor="#e1743d" stopOpacity="0.42" />
          <stop offset="0.52" stopColor="#a53b25" stopOpacity="0.12" />
          <stop offset="1" stopColor="#090c14" stopOpacity="0" />
        </radialGradient>
        <filter id="crestShadow" x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx="0" dy="5" stdDeviation="5" floodColor="#000" floodOpacity="0.55" />
        </filter>
      </defs>
      <path d="M64 5 L114 21 V62 C114 93 91 112 64 123 C37 112 14 93 14 62 V21 Z" fill="url(#crestSteel)" stroke="url(#crestGold)" strokeWidth="4" filter="url(#crestShadow)" />
      <path d="M64 14 L105 27 V62 C105 87 86 103 64 113 C42 103 23 87 23 62 V27 Z" fill="url(#crestEmber)" stroke="#8e6c3a" strokeWidth="1.2" />
      <circle cx="64" cy="61" r="32" fill="none" stroke="url(#crestGold)" strokeWidth="1.6" strokeDasharray="2.4 4" opacity="0.82" />
      <circle cx="64" cy="61" r="25.5" fill="#0c111c" stroke="#b88a44" strokeWidth="1.1" />
      <g fill="none" stroke="url(#crestGold)" strokeLinecap="square" strokeLinejoin="miter">
        <path d="M55 44 V82 M55 46 H76 L72 52 H55 M55 61 H69" strokeWidth="4" />
        <path d="M43 76 L47 71 M85 76 L81 71" strokeWidth="2" opacity="0.8" />
      </g>
      <g fill="#f2d695">
        <circle cx="64" cy="22" r="1.6" />
        <circle cx="31" cy="55" r="1.4" />
        <circle cx="97" cy="55" r="1.4" />
        <circle cx="64" cy="100" r="1.6" />
      </g>
      <path d="M64 108 L64 116" stroke="#e3b76c" strokeWidth="2" opacity="0.7" />
    </svg>
  );
}
