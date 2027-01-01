import { useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { pollIntervalSeconds } from "../api/config";
import * as api from "../api/endpoints";
import { usePolling } from "../services/usePolling";
import { radius, spacing, useTheme } from "../theme";

export default function AlertsScreen({ onOpenIncident }: { onOpenIncident: (id: number) => void }) {
  const t = useTheme();
  const { data, error, refreshing, refresh } = usePolling(api.notifications, pollIntervalSeconds());
  const [failure, setFailure] = useState<string | null>(null);

  async function readAll() {
    try {
      await api.markAllRead();
      setFailure(null);
      await refresh();
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <FlatList
      style={{ backgroundColor: t.background }}
      contentContainerStyle={{ padding: spacing.lg }}
      data={data ?? []}
      keyExtractor={(n) => String(n.id)}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      ListHeaderComponent={
        <View>
          <Pressable accessibilityRole="button" onPress={readAll} style={{ paddingBottom: spacing.md }}>
            <Text style={{ color: t.accent, fontWeight: "600" }}>Mark all as read</Text>
          </Pressable>
          {failure ?? error ? <Text style={{ color: t.critical, marginBottom: spacing.md }}>{failure ?? error}</Text> : null}
        </View>
      }
      ListEmptyComponent={data ? <Text style={{ color: t.textMuted }}>No alerts yet.</Text> : undefined}
      renderItem={({ item }) => (
        <Pressable
          disabled={!item.incident}
          onPress={() => item.incident && onOpenIncident(item.incident)}
          style={[styles.card, { borderColor: item.read_at ? t.border : t.critical, backgroundColor: t.surface }]}
        >
          <Text style={{ color: t.text, fontWeight: item.read_at ? "400" : "700" }}>{item.title}</Text>
          {item.body ? <Text style={{ color: t.textMuted }}>{item.body}</Text> : null}
          <Text style={{ color: t.textMuted, fontSize: 12 }}>
            {item.read_at ? "Read" : "Unread"} · {new Date(item.created_at).toLocaleString()}
          </Text>
        </Pressable>
      )}
    />
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: radius, padding: spacing.md, marginBottom: spacing.md, gap: 4 },
});
