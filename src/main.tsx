import React from "react";
import ReactDOM from "react-dom/client";
import "@xterm/xterm/css/xterm.css";
import "./styles/global.css";
import { installDevTelemetry } from "./lib/devTelemetry";
import { WorkbenchProvider } from "./state/store";
import { App } from "./App";

installDevTelemetry();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <WorkbenchProvider>
      <App />
    </WorkbenchProvider>
  </React.StrictMode>,
);
