// "Расставить теги": sanitizing, word-for-word guard, prompt wiring.
// The Anthropic client is a stub — no API key needed.
//   npx tsx server/__tests__/audio-tags.test.mts
const { annotateAudioTags, sanitizeTags, removeInlineTags, spokenWords, AudioTagError } = await import("../audio-tags.ts");
let bad = 0;
const check = (n: string, ok: boolean, d = "") => { if (!ok) bad++; console.log(ok ? "  ok  " : "FAIL  ", n, d); };

const stub = (reply: string, seen: { system?: string; content?: string } = {}) => ({
  messages: {
    create: async (req: any) => {
      seen.system = req.system;
      seen.content = req.messages[0].content;
      return { content: [{ type: "text", text: reply }] };
    },
  },
}) as any;

const base = { claudeModel: "test", modelId: "eleven_v4" as const, context: "ad" as const, language: "ru" };

check("неизвестный тег вырезается", sanitizeTags("[excited] Привет [yells] всем") === "[excited] Привет всем", sanitizeTags("[excited] Привет [yells] всем"));
check("регистр тега нормализуется", sanitizeTags("[Short Pause] да") === "[short pause] да", sanitizeTags("[Short Pause] да"));
check("метка говорящего остаётся", sanitizeTags("[Анна]: [warm] Добрый день") === "[Анна]: [warm] Добрый день");
check("старые теги снимаются перед разметкой", removeInlineTags("[happy] Скидки [slow] до 50%") === "Скидки до 50%");
check("слова сравниваются без пунктуации и ё", spokenWords("Ёлки… — 50%!").join(" ") === "елки 50");

const src = "Только в эти выходные — скидки до 50%! Звоните: 555-12-34.";
const seen: { system?: string; content?: string } = {};
const out = await annotateAudioTags({ ...base, client: stub("[excited] Только в эти выходные — скидки до 50%! [confident] Звоните: 555-12-34.", seen), text: "[happy] " + src });
check("теги расставлены", out === "[excited] Только в эти выходные — скидки до 50%! [confident] Звоните: 555-12-34.", out);
check("в модель уходит текст без старых тегов", seen.content === src, seen.content);
check("промпт называет v4", (seen.system || "").includes("Eleven v4"));

const fenced = await annotateAudioTags({ ...base, client: stub("```\n[warm] " + src + "\n```"), text: src });
check("code fence снимается", fenced === "[warm] " + src, fenced);

let err: unknown = null;
try { await annotateAudioTags({ ...base, client: stub("[excited] Только в эти выходные — скидки до 60%! Звоните: 555-12-34."), text: src }); } catch (e) { err = e; }
check("изменённое слово → отказ", err instanceof AudioTagError, String(err));

err = null;
try { await annotateAudioTags({ ...base, client: stub("[excited] Только в эти выходные — скидки до 50%!"), text: src }); } catch (e) { err = e; }
check("потерянный хвост → отказ", err instanceof AudioTagError, String(err));

const dialog = "[Анна]: Привет!\n[Олег]: Здравствуйте.";
const tagged = await annotateAudioTags({ ...base, client: stub("[Анна]: [cheerful] Привет!\n[Олег]: [warm] Здравствуйте."), text: dialog });
check("диалог сохраняет строки и метки", tagged === "[Анна]: [cheerful] Привет!\n[Олег]: [warm] Здравствуйте.", tagged);

console.log(bad === 0 ? "\nВСЕ ПРОШЛИ" : `\nПРОВАЛОВ: ${bad}`);
process.exit(bad ? 1 : 0);
