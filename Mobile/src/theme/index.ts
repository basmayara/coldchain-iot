import { useColorScheme } from "react-native";

const light = {
  background: "#f4f6f8",
  surface: "#ffffff",
  border: "#dfe3e8",
  text: "#191919",
  textMuted: "#666666",
  accent: "#257de0",
  onAccent: "#ffffff",
  good: "#0aac23",
  warning: "#fbb315",
  critical: "#dc3c3d",
};

const dark: typeof light = {
  background: "#101010",
  surface: "#191919",
  border: "#2e2e2e",
  text: "#efefef",
  textMuted: "#9c9c9c",
  accent: "#338ced",
  onAccent: "#ffffff",
  good: "#0aac23",
  warning: "#fbb315",
  critical: "#dc3c3d",
};

export type Theme = typeof light;

export function useTheme(): Theme {
  return useColorScheme() === "dark" ? dark : light;
}

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };
export const radius = 10;
