import { useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useAuth } from "../context/AuthContext";
import { radius, spacing, useTheme } from "../theme";

export default function LoginScreen({ onOpenSettings }: { onOpenSettings: () => void }) {
  const t = useTheme();
  const { login } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setBusy(false);
    }
  }

  const input = [styles.input, { color: t.text, borderColor: t.border, backgroundColor: t.surface }];
  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={[styles.screen, { backgroundColor: t.background }]}>
      <View style={[styles.card, { backgroundColor: t.surface, borderColor: t.border }]}>
        <Text style={[styles.title, { color: t.text }]}>❄ Cold Chain Monitor</Text>
        <TextInput style={input} placeholder="Username" placeholderTextColor={t.textMuted} autoCapitalize="none" value={username} onChangeText={setUsername} />
        <TextInput style={input} placeholder="Password" placeholderTextColor={t.textMuted} secureTextEntry value={password} onChangeText={setPassword} onSubmitEditing={submit} />
        {error ? <Text style={{ color: t.critical }}>{error}</Text> : null}
        <Pressable style={[styles.button, { backgroundColor: t.accent }]} onPress={submit} disabled={busy || !username || !password}>
          {busy ? <ActivityIndicator color={t.onAccent} /> : <Text style={{ color: t.onAccent, fontWeight: "600" }}>Sign in</Text>}
        </Pressable>
        <Pressable onPress={onOpenSettings}>
          <Text style={{ color: t.accent, textAlign: "center" }}>Server settings</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: "center", padding: spacing.xl },
  card: { borderWidth: 1, borderRadius: radius, padding: spacing.xl, gap: spacing.md },
  title: { fontSize: 22, fontWeight: "700", textAlign: "center", marginBottom: spacing.sm },
  input: { borderWidth: 1, borderRadius: 8, padding: spacing.md, fontSize: 16 },
  button: { borderRadius: 8, padding: spacing.md, alignItems: "center" },
});
