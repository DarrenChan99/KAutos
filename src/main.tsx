import { createRoot } from "react-dom/client";
import { App } from "./ui/App";
import { Crash } from "./ui/Crash";
import "./ui/tokens.css";
import "./ui/app.css";

createRoot(document.getElementById("root")!).render(<Crash><App /></Crash>);

// A file dropped beside the Import sheet would open in place of the app.
for (const type of ["dragover", "drop"] as const) addEventListener(type, e => {
  if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "none";
});
