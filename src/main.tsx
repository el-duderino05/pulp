// SPDX-License-Identifier: MPL-2.0
import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/400-italic.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "@fontsource/gelasio/400.css";
import "@fontsource/gelasio/400-italic.css";
import "@fontsource/gelasio/600.css";
import "@fontsource/gelasio/700.css";
import "./theme.css";
import App from "./App";
import { startTheme } from "./app/theme";
import { ignoreFileDrops } from "./app/fileDrops";

startTheme();
ignoreFileDrops(window);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
