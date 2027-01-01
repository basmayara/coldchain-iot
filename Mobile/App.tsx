import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator, type NativeStackScreenProps } from "@react-navigation/native-stack";
import { StatusBar } from "expo-status-bar";
import { ActivityIndicator, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AlarmProvider } from "./src/alarm/AlarmContext";
import { AuthProvider, useAuth } from "./src/context/AuthContext";
import DashboardScreen from "./src/screens/DashboardScreen";
import DeviceDetailScreen from "./src/screens/DeviceDetailScreen";
import AlertsScreen from "./src/screens/AlertsScreen";
import IncidentScreen from "./src/screens/IncidentScreen";
import LoginScreen from "./src/screens/LoginScreen";
import SettingsScreen from "./src/screens/SettingsScreen";

export type RootStackParamList = {
  Login: undefined;
  Dashboard: undefined;
  Device: { id: number; name: string };
  Incident: { id: number; title: string };
  Alerts: undefined;
  Settings: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

function LoginRoute({ navigation }: NativeStackScreenProps<RootStackParamList, "Login">) {
  return <LoginScreen onOpenSettings={() => navigation.navigate("Settings")} />;
}

function DashboardRoute({ navigation }: NativeStackScreenProps<RootStackParamList, "Dashboard">) {
  return (
    <DashboardScreen
      onOpenDevice={(d) => navigation.navigate("Device", { id: d.id, name: d.name })}
      onOpenIncident={(i) => navigation.navigate("Incident", { id: i.id, title: i.reference })}
      onOpenAlerts={() => navigation.navigate("Alerts")}
      onOpenSettings={() => navigation.navigate("Settings")}
    />
  );
}

function IncidentRoute({ route }: NativeStackScreenProps<RootStackParamList, "Incident">) {
  return <IncidentScreen incidentId={route.params.id} />;
}

function AlertsRoute({ navigation }: NativeStackScreenProps<RootStackParamList, "Alerts">) {
  return <AlertsScreen onOpenIncident={(id) => navigation.navigate("Incident", { id, title: "Incident" })} />;
}

function DeviceRoute({ route }: NativeStackScreenProps<RootStackParamList, "Device">) {
  return <DeviceDetailScreen deviceId={route.params.id} />;
}

function SettingsRoute({ navigation }: NativeStackScreenProps<RootStackParamList, "Settings">) {
  return <SettingsScreen onDone={() => navigation.goBack()} />;
}

function RootNavigator() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <ActivityIndicator />
      </View>
    );
  }
  return (
    <Stack.Navigator>
      {user ? (
        <>
          <Stack.Screen name="Dashboard" component={DashboardRoute} options={{ title: "Cold Chain" }} />
          <Stack.Screen name="Device" component={DeviceRoute} options={({ route }) => ({ title: route.params.name })} />
          <Stack.Screen name="Incident" component={IncidentRoute} options={({ route }) => ({ title: route.params.title })} />
          <Stack.Screen name="Alerts" component={AlertsRoute} />
        </>
      ) : (
        <Stack.Screen name="Login" component={LoginRoute} options={{ headerShown: false }} />
      )}
      <Stack.Screen name="Settings" component={SettingsRoute} />
    </Stack.Navigator>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <AlarmProvider>
          <NavigationContainer>
            <RootNavigator />
          </NavigationContainer>
        </AlarmProvider>
        <StatusBar style="dark" />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
