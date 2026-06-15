import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#17202A",
        paper: "#F8FAFC",
        line: "#D9E2EC",
        accent: "#0E7490",
        success: "#15803D",
        warning: "#B45309",
        danger: "#B91C1C"
      }
    }
  },
  plugins: []
};

export default config;
