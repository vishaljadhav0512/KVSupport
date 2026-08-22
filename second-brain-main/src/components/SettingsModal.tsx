import React, { useState, useEffect } from 'react';
import { X, Save } from 'lucide-react';
import { EN } from '../data/i18n';
import type { AIProvider } from '../services/lmstudio';

interface Props {
  isOpen: boolean;
  onClose: () => void;
}

const PROVIDERS: { id: AIProvider; label: string; placeholder: string }[] = [
  { id: 'groq', label: 'Groq (Compound Mini)', placeholder: 'gsk_...' },
  { id: 'openai', label: 'OpenAI (GPT-4o mini)', placeholder: 'sk-...' },
  { id: 'gemini', label: 'Google Gemini (2.5 Flash Lite)', placeholder: 'AIza...' },
];

const ipc = (window as any).ipcRenderer;

export const SettingsModal: React.FC<Props> = ({ isOpen, onClose }) => {
  const [cvText, setCvText] = useState('');
  const [jobText, setJobText] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [provider, setProvider] = useState<AIProvider>('groq');
  const [opacity, setOpacity] = useState(0.9);
  const [transparencyOn, setTransparencyOn] = useState(true);

  useEffect(() => {
    if (isOpen) {
      setCvText(localStorage.getItem('secondBrain_cv') || '');
      setJobText(localStorage.getItem('secondBrain_job') || '');
      const p = (localStorage.getItem('kv_provider') || 'groq') as AIProvider;
      setProvider(p);
      setApiKey(localStorage.getItem(`secondBrain_apikey_${p}`) || (p === 'groq' ? import.meta.env.VITE_GROQ_API_KEY || '' : ''));
      const saved = parseFloat(localStorage.getItem('kv_opacity') || '0.9');
      setOpacity(saved);
      setTransparencyOn(localStorage.getItem('kv_transparency') !== 'off');
    }
  }, [isOpen]);

  const applyOpacity = (value: number, on: boolean) => {
    ipc?.send('set-opacity', on ? value : 1);
  };

  const handleOpacityChange = (value: number) => {
    setOpacity(value);
    applyOpacity(value, transparencyOn);
  };

  const handleToggle = (on: boolean) => {
    setTransparencyOn(on);
    applyOpacity(opacity, on);
  };

  const handleSave = () => {
    localStorage.setItem('secondBrain_cv', cvText);
    localStorage.setItem('secondBrain_job', jobText);
    localStorage.setItem(`secondBrain_apikey_${provider}`, apiKey);
    // keep legacy key in sync for groq so onboarding check still works
    if (provider === 'groq') localStorage.setItem('secondBrain_groq', apiKey);
    localStorage.setItem('kv_provider', provider);
    localStorage.setItem('kv_opacity', String(opacity));
    localStorage.setItem('kv_transparency', transparencyOn ? 'on' : 'off');
    onClose();
  };

  if (!isOpen) return null;

  const selectedProvider = PROVIDERS.find(p => p.id === provider) || PROVIDERS[0];

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-900/90 backdrop-blur-sm p-4">
      <div className="bg-slate-800 border border-slate-700 w-full h-full max-w-lg rounded-xl shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between p-4 border-b border-slate-700">
          <h2 className="text-sm font-bold text-slate-100">{EN.set_title}</h2>
          <button onClick={onClose} className="p-1 hover:bg-slate-700 rounded-md text-slate-400">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5">

          {/* Transparency */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Window Transparency</label>
              <button
                onClick={() => handleToggle(!transparencyOn)}
                className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                  transparencyOn ? 'bg-blue-600' : 'bg-slate-600'
                }`}
              >
                <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                  transparencyOn ? 'translate-x-4' : 'translate-x-1'
                }`} />
              </button>
            </div>
            <p className="text-xs text-slate-500 mb-3">Show desktop through the window. Adjust opacity below.</p>
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-500 w-8">30%</span>
              <input
                type="range"
                min={0.3}
                max={1}
                step={0.05}
                value={opacity}
                disabled={!transparencyOn}
                onChange={e => handleOpacityChange(parseFloat(e.target.value))}
                className="flex-1 accent-blue-500 disabled:opacity-40"
              />
              <span className="text-xs text-slate-300 w-10 text-right font-mono">{Math.round(opacity * 100)}%</span>
            </div>
          </div>

          {/* Provider */}
          <div>
            <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">
              {EN.set_providerTitle}
            </label>
            <p className="text-xs text-slate-500 mb-2">{EN.set_providerDesc}</p>
            <select
              className="w-full bg-slate-900 border border-slate-700 rounded-lg p-3 text-sm text-slate-300 focus:outline-none focus:border-blue-500"
              value={provider}
              onChange={e => {
                const p = e.target.value as AIProvider;
                setProvider(p);
                setApiKey(localStorage.getItem(`secondBrain_apikey_${p}`) || (p === 'groq' ? import.meta.env.VITE_GROQ_API_KEY || '' : ''));
              }}
            >
              {PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </div>

          {/* API Key */}
          <div>
            <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">
              {EN.set_apiTitle}
            </label>
            <p className="text-xs text-slate-500 mb-2">{EN.set_apiDesc}</p>
            <input
              type="password"
              className="w-full bg-slate-900 border border-slate-700 rounded-lg p-3 text-sm text-slate-300 focus:outline-none focus:border-blue-500"
              placeholder={selectedProvider.placeholder}
              value={apiKey}
              onChange={e => setApiKey(e.target.value)}
            />
          </div>

          {/* Resume */}
          <div>
            <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">
              {EN.set_cvTitle}
            </label>
            <p className="text-xs text-slate-500 mb-2">{EN.set_cvDesc}</p>
            <textarea
              className="w-full h-32 bg-slate-900 border border-slate-700 rounded-lg p-3 text-sm text-slate-300 focus:outline-none focus:border-blue-500 resize-none"
              placeholder={EN.set_cvPlaceholder}
              value={cvText}
              onChange={e => setCvText(e.target.value)}
            />
          </div>

          {/* Job */}
          <div>
            <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">
              {EN.set_jobTitle}
            </label>
            <p className="text-xs text-slate-500 mb-2">{EN.set_jobDesc}</p>
            <textarea
              className="w-full h-28 bg-slate-900 border border-slate-700 rounded-lg p-3 text-sm text-slate-300 focus:outline-none focus:border-blue-500 resize-none"
              placeholder={EN.set_jobPlaceholder}
              value={jobText}
              onChange={e => setJobText(e.target.value)}
            />
          </div>
        </div>

        <div className="p-4 border-t border-slate-700 bg-slate-800/50 flex justify-end">
          <button
            onClick={handleSave}
            className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors"
          >
            <Save className="w-4 h-4" />
            {EN.set_saveButton}
          </button>
        </div>
      </div>
    </div>
  );
};
