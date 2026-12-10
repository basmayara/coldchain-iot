import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Device } from "../api/types";
import { radius, spacing, useTheme } from "../theme";
import StatusBadge from "./StatusBadge";

export function fmt(value: number | null | undefined, unit: string) {
  return value === null || value === undefined ? "—" : `${value.toFixed(1)}${unit}`;
}

export default function DeviceCard({ device, onPress }: { device: Device; onPress: () => void }) {
  const t = useTheme();
  const m = device.latest_measurement;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.card, { backgroundColor: t.surface, borderColor: t.border, opacity: pressed ? 0.7 : 1 }]}
    >
      <View style={styles.row}>
        <Text style={[styles.name, { color: t.text }]}>{device.name}</Text>
        <StatusBadge status={device.connectivity_status} />
      </View>
      <Text style={{ color: t.textMuted, fontSize: 12 }}>{device.uid} · {device.location || "no location"}</Text>
      <View style={[styles.row, { marginTop: spacing.sm }]}>
        <Text style={[styles.reading, { color: t.text }]}>{fmt(m?.temperature, " °C")}</Text>
        <Text style={[styles.reading, { color: t.text }]}>{fmt(m?.humidity, " %")}</Text>
        <Text style={{ color: device.active_incidents ? t.critical : t.textMuted }}>
          {device.active_incidents ? `▲ ${device.active_incidents} incident(s)` : "No incidents"}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: radius, padding: spacing.md, marginBottom: spacing.md },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
  name: { fontSize: 16, fontWeight: "600", flexShrink: 1 },
  reading: { fontSize: 20, fontWeight: "700" },
});
