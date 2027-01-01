import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Incident } from "../api/types";
import { incidentLabel } from "../services/notifications";
import { radius, spacing, useTheme } from "../theme";
import { useAlarm } from "./AlarmContext";

export default function AlarmBar({ onRespond }: { onRespond?: (incident: Incident) => void }) {
  const t = useTheme();
  const { ringing, stop } = useAlarm();
  if (ringing.length === 0) return null;
  const first = ringing[0];
  return (
    <View accessibilityRole="alert" style={[styles.bar, { borderColor: t.critical, backgroundColor: t.surface }]}>
      <Text style={{ color: t.critical, fontWeight: "700" }}>▲ {incidentLabel(first.kind)}: {first.device_name}</Text>
      {ringing.length > 1 && <Text style={{ color: t.textMuted }}>and {ringing.length - 1} more</Text>}
      <Pressable
        accessibilityRole="button"
        style={[styles.button, { backgroundColor: t.critical }]}
        onPress={() => {
          stop();
          onRespond?.(first);
        }}
      >
        <Text style={{ color: t.onAccent, fontWeight: "700" }}>{onRespond ? "Stop sound and open" : "Stop sound"}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderWidth: 2, borderRadius: radius, padding: spacing.md, marginBottom: spacing.lg, gap: spacing.sm },
  button: { borderRadius: 8, padding: spacing.md, alignItems: "center" },
});
