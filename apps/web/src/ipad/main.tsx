import "@fontsource-variable/inter";
import "../styles/theme.css";
import "./ipad.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { IpadApp } from "./IpadApp";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root");

// The chrome follows the iPad's appearance; pages stay white paper either way.
const dark = window.matchMedia("(prefers-color-scheme: dark)");
const applyScheme = () => document.documentElement.classList.toggle("dark", dark.matches);
applyScheme();
dark.addEventListener("change", applyScheme);

createRoot(root).render(
  <StrictMode>
    <IpadApp />
  </StrictMode>,
);
