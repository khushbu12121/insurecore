import type { Config } from 'tailwindcss';

export default {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './lib/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: { 50: '#f1f5fb', 100: '#e1e9f5', 200: '#c4d3ea', 300: '#97b2d8', 400: '#6489c1', 500: '#416aa9', 600: '#30538e', 700: '#284373', 800: '#1f3459', 900: '#14223d', 950: '#0b1428' },
        brand: { 50: '#eef6ff', 100: '#d9eaff', 200: '#bcdbff', 300: '#8ec4ff', 400: '#59a3ff', 500: '#337fff', 600: '#1b5ff5', 700: '#154be1', 800: '#183db6', 900: '#1a378f' },
      },
      fontFamily: { sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'] },
      boxShadow: { card: '0 1px 2px rgba(16,24,40,.04), 0 1px 3px rgba(16,24,40,.06)', pop: '0 12px 32px -8px rgba(11,20,40,.25)' },
    },
  },
  plugins: [],
} satisfies Config;
