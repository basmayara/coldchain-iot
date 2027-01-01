import { setAudioModeAsync, useAudioPlayer } from "expo-audio";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Vibration } from "react-native";
import type { Incident } from "../api/types";
import { useAuth } from "../context/AuthContext";

interface AlarmValue {
  ringing: Incident[];
  /** Tell the alarm which incidents are active right now. */
  report: (incidents: Incident[]) => void;
  /** Stop the sound on this phone. The alert still has to be marked as seen. */
  stop: () => void;
}

const AlarmContext = createContext<AlarmValue | null>(null);

/** Rings while an alert has not been seen, until someone stops the sound. */
export function AlarmProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const player = useAudioPlayer(require("../../assets/alarm.wav"));
  const [unseen, setUnseen] = useState<Incident[]>([]);
  const [silenced, setSilenced] = useState<number[]>([]);

  const ringing = useMemo(
    () => (user ? unseen.filter((i) => !silenced.includes(i.id)) : []),
    [user, unseen, silenced],
  );
  const active = ringing.length > 0;

  useEffect(() => {
    void setAudioModeAsync({ playsInSilentMode: true }).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!active) return;
    player.loop = true;
    void player.seekTo(0).catch(() => undefined);
    player.play();
    Vibration.vibrate([0, 500, 700], true);
    return () => {
      Vibration.cancel();
      try {
        player.pause();
      } catch {
        // the player is already released when the app closes
      }
    };
  }, [active, player]);

  const report = useCallback((incidents: Incident[]) => setUnseen(incidents.filter((i) => i.status === "open")), []);
  const stop = useCallback(() => setSilenced((ids) => [...new Set([...ids, ...unseen.map((i) => i.id)])]), [unseen]);

  const value = useMemo(() => ({ ringing, report, stop }), [ringing, report, stop]);
  return <AlarmContext.Provider value={value}>{children}</AlarmContext.Provider>;
}

export function useAlarm() {
  const ctx = useContext(AlarmContext);
  if (!ctx) throw new Error("useAlarm must be used within AlarmProvider");
  return ctx;
}
