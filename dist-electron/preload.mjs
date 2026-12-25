"use strict";
const electron = require("electron");
const LIVE_STREAM_CHANNELS = {
  engineState: "stream:engine-state",
  engineStart: "stream:engine-start",
  engineStop: "stream:engine-stop",
  engineStateChanged: "stream:engine-state-changed",
  openOutput: "stream:open-output",
  saveExport: "stream:save-export",
  getAssemblyAiKey: "stream:get-assemblyai-key",
  setAssemblyAiKey: "stream:set-assemblyai-key",
  sttGetModels: "stream:stt-get-models",
  sttSetModel: "stream:stt-set-model",
  externalSttStart: "stream:external-stt-start",
  externalSttAudio: "stream:external-stt-audio",
  externalSttPause: "stream:external-stt-pause",
  externalSttResume: "stream:external-stt-resume",
  externalSttFinish: "stream:external-stt-finish",
  externalSttAbort: "stream:external-stt-abort",
  externalSttError: "stream:external-stt-error"
};
const liveStreamBridge = {
  getEngineState: () => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.engineState),
  startEngine: (sttSource) => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.engineStart, sttSource),
  stopEngine: () => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.engineStop),
  openOutputWindow: () => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.openOutput),
  saveExport: (kind) => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.saveExport, kind),
  getAssemblyAiKey: () => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.getAssemblyAiKey),
  setAssemblyAiKey: (apiKey) => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.setAssemblyAiKey, apiKey),
  getSttModels: () => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.sttGetModels),
  setSttModel: (payload) => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.sttSetModel, payload),
  startExternalStt: (apiKey) => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.externalSttStart, apiKey),
  sendExternalSttAudio: (pcmBuffer) => {
    electron.ipcRenderer.send(LIVE_STREAM_CHANNELS.externalSttAudio, pcmBuffer);
  },
  pauseExternalStt: () => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.externalSttPause),
  resumeExternalStt: () => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.externalSttResume),
  finishExternalStt: () => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.externalSttFinish),
  abortExternalStt: () => electron.ipcRenderer.invoke(LIVE_STREAM_CHANNELS.externalSttAbort),
  onExternalSttError: (listener) => {
    const wrapped = (event, message) => {
      listener(message);
    };
    electron.ipcRenderer.on(LIVE_STREAM_CHANNELS.externalSttError, wrapped);
    return () => {
      electron.ipcRenderer.removeListener(LIVE_STREAM_CHANNELS.externalSttError, wrapped);
    };
  },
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
