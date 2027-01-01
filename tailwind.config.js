/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        wall: '#FAFAF8',
        paper: '#FFFFFF',
        ink: '#1C1B19',
        muted: '#6E6A63',
        hairline: '#E8E5DF',
        accent: '#2B5B4C',
      },
      fontFamily: {
        sans: [
          '"Plus Jakarta Sans Variable"',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          'sans-serif',
        ],
        serif: ['"Instrument Serif"', 'Georgia', '"Times New Roman"', 'serif'],
      },
      boxShadow: {
        frame: '0 2px 10px -2px rgba(28, 27, 25, 0.08), 0 1px 3px rgba(28, 27, 25, 0.05)',
        'frame-hover': '0 10px 28px -6px rgba(28, 27, 25, 0.14), 0 2px 6px rgba(28, 27, 25, 0.06)',
        float: '0 12px 32px -6px rgba(28, 27, 25, 0.24), 0 4px 10px rgba(28, 27, 25, 0.12)',
      },
    },
  },
  plugins: [],
};
