import "./styles/theme.css";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { router } from "./router";
import { HayzenProvider } from "./state/store";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root");

createRoot(root).render(
  <StrictMode>
    <HayzenProvider>
      <RouterProvider router={router} />
    </HayzenProvider>
  </StrictMode>,
);
