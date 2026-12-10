import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { defaultApiUrl, getApiUrl, setApiUrl } from "../api/config";
import { radius, spacing, useTheme } from "../theme";

export default function SettingsScreen({ onDone }: { onDone: () => void }) {
  const t = useTheme();
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    void getApiUrl().then(setUrl);
  }, []);

  async function test() {
    setStatus("Testing…");
    try {
      const res = await fetch(`${url.replace(/\/+$/, "")}/health/`);
      setStatus(res.ok ? "✓ Server reachable" : `▲ Server answered HTTP ${res.status}`);
    } catch {
      setStatus("▲ Cannot reach server");
    }
  }

  async function save() {
    await setApiUrl(url);
    onDone();
  }

  return (
    <View style={[styles.screen, { backgroundColor: t.background }]}>
      <View style={[styles.card, { backgroundColor: t.surface, borderColor: t.border }]}>
        <Text style={{ color: t.text, fontWeight: "600" }}>Backend API URL</Text>
        <TextInput
          value={url}
          onChangeText={setUrl}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          style={[styles.input, { color: t.text, borderColor: t.border }]}
        />
        <Text style={{ color: t.textMuted, fontSize: 12 }}>
          Default: {defaultApiUrl()}. On a phone, use your computer's LAN IP, not localhost.
        </Text>
        {status ? <Text style={{ color: t.text }}>{status}</Text> : null}
        <View style={styles.row}>
          <Pressable style={[styles.btn, { borderColor: t.accent }]} onPress={test}><Text style={{ color: t.accent }}>Test</Text></Pressable>
          <Pressable style={[styles.btn, { backgroundColor: t.accent, borderColor: t.accent }]} onPress={save}><Text style={{ color: t.onAccent }}>Save</Text></Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: spacing.lg },
  card: { borderWidth: 1, borderRadius: radius, padding: spacing.lg, gap: spacing.md },
  input: { borderWidth: 1, borderRadius: 8, padding: spacing.md },
  row: { flexDirection: "row", gap: spacing.md, justifyContent: "flex-end" },
  btn: { borderWidth: 1, borderRadius: 8, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
});
