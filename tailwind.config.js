/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      // Tokens mirror the original highenergy.app dark theme: near-black surfaces, gold primary
      // (original --primary: 43 85% 50%), Outfit for display and Inter for text.
      colors: {
        ink: 'hsl(var(--ink) / <alpha-value>)',          // page background
        surface: 'hsl(var(--surface) / <alpha-value>)',  // cards
        raised: 'hsl(var(--raised) / <alpha-value>)',    // inputs, chips, buttons on cards
        line: 'hsl(var(--line) / <alpha-value>)',        // hairlines
        brand: 'hsl(var(--brand) / <alpha-value>)',
        // The original highenergy.app dark tokens (semantic names as in its Tailwind config), used by the Events page.
        primary: 'hsl(var(--brand) / <alpha-value>)',
        'primary-foreground': 'hsl(var(--brand-fg) / <alpha-value>)',
        foreground: 'hsl(var(--foreground) / <alpha-value>)',
        muted: 'hsl(var(--muted) / <alpha-value>)',
        'muted-foreground': 'hsl(var(--muted-foreground) / <alpha-value>)',
        border: 'hsl(var(--border) / <alpha-value>)',
        input: 'hsl(var(--input) / <alpha-value>)',
        'brand-fg': 'hsl(var(--brand-fg) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'system-ui', 'sans-serif'],
        display: ['"Outfit Variable"', 'Outfit', '"Inter Variable"', 'system-ui', 'sans-serif'],
      },
      borderRadius: { card: '1.25rem', control: '0.875rem' },
      keyframes: {
        'page-in': { from: { opacity: '0', transform: 'translateY(8px)' }, to: { opacity: '1', transform: 'none' } },
        'sheet-in': { from: { opacity: '0', transform: 'translateY(16px)' }, to: { opacity: '1', transform: 'none' } },
        shimmer: { '100%': { transform: 'translateX(100%)' } },
        bloom: { from: { opacity: '0' }, to: { opacity: '0.5' } },
      },
      animation: {
        // 'backwards', not 'both': a lingering transform:matrix() would become the containing block for the fixed action bar
        'page-in': 'page-in 220ms cubic-bezier(.2,.8,.2,1) backwards',
        'sheet-in': 'sheet-in 260ms cubic-bezier(.2,.8,.2,1) both',
        bloom: 'bloom 700ms ease-out both',
      },
    },
  },
  plugins: [],
}
