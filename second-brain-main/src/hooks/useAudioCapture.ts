import { useState, useEffect, useRef, useCallback } from 'react';
import { validateTranscript } from '../services/transcriptValidation';

export const useAudioCapture = (
  onTranscript: (text: string, isFinal: boolean) => void,
  apiKey: string,
  deviceId?: string
) => {
  const [isRecording, setIsRecording] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [debugLog, setDebugLog] = useState<string>('');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const isTranscribingRef = useRef(false);
  const isRecordingRef = useRef(false);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const dataArrayRef = useRef<Uint8Array | null>(null);
  const timeDataArrayRef = useRef<Uint8Array | null>(null);

  // Load available audio input devices once
  useEffect(() => {
    navigator.mediaDevices.enumerateDevices().then(all => {
      setDevices(all.filter(d => d.kind === 'audioinput'));
    }).catch(() => {});
    return () => { stopRecording(); };
  }, []);

  const sendToGroq = async (blob: Blob) => {
    if (!apiKey) {
      setErrorMsg('API key not configured.');
      stopRecording();
      return;
    }
    try {
      const formData = new FormData();
      formData.append('file', blob, 'audio.webm');
      formData.append('model', 'whisper-large-v3');
      formData.append('language', 'en');
      formData.append('temperature', '0.0');
      formData.append('response_format', 'json');

      const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${apiKey}` },
        body: formData,
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error?.message || `Groq error: ${response.status}`);
      }

      const data = await response.json();
      const text = data.text?.trim();

      const hallucinations = ['thank you', 'thanks for watching', 'subscribe', 'bye', 'amen', 'youtube'];
      const isHallucination = text && text.length < 50 && hallucinations.some(h => text.toLowerCase().includes(h));
      const validation = validateTranscript(text, { lowConfidence: blob.size < 12000 });

      if (text && text.length > 2 && !isHallucination && validation.isValid) {
        setDebugLog(`Transcribed: ${validation.cleanedText.substring(0, 40)}...`);
        onTranscript(validation.cleanedText, true);
      } else {
        setDebugLog(isHallucination ? 'Hallucination blocked.' : `Transcript discarded: ${validation.reason || 'no speech detected'}.`);
      }
    } catch (err: any) {
      console.error('Groq error:', err);
      setDebugLog(`Error: ${err.message}`);
    } finally {
      isTranscribingRef.current = false;
    }
  };

  const startRecording = useCallback(async () => {
    if (!apiKey) {
      setErrorMsg('Please set your API key in Settings.');
      return;
    }
    try {
      setErrorMsg(null);

      const audioConstraints: MediaTrackConstraints = {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      };

      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      streamRef.current = stream;

      const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
      audioContextRef.current = audioContext;
      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      analyserRef.current = analyser;
      dataArrayRef.current = new Uint8Array(analyser.frequencyBinCount);
      timeDataArrayRef.current = new Uint8Array(analyser.fftSize);

      setDebugLog('Recording started');
      setIsRecording(true);
      isRecordingRef.current = true;

      const recordChunk = () => {
        if (!streamRef.current || !isRecordingRef.current) return;

        const mediaRecorder = new MediaRecorder(streamRef.current, { mimeType: 'audio/webm;codecs=opus' });
        mediaRecorderRef.current = mediaRecorder;

        const audioChunks: Blob[] = [];
        let hasVoice = false;
        let silenceCount = 0;
        let recordingTime = 0;
        let speechMs = 0;

        const checkVolume = setInterval(() => {
          recordingTime += 100;
          if (analyserRef.current && dataArrayRef.current && timeDataArrayRef.current) {
            analyserRef.current.getByteFrequencyData(dataArrayRef.current as any);
            analyserRef.current.getByteTimeDomainData(timeDataArrayRef.current as any);
            let sum = 0;
            for (let i = 0; i < dataArrayRef.current.length; i++) sum += dataArrayRef.current[i];
            const avg = sum / dataArrayRef.current.length;
            let squareSum = 0;
            for (let i = 0; i < timeDataArrayRef.current.length; i++) {
              const centered = (timeDataArrayRef.current[i] - 128) / 128;
              squareSum += centered * centered;
            }
            const rms = Math.sqrt(squareSum / timeDataArrayRef.current.length);
            const isSpeechFrame = avg > 14 && rms > 0.02;

            if (isSpeechFrame) {
              speechMs += 100;
              silenceCount = 0;
              if (!hasVoice && speechMs >= 300) hasVoice = true;
            } else {
              silenceCount += 100;
              if (!hasVoice) speechMs = 0;
            }
          }

          const shouldCut =
            (hasVoice && silenceCount >= 700 && recordingTime >= 900) ||
            recordingTime >= 6000 ||
            (!hasVoice && silenceCount >= 2000);

          if (shouldCut) {
            clearInterval(checkVolume);
            if (mediaRecorder.state !== 'inactive') mediaRecorder.stop();
            if (isRecordingRef.current) recordChunk();
          }
        }, 100);

        mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) audioChunks.push(e.data); };

        mediaRecorder.onstop = async () => {
          clearInterval(checkVolume);
          const blob = new Blob(audioChunks, { type: 'audio/webm' });
          if (blob.size > 0 && isRecordingRef.current) {
            if (!hasVoice) { setDebugLog('Silence detected...'); return; }
            if (!isTranscribingRef.current) {
              isTranscribingRef.current = true;
              setDebugLog('Processing audio...');
              await sendToGroq(blob);
            }
          }
        };

        mediaRecorder.start();
      };

      recordChunk();
    } catch (err: any) {
      console.error(err);
      setErrorMsg('Could not access microphone.');
      setIsRecording(false);
      isRecordingRef.current = false;
    }
  }, [apiKey, deviceId]);

  const stopRecording = useCallback(() => {
    isRecordingRef.current = false;
    if (mediaRecorderRef.current?.state !== 'inactive') mediaRecorderRef.current?.stop();
    audioContextRef.current?.close();
    audioContextRef.current = null;
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
    setDebugLog('Recording stopped');
    setIsRecording(false);
  }, []);

  return { isRecording, startRecording, stopRecording, errorMsg, isModelLoading: false, debugLog, devices };
};
