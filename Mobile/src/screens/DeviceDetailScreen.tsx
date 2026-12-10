import { useCallback, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { pollIntervalSeconds } from "../api/config";
import * as api from "../api/endpoints";
import type { Device, Measurement } from "../api/types";
import { fmt } from "../components/DeviceCard";
import OfflineBanner from "../components/OfflineBanner";
import StatusBadge from "../components/StatusBadge";
import { useAuth } from "../context/AuthContext";
import { cached } from "../services/cache";
import { usePolling } from "../services/usePolling";
import { radius, spacing, useTheme } from "../theme";

export default function DeviceDetailScreen({ deviceId }: { deviceId: number }) {
  const t = useTheme();
  const { user } = useAuth();
  const [ledError, setLedError] = useState<string | null>(null);
  const canControl = user?.role === "admin" || user?.role === "supervisor";

  const load = useCallback(async () => {
    const [device, rows] = await Promise.all([
      cached(`device.${deviceId}`, () => api.device(deviceId)),
      cached(`measurements.${deviceId}`, () => api.measurements(deviceId, 50)),
    ]);
    return {
      device: device.data as Device,
      rows: Array.isArray(rows.data) ? (rows.data as Measurement[]) : [],
      offlineSince: device.fromCache || rows.fromCache ? device.savedAt : null,
    };
  }, [deviceId]);

  const { data, error, refreshing, refresh } = usePolling(load, pollIntervalSeconds());
  const device = data?.device;

  async function led(state: "on" | "off" | "toggle") {
    setLedError(null);
    try {
      await api.setLed(deviceId, state);
      await refresh();
    } catch (err) {
      setLedError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <FlatList
      style={{ backgroundColor: t.background }}
      contentContainerStyle={{ padding: spacing.lg }}
      data={data?.rows ?? []}
      keyExtractor={(m) => String(m.id)}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      ListHeaderComponent={
        device ? (
          <View>
            <OfflineBanner savedAt={data?.offlineSince ?? null} />
            <View style={[styles.card, { backgroundColor: t.surface, borderColor: t.border }]}>
              <View style={styles.row}>
                <Text style={[styles.title, { color: t.text }]}>{device.name}</Text>
                <StatusBadge status={device.connectivity_status} />
              </View>
              <Text style={{ color: t.textMuted }}>{device.uid} · {device.location || "no location"}</Text>
              <View style={[styles.row, { marginTop: spacing.md }]}>
                <Text style={[styles.big, { color: t.text }]}>{fmt(device.latest_measurement?.temperature, " °C")}</Text>
                <Text style={[styles.big, { color: t.text }]}>{fmt(device.latest_measurement?.humidity, " %")}</Text>
              </View>
              <Text style={{ color: t.textMuted, marginTop: spacing.sm }}>
                Allowed: {device.temp_min}…{device.temp_max} °C · {device.humidity_min}…{device.humidity_max} %
              </Text>
              <Text style={{ color: t.textMuted }}>
                Last seen: {device.last_seen_at ? new Date(device.last_seen_at).toLocaleString() : "never"}
              </Text>
              {canControl && (
                <View style={[styles.row, { marginTop: spacing.md, justifyContent: "flex-start" }]}>
                  <Text style={{ color: t.text }}>LED {device.led_state ? "ON" : "OFF"}</Text>
                  {(["on", "off", "toggle"] as const).map((s) => (
                    <Pressable key={s} onPress={() => led(s)} style={[styles.btn, { borderColor: t.accent }]}>
                      <Text style={{ color: t.accent }}>{s}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
              {ledError ? <Text style={{ color: t.critical }}>{ledError}</Text> : null}
            </View>
            <Text style={[styles.subtitle, { color: t.text }]}>Latest readings</Text>
          </View>
        ) : error ? <Text style={{ color: t.critical }}>{error}</Text> : undefined
      }
      renderItem={({ item }) => (
        <View style={[styles.reading, { borderColor: t.border }]}>
          <Text style={{ color: t.textMuted }}>{new Date(item.recorded_at).toLocaleTimeString()}</Text>
          <Text style={{ color: t.text }}>{fmt(item.temperature, " °C")}</Text>
          <Text style={{ color: t.text }}>{fmt(item.humidity, " %")}</Text>
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: radius, padding: spacing.lg, marginBottom: spacing.lg },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
  title: { fontSize: 20, fontWeight: "700", flexShrink: 1 },
  big: { fontSize: 28, fontWeight: "700" },
  subtitle: { fontSize: 16, fontWeight: "600", marginBottom: spacing.sm },
  btn: { borderWidth: 1, borderRadius: 6, paddingHorizontal: spacing.md, paddingVertical: 6 },
  reading: { flexDirection: "row", justifyContent: "space-between", paddingVertical: spacing.sm, borderBottomWidth: 1 },
});
