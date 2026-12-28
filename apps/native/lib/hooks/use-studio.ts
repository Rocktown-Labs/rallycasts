import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api-client";
import { readApiJson } from "@/lib/api";
import { studioPatch, type StudioDraft, type StudioVideo } from "@/lib/studio";

const videosApi = apiClient.api.v1.videos;

export function useStudioVideo(id: string) {
  return useQuery({
    enabled: id.length > 0,
    queryKey: ["video-studio", id],
    queryFn: async () => {
      const data = await readApiJson<{ video: StudioVideo }>(
        videosApi[":id"].studio.$get({ param: { id } })
      );
      return data.video;
    },
    // Keep polling while Mux is still processing, like the web studio.
    refetchInterval: (query) =>
      query.state.data && query.state.data.status === "ready" ? false : 4000,
  });
}

export function useSaveStudioVideo(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ draft, publish }: { draft: StudioDraft; publish?: boolean }) =>
      readApiJson(
        videosApi[":id"].$patch({ json: studioPatch(draft, publish), param: { id } })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["video-studio", id] });
      void queryClient.invalidateQueries({ queryKey: ["videos"] });
      void queryClient.invalidateQueries({ queryKey: ["video", id] });
    },
  });
}

export function useDeleteStudioVideo(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => readApiJson(videosApi[":id"].$delete({ param: { id } })),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: ["video-studio", id] });
      void queryClient.invalidateQueries({ queryKey: ["videos"] });
    },
  });
}
