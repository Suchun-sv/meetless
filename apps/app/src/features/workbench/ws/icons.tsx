/** The few lucide icons Gleeok's panes use, as inline SVG (stroke = currentColor). */
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
export function WsIcon({ name, size = 16 }: { name: 'left' | 'right' | 'reload' | 'x' | 'plus' | 'max' | 'min' | 'code' | 'cols2' | 'cols3'; size?: number }) {
  const s = { width: size, height: size, viewBox: '0 0 24 24', ...P };
  switch (name) {
    case 'left':
      return <svg {...s}><path d="m15 18-6-6 6-6" /></svg>;
    case 'right':
      return <svg {...s}><path d="m9 18 6-6-6-6" /></svg>;
    case 'reload':
      return <svg {...s}><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /></svg>;
    case 'x':
      return <svg {...s}><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>;
    case 'plus':
      return <svg {...s}><path d="M5 12h14" /><path d="M12 5v14" /></svg>;
    case 'max':
      return <svg {...s}><path d="M8 3H5a2 2 0 0 0-2 2v3" /><path d="M21 8V5a2 2 0 0 0-2-2h-3" /><path d="M3 16v3a2 2 0 0 0 2 2h3" /><path d="M16 21h3a2 2 0 0 0 2-2v-3" /></svg>;
    case 'min':
      return <svg {...s}><path d="M8 3v3a2 2 0 0 1-2 2H3" /><path d="M21 8h-3a2 2 0 0 1-2-2V3" /><path d="M3 16h3a2 2 0 0 1 2 2v3" /><path d="M16 21v-3a2 2 0 0 1 2-2h3" /></svg>;
    case 'code':
      return <svg {...s}><path d="m16 18 6-6-6-6" /><path d="m8 6-6 6 6 6" /></svg>;
    case 'cols2':
      return <svg {...s}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M12 3v18" /></svg>;
    case 'cols3':
      return <svg {...s}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M9 3v18" /><path d="M15 3v18" /></svg>;
  }
}
