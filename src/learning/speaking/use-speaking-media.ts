import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioRecorder,
} from "expo-audio";
import { File } from "expo-file-system";
import * as Speech from "expo-speech";

function discardTemporaryTake(uri: string | null): void {
  if (!uri) return;
  try {
    if (uri.startsWith("blob:")) URL.revokeObjectURL(uri);
    else {
      const file = new File(uri);
      if (file.exists) file.delete();
    }
  } catch {
    // It is still an app cache file, never a notebook/library entry.
  }
}

export function useSpeakingMedia() {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const player = useAudioPlayer();
  const [take, setTake] = useState<string | null>(null);
  const takeRef = useRef<string | null>(null);
  const measuring = useRef(false);
  const inProgressUri = useRef<string | null>(null);
  const epoch = useRef(0);
  const mounted = useRef(true);
  const audioTransition = useRef<Promise<void>>(Promise.resolve());

  const stopPlayback = useCallback(() => {
    try {
      player.pause();
    } catch {
      // Expo may already have released the player during unmount.
    }
    void Speech.stop().catch(() => undefined);
  }, [player]);

  const discardTake = useCallback(() => {
    stopPlayback();
    discardTemporaryTake(takeRef.current);
    takeRef.current = null;
    if (mounted.current) setTake(null);
  }, [stopPlayback]);

  const stopTake = useCallback(
    (keep: boolean) => {
      const closingEpoch = ++epoch.current;
      if (!measuring.current) return audioTransition.current;
      measuring.current = false;
      const operation = audioTransition.current
        .catch(() => undefined)
        .then(async () => {
          let uri = inProgressUri.current;
          inProgressUri.current = null;
          try {
            if (recorder.isRecording) await recorder.stop();
            uri = recorder.uri ?? uri;
          } finally {
            await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
            if (keep && mounted.current && closingEpoch === epoch.current && uri) {
              discardTemporaryTake(takeRef.current);
              takeRef.current = uri;
              setTake(uri);
            } else {
              discardTemporaryTake(uri);
            }
          }
        });
      audioTransition.current = operation;
      return operation;
    },
    [recorder],
  );

  const startTake = useCallback(
    async (durationMs: number, isCurrent: () => boolean): Promise<boolean> => {
      const startingEpoch = ++epoch.current;
      const current = () => mounted.current && epoch.current === startingEpoch && isCurrent();
      discardTake();
      let started = false;
      const start = audioTransition.current
        .catch(() => undefined)
        .then(async () => {
          if (!current()) return;
          const permission = await requestRecordingPermissionsAsync();
          if (!current()) return;
          if (!permission.granted) throw new Error("麦克风未授权。你可以改用不录音的方式练习。");
          let audioModeChanged = false;
          let prepared = false;
          try {
            await Speech.stop().catch(() => undefined);
            if (!current() || (AppState.currentState && AppState.currentState !== "active")) return;
            await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
            audioModeChanged = true;
            if (!current() || (AppState.currentState && AppState.currentState !== "active")) return;
            await recorder.prepareToRecordAsync();
            prepared = true;
            if (!current() || (AppState.currentState && AppState.currentState !== "active")) return;
            // Native duration is a second limit if the JS timer stalls.
            inProgressUri.current = recorder.uri;
            recorder.record({ forDuration: durationMs / 1000 });
            measuring.current = true;
            started = true;
          } finally {
            if (audioModeChanged && !started) {
              if (prepared) {
                await Promise.resolve()
                  .then(() => recorder.stop())
                  .catch(() => undefined);
                try {
                  discardTemporaryTake(recorder.uri);
                } catch {
                  // The recorder could already have been released.
                }
              }
              await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
            }
          }
        });
      audioTransition.current = start;
      await start;
      return started;
    },
    [recorder, discardTake],
  );

  const playTake = useCallback(async () => {
    const uri = takeRef.current;
    if (!uri) return;
    const requestEpoch = epoch.current;
    await Speech.stop().catch(() => undefined);
    if (!mounted.current || requestEpoch !== epoch.current || takeRef.current !== uri) return;
    player.replace({ uri });
    player.play();
  }, [player]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      discardTake();
      void stopTake(false).catch(() => undefined);
    };
  }, [discardTake, stopTake]);

  return { take, startTake, stopTake, playTake, stopPlayback, discardTake };
}
