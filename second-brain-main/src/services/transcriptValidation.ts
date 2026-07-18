const BLOCKED_SNIPPETS = [
  'transcribe accurately in english',
  'this is a corporate job interview',
  'this is a job interview practice session',
  'you are an interview coach',
  'answer as a real candidate speaking in an interview',
  'extract text from this image',
  'read text from this image',
  'ocr prompt',
];

export interface TranscriptValidationResult {
  isValid: boolean;
  cleanedText: string;
  reason?: string;
}

const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const getMeaningfulWords = (text: string) =>
  normalize(text)
    .split(' ')
    .filter(word => word.length > 1 && /[a-z]/.test(word));

export const validateTranscript = (
  text: string | null | undefined,
  options?: { minMeaningfulWords?: number; lowConfidence?: boolean }
): TranscriptValidationResult => {
  const cleanedText = text?.trim() || '';
  if (!cleanedText) {
    return { isValid: false, cleanedText: '', reason: 'empty transcript' };
  }

  const normalized = normalize(cleanedText);
  if (!normalized) {
    return { isValid: false, cleanedText, reason: 'empty transcript' };
  }

  if (BLOCKED_SNIPPETS.some(snippet => normalized.includes(snippet))) {
    return { isValid: false, cleanedText, reason: 'instruction text detected' };
  }

  const words = getMeaningfulWords(cleanedText);
  const minMeaningfulWords = options?.minMeaningfulWords ?? 2;
  if (words.length < minMeaningfulWords) {
    return { isValid: false, cleanedText, reason: 'not enough meaningful words' };
  }

  const alphaChars = cleanedText.replace(/[^a-z]/gi, '').length;
  if (alphaChars < 6) {
    return { isValid: false, cleanedText, reason: 'too little spoken content' };
  }

  if (options?.lowConfidence) {
    return { isValid: false, cleanedText, reason: 'low confidence audio' };
  }

  return { isValid: true, cleanedText };
};