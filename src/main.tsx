import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { BackgroundProvider } from "./backgrounds/BackgroundProvider";
import "./styles.css";
import "./material.css";
import "./ui/glass.css";
import "./ui/calendar-glass.css";
import "./ui/pages-glass.css";
import "./ui/dialogs-glass.css";
import "./backgrounds/background.css";
import "./ui/liquid-glass.css";
import "./ui/liquid-motion.css";
import "./ui/native.css";
import "./ui/native-shell.css";
import "./components/native-detail.css";
import "./components/empty-native.css";
import "./ui/week-focus.css";
import { initializeAppearance } from "./ui/appearance";

const disposeAppearance = initializeAppearance();
if (import.meta.hot) import.meta.hot.dispose(disposeAppearance);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BackgroundProvider><App /></BackgroundProvider>
  </StrictMode>,
);
