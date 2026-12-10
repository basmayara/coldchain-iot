import { StyleSheet, Text, View } from "react-native";
import { spacing, useTheme } from "../theme";

export default function OfflineBanner({ savedAt }: { savedAt: number | null }) {
  const t = useTheme();
  if (!savedAt) return null;
  return (
    <View style={[styles.banner, { borderColor: t.warning }]}>
      <Text style={{ color: t.text }}>
        ◆ Offline: showing data cached at {new Date(savedAt).toLocaleTimeString()}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { borderWidth: 1, borderRadius: 8, padding: spacing.sm, marginBottom: spacing.md },
});
