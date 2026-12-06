import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { DesktopUpdateState, HayzenDesktopBridge } from "@hayzen/contracts";

const bridge: HayzenDesktopBridge = {
  bootstrap: () => ipcRenderer.invoke("hayzen:bootstrap"),
  openBrightspace: (universityId) => ipcRenderer.invoke("hayzen:openBrightspace", universityId),
  openExternal: (url) => ipcRenderer.invoke("hayzen:openExternal", url),
  showDataFolder: () => ipcRenderer.invoke("hayzen:showDataFolder"),
  getMemoryUsage: () => ipcRenderer.invoke("hayzen:getMemoryUsage"),
  setTitleBarTheme: (dark) => ipcRenderer.invoke("hayzen:setTitleBarTheme", dark),
  getUpdateState: () => ipcRenderer.invoke("hayzen:getUpdateState"),
  checkForUpdate: () => ipcRenderer.invoke("hayzen:checkForUpdate"),
  downloadUpdate: () => ipcRenderer.invoke("hayzen:downloadUpdate"),
  installUpdate: () => ipcRenderer.invoke("hayzen:installUpdate"),
  setUpdateChannel: (channel) => ipcRenderer.invoke("hayzen:setUpdateChannel", channel),
  onUpdateState: (listener) => {
    // Wrap so the renderer never receives the IpcRendererEvent (and its sender handle).
    const handler = (_evt: IpcRendererEvent, state: DesktopUpdateState) => listener(state);
    ipcRenderer.on("hayzen:updateState", handler);
    return () => {
      ipcRenderer.removeListener("hayzen:updateState", handler);
    };
  },
};

contextBridge.exposeInMainWorld("hayzen", bridge);
