import type { ReactElement } from 'react';

/**
 * Illustrations des menus : une scène par écran, dessinée en SVG pour rester
 * nette, légère et disponible hors ligne. Les couleurs viennent de `styles.css`
 * (`.art`) : --h est la teinte de la rubrique, --p le papier, --n les neutres.
 */
const LEAF = '#8CCB5E';
const LEAF_DARK = '#5E9E3C';
const STEM = '#CFE6B4';
const RADISH = '#E0708F';
const SOIL = '#7A5B42';

/** Jeune pousse à deux cotylédons ; (x, y) = pied de la tige. */
function Sprout({ x, y, s = 1, stem = STEM, a = LEAF, b = LEAF_DARK }: { x: number; y: number; s?: number; stem?: string; a?: string; b?: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M0 0V-17" stroke={stem} strokeWidth="2.4" strokeLinecap="round" />
      <path d="M0-16C-1-24-8-28-15-26-14-19-8-15 0-16Z" fill={a} />
      <path d="M0-16C1-24 8-28 15-26 14-19 8-15 0-16Z" fill={b} />
    </g>
  );
}

/** Plateau de culture garni ; (x, y) = coin inférieur gauche. */
function Tray({ x, y, w, n, s = 0.6, stem, a }: { x: number; y: number; w: number; n: number; s?: number; stem?: string; a?: string }) {
  const gap = w / n;
  return (
    <g>
      {Array.from({ length: n }, (_, i) => <Sprout key={i} x={x + gap * (i + 0.5)} y={y - 9} s={s * (i % 2 ? 1 : 0.86)} stem={stem} a={a} />)}
      <rect x={x + 3} y={y - 12} width={w - 6} height="5" rx="1.5" fill={SOIL} />
      <path d={`M${x} ${y - 9}h${w}l-4 9h${-(w - 8)}Z`} fill="var(--n2)" />
      <path d={`M${x} ${y - 9}h${w}`} stroke="var(--n1)" strokeWidth="2" strokeLinecap="round" />
    </g>
  );
}

/** Barquette transparente garnie. */
function Punnet({ x, y, a = LEAF }: { x: number; y: number; a?: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path d="M3-9c3-7 7-3 9-8 3 4 7-1 9 4 3-3 7 0 8 4Z" fill={a} />
      <path d="M0-12h32l-3 12H3Z" fill="var(--p)" opacity=".34" />
      <path d="M0-12h32l-3 12H3Z" fill="none" stroke="var(--p)" strokeWidth="1.4" />
      <rect x="9" y="-9" width="14" height="6" rx="1" fill="var(--h)" />
    </g>
  );
}

const Check = ({ x, y }: { x: number; y: number }) => (
  <g transform={`translate(${x} ${y})`}>
    <circle r="6" fill="var(--h)" />
    <path d="M-2.8 0l2 2.2 3.8-4.2" fill="none" stroke="var(--ink)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </g>
);

const Pin = ({ x, y, on = true }: { x: number; y: number; on?: boolean }) => (
  <g transform={`translate(${x} ${y})`}>
    <path d="M0 0C-7-9-9-12-9-17a9 9 0 0 1 18 0c0 5-2 8-9 17Z" fill={on ? 'var(--h)' : 'var(--p)'} />
    <circle cy="-17" r="3.4" fill="var(--ink)" />
  </g>
);

/** Petit motif de QR code, purement décoratif. */
function Qr({ x, y, s = 1, on = 'var(--ink)' }: { x: number; y: number; s?: number; on?: string }) {
  const dots = [[10, 0], [13, 3], [10, 6], [16, 10], [0, 10], [4, 12], [10, 11], [13, 14], [19, 12], [10, 18], [16, 17], [19, 20], [13, 20], [7, 10]];
  const eye = (ex: number, ey: number) => (
    <g key={`${ex}-${ey}`} transform={`translate(${ex} ${ey})`}>
      <rect x=".9" y=".9" width="6.2" height="6.2" fill="none" stroke={on} strokeWidth="1.8" />
      <rect x="2.8" y="2.8" width="2.4" height="2.4" fill={on} />
    </g>
  );
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      {eye(0, 0)}{eye(15, 0)}{eye(0, 15)}
      {dots.map(([dx, dy]) => <rect key={`${dx}-${dy}`} x={dx} y={dy} width="3" height="3" fill={on} />)}
    </g>
  );
}

const Lines = ({ x, y, w }: { x: number; y: number; w: number[] }) => (
  <g stroke="var(--p2)" strokeWidth="3" strokeLinecap="round">{w.map((l, i) => <path key={i} d={`M${x} ${y + i * 9}h${l}`} />)}</g>
);

const ART = {
  today: (
    <>
      <circle cx="158" cy="30" r="13" fill="var(--h)" />
      <g stroke="var(--h)" strokeWidth="2.5" strokeLinecap="round"><path d="M158 9v-4M158 55v-4M137 30h-4M183 30h-4M143 15l-3-3M176 48l-3-3M143 45l-3 3M176 12l-3 3" /></g>
      <rect x="44" y="20" width="74" height="74" rx="7" fill="var(--p)" />
      <path d="M44 27a7 7 0 0 1 7-7h60a7 7 0 0 1 7 7v10H44Z" fill="var(--h)" />
      <g stroke="var(--n2)" strokeWidth="4" strokeLinecap="round"><path d="M62 15v10M100 15v10" /></g>
      <Check x={58} y={51} /><Check x={58} y={67} />
      <circle cx="58" cy="83" r="5.2" fill="none" stroke="var(--p2)" strokeWidth="2" />
      <g stroke="var(--p2)" strokeWidth="3.4" strokeLinecap="round"><path d="M71 51h36M71 67h28M71 83h33" /></g>
      <Tray x={124} y={94} w={48} n={3} s={0.85} />
    </>
  ),
  scan: (
    <>
      <Tray x={26} y={94} w={86} n={5} s={0.95} />
      <rect x="52" y="82" width="34" height="13" rx="2" fill="var(--p)" />
      <Qr x={54} y={83.5} s={0.42} />
      <path d="M126 50L88 83v8l38-17Z" fill="var(--h)" opacity=".35" />
      <rect x="118" y="12" width="46" height="82" rx="8" fill="var(--n2)" stroke="var(--n1)" strokeWidth="2" />
      <rect x="123" y="20" width="36" height="62" rx="3" fill="var(--p)" />
      <Qr x={129.5} y={34} />
      <path d="M121 46h40" stroke="var(--h)" strokeWidth="3" />
      <circle cx="141" cy="88" r="2.4" fill="var(--n1)" />
    </>
  ),
  planner: (
    <>
      <path d="M22 88h156" stroke="var(--n1)" strokeWidth="2.5" strokeLinecap="round" />
      <g stroke="var(--n1)" strokeWidth="2"><path d="M34 88v7M65 88v7M96 88v7M127 88v7M158 88v7" /></g>
      <path d="M34 78C70 76 104 62 158 26" fill="none" stroke="var(--h)" strokeWidth="2.5" strokeDasharray="2 6" strokeLinecap="round" />
      <ellipse cx="34" cy="85" rx="6" ry="4" fill={SOIL} />
      <Sprout x={65} y={88} s={0.6} /><Sprout x={96} y={88} s={1} /><Sprout x={127} y={88} s={1.45} />
      <Tray x={138} y={88} w={44} n={3} s={1.25} />
      <g transform="translate(28 18)"><rect width="58" height="22" rx="6" fill="var(--p)" /><path d="M8 11h26" stroke="var(--p2)" strokeWidth="4" strokeLinecap="round" /><Check x={47} y={11} /></g>
    </>
  ),
  gantt: (
    <>
      <rect x="22" y="12" width="156" height="84" rx="7" fill="var(--p)" />
      <path d="M22 19a7 7 0 0 1 7-7h142a7 7 0 0 1 7 7v7H22Z" fill="var(--n1)" />
      <path d="M61 26v70M100 26v70M139 26v70" stroke="var(--p2)" strokeWidth="1.5" />
      <g fill="var(--h2)"><rect x="30" y="34" width="30" height="10" rx="3" /><rect x="54" y="50" width="36" height="10" rx="3" /><rect x="82" y="66" width="30" height="10" rx="3" /></g>
      <g fill="var(--h)"><rect x="62" y="34" width="46" height="10" rx="3" /><rect x="92" y="50" width="42" height="10" rx="3" /><rect x="114" y="66" width="44" height="10" rx="3" /></g>
      <g fill="var(--n2)"><rect x="32" y="87" width="12" height="9" /><rect x="52" y="83" width="12" height="13" /><rect x="72" y="89" width="12" height="7" /><rect x="112" y="85" width="12" height="11" /><rect x="132" y="88" width="12" height="8" /><rect x="152" y="86" width="12" height="10" /></g>
      <rect x="92" y="80" width="12" height="16" fill={RADISH} />
    </>
  ),
  shelves: (
    <>
      <g fill="var(--n1)"><rect x="34" y="8" width="5" height="90" rx="2" /><rect x="161" y="8" width="5" height="90" rx="2" /></g>
      {[36, 65, 94].map((y) => (
        <g key={y}>
          <path d={`M52 ${y - 24}h96l8 22H44Z`} fill="var(--h)" opacity=".18" />
          <rect x="50" y={y - 27} width="100" height="4" rx="2" fill="var(--h)" />
          <Tray x={42} y={y} w={37} n={4} s={0.5} /><Tray x={82} y={y} w={37} n={4} s={0.5} stem={RADISH} /><Tray x={122} y={y} w={37} n={4} s={y === 65 ? 0.28 : 0.5} />
          <rect x="34" y={y} width="132" height="3.5" fill="var(--n1)" />
        </g>
      ))}
    </>
  ),
  irrigation: (
    <>
      <path d="M18 24h62a12 12 0 0 1 12 12v8" fill="none" stroke="var(--n1)" strokeWidth="9" />
      <path d="M18 24h62a12 12 0 0 1 12 12v8" fill="none" stroke="var(--h)" strokeWidth="3" />
      <rect x="42" y="14" width="20" height="20" rx="4" fill="var(--n2)" stroke="var(--n1)" strokeWidth="2" />
      <path d="M52 14V7M44 6h16" stroke="var(--h)" strokeWidth="4" strokeLinecap="round" />
      <g fill="#7CC4F0"><path d="M92 50c4 6 6 8 6 12a6 6 0 0 1-12 0c0-4 2-6 6-12Z" /><path d="M118 32c3 4.5 4.5 6 4.5 9a4.5 4.5 0 0 1-9 0c0-3 1.5-4.5 4.5-9Z" opacity=".7" /></g>
      <Tray x={58} y={86} w={114} n={7} s={0.95} />
      <path d="M46 84h138l-5 14H51Z" fill="#4A9AD8" opacity=".85" />
      <path d="M46 84q8.6-5 17.3 0t17.3 0 17.3 0 17.3 0 17.3 0 17.3 0 17.3 0 17.3 0" fill="none" stroke="#A9DBF7" strokeWidth="2.5" />
    </>
  ),
  varieties: (
    <>
      <path d="M20 94h160" stroke="var(--n1)" strokeWidth="2.5" strokeLinecap="round" />
      <Sprout x={42} y={92} s={1.8} stem={RADISH} />
      <g transform="translate(82 92)">
        <path d="M0 0C-3-20 4-34 0-54M0-24C10-28 13-36 12-43M0-36C-9-39-13-46-10-54" fill="none" stroke={LEAF_DARK} strokeWidth="2.6" strokeLinecap="round" />
        <g fill={LEAF}><ellipse cx="-9" cy="-24" rx="9" ry="5" transform="rotate(24 -9 -24)" /><ellipse cx="9" cy="-14" rx="9" ry="5" transform="rotate(-24 9 -14)" /><ellipse cx="7" cy="-56" rx="8" ry="4.6" transform="rotate(-30 7 -56)" /></g>
        <path d="M12-43c5-3 8 2 4 4" fill="none" stroke={LEAF_DARK} strokeWidth="2" strokeLinecap="round" />
      </g>
      <g transform="translate(122 92)"><path d="M0 0V-34" stroke={STEM} strokeWidth="4.6" strokeLinecap="round" /><ellipse cx="-11" cy="-40" rx="14" ry="7.5" fill={LEAF} transform="rotate(22 -11 -40)" /><ellipse cx="11" cy="-40" rx="14" ry="7.5" fill={LEAF_DARK} transform="rotate(-22 11 -40)" /></g>
      <Sprout x={161} y={92} s={1.6} stem="#B58BD6" a="#9C6BC4" b="#7D4FA8" />
      <g fill="var(--h)"><rect x="32" y="99" width="20" height="4" rx="2" /><rect x="72" y="99" width="20" height="4" rx="2" /><rect x="112" y="99" width="20" height="4" rx="2" /><rect x="151" y="99" width="20" height="4" rx="2" /></g>
    </>
  ),
  seeds: (
    <>
      <g transform="rotate(-7 74 54)">
        <rect x="46" y="12" width="54" height="80" rx="5" fill="var(--p)" />
        <path d="M46 17a5 5 0 0 1 5-5h44a5 5 0 0 1 5 5v9H46Z" fill="var(--h)" />
        <circle cx="73" cy="54" r="18" fill="var(--h)" opacity=".28" /><Sprout x={73} y={68} s={1.05} />
        <g stroke="var(--p2)" strokeWidth="3" strokeLinecap="round"><path d="M57 80h32" /></g>
      </g>
      <path d="M106 92c4-22 20-30 36-30s30 9 34 30Z" fill={SOIL} />
      <g fill="#D9A45E">{[[122, 80, 20], [134, 72, -30], [146, 80, 10], [157, 74, 45], [140, 88, 0], [165, 85, -20], [128, 90, 60], [152, 90, 30]].map(([x, y, r]) => <ellipse key={`${x}`} cx={x} cy={y} rx="5" ry="3.2" transform={`rotate(${r} ${x} ${y})`} />)}</g>
      <g fill="#D9A45E" opacity=".8"><ellipse cx="116" cy="36" rx="5" ry="3.2" transform="rotate(40 116 36)" /><ellipse cx="128" cy="50" rx="5" ry="3.2" transform="rotate(-20 128 50)" /><ellipse cx="136" cy="32" rx="4" ry="2.7" /></g>
    </>
  ),
  stock: (
    <>
      <path d="M22 95h156" stroke="var(--n1)" strokeWidth="2.5" strokeLinecap="round" />
      {[[30, 60], [72, 60], [51, 27]].map(([x, y]) => (
        <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
          <rect width="39" height="33" rx="3" fill="var(--h)" /><rect width="39" height="9" rx="3" fill="var(--h2)" />
          <rect x="15" width="9" height="14" fill="var(--p)" opacity=".7" /><rect x="6" y="21" width="14" height="6" rx="1" fill="var(--p)" />
        </g>
      ))}
      <g transform="translate(128 24)">
        {[[0, 52, 'var(--h)'], [18, 34, 'var(--h)'], [36, 13, '#F07C5A']].map(([x, f, c]) => (
          <g key={x}><rect x={x} width="12" height="69" rx="6" fill="var(--n2)" /><rect x={x} y={69 - Number(f)} width="12" height={f} rx="6" fill={String(c)} /></g>
        ))}
      </g>
    </>
  ),
  hygiene: (
    <>
      <rect x="40" y="16" width="66" height="80" rx="6" fill="var(--p)" /><rect x="60" y="10" width="26" height="12" rx="4" fill="var(--n1)" />
      <Check x={54} y={39} /><Check x={54} y={57} /><Check x={54} y={75} />
      <g stroke="var(--p2)" strokeWidth="3.6" strokeLinecap="round"><path d="M67 39h27M67 57h20M67 75h25" /></g>
      <g transform="translate(140 12)">
        <rect x="-9" width="18" height="66" rx="9" fill="var(--p)" /><circle cy="70" r="15" fill="var(--p)" />
        <circle cy="70" r="10" fill="var(--h)" /><rect x="-3.5" y="26" width="7" height="40" fill="var(--h)" />
        <g stroke="var(--n1)" strokeWidth="2.4" strokeLinecap="round"><path d="M16 14h9M16 26h6M16 38h9M16 50h6" /></g>
      </g>
    </>
  ),
  trace: (
    <>
      <path d="M36 66C52 20 74 26 82 56S118 96 132 58 160 34 168 46" fill="none" stroke="var(--h)" strokeWidth="3" strokeDasharray="1 7" strokeLinecap="round" />
      <g><circle cx="34" cy="68" r="19" fill="var(--n2)" /><g fill="#D9A45E"><ellipse cx="29" cy="66" rx="5" ry="3.2" transform="rotate(30 29 66)" /><ellipse cx="40" cy="64" rx="5" ry="3.2" transform="rotate(-20 40 64)" /><ellipse cx="35" cy="75" rx="5" ry="3.2" /></g></g>
      <g><circle cx="80" cy="58" r="19" fill="var(--n2)" /><Sprout x={80} y={71} s={0.95} /></g>
      <g><circle cx="126" cy="68" r="19" fill="var(--n2)" /><Punnet x={110} y={76} /></g>
      <g><circle cx="168" cy="46" r="19" fill="var(--h)" /><circle cx="168" cy="40" r="5.5" fill="var(--ink)" /><path d="M157 57c1-13 21-13 22 0Z" fill="var(--ink)" /></g>
    </>
  ),
  orders: (
    <>
      <path d="M56 10h62v80l-7.8-6-7.7 6-7.8-6-7.7 6-7.8-6-7.7 6-7.8-6-7.7 6Z" fill="var(--p)" transform="translate(-6)" />
      <rect x="60" y="20" width="26" height="6" rx="3" fill="var(--h)" /><Lines x={62} y={37} w={[26, 32, 22, 29]} />
      <g stroke="var(--n1)" strokeWidth="3" strokeLinecap="round"><path d="M100 37h3M100 46h3M100 55h3M100 64h3" /></g>
      <Punnet x={120} y={94} /><Punnet x={156} y={94} a={RADISH} /><Punnet x={138} y={78} /><path d="M112 95h84" stroke="var(--n1)" strokeWidth="2.5" strokeLinecap="round" />
    </>
  ),
  customers: (
    <>
      <path d="M22 95h156" stroke="var(--n1)" strokeWidth="2.5" strokeLinecap="round" />
      <rect x="42" y="42" width="104" height="52" fill="var(--p)" />
      {[0, 1, 2, 3, 4, 5].map((i) => <path key={i} d={`M${36 + i * 19.4} 20h19.400v20a9.7 9.7 0 0 1-19.4 0Z`} fill={i % 2 ? 'var(--p)' : 'var(--h)'} />)}
      <rect x="54" y="58" width="46" height="24" rx="2" fill="var(--n2)" /><Sprout x={66} y={81} s={0.7} /><Sprout x={78} y={81} s={0.85} /><Sprout x={89} y={81} s={0.7} />
      <rect x="112" y="56" width="22" height="38" rx="2" fill="var(--h2)" /><circle cx="129" cy="76" r="1.8" fill="var(--p)" />
      <g transform="translate(166 94)"><path d="M0 0V-20" stroke={SOIL} strokeWidth="4" /><circle cy="-29" r="14" fill={LEAF_DARK} /><circle cx="-5" cy="-33" r="7" fill={LEAF} /></g>
    </>
  ),
  catalog: (
    <>
      {[[26, 14, LEAF], [80, 14, RADISH], [26, 56, LEAF_DARK], [80, 56, '#9C6BC4']].map(([x, y, a]) => (
        <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}><rect width="48" height="38" rx="5" fill="var(--n2)" /><Punnet x={8} y={25} a={String(a)} /><path d="M8 31h20" stroke="var(--n1)" strokeWidth="3" strokeLinecap="round" /></g>
      ))}
      <g transform="translate(156 54) rotate(14)"><path d="M-19-22L0-38l19 16v50a5 5 0 0 1-5 5h-28a5 5 0 0 1-5-5Z" fill="var(--h)" /><circle cy="-23" r="4.5" fill="var(--ink)" /><path d="M-9-3h18M-9 7h12M-9 17h15" stroke="var(--ink)" strokeWidth="3.4" strokeLinecap="round" /></g>
    </>
  ),
  invoices: (
    <>
      <rect x="46" y="8" width="72" height="90" rx="4" fill="var(--p)" />
      <rect x="54" y="16" width="22" height="7" rx="2" fill="var(--h)" /><Lines x={56} y={33} w={[52, 44, 50]} />
      <path d="M46 62h72" stroke="var(--n1)" strokeWidth="1.5" strokeDasharray="3 3" />
      <Qr x={54} y={68} s={1.05} /><g stroke="var(--p2)" strokeWidth="3" strokeLinecap="round"><path d="M86 72h24M86 80h18M86 88h22" /></g>
      <g fill="var(--h2)"><ellipse cx="150" cy="88" rx="21" ry="8" /><ellipse cx="150" cy="76" rx="21" ry="8" /></g>
      <g fill="var(--h)"><ellipse cx="150" cy="84" rx="21" ry="8" /><ellipse cx="150" cy="72" rx="21" ry="8" /></g>
      <ellipse cx="150" cy="72" rx="13" ry="4.4" fill="none" stroke="var(--ink)" strokeWidth="1.8" opacity=".6" />
    </>
  ),
  preparation: (
    <>
      <Punnet x={46} y={56} /><Punnet x={84} y={56} a={RADISH} /><Punnet x={122} y={56} />
      <path d="M32 54h136l-7 42H39Z" fill="var(--h)" /><path d="M32 54h136l-1.5 9h-133Z" fill="var(--h2)" />
      <rect x="82" y="68" width="36" height="8" rx="4" fill="var(--ink)" opacity=".45" />
      <rect x="124" y="70" width="28" height="18" rx="2" fill="var(--p)" /><path d="M129 76h18M129 82h11" stroke="var(--n1)" strokeWidth="2.4" strokeLinecap="round" />
      <g transform="translate(100 25)"><path d="M0-17V3M-8-5l8 9 8-9" fill="none" stroke="var(--h)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" /></g>
    </>
  ),
  routes: (
    <>
      <path d="M24 22l50-10 52 12 50-10v74l-50 10-52-12-50 10Z" fill="var(--n2)" /><path d="M74 12l52 12v74L74 86Z" fill="var(--n1)" opacity=".45" />
      <path d="M44 82C60 50 84 88 100 62S132 70 154 42" fill="none" stroke="var(--h)" strokeWidth="4" strokeLinecap="round" />
      <circle cx="44" cy="82" r="6.5" fill="var(--p)" /><circle cx="44" cy="82" r="2.8" fill="var(--h)" />
      <Pin x={83} y={71} on={false} /><Pin x={119} y={62} on={false} /><Pin x={154} y={42} />
    </>
  ),
  driver: (
    <>
      <path d="M12 93h176" stroke="var(--n1)" strokeWidth="2.5" strokeLinecap="round" /><path d="M14 52h20M8 64h22M18 76h12" stroke="var(--h)" strokeWidth="3" strokeLinecap="round" opacity=".7" />
      <path d="M42 26h78v58H42a4 4 0 0 1-4-4V30a4 4 0 0 1 4-4Z" fill="var(--p)" /><path d="M120 40h24c4 0 7 2 9 6l11 18v16a4 4 0 0 1-4 4h-40Z" fill="var(--h)" />
      <path d="M128 48h14c3 0 4 1 5.5 4l6.5 12h-26Z" fill="var(--n2)" /><Sprout x={79} y={72} s={1.5} />
      <g><circle cx="66" cy="86" r="11" fill="var(--n2)" /><circle cx="66" cy="86" r="4.5" fill="var(--p2)" /><circle cx="142" cy="86" r="11" fill="var(--n2)" /><circle cx="142" cy="86" r="4.5" fill="var(--p2)" /></g>
    </>
  ),
  dashboard: (
    <>
      <rect x="20" y="12" width="160" height="86" rx="8" fill="var(--n2)" />
      <path d="M36 72a28 28 0 0 1 56 0" fill="none" stroke="var(--n1)" strokeWidth="9" strokeLinecap="round" opacity=".6" /><path d="M36 72a28 28 0 0 1 42-24.2" fill="none" stroke="var(--h)" strokeWidth="9" strokeLinecap="round" />
      <path d="M64 72l11-16" stroke="var(--p)" strokeWidth="3" strokeLinecap="round" /><circle cx="64" cy="72" r="4.5" fill="var(--p)" /><path d="M50 86h28" stroke="var(--n1)" strokeWidth="4" strokeLinecap="round" />
      <g fill="var(--h)">{[22, 34, 28, 44, 52].map((h, i) => <rect key={i} x={108 + i * 13} y={86 - h} width="9" height={h} rx="2.5" opacity={0.5 + i * 0.125} />)}</g>
    </>
  ),
  settings: (
    <>
      <rect x="34" y="14" width="132" height="82" rx="8" fill="var(--n2)" />
      {[[34, 118], [55, 76], [76, 136]].map(([y, x]) => (
        <g key={y}><path d={`M52 ${y}h96`} stroke="var(--n1)" strokeWidth="6" strokeLinecap="round" /><path d={`M52 ${y}H${x}`} stroke="var(--h)" strokeWidth="6" strokeLinecap="round" /><circle cx={x} cy={y} r="9" fill="var(--p)" /><circle cx={x} cy={y} r="3.5" fill="var(--h)" /></g>
      ))}
    </>
  ),
  setup: (
    <>
      <g fill="var(--n2)"><rect x="26" y="74" width="34" height="22" rx="3" /><rect x="64" y="58" width="34" height="38" rx="3" /><rect x="102" y="42" width="34" height="54" rx="3" /></g><rect x="140" y="46" width="34" height="50" rx="3" fill="var(--h)" transform="translate(0 -20) scale(1 1.4) translate(0 -14.3)" />
      <Check x={43} y={64} /><Check x={81} y={48} /><Check x={119} y={32} />
      <path d="M157 26V4" stroke="var(--p)" strokeWidth="3" strokeLinecap="round" /><path d="M158 4l19 6-19 7Z" fill="var(--p)" />
    </>
  ),
} satisfies Record<string, ReactElement>;

export type ArtName = keyof typeof ART;

/** Illustration décorative : le libellé voisin porte le sens. */
export function Art({ name }: { name: ArtName }) {
  return <svg className="art" viewBox="0 0 200 110" aria-hidden="true" focusable="false">{ART[name]}</svg>;
}

/** Remplace une photo absente : une pousse neutre, sans imiter une variété. */
export function NoPhoto({ label }: { label: string }) {
  return (
    <svg className="seed-photo none" viewBox="0 0 72 72" role="img" aria-label={label}>
      <title>{label}</title>
      <Sprout x={36} y={52} s={1.1} stem="currentColor" a="currentColor" b="currentColor" />
    </svg>
  );
}
