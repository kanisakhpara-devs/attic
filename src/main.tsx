import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Quick } from "./Quick";
import { applyLook } from "./look";
import "@fontsource-variable/bricolage-grotesque/wght.css";
import "./styles.css";

applyLook();
createRoot(document.getElementById("root")!).render(location.search === "?quick" ? <Quick /> : <App />);
