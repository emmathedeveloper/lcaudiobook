"use strict";
const electron = require("electron");
const LIVE_STREAM_CHANNELS = {
  engineState: "stream:engine-state",
  engineStart: "stream:engine-start",
  engineStop: "stream:engine-stop",
  engineStateChanged: "stream:engine-state-changed",
  openOutput: "stream:open-output",
  saveExport: "stream:save-export"
};
const liveStreamBridge = {
  getEngineState: () => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.engineState),
  startEngine: () => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.engineStart),
  stopEngine: () => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.engineStop),
  openOutputWindow: () => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.openOutput),
  saveExport: (kind) => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.saveExport, kind),
  onEngineStateChanged: (listener) => {
    const wrapped = (event, state) => {
      listener(state);
    };
    electron.ipcRenderer.on(LIVE_STREAM_CHANNELS.engineStateChanged, wrapped);
    return () => {
      electron.ipcRenderer.removeListener(LIVE_STREAM_CHANNELS.engineStateChanged, wrapped);
    };
  }
};
electron.contextBridge.exposeInMainWorld("lcaudio", {
  stream: liveStreamBridge
});
electron.contextBridge.exposeInMainWorld("ipcRenderer", {
  on(...args) {
    const [channel, listener] = args;
    return electron.ipcRenderer.on(channel, (event, ...args2) => listener(event, ...args2));
  },
  off(...args) {
    const [channel, ...omit] = args;
    return electron.ipcRenderer.off(channel, ...omit);
  },
  send(...args) {
    const [channel, ...omit] = args;
    return electron.ipcRenderer.send(channel, ...omit);
  },
  invoke(...args) {
    const [channel, ...omit] = args;
    return electron.ipcRenderer.invoke(channel, ...omit);
  },
  removeAllListeners(...args) {
    const [channel] = args;
    return electron.ipcRenderer.removeAllListeners(channel);
  }
  // You can expose other APTs you need here.
  // ...
});
