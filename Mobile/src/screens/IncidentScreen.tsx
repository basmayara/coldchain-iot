import { useCallback, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import AlarmBar from "../alarm/AlarmBar";
import * as api from "../api/endpoints";
import StatusBadge from "../components/StatusBadge";
import { useAuth } from "../context/AuthContext";
import { incidentLabel } from "../services/notifications";
import { usePolling } from "../services/usePolling";
import { radius, spacing, useTheme } from "../theme";

/** Must match `Cause` in DHT/models.py. */
const CAUSES: [string, string][] = [
  ["door_open", "Door left open"],
  ["warm_load", "Warm goods or heat source"],
  ["cooling_failure", "Cooling unit problem"],
  ["overcooling", "Thermostat set too cold"],
  ["moisture", "Water or damaged door seal"],
  ["sensor_fault", "Sensor problem"],
  ["connection_lost", "Power or network problem"],
  ["other", "Another cause"],
];

const time = (value: string) => new Date(value).toLocaleString();

export default function IncidentScreen({ incidentId }: { incidentId: number }) {
  const t = useTheme();
  const { user } = useAuth();
  const canResolve = user?.role === "admin" || user?.role === "supervisor";
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);

  const load = useCallback(async () => {
    const [incident, messages, events] = await Promise.all([
      api.incident(incidentId), api.messages(incidentId), api.timeline(incidentId),
    ]);
    return { incident, messages, events };
  }, [incidentId]);
  const { data, error, refreshing, refresh } = usePolling(load, 10);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setFailure(null);
    try {
      await action();
      await refresh();
      return true;
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const card = [styles.card, { backgroundColor: t.surface, borderColor: t.border }];
  const button = (label: string, onPress: () => void, primary = false): ReactNode => (
    <Pressable
      key={label}
      accessibilityRole="button"
      disabled={busy}
      onPress={onPress}
      style={[styles.button, { borderColor: t.accent, backgroundColor: primary ? t.accent : t.surface, opacity: busy ? 0.6 : 1 }]}
    >
      <Text style={{ color: primary ? t.onAccent : t.accent, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );

  const incident = data?.incident;
  const d = incident?.diagnosis;
  const answer = async (cause: string) => {
    if (await run(() => api.answerDiagnosis(incidentId, cause))) setChoosing(false);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      <ScrollView
        style={{ backgroundColor: t.background }}
        contentContainerStyle={{ padding: spacing.lg }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        <AlarmBar />
        {failure ?? error ? <Text style={{ color: t.critical, marginBottom: spacing.md }}>{failure ?? error}</Text> : null}
        {incident && (
          <>
            <View style={card}>
              <View style={styles.row}>
                <Text style={[styles.title, { color: t.text }]}>{incidentLabel(incident.kind)}</Text>
                <StatusBadge status={incident.status} />
              </View>
              <Text style={{ color: t.text }}>{incident.device_name}</Text>
              <Text style={{ color: t.textMuted }}>{incident.message}</Text>
              <Text style={{ color: t.textMuted }}>Opened {time(incident.opened_at)}</Text>
              {incident.products_at_risk && (
                <Text style={{ color: t.critical, fontWeight: "700" }}>▲ Products at risk. Check them before use.</Text>
              )}
            </View>

            {d && (
              <View style={[card, { borderColor: t.accent }]}>
                <Text style={{ color: t.accent, fontWeight: "700" }}>Incident Doctor (AI)</Text>
                <Text style={[styles.title, { color: t.text }]}>
                  {d.cause_label}{d.confidence !== null ? ` · ${Math.round(d.confidence * 100)}%` : ""}
                </Text>
                <Text style={{ color: t.textMuted }}>{d.explanation}</Text>
                <Text style={[styles.advice, { color: t.text, backgroundColor: t.accentSoft }]}>What to do: {d.action}</Text>
                {d.feedback_at && !choosing ? (
                  <Text style={{ color: t.text }}>
                    {d.feedback_cause === d.cause ? "✓ Confirmed by your team" : `✓ Real cause: ${d.feedback_label}`}
                  </Text>
                ) : choosing || d.cause === "unknown" ? (
                  <View style={{ gap: spacing.sm }}>
                    <Text style={{ color: t.text }}>What was the real cause?</Text>
                    {CAUSES.map(([value, label]) => button(label, () => void answer(value)))}
                  </View>
                ) : (
                  <View style={styles.buttons}>
                    {button("Yes, correct", () => void answer(d.cause))}
                    {button("No, another cause", () => setChoosing(true))}
                  </View>
                )}
              </View>
            )}

            <View style={card}>
              <Text style={[styles.subtitle, { color: t.text }]}>Response</Text>
              {incident.acknowledged_at ? (
                <Text style={{ color: t.text }}>✓ Seen by {incident.acknowledged_by?.username ?? "a former user"}</Text>
              ) : incident.status === "open" ? button("Mark as seen", () => void run(() => api.acknowledge(incidentId)), true) : null}
              {incident.work_started_at && <Text style={{ color: t.text }}>✓ Work started</Text>}
              {incident.status === "acknowledged" && !incident.work_started_at &&
                button("Start work", () => void run(() => api.startWork(incidentId)))}
              {incident.status === "resolved"
                ? <Text style={{ color: t.text }}>✓ Resolved {incident.resolved_at ? time(incident.resolved_at) : ""}</Text>
                : canResolve && button("Resolve incident", () => void run(() => api.resolve(incidentId)))}
            </View>

            <View style={card}>
              <Text style={[styles.subtitle, { color: t.text }]}>Discussion</Text>
              {data.messages.length === 0 && <Text style={{ color: t.textMuted }}>No messages yet.</Text>}
              {data.messages.map((m) => {
                const mine = m.author?.id === user?.id;
                return (
                  <View key={m.id} style={[styles.bubble, { alignSelf: mine ? "flex-end" : "flex-start", borderColor: t.border, backgroundColor: mine ? t.accentSoft : t.surface }]}>
                    <Text style={{ color: t.textMuted, fontSize: 12 }}>{m.author?.username ?? "Former user"} · {time(m.created_at)}</Text>
                    <Text style={{ color: t.text }}>{m.body}</Text>
                  </View>
                );
              })}
              <TextInput
                style={[styles.input, { color: t.text, borderColor: t.border }]}
                placeholder="Write a message…"
                placeholderTextColor={t.textMuted}
                multiline
                maxLength={2000}
                value={text}
                onChangeText={setText}
              />
              {button("Send", () => {
                const body = text.trim();
                if (body) void run(() => api.sendMessage(incidentId, body)).then((ok) => ok && setText(""));
              }, true)}
            </View>

            <View style={card}>
              <Text style={[styles.subtitle, { color: t.text }]}>Timeline</Text>
              {data.events.map((e) => (
                <View key={e.id} style={{ borderLeftWidth: 2, borderColor: t.accent, paddingLeft: spacing.md }}>
                  <Text style={{ color: t.text }}>{e.text}</Text>
                  <Text style={{ color: t.textMuted, fontSize: 12 }}>{time(e.at)}{e.actor ? ` · ${e.actor.username}` : ""}</Text>
                </View>
              ))}
            </View>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: radius, padding: spacing.lg, marginBottom: spacing.lg, gap: spacing.sm },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  title: { fontSize: 18, fontWeight: "700", flexShrink: 1 },
  subtitle: { fontSize: 16, fontWeight: "600" },
  advice: { padding: spacing.md, borderRadius: 8, overflow: "hidden" },
  button: { borderWidth: 1, borderRadius: 8, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, alignItems: "center" },
  bubble: { borderWidth: 1, borderRadius: 12, padding: spacing.md, maxWidth: "85%" },
  input: { borderWidth: 1, borderRadius: 8, padding: spacing.md, minHeight: 48 },
});
