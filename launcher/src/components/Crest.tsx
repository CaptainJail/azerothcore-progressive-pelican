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
        <linearGradient id="crestGold" x1="0" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#f7e3ae" />
          <stop offset="0.42" stopColor="#c9a25e" />
          <stop offset="1" stopColor="#6f4d20" />
        </linearGradient>
        <linearGradient id="crestSteel" x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stopColor="#203349" />
          <stop offset="0.48" stopColor="#0d1725" />
          <stop offset="1" stopColor="#05090f" />
        </linearGradient>
        <linearGradient id="crestIce" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#cfe9fa" stopOpacity="0.55" />
          <stop offset="0.5" stopColor="#7fb8dc" stopOpacity="0.12" />
          <stop offset="1" stopColor="#7fb8dc" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="crestEmber" cx="50%" cy="62%" r="58%">
          <stop offset="0" stopColor="#ff9d47" stopOpacity="0.38" />
          <stop offset="0.55" stopColor="#a53b25" stopOpacity="0.12" />
          <stop offset="1" stopColor="#070b12" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="crestFlame" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#c9482f" />
          <stop offset="0.55" stopColor="#ff9d47" />
          <stop offset="1" stopColor="#ffe3a6" />
        </linearGradient>
        <filter id="crestShadow" x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx="0" dy="4" stdDeviation="4" floodColor="#000" floodOpacity="0.55" />
        </filter>
      </defs>

      {/* Escudo */}
      <path
        d="M64 5 L113 21 V60 C113 92 90 111 64 123 C38 111 15 92 15 60 V21 Z"
        fill="url(#crestSteel)"
        stroke="url(#crestGold)"
        strokeWidth="4"
        filter="url(#crestShadow)"
      />
      <path
        d="M64 14 L104 27 V60 C104 86 85 102 64 113 C43 102 24 86 24 60 V27 Z"
        fill="url(#crestEmber)"
        stroke="#8e6c3a"
        strokeWidth="1.1"
        opacity="0.9"
      />
      <path d="M24 60 C24 86 43 102 64 113 V14 L24 27 Z" fill="url(#crestIce)" opacity="0.5" />

      {/* Yunque */}
      <g fill="url(#crestGold)">
        <path d="M38 70 H86 C90 70 93 73 94 76 L84 79 C82 76 79 76 76 76 H72 V86 H78 V94 H50 V86 H56 V76 H50 C46 76 42 73 38 70 Z" />
        <rect x="46" y="96" width="36" height="6" rx="1.5" />
      </g>

      {/* Llama de la forja */}
      <path
        d="M64 26 C70 35 76 41 75 50 C74 59 69 64 64 64 C59 64 54 59 53 50 C52 43 58 38 64 26 Z"
        fill="url(#crestFlame)"
      />
      <path
        d="M64 42 C67 47 69 50 68 54 C68 58 66 60 64 60 C62 60 60 58 60 54 C59 50 61 47 64 42 Z"
        fill="#fff0c4"
        opacity="0.85"
      />

      {/* Chispas */}
      <g fill="#ffcf85">
        <circle cx="52" cy="34" r="1.5" />
        <circle cx="77" cy="31" r="1.3" />
        <circle cx="82" cy="44" r="1.2" />
      </g>

      {/* Remaches y remate */}
      <g fill="#f2d695">
        <circle cx="64" cy="19" r="1.6" />
        <circle cx="27" cy="38" r="1.2" />
        <circle cx="101" cy="38" r="1.2" />
        <circle cx="64" cy="106" r="1.4" />
      </g>
    </svg>
  );
}
