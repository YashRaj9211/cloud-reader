/**
 * theme.ts
 * Color palette in the spirit of Daniel Shiffman's Nature of Code —
 * warm paper background, soft ink strokes, muted desaturated accents.
 * Exported as a flat object (for JS/canvas) and CSS custom properties
 * (for the React chrome around the canvas).
 *
 * Accent values are aligned with the canonical NOC palette:
 *   Coral/Red  → forces, focal mover
 *   Slate Blue → velocity, secondary objects
 *   Sage Green → fields, environment
 *   Amber/Gold → labels, attractors
 */

export interface Theme {
  background: string;
  backgroundAlt: string;
  ink: string;
  inkSoft: string;
  accentRed: string;
  accentBlue: string;
  accentGreen: string;
  accentGold: string;
  accentPlum: string;
  gridLine: string;
  shadow: string;
  palette: string[];
}

export const theme: Theme = {
  // paper / canvas — warm off-white matching background(250, 248, 245)
  background:    '#F5F2EB',   // warm cream paper
  backgroundAlt: '#EDE8DA',   // slightly deeper cream, for panel chrome

  // ink
  ink:     '#282820',         // near-black warm, never pure #000
  inkSoft: '#6A6456',         // muted grey-brown for secondary labels / axes

  // accents — desaturated, hand-drawn-palette feel, matching NOC rgb values
  accentRed:   '#C84B31',     // soft coral / terracotta — focal mover, forces  (≈ rgb(200,70,70))
  accentBlue:  '#46789A',     // dusty slate blue — velocity, targets           (≈ rgb(70,120,190))
  accentGreen: '#64904A',     // sage green — fields, environment               (≈ rgb(100,140,90))
  accentGold:  '#D2964A',     // muted amber — attractors, labels               (≈ rgb(210,150,50))
  accentPlum:  '#7A5566',     // muted plum — fourth object color when needed

  // functional
  gridLine: '#DDD8C8',        // faint grid / panel borders
  shadow:   'rgba(40, 40, 32, 0.10)',

  // convenience palette array — engine cycles through when spec doesn't specify colors
  palette: ['#C84B31', '#46789A', '#64904A', '#D2964A', '#7A5566'],
};

// CSS custom properties so the React chrome (controls, panel, scrubber)
// shares the exact same palette as the canvas.
export const themeCSSVars = `
  --anim-bg:       ${theme.background};
  --anim-bg-alt:   ${theme.backgroundAlt};
  --anim-ink:      ${theme.ink};
  --anim-ink-soft: ${theme.inkSoft};
  --anim-red:      ${theme.accentRed};
  --anim-blue:     ${theme.accentBlue};
  --anim-green:    ${theme.accentGreen};
  --anim-gold:     ${theme.accentGold};
  --anim-plum:     ${theme.accentPlum};
  --anim-grid:     ${theme.gridLine};
  --anim-shadow:   ${theme.shadow};
`;
