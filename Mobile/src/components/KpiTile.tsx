import { StyleSheet, Text, View } from "react-native";
import { radius, spacing, useTheme } from "../theme";

export default function KpiTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  const t = useTheme();
  return (
    <View style={[styles.tile, { backgroundColor: t.surface, borderColor: t.border }]}>
      <Text style={{ color: t.textMuted, fontSize: 12 }}>{label}</Text>
      <Text style={[styles.value, { color: t.text }]}>{value}</Text>
      {hint ? <Text style={{ color: t.textMuted, fontSize: 11 }}>{hint}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { flexBasis: "47%", flexGrow: 1, borderWidth: 1, borderRadius: radius, padding: spacing.md },
  value: { fontSize: 22, fontWeight: "700", marginVertical: 2, fontVariant: ["tabular-nums"] },
});
