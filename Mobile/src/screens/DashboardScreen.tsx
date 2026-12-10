import { useCallback, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { pollIntervalSeconds } from "../api/config";
import * as api from "../api/endpoints";
import type { Device, Incident, Overview } from "../api/types";
import DeviceCard from "../components/DeviceCard";
import KpiTile from "../components/KpiTile";
import OfflineBanner from "../components/OfflineBanner";
import { useAuth } from "../context/AuthContext";
import { cached } from "../services/cache";
import { checkForNewIncidents, incidentLabel } from "../services/notifications";
import { usePolling } from "../services/usePolling";
import { spacing, useTheme } from "../theme";

interface DashboardData {
  overview: Overview | null;
  devices: Device[];
  incidents: Incident[];
  offlineSince: number | null;
}

export default function DashboardScreen({ onOpenDevice, onOpenSettings }: { onOpenDevice: (d: Device) => void; onOpenSettings: () => void }) {
  const t = useTheme();
  const { user, logout } = useAuth();
  const [lastError, setLastError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<DashboardData> => {
    const [ov, list, inc] = await Promise.all([
      cached("overview", () => api.overview()),
      cached("devices", api.devices),
      cached("incidents", async () => (await checkForNewIncidents()).incidents),
    ]);
    const offline = [ov, list, inc].find((r) => r.fromCache);
    setLastError(null);
    return {
      overview: ov.data,
      devices: Array.isArray(list.data) ? list.data : [],
      incidents: Array.isArray(inc.data) ? inc.data : [],
      offlineSince: offline ? offline.savedAt : null,
    };
  }, []);

  const { data, error, refreshing, refresh } = usePolling(load, pollIntervalSeconds());
  const ov = data?.overview;

  return (
    <FlatList
      style={{ backgroundColor: t.background }}
      contentContainerStyle={styles.container}
      data={data?.devices ?? []}
      keyExtractor={(d) => String(d.id)}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      ListHeaderComponent={
        <View>
          <View style={styles.header}>
            <Text style={{ color: t.textMuted }}>Signed in as {user?.username} ({user?.role})</Text>
            <View style={{ flexDirection: "row", gap: spacing.md }}>
              <Pressable onPress={onOpenSettings}><Text style={{ color: t.accent }}>Settings</Text></Pressable>
              <Pressable onPress={logout}><Text style={{ color: t.accent }}>Sign out</Text></Pressable>
            </View>
          </View>
          <OfflineBanner savedAt={data?.offlineSince ?? null} />
          {(error || lastError) && !data ? <Text style={{ color: t.critical, marginBottom: spacing.md }}>{error ?? lastError}</Text> : null}
          {ov ? (
            <View style={styles.kpis}>
              <KpiTile label="Devices online" value={`${ov.devices?.online ?? 0}/${ov.devices?.total ?? 0}`} hint={`${ov.devices?.offline ?? 0} offline`} />
              <KpiTile label="Open incidents" value={String(ov.incidents?.open ?? 0)} hint={`${ov.incidents?.acknowledged ?? 0} acknowledged`} />
              <KpiTile label="Avg temperature" value={ov.temperature?.avg != null ? `${ov.temperature.avg.toFixed(1)} °C` : "—"} hint="last 24 h" />
              <KpiTile label="Compliance" value={ov.measurements?.compliance_rate != null ? `${ov.measurements.compliance_rate.toFixed(1)} %` : "—"} hint="readings in range" />
            </View>
          ) : null}
          {(data?.incidents ?? []).length > 0 && (
            <View style={[styles.section, { borderColor: t.critical, backgroundColor: t.surface }]}>
              <Text style={[styles.sectionTitle, { color: t.text }]}>Active incidents</Text>
              {(data?.incidents ?? []).slice(0, 5).map((i) => (
                <Text key={i.id} style={{ color: t.text, marginTop: 4 }}>
                  ▲ {i.device_name}: {incidentLabel(i.kind)} ({i.status})
                </Text>
              ))}
            </View>
          )}
          <Text style={[styles.sectionTitle, { color: t.text }]}>Devices</Text>
        </View>
      }
      ListEmptyComponent={data ? <Text style={{ color: t.textMuted }}>No devices assigned to you.</Text> : undefined}
      renderItem={({ item }) => <DeviceCard device={item} onPress={() => onOpenDevice(item)} />}
    />
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg },
  header: { flexDirection: "row", justifyContent: "space-between", marginBottom: spacing.md, flexWrap: "wrap", gap: spacing.sm },
  kpis: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md, marginBottom: spacing.lg },
  section: { borderWidth: 1, borderRadius: 10, padding: spacing.md, marginBottom: spacing.lg },
  sectionTitle: { fontSize: 16, fontWeight: "600", marginBottom: spacing.sm },
});
