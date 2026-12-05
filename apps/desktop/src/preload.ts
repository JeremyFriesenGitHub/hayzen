import { contextBridge, ipcRenderer } from "electron";
import type { HayzenDesktopBridge } from "@hayzen/contracts";

const bridge: HayzenDesktopBridge = {
  bootstrap: () => ipcRenderer.invoke("hayzen:bootstrap"),
  openBrightspace: (universityId) => ipcRenderer.invoke("hayzen:openBrightspace", universityId),
  openExternal: (url) => ipcRenderer.invoke("hayzen:openExternal", url),
  showDataFolder: () => ipcRenderer.invoke("hayzen:showDataFolder"),
  getMemoryUsage: () => ipcRenderer.invoke("hayzen:getMemoryUsage"),
  setTitleBarTheme: (dark) => ipcRenderer.invoke("hayzen:setTitleBarTheme", dark),
};

contextBridge.exposeInMainWorld("hayzen", bridge);
