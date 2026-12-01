/**
 * "Расставить теги": an LLM marks up an approved script with ElevenLabs
 * v3/v4 audio tags without touching a single word, so the operator can paste
 * a client's text, press one button and voice it with expression.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { AUDIO_TAGS, type TtsModelId } from "./tts";

export type AudioTagContext = "ad" | "show";

/** Thrown when the model's output is unusable; carries a user-facing message. */
export class AudioTagError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AudioTagError";
  }
}

/** Any [bracketed] run that is not a speaker label ("[Анна]:" opens a line). */
const INLINE_TAG_RE = /\[[^\]\n]{1,40}\](?!:)/g;

const ALLOWED = new Set<string>(AUDIO_TAGS.map((t) => t.toLowerCase()));

const tidy = (s: string) => s.replace(/[ \t]{2,}/g, " ").replace(/ +\n/g, "\n").replace(/\n +/g, "\n").trim();

/** Drop every inline tag, so re-pressing the button re-does the markup cleanly. */
export function removeInlineTags(text: string): string {
  return tidy(text.replace(INLINE_TAG_RE, ""));
}

/** Keep only tags from the vocabulary; an invented tag would be read aloud or ignored. */
export function sanitizeTags(text: string): string {
  return tidy(
    text.replace(INLINE_TAG_RE, (tag) => {
      const name = tag.slice(1, -1).trim().toLowerCase().replace(/\s+/g, " ");
      return ALLOWED.has(name) ? `[${name}]` : "";
    }),
  );
}

/** The words a listener hears, in order — punctuation and tags don't count. */
export function spokenWords(text: string): string[] {
  return removeInlineTags(text)
    .replace(/^\s*\[[^\]\n]+\]:/gm, " ")
    .toLowerCase()
    .replace(/ё/g, "е")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

function buildSystemPrompt(context: AudioTagContext, modelId: TtsModelId, language: string): string {
  const isRu = language !== "en";
  const tagList = AUDIO_TAGS.map((t) => `[${t}]`).join(", ");
  const material = context === "ad"
    ? (isRu ? "рекламный радиоролик (15–60 секунд)" : "a radio commercial (15–60 seconds)")
    : (isRu ? "сценарий радиопередачи" : "a radio show script");
  const density = context === "ad"
    ? (isRu
        ? "Ролик короткий и должен звучать живо: тег в начале каждой реплики или абзаца и при каждой смене настроения (обычно 3–8 тегов на ролик). Призыв к действию и контакты в конце — уверенно, [confident] или [enthusiastic]."
        : "The spot is short and must sound alive: a tag at the start of each line or paragraph and at every mood change (usually 3–8 tags per spot). The call to action and contacts at the end — [confident] or [enthusiastic].")
    : (isRu
        ? "Тег в начале реплики и при заметной смене настроения, не чаще чем раз в 2–3 предложения."
        : "A tag at the start of a line and at noticeable mood changes, no more than once every 2–3 sentences.");
  const model = modelId === "eleven_v4" ? "ElevenLabs Eleven v4" : "ElevenLabs Eleven v3";

  if (isRu) {
    return `Ты — режиссёр озвучки. Текст будет озвучен моделью ${model}, которая понимает аудио-теги в квадратных скобках как указания к подаче, а не как слова. Это ${material}. Твоя единственная задача — расставить теги.

ЖЕЛЕЗНЫЕ ПРАВИЛА:
- НЕ меняй, не добавляй, не удаляй и не переставляй НИ ОДНОГО слова. Текст утверждён клиентом дословно. Цифры, телефоны, адреса, названия — как есть.
- Сохрани переносы строк и метки говорящих вида [Имя]: в начале строк как есть.
- Используй ТОЛЬКО теги из списка (на английском, в квадратных скобках, строчными): ${tagList}
- Тег ставится перед фразой, к которой относится. Не ставь два тега подряд.
- [laughs], [chuckles], [sighs], [exhales], [short pause], [long pause] — редко и только там, где это естественно по смыслу.
- ${density}
- Верни ТОЛЬКО текст с тегами, без пояснений, без кавычек и без markdown.`;
  }
  return `You are a voice director. The text will be voiced by ${model}, which reads bracketed audio tags as delivery directions, not words. This is ${material}. Your only job is to insert tags.

IRON RULES:
- Do NOT change, add, remove or reorder A SINGLE word. The client approved the text verbatim. Numbers, phones, addresses, names stay as they are.
- Keep line breaks and speaker labels like [Name]: at line starts exactly as they are.
- Use ONLY tags from this list (lowercase, in square brackets): ${tagList}
- A tag goes right before the phrase it applies to. Never two tags in a row.
- [laughs], [chuckles], [sighs], [exhales], [short pause], [long pause] — rarely, only where it is natural.
- ${density}
- Return ONLY the tagged text, no explanations, no quotes, no markdown.`;
}

export interface AnnotateAudioTagsOptions {
  client: Anthropic;
  claudeModel: string;
  text: string;
  modelId: TtsModelId;
  context: AudioTagContext;
  language: string;
}

/** Returns the text with audio tags; throws AudioTagError if the words drifted. */
export async function annotateAudioTags({ client, claudeModel, text, modelId, context, language }: AnnotateAudioTagsOptions): Promise<string> {
  const source = removeInlineTags(text);
  if (!source) throw new AudioTagError(language === "en" ? "The text is empty" : "Текст пустой");

  const response = await client.messages.create({
    model: claudeModel,
    max_tokens: Math.max(2000, Math.ceil(source.length / 2)),
    system: buildSystemPrompt(context, modelId, language),
    messages: [{ role: "user", content: source }],
  });

  const block = response.content.find((c) => c.type === "text");
  let annotated = (block?.type === "text" ? block.text : "").trim();
  // Models sometimes wrap the answer in a code fence despite being told not to.
  annotated = annotated.replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/, "").trim();
  annotated = sanitizeTags(annotated);

  const before = spokenWords(source);
  const after = spokenWords(annotated);
  if (!annotated || before.length !== after.length || before.some((w, i) => w !== after[i])) {
    throw new AudioTagError(
      language === "en"
        ? "The model changed the wording — tags were not applied, the text is untouched"
        : "Модель изменила слова текста — теги не расставлены, текст не тронут",
    );
  }
  return annotated;
}
