const light = {
  background: "#ffffff",
  surface: "#ffffff",
  border: "#dfe3e8",
  text: "#191919",
  textMuted: "#666666",
  accent: "#087f8c",
  onAccent: "#ffffff",
  accentSoft: "#e1f5f4",
  good: "#0aac23",
  warning: "#fbb315",
  critical: "#dc3c3d",
};

export type Theme = typeof light;

/** The app is white on purpose, whatever the phone's own theme is. */
export function useTheme(): Theme {
  return light;
}

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };
export const radius = 10;
