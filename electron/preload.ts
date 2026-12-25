import { ipcRenderer, contextBridge } from 'electron'
import { LIVE_STREAM_CHANNELS } from '@shared/live-stream-ipc'
import type {
  LiveStreamBridge,
  LiveStreamResult,
  SavedExport,
  StreamEngineState,
  StreamExportKind,
  SttModelsResponse,
  SttModelSwitchPayload,
  SttModelSwitchResponse,
  SttSource,
} from '@shared/live-stream'

const liveStreamBridge: LiveStreamBridge = {
  getEngineState: () =>
    ipcRenderer.invoke(LIVE_STREAM_CHANNELS.engineState) as Promise<
      LiveStreamResult<StreamEngineState>
    >,
  startEngine: (sttSource?: SttSource) =>
    ipcRenderer.invoke(LIVE_STREAM_CHANNELS.engineStart, sttSource) as Promise<
      LiveStreamResult<StreamEngineState>
    >,
  stopEngine: () =>
    ipcRenderer.invoke(LIVE_STREAM_CHANNELS.engineStop) as Promise<
      LiveStreamResult<StreamEngineState>
    >,
  openOutputWindow: () =>
    ipcRenderer.invoke(LIVE_STREAM_CHANNELS.openOutput) as Promise<LiveStreamResult<null>>,
  saveExport: (kind: StreamExportKind) =>
    ipcRenderer.invoke(LIVE_STREAM_CHANNELS.saveExport, kind) as Promise<
      LiveStreamResult<SavedExport | null>
    >,
  getAssemblyAiKey: () =>
    ipcRenderer.invoke(LIVE_STREAM_CHANNELS.getAssemblyAiKey) as Promise<
      LiveStreamResult<string>
    >,
  setAssemblyAiKey: (apiKey: string) =>
    ipcRenderer.invoke(LIVE_STREAM_CHANNELS.setAssemblyAiKey, apiKey) as Promise<
      LiveStreamResult<null>
    >,
  getSttModels: () =>
    ipcRenderer.invoke(LIVE_STREAM_CHANNELS.sttGetModels) as Promise<
      LiveStreamResult<SttModelsResponse>
    >,
  setSttModel: (payload: SttModelSwitchPayload) =>
    ipcRenderer.invoke(LIVE_STREAM_CHANNELS.sttSetModel, payload) as Promise<
      LiveStreamResult<SttModelSwitchResponse>
    >,
  startExternalStt: (apiKey?: string) =>
    ipcRenderer.invoke(LIVE_STREAM_CHANNELS.externalSttStart, apiKey) as Promise<
      LiveStreamResult<null>
    >,
  sendExternalSttAudio: (pcmBuffer: ArrayBuffer) => {
    ipcRenderer.send(LIVE_STREAM_CHANNELS.externalSttAudio, pcmBuffer)
  },
  pauseExternalStt: () =>
    ipcRenderer.invoke(LIVE_STREAM_CHANNELS.externalSttPause) as Promise<
      LiveStreamResult<null>
    >,
  resumeExternalStt: () =>
    ipcRenderer.invoke(LIVE_STREAM_CHANNELS.externalSttResume) as Promise<
      LiveStreamResult<null>
    >,
  finishExternalStt: () =>
    ipcRenderer.invoke(LIVE_STREAM_CHANNELS.externalSttFinish) as Promise<
      LiveStreamResult<null>
    >,
  abortExternalStt: () =>
    ipcRenderer.invoke(LIVE_STREAM_CHANNELS.externalSttAbort) as Promise<
      LiveStreamResult<null>
    >,
  onExternalSttError: (listener: (message: string) => void) => {
    const wrapped = (event: Electron.IpcRendererEvent, message: string) => {
      void event
      listener(message)
    }
    ipcRenderer.on(LIVE_STREAM_CHANNELS.externalSttError, wrapped)
    return () => {
      ipcRenderer.removeListener(LIVE_STREAM_CHANNELS.externalSttError, wrapped)
    }
  },
  onEngineStateChanged: (listener: (state: StreamEngineState) => void) => {
    const wrapped = (event: Electron.IpcRendererEvent, state: StreamEngineState) => {
      void event
      listener(state)
    }
    ipcRenderer.on(LIVE_STREAM_CHANNELS.engineStateChanged, wrapped)
    return () => {
      ipcRenderer.removeListener(LIVE_STREAM_CHANNELS.engineStateChanged, wrapped)
    }
  },
}

contextBridge.exposeInMainWorld('lcaudio', {
  stream: liveStreamBridge,
})

// --------- Expose some API to the Renderer process ---------
contextBridge.exposeInMainWorld('ipcRenderer', {
  on(...args: Parameters<typeof ipcRenderer.on>) {
    const [channel, listener] = args
    return ipcRenderer.on(channel, (event, ...args) => listener(event, ...args))
  },
  off(...args: Parameters<typeof ipcRenderer.off>) {
    const [channel, ...omit] = args
    return ipcRenderer.off(channel, ...omit)
  },
  send(...args: Parameters<typeof ipcRenderer.send>) {
    const [channel, ...omit] = args
    return ipcRenderer.send(channel, ...omit)
  },
  invoke(...args: Parameters<typeof ipcRenderer.invoke>) {
    const [channel, ...omit] = args
    return ipcRenderer.invoke(channel, ...omit)
  },
  removeAllListeners(...args: Parameters<typeof ipcRenderer.removeAllListeners>) {
    const [channel] = args
    return ipcRenderer.removeAllListeners(channel)
  }

  // You can expose other APTs you need here.
  // ...
})
