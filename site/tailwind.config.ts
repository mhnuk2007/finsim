import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: [
    "./src/app/**/*.{ts,tsx,mdx}",
    "./src/components/**/*.{ts,tsx}",
    "./src/lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "-apple-system", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      colors: {
        deck: {
          bg: "#09100e",
          surface: "#111b18",
          ink: "#f4f5f2",
          muted: "#98a6a0",
          border: "#1e2d28",
        },
        signal: {
          DEFAULT: "#e04f16",
          dark: "#ff6b35",
          hover: "#c6410d",
        },
      },
    },
  },
  plugins: [],
};

export default config;
