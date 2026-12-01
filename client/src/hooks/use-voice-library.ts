import { useMemo } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";

export interface LibraryVoice {
  voice_id: string;
  public_owner_id: string;
  name: string;
  category: string;
  labels?: { gender?: string; accent?: string; age?: string; language?: string; use_case?: string };
  preview_url: string;
  description?: string;
}

interface LibraryPage {
  voices: LibraryVoice[];
  has_more: boolean;
  total_count: number;
}

/**
 * ElevenLabs Voice Library search, page by page (100 per page). The library
 * holds thousands of voices; a single request only ever showed the first
 * 100, so "load more" walks the following pages for the same filters.
 */
export function useVoiceLibrary(params: URLSearchParams, enabled: boolean) {
  const query = params.toString();
  const result = useInfiniteQuery<LibraryPage>({
    queryKey: ["/api/elevenlabs/voices/search", query],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const p = new URLSearchParams(query);
      p.set("page", String(pageParam));
      const res = await fetch(`/api/elevenlabs/voices/search?${p.toString()}`, { credentials: "include" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
    getNextPageParam: (last, all) => (last.has_more ? all.length : undefined),
    enabled,
    retry: false,
  });

  const voices = useMemo(() => {
    const seen = new Set<string>();
    const out: LibraryVoice[] = [];
    for (const page of result.data?.pages ?? []) {
      for (const v of page.voices) {
        if (seen.has(v.voice_id)) continue;
        seen.add(v.voice_id);
        out.push(v);
      }
    }
    return out;
  }, [result.data]);

  const pages = result.data?.pages;
  return {
    voices,
    total: pages?.[0]?.total_count ?? voices.length,
    hasMore: !!result.hasNextPage,
    isLoading: result.isLoading,
    isError: result.isError,
    isLoadingMore: result.isFetchingNextPage,
    loadMore: () => result.fetchNextPage(),
  };
}
