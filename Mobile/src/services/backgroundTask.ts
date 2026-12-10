import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";
import { tokens } from "../api/client";
import { devices, overview } from "../api/endpoints";
import { writeCache } from "./cache";
import { checkForNewIncidents } from "./notifications";

export const BACKGROUND_REFRESH_TASK = "coldchain-background-refresh";

/**
 * Runs periodically while the app is in the background (the OS decides the
 * exact schedule; minimum ~15 minutes). Refreshes the offline cache and
 * raises local notifications for new incidents.
 */
TaskManager.defineTask(BACKGROUND_REFRESH_TASK, async () => {
  try {
    if (!(await tokens.access())) return BackgroundTask.BackgroundTaskResult.Success;
    const [list, stats] = await Promise.all([devices(), overview()]);
    await writeCache("devices", list);
    await writeCache("overview", stats);
    await checkForNewIncidents();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export async function registerBackgroundRefresh(): Promise<boolean> {
  const status = await BackgroundTask.getStatusAsync();
  if (status !== BackgroundTask.BackgroundTaskStatus.Available) return false;
  if (!(await TaskManager.isTaskRegisteredAsync(BACKGROUND_REFRESH_TASK))) {
    await BackgroundTask.registerTaskAsync(BACKGROUND_REFRESH_TASK, { minimumInterval: 15 });
  }
  return true;
}

export async function unregisterBackgroundRefresh(): Promise<void> {
  if (await TaskManager.isTaskRegisteredAsync(BACKGROUND_REFRESH_TASK)) {
    await BackgroundTask.unregisterTaskAsync(BACKGROUND_REFRESH_TASK);
  }
}
