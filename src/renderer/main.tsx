// Theme first: everything after this reads its custom properties.
import "../../defaults/theme.css";
import "./app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import { createRuntime } from "./runtime";

const container = document.getElementById("root");
if (!container) throw new Error("index.html is missing the #root element.");

const runtime = createRuntime(window.polluxBridge);

createRoot(container).render(
  <StrictMode>
    <App runtime={runtime} />
  </StrictMode>,
);
