import React, { useState, useRef } from 'react';
import { X, Upload, Mic, MicOff, FileAudio, Loader2 } from 'lucide-react';
import { generateInterviewSuggestions, type AIProvider } from '../services/lmstudio';
import { CANDIDATE_PROFILE } from '../data/candidateProfile';
import { validateTranscript } from '../services/transcriptValidation';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  apiKey: string;
  provider: AIProvider;
}

interface PracticeResult {
  transcript: string;
  suggestion: string;
  commScore: number;
  techScore: number;
  improvement: string;
}

export const PracticeModal: React.FC<Props> = ({ isOpen, onClose, apiKey, provider }) => {
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [result, setResult] = useState<PracticeResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [captureIndicator, setCaptureIndicator] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const transcribeBlob = async (blob: Blob): Promise<string> => {
    const formData = new FormData();
    formData.append('file', blob, 'audio.webm');
    formData.append('model', 'whisper-large-v3');
    formData.append('language', 'en');
    formData.append('response_format', 'json');

    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error?.message || `Transcription error: ${res.status}`);
    }
    const data = await res.json();
    return data.text?.trim() || '';
  };

  const analyzeTranscript = async (transcript: string): Promise<PracticeResult> => {
    const cv = localStorage.getItem('secondBrain_cv')?.trim() || CANDIDATE_PROFILE;
    const job = localStorage.getItem('secondBrain_job') || '';

    const analysisPrompt = `${transcript}\n\nAlso provide at the end:\nCOMMUNICATION_SCORE: [0-100]\nTECHNICAL_SCORE: [0-100]\nIMPROVEMENT: [one sentence tip]`;

    const lines = await generateInterviewSuggestions(analysisPrompt, cv, job, apiKey, provider);
    const full = lines.join('\n');

    const commMatch = full.match(/COMMUNICATION_SCORE:\s*(\d+)/i);
    const techMatch = full.match(/TECHNICAL_SCORE:\s*(\d+)/i);
    const improvMatch = full.match(/IMPROVEMENT:\s*(.+)/i);

    const suggestion = lines
      .filter(l => !l.match(/^(COMMUNICATION_SCORE|TECHNICAL_SCORE|IMPROVEMENT):/i))
      .join('\n');

    return {
      transcript,
      suggestion: suggestion || full,
      commScore: commMatch ? parseInt(commMatch[1]) : 0,
      techScore: techMatch ? parseInt(techMatch[1]) : 0,
      improvement: improvMatch ? improvMatch[1].trim() : '',
    };
  };

  const startMicRecording = async () => {
    if (!apiKey) { setError('API key required. Set it in Settings.'); return; }
    try {
      setError(null);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const mr = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' });
      mediaRecorderRef.current = mr;
      mr.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      mr.start();
      setIsRecording(true);
      setCaptureIndicator(true);
    } catch {
      setError('Could not access microphone.');
    }
  };

  const stopMicRecording = async () => {
    setIsRecording(false);
    setCaptureIndicator(false);
    if (!mediaRecorderRef.current) return;

    await new Promise<void>(resolve => {
      mediaRecorderRef.current!.onstop = () => resolve();
      mediaRecorderRef.current!.stop();
    });
    streamRef.current?.getTracks().forEach(t => t.stop());

    const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
    await processAudio(blob);
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!apiKey) { setError('API key required. Set it in Settings.'); return; }
    setError(null);
    await processAudio(file);
    e.target.value = '';
  };

  const processAudio = async (blob: Blob) => {
    setIsProcessing(true);
    setResult(null);
    try {
      const transcript = await transcribeBlob(blob);
      const validation = validateTranscript(transcript, { lowConfidence: blob.size < 12000 });
      if (!validation.isValid) { setError('No clear speech detected in audio.'); return; }
      const analysis = await analyzeTranscript(validation.cleanedText);
      setResult(analysis);
    } catch (err: any) {
      setError(err.message || 'Processing failed.');
    } finally {
      setIsProcessing(false);
    }
  };

  const ScoreBar = ({ label, value }: { label: string; value: number }) => (
    <div>
      <div className="flex justify-between text-xs text-slate-400 mb-1">
        <span>{label}</span><span className="font-bold text-slate-200">{value}/100</span>
      </div>
      <div className="h-2 bg-slate-700 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${value >= 70 ? 'bg-emerald-500' : value >= 40 ? 'bg-yellow-500' : 'bg-red-500'}`}
          style={{ width: `${value}%` }}
        />
      </div>
    </div>
  );

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-900/90 backdrop-blur-sm p-4">
      <div className="bg-slate-800 border border-slate-700 w-full max-w-2xl max-h-[90vh] rounded-xl shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between p-4 border-b border-slate-700 shrink-0">
          <h2 className="text-sm font-bold text-slate-100">Practice Session</h2>
          {captureIndicator && (
            <span className="flex items-center gap-1.5 text-xs text-red-400">
              <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" /> Recording
            </span>
          )}
          <button onClick={onClose} className="p-1 hover:bg-slate-700 rounded-md text-slate-400">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Controls */}
          <div className="flex gap-3 flex-wrap">
            <button
              onClick={isRecording ? stopMicRecording : startMicRecording}
              disabled={isProcessing}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
                isRecording ? 'bg-red-500 hover:bg-red-600 text-white' : 'bg-slate-700 hover:bg-slate-600 text-slate-200'
              } disabled:opacity-50`}
            >
              {isRecording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              {isRecording ? 'Stop Recording' : 'Record Answer'}
            </button>

            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={isRecording || isProcessing}
              className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-slate-700 hover:bg-slate-600 text-slate-200 transition-colors disabled:opacity-50"
            >
              <Upload className="w-4 h-4" />
              Import Audio File
            </button>
            <input ref={fileInputRef} type="file" accept="audio/*,video/*" className="hidden" onChange={handleFileImport} />
          </div>

          <p className="text-xs text-slate-500">
            Import Zoom, Teams, Google Meet recordings or record your answer directly. Transcription and coaching will be generated automatically.
          </p>

          {isProcessing && (
            <div className="flex items-center gap-2 text-sm text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin" />
              Transcribing and analyzing...
            </div>
          )}

          {error && (
            <div className="bg-red-900/40 border border-red-800 rounded-lg px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          {result && (
            <div className="space-y-4">
              {/* Transcript */}
              <div className="bg-slate-900 rounded-lg p-3">
                <div className="flex items-center gap-2 mb-2">
                  <FileAudio className="w-4 h-4 text-slate-500" />
                  <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Transcript</span>
                </div>
                <p className="text-sm text-slate-300 leading-relaxed">{result.transcript}</p>
              </div>

              {/* Scores */}
              {(result.commScore > 0 || result.techScore > 0) && (
                <div className="bg-slate-900 rounded-lg p-3 space-y-3">
                  <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Scores</span>
                  <ScoreBar label="Communication" value={result.commScore} />
                  <ScoreBar label="Technical" value={result.techScore} />
                </div>
              )}

              {/* Suggestion */}
              <div className="bg-slate-900 rounded-lg p-3">
                <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-2">Suggested Answer</span>
                <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-wrap">{result.suggestion}</p>
              </div>

              {/* Improvement tip */}
              {result.improvement && (
                <div className="bg-blue-900/30 border border-blue-800 rounded-lg px-3 py-2">
                  <span className="text-xs font-semibold text-blue-400 block mb-1">Improvement Tip</span>
                  <p className="text-xs text-blue-200">{result.improvement}</p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
