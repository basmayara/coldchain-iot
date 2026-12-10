import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator, type NativeStackScreenProps } from "@react-navigation/native-stack";
import { StatusBar } from "expo-status-bar";
import { ActivityIndicator, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "./src/context/AuthContext";
import DashboardScreen from "./src/screens/DashboardScreen";
import DeviceDetailScreen from "./src/screens/DeviceDetailScreen";
import LoginScreen from "./src/screens/LoginScreen";
import SettingsScreen from "./src/screens/SettingsScreen";

export type RootStackParamList = {
  Login: undefined;
  Dashboard: undefined;
  Device: { id: number; name: string };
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
      onOpenSettings={() => navigation.navigate("Settings")}
    />
  );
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
        <NavigationContainer>
          <RootNavigator />
        </NavigationContainer>
        <StatusBar style="auto" />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
