import { create } from "zustand";
import type { StreamInputMode } from "@shared/live-stream";

export type CaptureOverrides = {
  cameraId?: string;
  microphoneId?: string;
  audioProcessing?: boolean;
};

const CANCELLED_MESSAGE = "Capture was cancelled.";

function describeMediaError(error: unknown): string {
  if (error instanceof Error && error.message === CANCELLED_MESSAGE) {
    return CANCELLED_MESSAGE;
  }
  const name = error instanceof DOMException || error instanceof Error ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return "Camera or microphone access was denied. Allow access in your system privacy settings and try again.";
    case "NotFoundError":
    case "DevicesNotFoundError":
      return "No matching camera or microphone was found. Connect a device and refresh the device list.";
    case "NotReadableError":
    case "TrackStartError":
      return "The camera or microphone is already in use by another application or could not be started.";
    case "OverconstrainedError":
    case "ConstraintNotSatisfiedError":
      return "The selected device is no longer available. Refresh the device list and choose another device.";
    case "AbortError":
      return "Starting the camera or microphone was interrupted. Please try again.";
    default:
      return "Could not start the camera or microphone. Check the device and try again.";
  }
}

function stopTracks(mediaStream: MediaStream): void {
  for (const track of mediaStream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Tracks can already be ended when a device is unplugged.
    }
  }
}

function buildStreamKey(
  includeVideo: boolean,
  cameraId: string,
  microphoneId: string,
  audioProcessing: boolean,
): string {
  return JSON.stringify({ includeVideo, cameraId, microphoneId, audioProcessing });
}

type MediaCaptureStoreState = {
  cameras: MediaDeviceInfo[];
  microphones: MediaDeviceInfo[];
  selectedCameraId: string;
  selectedMicrophoneId: string;
  audioProcessing: boolean;
  stream: MediaStream | null;
  isAcquiring: boolean;
  error: string | null;
  init: () => void;
  dispose: () => void;
  refreshDevices: () => Promise<void>;
  startPreview: (includeVideo: boolean, overrides?: CaptureOverrides) => Promise<void>;
  prepareForStream: (inputMode: StreamInputMode) => Promise<MediaStream>;
  setSelectedCameraId: (deviceId: string) => void;
  setSelectedMicrophoneId: (deviceId: string) => void;
  setAudioProcessing: (enabled: boolean) => void;
  clearError: () => void;
  release: () => void;
};

export const useMediaCaptureStore = create<MediaCaptureStoreState>()((set, get) => {
  let active = false;
  let activeStream: MediaStream | null = null;
  let streamKey: string | null = null;
  let operation = 0;
  let selectedCameraId = "";
  let selectedMicrophoneId = "";
  let audioProcessing = true;
  let deviceChangeHandler: (() => void) | null = null;

  const refreshDevices = async (): Promise<void> => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      if (active) {
        set({ error: "Camera and microphone access is not available in this environment." });
      }
      return;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (!active) {
        return;
      }
      const nextCameras = devices.filter((device) => device.kind === "videoinput");
      const nextMicrophones = devices.filter((device) => device.kind === "audioinput");
      if (
        nextCameras.length > 0 &&
        !nextCameras.some((device) => device.deviceId === selectedCameraId)
      ) {
        selectedCameraId = nextCameras[0].deviceId;
      }
      if (
        nextMicrophones.length > 0 &&
        !nextMicrophones.some((device) => device.deviceId === selectedMicrophoneId)
      ) {
        selectedMicrophoneId = nextMicrophones[0].deviceId;
      }
      set({
        cameras: nextCameras,
        microphones: nextMicrophones,
        selectedCameraId,
        selectedMicrophoneId,
      });
    } catch (deviceError) {
      console.error("[live-stream] Could not list media devices:", deviceError);
      if (active) {
        set({ error: "Could not list cameras and microphones. Check device permissions and try again." });
      }
    }
  };

  const openStream = async (
    includeVideo: boolean,
    overrides?: CaptureOverrides,
  ): Promise<MediaStream> => {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Camera and microphone access is not available in this environment.");
    }

    const cameraId = (overrides?.cameraId ?? selectedCameraId) || "";
    const microphoneId = (overrides?.microphoneId ?? selectedMicrophoneId) || "";
    const audioProcessingEnabled = overrides?.audioProcessing ?? audioProcessing;
    const key = buildStreamKey(includeVideo, cameraId, microphoneId, audioProcessingEnabled);
    const existing = activeStream;
    if (
      existing &&
      streamKey === key &&
      existing.getAudioTracks().some((track) => track.readyState === "live") &&
      (!includeVideo || existing.getVideoTracks().some((track) => track.readyState === "live"))
    ) {
      if (active) {
        set({ error: null });
      }
      return existing;
    }

    const operationId = ++operation;
    if (existing) {
      activeStream = null;
      streamKey = null;
      if (active) {
        set({ stream: null });
      }
      stopTracks(existing);
    }

    set({ isAcquiring: true, error: null });

    const audioConstraints: MediaTrackConstraints = {
      echoCancellation: audioProcessingEnabled,
      noiseSuppression: audioProcessingEnabled,
      autoGainControl: audioProcessingEnabled,
    };
    if (microphoneId) {
      audioConstraints.deviceId = { exact: microphoneId };
    }

    let videoConstraints: MediaTrackConstraints | false = false;
    if (includeVideo) {
      videoConstraints = {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30 },
      };
      if (cameraId) {
        videoConstraints.deviceId = { exact: cameraId };
      }
    }

    try {
      const acquired = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: videoConstraints,
      });

      if (operationId !== operation || !active) {
        stopTracks(acquired);
        throw new Error(CANCELLED_MESSAGE);
      }

      const handleTrackEnded = () => {
        if (activeStream !== acquired) {
          return;
        }
        if (active) {
          set({ error: "A camera or microphone was disconnected." });
        }
        void get().refreshDevices();
      };
      for (const track of acquired.getTracks()) {
        track.addEventListener("ended", handleTrackEnded, { once: true });
      }

      activeStream = acquired;
      streamKey = key;
      set({ stream: acquired, error: null });
      void get().refreshDevices();
      return acquired;
    } catch (captureError) {
      const message = describeMediaError(captureError);
      if (operationId === operation && active && message !== CANCELLED_MESSAGE) {
        set({ error: message });
      }
      throw captureError instanceof Error && captureError.message === CANCELLED_MESSAGE
        ? captureError
        : new Error(message);
    } finally {
      if (operationId === operation && active) {
        set({ isAcquiring: false });
      }
    }
  };

  const release = (): void => {
    operation += 1;
    const current = activeStream;
    activeStream = null;
    streamKey = null;
    if (current) {
      stopTracks(current);
    }
    if (active) {
      set({ stream: null, isAcquiring: false });
    }
  };

  return {
    cameras: [],
    microphones: [],
    selectedCameraId: "",
    selectedMicrophoneId: "",
    audioProcessing: true,
    stream: null,
    isAcquiring: false,
    error: null,

    init: () => {
      active = true;
      if (deviceChangeHandler && navigator.mediaDevices) {
        navigator.mediaDevices.removeEventListener("devicechange", deviceChangeHandler);
      }
      deviceChangeHandler = () => {
        void get().refreshDevices();
      };
      navigator.mediaDevices?.addEventListener?.("devicechange", deviceChangeHandler);
      void get().refreshDevices();
    },

    dispose: () => {
      active = false;
      operation += 1;
      if (deviceChangeHandler && navigator.mediaDevices) {
        navigator.mediaDevices.removeEventListener("devicechange", deviceChangeHandler);
      }
      deviceChangeHandler = null;
      const current = activeStream;
      activeStream = null;
      streamKey = null;
      if (current) {
        stopTracks(current);
      }
      selectedCameraId = "";
      selectedMicrophoneId = "";
      audioProcessing = true;
      set({
        cameras: [],
        microphones: [],
        selectedCameraId: "",
        selectedMicrophoneId: "",
        audioProcessing: true,
        stream: null,
        isAcquiring: false,
        error: null,
      });
    },

    refreshDevices,

    startPreview: async (includeVideo, overrides) => {
      try {
        await openStream(includeVideo, overrides);
      } catch (previewError) {
        if (previewError instanceof Error && previewError.message !== CANCELLED_MESSAGE) {
          console.warn("[live-stream] Preview could not start:", previewError.message);
        }
      }
    },

    prepareForStream: (inputMode) => openStream(inputMode === "audio_video"),

    setSelectedCameraId: (deviceId) => {
      selectedCameraId = deviceId;
      set({ selectedCameraId: deviceId });
    },

    setSelectedMicrophoneId: (deviceId) => {
      selectedMicrophoneId = deviceId;
      set({ selectedMicrophoneId: deviceId });
    },

    setAudioProcessing: (enabled) => {
      audioProcessing = enabled;
      set({ audioProcessing: enabled });
    },

    clearError: () => set({ error: null }),

    release,
  };
});
