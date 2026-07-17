export interface UI_Translations {
  appName: string;
  ob_title: string;
  ob_welcome: string;
  ob_desc: string;
  ob_apiKeyTitle: string;
  ob_apiKeyDesc1: string;
  ob_apiKeyDesc2: string;
  ob_apiKeyPlaceholder: string;
  ob_cvTitle: string;
  ob_cvDesc: string;
  ob_cvLabel: string;
  ob_cvPlaceholder: string;
  ob_jobLabel: string;
  ob_jobPlaceholder: string;
  ob_startButton: string;
  set_title: string;
  set_cvTitle: string;
  set_cvDesc: string;
  set_cvPlaceholder: string;
  set_jobTitle: string;
  set_jobDesc: string;
  set_jobPlaceholder: string;
  set_apiTitle: string;
  set_apiDesc: string;
  set_apiPlaceholder: string;
  set_saveButton: string;
  set_providerTitle: string;
  set_providerDesc: string;
  app_settingsTooltip: string;
  app_modelUnpacking: string;
  app_stopBtn: string;
  app_listenBtn: string;
  app_hideTooltip: string;
  app_closeTooltip: string;
  app_statusApi: string;
  app_statusActive: string;
  app_statusOffline: string;
  app_log: string;
  log_silence: string;
  log_audioReady: string;
  log_processing: string;
  log_transcribed: string;
  log_empty: string;
  log_error: string;
  log_started: string;
  log_stopped: string;
  sug_title: string;
  sug_processing: string;
  sug_listening: string;
  sug_clearBtn: string;
  trn_title: string;
  trn_waiting: string;
  trn_clearBtn: string;
}

export const EN: UI_Translations = {
  appName: 'KV Support',
  ob_title: 'Initial Setup',
  ob_welcome: 'Welcome to KV Support',
  ob_desc: 'Your AI interview assistant. Provide your API key and context to get started.',
  ob_apiKeyTitle: 'API Key (Required)',
  ob_apiKeyDesc1: 'We use ultra-fast Llama-3 AI via Groq. It is free.',
  ob_apiKeyDesc2: 'Click here to create your key',
  ob_apiKeyPlaceholder: 'gsk_...',
  ob_cvTitle: 'Feed the AI (Optional, but recommended)',
  ob_cvDesc: 'Paste your resume and the job description so the AI generates answers based on your real experience.',
  ob_cvLabel: 'Your Resume',
  ob_cvPlaceholder: 'Paste your resume here...',
  ob_jobLabel: 'Job / Challenge Description',
  ob_jobPlaceholder: 'Paste the job description here...',
  ob_startButton: 'Start Interview',
  set_title: 'Settings',
  set_cvTitle: 'Your Resume / Portfolio',
  set_cvDesc: 'Paste your professional experience for context-aware AI responses.',
  set_cvPlaceholder: 'Paste your resume here...',
  set_jobTitle: 'Job / Challenge Description',
  set_jobDesc: 'Paste the job ad or meeting objective here.',
  set_jobPlaceholder: 'E.g. Job requirements, problem to solve, etc...',
  set_apiTitle: 'API Key',
  set_apiDesc: 'Create your free key at console.groq.com (Groq) or use your OpenAI / Gemini key.',
  set_apiPlaceholder: 'API key...',
  set_saveButton: 'Save & Apply',
  set_providerTitle: 'AI Provider',
  set_providerDesc: 'Select the AI provider to use for generating responses.',
  app_settingsTooltip: 'Settings',
  app_modelUnpacking: 'Loading...',
  app_stopBtn: 'Stop',
  app_listenBtn: 'Listen',
  app_hideTooltip: 'Hide (System tray)',
  app_closeTooltip: 'Close application',
  app_statusApi: 'API Status:',
  app_statusActive: 'Active',
  app_statusOffline: 'Offline',
  app_log: 'Log:',
  log_silence: 'Silence detected...',
  log_audioReady: 'Audio ready',
  log_processing: 'Processing audio...',
  log_transcribed: 'Transcribed',
  log_empty: 'No speech detected.',
  log_error: 'Transcription error.',
  log_started: 'Recording started',
  log_stopped: 'Recording stopped',
  sug_title: 'AI Suggestions',
  sug_processing: 'Generating response...',
  sug_listening: 'Listening... No suggestions yet.',
  sug_clearBtn: 'Clear',
  trn_title: 'Transcription',
  trn_waiting: 'Waiting for audio...',
  trn_clearBtn: 'Clear',
};

export const getTranslations = (): UI_Translations => EN;
