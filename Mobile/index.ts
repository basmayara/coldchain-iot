import { registerRootComponent } from "expo";
// Background tasks must be defined at module scope, before the app renders.
import "./src/services/backgroundTask";
import App from "./App";

registerRootComponent(App);
