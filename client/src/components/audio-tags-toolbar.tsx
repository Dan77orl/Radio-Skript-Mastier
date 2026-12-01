import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Loader2, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import type { Settings } from "@shared/schema";

/** Mirrors server/tts.ts TTS_MODELS. */
export const TTS_MODEL_OPTIONS = [
  { id: "eleven_v3", label: "Eleven v3" },
  { id: "eleven_v4", label: "Eleven v4" },
] as const;

export type TtsModelOption = (typeof TTS_MODEL_OPTIONS)[number]["id"];

export function normalizeTtsModel(id?: string | null): TtsModelOption {
  return TTS_MODEL_OPTIONS.some(m => m.id === id) ? (id as TtsModelOption) : "eleven_v3";
}

/** Model picked on a screen, starting from the settings default. */
export function useTtsModel(): [TtsModelOption, (id: TtsModelOption) => void] {
  const { data: settings } = useQuery<Settings>({ queryKey: ["/api/settings"] });
  const [model, setModel] = useState<TtsModelOption | null>(null);
  const fallback = normalizeTtsModel(settings?.ttsModel);
  return [model ?? fallback, setModel];
}

/** Short label for buttons: "v3" / "v4". */
export function ttsModelShort(id: TtsModelOption): string {
  return id.replace("eleven_", "");
}

/** Just the v3 / v4 picker, for places that voice without editing text. */
export function TtsModelSelect({ model, onModelChange, className = "w-[140px] h-9" }: {
  model: TtsModelOption;
  onModelChange: (model: TtsModelOption) => void;
  className?: string;
}) {
  return (
    <Select value={model} onValueChange={(v) => onModelChange(normalizeTtsModel(v))}>
      <SelectTrigger className={className} data-testid="select-tts-model">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {TTS_MODEL_OPTIONS.map(m => (
          <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

interface AudioTagsToolbarProps {
  text: string;
  /** May save the result; a rejection is reported as a failed tagging. */
  onTagged: (text: string) => void | Promise<void>;
  model: TtsModelOption;
  onModelChange: (model: TtsModelOption) => void;
  context?: "ad" | "show";
  disabled?: boolean;
}

/**
 * ElevenLabs model picker + "Расставить теги": Claude inserts v3/v4 audio
 * tags ([excited], [whispers], [short pause]…) without changing a word, and
 * the tagged text lands back in the editor for review before voicing.
 */
export function AudioTagsToolbar({ text, onTagged, model, onModelChange, context = "ad", disabled }: AudioTagsToolbarProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  // The result must not overwrite text the operator kept editing meanwhile.
  const latestText = useRef(text);
  latestText.current = text;

  const annotate = async () => {
    if (!text.trim()) return;
    const sent = text;
    setBusy(true);
    try {
      const res = await fetch("/api/tts/annotate-tags", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ text, modelId: model, context }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `${res.status}`);
      if (latestText.current !== sent) {
        toast({ title: t("audioTags.staleText"), variant: "destructive" });
        return;
      }
      await onTagged(data.text);
      toast({ title: t("audioTags.done") });
    } catch (e: any) {
      toast({ title: t("audioTags.failed"), description: e.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <TtsModelSelect model={model} onModelChange={onModelChange} />
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-9"
        onClick={annotate}
        disabled={disabled || busy || !text.trim()}
        title={t("audioTags.hint")}
        data-testid="button-annotate-tags"
      >
        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Wand2 className="mr-2 h-4 w-4" />}
        {busy ? t("audioTags.working") : t("audioTags.button")}
      </Button>
    </div>
  );
}
