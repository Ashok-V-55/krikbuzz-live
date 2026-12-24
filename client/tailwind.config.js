/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        pavilion: {
          base: "#0B0F14",
          surface: "#131A22",
          elevated: "#1B2430",
          border: "#263241",
          chalk: "#F4F1EA",
          muted: "#9AA6B2",
          emerald: "#10B981",
          amber: "#F59E0B",
          crimson: "#E11D48",
        },
      },
      fontFamily: {
        display: ['"Barlow Condensed"', "system-ui", "sans-serif"],
        sans: ["Inter", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};
