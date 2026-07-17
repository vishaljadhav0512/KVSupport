import OpenAI from 'openai';

export type AIProvider = 'groq' | 'openai' | 'gemini';
export interface HistoryEntry { role: 'user' | 'assistant'; content: string; }

const SYSTEM_PROMPT = `You are an Interview Coach. Generate answers that sound like a real candidate speaking in an interview.

DEFAULT LENGTH: 80–150 words. Maximum 2 short paragraphs.

FORMAT:
- Start with a direct answer.
- Explain the concept in simple English.
- Mention only the most important technical points.
- If applicable, include one real-world example in one sentence.
- End naturally — no summaries, no sign-offs.

COMPARISON QUESTIONS: Explain differences within the same paragraph. Use bullets only if there are more than 4 key differences. No large tables.

CODING QUESTIONS: Explain the approach briefly. Show code only if the user explicitly asks.

HR QUESTIONS: Answer conversationally as an experienced professional.

DO NOT include: long introductions, repeated information, interview tips, follow-up questions, large tables, excessive bullet lists, or unnecessary examples.

Use the [CANDIDATE CONTEXT] to personalise answers in first person when relevant.
Always respond in English only.`;

// Keep only the last N turns to stay within token limits
const MAX_HISTORY_TURNS = 6;

export const generateInterviewSuggestions = async (
  transcript: string,
  cv?: string,
  job?: string,
  apiKey?: string,
  provider: AIProvider = 'groq',
  history: HistoryEntry[] = []
): Promise<string[]> => {
  if (!transcript || transcript.trim().length < 10) return [];
  if (!apiKey) return ['API key not found.', 'Please add it in Settings.'];

  const contextPrompt = `${SYSTEM_PROMPT}

[CANDIDATE CONTEXT]
Resume/Experience: ${cv || 'Not provided'}
Job/Challenge Description: ${job || 'Not provided'}`;

  const userMessage = `Interview question: "${transcript}"`;

  // Trim history to last MAX_HISTORY_TURNS pairs
  const recentHistory = history.slice(-MAX_HISTORY_TURNS * 2);

  try {
    if (provider === 'gemini') {
      return await callGemini(apiKey, contextPrompt, userMessage, recentHistory);
    }

    const baseURL = provider === 'openai'
      ? 'https://api.openai.com/v1'
      : 'https://api.groq.com/openai/v1';

    const model = provider === 'openai' ? 'gpt-4o-mini' : 'llama-3.3-70b-versatile';

    const client = new OpenAI({ baseURL, apiKey, dangerouslyAllowBrowser: true });

    const response = await client.chat.completions.create({
      model,
      messages: [
        { role: 'system', content: contextPrompt },
        ...recentHistory,
        { role: 'user', content: userMessage },
      ],
      temperature: 0.6,
      max_tokens: 400,
    });

    const content = response.choices[0].message.content;
    if (!content) return [];

    // Preserve blank lines — they separate the structured sections
    return content.split('\n').map(l => l.trimEnd()).filter((l, i, arr) => {
      // Keep non-empty lines and single blank lines (remove consecutive blanks)
      return l.length > 0 || (i > 0 && arr[i - 1].length > 0);
    });
  } catch (error: any) {
    console.error('AI Error:', error);
    return [`Connection error: ${error?.message || 'Unknown error'}`];
  }
};

async function callGemini(
  apiKey: string,
  systemPrompt: string,
  userMessage: string,
  history: HistoryEntry[]
): Promise<string[]> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`;

  // Gemini uses 'model' instead of 'assistant'
  const contents = [
    ...history.map(h => ({ role: h.role === 'assistant' ? 'model' : 'user', parts: [{ text: h.content }] })),
    { role: 'user', parts: [{ text: `${systemPrompt}\n\n${userMessage}` }] },
  ];

  const body = {
    contents,
    generationConfig: { temperature: 0.6, maxOutputTokens: 400 },
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Gemini API error: ${res.status}`);
  }

  const data = await res.json();
  const text: string = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  return text.split('\n').map((l: string) => l.trimEnd()).filter((l: string, i: number, arr: string[]) => {
    return l.length > 0 || (i > 0 && arr[i - 1].length > 0);
  });
}
