/// <reference types="vite/client" />
import type { HayzenDesktopBridge } from "@hayzen/contracts";

declare global {
  interface ImportMetaEnv {
    readonly VITE_HAYZEN_WS_URL?: string;
    readonly VITE_HAYZEN_TOKEN?: string;
  }
  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }
  interface Window {
    hayzen?: HayzenDesktopBridge;
  }
}

declare module "*.css";

export {};
