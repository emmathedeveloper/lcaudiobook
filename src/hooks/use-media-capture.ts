import { useCallback, useEffect, useRef, useState } from "react";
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

export function useMediaCapture() {
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [selectedCameraId, setSelectedCameraIdState] = useState("");
  const [selectedMicrophoneId, setSelectedMicrophoneIdState] = useState("");
  const [audioProcessing, setAudioProcessingState] = useState(true);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [isAcquiring, setIsAcquiring] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const streamRef = useRef<MediaStream | null>(null);
  const streamKeyRef = useRef<string | null>(null);
  const operationRef = useRef(0);
  const selectedCameraIdRef = useRef("");
  const selectedMicrophoneIdRef = useRef("");
  const audioProcessingRef = useRef(true);
  const refreshDevicesRef = useRef<() => Promise<void>>(async () => undefined);

  const refreshDevices = useCallback(async (): Promise<void> => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      if (mountedRef.current) {
        setError("Camera and microphone access is not available in this environment.");
      }
      return;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (!mountedRef.current) {
        return;
      }
      const nextCameras = devices.filter((device) => device.kind === "videoinput");
      const nextMicrophones = devices.filter((device) => device.kind === "audioinput");
      setCameras(nextCameras);
      setMicrophones(nextMicrophones);

      if (
        nextCameras.length > 0 &&
        !nextCameras.some((device) => device.deviceId === selectedCameraIdRef.current)
      ) {
        const fallback = nextCameras[0].deviceId;
        selectedCameraIdRef.current = fallback;
        setSelectedCameraIdState(fallback);
      }
      if (
        nextMicrophones.length > 0 &&
        !nextMicrophones.some((device) => device.deviceId === selectedMicrophoneIdRef.current)
      ) {
        const fallback = nextMicrophones[0].deviceId;
        selectedMicrophoneIdRef.current = fallback;
        setSelectedMicrophoneIdState(fallback);
      }
    } catch (deviceError) {
      console.error("[live-stream] Could not list media devices:", deviceError);
      if (mountedRef.current) {
        setError("Could not list cameras and microphones. Check device permissions and try again.");
      }
    }
  }, []);

  refreshDevicesRef.current = refreshDevices;

  useEffect(() => {
    mountedRef.current = true;
    void refreshDevices();
    const mediaDevices = navigator.mediaDevices;
    const handleDeviceChange = () => {
      void refreshDevicesRef.current();
    };
    mediaDevices?.addEventListener?.("devicechange", handleDeviceChange);
    return () => {
      mountedRef.current = false;
      operationRef.current += 1;
      mediaDevices?.removeEventListener?.("devicechange", handleDeviceChange);
      const active = streamRef.current;
      streamRef.current = null;
      streamKeyRef.current = null;
      if (active) {
        stopTracks(active);
      }
    };
  }, [refreshDevices]);

  const release = useCallback((): void => {
    operationRef.current += 1;
    const active = streamRef.current;
    streamRef.current = null;
    streamKeyRef.current = null;
    if (active) {
      stopTracks(active);
    }
    if (mountedRef.current) {
      setStream(null);
      setIsAcquiring(false);
    }
  }, []);

  const openStream = useCallback(
    async (
      includeVideo: boolean,
      overrides?: CaptureOverrides,
    ): Promise<MediaStream> => {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Camera and microphone access is not available in this environment.");
      }

      const cameraId = (overrides?.cameraId ?? selectedCameraIdRef.current) || "";
      const microphoneId = (overrides?.microphoneId ?? selectedMicrophoneIdRef.current) || "";
      const audioProcessingEnabled =
        overrides?.audioProcessing ?? audioProcessingRef.current;
      const key = buildStreamKey(includeVideo, cameraId, microphoneId, audioProcessingEnabled);
      const existing = streamRef.current;
      if (
        existing &&
        streamKeyRef.current === key &&
        existing.getAudioTracks().some((track) => track.readyState === "live") &&
        (!includeVideo ||
          existing.getVideoTracks().some((track) => track.readyState === "live"))
      ) {
        if (mountedRef.current) {
          setError(null);
        }
        return existing;
      }

      const operationId = ++operationRef.current;
      if (existing) {
        streamRef.current = null;
        streamKeyRef.current = null;
        if (mountedRef.current) {
          setStream(null);
        }
        stopTracks(existing);
      }

      setIsAcquiring(true);
      setError(null);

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

        if (operationId !== operationRef.current || !mountedRef.current) {
          stopTracks(acquired);
          throw new Error(CANCELLED_MESSAGE);
        }

        const handleTrackEnded = () => {
          if (streamRef.current !== acquired) {
            return;
          }
          if (mountedRef.current) {
            setError("A camera or microphone was disconnected.");
          }
          void refreshDevicesRef.current();
        };
        for (const track of acquired.getTracks()) {
          track.addEventListener("ended", handleTrackEnded, { once: true });
        }

        streamRef.current = acquired;
        streamKeyRef.current = key;
        setStream(acquired);
        setError(null);
        void refreshDevicesRef.current();
        return acquired;
      } catch (captureError) {
        const message = describeMediaError(captureError);
        if (operationId === operationRef.current && mountedRef.current) {
          if (message !== CANCELLED_MESSAGE) {
            setError(message);
          }
        }
        throw captureError instanceof Error && captureError.message === CANCELLED_MESSAGE
          ? captureError
          : new Error(message);
      } finally {
        if (operationId === operationRef.current && mountedRef.current) {
          setIsAcquiring(false);
        }
      }
    },
    [],
  );

  const startPreview = useCallback(
    async (includeVideo: boolean, overrides?: CaptureOverrides): Promise<void> => {
      try {
        await openStream(includeVideo, overrides);
      } catch (previewError) {
        if (previewError instanceof Error && previewError.message !== CANCELLED_MESSAGE) {
          console.warn("[live-stream] Preview could not start:", previewError.message);
        }
      }
    },
    [openStream],
  );

  const prepareForStream = useCallback(
    (inputMode: StreamInputMode): Promise<MediaStream> =>
      openStream(inputMode === "audio_video"),
    [openStream],
  );

  const setSelectedCameraId = useCallback((deviceId: string): void => {
    selectedCameraIdRef.current = deviceId;
    setSelectedCameraIdState(deviceId);
  }, []);

  const setSelectedMicrophoneId = useCallback((deviceId: string): void => {
    selectedMicrophoneIdRef.current = deviceId;
    setSelectedMicrophoneIdState(deviceId);
  }, []);

  const setAudioProcessing = useCallback((enabled: boolean): void => {
    audioProcessingRef.current = enabled;
    setAudioProcessingState(enabled);
  }, []);

  const clearError = useCallback((): void => {
    setError(null);
  }, []);

  return {
    cameras,
    microphones,
    selectedCameraId,
    selectedMicrophoneId,
    setSelectedCameraId,
    setSelectedMicrophoneId,
    audioProcessing,
    setAudioProcessing,
    stream,
    isPreviewing: stream !== null,
    isAcquiring,
    error,
    clearError,
    refreshDevices,
    startPreview,
    prepareForStream,
    release,
  };
}

export type MediaCaptureController = ReturnType<typeof useMediaCapture>;
