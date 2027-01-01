import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { activeIncidents } from "../api/endpoints";
import type { Incident } from "../api/types";

const SEEN_KEY = "coldchain.notifiedIncidents";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export async function ensureNotificationPermission(): Promise<boolean> {
  if (!Device.isDevice) return false; // simulators may not display notifications
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("incidents", {
      name: "Cold chain incidents",
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const asked = await Notifications.requestPermissionsAsync();
  return asked.granted;
}

const LABELS: Record<string, string> = {
  temp_high: "Temperature too high",
  temp_low: "Temperature too low",
  humidity_high: "Humidity too high",
  humidity_low: "Humidity too low",
  temp_anomaly: "Unusual temperature pattern",
  humidity_anomaly: "Unusual humidity pattern",
  offline: "Device offline",
};

export function incidentLabel(kind: string) {
  return LABELS[kind] ?? kind;
}

/** Fetch active incidents and raise one local notification per incident not seen before. */
export async function checkForNewIncidents(): Promise<{ incidents: Incident[]; notified: number }> {
  const incidents = await activeIncidents();
  const seenRaw = await AsyncStorage.getItem(SEEN_KEY);
  const seen = new Set<number>(seenRaw ? (JSON.parse(seenRaw) as number[]) : []);
  const fresh = incidents.filter((i) => i.status === "open" && !seen.has(i.id));

  for (const incident of fresh) {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: `${incidentLabel(incident.kind)} · ${incident.device_name}`,
        body: incident.message || "A cold chain incident needs attention.",
        data: { incidentId: incident.id, deviceId: incident.device },
      },
      trigger: null,
    });
  }
  // Keep only ids that are still active so the list does not grow forever.
  const keep = incidents.map((i) => i.id);
  await AsyncStorage.setItem(SEEN_KEY, JSON.stringify(keep));
  return { incidents, notified: fresh.length };
}
