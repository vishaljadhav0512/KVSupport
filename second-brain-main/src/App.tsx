import { useState, useEffect, useRef, useCallback } from 'react';
import { Mic, MicOff, Settings, X, Minus, Send, Bot, User, FlaskConical, Eye, EyeOff, RotateCcw, ScanText } from 'lucide-react';
import { useAudioCapture } from './hooks/useAudioCapture';
import { generateInterviewSuggestions, type AIProvider, type HistoryEntry } from './services/lmstudio';
import { SettingsModal } from './components/SettingsModal';
import { PracticeModal } from './components/PracticeModal';
import { OnboardingScreen } from './components/OnboardingScreen';
import { EN } from './data/i18n';
import { CANDIDATE_PROFILE } from './data/candidateProfile';
import { validateTranscript } from './services/transcriptValidation';

// Minimal markdown renderer — no extra dependency
function renderMarkdown(text: string) {
  const lines = text.split('\n');
  const elements: React.ReactNode[] = [];
  let i = 0;

  const inlineFormat = (line: string, key: string | number): React.ReactNode => {
    // Split on **bold**, `code`, handling both
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/);
    return (
      <span key={key}>
        {parts.map((p, pi) => {
          if (p.startsWith('**') && p.endsWith('**'))
            return <strong key={pi} className="font-semibold text-white">{p.slice(2, -2)}</strong>;
          if (p.startsWith('`') && p.endsWith('`'))
            return <code key={pi} className="bg-slate-900 text-emerald-400 px-1 rounded text-xs font-mono">{p.slice(1, -1)}</code>;
          return p;
        })}
      </span>
    );
  };

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.startsWith('```')) {
      const lang = line.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      elements.push(
        <pre key={i} className="bg-slate-900 border border-slate-700 rounded-lg p-3 my-2 overflow-x-auto text-xs font-mono text-emerald-300 whitespace-pre">
          {lang && <div className="text-slate-500 text-[10px] mb-1">{lang}</div>}
          {codeLines.join('\n')}
        </pre>
      );
      i++;
      continue;
    }

    // Heading **1. Title** or ### Title
    if (line.startsWith('### ') || line.startsWith('## ')) {
      const txt = line.replace(/^#{2,3}\s+/, '');
      elements.push(<p key={i} className="font-bold text-slate-200 mt-3 mb-1">{inlineFormat(txt, 'h')}</p>);
      i++; continue;
    }

    // Bold-only line acting as section header e.g. **1. Direct Answer**
    if (/^\*\*[^*]+\*\*$/.test(line.trim())) {
      elements.push(<p key={i} className="font-bold text-blue-300 mt-3 mb-1">{line.trim().slice(2, -2)}</p>);
      i++; continue;
    }

    // Bullet point
    if (line.match(/^[-*]\s/)) {
      elements.push(<li key={i} className="ml-4 list-disc text-slate-200">{inlineFormat(line.slice(2), i)}</li>);
      i++; continue;
    }

    // Numbered list
    if (line.match(/^\d+\.\s/)) {
      elements.push(<li key={i} className="ml-4 list-decimal text-slate-200">{inlineFormat(line.replace(/^\d+\.\s/, ''), i)}</li>);
      i++; continue;
    }

    // Blank line — spacing
    if (line.trim() === '') {
      elements.push(<div key={i} className="h-2" />);
      i++; continue;
    }

    // Normal paragraph
    elements.push(<p key={i} className="text-slate-100">{inlineFormat(line, i)}</p>);
    i++;
  }

  return <div className="space-y-0.5">{elements}</div>;
}

interface Message {
  id: number;
  role: 'user' | 'ai';
  text: string;
  timestamp: string;
  isTyping?: boolean;
}

let msgId = 0;
const now = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function App() {
  const [hasApiKey, setHasApiKey] = useState(() =>
    !!(localStorage.getItem('secondBrain_groq') || import.meta.env.VITE_GROQ_API_KEY)
  );
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isPracticeOpen, setIsPracticeOpen] = useState(false);
  const [selectedDevice, setSelectedDevice] = useState<string | undefined>(undefined);
  const [transparencyOn, setTransparencyOn] = useState(() =>
    localStorage.getItem('kv_transparency') !== 'off'
  );
  const [toast, setToast] = useState<string | null>(null);
  const isOcrRunning = useRef(false);

  const ipc = (window as any).ipcRenderer;

  // Restore saved opacity on launch
  useEffect(() => {
    const opacity = parseFloat(localStorage.getItem('kv_opacity') || '0.9');
    const on = localStorage.getItem('kv_transparency') !== 'off';
    ipc?.send('set-opacity', on ? opacity : 1);
  }, []);

  // OCR result handler
  useEffect(() => {
    const handler = (_: any, result: { text?: string; error?: string }) => {
      isOcrRunning.current = false;
      if (result.error) { showToast(result.error); return; }
      if (!result.text) { showToast('No text found.'); return; }
      showToast('Text copied to clipboard.');
      setInputText(prev => prev ? prev + '\n' + result.text! : result.text!);
    };
    // on() now returns the wrapped listener — store it for exact off() removal
    const wrapped = ipc?.on('ocr-result', handler);
    return () => { ipc?.off('ocr-result', wrapped); };
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const isGeneratingRef = useRef(false);
  const historyRef = useRef<HistoryEntry[]>([]);

  const provider = (localStorage.getItem('kv_provider') || 'groq') as AIProvider;
  const apiKey = localStorage.getItem(`secondBrain_apikey_${provider}`)
    || localStorage.getItem('secondBrain_groq')
    || import.meta.env.VITE_GROQ_API_KEY || '';

  const sendMessageRef = useRef<(text?: string) => void>(() => {});

  const handleTranscript = useCallback((text: string, isFinal: boolean) => {
    if (!isFinal) return;
    const validation = validateTranscript(text);
    if (!validation.isValid) return;
    setInputText(prev => prev ? prev + ' ' + validation.cleanedText : validation.cleanedText);
  }, []);

  const { isRecording, startRecording, stopRecording, errorMsg, debugLog, devices } =
    useAudioCapture(handleTranscript, apiKey, selectedDevice);

  // Auto-focus input on mount
  useEffect(() => {
    inputRef.current?.focus();
  }, [hasApiKey]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const sendMessage = async (text?: string) => {
    const content = (text ?? inputText).trim();
    if (!content || isGeneratingRef.current) return;

  const currentProvider = (localStorage.getItem('kv_provider') || 'groq') as AIProvider;
    const currentApiKey = localStorage.getItem(`secondBrain_apikey_${currentProvider}`)
      || (currentProvider === 'groq' ? localStorage.getItem('secondBrain_groq') || import.meta.env.VITE_GROQ_API_KEY || '' : '');

    isGeneratingRef.current = true;
    setIsGenerating(true);
    setInputText('');

    const userMsg: Message = { id: ++msgId, role: 'user', text: content, timestamp: now() };
    const typingMsgId = ++msgId;
    const typingMsg: Message = { id: typingMsgId, role: 'ai', text: '', timestamp: now(), isTyping: true };

    setMessages(prev => [...prev, userMsg, typingMsg]);

    const cv = localStorage.getItem('secondBrain_cv')?.trim() || CANDIDATE_PROFILE;
    const job = localStorage.getItem('secondBrain_job') || '';

    // Streaming: update bubble token-by-token
    let streamedText = '';
    const onStream = (chunk: string) => {
      streamedText += chunk;
      setMessages(prev =>
        prev.map(m => m.id === typingMsgId ? { ...m, text: streamedText, isTyping: false } : m)
      );
    };

    const lines = await generateInterviewSuggestions(
      content, cv, job, currentApiKey, currentProvider, historyRef.current, onStream
    );
    const aiText = lines.join('\n') || 'No suggestion generated.';

    // Append this turn to history
    historyRef.current = [
      ...historyRef.current,
      { role: 'user', content },
      { role: 'assistant', content: aiText },
    ];

    // Final update — ensures Gemini (non-streaming) and any edge cases are resolved
    setMessages(prev =>
      prev.map(m => m.id === typingMsgId ? { ...m, text: aiText, isTyping: false } : m)
    );

    isGeneratingRef.current = false;
    setIsGenerating(false);
    inputRef.current?.focus();
  };

  const handleNewChat = () => {
    if (isGeneratingRef.current) return;
    historyRef.current = [];
    setMessages([]);
    setInputText('');
    inputRef.current?.focus();
  };

  // Keep ref always pointing to latest sendMessage
  sendMessageRef.current = sendMessage;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === '0') {
        e.preventDefault();
        if (isRecording) stopRecording(); else startRecording();
      }
      if (e.key === 'Enter' && !e.shiftKey && !(e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        sendMessageRef.current();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [startRecording, stopRecording, isRecording]);

  const handleClose = () => (window as any).ipcRenderer?.send('quit-app');
  const handleMinimize = () => (window as any).ipcRenderer?.send('hide-app');

  if (!hasApiKey) {
    return <OnboardingScreen onComplete={() => setHasApiKey(true)} />;
  }

  return (
    <div className="flex flex-col h-screen w-full bg-slate-900 select-none">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2 bg-slate-800 border-b border-slate-700 drag-area shrink-0">
        <div className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
          <h1 className="text-sm font-bold text-slate-100">KV Support</h1>
        </div>
        <div className="flex items-center gap-1">
          <button onClick={handleNewChat} className="p-1.5 hover:bg-slate-700 rounded-md transition-colors" title="New conversation">
            <RotateCcw className="w-4 h-4 text-slate-400" />
          </button>
          <button
            onClick={() => { if (isOcrRunning.current) return; isOcrRunning.current = true; ipc?.send('ocr-start'); }}
            disabled={isOcrRunning.current}
            className="p-1.5 hover:bg-slate-700 rounded-md transition-colors disabled:opacity-40" title="Capture Text (Ctrl+Shift+X)">
            <ScanText className="w-4 h-4 text-slate-400" />
          </button>
          <button onClick={() => setIsPracticeOpen(true)} className="p-1.5 hover:bg-slate-700 rounded-md transition-colors" title="Practice Session">
            <FlaskConical className="w-4 h-4 text-slate-400" />
          </button>
          <button
            onClick={() => {
              const next = !transparencyOn;
              setTransparencyOn(next);
              localStorage.setItem('kv_transparency', next ? 'on' : 'off');
              const opacity = parseFloat(localStorage.getItem('kv_opacity') || '0.9');
              ipc?.send('set-opacity', next ? opacity : 1);
            }}
            className="p-1.5 hover:bg-slate-700 rounded-md transition-colors"
            title={transparencyOn ? 'Disable transparency' : 'Enable transparency'}
          >
            {transparencyOn
              ? <Eye className="w-4 h-4 text-blue-400" />
              : <EyeOff className="w-4 h-4 text-slate-400" />}
          </button>
          <button onClick={() => setIsSettingsOpen(true)} className="p-1.5 hover:bg-slate-700 rounded-md transition-colors" title={EN.app_settingsTooltip}>
            <Settings className="w-4 h-4 text-slate-400" />
          </button>
          <button onClick={handleMinimize} className="p-1.5 hover:bg-slate-700 rounded-md transition-colors" title={EN.app_hideTooltip}>
            <Minus className="w-4 h-4 text-slate-400" />
          </button>
          <button onClick={handleClose} className="p-1.5 hover:bg-red-500 rounded-md transition-colors" title={EN.app_closeTooltip}>
            <X className="w-4 h-4 text-slate-400 hover:text-white" />
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-red-900/50 px-3 py-1.5 text-xs text-red-200 border-b border-red-800 text-center shrink-0">
          {errorMsg}
        </div>
      )}

      {/* Chat messages */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {messages.length === 0 && (
          <div className="flex items-center justify-center h-full text-slate-500 text-sm italic">
            Ask a question or start listening to begin.
          </div>
        )}
        {messages.map(msg => (
          <div key={msg.id} className={`flex gap-3 ${msg.role === 'user' ? 'flex-row-reverse' : 'flex-row'}`}>
            {/* Avatar */}
            <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${msg.role === 'user' ? 'bg-blue-600' : 'bg-emerald-700'}`}>
              {msg.role === 'user' ? <User className="w-4 h-4 text-white" /> : <Bot className="w-4 h-4 text-white" />}
            </div>
            {/* Bubble */}
            <div className={`flex flex-col ${msg.role === 'user' ? 'max-w-[60%] items-end' : 'max-w-[90%] items-start'}`}>
              <div className="flex items-center gap-2 mb-1">
                <span className="text-[10px] text-slate-500 font-medium">
                  {msg.role === 'user' ? 'You' : 'KV Support'}
                </span>
                <span className="text-[10px] text-slate-600">{msg.timestamp}</span>
              </div>
              <div className={`px-4 py-3 rounded-2xl text-sm leading-relaxed ${
                msg.role === 'user'
                  ? 'bg-blue-600 text-white rounded-tr-sm whitespace-pre-wrap'
                  : 'bg-slate-700 text-slate-100 rounded-tl-sm'
              }`}>
                {msg.isTyping && !msg.text ? (
                  <span className="flex gap-1 items-center py-1">
                    <span className="w-1.5 h-1.5 bg-slate-400 rounded-full animate-bounce [animation-delay:0ms]" />
                    <span className="w-1.5 h-1.5 bg-slate-400 rounded-full animate-bounce [animation-delay:150ms]" />
                    <span className="w-1.5 h-1.5 bg-slate-400 rounded-full animate-bounce [animation-delay:300ms]" />
                  </span>
                ) : msg.role === 'ai' ? renderMarkdown(msg.text) : msg.text}
              </div>
            </div>
          </div>
        ))}
        <div ref={chatEndRef} />
      </div>

      {/* Input area */}
      <div className="shrink-0 border-t border-slate-700 bg-slate-800 px-4 py-3">
        {/* Mic controls row */}
        <div className="flex items-center gap-2 mb-2">
          <button
            onClick={() => { if (isRecording) stopRecording(); else startRecording(); }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
              isRecording ? 'bg-red-500 text-white hover:bg-red-600' : 'bg-slate-700 text-slate-300 hover:bg-slate-600'
            }`}
          >
            {isRecording ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
            {isRecording ? EN.app_stopBtn : EN.app_listenBtn}
          </button>

          {devices.length > 1 && (
            <select
              className="bg-slate-700 border border-slate-600 rounded-md text-xs text-slate-300 px-2 py-1.5 focus:outline-none focus:border-blue-500"
              value={selectedDevice || ''}
              onChange={e => setSelectedDevice(e.target.value || undefined)}
            >
              <option value="">Default mic</option>
              {devices.map(d => (
                <option key={d.deviceId} value={d.deviceId}>{d.label || `Mic ${d.deviceId.slice(0, 8)}`}</option>
              ))}
            </select>
          )}

          <span className="text-[10px] text-slate-500 ml-auto truncate max-w-[40%]">{debugLog}</span>
        </div>

        {/* Text input row */}
        <div className="flex gap-2 items-end">
          <textarea
            ref={inputRef}
            value={inputText}
            onChange={e => setInputText(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Type a question or use the mic... (Enter to send)"
            rows={2}
            className="flex-1 bg-slate-700 border border-slate-600 rounded-xl px-4 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-blue-500 resize-none"
          />
          <button
            onClick={() => sendMessage()}
            disabled={!inputText.trim() || isGenerating}
            className="p-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-700 disabled:text-slate-500 text-white rounded-xl transition-colors shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </div>

      <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
      <PracticeModal isOpen={isPracticeOpen} onClose={() => setIsPracticeOpen(false)} apiKey={apiKey} provider={provider} />

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-slate-700 border border-slate-600 text-slate-100 text-xs px-4 py-2 rounded-lg shadow-lg animate-fade-in">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
