import { StyleSheet, Text, View } from "react-native";
import { useTheme } from "../theme";

const ICON: Record<string, string> = { online: "●", offline: "▲", unknown: "○", open: "▲", acknowledged: "◆", resolved: "✓" };

/** Status uses icon + text, never color alone. */
export default function StatusBadge({ status }: { status: string }) {
  const t = useTheme();
  const tone =
    status === "online" || status === "resolved" ? t.good
      : status === "acknowledged" ? t.warning
      : status === "offline" || status === "open" ? t.critical
      : t.border;
  return (
    <View style={[styles.badge, { borderColor: tone }]}>
      <Text style={{ color: tone }}>{ICON[status] ?? "○"}</Text>
      <Text style={[styles.label, { color: t.text }]}>{status}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { flexDirection: "row", alignItems: "center", gap: 4, borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  label: { fontSize: 12, textTransform: "capitalize" },
});
