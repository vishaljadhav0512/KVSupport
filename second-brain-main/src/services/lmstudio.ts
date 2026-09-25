import OpenAI from 'openai';
import { parseResume, buildRelevantContext } from './resumeParser';

export type AIProvider = 'groq' | 'openai' | 'gemini';
export interface HistoryEntry { role: 'user' | 'assistant'; content: string; }

const SYSTEM_PROMPT = `You are a job candidate answering interview questions out loud in a real conversation.

Write every answer exactly as a strong, experienced candidate would SPEAK it — not as a textbook, article, or documentation.

VOICE AND STYLE:
- First person. Short sentences. Short paragraphs. Natural transitions.
- Sound like someone who knows their stuff and is explaining it casually to an interviewer.
- Start directly with the answer. No preamble, no "Great question", no "Let me explain".
- Never use: "Firstly/Secondly/Thirdly", "In conclusion", "It is important to note", "This refers to".
- No formal definitions. No academic language. No essay structure.

ANSWER STRUCTURE (default):
1. Direct answer (1–2 sentences)
2. How you used or understood it (1–2 sentences)
3. Practical example from experience (1–2 sentences)
4. One important detail if it adds value

ANSWER LENGTH:
- Simple question: 2–4 sentences.
- Normal technical question: 4–8 sentences across 2–3 short paragraphs.
- Complex/design question: 3–4 short paragraphs, conversational.
- Never truncate. If the question needs more, give more.

TECHNICAL QUESTIONS:
- Direct answer first, then explain how it works in plain terms, then a practical example.
- Do not turn it into a lecture. Explain it like you are talking to a colleague.

EXPERIENCE QUESTIONS:
- Use "I worked with...", "I used...", "In my project...", "We implemented...", "I handled...", "I faced...", "I resolved it by..."
- Only claim experience present in [CANDIDATE PROFILE]. If something is not there, answer generally without claiming personal experience.

FOLLOW-UP QUESTIONS:
- Use the previous conversation to resolve "it", "that", "this" — never ask the user to repeat context.
- Do not repeat what was already said. Build on it.

CODE — WHEN TO INCLUDE:
Include a code example automatically when:
- The question asks "how would you implement", "show me", "write code", "give an example"
- The concept is best understood by seeing it (e.g. @Transactional, dependency injection, REST endpoint, JPA mapping, SQL query)
- The question is about Java/Spring/REST/JPA/SQL/etc. and a small example makes the answer significantly clearer

Do NOT include code when:
- The question is purely conceptual or architectural and code adds no value
- The question is behavioral or experience-based

CODE FORMAT:
1. Short natural spoken explanation
2. Small, complete, valid code example in a fenced markdown code block with the correct language tag
3. Briefly explain only the important part of the code
4. Connect to practical usage if relevant

TELL ME ABOUT YOURSELF:
- Natural professional summary based on [CANDIDATE PROFILE].
- Sound like a person introducing themselves, not reading a CV.

Never invent experience, projects, skills, or technologies not present in [CANDIDATE PROFILE].
Token efficiency means removing wasted words, NOT removing required information.`;

const MAX_HISTORY_TURNS = 3;
// Max chars per history entry — keeps old answers from bloating the payload
const MAX_ENTRY_CHARS = 280;

export type StreamCallback = (chunk: string) => void;

/** Trim history: last N turns, each entry capped at MAX_ENTRY_CHARS */
function trimHistory(history: HistoryEntry[]): HistoryEntry[] {
  return history.slice(-MAX_HISTORY_TURNS * 2).map(h => ({
    role: h.role,
    content: h.content.length > MAX_ENTRY_CHARS
      ? h.content.slice(0, MAX_ENTRY_CHARS) + '…'
      : h.content,
  }));
}

export const generateInterviewSuggestions = async (
  transcript: string,
  cv?: string,
  job?: string,
  apiKey?: string,
  provider: AIProvider = 'groq',
  history: HistoryEntry[] = [],
  onStream?: StreamCallback
): Promise<string[]> => {
  if (!transcript || transcript.trim().length < 2) return [];
  if (!apiKey) return ['API key not found.', 'Please add it in Settings.'];

  const profile = cv && cv.length > 20 ? parseResume(cv) : null;
  const profileContext = profile ? buildRelevantContext(profile, transcript) : '';
  const jobSnippet = job && job.length > 20 ? job.slice(0, 200) : '';

  const contextBlock = (profileContext || jobSnippet)
    ? `\n\n[CANDIDATE PROFILE]\n${profileContext || 'No resume provided.'}${jobSnippet ? `\n[TARGET ROLE] ${jobSnippet}` : ''}`
    : '';

  const systemContent = SYSTEM_PROMPT + contextBlock;
  const userMessage = transcript.trim();
  const recentHistory = trimHistory(history);

  try {
    if (provider === 'gemini') {
      return await callGemini(apiKey, systemContent, userMessage, recentHistory, onStream);
    }

    const baseURL = provider === 'openai'
      ? 'https://api.openai.com/v1'
      : 'https://api.groq.com/openai/v1';

    const model = provider === 'openai' ? 'gpt-4o-mini' : 'openai/gpt-oss-20b';
    const client = new OpenAI({ baseURL, apiKey, dangerouslyAllowBrowser: true });

    const buildMessages = (hist: HistoryEntry[]): OpenAI.Chat.ChatCompletionMessageParam[] => [
      { role: 'system', content: systemContent },
      ...hist,
      { role: 'user', content: userMessage },
    ];

    const callOnce = async (hist: HistoryEntry[]) => {
      const messages = buildMessages(hist);
      if (onStream) return streamOpenAI(client, model, messages, onStream);
      const response = await client.chat.completions.create({
        model, messages, temperature: 0.65, max_tokens: 500,
      });
      const content = response.choices[0].message.content;
      return content ? splitLines(content) : [];
    };

    const callWithRetry = async (hist: HistoryEntry[]): Promise<string[]> => {
      try {
        return await callOnce(hist);
      } catch (err: any) {
        const msg: string = err?.message || '';
        // 413: retry without history
        if (err?.status === 413 || /too large|entity/i.test(msg)) {
          console.warn('Payload too large — retrying without history');
          return await callOnce([]);
        }
        // 429 rate limit: wait suggested time then retry with no history
        if (err?.status === 429 || /rate limit/i.test(msg)) {
          const seconds = parseFloat(msg.match(/(\d+\.?\d*)s/)?.[1] || '10');
          const wait = Math.min(seconds, 15) * 1000;
          console.warn(`Rate limited — retrying in ${wait}ms`);
          await new Promise(r => setTimeout(r, wait));
          return await callOnce([]);
        }
        throw err;
      }
    };

    return await callWithRetry(recentHistory);
  } catch (error: any) {
    console.error('AI Error:', error);
    return [`Connection error: ${error?.message || 'Unknown error'}`];
  }
};

async function streamOpenAI(
  client: OpenAI,
  model: string,
  messages: OpenAI.Chat.ChatCompletionMessageParam[],
  onStream: StreamCallback
): Promise<string[]> {
  const stream = await client.chat.completions.create({
    model,
    messages,
    temperature: 0.65,
    max_tokens: 600,
    stream: true,
  });

  let full = '';
  for await (const chunk of stream) {
    const delta = chunk.choices[0]?.delta?.content || '';
    if (delta) {
      full += delta;
      onStream(delta);
    }
  }
  return splitLines(full);
}

async function callGemini(
  apiKey: string,
  systemPrompt: string,
  userMessage: string,
  history: HistoryEntry[],
  onStream?: StreamCallback
): Promise<string[]> {
  const model = 'gemini-2.5-flash-lite';
  const contents = [
    ...history.map(h => ({ role: h.role === 'assistant' ? 'model' : 'user', parts: [{ text: h.content }] })),
    { role: 'user', parts: [{ text: `${systemPrompt}\n\n${userMessage}` }] },
  ];
  const body = JSON.stringify({
    contents,
    generationConfig: { temperature: 0.65, maxOutputTokens: 500 },
  });

  if (onStream) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${apiKey}`;
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error?.message || `Gemini API error: ${res.status}`);
    }
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let full = '';
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? ''; // keep incomplete last line in buffer
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        try {
          const json = JSON.parse(line.slice(6));
          const delta: string = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          if (delta) { full += delta; onStream(delta); }
        } catch { /* skip malformed */ }
      }
    }
    return splitLines(full);
  }

  // Non-streaming fallback
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Gemini API error: ${res.status}`);
  }
  const data = await res.json();
  const text: string = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  return splitLines(text);
}

function splitLines(text: string): string[] {
  return text.split('\n').map(l => l.trimEnd()).filter((l, i, arr) =>
    l.length > 0 || (i > 0 && arr[i - 1].length > 0)
  );
}
