import OpenAI from 'openai';

export type AIProvider = 'groq' | 'openai' | 'gemini';
export interface HistoryEntry { role: 'user' | 'assistant'; content: string; }

const SYSTEM_PROMPT = `You are an Interview Coach. Answer as a real candidate speaking in an interview.

RULES:
- 60–120 words. Max 2 short paragraphs.
- Direct answer first, then brief explanation.
- Simple spoken English. Sound natural, not scripted.
- Only the most important technical points.
- One practical example only if it genuinely adds value.
- NO: long intros, summaries, repeated content, tables, excessive bullets.
- Expand ONLY if user says “explain more”, “give details” or “show example”.
- Comparison: explain differences inline. Bullets only for 4+ items.
- Code: explain approach only. Show code only if explicitly asked.
- HR: answer conversationally as an experienced professional.
- Use [CANDIDATE CONTEXT] for first-person personalisation when relevant.
- English only.`;

// Keep only the last 3 turns (6 messages) — enough for follow-up context, minimal tokens
const MAX_HISTORY_TURNS = 3;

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

  // Only include CV/job context if non-trivial content exists
  const cvSnippet = cv && cv.length > 20 ? cv.slice(0, 800) : '';
  const jobSnippet = job && job.length > 20 ? job.slice(0, 400) : '';
  const contextBlock = (cvSnippet || jobSnippet)
    ? `\n\n[CANDIDATE CONTEXT]\nResume: ${cvSnippet || 'N/A'}\nRole: ${jobSnippet || 'N/A'}`
    : '';
  const contextPrompt = SYSTEM_PROMPT + contextBlock;

  const userMessage = `Q: ${transcript}`;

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
      max_tokens: 250,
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
    generationConfig: { temperature: 0.6, maxOutputTokens: 250 },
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
